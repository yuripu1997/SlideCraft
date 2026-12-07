use std::collections::HashMap;
use std::io::{Cursor, Read};
use std::path::{Path, PathBuf};
use std::sync::{Arc, RwLock};
use serde::{Deserialize, Serialize};
use thiserror::Error;
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::TcpListener;
use zip::ZipArchive;

#[derive(Debug, Error)]
pub enum SandboxError {
    #[error("ZIP 解压失败: {0}")]
    Zip(#[from] zip::result::ZipError),
    #[error("I/O 错误: {0}")]
    Io(#[from] std::io::Error),
    #[error("上传的内容中未检测到 HTML 文件")]
    NoHtmlFound,
    #[error("会话不存在: {0}")]
    SessionNotFound(String),
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BundleSessionMeta {
    pub session_id: String,
    pub bundle_name: String,
    pub file_count: usize,
    pub html_candidates: Vec<String>,
    pub default_entry_html: String,
}

#[derive(Debug, Clone)]
pub struct BundleSession {
    pub meta: BundleSessionMeta,
    pub files: HashMap<String, Vec<u8>>,
    /// Local filesystem directory from which a local file or folder was loaded,
    /// enabling relative local asset/script resolution (e.g. `./img.png`, `../node_modules/...`).
    pub source_dir: Option<PathBuf>,
}

#[derive(Clone, Default)]
pub struct BundleSandboxManager {
    sessions: Arc<RwLock<HashMap<String, Arc<BundleSession>>>>,
}

impl BundleSandboxManager {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn create_from_zip_bytes(
        &self,
        zip_bytes: &[u8],
        bundle_name: &str,
    ) -> Result<Arc<BundleSession>, SandboxError> {
        let mut archive = ZipArchive::new(Cursor::new(zip_bytes))?;
        let mut entries: Vec<(String, Vec<u8>)> = Vec::new();
        for i in 0..archive.len() {
            let mut file = archive.by_index(i)?;
            if file.is_dir() {
                continue;
            }
            let raw_name = file.name().replace('\\', "/");
            if should_ignore_path(&raw_name) {
                continue;
            }
            let mut buf = Vec::new();
            file.read_to_end(&mut buf)?;
            entries.push((raw_name, buf));
        }
        self.create_from_entries(entries, bundle_name)
    }

    pub fn create_from_path(&self, path: &Path) -> Result<Arc<BundleSession>, SandboxError> {
        let bundle_name = path
            .file_name()
            .and_then(|n| n.to_str())
            .unwrap_or("presentation")
            .to_string();

        if path.is_file() {
            let bytes = std::fs::read(path)?;
            let ext = path
                .extension()
                .and_then(|e| e.to_str())
                .unwrap_or("")
                .to_ascii_lowercase();
            if ext == "zip" {
                return self.create_from_zip_bytes(&bytes, &bundle_name);
            }
            let src_dir = path
                .parent()
                .map(|p| std::fs::canonicalize(p).unwrap_or_else(|_| p.to_path_buf()));
            return self.create_from_entries_with_source(
                vec![(bundle_name.clone(), bytes)],
                &bundle_name,
                src_dir,
            );
        }

        let mut entries = Vec::new();
        walk_dir_recursive(path, path, &mut entries)?;
        let src_dir = Some(std::fs::canonicalize(path).unwrap_or_else(|_| path.to_path_buf()));
        self.create_from_entries_with_source(entries, &bundle_name, src_dir)
    }

    pub fn create_from_entries(
        &self,
        raw_entries: Vec<(String, Vec<u8>)>,
        bundle_name: &str,
    ) -> Result<Arc<BundleSession>, SandboxError> {
        self.create_from_entries_with_source(raw_entries, bundle_name, None)
    }

    pub fn create_from_entries_with_source(
        &self,
        raw_entries: Vec<(String, Vec<u8>)>,
        bundle_name: &str,
        source_dir: Option<PathBuf>,
    ) -> Result<Arc<BundleSession>, SandboxError> {
        let mut cleaned: Vec<(String, Vec<u8>)> = raw_entries
            .into_iter()
            .filter_map(|(p, data)| {
                let norm = normalize_rel_path(&p);
                if norm.is_empty() || should_ignore_path(&norm) {
                    None
                } else {
                    Some((norm, data))
                }
            })
            .collect();

        // Strip common single top-level directory prefix (e.g. `my-deck/index.html` -> `index.html`)
        if !cleaned.is_empty() {
            let first_seg = cleaned[0]
                .0
                .split('/')
                .next()
                .filter(|_| cleaned[0].0.contains('/'))
                .map(str::to_string);
            if let Some(prefix) = first_seg {
                let prefix_slash = format!("{prefix}/");
                if cleaned.iter().all(|(p, _)| p.starts_with(&prefix_slash)) {
                    for (p, _) in &mut cleaned {
                        *p = p[prefix_slash.len()..].to_string();
                    }
                }
            }
        }

        let mut files: HashMap<String, Vec<u8>> = HashMap::new();
        let mut html_candidates: Vec<String> = Vec::new();
        for (rel, data) in cleaned {
            let low = rel.to_ascii_lowercase();
            if low.ends_with(".html") || low.ends_with(".htm") {
                html_candidates.push(rel.clone());
            }
            files.insert(rel, data);
        }

        if html_candidates.is_empty() {
            return Err(SandboxError::NoHtmlFound);
        }

        html_candidates.sort_by(|a, b| score_entry_html(a).cmp(&score_entry_html(b)).then(a.cmp(b)));
        let default_entry_html = html_candidates[0].clone();
        let session_id = uuid::Uuid::new_v4().simple().to_string()[..16].to_string();

        let session = Arc::new(BundleSession {
            meta: BundleSessionMeta {
                session_id: session_id.clone(),
                bundle_name: bundle_name.to_string(),
                file_count: files.len(),
                html_candidates,
                default_entry_html,
            },
            files,
            source_dir,
        });

        self.sessions
            .write()
            .unwrap()
            .insert(session_id, Arc::clone(&session));
        Ok(session)
    }

    pub fn get(&self, session_id: &str) -> Option<Arc<BundleSession>> {
        self.sessions.read().unwrap().get(session_id).cloned()
    }

    pub fn resolve_file(&self, session_id: &str, rel_path: &str) -> Option<(Vec<u8>, String)> {
        let session = self.get(session_id)?;
        let clean = normalize_rel_path(rel_path);
        let key = if clean.is_empty() {
            session.meta.default_entry_html.clone()
        } else {
            clean
        };
        if let Some(bytes) = session.files.get(&key).cloned().or_else(|| {
            let low = key.to_ascii_lowercase();
            session
                .files
                .iter()
                .find(|(k, _)| k.to_ascii_lowercase() == low)
                .map(|(_, v)| v.clone())
        }) {
            return Some((bytes, guess_mime(&key)));
        }

        // Fallback to local sibling file when loaded directly from disk
        if let Some(src_dir) = &session.source_dir {
            let candidate = src_dir.join(&key);
            if let Ok(canon) = std::fs::canonicalize(&candidate) {
                if canon.starts_with(src_dir) && canon.is_file() {
                    if let Ok(bytes) = std::fs::read(&canon) {
                        return Some((bytes, guess_mime(&key)));
                    }
                }
            }
        }
        None
    }

    /// Resolves parent-relative local references (`../...`) using the referring session's `source_dir`.
    pub fn resolve_parent_relative(
        &self,
        session_id: &str,
        parent_rel_path: &str,
    ) -> Option<(Vec<u8>, String)> {
        let session = self.get(session_id)?;
        let src_dir = session.source_dir.as_ref()?;
        let parent_dir = src_dir.parent()?;
        let clean = normalize_rel_path(parent_rel_path);
        if clean.is_empty() {
            return None;
        }
        let candidate = parent_dir.join(&clean);
        let canon = std::fs::canonicalize(&candidate).ok()?;
        let canon_parent = std::fs::canonicalize(parent_dir).ok()?;
        if canon.starts_with(&canon_parent) && canon.is_file() {
            let bytes = std::fs::read(&canon).ok()?;
            return Some((bytes, guess_mime(&clean)));
        }
        None
    }
}

pub fn guess_mime(path: &str) -> String {
    let low = path.to_ascii_lowercase();
    if low.ends_with(".html") || low.ends_with(".htm") {
        return "text/html; charset=utf-8".to_string();
    }
    if low.ends_with(".js") || low.ends_with(".mjs") {
        return "application/javascript; charset=utf-8".to_string();
    }
    if low.ends_with(".css") {
        return "text/css; charset=utf-8".to_string();
    }
    if low.ends_with(".svg") {
        return "image/svg+xml".to_string();
    }
    if low.ends_with(".json") {
        return "application/json; charset=utf-8".to_string();
    }
    if low.ends_with(".woff2") {
        return "font/woff2".to_string();
    }
    if low.ends_with(".woff") {
        return "font/woff".to_string();
    }
    if low.ends_with(".ttf") {
        return "font/ttf".to_string();
    }
    mime_guess::from_path(path)
        .first_or_octet_stream()
        .essence_str()
        .to_string()
}

fn should_ignore_path(path: &str) -> bool {
    path.split('/').any(|seg| {
        seg.is_empty()
            || seg == "__MACOSX"
            || seg == ".DS_Store"
            || seg.starts_with("._")
            || seg == ".git"
            || seg == "node_modules"
    })
}

fn normalize_rel_path(path: &str) -> String {
    let stripped = path.replace('\\', "/");
    let no_query = stripped.split('?').next().unwrap_or(&stripped);
    let no_hash = no_query.split('#').next().unwrap_or(no_query);
    let decoded = percent_decode(no_hash);
    let mut parts: Vec<&str> = Vec::new();
    for seg in decoded.split('/') {
        match seg {
            "" | "." => continue,
            ".." => {
                parts.pop();
            }
            s => parts.push(s),
        }
    }
    parts.join("/")
}

fn percent_decode(s: &str) -> String {
    let bytes = s.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' && i + 2 < bytes.len() {
            if let Ok(hex) = std::str::from_utf8(&bytes[i + 1..i + 3]) {
                if let Ok(val) = u8::from_str_radix(hex, 16) {
                    out.push(val);
                    i += 3;
                    continue;
                }
            }
        }
        out.push(bytes[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

fn score_entry_html(rel_path: &str) -> (usize, usize) {
    let depth = rel_path.matches('/').count();
    let file = rel_path
        .rsplit('/')
        .next()
        .unwrap_or(rel_path)
        .to_ascii_lowercase();
    let name_rank = match file.as_str() {
        "index.html" | "index.htm" => 0,
        "presentation.html" | "slides.html" | "deck.html" | "main.html" => 1,
        _ => 2,
    };
    (depth, name_rank)
}

fn walk_dir_recursive(
    root: &Path,
    dir: &Path,
    out: &mut Vec<(String, Vec<u8>)>,
) -> Result<(), SandboxError> {
    for entry in std::fs::read_dir(dir)? {
        let entry = entry?;
        let p = entry.path();
        let name = entry.file_name();
        let name_str = name.to_string_lossy();
        if name_str.starts_with('.') || name_str == "node_modules" || name_str == "__MACOSX" {
            continue;
        }
        if p.is_dir() {
            walk_dir_recursive(root, &p, out)?;
        } else if p.is_file() {
            let rel = p
                .strip_prefix(root)
                .unwrap_or(&p)
                .to_string_lossy()
                .replace('\\', "/");
            let bytes = std::fs::read(&p)?;
            out.push((rel, bytes));
        }
    }
    Ok(())
}

/// Ultra-lightweight ephemeral loopback HTTP/1.1 server (`127.0.0.1:0`) serving in-memory sandbox
/// bundles for headless Chrome/Edge CDP (supports ES Modules, CSS, fonts, relative assets, CORS!).
pub struct SandboxHttpServer {
    pub port: u16,
    shutdown_tx: Option<tokio::sync::oneshot::Sender<()>>,
}

impl SandboxHttpServer {
    pub async fn start(manager: BundleSandboxManager) -> Result<Self, std::io::Error> {
        let listener = TcpListener::bind("127.0.0.1:0").await?;
        let port = listener.local_addr()?.port();
        let (shutdown_tx, mut shutdown_rx) = tokio::sync::oneshot::channel::<()>();

        tokio::spawn(async move {
            loop {
                tokio::select! {
                    _ = &mut shutdown_rx => break,
                    accept_res = listener.accept() => {
                        let Ok((mut stream, _)) = accept_res else { continue };
                        let mgr = manager.clone();
                        tokio::spawn(async move {
                            let mut buf = [0u8; 8192];
                            let Ok(n) = stream.read(&mut buf).await else { return };
                            if n == 0 { return; }
                            let req_str = String::from_utf8_lossy(&buf[..n]);
                            let first_line = req_str.lines().next().unwrap_or("");
                            let mut parts = first_line.split_whitespace();
                            let method = parts.next().unwrap_or("GET");
                            let raw_target = parts.next().unwrap_or("/");

                            if method == "OPTIONS" {
                                let resp = "HTTP/1.1 204 No Content\r\nAccess-Control-Allow-Origin: *\r\nAccess-Control-Allow-Methods: GET, HEAD, OPTIONS\r\nConnection: close\r\n\r\n";
                                let _ = stream.write_all(resp.as_bytes()).await;
                                return;
                            }

                            let referer_sid = req_str.lines().find_map(|line| {
                                let (k, v) = line.split_once(':')?;
                                if !k.trim().eq_ignore_ascii_case("referer") {
                                    return None;
                                }
                                let after = v.trim().split("/sandbox/").nth(1)?;
                                let sid = after.split('/').next()?;
                                if sid.is_empty() { None } else { Some(sid.to_string()) }
                            });

                            let is_preview_mode = raw_target.contains("__sc_preview=1");

                            if let Some(rest) = raw_target.strip_prefix("/sandbox/") {
                                let resolved = if let Some((sid, rel)) = rest.split_once('/') {
                                    mgr.resolve_file(sid, rel).or_else(|| {
                                        referer_sid
                                            .as_deref()
                                            .and_then(|rsid| mgr.resolve_parent_relative(rsid, rest))
                                    })
                                } else {
                                    referer_sid
                                        .as_deref()
                                        .and_then(|rsid| mgr.resolve_parent_relative(rsid, rest))
                                };

                                if let Some((mut body, mime)) = resolved {
                                    if is_preview_mode && mime.starts_with("text/html") {
                                        body = inject_preview_sync_bridge(body);
                                    }
                                    let header = format!(
                                        "HTTP/1.1 200 OK\r\nContent-Type: {mime}\r\nContent-Length: {}\r\nAccess-Control-Allow-Origin: *\r\nCache-Control: no-store\r\nConnection: close\r\n\r\n",
                                        body.len()
                                    );
                                    let _ = stream.write_all(header.as_bytes()).await;
                                    if method != "HEAD" {
                                        let _ = stream.write_all(&body).await;
                                    }
                                    return;
                                }
                            }

                            let not_found = "HTTP/1.1 404 Not Found\r\nContent-Length: 9\r\nConnection: close\r\n\r\nNot Found";
                            let _ = stream.write_all(not_found.as_bytes()).await;
                        });
                    }
                }
            }
        });

        Ok(Self {
            port,
            shutdown_tx: Some(shutdown_tx),
        })
    }

    pub fn base_url_for(&self, session_id: &str) -> String {
        format!("http://127.0.0.1:{}/sandbox/{}/", self.port, session_id)
    }
}

impl Drop for SandboxHttpServer {
    fn drop(&mut self) {
        if let Some(tx) = self.shutdown_tx.take() {
            let _ = tx.send(());
        }
    }
}

/// Injects a lightweight `postMessage` slide-sync receiver when `?__sc_preview=1` is requested
/// by the Tauri desktop WebView's live iframe, enabling zero-CORS multi-slide switching across
/// `tauri://localhost` -> `http://127.0.0.1:<port>`.
fn inject_preview_sync_bridge(body: Vec<u8>) -> Vec<u8> {
    const BRIDGE: &str = r#"<script>(function(){
if(window.__scPreviewBridge)return;window.__scPreviewBridge=true;
var token=0;
function findSlides(){
  var sels=['[data-slide]','.reveal .slides > section','section.slide','div.slide','.swiper-slide','.slide','body > section','main > section'];
  for(var i=0;i<sels.length;i++){var l=Array.from(document.querySelectorAll(sels[i]));if(l.length>0)return l;}
  return [];
}
function activeIdx(){
  var s=findSlides();if(!s.length)return 0;
  var ex=s.findIndex(function(el){return (el.classList.contains('active')||el.classList.contains('present')||el.classList.contains('current')||el.classList.contains('swiper-slide-active')||el.getAttribute('aria-current')==='page'||el.getAttribute('data-active')==='true')&&!el.classList.contains('exit')&&!el.classList.contains('leaving');});
  if(ex>=0)return ex;
  var bi=0,bo=-1;s.forEach(function(el,idx){var cs=getComputedStyle(el);if(cs.display==='none'||cs.visibility==='hidden')return;var op=parseFloat(cs.opacity||'1');if(!isNaN(op)&&op>bo){bo=op;bi=idx;}});
  return bi;
}
function sendKey(k){
  var kc=k==='ArrowRight'?39:37;
  var t=document.body||document.documentElement||document;
  t.dispatchEvent(new KeyboardEvent('keydown',{key:k,code:k,keyCode:kc,which:kc,bubbles:true,cancelable:true}));
}
function clickBtn(dir){
  var btns=Array.from(document.querySelectorAll('button,a,[role="button"],[onclick]'));
  var tr=dir==='next'?/^(next|下一页|›|»|→|▶)$/i:/^(prev|previous|上一页|‹|«|←|◀)$/i;
  var cr=dir==='next'?/\b(next|btn-next|slide-next)\b/i:/\b(prev|btn-prev|slide-prev)\b/i;
  for(var i=0;i<btns.length;i++){var b=btns[i];var tx=(b.textContent||'').trim();var cl=(b.id||'')+' '+(typeof b.className==='string'?b.className:'')+' '+(b.getAttribute('aria-label')||'');if((tr.test(tx)||cr.test(cl))&&!b.disabled){b.click();return true;}}
  return false;
}
window.addEventListener('message',async function(ev){
  var d=ev.data;if(!d||d.type!=='slidecraft:sync-slide')return;
  var my=++token,mode=d.mode,target=Number(d.targetIdx||0);
  var resz=function(){try{window.dispatchEvent(new Event('resize'));}catch(_){}};
  if(mode==='multi-html'||mode==='single-page'){resz();return;}
  if(mode==='section-stack'){var sl=findSlides();if(sl[target])sl[target].scrollIntoView({behavior:'auto',block:'start'});resz();return;}
  if(window.Reveal&&typeof window.Reveal.slide==='function'){window.Reveal.slide(target);resz();return;}
  var sw=document.querySelector('.swiper');if(sw&&sw.swiper&&typeof sw.swiper.slideTo==='function'){sw.swiper.slideTo(target,0);resz();return;}
  var sl=findSlides();
  var dots=Array.from(document.querySelectorAll('.dots button,.dot,[data-slide-to]'));
  if(dots.length===sl.length&&dots[target]){dots[target].click();resz();return;}
  var maxIt=Math.min(60,Math.max(sl.length,target)+4),stall=0;
  for(var it=0;it<maxIt;it++){
    if(token!==my)return;
    var cur=activeIdx();if(cur===target)break;
    var dir=cur<target?'next':'prev';
    sendKey(dir==='next'?'ArrowRight':'ArrowLeft');
    await new Promise(function(r){setTimeout(r,35);});
    if(token!==my)return;
    if(activeIdx()!==cur){stall=0;continue;}
    if(clickBtn(dir)){await new Promise(function(r){setTimeout(r,35);});if(token!==my)return;if(activeIdx()!==cur){stall=0;continue;}}
    if(stall<2){stall++;await new Promise(function(r){setTimeout(r,260);});continue;}
    break;
  }
  resz();
});
})();</script>"#;

    let html = String::from_utf8_lossy(&body);
    if let Some(pos) = html.to_ascii_lowercase().rfind("</body>") {
        let mut out = String::with_capacity(html.len() + BRIDGE.len());
        out.push_str(&html[..pos]);
        out.push_str(BRIDGE);
        out.push_str(&html[pos..]);
        out.into_bytes()
    } else {
        let mut out = body;
        out.extend_from_slice(BRIDGE.as_bytes());
        out
    }
}
