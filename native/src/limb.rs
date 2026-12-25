//! Rasterize two tapered segments as one continuous surface. Depth and
//! shading are resolved separately where the forearm crosses the upper arm.
use crate::{composite::write_z, geometry::V, raster::Surface};
use napi::{bindgen_prelude::Float64Array, Error, Result};
use napi_derive::napi;
#[derive(Clone, Copy, Default)]
struct Sample {
    distance: f64,
    radius: f64,
    light: f64,
}

#[napi(catch_unwind)]
pub fn draw_limb(
    mut img: Surface,
    chain: Vec<i32>,
    colors: Vec<u32>,
    dots: Vec<i32>,
    mut depths: Option<Float64Array>,
    z: Option<Vec<f64>>,
) -> Result<u32> {
    img.check()?;
    if chain.len() != 9
        || chain[..6].iter().any(|v| v.unsigned_abs() > 1 << 22)
        || chain[6..].iter().any(|&v| !(1..=64).contains(&v))
        || colors.len() != 4
        || !dots.len().is_multiple_of(3)
        || depths.as_ref().is_some_and(|d| d.len() != img.data.len())
        || z.as_ref().is_some_and(|v| v.len() != 3)
    {
        return Err(Error::from_reason("Invalid limb dimensions"));
    }
    let width = |k: usize| chain[6 + k] as f64;
    let point = |k: usize| {
        let offset = if chain[6 + k] % 2 == 0 { 0.5 } else { 0. };
        (
            chain[k * 2] as f64 + offset,
            chain[k * 2 + 1] as f64 + offset,
        )
    };
    let pad = (chain[6..].iter().max().unwrap() + 1) / 2;
    let bounds = |k: usize| {
        let values = [chain[k], chain[k + 2], chain[k + 4]];
        (
            values.iter().min().unwrap() - pad,
            values.iter().max().unwrap() + pad + 1,
        )
    };
    let (left, right) = bounds(0);
    let (top, bottom) = bounds(1);
    if (right - left) as i64 * (bottom - top) as i64 > 2_000_000 {
        return Err(Error::from_reason("Limb too large"));
    }
    let stride = (right - left) as usize;
    let mut samples = vec![Sample::default(); stride * (bottom - top) as usize];
    let mut covered = Vec::new();
    for part in 0..2 {
        let (wa, wb) = (width(part), width(part + 1));
        let ((ax, ay), (bx, by)) = (point(part), point(part + 1));
        let collapsed = chain[2 * part..2 * part + 2] == chain[2 * part + 2..2 * part + 4];
        let (vx, vy) = (bx - ax, by - ay);
        let den = vx * vx + vy * vy;
        let pad = wa.max(wb) / 2.;
        for y in (ay.min(by) - pad).ceil() as i32..=(ay.max(by) + pad).floor() as i32 {
            for x in (ax.min(bx) - pad).ceil() as i32..=(ax.max(bx) + pad).floor() as i32 {
                let (dx, dy) = (x as f64 - ax, y as f64 - ay);
                let t = if den > 0. {
                    ((dx * vx + dy * vy) / den).clamp(0., 1.)
                } else {
                    0.
                };
                let radius = (wa + t * (wb - wa)) / 2.;
                let (rx, ry) = (dx - vx * t, dy - vy * t);
                let d = V(rx, ry, 0.).len();
                if d > radius {
                    continue;
                }
                let k = (y - top) as usize * stride + (x - left) as usize;
                let old = samples[k];
                if old.radius == 0. {
                    covered.push((x, y, k))
                }
                if let (Some(buffer), Some(z), Some(i)) = (&mut depths, &z, img.index(x, y)) {
                    let mut depth = if collapsed {
                        z[part].max(z[part + 1])
                    } else {
                        z[part] + t * (z[part + 1] - z[part])
                    };
                    if old.radius != 0. {
                        depth = depth.max(buffer[i])
                    }
                    write_z(buffer, i, depth);
                }
                if old.radius == 0.
                    || if radius == old.radius {
                        d < old.distance
                    } else {
                        d - radius < old.distance - old.radius
                    }
                {
                    samples[k] = Sample {
                        distance: d,
                        radius,
                        light: -(rx + ry) / radius,
                    };
                }
            }
        }
    }
    let mut clipped = 0;
    for (x, y, k) in covered {
        let Sample {
            distance,
            radius,
            light,
        } = samples[k];
        let rim = 0.8f64.min((radius - 1.) * 1.6);
        let shade = if distance > radius - rim {
            0
        } else if light > 0.38 {
            3
        } else if light < -0.15 {
            1
        } else {
            2
        };
        clipped += img.set(x, y, colors[shade]);
    }
    for dot in dots.as_chunks::<3>().0 {
        let x = chain[4].saturating_add(dot[0]);
        let y = chain[5].saturating_add(dot[1]);
        clipped += img.set(x, y, dot[2] as u32);
        if let (Some(buffer), Some(z), Some(i)) = (&mut depths, &z, img.index(x, y)) {
            write_z(buffer, i, z[2])
        }
    }
    Ok(clipped)
}
