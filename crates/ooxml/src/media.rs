use std::collections::HashMap;
use base64::Engine;
use sha2::{Digest, Sha256};

#[derive(Debug, Clone)]
pub struct MediaEntry {
    pub file_name: String, // e.g. "media_1.png"
    pub ext: String,       // "png" | "jpeg" | "svg"
    pub bytes: Vec<u8>,
}

/// Content-addressed (SHA-256) media registry deduplicating identical PNG/JPEG/SVG blobs across all slides.
#[derive(Default)]
pub struct MediaStore {
    by_hash: HashMap<String, String>,
    entries: Vec<MediaEntry>,
    pub has_png: bool,
    pub has_jpeg: bool,
    pub has_svg: bool,
}

impl MediaStore {
    pub fn new() -> Self {
        Self::default()
    }

    /// Registers a `data:image/<mime>;base64,<payload>` URL and returns the `media_N.<ext>` filename.
    pub fn add_data_url(&mut self, data_url: &str) -> Option<String> {
        let rest = data_url.trim().strip_prefix("data:")?;
        let (meta, payload) = rest.split_once(',')?;
        let meta_low = meta.to_ascii_lowercase();
        let ext = if meta_low.contains("image/jpeg") || meta_low.contains("image/jpg") {
            "jpeg"
        } else if meta_low.contains("image/svg+xml") {
            "svg"
        } else {
            "png"
        };

        let bytes = if meta_low.contains(";base64") {
            base64::engine::general_purpose::STANDARD
                .decode(payload.trim())
                .ok()?
        } else {
            percent_decode_utf8(payload).into_bytes()
        };

        if bytes.is_empty() {
            return None;
        }
        Some(self.add_bytes(bytes, ext))
    }

    pub fn add_svg_markup(&mut self, svg_markup: &str) -> String {
        self.add_bytes(svg_markup.as_bytes().to_vec(), "svg")
    }

    pub fn add_bytes(&mut self, bytes: Vec<u8>, ext: &str) -> String {
        let mut hasher = Sha256::new();
        hasher.update(ext.as_bytes());
        hasher.update(b":");
        hasher.update(&bytes);
        let digest = format!("{:x}", hasher.finalize());

        if let Some(existing) = self.by_hash.get(&digest) {
            return existing.clone();
        }

        let idx = self.entries.len() + 1;
        let file_name = format!("media_{idx}.{ext}");
        match ext {
            "png" => self.has_png = true,
            "jpeg" | "jpg" => self.has_jpeg = true,
            "svg" => self.has_svg = true,
            _ => {}
        }

        self.by_hash.insert(digest, file_name.clone());
        self.entries.push(MediaEntry {
            file_name: file_name.clone(),
            ext: ext.to_string(),
            bytes,
        });
        file_name
    }

    pub fn entries(&self) -> &[MediaEntry] {
        &self.entries
    }
}

fn percent_decode_utf8(input: &str) -> String {
    let bytes = input.as_bytes();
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
