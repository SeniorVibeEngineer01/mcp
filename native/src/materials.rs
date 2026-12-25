use crate::{
    geometry::{round, V},
    raster::Surface,
};
use napi::{Error, Result};
use napi_derive::napi;
use std::collections::HashMap;

#[napi(object, object_to_js = false)]
pub struct Light {
    pub x: f64,
    pub y: f64,
    pub amount: f64,
    pub radius: f64,
}
#[napi(object, object_to_js = false)]
pub struct Material {
    pub base: Vec<u32>,
    pub lit: Vec<u32>,
    pub lights: Vec<Light>,
    pub rim: f64,
    pub response: f64,
}

// Apply the combined lighting once, always against the original palette ramp.
#[napi(catch_unwind)]
pub fn illuminate(mut image: Surface, materials: Vec<Material>) -> Result<()> {
    image.check()?;
    let mut masks = HashMap::new();
    for m in &materials {
        if m.base.len() != m.lit.len() {
            return Err(Error::from_reason("Mismatched material ramp"));
        }
        for (index, &color) in m.base.iter().enumerate() {
            masks.insert(color, (m, index));
        }
    }
    if masks.is_empty() {
        return Ok(());
    }
    for i in 0..image.data.len() {
        let Some(&(m, index)) = masks.get(&image.data[i]) else {
            continue;
        };
        let (x, y) = (i as i32 % image.w, i as i32 / image.w);
        let mut shift = 0.;
        for l in &m.lights {
            let (dx, dy) = (l.x - x as f64, l.y - y as f64);
            let distance = V(dx, dy, 0.).len();
            if distance >= l.radius {
                continue;
            }
            let mut contribution = l.amount * (1. - distance / l.radius);
            if m.rim != 0. {
                let ex = if image.get(x + dx.signum() as i32, y) == 0 {
                    dx.abs()
                } else {
                    0.
                };
                let ey = if image.get(x, y + dy.signum() as i32) == 0 {
                    dy.abs()
                } else {
                    0.
                };
                contribution *= 1. - m.rim
                    + m.rim
                        * if distance != 0. {
                            V(ex, ey, 0.).len() / distance
                        } else {
                            0.
                        };
            }
            shift += contribution;
        }
        let change = shift.signum() * round(shift.abs() * m.response);
        if change != 0. {
            let ramp = if change > 0. { &m.lit } else { &m.base };
            let at = (index as f64 + change).clamp(0., (ramp.len() - 1) as f64) as usize;
            image.put(i, ramp[at])
        }
    }
    Ok(())
}

#[napi(catch_unwind)]
pub fn deform(
    mut out: Surface,
    src: Surface,
    pose: Vec<f64>,
    anchor: Option<Vec<i32>>,
    pins: Vec<i32>,
) -> Result<u32> {
    out.matching(&src)?;
    let &[sx, sy, dx, dy] = pose.as_slice() else {
        return Err(Error::from_reason("Invalid deformation"));
    };
    if !(0.01..=10.).contains(&sx) || !(0.01..=10.).contains(&sy) {
        return Err(Error::from_reason("Invalid scale"));
    }
    let (mut l, mut r, mut t, mut b) = (src.w, -1, src.h, -1);
    for (i, &c) in src.data.iter().enumerate() {
        if c != 0 {
            let (x, y) = (i as i32 % src.w, i as i32 / src.w);
            l = l.min(x);
            r = r.max(x);
            t = t.min(y);
            b = b.max(y);
        }
    }
    if r < l {
        return Ok(0);
    }
    let (ax, ay) = if let Some(a) = anchor {
        (a[0], a[1])
    } else {
        ((l + r) / 2, b)
    };
    let fx = |x: i32| ax + dx as i32 + round((x - ax) as f64 * sx) as i32;
    let fy = |y: i32| ay + dy as i32 + round((y - ay) as f64 * sy) as i32;
    let mut clipped = 0;
    // Inverse mapping fills expansion. Forward mapping recovers compressed lines.
    for y in fy(t)..=fy(b) {
        let v = ay + round(((y - ay) as f64 - dy) / sy) as i32;
        for x in fx(l)..=fx(r) {
            let u = ax + round(((x - ax) as f64 - dx) / sx) as i32;
            let c = src.get(u, v);
            if c != 0 {
                clipped += out.set(x, y, c)
            }
        }
    }
    for y in t..=b {
        for x in l..=r {
            let c = src.get(x, y);
            if c != 0 && out.get(fx(x), fy(y)) == 0 {
                clipped += out.set(fx(x), fy(y), c)
            }
        }
    }
    for p in pins.as_chunks::<2>().0 {
        let c = src.get(p[0], p[1]);
        if c != 0 {
            clipped += out.set(fx(p[0]), fy(p[1]), c)
        }
    }
    Ok(clipped)
}

#[napi(catch_unwind)]
pub fn smear(mut img: Surface, path: Vec<f64>, palette: Vec<u32>, width: f64) -> Result<u32> {
    img.check()?;
    if path.len() < 4
        || path.len() > 32
        || path.iter().any(|d| d.abs() > 2048.)
        || palette.is_empty()
        || palette.len() > 256
        || !(1. ..=128.).contains(&width)
    {
        return Err(Error::from_reason("Invalid smear path"));
    }
    let controls: Vec<_> = path
        .as_chunks::<2>()
        .0
        .iter()
        .map(|p| V(p[0], p[1], 0.))
        .collect();
    let mut points = controls.clone();
    let mut coverage = vec![0; img.data.len()];
    let distance: f64 = controls.windows(2).map(|p| (p[1] - p[0]).len()).sum();
    let samples = (2. * distance).ceil().max(1.) as usize;
    let mut clipped = 0;
    for step in 0..=samples {
        let t = step as f64 / samples as f64;
        points.copy_from_slice(&controls);
        for n in (1..points.len()).rev() {
            for i in 0..n {
                points[i] = points[i].mix(points[i + 1], t)
            }
        }
        let V(x, y, _) = points[0];
        let radius = (width - 1.) * t.sqrt() / 2.;
        for v in round(y - radius) as i32..=round(y + radius) as i32 {
            for u in round(x - radius) as i32..=round(x + radius) as i32 {
                let r = V(u as f64 - x, v as f64 - y, 0.).len();
                if r > radius + 0.5 && (u != round(x) as i32 || v != round(y) as i32) {
                    continue;
                }
                let level = palette
                    .len()
                    .min(((1. - r / (radius + 0.5)) * palette.len() as f64).floor() as usize + 1);
                if let Some(i) = img.index(u, v) {
                    if level <= coverage[i] {
                        continue;
                    }
                    coverage[i] = level;
                }
                clipped += img.set(u, v, palette[level - 1])
            }
        }
    }
    Ok(clipped)
}
