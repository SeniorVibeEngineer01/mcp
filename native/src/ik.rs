//! Shared spatial solver for the renderer and motion search.
use crate::geometry::{pair, Capsule, V};
use serde::Deserialize;
use std::f64::consts::PI;

type Range = [f64; 2];
const RAD: f64 = PI / 180.;
const Y: V = V(0., 1., 0.);
const X: V = V(1., 0., 0.);

#[derive(Clone, Copy, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Pose {
    pub points: [V; 3],
    pub miss: f64,
    pub limited: bool,
    pub conflict: bool,
}

impl Pose {
    pub fn chain(self, radius: f64) -> [Capsule; 2] {
        let [root, mid, end] = self.points;
        [
            Capsule {
                a: root,
                b: mid,
                radius,
            },
            Capsule {
                a: mid,
                b: end,
                radius,
            },
        ]
    }
}

#[derive(Default, Debug, Deserialize)]
pub struct Limits {
    upper: Option<Range>,
    lower: Option<Range>,
    flex: Option<Range>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Setup {
    pub root: V,
    pub size: Range,
    pub parent: f64,
    pub pole: Option<V>,
    pub sign: f64,
    pub softness: f64,
    pub swing: Option<Range>,
    pub flex: Option<Range>,
    #[serde(default)]
    pub depth_limits: Limits,
    pub lock: Option<Range>,
    pub ground: Option<f64>,
    pub held: bool,
}

fn side(axis: V, pole: V) -> V {
    let alt = if axis.0.abs() < 0.8 { X } else { Y };
    pole.perp(axis).unit(alt.perp(axis).unit(Y))
}

fn detour(target: V, path: [V; 2], body: Capsule, r: f64, pole: V, root: V) -> V {
    let gap = r + body.radius + 0.25;
    let inside = |at: V| (at - body.closest(at)).len() < gap;
    if !inside(target) {
        return target;
    }
    let (p, q) = pair(path[0], path[1], body.a, body.b);
    let tangent = (path[1] - path[0]).unit(Y);
    let normal = tangent.cross(body.b - body.a);
    let to_root = root - q;
    let fallback = if normal.len() > 1e-6 {
        let sign = [to_root, pole, X, Y, V(0., 0., 1.)]
            .into_iter()
            .map(|v| normal.dot(v))
            .find(|x| x.abs() > 1e-7)
            .unwrap_or(1.);
        normal.unit(Y) * sign.signum()
    } else {
        side(
            tangent,
            if to_root.perp(tangent).len() > 1e-6 {
                to_root
            } else {
                pole
            },
        )
    };
    let direction = (p - q).unit(fallback);
    let (mut lo, mut hi) = (0., 2. * gap);
    if inside(target + direction * hi) {
        return target;
    }
    for _ in 0..15 {
        let mid = (lo + hi) / 2.;
        if inside(target + direction * mid) {
            lo = mid;
        } else {
            hi = mid;
        }
    }
    target + direction * hi
}

fn shortest(d: f64) -> f64 {
    (((d + 180.) % 360.) + 360.) % 360. - 180.
}
fn clamp(x: f64, range: Option<Range>) -> f64 {
    range.map_or(x, |[lo, hi]| x.max(lo).min(hi))
}
fn excess(x: f64, range: Option<Range>) -> f64 {
    (x - clamp(x, range)).abs()
}
fn tilt(v: V) -> f64 {
    v.2.atan2(v.0.hypot(v.1)) / RAD
}
fn az(v: V) -> f64 {
    (-v.0).atan2(v.1) / RAD
}
fn vector(az: f64, el: f64, len: f64) -> V {
    let (s, c) = (el * RAD).sin_cos();
    V(-(az * RAD).sin() * c, (az * RAD).cos() * c, s) * len
}

impl Setup {
    fn planar(&self, upper: f64, lower: f64) -> Option<Range> {
        let [lo, hi] = self.flex.unwrap_or([0., 180.]);
        let Some([min, max]) = self.depth_limits.flex else {
            return Some([lo, hi]);
        };
        let (s, c) = (upper * RAD).sin_cos();
        let (t, d) = (lower * RAD).sin_cos();
        let acos = |x: f64| x.clamp(-1., 1.).acos() / RAD;
        let flex = |angle: f64| acos(s * t + c * d * (angle * RAD).cos());
        if flex(lo) > max + 1e-6 || flex(hi) < min - 1e-6 {
            return None;
        }
        if c * d < 1e-10 {
            return Some([lo, hi]);
        }
        let planar = |a: f64| acos(((a * RAD).cos() - s * t) / (c * d));
        let hi = hi.min(planar(max));
        Some([lo.max(planar(min)).min(hi), hi])
    }

    pub fn solve(
        &self,
        target: V,
        path: Option<[V; 2]>,
        nominal: Range,
        radius: f64,
        prior: Option<Pose>,
        obstacles: &[Capsule],
    ) -> Pose {
        self.evaluate(target, path, nominal, radius, prior, obstacles)
            .pose
    }

    fn evaluate(
        &self,
        mut target: V,
        path: Option<[V; 2]>,
        nominal: Range,
        radius: f64,
        prior: Option<Pose>,
        obstacles: &[Capsule],
    ) -> Solution {
        let mut avoided = Vec::new();
        let mut adjusted = false;
        let root = self.root;
        if let Some([x, y]) = self.lock {
            target.0 = x;
            target.1 = y;
        }
        let exact = self.held || self.lock.is_some() || self.ground.is_some_and(|y| target.1 >= y);
        let ray = target - root;
        let pole = self
            .pole
            .unwrap_or_else(|| V(ray.1, -ray.0, 0.).unit(Y) * self.sign);
        if let Some(path) = path.filter(|_| !exact && radius > 0.) {
            for (index, &o) in obstacles.iter().enumerate() {
                let next = detour(target, path, o, radius, pole, root);
                if target != next {
                    avoided.push(index as u32)
                }
                target = next;
            }
        }
        let flex = self.depth_limits.flex.unwrap_or([0., 180.]);
        let [mut u, mut v] = self.size;
        let reach = |u: f64, v: f64, a: f64| {
            (u * u + v * v + 2. * u * v * (a * RAD).cos())
                .max(0.)
                .sqrt()
        };
        let xy = (target.0 - root.0).hypot(target.1 - root.1);
        if exact && xy > reach(u, v, flex[0]) + 1e-6 {
            [u, v] = nominal;
        }
        let (min, max) = (reach(u, v, flex[1]), reach(u, v, flex[0]));
        if exact && xy <= max + 1e-6 {
            let dz = target.2 - root.2;
            let h = |d: f64| (d * d - xy * xy).max(0.).sqrt();
            let amount = dz.abs().max(h(min)).min(h(max));
            if (dz.abs() - amount).abs() > 1e-6 {
                adjusted = true;
                target.2 = root.2 + if dz < 0. { -amount } else { amount };
            }
        }
        let diff = target - root;
        let distance = diff.len();
        let hard = distance.max(min).min(max);
        let soft = if exact {
            0.
        } else {
            self.softness.min(max - min)
        };
        let d = if soft > 0. && distance > max - soft {
            max - (max + soft - distance).max(0.).powi(2) / (4. * soft)
        } else {
            hard
        };
        let axis = diff.unit(prior.map_or(Y, |p| (p.points[2] - p.points[0]).unit(Y)));
        let mut end = root + axis * d;
        let along = if d > 1e-8 {
            (u * u - v * v + d * d) / (2. * d)
        } else {
            0.
        };
        let height = (u * u - along * along).max(0.).sqrt();
        let center = root + axis * along;
        let preferred = side(axis, pole);
        let normal = axis.cross(preferred);
        let prior = prior
            .map(|p| p.points[1] - p.points[0])
            .filter(|old| old.perp(axis).len() > 0.1)
            .map(|old| side(axis, old));
        let weight = if prior.is_some() {
            (3. * pole.unit(Y).perp(axis).len()).min(1.)
        } else {
            1.
        };
        let limits = &self.depth_limits;

        let score = |dir: V| {
            let elbow = center + dir * height;
            let a = elbow - root;
            let b = end - elbow;
            let invalid = excess(tilt(a), limits.upper)
                + excess(tilt(b), limits.lower)
                + excess(shortest(az(a) - self.parent), self.swing)
                + excess(shortest(az(b) - az(a)).abs(), self.flex);
            let mut cost = weight * (1. - dir.dot(preferred))
                + prior.map_or(0., |old| 0.65 * (1. - dir.dot(old)));
            if radius > 0. {
                let up = Capsule {
                    a: root,
                    b: elbow,
                    radius,
                };
                let low = Capsule {
                    a: elbow,
                    b: end,
                    radius,
                };
                for &body in obstacles {
                    let x = up.penetration(body, true);
                    let y = low.penetration(body, false);
                    if x > 1e-6 || y > 1e-6 {
                        cost += 10. + 50. * (x * x + y * y);
                    }
                }
            }
            (invalid, cost, elbow)
        };
        let (mut violation, mut cost, first) = score(preferred);
        let mut best = first;
        if height > 1e-7 && (cost > 1e-7 || violation > 1e-6) {
            let mut consider = |dir| {
                let (bad, c, e) = score(dir);
                if bad < violation - 1e-6 || (bad <= violation + 1e-6 && c < cost) {
                    best = e;
                    violation = bad;
                    cost = c;
                }
            };
            if let Some(old) = prior {
                consider(old);
                consider((preferred * weight + old * 0.65).unit(old));
            }
            let mut around = |angle: f64| consider(preferred * angle.cos() + normal * angle.sin());
            // Include tilt boundaries as well as a regular angular grid.
            let amplitude = preferred.2.hypot(normal.2) * height;
            if amplitude > 1e-8 {
                let phase = normal.2.atan2(preferred.2);
                for z in limits
                    .upper
                    .into_iter()
                    .flatten()
                    .map(|t| root.2 + u * (t * RAD).sin())
                    .chain(
                        limits
                            .lower
                            .into_iter()
                            .flatten()
                            .map(|t| end.2 - v * (t * RAD).sin()),
                    )
                {
                    let delta = ((z - center.2) / amplitude).clamp(-1., 1.).acos();
                    around(phase - delta);
                    around(phase + delta);
                }
            }
            for i in 1..36 {
                around(i as f64 * PI / 18.);
            }
        }
        let constrained = violation > 1e-5;
        let mut conflict = false;
        let (mut a, mut b) = (best - root, end - best);
        let mut angles = [tilt(a), tilt(b)];
        let mut bend = shortest(az(b) - az(a));
        if constrained {
            let (ua, va) = (clamp(tilt(a), limits.upper), clamp(tilt(b), limits.lower));
            let range = self.planar(ua, va);
            conflict = range.is_none();
            let swing = self.parent + clamp(shortest(az(a) - self.parent), self.swing);
            angles = [ua, va];
            bend = (if bend == 0. { self.sign } else { bend.signum() })
                * clamp(bend.abs(), range.or(self.flex));
            a = vector(swing, ua, u);
            b = vector(swing + bend, va, v);
            best = root + a;
            end = best + b;
        }
        Solution {
            avoided,
            adjusted,
            constrained,
            angles,
            bend,
            projection: [V(a.0, a.1, 0.).len(), V(b.0, b.1, 0.).len()],
            pose: Pose {
                points: [root, best, end],
                limited: constrained
                    || ((hard - distance).abs() > 1e-6
                        && distance <= u + v
                        && distance >= (u - v).abs()),
                miss: if constrained {
                    (end - target).len()
                } else {
                    (hard - distance).abs()
                },
                conflict,
            },
        }
    }
}

struct Solution {
    pose: Pose,
    avoided: Vec<u32>,
    adjusted: bool,
    constrained: bool,
    angles: Range,
    bend: f64,
    projection: Range,
}
#[derive(Deserialize)]
struct Request {
    setup: Setup,
    target: V,
    path: Option<[V; 2]>,
    nominal: Range,
    radius: f64,
    prior: Option<[V; 3]>,
    obstacles: Vec<Capsule>,
}
#[napi_derive::napi(object)]
pub struct SpatialSolution {
    pub joint: Vec<f64>,
    pub end: Vec<f64>,
    pub miss: f64,
    pub limited: bool,
    pub conflict: bool,
    pub avoided: Vec<u32>,
    pub adjusted: bool,
    pub constrained: bool,
    pub tilt: Vec<f64>,
    pub bend: f64,
    pub projection: Vec<f64>,
}

#[napi_derive::napi(catch_unwind)]
pub fn spatial(input: String) -> napi::Result<SpatialSolution> {
    let req: Request =
        serde_json::from_str(&input).map_err(|e| napi::Error::from_reason(e.to_string()))?;
    let prior = req.prior.map(|points| Pose {
        points,
        miss: 0.,
        limited: false,
        conflict: false,
    });
    let s = req.setup.evaluate(
        req.target,
        req.path,
        req.nominal,
        req.radius,
        prior,
        &req.obstacles,
    );
    let vec = |v: V| vec![v.0, v.1, v.2];
    Ok(SpatialSolution {
        joint: vec(s.pose.points[1]),
        end: vec(s.pose.points[2]),
        miss: s.pose.miss,
        limited: s.pose.limited,
        conflict: s.pose.conflict,
        avoided: s.avoided,
        adjusted: s.adjusted,
        constrained: s.constrained,
        tilt: s.angles.into(),
        bend: s.bend,
        projection: s.projection.into(),
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    fn arm() -> Setup {
        Setup {
            root: V::default(),
            size: [7., 6.],
            parent: 0.,
            pole: Some(Y),
            sign: 1.,
            softness: 0.,
            swing: None,
            flex: None,
            depth_limits: Limits::default(),
            lock: None,
            held: false,
            ground: None,
        }
    }
    #[test]
    fn bone_lengths_and_lock() {
        let mut s = arm();
        for t in [
            V(11., 0., 2.),
            V(4., 1., -2.),
            V(0., 0., 0.),
            V(100., 1., 3.),
        ] {
            let p = s.solve(t, None, s.size, 1., None, &[]);
            let [r, j, e] = p.points;
            assert!(((j - r).len() - 7.).abs() < 1e-6);
            assert!(((e - j).len() - 6.).abs() < 1e-6);
        }
        s.lock = Some([11., 0.]);
        let p = s.solve(V(0., 0., 20.), None, s.size, 1., None, &[]);
        assert_eq!(p.points[2].xy(), [11., 0.]);
    }
    #[test]
    fn interpolated_target_bends_around_obstacle() {
        let ball = Capsule {
            a: V(5., 0., 0.),
            b: V(5., 0., 0.),
            radius: 1.,
        };
        let t = detour(ball.a, [X, X * 9.], ball, 1., Y, V::default());
        assert!((t - ball.a).len() >= 2.25);
    }
}
