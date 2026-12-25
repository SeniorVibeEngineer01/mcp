//! Project a pair of limb segments and resolve contact inside one native call.
//! The search preserves fractional lengths until the final planar IK/FK solve.
use crate::planar::{evaluate, PlanarPose};
use napi::{Error, Result};
use napi_derive::napi;

const RAD: f64 = std::f64::consts::PI / 180.;
const EPS: f64 = 1e-6;
type Pair = [f64; 2];

fn acos(v: f64) -> f64 {
    v.clamp(-1., 1.).acos() / RAD
}
fn factors(u: f64, v: f64) -> Pair {
    let (a, b) = (u * RAD).sin_cos();
    let (c, d) = (v * RAD).sin_cos();
    [a * c, b * d]
}

#[napi]
pub fn spatial_flex(u: f64, v: f64, angle: f64) -> f64 {
    let [base, scale] = factors(u, v);
    acos(base + scale * (angle * RAD).cos())
}

fn range([u, v]: Pair, [lo, hi]: Pair, [min, max]: Pair) -> Option<Pair> {
    let [offset, scale] = factors(u, v);
    if spatial_flex(u, v, lo) > max + EPS || spatial_flex(u, v, hi) < min - EPS {
        return None;
    }
    if scale < 1e-10 {
        return Some([lo, hi]);
    }
    let angle = |limit: f64| acos(((limit * RAD).cos() - offset) / scale);
    let hi = hi.min(angle(max));
    Some([lo.max(angle(min)).min(hi), hi])
}

#[napi]
pub fn planar_range(u: f64, v: f64, lo: f64, hi: f64, min: f64, max: f64) -> Option<Vec<f64>> {
    range([u, v], [lo, hi], [min, max]).map(Vec::from)
}

#[napi(object)]
pub struct Projection {
    pub upper: f64,
    pub lower: f64,
    pub adjusted: Option<bool>,
}
#[napi(object)]
pub struct Depth {
    pub z: Vec<f64>,
    pub tilt: Vec<f64>,
    pub clamped: Option<bool>,
    pub conflict: Option<bool>,
    pub adjusted: Option<bool>,
    pub flex: f64,
}
#[napi(object)]
pub struct Solution {
    pub pose: PlanarPose,
    pub projection: Option<Projection>,
    pub depth: Option<Depth>,
}

struct Chain {
    args: [f64; 13],
    fk: bool,
    left: bool,
    exact: bool,
    full: Pair,
}
impl Chain {
    // When a manual shortening would move a planted foot or a grip, restore
    // only the missing reach. With angular limits try the nominal chain too.
    fn pinned(&self) -> Solution {
        let run = |[upper, lower]: Pair| {
            let mut args = self.args;
            args[4] = upper;
            args[5] = lower;
            evaluate(args, self.fk, self.left, false, false)
        };
        let [x, y, tx, ty, mut u, mut v, ..] = self.args;
        let [a, b] = self.full;
        let pose = run([u, v]);
        if !self.exact || [u, v] == self.full || (!pose.limited && pose.miss <= EPS) {
            return Solution {
                pose,
                depth: None,
                projection: None,
            };
        }
        if pose.miss > EPS {
            let d = (tx - x).hypot(ty - y);
            if d > u + v {
                let t = ((d - u - v) / (a - u + (b - v))).min(1.);
                u += (a - u) * t;
                v += (b - v) * t;
            } else if u > v {
                v = b.min(u - d)
            } else {
                u = a.min(v - d)
            }
        }
        let mut pose = run([u, v]);
        if pose.limited {
            let full = run(self.full);
            if !full.limited && full.miss <= EPS {
                pose = full;
                u = a;
                v = b
            }
        }
        Solution {
            pose,
            depth: None,
            projection: Some(Projection {
                upper: u,
                lower: v,
                adjusted: Some(u != self.args[4] || v != self.args[5]),
            }),
        }
    }

    fn solve(&self, offsets: [f64; 4], limits: [f64; 6], has_flex: bool) -> Solution {
        let [z0, z1, z2, origin] = offsets;
        let [umin, umax, vmin, vmax, min, max] = limits;
        let attempt = |fraction: f64, [a, b]: Pair| {
            let du = (z1 - z0) * fraction;
            let dv = (z2 - z1) * fraction;
            let angle = |d: f64, l: f64| (d / l).clamp(-1., 1.).asin() / RAD;
            let u = angle(du, a).max(umin).min(umax);
            let v = angle(dv, b).max(vmin).min(vmax);
            let rise = a * (u * RAD).sin();
            let reach = b * (v * RAD).sin();
            let mut args = self.args;
            let mut conflict = false;
            if has_flex {
                match range([u, v], [args[11], args[12]], [min, max]) {
                    Some([lo, hi]) => {
                        args[11] = lo;
                        args[12] = hi
                    }
                    None => conflict = true,
                }
            }
            args[4] = (a * a - rise * rise).max(0.).sqrt();
            args[5] = (b * b - reach * reach).max(0.).sqrt();
            let pose = evaluate(args, self.fk, self.left, conflict, true);
            let root = origin + z0;
            let depth = Depth {
                z: vec![root, root + rise, root + rise + reach],
                tilt: vec![u, v],
                clamped: ((du - rise).abs() > EPS || (dv - reach).abs() > EPS).then_some(true),
                conflict: conflict.then_some(true),
                adjusted: None,
                flex: spatial_flex(u, v, pose.bend),
            };
            Solution {
                pose,
                projection: Some(Projection {
                    upper: args[4],
                    lower: args[5],
                    adjusted: None,
                }),
                depth: Some(depth),
            }
        };
        let valid = |p: &Solution| {
            p.depth.as_ref().is_some_and(|d| d.conflict.is_none())
                && (!self.exact || (!p.pose.limited && p.pose.miss <= EPS))
        };
        let size = [self.args[4], self.args[5]];
        let initial = attempt(1., size);
        if valid(&initial) {
            return initial;
        }
        // Minimum reach can exclude zero depth. Locate a valid interval
        // before bisecting. A manual shortening is relaxed only for contacts.
        for (size, last) in [(size, 15), (self.full, 16)] {
            if last == 16 && (!self.exact || self.args[4] == size[0] && self.args[5] == size[1]) {
                break;
            }
            for i in (0..=last).rev() {
                let mut low = f64::from(i) / 16.;
                let mut high = (low + 1. / 16.).min(1.);
                let mut best = attempt(low, size);
                if !valid(&best) {
                    continue;
                }
                for _ in 0..18 {
                    if low >= high {
                        break;
                    }
                    let mid = (low + high) * 0.5;
                    let p = attempt(mid, size);
                    if valid(&p) {
                        best = p;
                        low = mid
                    } else {
                        high = mid
                    }
                }
                if let Some(p) = &mut best.projection {
                    p.adjusted = Some(true)
                }
                if let Some(d) = &mut best.depth {
                    d.adjusted = Some(true)
                }
                return best;
            }
        }
        initial
    }
}

#[napi(catch_unwind)]
pub fn project_chain(
    values: Vec<f64>,
    fk: bool,
    left: bool,
    exact: bool,
    upper: f64,
    lower: f64,
    spatial: Option<Vec<f64>>,
) -> Result<Solution> {
    let args = values
        .try_into()
        .map_err(|_| Error::from_reason("Invalid chain"))?;
    let chain = Chain {
        args,
        fk,
        left,
        exact,
        full: [upper, lower],
    };
    let Some(s) = spatial else {
        return Ok(chain.pinned());
    };
    let &[z0, z1, z2, origin, u0, u1, v0, v1, min, max] = s.as_slice() else {
        return Err(Error::from_reason("Invalid depth limits"));
    };
    Ok(chain.solve(
        [z0, z1, z2, origin],
        [u0, u1, v0, v1, min, max],
        min.is_finite(),
    ))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn planted_shoe_retains_maximum_reachable_depth() {
        let chain = Chain {
            args: [0., 0., 0., 16., 10., 10., 0., 1., 0., -180., 180., 0., 180.],
            fk: false,
            left: false,
            exact: true,
            full: [10., 10.],
        };
        let result = chain.solve([0., 10., 20., 2.], [-90., 90., -90., 90., 0., 180.], false);
        assert_eq!(result.pose.end, [0., 16.]);
        let depth = result.depth.unwrap();
        assert_eq!(depth.adjusted, Some(true));
        // Two 6-8-10 triangles, with a 2 px offset from the parent.
        assert!((depth.z[2] - 14.).abs() < 1e-5);
    }
    #[test]
    fn opposite_axial_segments_are_folded_at_every_planar_angle() {
        for flex in [0., 45., 90., 180.] {
            assert_eq!(spatial_flex(90., -90., flex), 180.)
        }
        assert!(range([90., -90.], [0., 180.], [0., 150.]).is_none());
    }
}
