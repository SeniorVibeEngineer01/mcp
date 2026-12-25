//! Order matches the public report. Preserve scanning order and prefer one
//! example per category before filling remaining slots with repeated issues.
use crate::{analysis::validate, raster::Surface};
use napi::Result;
use napi_derive::napi;
#[derive(Clone, Copy)]
enum Kind {
    Flicker,
    Gap,
    Stairs,
    Thickness,
    Banding,
    Shade,
    Isolated,
    Cluster,
}
use Kind::*;
#[napi(object)]
pub struct Scan {
    pub counts: Vec<u32>,
    pub findings: Vec<Vec<u32>>,
}

fn luma(c: u32) -> i32 {
    ((c & 255) * 54 + ((c >> 8) & 255) * 183 + ((c >> 16) & 255) * 19) as i32
}
fn island(f: &Surface, start: usize) -> usize {
    let mut todo = [start; 3];
    let mut len = 1;
    let mut pos = 0;
    while pos < len {
        let i = todo[pos] as i32;
        pos += 1;
        let (x, y) = (i % f.w, i / f.w);
        for v in y - 1..=y + 1 {
            for u in x - 1..=x + 1 {
                if let Some(j) = f.index(u, v) {
                    if f.data[j] == 0 || todo[..len].contains(&j) {
                        continue;
                    }
                    if j < start || len == 3 {
                        return 0;
                    }
                    todo[len] = j;
                    len += 1;
                }
            }
        }
    }
    len
}
fn interior(d: &[u32], w: usize, i: usize) -> Option<Kind> {
    let (c, a) = (d[i], d[i - 1]);
    if [a, d[i + 1], d[i - w], d[i + w]].contains(&c) {
        return None;
    }
    let (mut b, mut n) = (0, 0);
    for j in [i - w, i, i + w] {
        for (offset, &v) in d[j - 1..=j + 1].iter().enumerate() {
            if j - 1 + offset == i {
                continue;
            }
            if v == 0 || v == c {
                return None;
            }
            if v == a {
                continue;
            }
            if b != 0 && v != b {
                return None;
            }
            b = v;
            n += 1;
        }
    }
    if c == 0 {
        return Some(Gap);
    }
    if b == 0 {
        return Some(Isolated);
    }
    let (delta, other) = (luma(c) - luma(a), luma(c) - luma(b));
    ((2..=6).contains(&n)
        && delta.signum() == other.signum()
        && delta.abs().min(other.abs()) > (28 * 256).max((delta - other).abs()))
    .then_some(Shade)
}

// Coordinates along the edge (u) and into the fill (v) can be reversed.
fn edge(d: &[u32], i: i32, [u, v, width, height, du, dv]: [i32; 6], report: &mut impl FnMut(Kind)) {
    let pix = |k: i32| d[k as usize];
    let ink = pix(i);
    let outside = pix(i - dv);
    let pair = |k| pix(k) == ink && pix(k - dv) == outside;
    if u > 0 && pair(i - du) {
        if u + 1 >= width || !pair(i + du) {
            return;
        }
        let depth = |j| {
            let mut k = 1;
            while k < 5 && k + v < height && pix(j + k * dv) == ink {
                k += 1
            }
            k
        };
        let center = depth(i);
        let left = depth(i - du);
        if left == center
            || left >= 5
            || center >= 5
            || v + left.max(center) >= height
            || depth(i + du) != left
        {
            return;
        }
        let fill = pix(i + center * dv);
        if fill != 0
            && fill != outside
            && pix(i - du + left * dv) == fill
            && pix(i + du + left * dv) == fill
        {
            report(Thickness)
        }
        return;
    }
    if u == 0 || v < 2 || v + 1 >= height {
        return;
    }
    let mut len = 1;
    while len <= 8 && len + u < width && pair(i + len * du) {
        len += 1
    }
    if len > 8 || len + u >= width {
        return;
    }
    for step in [dv, -dv] {
        let before = i - du - step;
        let after = i + len * du + step;
        if !pair(after) {
            continue;
        }
        if dv > 0 && outside != 0 && v + 2 < height && len >= 2 && u + len + 1 < width {
            let fill = pix(i + dv);
            if fill != 0
                && pix(i + (len - 1) * du + dv) == fill
                && pix(after + dv) == fill
                && pair(after + du)
                && pix(after + du + dv) == fill
            {
                let (a, b, c) = (luma(outside), luma(ink), luma(fill));
                if (a < b && b < c || a > b && b > c) && (a - c).abs() < 170 * 256 {
                    report(Banding)
                }
            }
        }
        if !pair(before) {
            continue;
        }
        let (mut left, mut right) = (1, 1);
        while left < 8 && left < u && pair(before - left * du) {
            left += 1
        }
        while right < 8 && right + u + len < width && pair(after + right * du) {
            right += 1
        }
        if left == right && (len < left || len > left + 1) {
            report(Stairs)
        }
    }
}
fn blink(d: &[u32], prev: &[u32], next: &[u32], i: usize, w: usize) -> bool {
    if prev[i] != next[i] || prev[i] == d[i] {
        return false;
    }
    let mut neighbors = 0;
    for k in [i - 1, i + 1, i - w, i + w] {
        if d[k] != prev[k] || d[k] != next[k] {
            return false;
        }
        if d[k] != 0 {
            neighbors += 1
        }
    }
    neighbors >= 2
}
#[napi(catch_unwind)]
pub fn scan_pixels(frames: Vec<Surface>, limit: u32) -> Result<Scan> {
    validate(&frames)?;
    let mut counts = vec![0; 8];
    let mut findings = Vec::new();
    let mut examples: [Vec<[u32; 3]>; 8] = Default::default();
    let limit = limit as usize;
    for (frame, f) in frames.iter().enumerate() {
        let (w, h) = (f.w, f.h);
        let stride = w as usize;
        let d = &f.data;
        let prev = &frames[(frame + frames.len() - 1) % frames.len()].data;
        let next = &frames[(frame + 1) % frames.len()].data;
        for y in 0..h {
            for x in 0..w {
                let i = (y * w + x) as usize;
                let c = d[i];
                let mut report = |kind: Kind| {
                    let id = kind as usize;
                    counts[id] += 1;
                    let b = &mut examples[id];
                    if b.len() < limit && !b.iter().any(|q| q[1] == x as u32 && q[2] == y as u32) {
                        b.push([frame as u32, x as u32, y as u32])
                    }
                };
                if x > 0 && y > 0 && x + 1 < w && y + 1 < h {
                    if frames.len() > 2 && blink(d, prev, next, i, stride) {
                        report(Flicker)
                    }
                    if let Some(k) = interior(d, stride, i) {
                        report(k)
                    }
                }
                if c == 0 {
                    continue;
                }
                if (x == 0 || d[i - 1] == 0)
                    && (y == 0
                        || d[i - stride] == 0
                            && (x == 0 || d[i - stride - 1] == 0)
                            && (x + 1 == w || d[i - stride + 1] == 0))
                {
                    match island(f, i) {
                        1 => report(Isolated),
                        2 | 3 => report(Cluster),
                        _ => (),
                    }
                }
                if y > 0 && c != d[i - stride] {
                    edge(d, i as i32, [x, y, w, h, 1, w], &mut report)
                }
                if y + 1 < h && c != d[i + stride] {
                    edge(d, i as i32, [x, h - y - 1, w, h, 1, -w], &mut report)
                }
                if x > 0 && c != d[i - 1] {
                    edge(d, i as i32, [y, x, h, w, w, 1], &mut report)
                }
                if x + 1 < w && c != d[i + 1] {
                    edge(d, i as i32, [y, w - x - 1, h, w, w, -1], &mut report)
                }
            }
        }
    }
    for i in 0..examples.iter().map(Vec::len).max().unwrap_or_default() {
        for (k, b) in examples.iter().enumerate() {
            if let Some(&[frame, x, y]) = b.get(i) {
                if findings.len() < limit {
                    findings.push(vec![k as u32, frame, x, y])
                }
            }
        }
    }
    Ok(Scan { counts, findings })
}
