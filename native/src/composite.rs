use crate::{geometry::round, raster::Surface};
use napi::{bindgen_prelude::Float64Array, Error, Result};
use napi_derive::napi;

#[napi(object, object_to_js = false)]
pub struct Cell {
    pub x: i32,
    pub y: i32,
    pub w: i32,
    pub h: i32,
    pub dx: i32,
    pub dy: i32,
    pub scale: i32,
    pub border: i32,
}
#[napi(catch_unwind)]
pub fn preview_cell(
    mut out: Surface,
    image: Surface,
    cell: Cell,
    prev: Option<Surface>,
    next: Option<Surface>,
) -> Result<()> {
    out.check()?;
    image.check()?;
    for ghost in [&prev, &next].into_iter().flatten() {
        image.matching(ghost)?
    }
    let Cell {
        x,
        y,
        w,
        h,
        dx,
        dy,
        scale,
        border,
    } = cell;
    if w <= 0
        || h <= 0
        || scale <= 0
        || border < 0
        || dx < border
        || dy < border
        || dx as i64 + w as i64 * scale as i64 + border as i64 > out.w as i64
        || dy as i64 + h as i64 * scale as i64 + border as i64 > out.h as i64
    {
        return Err(Error::from_reason("Invalid preview cell"));
    }
    if border > 0 {
        for j in dy - border..dy + h * scale + border {
            for i in dx - border..dx + w * scale + border {
                out.put((j * out.w + i) as usize, 0xff61c0ff)
            }
        }
    }
    for j in 0..h {
        for i in 0..w {
            let (u, v) = (x.saturating_add(i), y.saturating_add(j));
            let ink = image.get(u, v);
            let c = if ink != 0 {
                ink
            } else if prev.as_ref().is_some_and(|p| p.get(u, v) != 0) {
                0xff7759c0
            } else if next.as_ref().is_some_and(|p| p.get(u, v) != 0) {
                0xffb3aa49
            } else if (i / 4 + j / 4) % 2 == 0 {
                0xff604e49
            } else {
                0xff564540
            };
            for sy in 0..scale {
                let start = ((dy + j * scale + sy) * out.w + dx + i * scale) as usize;
                // SAFETY: the preview sheet is a private synchronous output, no other slices held.
                unsafe { out.data.as_mut()[start..start + scale as usize].fill(c) }
            }
        }
    }
    Ok(())
}
#[napi(object, object_to_js = false)]
pub struct Camera {
    pub dx: i32,
    pub dy: i32,
    pub zoom: i32,
    pub flip: bool,
    pub tile_x: bool,
    pub tile_y: bool,
}
fn depth_size(z: &Float64Array, img: &Surface) -> Result<()> {
    if z.len() != img.data.len() {
        return Err(Error::from_reason("Invalid depth buffer"));
    }
    Ok(())
}
// Depth buffers, like colors, are ordinary non-shared typed arrays. Keep each
// mutable borrow local to a single write, with no callbacks or other live slices.
pub fn write_z(z: &mut Float64Array, i: usize, d: f64) {
    // SAFETY: see above.
    unsafe { z.as_mut()[i] = d }
}
#[napi(catch_unwind)]
pub fn camera_blit(
    mut out: Surface,
    src: Surface,
    view: Camera,
    depth: Option<Float64Array>,
    mut surface: Option<Float64Array>,
) -> Result<()> {
    out.check()?;
    src.check()?;
    if let Some(z) = &surface {
        depth_size(z, &out)?
    }
    if let Some(z) = &depth {
        depth_size(z, &src)?
    }
    let Camera {
        dx,
        dy,
        zoom,
        flip,
        tile_x,
        tile_y,
    } = view;
    if !(1..=512).contains(&zoom) {
        return Err(Error::from_reason("Invalid zoom"));
    }
    for y in 0..out.h {
        let mut v = y.saturating_sub(dy).div_euclid(zoom);
        if tile_y {
            v = v.rem_euclid(src.h)
        }
        if v < 0 || v >= src.h {
            continue;
        }
        for x in 0..out.w {
            let mut u = x.saturating_sub(dx).div_euclid(zoom);
            if tile_x {
                u = u.rem_euclid(src.w)
            }
            if u < 0 || u >= src.w {
                continue;
            }
            let k = (v * src.w + if flip { src.w - 1 - u } else { u }) as usize;
            let color = src.data[k];
            if color == 0 {
                continue;
            }
            let i = (y * out.w + x) as usize;
            out.put(i, color);
            if let (Some(from), Some(to)) = (&depth, &mut surface) {
                write_z(to, i, from[k])
            }
        }
    }
    Ok(())
}
#[napi]
pub fn depth_color(z: f64) -> u32 {
    let t = (z / 6.).tanh();
    let red = 255 - round(211. * (-t).max(0.)) as u32;
    let green = 255 - round(if t > 0. { 141. * t } else { -103. * t }) as u32;
    let blue = 255 - round(205. * t.max(0.)) as u32;
    0xff000000 | (blue << 16) | (green << 8) | red
}
#[napi(catch_unwind)]
pub fn depth_blit(
    mut out: Surface,
    src: Surface,
    mut buffer: Float64Array,
    base: f64,
    diagnostic: bool,
    values: Option<Float64Array>,
    labels: Option<Surface>,
) -> Result<()> {
    out.matching(&src)?;
    depth_size(&buffer, &out)?;
    if let Some(l) = &labels {
        out.matching(l)?
    }
    for i in 0..src.data.len() {
        let c = src.data[i];
        if c == 0 {
            continue;
        }
        let k = labels
            .as_ref()
            .map_or(i, |l| l.data[i].wrapping_sub(1) as usize);
        let z = base
            + values
                .as_ref()
                .and_then(|v| v.get(k))
                .copied()
                .unwrap_or(0.);
        if z < buffer[i] - 1e-8 {
            continue;
        }
        write_z(&mut buffer, i, z);
        out.put(i, if diagnostic { depth_color(z) } else { c });
    }
    Ok(())
}

#[napi(catch_unwind)]
pub fn project_plane(
    mut out: Surface,
    src: Surface,
    mut z: Float64Array,
    transform: Vec<f64>,
) -> Result<u32> {
    out.matching(&src)?;
    depth_size(&z, &out)?;
    let &[px, py, ox, oy, xx, xy, xz, yx, yy, yz] = transform.as_slice() else {
        return Err(Error::from_reason("Invalid plane"));
    };
    let det = xx * yy - xy * yx;
    // SAFETY: exclusive synchronous fill before reading any texels.
    unsafe { z.as_mut().fill(f64::NEG_INFINITY) }
    let mut clipped = 0;
    let mut put = |out: &mut Surface, u: i32, v: i32, x: i32, y: i32| {
        let c = src.get(u, v);
        if c == 0 {
            return;
        }
        if let Some(at) = out.index(x, y) {
            let d = (u as f64 - px) * xz + (v as f64 - py) * yz;
            if d >= z[at] {
                write_z(&mut z, at, d);
                out.put(at, c)
            }
        } else {
            clipped += 1
        }
    };
    let (mut l, mut r, mut t, mut b) = (src.w, -1, src.h, -1);
    for v in 0..src.h {
        for u in 0..src.w {
            if src.get(u, v) == 0 {
                continue;
            }
            let x = round(ox + (u as f64 - px) * xx + (v as f64 - py) * yx) as i32;
            let y = round(oy + (u as f64 - px) * xy + (v as f64 - py) * yy) as i32;
            l = l.min(x);
            r = r.max(x);
            t = t.min(y);
            b = b.max(y);
            put(&mut out, u, v, x, y)
        }
    }
    if det.abs() > 1e-8 {
        for y in t.max(0)..=b.min(out.h - 1) {
            for x in l.max(0)..=r.min(out.w - 1) {
                if out.get(x, y) != 0 {
                    continue;
                }
                let u = px + ((x as f64 - ox) * yy - (y as f64 - oy) * yx) / det;
                let v = py + ((y as f64 - oy) * xx - (x as f64 - ox) * xy) / det;
                put(&mut out, round(u) as i32, round(v) as i32, x, y)
            }
        }
    }
    Ok(clipped)
}
