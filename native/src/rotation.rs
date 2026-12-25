//! Stable integer shear rotation with cyclic minimum-error snapping.
use crate::{geometry::round, raster::Surface};
use napi::{Error, Result};
use napi_derive::napi;
use std::collections::HashMap;
use std::f64::consts::PI;

fn snap(path: Vec<f64>) -> Vec<i32> {
    let n = path.len();
    let first = path[0].floor() as i32;
    let cost = |i: usize, x: i32| {
        let e = x as f64 - path[i];
        if e.abs() > 0.65 {
            f64::INFINITY
        } else {
            e * e
        }
    };
    let change = |a, b| if a == b { 0. } else { 0.16 };
    let mut out = vec![0; n];
    let mut best = f64::INFINITY;
    let mut choices = vec![[0, 0]; n];
    for start in [first, first + 1] {
        let mut scores = [f64::INFINITY; 2];
        scores[(start - first) as usize] = cost(0, start);
        let mut prev = first;
        for i in 1..n {
            let base = path[i].floor() as i32;
            let [a, b] = scores;
            for (t, score) in scores.iter_mut().enumerate() {
                let x = base + t as i32;
                let low = a + change(prev, x);
                let high = b + change(prev + 1, x);
                choices[i][t] = usize::from(low > high);
                *score = low.min(high) + cost(i, x)
            }
            prev = base;
        }
        let a = scores[0] + change(prev, start);
        let b = scores[1] + change(prev + 1, start);
        if a.min(b) >= best {
            continue;
        }
        best = a.min(b);
        let mut side = usize::from(a > b);
        for i in (0..n).rev() {
            out[i] = path[i].floor() as i32 + side as i32;
            side = choices[i][side]
        }
    }
    out
}
struct Factors {
    flip: i32,
    slopes: [f64; 2],
    cos: f64,
    sin: f64,
}
impl Factors {
    fn new(degrees: f64) -> Self {
        let angle = ((degrees % 360.) + 360.) % 360.;
        let flip = if angle > 90. && angle <= 270. { -1 } else { 1 };
        let rad = (angle
            - if flip < 0 {
                180.
            } else if angle > 270. {
                360.
            } else {
                0.
            })
            * PI
            / 180.;
        Self {
            flip,
            slopes: [-(rad / 2.).tan(), rad.sin()],
            cos: flip as f64 * rad.cos(),
            sin: flip as f64 * rad.sin(),
        }
    }
}
#[napi]
pub struct RotationPlan {
    factors: Vec<Factors>,
    shears: [HashMap<i32, Vec<i32>>; 2],
    details: HashMap<(i32, i32), [Vec<i32>; 2]>,
}
impl RotationPlan {
    fn shear(&mut self, axis: usize, offset: i32, i: usize) -> i32 {
        let d = offset.abs();
        let path = self.shears[axis].entry(d).or_insert_with(|| {
            snap(
                self.factors
                    .iter()
                    .map(|t| t.slopes[axis] * d as f64)
                    .collect(),
            )
        });
        if offset < 0 {
            -path[i]
        } else {
            path[i]
        }
    }
    fn detail(&mut self, x: i32, y: i32, i: usize) -> (i32, i32) {
        let p = self.details.entry((x, y)).or_insert_with(|| {
            [
                snap(
                    self.factors
                        .iter()
                        .map(|t| x as f64 * t.cos - y as f64 * t.sin)
                        .collect(),
                ),
                snap(
                    self.factors
                        .iter()
                        .map(|t| x as f64 * t.sin + y as f64 * t.cos)
                        .collect(),
                ),
            ]
        });
        (p[0][i], p[1][i])
    }
}
#[napi]
impl RotationPlan {
    #[napi(constructor)]
    pub fn new(angles: Vec<f64>) -> Self {
        Self {
            factors: angles.into_iter().map(Factors::new).collect(),
            shears: Default::default(),
            details: HashMap::new(),
        }
    }
    #[napi(catch_unwind)]
    pub fn rotate(
        &mut self,
        mut out: Surface,
        src: Surface,
        frame: u32,
        placement: Vec<i32>,
        protect: Vec<i32>,
    ) -> Result<u32> {
        out.matching(&src)?;
        let frame = frame as usize;
        let &[px, py, dx, dy] = placement.as_slice() else {
            return Err(Error::from_reason("Invalid placement"));
        };
        if frame >= self.factors.len() || placement.iter().any(|a| a.unsigned_abs() > 1 << 20) {
            return Err(Error::from_reason("Invalid rotation frame"));
        }
        let flip = self.factors[frame].flip;
        let n = src.data.len();
        let w = src.w as usize;
        let mut positions = vec![(0, 0); n];
        let mut owners = if protect.is_empty() {
            vec![]
        } else {
            vec![None; n]
        };
        for (i, p) in positions.iter_mut().enumerate() {
            if src.data[i] == 0 {
                continue;
            }
            let mut x = flip * ((i % w) as i32 - px);
            let mut y = flip * ((i / w) as i32 - py);
            x += self.shear(0, y, frame);
            y += self.shear(1, x, frame);
            x += self.shear(0, y, frame);
            *p = (px + x + dx, py + y + dy);
            if !owners.is_empty() {
                if let Some(j) = out.index(p.0, p.1) {
                    owners[j] = Some(i)
                }
            }
        }
        // Swap displaced ink into the freed slot. Earlier pins take priority.
        let mut pinned = vec![false; n];
        for p in protect.as_chunks::<2>().0 {
            let (x, y) = (p[0], p[1]);
            let Some(i) = src.index(x, y) else { continue };
            if src.data[i] == 0 {
                continue;
            }
            let (u, v) = self.detail(x - px, y - py, frame);
            let target = (px + u + dx, py + v + dy);
            let j = out.index(target.0, target.1);
            let other = j.and_then(|j| owners[j]);
            pinned[i] = true;
            if let Some(o) = other {
                if pinned[o] {
                    continue;
                }
                positions[o] = positions[i]
            }
            if let Some(k) = out.index(positions[i].0, positions[i].1) {
                owners[k] = other
            }
            if let Some(k) = j {
                owners[k] = Some(i)
            }
            positions[i] = target;
        }
        let mut clipped = 0;
        for (i, &(x, y)) in positions.iter().enumerate() {
            if src.data[i] != 0 {
                clipped += out.set(x, y, src.data[i])
            }
        }
        // Repair only empty gaps along formerly connected strokes.
        let mut bridge = |i: usize, j: usize| {
            if src.data[j] == 0 {
                return;
            }
            let (x, y) = positions[i];
            let (u, v) = (positions[j].0 - x, positions[j].1 - y);
            let n = u.abs().max(v.abs());
            for t in 1..n {
                let at = |a: i32, d: i32| round(a as f64 + d as f64 * t as f64 / n as f64) as i32;
                if let Some(k) = out.index(at(x, u), at(y, v)) {
                    if out.data[k] != 0 {
                        continue;
                    }
                    let from = if pinned[i] {
                        j
                    } else if pinned[j] || t * 2 < n {
                        i
                    } else {
                        j
                    };
                    out.put(k, src.data[from]);
                }
            }
        };
        for i in 0..n {
            if src.data[i] == 0 {
                continue;
            }
            let x = i % w;
            if x + 1 < w {
                bridge(i, i + 1)
            }
            if i + w >= n {
                continue;
            }
            bridge(i, i + w);
            if src.data[i + w] == 0 {
                if x > 0 && src.data[i - 1] == 0 {
                    bridge(i, i + w - 1)
                }
                if x + 1 < w && src.data[i + 1] == 0 {
                    bridge(i, i + w + 1)
                }
            }
        }
        Ok(clipped)
    }
}
