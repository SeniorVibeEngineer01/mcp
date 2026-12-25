//! A clip is transferred once. Static planar poses, frame-local socket transforms
//! and the TS reference positions are shared by every worker in the search.
use crate::geometry::{round, Capsule, V};
use crate::ik::{Pose, Setup};
use serde::Deserialize;
use std::sync::Arc;

// Each trial changes only a few tracks. Share all other limbs even in long clips.
pub type Path = Vec<Arc<[Option<V>]>>;
type State = Vec<Option<Pose>>;
pub type Site = (usize, usize); // limb, frame
type Event = (Site, f64);

pub(crate) fn velocity_cost(a: V, b: V, old: V, speed: f64) -> f64 {
    (a - b).len().powi(2) + speed * (a.len() - old.len()).powi(2)
}

// Match spatial-review.ts so a local straightening is scored identically
// during native search and during TypeScript validation of the shortlist.
fn knee_pop(a: [V; 3], b: [V; 3], pixels: f64) -> bool {
    let ankle = |p: [V; 3]| p[2] - p[0];
    if pixels < 2.4 * (ankle(a) - ankle(b)).len() {
        return false;
    }
    let height = |p: [V; 3]| (p[1] - p[0]).perp(ankle(p).unit(V(0., 1., 0.))).len();
    let (ha, hb) = (height(a), height(b));
    let sideways = (hb - ha).abs();
    if sideways < 2.5 || ha.min(hb) > 0.75_f64.max(sideways * 0.25) {
        return false;
    }
    let [hip, knee, foot] = if ha < hb { a } else { b };
    let span = (foot - hip).len();
    span > 0. && span >= 0.97 * ((knee - hip).len() + (foot - knee).len())
}

#[derive(Deserialize)]
struct Body {
    shape: Capsule,
    exclude: Vec<usize>,
}
#[derive(Deserialize)]
struct Frame {
    ms: f64,
    fixed: bool,
    order: Vec<usize>,
    bodies: Vec<Body>,
    poses: State,
    setups: Vec<Option<Setup>>,
}
#[derive(Deserialize)]
struct Chain {
    size: [f64; 2],
    radius: f64,
    leg: bool,
}
#[derive(Deserialize, PartialEq)]
#[serde(rename_all = "lowercase")]
enum Ease {
    Step,
    Linear,
    Smooth,
}
#[derive(Deserialize)]
pub struct Weights {
    pub radius: f64,
    pub weight: f64,
    seam: f64,
    speed: f64,
    leg: f64,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Clip {
    frames: Vec<Frame>,
    chains: Vec<Chain>,
    pub selected: Vec<usize>,
    interpolation: Ease,
    pub original: Path,
    pub edit: Path,
    pub weights: Weights,
    pub focus: Vec<Site>,
    pub issues: bool,
    pub preserve: bool,
    pub max_candidates: usize,
    pub budget_ms: f64,
    pub baseline: [f64; 2],
}
pub struct Metrics {
    pub issue: Option<Site>,
    pub defects: f64,
    pub roughness: f64,
}

impl Clip {
    pub fn count(&self) -> usize {
        self.frames.len()
    }
    pub fn validate(&self) -> bool {
        let n = self.count();
        let m = self.chains.len();
        let valid = |&(k, i): &Site| k < m && i < n && self.edit[k][i].is_some();
        (3..=180).contains(&n)
            && (1..=64).contains(&m)
            && (1..=2000).contains(&self.max_candidates)
            && (0.0..=25000.).contains(&self.budget_ms)
            && self.frames.iter().all(|f| {
                f.ms > 0.
                    && f.order.len() == m
                    && f.order.iter().all(|&k| k < m)
                    && f.poses.len() == m
                    && f.setups.len() == m
                    && f.setups.iter().enumerate().all(|(k, s)| {
                        s.is_none()
                            || (f.poses[k].is_some()
                                && self
                                    .original
                                    .get(k)
                                    .is_some_and(|p| p.iter().any(Option::is_some)))
                    })
            })
            && self.original.len() == m
            && self.edit.len() == m
            && self.original.iter().chain(&self.edit).all(|p| p.len() == n)
            && self.edit.iter().enumerate().all(|(k, p)| {
                p.iter().all(Option::is_none) || self.original[k].iter().any(Option::is_some)
            })
            && self.selected.iter().all(|&k| k < m)
            && !self.focus.is_empty()
            && self.focus.iter().all(valid)
    }

    // Interpolate on the cyclic millisecond timeline. A newly inserted key can
    // affect frames on either side, including frames outside the edit window.
    pub fn sample(&self, track: &[Option<V>], i: usize) -> (V, Option<[V; 2]>) {
        if let Some(t) = track[i] {
            return (t, None);
        }
        let n = self.count();
        let mut prev = i;
        let mut elapsed = 0.;
        while track[prev].is_none() {
            prev = (prev + n - 1) % n;
            elapsed += self.frames[prev].ms;
        }
        let a = track[prev].unwrap();
        if self.interpolation == Ease::Step {
            return (a, None);
        }
        let mut next = i;
        let mut total = elapsed;
        while track[next].is_none() {
            total += self.frames[next].ms;
            next = (next + 1) % n;
        }
        let b = track[next].unwrap();
        let mut t = elapsed / total;
        if self.interpolation == Ease::Smooth {
            t = t * t * (3. - 2. * t);
        }
        (a.mix(b, t), ((a - b).len() > 1e-8).then_some([a, b]))
    }

    pub fn blend(&self, i: usize) -> f64 {
        self.frames[i - 1].ms / (self.frames[i - 1].ms + self.frames[i].ms)
    }

    fn solve(&self, path: &Path) -> Vec<State> {
        let mut states: Vec<_> = self.frames.iter().map(|f| f.poses.clone()).collect();
        let mut obstacles = Vec::new();
        // Seed the first pose with the preceding loop's bend, just as jointSequence does.
        for cycle in 0..2 {
            for (i, f) in self.frames.iter().enumerate() {
                for &k in &f.order {
                    let Some(setup) = &f.setups[k] else { continue };
                    obstacles.clear();
                    obstacles.extend(
                        f.bodies
                            .iter()
                            .filter(|v| !v.exclude.contains(&k))
                            .map(|v| v.shape),
                    );
                    for &other in &f.order {
                        if other == k {
                            break;
                        }
                        let r = self.chains[other].radius;
                        if let Some(p) = states[i][other].filter(|_| r > 0.) {
                            obstacles.extend(p.chain(r));
                        }
                    }
                    let (target, route) = self.sample(&path[k], i);
                    let prior = if i == 0 && cycle == 0 {
                        None
                    } else {
                        states[(i + self.count() - 1) % self.count()][k]
                    };
                    states[i][k] = Some(setup.solve(
                        target,
                        route,
                        self.chains[k].size,
                        self.chains[k].radius,
                        prior,
                        &obstacles,
                    ));
                }
            }
        }
        states
    }

    // A different math library can select a different solution in a near tie.
    // Decline the entire accelerated run when the untouched reference differs.
    pub fn matches_reference(&self) -> bool {
        self.solve(&self.original)
            .iter()
            .zip(&self.frames)
            .all(|(state, f)| {
                state
                    .iter()
                    .zip(&f.poses)
                    .all(|(cur, old)| match (cur, old) {
                        (Some(a), Some(b)) => {
                            a.limited == b.limited
                                && a.conflict == b.conflict
                                && (a.miss - b.miss).abs() < 1e-6
                                && a.points
                                    .iter()
                                    .zip(b.points)
                                    .all(|(&x, y)| (x - y).len() <= 1e-6 && x.xy() == y.xy())
                        }
                        (None, None) => true,
                        _ => false,
                    })
            })
    }

    fn safe(&self, states: &[State]) -> bool {
        for (i, f) in self.frames.iter().enumerate() {
            for &k in &f.order {
                let (Some(a), Some(b)) = (states[i][k], f.poses[k]) else {
                    continue;
                };
                if a.miss > b.miss + 1e-6 || a.limited && !b.limited || a.conflict && !b.conflict {
                    return false;
                }
                let selected = self.selected.contains(&k);
                let fixed = f.fixed || !selected;
                if (fixed || self.edit[k][i].is_none()) && (a.points[2] - b.points[2]).len() > 1e-6
                {
                    return false;
                }
                if fixed
                    && ((a.points[0] - b.points[0]).len() > 1e-6
                        || a.points[1].xy() != b.points[1].xy()
                        || (a.points[1] - b.points[1]).len()
                            > (if selected { 1. / 16. } else { 1e-6 }))
                {
                    return false;
                }
            }
        }
        true
    }

    fn contacts(&self, states: &[State]) -> Vec<Event> {
        let mut out = Vec::new();
        for (i, f) in self.frames.iter().enumerate() {
            let prev = (i + self.count() - 1) % self.count();
            let prev_frame = &self.frames[prev];
            for (index, &k) in f.order.iter().enumerate() {
                let radius = self.chains[k].radius;
                let Some(p) = states[i][k].filter(|_| radius > 0.) else {
                    continue;
                };
                let prior = states[prev][k].map(|p| p.chain(radius));
                for (part, seg) in p.chain(radius).into_iter().enumerate() {
                    let mut test = |obs: Capsule, old: Option<Capsule>| {
                        let before = prior.map(|s| s[part]).zip(old);
                        let hit = seg.swept(obs, part == 0, before);
                        if hit > 1e-5 {
                            out.push(((k, i), (hit * 100.).ceil() / 100.));
                        }
                    };
                    for (j, body) in f.bodies.iter().enumerate() {
                        if !body.exclude.contains(&k) {
                            test(body.shape, prev_frame.bodies.get(j).map(|p| p.shape));
                        }
                    }
                    for &other in &f.order[..index] {
                        let r = self.chains[other].radius;
                        if let Some(q) = states[i][other].filter(|_| r > 0.) {
                            for (j, obstacle) in q.chain(r).into_iter().enumerate() {
                                test(obstacle, states[prev][other].map(|s| s.chain(r)[j]));
                            }
                        }
                    }
                }
            }
        }
        out.sort_by(|x, y| y.1.total_cmp(&x.1));
        out
    }

    fn step(&self, i: usize, k: usize, j: usize, states: Option<&[State]>) -> Option<V> {
        let at = |i: usize| {
            let p = match states {
                Some(s) => s[i][k],
                None => self.frames[i].poses[k],
            }?;
            Some(p.points[j] - p.points[0])
        };
        Some(at(i)? - at((i + self.count() - 1) % self.count())?)
    }

    fn jumps(&self, states: &[State]) -> Vec<Event> {
        let mut out = Vec::new();
        let n = self.count();
        let ms = |i: usize| self.frames[(i + n - 1) % n].ms;
        for &k in &self.frames[0].order {
            let [upper, lower] = self.chains[k].size;
            for j in [1, 2] {
                let reach = if j == 1 { upper } else { upper + lower };
                let steps: Vec<_> = (0..n).map(|i| self.step(i, k, j, Some(states))).collect();
                for i in 0..n {
                    let Some(delta) = steps[i] else {
                        continue;
                    };
                    let pixels = delta.len();
                    if pixels < 2.5 {
                        continue;
                    }
                    let speed = pixels / ms(i);
                    let (a, b) = ((i + n - 1) % n, (i + 1) % n);
                    let extension = j == 1
                        && self.chains[k].leg
                        && states[a][k]
                            .zip(states[i][k])
                            .is_some_and(|(prev, now)| knee_pop(prev.points, now.points, pixels));
                    if !extension && pixels < reach * 0.4 {
                        continue;
                    }
                    let neighbor = |t: usize| steps[t].map_or(speed, |s| s.len() / ms(t));
                    let reverses = |t: usize| {
                        steps[t].is_some_and(|s| {
                            s.len() >= 2_f64.max(reach * 0.33)
                                && delta.dot(s) < -0.8 * pixels * s.len()
                        })
                    };
                    if extension
                        || pixels >= reach * 0.78
                        || (speed > (neighbor(a) + neighbor(b)) / 2. * 2.15 && pixels > 3.)
                        || (n > 2 && (reverses(a) || reverses(b)))
                    {
                        out.push(((k, i), round(pixels * 100.) / 100.));
                    }
                }
            }
        }
        out.sort_by(|x, y| (y.1 / ms(y.0 .1)).total_cmp(&(x.1 / ms(x.0 .1))));
        out
    }

    fn roughness(&self, states: &[State]) -> f64 {
        let n = self.count();
        let mut sum = 0.;
        let w = &self.weights;
        for &k in &self.selected {
            let weight = if self.chains[k].leg { w.leg } else { 1. };
            for j in [1, 2] {
                let speed = |i: usize, s: Option<&[State]>| {
                    self.step(i, k, j, s)
                        .map(|v| v * (80. / self.frames[(i + n - 1) % n].ms))
                };
                for i in 0..n {
                    if let (Some(a), Some(b), Some(old)) = (
                        speed(i, Some(states)),
                        speed((i + 1) % n, Some(states)),
                        speed(i, None),
                    ) {
                        let seam = if i == 0 || i == n - 1 { w.seam } else { 1. };
                        sum += weight * seam * velocity_cost(a, b, old, w.speed);
                    }
                }
            }
        }
        sum
    }

    pub fn evaluate(&self, path: &Path) -> Option<Metrics> {
        let states = self.solve(path);
        if !self.safe(&states) {
            return None;
        }
        let hits = self.contacts(&states);
        let jumps = self.jumps(&states);
        let mut defects = 0.;
        for (_, v) in &hits {
            defects += 2. + 10. * v;
        }
        for (_, v) in &jumps {
            defects += 6. + 0.7 * v;
        }
        for state in &states {
            for &k in &self.selected {
                if let Some(p) = state[k] {
                    defects += (p.miss - 1e-6).max(0.) * 8. + if p.limited { 5. } else { 0. };
                }
            }
        }
        Some(Metrics {
            defects,
            issue: hits.first().or_else(|| jumps.first()).map(|e| e.0),
            roughness: self.roughness(&states),
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn catches_an_extension_in_depth_but_ignores_a_rigid_turn() {
        let origin = V::default();
        let bent = [origin, V(0., 10., 3.), V(0., 19., 0.)];
        let straight = [origin, V(0., 10., 0.), V(0., 20., 0.)];
        assert!(knee_pop(bent, straight, 3.));
        let swung = [origin, V(3., 10., 0.), V(6., 20., 0.)];
        assert!(!knee_pop(straight, swung, 3.));
    }
}
