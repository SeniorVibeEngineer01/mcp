//! Contact and motion diagnostics share the spatial solver's capsule geometry.
use crate::geometry::{pair, round, Capsule, V};
use napi::{Error, Result};
use napi_derive::napi;
use serde::{Deserialize, Serialize};
use std::f64::consts::PI;

#[napi(catch_unwind)]
pub fn closest_pair(input: Vec<f64>) -> Result<Vec<Vec<f64>>> {
    let &[x, y, z, a, b, c, u, v, w, p, q, r] = input.as_slice() else {
        return Err(Error::from_reason("Expected four 3D points"));
    };
    let (l, r) = pair(V(x, y, z), V(a, b, c), V(u, v, w), V(p, q, r));
    Ok(vec![vec![l.0, l.1, l.2], vec![r.0, r.1, r.2]])
}
#[derive(Deserialize)]
struct Shape {
    #[serde(flatten)]
    capsule: Capsule,
    name: String,
    part: Option<String>,
    exclude: Option<Vec<String>>,
    owner: Option<String>,
}
#[napi(catch_unwind)]
pub fn penetration(input: String, upper: bool) -> Result<f64> {
    let [a, b]: [Capsule; 2] =
        serde_json::from_str(&input).map_err(|e| Error::from_reason(e.to_string()))?;
    Ok(a.penetration(b, upper))
}
#[derive(Deserialize)]
struct CollisionTest {
    shapes: Vec<Shape>,
    prior: Vec<Option<Capsule>>,
    volumes: usize,
}
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Contact<'a> {
    limb: &'a str,
    part: &'a str,
    other: &'a str,
    #[serde(skip_serializing_if = "Option::is_none")]
    other_part: Option<&'a str>,
    penetration: f64,
    #[serde(skip_serializing_if = "Option::is_none")]
    swept: Option<bool>,
}
#[napi(catch_unwind)]
pub fn contacts(input: String) -> Result<String> {
    let data: CollisionTest =
        serde_json::from_str(&input).map_err(|e| Error::from_reason(e.to_string()))?;
    let mut hits = Vec::new();
    for i in data.volumes..data.shapes.len() {
        let s = &data.shapes[i];
        let Some(limb) = s.owner.as_deref() else {
            continue;
        };
        let part = s.part.as_deref().unwrap_or("lower");
        let upper = part == "upper";
        let upto = if upper { i } else { i.saturating_sub(1) };
        for (j, o) in data.shapes[..upto].iter().enumerate() {
            if o.exclude
                .as_ref()
                .is_some_and(|x| x.iter().any(|k| k == limb))
            {
                continue;
            }
            let prev = data
                .prior
                .get(i)
                .copied()
                .flatten()
                .zip(data.prior.get(j).copied().flatten());
            let hit = s.capsule.swept(o.capsule, upper, prev);
            if hit > 1e-5 {
                hits.push(Contact {
                    limb,
                    part,
                    other: &o.name,
                    other_part: o.part.as_deref(),
                    penetration: (hit * 100.).ceil() / 100.,
                    swept: (s.capsule.penetration(o.capsule, upper) < 1e-5).then_some(true),
                })
            }
        }
    }
    serde_json::to_string(&hits).map_err(|e| Error::from_reason(e.to_string()))
}

type Chain = [V; 3];
fn ankle(p: Chain) -> V {
    p[2] - p[0]
}
fn height(p: Chain) -> f64 {
    (p[1] - p[0]).perp(ankle(p).unit(V(0., 1., 0.))).len()
}
fn hundredths(v: f64) -> f64 {
    round(v * 100.) / 100.
}
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Knee {
    at: usize,
    ankle_pixels: f64,
    sideways_pixels: f64,
    #[serde(skip_serializing_if = "Option::is_none")]
    curve_error: Option<f64>,
}
fn knee_pop(
    poses: &[Option<Chain>],
    ms: &[f64],
    i: usize,
    pixels: f64,
    ratio: f64,
) -> Option<Knee> {
    let n = poses.len();
    let from = (i + n - 1) % n;
    let (a, b) = (poses[from]?, poses[i]?);
    let travel = (ankle(a) - ankle(b)).len();
    if pixels < ratio * travel {
        return None;
    }
    let (ha, hb) = (height(a), height(b));
    let sideways = (hb - ha).abs();
    if sideways < 2.5 || ha.min(hb) > 0.75f64.max(sideways * 0.25) {
        return None;
    }
    let at = if ha < hb { from } else { i };
    let peak = poses[at]?;
    let span = ankle(peak).len();
    if span == 0. || span < 0.97 * ((peak[1] - peak[0]).len() + (peak[2] - peak[1]).len()) {
        return None;
    }
    let prev = (at + n - 1) % n;
    let next = (at + 1) % n;
    let t = ms[prev] / (ms[prev] + ms[at]);
    let curve_error = poses[prev]
        .zip(poses[next])
        .filter(|_| n > 2)
        .map(|(l, r)| hundredths((ankle(peak) - ankle(l).mix(ankle(r), t)).len()));
    Some(Knee {
        at,
        ankle_pixels: hundredths(travel),
        sideways_pixels: hundredths(sideways),
        curve_error,
    })
}
#[derive(Serialize)]
struct Jump {
    from: usize,
    frame: usize,
    point: &'static str,
    pixels: f64,
    ms: f64,
    kind: &'static str,
    #[serde(skip_serializing_if = "Option::is_none")]
    knee: Option<Knee>,
}
#[derive(Clone, Copy)]
struct Step {
    delta: V,
    pixels: f64,
    ms: f64,
    speed: f64,
}

#[napi(catch_unwind)]
pub fn jumps(
    input: String,
    ms: Vec<f64>,
    upper: f64,
    lower: f64,
    leg: bool,
    ratio: f64,
) -> Result<String> {
    let poses: Vec<Option<Chain>> =
        serde_json::from_str(&input).map_err(|e| Error::from_reason(e.to_string()))?;
    let n = poses.len();
    if n != ms.len() {
        return Err(Error::from_reason("Mismatched motion timeline"));
    }
    let mut output = Vec::new();
    for j in [1, 2] {
        let reach = if j == 1 { upper } else { upper + lower };
        let steps: Vec<_> = (0..n)
            .map(|i| {
                let k = (i + n - 1) % n;
                let prev = poses[k]?;
                let now = poses[i]?;
                let delta = (now[j] - now[0]) - (prev[j] - prev[0]);
                let pixels = delta.len();
                Some(Step {
                    delta,
                    pixels,
                    ms: ms[k],
                    speed: pixels / ms[k],
                })
            })
            .collect();
        for (frame, step) in steps.iter().enumerate() {
            let Some(Step {
                delta,
                pixels,
                ms: duration,
                speed,
            }) = *step
            else {
                continue;
            };
            if pixels < 2.5 {
                continue;
            }
            let knee = if j == 1 && leg {
                knee_pop(&poses, &ms, frame, pixels, ratio)
            } else {
                None
            };
            if knee.is_none() && pixels < reach * 0.4 {
                continue;
            }
            let from = (frame + n - 1) % n;
            let (before, after) = (steps[from], steps[(frame + 1) % n]);
            let neighbors =
                (before.map_or(speed, |s| s.speed) + after.map_or(speed, |s| s.speed)) / 2.;
            let reverses = |s: Option<Step>| {
                s.is_some_and(|s| {
                    s.pixels >= 2f64.max(reach * 0.33)
                        && delta.dot(s.delta) < -0.8 * pixels * s.pixels
                })
            };
            let kind = if knee.is_some() {
                "extension"
            } else if pixels >= reach * 0.78 {
                "step"
            } else if n > 2 && speed > neighbors * 2.15 && pixels > 3. {
                "spike"
            } else if n > 2 && (reverses(before) || reverses(after)) {
                "reversal"
            } else {
                continue;
            };
            output.push(Jump {
                from,
                frame,
                point: if j == 1 { "joint" } else { "end" },
                pixels: hundredths(pixels),
                ms: duration,
                kind,
                knee,
            });
        }
    }
    serde_json::to_string(&output).map_err(|e| Error::from_reason(e.to_string()))
}

// Exact damped oscillator integration for secondary bones. Match velocity and
// displacement at the loop seam, including a possible hard angular stop.
#[napi(object)]
pub struct Spring {
    pub angles: Vec<f64>,
    pub stops: u32,
    pub residual: f64,
}
#[napi(catch_unwind)]
pub fn spring(
    guide: Vec<Vec<f64>>,
    durations: Vec<f64>,
    options: Vec<f64>,
    repeat: bool,
) -> Result<Spring> {
    let n = guide.len();
    let &[length, direction, hz, damping, max, inertia, limit_lo, limit_hi] = options.as_slice()
    else {
        return Err(Error::from_reason("Invalid spring"));
    };
    if n != durations.len() || guide.iter().any(|v| v.len() != 4) {
        return Err(Error::from_reason("Invalid spring guide"));
    }
    let rad = PI / 180.;
    let omega = 2. * PI * hz;
    let velocities: Vec<_> = (0..n)
        .map(|i| {
            let a = &guide[i];
            let b = &guide[(i + 1) % n];
            let dt = durations[i] / 1000.;
            let turn = (((b[2] - a[2] + 180.) % 360.) + 360.) % 360. - 180.;
            V((b[0] - a[0]) / dt, (b[1] - a[1]) / dt, turn / dt)
        })
        .collect();
    let mut steps = Vec::new();
    for i in 0..n {
        let prev = if !repeat && i == 0 {
            V::default()
        } else {
            velocities[(i + n - 1) % n]
        };
        let v = velocities[i] - prev;
        let theta = (direction + guide[i][2]) * rad;
        let kick = ((v.0 * theta.cos() + v.1 * theta.sin()) / (length * rad) - v.2) * inertia;
        let target = guide[(i + 1) % n][3];
        let lo = (-max).max(limit_lo - target);
        let hi = max.min(limit_hi - target);
        let dt = durations[i] / 1000.;
        let decay = omega * damping;
        let rate = omega * (1. - damping * damping).abs().sqrt();
        let e = (-decay * dt).exp();
        let (c, s) = if damping < 1. {
            (e * (rate * dt).cos(), e * (rate * dt).sin() / rate)
        } else if damping > 1. {
            let slow = ((rate - decay) * dt).exp();
            let fast = (-(rate + decay) * dt).exp();
            ((slow + fast) / 2., (slow - fast) / (2. * rate))
        } else {
            (e, e * dt)
        };
        steps.push((
            c + decay * s,
            s,
            -omega * omega * s,
            c - decay * s,
            kick,
            lo,
            hi,
        ))
    }
    let mut angles = vec![0.; n];
    let (mut x, mut v, mut stops, mut residual) = (0., 0., 0, 0.);
    for _ in 0..4096 {
        let (x0, v0) = (x, v);
        stops = 0;
        for (i, &(xx, xv, vx, vv, kick, lo, hi)) in steps.iter().enumerate() {
            angles[i] = x;
            if !repeat && i + 1 == n {
                break;
            }
            v += kick;
            let next = xx * x + xv * v;
            v = vx * x + vv * v;
            x = next.max(lo).min(hi);
            if x != next {
                stops += 1;
                if (next - x) * v > 0. {
                    v = 0.
                }
            }
        }
        if !repeat {
            break;
        }
        residual = (x - x0).abs().max((v - v0).abs() / omega);
        if residual < 1e-7 {
            break;
        }
    }
    if residual > 0.01 {
        return Err(Error::from_reason(
            "Spring loop did not settle. Increase damping or reduce inertia.",
        ));
    }
    Ok(Spring {
        angles,
        stops,
        residual,
    })
}
#[napi_derive::napi(object)]
pub struct Continuity {
    pub total: f64,
    pub rough: Vec<Vec<f64>>,
}

// Each block is a socket, a joint and an endpoint in XYZ. NaN marks a
// hidden limb. A missing sample breaks both adjacent velocity intervals.
#[napi_derive::napi(catch_unwind)]
pub fn motion_cost(
    track: napi::bindgen_prelude::Float64Array,
    base: Option<napi::bindgen_prelude::Float64Array>,
    times: Vec<f64>,
    weights: Vec<f64>,
    seam: f64,
    speed: f64,
) -> napi::Result<Continuity> {
    use crate::{clip::velocity_cost, geometry::V};
    let n = times.len();
    if !(1..=180).contains(&n)
        || times.iter().any(|t| !t.is_finite() || *t <= 0.)
        || track.len() != weights.len() * n * 9
        || base.as_ref().is_some_and(|b| b.len() != track.len())
    {
        return Err(napi::Error::from_reason("Invalid motion cost tracks"));
    }
    let mut total = 0.;
    let mut rough = vec![];
    for (k, &weight) in weights.iter().enumerate() {
        for joint in [3, 6] {
            let velocity = |a: &[f64], i: usize| {
                let prev = (i + n - 1) % n;
                let at = |frame: usize| {
                    let start = (k * n + frame) * 9;
                    if a[start].is_nan() {
                        return None;
                    }
                    let point = |j: usize| V(a[j], a[j + 1], a[j + 2]);
                    Some(point(start + joint) - point(start))
                };
                Some((at(i)? - at(prev)?) * (80. / times[prev]))
            };
            for i in 0..n {
                if let (Some(a), Some(b), Some(old)) = (
                    velocity(&track, i),
                    velocity(&track, (i + 1) % n),
                    velocity(base.as_ref().unwrap_or(&track), i),
                ) {
                    let cost = weight
                        * if i == 0 || i == n - 1 { seam } else { 1. }
                        * velocity_cost(a, b, old, speed);
                    total += cost;
                    if base.is_none() {
                        rough.push(vec![k as f64, i as f64, cost]);
                    }
                }
            }
        }
    }
    rough.sort_by(|x, y| y[2].total_cmp(&x[2]));
    Ok(Continuity { total, rough })
}
