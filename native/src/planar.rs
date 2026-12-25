//! Planar IK and FK. Compute the full continuous pose before snapping the
//! joint and endpoint separately. Exact contacts disable soft reach.
use crate::geometry::{round, V};
use napi::{Error, Result};
use napi_derive::napi;
const RAD: f64 = std::f64::consts::PI / 180.;
#[napi(object)]
pub struct PlanarPose {
    pub joint: Vec<f64>,
    pub end: Vec<f64>,
    pub miss: f64,
    pub bend: f64,
    pub limited: bool,
    pub eased: bool,
}
#[napi(catch_unwind)]
pub fn planar(
    values: Vec<f64>,
    fk: bool,
    left: bool,
    conflict: bool,
    projected: bool,
) -> Result<PlanarPose> {
    let args = values
        .try_into()
        .map_err(|_| Error::from_reason("Invalid planar pose"))?;
    Ok(evaluate(args, fk, left, conflict, projected))
}

pub(crate) fn evaluate(
    values: [f64; 13],
    fk: bool,
    left: bool,
    conflict: bool,
    projected: bool,
) -> PlanarPose {
    let [x, y, tx, ty, u, v, parent, sign, softness, lo, hi, min_flex, max_flex] = values;
    let swing = |a: f64| a.max(lo).min(hi);
    let forward = |asked: f64, flex: f64, miss: f64, eased: bool| {
        let upper = swing(asked);
        let bend = flex.max(min_flex).min(max_flex);
        let a = (parent + upper) * RAD;
        let b = a + sign * bend * RAD;
        let jx = x - u * a.sin();
        let jy = y + u * a.cos();
        PlanarPose {
            joint: vec![round(jx), round(jy)],
            end: vec![round(jx - v * b.sin()), round(jy + v * b.cos())],
            bend,
            miss,
            limited: conflict || (upper - asked).abs() > 1e-6 || (bend - flex).abs() > 1e-6,
            eased,
        }
    };
    if fk {
        return forward(tx, ty, 0., false);
    }
    let distance = V(tx - x, ty - y, 0.).len();
    let (ax, ay) = if distance > 0. {
        ((tx - x) / distance, (ty - y) / distance)
    } else {
        (0., 1.)
    };
    let (max, min) = (u + v, (u - v).abs());
    let hard = distance.max(min).min(max);
    let soft = softness.min(max - min);
    let eased = soft > 0. && distance > max - soft;
    let reach = if eased {
        max - (max + soft - distance).max(0.).powi(2) / (4. * soft)
    } else {
        hard
    };
    let along = if reach != 0. {
        (u * u - v * v + reach * reach) / (2. * reach)
    } else {
        0.
    };
    let offset = (u * u - along * along).max(0.).sqrt() * sign;
    let (jx, jy) = (ax * along + ay * offset, ay * along - ax * offset);
    let miss = (hard - distance).abs();
    let mut bend = 0.;
    if projected || lo.is_finite() || min_flex != 0. || max_flex != 180. {
        let flex = if u * v > 1e-10 {
            ((reach * reach - u * u - v * v) / (2. * u * v))
                .clamp(-1., 1.)
                .acos()
                / RAD
        } else {
            min_flex
        };
        let raw = if u > 1e-10 {
            (-jx).atan2(jy) / RAD - parent
        } else if v > 1e-10 {
            (-ax).atan2(ay) / RAD - parent - sign * flex
        } else {
            swing(0.)
        };
        let wrapped = (((raw + 180.) % 360.) + 360.) % 360. - 180.;
        let s = if wrapped == -180. && left && hi == 180. {
            180.
        } else {
            wrapped
        };
        let result = forward(s, flex, miss, eased);
        if result.limited {
            return result;
        }
        bend = result.bend;
    }
    PlanarPose {
        joint: vec![round(x + jx), round(y + jy)],
        end: vec![round(x + ax * reach), round(y + ay * reach)],
        miss,
        bend,
        limited: false,
        eased,
    }
}

#[napi]
pub fn shoulder(x: f64, y: f64, tx: f64, ty: f64, angle: f64, reach: f64, amount: f64) -> Vec<f64> {
    let (s, c) = (angle * RAD).sin_cos();
    let (dx, dy) = ((tx - x) / reach, (ty - y) / reach);
    let (side, up) = (c * dx + s * dy, s * dx - c * dy);
    let ramp = |v: f64| {
        let t = v.clamp(0., 1.);
        t * t * (3. - 2. * t)
    };
    let max = amount.min(reach / 6.);
    let a = max * side.signum() * ramp((side.abs() - 0.55) / 0.45);
    let b = -max * ramp((up + 0.1) / 0.85);
    vec![round(x + c * a - s * b), round(y + s * a + c * b)]
}
