//! Evaluate a hierarchy in parent-first order across the whole loop. The
//! parent track must be complete before sampling delayed motion on a child.
use crate::{
    curves::{channel, shortest, Segment},
    geometry::V,
};
use napi::{Error, Result};
use napi_derive::napi;
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use std::f64::consts::PI;
type Point = [f64; 2];
type Basis = [V; 3];
type Tracks = BTreeMap<String, Vec<Vec<f64>>>;
const RAD: f64 = PI / 180.;
#[derive(Deserialize)]
struct Bone {
    pivot: Point,
    z: Option<f64>,
    parent: Option<String>,
    limit: Option<Point>,
    lag: Option<usize>,
    drag: Option<f64>,
}
#[derive(Deserialize)]
struct Rig {
    bones: BTreeMap<String, Bone>,
    durations: Vec<f64>,
    mode: String,
    tracks: Tracks,
    depth: Tracks,
    turn: Tracks,
    curves: BTreeMap<String, Vec<Segment>>,
}
#[derive(Serialize, Clone, Copy)]
struct Pose {
    origin: Point,
    pivot: Point,
    angle: f64,
    local: [f64; 3],
    limited: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    basis: Option<Basis>,
    #[serde(skip_serializing_if = "Option::is_none")]
    z: Option<f64>,
}
fn rotate(m: Basis, v: V) -> V {
    m[0] * v.0 + m[1] * v.1 + m[2] * v.2
}
fn axes(roll: f64, yaw: f64, pitch: f64, parent: Option<Basis>) -> Basis {
    let [r, y, p] = [roll, yaw, pitch].map(|v| v * PI / 180.);
    let x = V(r.cos() * y.cos(), r.sin() * y.cos(), y.sin());
    let down = V(-r.sin(), r.cos(), 0.);
    let z = x.cross(down);
    let local = [
        x,
        down * p.cos() + z * p.sin(),
        z * p.cos() - down * p.sin(),
    ];
    if let Some(m) = parent {
        local.map(|v| rotate(m, v))
    } else {
        local
    }
}
impl Pose {
    fn transform(&self, p: Point, z: Option<f64>) -> (Point, Option<f64>) {
        let (u, v) = (p[0] - self.pivot[0], p[1] - self.pivot[1]);
        let [x, y] = self.origin;
        if let Some(b) = self.basis {
            let d = rotate(b, V(u, v, z.unwrap_or(0.)));
            return ([x + d.0, y + d.1], Some(self.z.unwrap_or(0.) + d.2));
        }
        let (s, c) = (self.angle * RAD).sin_cos();
        (
            [x + c * u - s * v, y + s * u + c * v],
            self.z.map(|v| v + z.unwrap_or(0.)).or(z),
        )
    }
}
impl Rig {
    fn evaluate(&self, name: &str, b: &Bone, parent: Option<&[Pose]>) -> Result<Vec<Pose>> {
        let n = self.durations.len();
        let mut result = Vec::with_capacity(n);
        let pivot = b.pivot;
        let curves = self.curves.get(name).map_or(&[][..], |c| c.as_slice());
        for i in 0..n {
            let sample = |path: &Vec<Vec<f64>>, angle, shapes: &[Segment]| {
                channel(
                    &self.durations,
                    i as f64,
                    path,
                    &self.mode,
                    false,
                    angle,
                    shapes,
                )
            };
            let local = if let Some(path) = self.tracks.get(name) {
                let a = sample(path, None, curves)?;
                [a[0], a[1], a[2]]
            } else {
                [0.; 3]
            };
            let mut z = b.z;
            if let Some(path) = self.depth.get(name) {
                let v = sample(path, Some(f64::INFINITY), &[])?;
                z = Some(z.unwrap_or(0.) + v.first().copied().unwrap_or(0.))
            }
            let turn = self
                .turn
                .get(name)
                .map(|p| sample(p, Some(0.), &[]))
                .transpose()?;
            let attachment = [pivot[0] + local[0], pivot[1] + local[1]];
            let (mut origin, mut inherited, mut sway) = (attachment, 0., 0.);
            if let Some(track) = parent {
                let p = track[i];
                (origin, z) = p.transform(attachment, z);
                inherited = p.angle;
                if b.lag.unwrap_or(0) > 0 || b.drag.unwrap_or(0.) != 0. {
                    let prior = track[(i + n - b.lag.unwrap_or(1) % n) % n];
                    let old = prior.transform(attachment, None).0;
                    sway = shortest(prior.angle - p.angle)
                        + (origin[0] - old[0]) * b.drag.unwrap_or(0.);
                }
            }
            let asked = local[2] + sway;
            let angle = b.limit.map_or(asked, |[lo, hi]| asked.max(lo).min(hi));
            let basis = if turn.is_some() || parent.is_some_and(|p| p[i].basis.is_some()) {
                let t = turn.as_deref().unwrap_or(&[]);
                let base =
                    parent.map(|p| p[i].basis.unwrap_or_else(|| axes(p[i].angle, 0., 0., None)));
                z = Some(z.unwrap_or(0.));
                Some(axes(
                    angle,
                    t.first().copied().unwrap_or(0.),
                    t.get(1).copied().unwrap_or(0.),
                    base,
                ))
            } else {
                None
            };
            result.push(Pose {
                pivot,
                origin,
                local,
                limited: asked != angle,
                angle: inherited + angle,
                basis,
                z,
            });
        }
        Ok(result)
    }
}
#[napi(catch_unwind)]
pub fn skeleton(input: String) -> Result<String> {
    let rig: Rig = serde_json::from_str(&input).map_err(|e| Error::from_reason(e.to_string()))?;
    if rig.bones.len() > 96 || rig.durations.is_empty() || rig.durations.len() > 180 {
        return Err(Error::from_reason("Invalid skeleton size"));
    }
    let mut tracks = BTreeMap::<String, Vec<Pose>>::new();
    while tracks.len() < rig.bones.len() {
        let before = tracks.len();
        for (name, b) in &rig.bones {
            if tracks.contains_key(name) {
                continue;
            }
            let parent = b.parent.as_ref().and_then(|k| tracks.get(k));
            if b.parent.is_some() && parent.is_none() {
                continue;
            }
            let track = rig.evaluate(name, b, parent.map(Vec::as_slice))?;
            tracks.insert(name.clone(), track);
        }
        if before == tracks.len() {
            let key = rig.bones.keys().find(|k| !tracks.contains_key(*k)).unwrap();
            return Err(Error::from_reason(format!(
                "Invalid bone hierarchy at {key}"
            )));
        }
    }
    serde_json::to_string(&tracks).map_err(|e| Error::from_reason(e.to_string()))
}
