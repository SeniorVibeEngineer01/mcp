//! Same sampling order, random stream and stable tie-breaking as motion-search.ts.
//! Only independent trials in a generation run concurrently.
use crate::clip::{Clip, Path, Site};
use crate::geometry::{round, V};
use rayon::prelude::*;
use serde::Serialize;
use std::collections::HashSet;
use std::sync::Arc;
use std::time::{Duration, Instant};

type Delta = (usize, usize, V);
#[derive(Serialize)]
pub struct Output {
    pub tested: usize,
    pub refined: usize,
    pub stop: &'static str,
    pub variants: Vec<Vec<Delta>>,
    pub workers: usize,
}
struct Trial {
    path: Path,
    issue: Option<Site>,
    cost: f64,
    polish: f64,
    defects: f64,
}

fn evaluate(clip: &Clip, path: Path) -> Option<Arc<Trial>> {
    let m = clip.evaluate(&path)?;
    let mut travel = 0.;
    for &k in &clip.selected {
        for (key, control) in path[k].iter().zip(clip.edit[k].iter()) {
            if let (Some(key), Some(control)) = (key, control) {
                let d = *key - *control;
                travel += d.0 * d.0;
                travel += d.1 * d.1;
                travel += d.2 * d.2;
            }
        }
    }
    let rough = m.roughness / clip.baseline[1].max(1.);
    let displacement = clip.weights.weight * travel;
    Some(Arc::new(Trial {
        path,
        issue: m.issue,
        defects: m.defects,
        cost: m.defects
            + displacement
            + if clip.issues {
                0.
            } else {
                (rough * 3.).min(4.)
            },
        polish: m.defects * 10. + 5. * rough + displacement,
    }))
}

struct Random(u32);
impl Random {
    fn next(&mut self) -> f64 {
        self.0 = self.0.wrapping_mul(1664525).wrapping_add(1013904223);
        self.0 as f64 / 4294967296.
    }
    fn shift(&mut self, r: f64) -> f64 {
        round((self.next() - 0.5) * 2. * r * 10.) / 10.
    }
}

fn change(clip: &Clip, path: &mut Path, (k, i): Site, delta: V) -> bool {
    let Some(base) = clip.edit[k][i] else {
        return false;
    };
    let current = path[k][i].unwrap_or(base);
    let next = current + delta;
    let d = next - base;
    if next == current || !next.bounded() || d.dot(d) > clip.weights.radius.powi(2) {
        return false;
    }
    Arc::make_mut(&mut path[k])[i] = Some(next);
    true
}

fn differences<'a>(clip: &'a Clip, path: &'a Path) -> impl Iterator<Item = Delta> + 'a {
    clip.selected.iter().flat_map(move |&k| {
        path[k].iter().enumerate().filter_map(move |(i, &point)| {
            point
                .filter(|_| point != clip.original[k][i])
                .map(|v| (k, i, v))
        })
    })
}
type Signature = Vec<(usize, usize, [u64; 3])>;
struct Search<'a> {
    clip: &'a Clip,
    deadline: Instant,
    pool: Vec<Arc<Trial>>,
    seen: HashSet<Signature>,
}
impl Search<'_> {
    fn running(&self) -> bool {
        self.seen.len() < self.clip.max_candidates && Instant::now() < self.deadline
    }
    fn accept(&mut self, path: &Path) -> bool {
        if !self.running() {
            return false;
        }
        let signature = differences(self.clip, path)
            .map(|(k, i, v)| (k, i, [v.0.to_bits(), v.1.to_bits(), v.2.to_bits()]))
            .collect();
        self.seen.insert(signature)
    }
    fn rank(&mut self, jobs: Vec<Path>) {
        let clip = self.clip;
        // Collect in input order. Filtering on the worker side would make ranking
        // depend on scheduling when two proposals have identical scores.
        let results: Vec<_> = jobs.into_par_iter().map(|p| evaluate(clip, p)).collect();
        self.pool.extend(results.into_iter().flatten());
        self.pool.sort_by(|a, b| a.cost.total_cmp(&b.cost));
        self.pool.truncate(48);
    }
    fn rounds(&mut self, source: &Trial) -> usize {
        let c = self.clip;
        for &site in c.focus.iter().take(12) {
            let mut jobs = Vec::new();
            for d in [
                V(-1., 0., 0.),
                V(1., 0., 0.),
                V(0., 1., 0.),
                V(0., -1., 0.),
                V(0., 0., 1.),
                V(0., 0., -1.),
            ] {
                if !self.running() {
                    break;
                }
                let mut path = self.pool[0].path.clone();
                if change(c, &mut path, site, d) && self.accept(&path) {
                    jobs.push(path);
                }
            }
            self.rank(jobs);
            if !self.running() {
                break;
            }
        }
        let mut stale = 0;
        let mut rng = Random(419);
        for round in 0..80 {
            if !self.running() || stale >= 8 {
                break;
            }
            let before = self.pool[0].cost;
            let mut jobs = Vec::new();
            for attempt in 0..28 {
                if !self.running() {
                    break;
                }
                let idx = (rng.next().powi(2) * self.pool.len().min(5) as f64) as usize;
                let parent = &self.pool[idx];
                let (k, i) = parent
                    .issue
                    .filter(|(k, _)| c.selected.contains(k))
                    .unwrap_or(c.focus[attempt % c.focus.len()]);
                let radius = [1., 1.65, 0.45, 0.25, 0.6][round % 5];
                let first = i + (rng.next() * 3.) as usize + c.count() - 2;
                let count = (rng.next() * 3.) as usize + 1;
                let mut path = parent.path.clone();
                let mut changed = false;
                for j in first..first + count {
                    let frame = j % c.count();
                    if c.edit[k][frame].is_none() {
                        continue;
                    }
                    let delta = V(rng.shift(radius), rng.shift(radius), rng.shift(radius));
                    changed = change(c, &mut path, (k, frame), delta);
                    if !changed {
                        break;
                    }
                }
                if changed && self.accept(&path) {
                    jobs.push(path);
                }
            }
            self.rank(jobs);
            stale = if self.pool[0].cost < before - 1e-7 {
                0
            } else {
                stale + 1
            };
            if source.defects > 0. && self.pool.iter().filter(|t| t.defects == 0.).count() >= 8 {
                break;
            }
        }
        stale
    }
    fn refine(&mut self, source: &Arc<Trial>) {
        if self.clip.preserve || !self.running() {
            return;
        }
        let c = self.clip;
        let mut best: Vec<_> = self
            .pool
            .iter()
            .filter(|t| t.defects == 0. && !Arc::ptr_eq(t, source))
            .cloned()
            .collect();
        best.sort_by(|a, b| a.polish.total_cmp(&b.polish));
        best.truncate(3);
        for factor in [0.45, 0.25, 0.7] {
            let mut improved = false;
            for current in &mut best {
                for &k in &c.selected {
                    if !c.focus.iter().any(|&(limb, _)| limb == k) {
                        continue;
                    }
                    for i in 1..c.count() - 1 {
                        if !self.running() {
                            return;
                        }
                        if c.edit[k][i].is_none() {
                            continue;
                        }
                        let at = |j| c.sample(&current.path[k], j).0;
                        let d = at(i - 1).mix(at(i + 1), c.blend(i)) - at(i);
                        let step = |v: f64| round((v * factor).clamp(-1.5, 1.5) * 10.) / 10.;
                        let mut path = current.path.clone();
                        if !change(c, &mut path, (k, i), V(step(d.0), step(d.1), step(d.2)))
                            || !self.accept(&path)
                        {
                            continue;
                        }
                        if let Some(item) = evaluate(c, path) {
                            if item.defects == 0. && item.polish < current.polish - 1e-6 {
                                *current = item.clone();
                                improved = true;
                            }
                            self.pool.push(item);
                        }
                    }
                }
            }
            if !improved {
                break;
            }
        }
    }
}

pub fn search(clip: &Clip, start: Instant) -> Option<Output> {
    let deadline = start + Duration::from_secs_f64(clip.budget_ms / 1000.);
    if !clip.matches_reference() {
        return None;
    }
    let source = evaluate(clip, clip.original.clone())?;
    if (source.defects - clip.baseline[0]).abs() > 1e-6 {
        return None;
    }
    let mut s = Search {
        clip,
        deadline,
        pool: vec![source.clone()],
        seen: HashSet::new(),
    };
    let stale = s.rounds(&source);
    let before = s.seen.len();
    s.refine(&source);
    s.pool.retain(|p| !Arc::ptr_eq(p, &source));
    let mut closest = s.pool.clone();
    closest.sort_by(|a, b| a.cost.total_cmp(&b.cost));
    s.pool.sort_by(|a, b| a.polish.total_cmp(&b.polish));
    let mut seen = HashSet::new();
    let variants = s
        .pool
        .iter()
        .zip(&closest)
        .flat_map(|(a, b)| [a, b])
        .filter(|t| seen.insert(Arc::as_ptr(t)))
        .take(48)
        .map(|trial| differences(clip, &trial.path).collect())
        .collect();
    let tested = s.seen.len();
    let stop = if tested >= clip.max_candidates {
        "candidates"
    } else if Instant::now() >= deadline {
        "time"
    } else if stale >= 8 {
        "plateau"
    } else {
        "complete"
    };
    Some(Output {
        tested,
        refined: tested - before,
        stop,
        variants,
        workers: rayon::current_num_threads(),
    })
}
