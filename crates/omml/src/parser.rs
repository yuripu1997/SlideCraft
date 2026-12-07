use std::collections::HashMap;
use quick_xml::events::Event;
use quick_xml::Reader;

#[derive(Debug, Clone)]
pub struct MmlNode {
    pub tag: String,
    pub attrs: HashMap<String, String>,
    pub children: Vec<MmlNode>,
    pub text: Option<String>,
}

impl MmlNode {
    pub fn flat_text(&self) -> String {
        let mut out = String::new();
        if let Some(t) = &self.text {
            out.push_str(t);
        }
        for ch in &self.children {
            out.push_str(&ch.flat_text());
        }
        out.trim().to_string()
    }
}

fn local_tag_name(raw: &[u8]) -> String {
    let s = String::from_utf8_lossy(raw);
    match s.rsplit_once(':') {
        Some((_, local)) => local.to_ascii_lowercase(),
        None => s.to_ascii_lowercase(),
    }
}

/// Parses Presentation MathML markup into a clean normalized AST using `quick-xml`.
pub fn parse_mathml_to_ast(mathml: &str) -> Option<MmlNode> {
    let mut reader = Reader::from_str(mathml.trim());
    reader.config_mut().check_end_names = false;
    let mut stack: Vec<MmlNode> = Vec::new();
    let mut root: Option<MmlNode> = None;

    loop {
        match reader.read_event() {
            Ok(Event::Start(e)) => {
                let tag = local_tag_name(e.name().as_ref());
                let mut attrs = HashMap::new();
                for attr in e.attributes().flatten() {
                    let key = String::from_utf8_lossy(attr.key.as_ref()).to_ascii_lowercase();
                    let val = attr
                        .decode_and_unescape_value(reader.decoder())
                        .map(|v| v.into_owned())
                        .unwrap_or_else(|_| String::from_utf8_lossy(&attr.value).into_owned());
                    attrs.insert(key, val);
                }
                stack.push(MmlNode {
                    tag,
                    attrs,
                    children: Vec::new(),
                    text: None,
                });
            }
            Ok(Event::Empty(e)) => {
                let tag = local_tag_name(e.name().as_ref());
                let mut attrs = HashMap::new();
                for attr in e.attributes().flatten() {
                    let key = String::from_utf8_lossy(attr.key.as_ref()).to_ascii_lowercase();
                    let val = attr
                        .decode_and_unescape_value(reader.decoder())
                        .map(|v| v.into_owned())
                        .unwrap_or_else(|_| String::from_utf8_lossy(&attr.value).into_owned());
                    attrs.insert(key, val);
                }
                let node = MmlNode {
                    tag,
                    attrs,
                    children: Vec::new(),
                    text: None,
                };
                if let Some(parent) = stack.last_mut() {
                    parent.children.push(node);
                } else if root.is_none() {
                    root = Some(node);
                }
            }
            Ok(Event::Text(e)) => {
                let txt = e
                    .unescape()
                    .map(|v| v.into_owned())
                    .unwrap_or_else(|_| String::from_utf8_lossy(e.as_ref()).into_owned());
                if let Some(parent) = stack.last_mut() {
                    match &mut parent.text {
                        Some(existing) => existing.push_str(&txt),
                        None => parent.text = Some(txt),
                    }
                }
            }
            Ok(Event::CData(e)) => {
                let txt = String::from_utf8_lossy(e.as_ref()).into_owned();
                if let Some(parent) = stack.last_mut() {
                    match &mut parent.text {
                        Some(existing) => existing.push_str(&txt),
                        None => parent.text = Some(txt),
                    }
                }
            }
            Ok(Event::End(_)) => {
                if let Some(completed) = stack.pop() {
                    if let Some(parent) = stack.last_mut() {
                        parent.children.push(completed);
                    } else if root.is_none() {
                        root = Some(completed);
                    }
                }
            }
            Ok(Event::Eof) => break,
            Err(_) => break,
            _ => {}
        }
    }

    while let Some(completed) = stack.pop() {
        if let Some(parent) = stack.last_mut() {
            parent.children.push(completed);
        } else if root.is_none() {
            root = Some(completed);
        }
    }

    root
}
