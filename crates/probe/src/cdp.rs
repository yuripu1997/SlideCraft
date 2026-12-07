use std::collections::HashMap;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Arc;
use futures_util::{SinkExt, StreamExt};
use serde::de::DeserializeOwned;
use serde_json::{json, Value};
use thiserror::Error;
use tokio::sync::{broadcast, mpsc, oneshot, Mutex};
use tokio::time::{timeout, Duration};
use tokio_tungstenite::connect_async;
use tokio_tungstenite::tungstenite::Message;

#[derive(Debug, Error)]
pub enum CdpError {
    #[error("CDP WebSocket connection failed: {0}")]
    Connect(String),
    #[error("CDP send failed: {0}")]
    Send(String),
    #[error("CDP protocol error: {0}")]
    Protocol(String),
    #[error("CDP command timeout: {0}")]
    Timeout(String),
    #[error("CDP JSON deserialization error: {0}")]
    Deserialize(String),
}

#[derive(Debug, Clone)]
pub struct CdpClip {
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
    pub scale: f64,
}

#[derive(Debug, Clone)]
struct CdpEvent {
    session_id: Option<String>,
    method: String,
}

pub struct CdpConnection {
    tx: mpsc::UnboundedSender<String>,
    pending: Arc<Mutex<HashMap<u64, oneshot::Sender<Result<Value, String>>>>>,
    events_tx: broadcast::Sender<CdpEvent>,
    next_id: AtomicU64,
}

impl CdpConnection {
    pub async fn connect(ws_url: &str) -> Result<Arc<Self>, CdpError> {
        let (ws_stream, _) = connect_async(ws_url)
            .await
            .map_err(|e| CdpError::Connect(e.to_string()))?;
        let (mut ws_sink, mut ws_read) = ws_stream.split();
        let (tx, mut rx) = mpsc::unbounded_channel::<String>();
        let pending: Arc<Mutex<HashMap<u64, oneshot::Sender<Result<Value, String>>>>> =
            Arc::new(Mutex::new(HashMap::new()));
        let (events_tx, _) = broadcast::channel::<CdpEvent>(256);

        // Writer task
        tokio::spawn(async move {
            while let Some(msg) = rx.recv().await {
                if ws_sink.send(Message::Text(msg.into())).await.is_err() {
                    break;
                }
            }
        });

        // Reader task
        let pending_reader = Arc::clone(&pending);
        let events_reader = events_tx.clone();
        tokio::spawn(async move {
            while let Some(Ok(frame)) = ws_read.next().await {
                let text = match frame {
                    Message::Text(t) => t.to_string(),
                    Message::Close(_) => break,
                    _ => continue,
                };
                let Ok(val) = serde_json::from_str::<Value>(&text) else {
                    continue;
                };
                if let Some(id) = val.get("id").and_then(Value::as_u64) {
                    if let Some(ch) = pending_reader.lock().await.remove(&id) {
                        if let Some(err) = val.get("error") {
                            let _ = ch.send(Err(err.to_string()));
                        } else {
                            let _ = ch.send(Ok(val.get("result").cloned().unwrap_or(Value::Null)));
                        }
                    }
                } else if let Some(method) = val.get("method").and_then(Value::as_str) {
                    let session_id = val
                        .get("sessionId")
                        .and_then(Value::as_str)
                        .map(str::to_string);
                    let _ = events_reader.send(CdpEvent {
                        session_id,
                        method: method.to_string(),
                    });
                }
            }
        });

        Ok(Arc::new(Self {
            tx,
            pending,
            events_tx,
            next_id: AtomicU64::new(1),
        }))
    }

    pub async fn send_raw(
        &self,
        session_id: Option<&str>,
        method: &str,
        params: Value,
    ) -> Result<Value, CdpError> {
        let id = self.next_id.fetch_add(1, Ordering::Relaxed);
        let (resp_tx, resp_rx) = oneshot::channel();
        self.pending.lock().await.insert(id, resp_tx);

        let mut payload = json!({
            "id": id,
            "method": method,
            "params": params,
        });
        if let Some(sid) = session_id {
            payload["sessionId"] = json!(sid);
        }

        self.tx
            .send(payload.to_string())
            .map_err(|e| CdpError::Send(e.to_string()))?;

        let reply = timeout(Duration::from_secs(30), resp_rx)
            .await
            .map_err(|_| CdpError::Timeout(method.to_string()))?
            .map_err(|_| CdpError::Send("CDP channel closed".into()))?;

        reply.map_err(CdpError::Protocol)
    }

    pub async fn new_page(self: &Arc<Self>, width: u32, height: u32, dpr: f64) -> Result<CdpPage, CdpError> {
        let created = self
            .send_raw(
                None,
                "Target.createTarget",
                json!({ "url": "about:blank" }),
            )
            .await?;
        let target_id = created["targetId"]
            .as_str()
            .ok_or_else(|| CdpError::Protocol("Missing targetId".into()))?
            .to_string();

        let attached = self
            .send_raw(
                None,
                "Target.attachToTarget",
                json!({ "targetId": target_id, "flatten": true }),
            )
            .await?;
        let session_id = attached["sessionId"]
            .as_str()
            .ok_or_else(|| CdpError::Protocol("Missing sessionId".into()))?
            .to_string();

        let page = CdpPage {
            conn: Arc::clone(self),
            target_id,
            session_id,
        };

        page.call("Page.enable", json!({})).await?;
        page.call("Runtime.enable", json!({})).await?;
        page.set_viewport(width, height, dpr).await?;
        Ok(page)
    }
}

pub struct CdpPage {
    conn: Arc<CdpConnection>,
    target_id: String,
    session_id: String,
}

impl CdpPage {
    pub async fn call(&self, method: &str, params: Value) -> Result<Value, CdpError> {
        self.conn
            .send_raw(Some(&self.session_id), method, params)
            .await
    }

    pub async fn set_viewport(&self, width: u32, height: u32, dpr: f64) -> Result<(), CdpError> {
        self.call(
            "Emulation.setDeviceMetricsOverride",
            json!({
                "width": width,
                "height": height,
                "deviceScaleFactor": dpr,
                "mobile": false,
            }),
        )
        .await?;
        Ok(())
    }

    pub async fn add_init_script(&self, script: &str) -> Result<(), CdpError> {
        self.call(
            "Page.addScriptToEvaluateOnNewDocument",
            json!({ "source": script }),
        )
        .await?;
        Ok(())
    }

    pub async fn navigate(&self, url: &str) -> Result<(), CdpError> {
        let mut rx = self.conn.events_tx.subscribe();
        self.call("Page.navigate", json!({ "url": url })).await?;
        let sid = self.session_id.clone();
        let _ = timeout(Duration::from_secs(15), async {
            while let Ok(ev) = rx.recv().await {
                if ev.session_id.as_deref() == Some(&sid) && ev.method == "Page.loadEventFired" {
                    break;
                }
            }
        })
        .await;
        // Wait for document.fonts.ready + 2 rAF ticks
        let _ = self
            .eval_value(
                r#"(async () => {
                    try { await document.fonts.ready; } catch(_) {}
                    await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
                    return true;
                })()"#,
            )
            .await;
        Ok(())
    }

    pub async fn eval_value(&self, expression: &str) -> Result<Value, CdpError> {
        let res = self
            .call(
                "Runtime.evaluate",
                json!({
                    "expression": expression,
                    "awaitPromise": true,
                    "returnByValue": true,
                }),
            )
            .await?;

        if let Some(exc) = res.get("exceptionDetails") {
            let desc = exc
                .get("exception")
                .and_then(|e| e.get("description"))
                .and_then(Value::as_str)
                .or_else(|| exc.get("text").and_then(Value::as_str))
                .unwrap_or("JS evaluation exception");
            return Err(CdpError::Protocol(desc.to_string()));
        }

        Ok(res
            .get("result")
            .and_then(|r| r.get("value"))
            .cloned()
            .unwrap_or(Value::Null))
    }

    pub async fn eval_json<T: DeserializeOwned>(&self, expression: &str) -> Result<T, CdpError> {
        let val = self.eval_value(expression).await?;
        serde_json::from_value(val).map_err(|e| CdpError::Deserialize(e.to_string()))
    }

    pub async fn press_key(&self, key: &str, code: &str, vk: i32) -> Result<(), CdpError> {
        self.call(
            "Input.dispatchKeyEvent",
            json!({
                "type": "rawKeyDown",
                "key": key,
                "code": code,
                "windowsVirtualKeyCode": vk,
                "nativeVirtualKeyCode": vk,
            }),
        )
        .await?;
        self.call(
            "Input.dispatchKeyEvent",
            json!({
                "type": "keyUp",
                "key": key,
                "code": code,
                "windowsVirtualKeyCode": vk,
                "nativeVirtualKeyCode": vk,
            }),
        )
        .await?;
        Ok(())
    }

    pub async fn capture_screenshot_data_url(
        &self,
        format: &str, // "png" | "jpeg"
        quality: Option<u8>,
        clip: Option<CdpClip>,
        omit_background: bool,
    ) -> Result<String, CdpError> {
        if omit_background {
            let _ = self
                .call(
                    "Emulation.setDefaultBackgroundColorOverride",
                    json!({ "color": { "r": 0, "g": 0, "b": 0, "a": 0 } }),
                )
                .await;
        }

        let mut params = json!({
            "format": format,
            "fromSurface": true,
            "captureBeyondViewport": true,
        });
        if let Some(q) = quality {
            params["quality"] = json!(q);
        }
        if let Some(c) = clip {
            params["clip"] = json!({
                "x": c.x.max(0.0),
                "y": c.y.max(0.0),
                "width": c.width.max(1.0),
                "height": c.height.max(1.0),
                "scale": c.scale,
            });
        }

        let res = self.call("Page.captureScreenshot", params).await;

        if omit_background {
            let _ = self
                .call("Emulation.setDefaultBackgroundColorOverride", json!({}))
                .await;
        }

        let data_b64 = res?
            .get("data")
            .and_then(Value::as_str)
            .ok_or_else(|| CdpError::Protocol("Missing screenshot data".into()))?
            .to_string();

        let mime = if format == "jpeg" {
            "image/jpeg"
        } else {
            "image/png"
        };
        Ok(format!("data:{mime};base64,{data_b64}"))
    }

    pub async fn close(self) {
        let _ = self
            .conn
            .send_raw(
                None,
                "Target.closeTarget",
                json!({ "targetId": self.target_id }),
            )
            .await;
    }
}
