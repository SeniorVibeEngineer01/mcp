use napi_derive::napi;
pub mod analysis;
mod clip;
pub mod composite;
pub mod curves;
pub mod depth;
pub mod diagnostics;
pub mod encode;
pub mod extremities;
pub mod frames;
pub mod gait;
mod geometry;
pub mod ik;
pub mod labels;
pub mod limb;
pub mod materials;
pub mod paint;
pub mod particles;
pub mod physics;
pub mod pixelcheck;
pub mod planar;
pub mod raster;
pub mod rotation;
mod search;
pub mod skeleton;
pub mod timeline;
pub mod transition;
use napi::{Error, Result};
use rayon::{ThreadPool, ThreadPoolBuilder};
use std::sync::OnceLock;
use std::time::Instant;

#[napi]
pub fn pixel_abi() -> u32 {
    1
}

#[napi]
pub fn motion_abi() -> u32 {
    1
}

// Keep a modest, reusable pool independent from other native Node modules.
static POOL: OnceLock<std::result::Result<ThreadPool, String>> = OnceLock::new();

#[napi(catch_unwind)]
pub fn search_motion(input: String) -> Result<String> {
    let start = Instant::now();
    if input.len() > 16 * 1024 * 1024 {
        return Err(Error::from_reason("Motion clip too large"));
    }
    let clip: clip::Clip =
        serde_json::from_str(&input).map_err(|e| Error::from_reason(e.to_string()))?;
    if !clip.validate() {
        return Err(Error::from_reason("Invalid motion clip"));
    }
    let pool = POOL
        .get_or_init(|| {
            let count = std::env::var("PIXELART_MOTION_THREADS")
                .ok()
                .and_then(|v| v.parse::<usize>().ok())
                .map_or_else(
                    || std::thread::available_parallelism().map_or(1, |v| v.get().min(4)),
                    |n| n.clamp(1, 16),
                );
            ThreadPoolBuilder::new()
                .num_threads(count)
                .build()
                .map_err(|e| e.to_string())
        })
        .as_ref()
        .map_err(|e| Error::from_reason(e.clone()))?;
    let output = pool.install(|| search::search(&clip, start));
    serde_json::to_string(&output).map_err(|e| Error::from_reason(e.to_string()))
}
