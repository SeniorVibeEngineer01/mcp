//! Continuous swept-box collision and impulses. The unit of velocity is px/s.
use crate::geometry::round;
use napi::{Error, Result};
use napi_derive::napi;
use serde::{Deserialize, Serialize};
const EPS: f64 = 1e-8;

#[derive(Deserialize)]
struct Push {
    frame: usize,
    x: f64,
    y: f64,
}
#[derive(Deserialize)]
struct Body {
    index: usize,
    inv: f64,
    gravity: f64,
    friction: f64,
    bounce: f64,
    origin: [f64; 2],
    p: [f64; 2],
    v: [f64; 2],
    size: [f64; 2],
    path: Option<Vec<[f64; 2]>>,
    impulses: Vec<Push>,
    #[serde(skip)]
    track: Track,
}
#[derive(Serialize, Default)]
struct State {
    x: f64,
    y: f64,
    vx: f64,
    vy: f64,
}
#[derive(Serialize)]
struct Sample {
    #[serde(flatten)]
    state: State,
    contacts: Vec<usize>,
}
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Event {
    kind: &'static str,
    frame: usize,
    time_ms: f64,
    #[serde(skip_serializing_if = "Option::is_none")]
    other: Option<usize>,
    impulse: [f64; 2],
}
#[derive(Serialize, Default)]
#[serde(rename_all = "camelCase")]
struct Track {
    samples: Vec<Sample>,
    events: Vec<Event>,
    event_count: usize,
    #[serde(rename = "final")]
    end: State,
}
impl Body {
    fn state(&self) -> State {
        State {
            x: self.p[0] - self.origin[0],
            y: self.p[1] - self.origin[1],
            vx: self.v[0],
            vy: self.v[1],
        }
    }
    fn record(&mut self, frame: usize, time_ms: f64, other: Option<usize>, impulse: [f64; 2]) {
        self.track.event_count += 1;
        if self.track.events.len() < 24 {
            self.track.events.push(Event {
                kind: if other.is_some() { "impact" } else { "impulse" },
                frame,
                time_ms,
                other,
                impulse,
            })
        }
    }
    fn gap(&self, b: &Self, axis: usize) -> f64 {
        (b.p[axis] - self.p[axis]).abs() - (self.size[axis] + b.size[axis]) / 2.
    }
}
#[derive(Clone, Copy)]
struct Hit {
    i: usize,
    j: usize,
    time: f64,
    axis: usize,
    sign: f64,
}
fn collision(all: &[Body], i: usize, j: usize, remaining: f64) -> Option<Hit> {
    let (a, b) = (&all[i], &all[j]);
    let mut times = [f64::NEG_INFINITY; 2];
    for (k, t) in times.iter_mut().enumerate() {
        let gap = a.gap(b, k);
        if gap >= -EPS {
            let speed = a.v[k] - b.v[k];
            if (b.p[k] - a.p[k]).signum() * speed <= EPS {
                return None;
            }
            *t = gap.max(0.) / speed.abs()
        }
    }
    let [tx, ty] = times;
    let t = tx.max(ty);
    if !t.is_finite() || t > remaining + 1e-12 {
        return None;
    }
    let axis = usize::from(tx < ty);
    let other = 1 - axis;
    let tangent = b.p[other] - a.p[other] - (a.v[other] - b.v[other]) * t;
    if tangent.abs() >= (a.size[other] + b.size[other]) / 2. - EPS && (tx - ty).abs() > 1e-12 {
        return None;
    }
    Some(Hit {
        i,
        j,
        time: t.min(remaining),
        axis,
        sign: (b.p[axis] - a.p[axis]).signum(),
    })
}

struct Impact {
    axis: usize,
    supported: bool,
    frame: usize,
    time: f64,
}
impl Impact {
    fn contact(&self, all: &mut [Body], i: usize, j: usize, force: f64) {
        let tangent = 1 - self.axis;
        let limit = all[i].friction.max(all[j].friction) * force.abs();
        let friction = ((all[i].v[tangent] - all[j].v[tangent]) / (all[i].inv + all[j].inv))
            .max(-limit)
            .min(limit);
        all[i].v[tangent] -= friction * all[i].inv;
        all[j].v[tangent] += friction * all[j].inv;
        if !self.supported {
            let mut impulse = [0.; 2];
            impulse[tangent] = friction;
            impulse[self.axis] = force;
            let (a, b) = (all[i].index, all[j].index);
            all[i].record(self.frame, self.time, Some(b), impulse.map(|v| -v));
            all[j].record(self.frame, self.time, Some(a), impulse);
        }
    }
}
fn resolve(all: &mut [Body], hit: Hit, frame: usize, time: f64, step: f64) -> Result<()> {
    let Hit {
        i,
        j,
        axis: k,
        sign,
        ..
    } = hit;
    let (a, b) = (&all[i], &all[j]);
    let inv = a.inv + b.inv;
    if inv == 0. {
        return Err(Error::from_reason(format!(
            "Kinematic path crosses an immovable body: actors {} and {}",
            a.index, b.index
        )));
    }
    let closing = sign * (a.v[k] - b.v[k]);
    let supported = k == 1 && closing <= step * (a.gravity - b.gravity).abs() + EPS;
    let bounce = if supported {
        0.
    } else {
        a.bounce.max(b.bounce)
    };
    let impact = Impact {
        axis: k,
        supported,
        frame,
        time,
    };
    if bounce != 0. || all.len() == 2 {
        let force = sign * (1. + bounce) * closing / inv;
        all[i].v[k] -= force * all[i].inv;
        all[j].v[k] += force * all[j].inv;
        impact.contact(all, i, j, force);
        return Ok(());
    }
    // Solve inelastic stacks together. Extend only through touching faces
    // whose relative speed would otherwise compress the stack.
    let mut group = vec![(i, 0, 0.), (j, 0, 0.)];
    let (speed, fixed) = 'expand: loop {
        let (mut mass, mut momentum, mut fixed) = (0., 0., None);
        for (at, &(m, _, _)) in group.iter().enumerate() {
            let body = &all[m];
            if body.inv == 0. {
                if fixed.is_some() {
                    return Err(Error::from_reason(
                        "Actors trapped between incompatible kinematic or static constraints.",
                    ));
                }
                fixed = Some(at)
            } else {
                mass += 1. / body.inv;
                momentum += body.v[k] / body.inv
            }
        }
        let speed = fixed.map_or_else(|| momentum / mass, |at| all[group[at].0].v[k]);
        for (at, &(m, _, _)) in group.iter().enumerate() {
            let b = &all[m];
            for (c, v) in all.iter().enumerate() {
                if c == m || !supported && (b.bounce != 0. || v.bounce != 0.) {
                    continue;
                }
                if (speed - v.v[k]) * (v.p[k] - b.p[k]).signum() <= EPS
                    || b.gap(v, k).abs() > EPS
                    || b.gap(v, 1 - k) >= -EPS
                    || group.iter().any(|e| e.0 == c)
                {
                    continue;
                }
                group.push((c, at, 0.));
                continue 'expand;
            }
        }
        break (speed, fixed);
    };
    for at in 0..group.len() {
        let b = &mut all[group[at].0];
        if b.inv == 0. {
            continue;
        }
        let delta = (speed - b.v[k]) / b.inv;
        group[at].2 = delta;
        if let Some(f) = fixed {
            group[f].2 -= delta
        }
        b.v[k] = speed;
    }
    for at in (1..group.len()).rev() {
        let (m, parent, delta) = group[at];
        group[parent].2 += delta;
        impact.contact(all, group[parent].0, m, delta);
    }
    Ok(())
}

#[derive(Deserialize)]
struct World {
    durations: Vec<f64>,
    bodies: Vec<Body>,
}
impl World {
    fn drive(&mut self, frame: usize) {
        let seconds = self.durations[frame] / 1000.;
        for b in &mut self.bodies {
            if let Some(path) = &b.path {
                for k in 0..2 {
                    b.p[k] = path[frame][k] + b.origin[k];
                    b.v[k] = (path[frame + 1][k] - path[frame][k]) / seconds;
                }
            }
        }
    }
    fn sample(&mut self) {
        let all = &mut self.bodies;
        for i in 0..all.len() {
            let contacts = all
                .iter()
                .enumerate()
                .filter(|(j, b)| *j != i && all[i].gap(b, 0) <= EPS && all[i].gap(b, 1) <= EPS)
                .map(|(_, b)| b.index)
                .collect();
            let state = all[i].state();
            all[i].track.samples.push(Sample { state, contacts })
        }
    }
    fn run(&mut self) -> Result<()> {
        let gravity = self.bodies.iter().any(|b| b.gravity != 0.);
        let drivers = self.bodies.iter().any(|b| b.path.is_some());
        let mut elapsed = 0.;
        let mut work = 0;
        for frame in 0..self.durations.len() {
            let ms = self.durations[frame];
            let seconds = ms / 1000.;
            self.drive(frame);
            for b in &mut self.bodies {
                for i in 0..b.impulses.len() {
                    let push = &b.impulses[i];
                    if push.frame != frame {
                        continue;
                    }
                    b.v[0] += push.x * b.inv;
                    b.v[1] += push.y * b.inv;
                    b.record(frame, elapsed, None, [push.x, push.y]);
                }
            }
            let steps = if gravity {
                (seconds * 60.).ceil() as usize
            } else {
                1
            };
            let dt = seconds / steps as f64;
            let mut updated = false;
            let mut advance = |world: &mut Self, start: f64, span: f64, step: f64| -> Result<()> {
                let mut used = 0.;
                for _ in 0..1024 {
                    let all = &mut world.bodies;
                    work += all.len() * all.len();
                    if work > 60_000_000 {
                        break;
                    }
                    let remaining = span - used;
                    let mut next: Option<Hit> = None;
                    for i in 0..all.len() {
                        for j in i + 1..all.len() {
                            if let Some(hit) = collision(all, i, j, remaining) {
                                if next.is_none_or(|old| hit.time < old.time) {
                                    next = Some(hit)
                                }
                            }
                        }
                    }
                    let delta = next.map_or(remaining, |h| h.time);
                    if delta > 0. {
                        for b in all.iter_mut() {
                            for k in 0..2 {
                                b.p[k] += b.v[k] * delta
                            }
                        }
                    }
                    let Some(hit) = next else { return Ok(()) };
                    used += delta;
                    let more = frame + 1 < world.durations.len();
                    if drivers && !updated && more && start + used >= seconds - 1e-12 {
                        world.drive(frame + 1);
                        updated = true;
                        continue;
                    }
                    let time = round((elapsed + (start + used) * 1000.) * 1e6) / 1e6;
                    resolve(
                        all,
                        hit,
                        frame + usize::from(more && time >= elapsed + ms),
                        time,
                        step,
                    )?
                }
                Err(Error::from_reason(
                    "Physics contact budget exceeded. Check for trapped bodies or reduce motion.",
                ))
            };
            advance(self, 0., 0., 0.)?;
            self.sample();
            for i in 0..steps {
                if gravity {
                    for b in &mut self.bodies {
                        b.v[1] += b.gravity * dt / 2.
                    }
                }
                advance(self, i as f64 * dt, dt, if gravity { dt } else { 0. })?;
                if gravity {
                    for b in &mut self.bodies {
                        b.v[1] += b.gravity * dt / 2.
                    }
                }
            }
            if gravity {
                advance(self, seconds, 0., dt)?
            }
            elapsed += ms;
        }
        for b in &mut self.bodies {
            b.track.end = b.state()
        }
        Ok(())
    }
}
#[napi(catch_unwind)]
pub fn simulate(input: String) -> Result<String> {
    let mut world: World =
        serde_json::from_str(&input).map_err(|e| Error::from_reason(e.to_string()))?;
    if world.durations.len() > 180
        || world.durations.iter().any(|&v| v <= 0. || v > 60000.)
        || world.bodies.len() > 64
        || world.bodies.iter().any(|b| {
            b.path
                .as_ref()
                .is_some_and(|p| p.len() != world.durations.len() + 1)
        })
    {
        return Err(Error::from_reason("Invalid physics timeline"));
    }
    world.run()?;
    serde_json::to_string(
        &world
            .bodies
            .into_iter()
            .map(|b| b.track)
            .collect::<Vec<_>>(),
    )
    .map_err(|e| Error::from_reason(e.to_string()))
}
