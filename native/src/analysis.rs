use crate::{geometry::round, raster::Surface};
use napi::{Error, Result};
use napi_derive::napi;
use std::collections::{HashMap, HashSet};

#[napi(object)]
#[derive(Default)]
pub struct Analysis {
    pub colors: u32,
    pub empty: Vec<u32>,
    pub duplicates: Vec<u32>,
    pub jumps: Vec<u32>,
    pub rare: Vec<u32>,
    pub changes: Vec<u32>,
}
pub fn validate(frames: &[Surface]) -> Result<()> {
    for f in frames {
        f.matching(&frames[0])?
    }
    Ok(())
}
#[napi(catch_unwind)]
pub fn analyze(frames: Vec<Surface>) -> Result<Analysis> {
    validate(&frames)?;
    let mut a = Analysis::default();
    let mut first = HashMap::new();
    let mut palette = Vec::new();
    let n = frames.len();
    let mut centers = Vec::with_capacity(n);
    let mut candidates = Vec::new();
    for (i, f) in frames.iter().enumerate() {
        let prev = &frames[(i + n - 1) % n];
        let (mut sx, mut sy, mut size, mut union, mut changed) = (0u64, 0u64, 0u32, 0u32, 0u32);
        for (j, (&c, &p)) in f.data.iter().zip(prev.data.iter()).enumerate() {
            if c != 0 {
                let seen = first.entry(c).or_insert_with(|| {
                    palette.push(c);
                    i
                });
                if *seen != i {
                    *seen = usize::MAX
                }
                sx += (j % f.w as usize) as u64;
                sy += (j / f.w as usize) as u64;
                size += 1;
            }
            union += (c != 0 || p != 0) as u32;
            changed += (c != p) as u32;
        }
        if size == 0 {
            a.empty.push(i as u32)
        }
        if changed == 0 && n > 1 {
            a.duplicates.push(i as u32)
        }
        centers.push((
            sx as f64 / size.max(1) as f64,
            sy as f64 / size.max(1) as f64,
        ));
        if changed * 4 > union * 3 {
            candidates.push((i, size))
        }
        a.changes.push(changed);
    }
    // Align the centroids before deciding if a large change is a discontinuity.
    for (i, size) in candidates {
        let f = &frames[i];
        let j = (i + n - 1) % n;
        let dx = round(centers[i].0 - centers[j].0) as i32;
        let dy = round(centers[i].1 - centers[j].1) as i32;
        let mut jump = size == 0 || dx.abs() * 10 > f.w * 3 || dy.abs() * 10 > f.h * 3;
        if !jump {
            let (mut diff, mut union) = (0, 0);
            for y in 0..f.h {
                for x in 0..f.w {
                    let (c, b) = (f.get(x, y), frames[j].get(x - dx, y - dy));
                    diff += i64::from(c != b);
                    union += i64::from(c != 0 || b != 0);
                }
            }
            jump = diff * 4 > union * 3;
        }
        if jump {
            a.jumps.push(i as u32)
        }
    }
    a.colors = palette.len() as u32;
    if n > 2 {
        a.rare = palette
            .into_iter()
            .filter(|c| first[c] != usize::MAX)
            .collect()
    }
    Ok(a)
}

#[napi(object)]
#[derive(Default, Clone)]
pub struct Area {
    pub n: u32,
    pub sx: f64,
    pub sy: f64,
    pub left: i32,
    pub top: i32,
    pub right: i32,
    pub bottom: i32,
}
#[napi(catch_unwind)]
pub fn areas(f: Surface, x: i32, y: i32, w: i32, h: i32, colors: Vec<u32>) -> Result<Vec<Area>> {
    f.check()?;
    if x < 0 || y < 0 || w < 0 || h < 0 || x.saturating_add(w) > f.w || y.saturating_add(h) > f.h {
        return Err(Error::from_reason("Invalid scan area"));
    }
    let mut bins = vec![
        Area {
            left: f.w,
            top: f.h,
            ..Default::default()
        };
        colors.len().max(1)
    ];
    let index: HashMap<_, _> = colors
        .into_iter()
        .enumerate()
        .map(|(i, c)| (c, i))
        .collect();
    for v in y..y + h {
        for u in x..x + w {
            let c = f.get(u, v);
            if c == 0 {
                continue;
            }
            let slot = if index.is_empty() {
                0
            } else if let Some(i) = index.get(&c) {
                *i
            } else {
                continue;
            };
            let b = &mut bins[slot];
            b.n += 1;
            b.sx += u as f64;
            b.sy += v as f64;
            b.left = b.left.min(u);
            b.top = b.top.min(v);
            b.right = b.right.max(u);
            b.bottom = b.bottom.max(v);
        }
    }
    Ok(bins)
}

// Follow the actual 8-connected ink, including authored erasures and hand pixels.
#[napi(catch_unwind)]
pub fn connected(f: Surface, chain: Vec<i32>, hand: Option<Vec<u32>>) -> Result<bool> {
    f.check()?;
    let &[x, y, jx, jy, tx, ty] = chain.as_slice() else {
        return Err(Error::from_reason("Invalid chain"));
    };
    if f.get(x, y) == 0 || f.get(jx, jy) == 0 || f.get(tx, ty) == 0 {
        return Ok(false);
    }
    let root = (y * f.w + x) as usize;
    let middle = (jy * f.w + jx) as usize;
    let tip = (ty * f.w + tx) as usize;
    let mut seen = vec![false; f.data.len()];
    seen[root] = true;
    let mut todo = vec![root];
    let mut attached = hand.is_none();
    let points: HashSet<_> = hand.unwrap_or_default().into_iter().collect();
    while let Some(i) = todo.pop() {
        attached |= points.contains(&(i as u32));
        if attached && seen[middle] && seen[tip] {
            return Ok(true);
        }
        let (x, y) = (i as i32 % f.w, i as i32 / f.w);
        for b in y - 1..=y + 1 {
            for a in x - 1..=x + 1 {
                if let Some(j) = f.index(a, b) {
                    if !seen[j] && f.data[j] != 0 {
                        seen[j] = true;
                        todo.push(j)
                    }
                }
            }
        }
    }
    Ok(false)
}
#[napi(object)]
pub struct Contact {
    pub sole: i32,
    pub contact: bool,
}
#[napi(catch_unwind)]
pub fn foot_contact(
    f: Surface,
    x: i32,
    y: i32,
    floor: i32,
    side: i32,
    down: i32,
    pivot: Option<i32>,
) -> Result<Contact> {
    f.check()?;
    let sole = f
        .data
        .iter()
        .rposition(|c| *c != 0)
        .map_or(-1, |i| i as i32 / f.w);
    let contact = sole == floor
        && if let Some(px) = pivot {
            y.saturating_add(down) == floor && f.get(x.saturating_add(px), floor) != 0
        } else {
            sole >= y
                && sole <= y.saturating_add(down)
                && (x.saturating_sub(side).max(0)..=x.saturating_add(side).min(f.w - 1))
                    .any(|u| f.get(u, sole) != 0)
        };
    Ok(Contact { sole, contact })
}
#[napi(catch_unwind)]
pub fn eye_candidates(f: Surface) -> Result<Vec<Vec<i32>>> {
    f.check()?;
    let light = |v: u32| {
        (v & 255) as f64 * 0.299
            + ((v >> 8) & 255) as f64 * 0.587
            + ((v >> 16) & 255) as f64 * 0.114
    };
    let mut candidates = Vec::new();
    for y in 1..f.h - 1 {
        for x in 1..f.w - 1 {
            let v = f.get(x, y);
            if v == 0 || light(v) > 110. {
                continue;
            }
            let mut sum = 0.;
            let mut n = 0;
            for b in y - 1..=y + 1 {
                for a in x - 1..=x + 1 {
                    let c = f.get(a, b);
                    let diff = light(c) - light(v);
                    if c != 0 && diff > 15. {
                        n += 1;
                        sum += diff
                    }
                }
            }
            if n == 8 && sum > 520. {
                candidates.push((sum, x, y))
            }
        }
    }
    candidates.sort_by(|a, b| b.0.total_cmp(&a.0));
    Ok(candidates
        .into_iter()
        .take(2)
        .map(|(_, x, y)| vec![x, y])
        .collect())
}
