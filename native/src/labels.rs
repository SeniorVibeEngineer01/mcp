//! Ownership masks for tracing source pixels through transforms and detecting
//! which arm covers an eye. Label zero is always background.
use crate::raster::Surface;
use napi::{bindgen_prelude::Uint8Array, Error, Result};
use napi_derive::napi;
use std::collections::{HashMap, HashSet};

#[napi(object)]
pub struct Accent {
    pub at: Vec<i32>,
    pub score: f64,
}

#[napi(catch_unwind)]
pub fn accents(img: Surface) -> Result<Vec<Accent>> {
    img.check()?;
    let mut frequency = HashMap::<u32, u32>::new();
    for &color in img.data.iter().filter(|&&c| c != 0) {
        *frequency.entry(color).or_default() += 1
    }
    let mut best = vec![];
    for (i, &c) in img.data.iter().enumerate() {
        if c == 0 || frequency[&c] > 4 {
            continue;
        }
        let (x, y) = (i as i32 % img.w, i as i32 / img.w);
        let (mut sum, mut count, mut same) = (0, 0, false);
        for v in -1..=1 {
            for u in -1..=1 {
                if u == 0 && v == 0 {
                    continue;
                }
                let other = img.get(x + u, y + v);
                if other == 0 {
                    continue;
                }
                same |= other == c;
                count += 1;
                for shift in [0, 8, 16] {
                    let delta = ((c >> shift) & 255u32) as i32 - ((other >> shift) & 255u32) as i32;
                    sum += delta * delta;
                }
            }
        }
        if !same && count >= 3 && sum > count * 72 * 72 {
            best.push(Accent {
                at: vec![x, y],
                score: sum as f64 / frequency[&c] as f64,
            });
            best.sort_by(|a, b| b.score.total_cmp(&a.score));
            best.truncate(2);
        }
    }
    Ok(best)
}

#[napi(catch_unwind)]
pub fn mark_pixels(mut out: Surface, source: Option<Surface>, color: Option<u32>) -> Result<()> {
    out.check()?;
    if let Some(src) = &source {
        out.matching(src)?
    }
    for i in 0..out.data.len() {
        if source.as_ref().unwrap_or(&out).data[i] != 0 {
            // A depth preview may recolor its own raster in place. Keep
            // layer ownership unchanged, including existing transparent holes.
            unsafe { out.data.as_mut()[i] = color.unwrap_or(i as u32 + 1) }
        }
    }
    Ok(())
}

#[napi(catch_unwind)]
pub fn label_hits(img: Surface, labels: Vec<u32>) -> Result<Vec<Vec<Vec<i32>>>> {
    img.check()?;
    let mut hits = vec![vec![]; labels.len()];
    let ids: HashMap<_, _> = labels
        .into_iter()
        .enumerate()
        .map(|(i, id)| (id, i))
        .collect();
    for (i, &label) in img.data.iter().enumerate() {
        if label != 0 {
            if let Some(&j) = ids.get(&label) {
                hits[j].push(vec![i as i32 % img.w, i as i32 / img.w]);
            }
        }
    }
    Ok(hits)
}

#[napi(catch_unwind)]
pub fn overlap_mask(img: Surface, mut occupied: Uint8Array) -> Result<bool> {
    img.check()?;
    if img.data.len() != occupied.len() {
        return Err(Error::from_reason("Invalid occupancy mask"));
    }
    for i in 0..occupied.len() {
        if img.data[i] == 0 {
            continue;
        }
        if occupied[i] != 0 {
            return Ok(true);
        }
        // The temporary occupancy array belongs to this synchronous pass.
        unsafe { occupied.as_mut()[i] = 1 }
    }
    Ok(false)
}

#[napi(catch_unwind)]
pub fn face_coverage(
    mask: Surface,
    owners: Uint8Array,
    eyes: Vec<Vec<i32>>,
) -> Result<Vec<Vec<u32>>> {
    mask.check()?;
    if owners.len() != mask.data.len() || eyes.iter().any(|e| e.len() != 2) {
        return Err(Error::from_reason("Invalid face mask"));
    }
    let mut counts = [(0u32, 0u32); 256];
    for (&label, &owner) in mask.data.iter().zip(owners.iter()) {
        if label == 0 || owner == 0 {
            continue;
        }
        let (x, y) = ((label - 1) % mask.w as u32, (label - 1) / mask.w as u32);
        let (face, eye) = &mut counts[owner as usize];
        if eyes.iter().any(|e| e[0] == x as i32 && e[1] == y as i32) {
            *eye += 1
        }
        if eyes.is_empty()
            || eyes
                .iter()
                .any(|e| e[0].abs_diff(x as i32) <= 3 && e[1].abs_diff(y as i32) <= 3)
        {
            *face += 1
        }
    }
    Ok(counts
        .into_iter()
        .enumerate()
        .filter(|(_, r)| r.0 > 0)
        .map(|(i, (f, e))| vec![i as u32, f, e])
        .collect())
}

#[napi(catch_unwind)]
pub fn tile_bounds(img: Surface) -> Result<Vec<i32>> {
    img.check()?;
    let (mut x0, mut y0, mut x1, mut y1) = (img.w, img.h, -1, -1);
    let mut colors = HashSet::new();
    for (i, &c) in img.data.iter().enumerate() {
        if c == 0 {
            continue;
        }
        let (x, y) = (i as i32 % img.w, i as i32 / img.w);
        x0 = x0.min(x);
        y0 = y0.min(y);
        x1 = x1.max(x);
        y1 = y1.max(y);
        colors.insert(c);
    }
    Ok(vec![x0, y0, x1, y1, colors.len() as i32])
}

#[napi(catch_unwind)]
pub fn sheet_cell(
    mut out: Surface,
    src: Surface,
    placement: Vec<i32>,
    guides: Vec<i32>,
    silhouette: bool,
) -> Result<()> {
    out.check()?;
    src.check()?;
    let &[ox, oy, left, top, scale] = placement.as_slice() else {
        return Err(Error::from_reason("Invalid model sheet placement"));
    };
    if !(1..=64).contains(&scale)
        || ox < 0
        || oy < 0
        || ox > out.w - src.w * scale
        || oy > out.h - src.h * scale
    {
        return Err(Error::from_reason("Model sheet tile outside image"));
    }
    for y in 0..src.h {
        let guide = guides.contains(&y.saturating_sub(top));
        for x in 0..src.w {
            let c = src.get(x, y);
            let ink = if c != 0 {
                if silhouette {
                    0xffedeee8
                } else {
                    c
                }
            } else if guide {
                0xff967459
            } else if x == left {
                0xff635347
            } else {
                0xff43352c
            };
            for row in 0..scale {
                let first = ((oy + y * scale + row) * out.w + ox + x * scale) as usize;
                // The cell extent is checked against the destination above.
                unsafe { out.data.as_mut()[first..first + scale as usize].fill(ink) }
            }
        }
    }
    Ok(())
}
