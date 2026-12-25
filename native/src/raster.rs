//! Packed RGBA surfaces borrowed synchronously from Node. No pointers survive a call.
use crate::geometry::round;
use napi::{
    bindgen_prelude::{Uint32Array, Uint8Array},
    Error, Result,
};
use napi_derive::napi;

#[napi(object, object_to_js = false)]
pub struct Surface {
    pub w: i32,
    pub h: i32,
    pub data: Uint32Array,
    pub owners: Option<Uint8Array>,
    pub owner: u32,
}
impl Surface {
    pub fn check(&self) -> Result<()> {
        if self.w < 1
            || self.h < 1
            || self.w > 32768
            || self.h > 32768
            || self.data.len() != self.w as usize * self.h as usize
            || self
                .owners
                .as_ref()
                .is_some_and(|o| o.len() != self.data.len())
        {
            return Err(Error::from_reason("Invalid raster dimensions"));
        }
        Ok(())
    }
    pub fn matching(&self, other: &Self) -> Result<()> {
        self.check()?;
        other.check()?;
        if self.w != other.w || self.h != other.h {
            return Err(Error::from_reason("Compare canvases of the same size"));
        }
        Ok(())
    }
    #[inline]
    pub fn index(&self, x: i32, y: i32) -> Option<usize> {
        (x >= 0 && y >= 0 && x < self.w && y < self.h).then(|| (y * self.w + x) as usize)
    }
    #[inline]
    pub fn get(&self, x: i32, y: i32) -> u32 {
        self.index(x, y).map_or(0, |i| self.data[i])
    }
    #[inline]
    pub fn put(&mut self, i: usize, c: u32) {
        // SAFETY: JS owns these ordinary (non-shared) buffers. No JS callbacks
        // or other live slices across either of these synchronous single writes.
        unsafe {
            self.data.as_mut()[i] = c;
        }
        if let Some(ref mut owners) = self.owners {
            unsafe {
                owners.as_mut()[i] = if c != 0 { self.owner as u8 } else { 0 };
            }
        }
    }
    #[inline]
    pub fn set(&mut self, x: i32, y: i32, c: u32) -> u32 {
        if let Some(i) = self.index(x, y) {
            self.put(i, c);
            0
        } else {
            (c != 0) as u32
        }
    }
    pub fn line(&mut self, c: u32, (mut x, mut y): (i32, i32), (u, v): (i32, i32)) -> u32 {
        let dx = (u - x).abs();
        let dy = -(v - y).abs();
        let sx = (u - x).signum();
        let sy = (v - y).signum();
        let mut err = dx + dy;
        let mut clipped = 0;
        loop {
            clipped += self.set(x, y, c);
            if (x, y) == (u, v) {
                break;
            }
            let e = err * 2;
            if e >= dy {
                err += dy;
                x += sx
            }
            if e <= dx {
                err += dx;
                y += sy
            }
        }
        clipped
    }
}
#[napi(catch_unwind)]
pub fn draw_line(mut img: Surface, c: u32, x: i32, y: i32, u: i32, v: i32) -> Result<u32> {
    img.check()?;
    if [x, y, u, v].iter().any(|a| a.unsigned_abs() > 1 << 22) {
        return Err(Error::from_reason("Line out of range"));
    }
    Ok(img.line(c, (x, y), (u, v)))
}
#[napi(catch_unwind)]
pub fn blit(mut out: Surface, src: Surface, dx: i32, dy: i32, flip: bool) -> Result<u32> {
    out.check()?;
    src.check()?;
    let mut clipped = 0;
    for y in 0..src.h {
        for x in 0..src.w {
            let c = src.data[(y * src.w + x) as usize];
            if c != 0 {
                clipped += out.set(
                    dx.saturating_add(if flip { src.w - 1 - x } else { x }),
                    dy.saturating_add(y),
                    c,
                );
            }
        }
    }
    Ok(clipped)
}
#[napi(catch_unwind)]
pub fn crop(mut out: Surface, src: Surface, x: i32, y: i32) -> Result<()> {
    out.check()?;
    src.check()?;
    let left = x.saturating_neg().clamp(0, out.w);
    let right = src.w.saturating_sub(x).clamp(0, out.w);
    if left >= right {
        return Ok(());
    }
    for j in 0..out.h {
        let v = j.saturating_add(y);
        if v < 0 || v >= src.h {
            continue;
        }
        let start = (j * out.w + left) as usize;
        let from = (v * src.w + left + x) as usize;
        let n = (right - left) as usize;
        // Copies always target a fresh raster.
        let a = out.data.as_ptr_range();
        let b = src.data.as_ptr_range();
        if a.start < b.end && b.start < a.end {
            return Err(Error::from_reason("Cannot crop in place"));
        }
        // SAFETY: disjoint ranges above, synchronous call on private JS buffers.
        unsafe {
            out.data.as_mut()[start..start + n].copy_from_slice(&src.data[from..from + n]);
        }
    }
    Ok(())
}

#[napi(catch_unwind)]
pub fn rotate(
    mut out: Surface,
    src: Surface,
    degrees: f64,
    px: f64,
    py: f64,
    dx: i32,
    dy: i32,
) -> Result<u32> {
    out.matching(&src)?;
    let (s, c) = (degrees * std::f64::consts::PI / 180.).sin_cos();
    let mut min = [f64::INFINITY; 2];
    let mut max = [f64::NEG_INFINITY; 2];
    for x in [0, src.w - 1] {
        for y in [0, src.h - 1] {
            let (u, v) = (x as f64 - px, y as f64 - py);
            for (k, t) in [px + c * u - s * v, py + s * u + c * v]
                .into_iter()
                .enumerate()
            {
                min[k] = min[k].min(t);
                max[k] = max[k].max(t);
            }
        }
    }
    let mut clipped = 0;
    for y in min[1].floor() as i32..=max[1].floor() as i32 {
        for x in min[0].floor() as i32..=max[0].floor() as i32 {
            let (u, v) = (x as f64 - px, y as f64 - py);
            let color = src.get(
                round(px + c * u + s * v) as i32,
                round(py - s * u + c * v) as i32,
            );
            if color != 0 {
                clipped += out.set(x.saturating_add(dx), y.saturating_add(dy), color)
            }
        }
    }
    Ok(clipped)
}

#[napi(catch_unwind)]
pub fn pixel_difference(a: Surface, b: Surface) -> Result<u32> {
    a.matching(&b)?;
    Ok(a.data
        .iter()
        .zip(b.data.iter())
        .filter(|(x, y)| x != y)
        .count() as u32)
}
