//! Immutable, bounded snapshots. Only final unannotated frames may be cached.
//! Never return the stored buffer: previews can draw guides on a retrieved frame.
use crate::raster::Surface;
use napi::Result;
use napi_derive::napi;
use std::collections::HashMap;

struct Cached {
    data: Vec<u32>,
    w: i32,
    h: i32,
    clipped: u32,
    sources: Vec<String>,
}
#[napi(object)]
pub struct Clipping {
    pub clipped: u32,
    pub sources: Vec<String>,
}
#[napi]
pub struct FrameBank {
    items: HashMap<String, Cached>,
    bytes: usize,
}
#[napi]
impl FrameBank {
    #[napi(constructor)]
    pub fn new(limit: u32) -> Self {
        Self {
            items: HashMap::new(),
            bytes: limit.min(8 * 1024 * 1024) as usize,
        }
    }
    #[napi(catch_unwind)]
    pub fn release(&mut self) {
        // A superseded snapshot can outlive the request until V8 collects its
        // wrapper. Return native frame storage immediately on project changes.
        self.items = HashMap::new();
        self.bytes = 0;
    }
    #[napi(catch_unwind)]
    pub fn save(
        &mut self,
        key: String,
        img: Surface,
        clipped: u32,
        sources: Vec<String>,
    ) -> Result<()> {
        img.check()?;
        let size = img.data.len() * 4
            + 128
            + key.len()
            + sources.iter().map(|s| s.len() + 24).sum::<usize>();
        if size <= self.bytes && !self.items.contains_key(&key) {
            self.bytes -= size;
            self.items.insert(
                key,
                Cached {
                    data: img.data.to_vec(),
                    w: img.w,
                    h: img.h,
                    clipped,
                    sources,
                },
            );
        }
        Ok(())
    }
    #[napi(catch_unwind)]
    pub fn load(&self, key: String, mut img: Surface) -> Result<Option<Clipping>> {
        img.check()?;
        let Some(c) = self.items.get(&key) else {
            return Ok(None);
        };
        if c.w != img.w || c.h != img.h {
            return Ok(None);
        }
        // SAFETY: the source belongs to Rust. The caller supplies a new,
        // unshared destination and there are no JS calls during the copy.
        unsafe { img.data.as_mut().copy_from_slice(&c.data) }
        Ok(Some(Clipping {
            clipped: c.clipped,
            sources: c.sources.clone(),
        }))
    }
}
