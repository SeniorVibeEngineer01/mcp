//! Timed cyclic channels for pose, rotation, depth, and IK targets.
use crate::geometry::round;
use napi::{Error, Result};
use napi_derive::napi;
use serde::Deserialize;

#[derive(Deserialize)]
#[serde(untagged)]
enum Ease {
    Mode(String),
    Handles([f64; 4]),
}
#[derive(Deserialize)]
pub(crate) struct Segment {
    frame: Option<usize>,
    ease: Option<Ease>,
    via: Option<[[f64; 2]; 2]>,
}
fn cubic(a: f64, b: f64, c: f64, d: f64, t: f64) -> f64 {
    let u = 1. - t;
    u * u * u * a + 3. * u * u * t * b + 3. * u * t * t * c + t * t * t * d
}
fn progress(t: f64, ease: &Ease) -> f64 {
    if t == 0. {
        return 0.;
    }
    match ease {
        Ease::Mode(mode) => match mode.as_str() {
            "step" => 0.,
            "smooth" => t * t * (3. - 2. * t),
            _ => t,
        },
        Ease::Handles([x1, y1, x2, y2]) => {
            if x1 == y1 && x2 == y2 {
                return t;
            }
            let (mut lo, mut hi) = (0., 1.);
            for _ in 0..42 {
                let u = (lo + hi) / 2.;
                let x = cubic(0., *x1, *x2, 1., u);
                if x == t {
                    return cubic(0., *y1, *y2, 1., u);
                }
                if x < t {
                    lo = u
                } else {
                    hi = u
                }
            }
            cubic(0., *y1, *y2, 1., (lo + hi) / 2.)
        }
    }
}
pub(crate) fn shortest(d: f64) -> f64 {
    (((d + 180.) % 360.) + 360.) % 360. - 180.
}
#[napi(catch_unwind)]
pub fn sample(
    durations: Vec<f64>,
    frame: f64,
    path: Vec<Vec<f64>>,
    mode: String,
    fk: bool,
    depth_angle: Option<f64>,
    curves: Option<String>,
) -> Result<Vec<f64>> {
    let shapes: Vec<Segment> = if let Some(s) = curves {
        serde_json::from_str(&s).map_err(|e| Error::from_reason(e.to_string()))?
    } else {
        vec![]
    };
    channel(&durations, frame, &path, &mode, fk, depth_angle, &shapes)
}
pub(crate) fn channel(
    durations: &[f64],
    frame: f64,
    path: &[Vec<f64>],
    mode: &str,
    fk: bool,
    depth_angle: Option<f64>,
    shapes: &[Segment],
) -> Result<Vec<f64>> {
    let n = durations.len();
    let valid = |f: f64| f.fract() == 0. && f >= 0. && f < n as f64;
    if path.is_empty() || !valid(frame) || path.iter().any(|r| r.is_empty() || !valid(r[0])) {
        return Err(Error::from_reason(if depth_angle.is_some() {
            "Depth frame outside timeline"
        } else {
            "Keyframe out of bounds"
        }));
    }
    let next = path.iter().position(|k| k[0] > frame).unwrap_or(0);
    let a = &path[(next + path.len() - 1) % path.len()];
    let b = &path[next];
    let start = a[0] as usize;
    let elapsed = |until: usize| {
        let mut ms = 0.;
        for k in 0..(until + n - start) % n {
            ms += durations[(start + k) % n]
        }
        ms
    };
    let shape = shapes.iter().find(|s| s.frame == Some(start));
    let default = Ease::Mode(mode.to_owned());
    let ease = shape
        .and_then(|s| s.ease.as_ref())
        .or_else(|| {
            shapes
                .iter()
                .find(|s| s.frame.is_none())
                .and_then(|s| s.ease.as_ref())
        })
        .unwrap_or(&default);
    let u = if a[0] == b[0] {
        0.
    } else {
        progress(elapsed(frame as usize) / elapsed(b[0] as usize), ease)
    };
    let count = if depth_angle.is_some() {
        a.len().max(b.len()) - 1
    } else {
        3
    };
    Ok((0..count)
        .map(|k| {
            let from = a.get(k + 1).copied().unwrap_or(0.);
            let to = b.get(k + 1).copied().unwrap_or(0.);
            let delta = to - from;
            if let Some(angle) = depth_angle {
                return if (k as f64) < angle || u == 0. {
                    from + delta * u
                } else {
                    shortest(from + shortest(delta) * u)
                };
            }
            if k < 2 {
                if let Some([c, d]) = shape.and_then(|s| s.via) {
                    return round(cubic(from, c[k], d[k], to, u));
                }
            }
            let value = from
                + u * if k == 2 || fk && k == 0 {
                    shortest(delta)
                } else {
                    delta
                };
            if fk || k == 2 {
                value
            } else {
                round(value)
            }
        })
        .collect())
}

#[napi]
pub fn travel(speed: f64, from: f64, to: f64, n: f64) -> f64 {
    let position = |i: f64| (i / n).floor() * round(n * speed) + round((i % n) * speed);
    position(to) - position(from)
}

#[napi(object)]
pub struct Timing {
    pub frames: u32,
    pub duration_ms: u32,
    pub fps: f64,
    pub min_frames: u32,
    pub max_frames: u32,
    pub durations: Vec<u32>,
}
#[napi(catch_unwind)]
pub fn plan_timing(
    width: f64,
    height: f64,
    ms: f64,
    gait: bool,
    wanted: Option<f64>,
    fps: Option<f64>,
) -> Result<Timing> {
    let ticks = round(ms / 10.);
    let duration_ms = ticks * 10.;
    let stride = if gait { 2. } else { 1. };
    let min = ((ticks / 500.).max(if gait { 6. } else { 1. }) / stride).ceil() * stride;
    let max = ((18_000_000. / (width * height))
        .min(if gait { 60. } else { 180. })
        .min(ticks / 2.)
        / stride)
        .floor()
        * stride;
    if min > max {
        return Err(Error::from_reason(
            "Duration outside frame or pixel budget. Change duration or canvas size.",
        ));
    }
    if wanted.is_some() && fps.is_some() {
        return Err(Error::from_reason("Choose frames or fps"));
    }
    let pref = wanted.unwrap_or(duration_ms * fps.unwrap_or(12.) / 1000.);
    let n = (round(pref / stride) * stride).min(max).max(min);
    let tick = |i: u32| round(i as f64 * ticks / n) as u32;
    let frames = n as u32;
    let durations = (0..frames).map(|i| (tick(i + 1) - tick(i)) * 10).collect();
    Ok(Timing {
        frames,
        duration_ms: duration_ms as u32,
        fps: n * 1000. / duration_ms,
        min_frames: min as u32,
        max_frames: max as u32,
        durations,
    })
}

// Shortest exact cyclic representation. Only discard keys when the rounded
// position and unrounded angle are reproduced on the original timeline.
#[napi(catch_unwind)]
pub fn compact(path: Vec<Vec<f64>>, durations: Vec<f64>) -> Result<Vec<Vec<f64>>> {
    let n = path.len();
    if n == 0 || durations.len() != n || n > 180 {
        return Err(Error::from_reason("One sample per frame required"));
    }
    let mut ms = vec![0.; 2 * n + 1];
    for i in 0..2 * n {
        ms[i + 1] = ms[i] + durations[i % n]
    }
    let mut memo = vec![None; n * (n + 1)];
    let get = |i: usize, d: usize| path[i % n].get(d).copied().unwrap_or(0.);
    let mut exact = |i: usize, j: usize| {
        *memo[(i % n) * (n + 1) + (j - i)].get_or_insert_with(|| {
            for k in i + 1..j {
                let t = (ms[k] - ms[i]) / (ms[j] - ms[i]);
                for d in 0..3 {
                    let a = get(i, d);
                    let delta = get(j, d) - a;
                    let value = if d == 2 {
                        a + t * shortest(delta)
                    } else {
                        round(a + t * delta)
                    };
                    if value != get(k, d) {
                        return false;
                    }
                }
            }
            true
        })
    };
    let mut best: Vec<_> = (0..n).collect();
    for start in 0..if n <= 32 { n } else { 1 } {
        let mut cost = vec![n + 1; n + 1];
        let mut prev = vec![0; n + 1];
        cost[0] = 0;
        for end in 1..=n {
            for from in 0..end {
                if cost[from] + 1 < cost[end] && exact(start + from, start + end) {
                    cost[end] = cost[from] + 1;
                    prev[end] = from;
                }
            }
        }
        if cost[n] < best.len() {
            best.clear();
            let mut i = n;
            while i > 0 {
                i = prev[i];
                best.push((start + i) % n)
            }
            if best.len() == 1 {
                break;
            }
        }
    }
    best.sort_unstable();
    Ok(best
        .into_iter()
        .map(|i| {
            let mut row = vec![i as f64];
            row.extend_from_slice(&path[i]);
            row
        })
        .collect())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn long_duration_prefix_error_never_exceeds_one_half_tick() {
        for ticks in [517, 5003, 87654] {
            let plan = plan_timing(32., 32., ticks as f64 * 10., false, None, Some(12.)).unwrap();
            let mut sum = 0;
            for (i, t) in plan.durations.iter().enumerate() {
                sum += t;
                assert!(
                    (sum as f64 - (i + 1) as f64 * ticks as f64 * 10. / plan.frames as f64).abs()
                        <= 5.000001
                );
            }
            assert_eq!(sum, ticks * 10)
        }
    }
}
