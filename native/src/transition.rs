//! Bake time-weighted transitions from sampled poses. Keep discrete cels on
//! the original frames and never interpolate them as if they were motion.
use crate::{curves::shortest, geometry::round};
use napi::{Error, Result};
use napi_derive::napi;
use std::f64::consts::{FRAC_1_SQRT_2, PI};

#[napi]
pub fn bridge_times(hold: f64, bridge: Vec<f64>, linear: bool) -> Vec<f64> {
    let total = bridge.iter().fold(hold, |a, b| a + b);
    let mut time = hold;
    bridge
        .iter()
        .map(|ms| {
            let u = time / total;
            time += ms;
            if linear {
                u
            } else {
                u * u * (3. - 2. * u)
            }
        })
        .collect()
}

fn mix(x: f64, y: f64, t: f64, angle: bool) -> f64 {
    round(x + t * if angle { shortest(y - x) } else { y - x })
}

// Avoid collapsing the elbow when the wrist crosses its moving shoulder.
// Diametrically opposite endpoints use the lower arc in both directions.
fn wrist(m: &[f64], t: f64) -> Option<Vec<f64>> {
    let &[ax, ay, ex, ey, a, bx, by, fx, fy, b, reach] = m else {
        return None;
    };
    let (x, y) = (ex - ax, ey - ay);
    let (dx, dy) = (fx - bx - x, fy - by - y);
    let closest = -(x * dx + y * dy) / (dx * dx + dy * dy);
    if !(closest > 0. && closest < 1.) || (x + dx * closest).hypot(y + dy * closest) >= reach * 0.25
    {
        return None;
    }
    let mut turn = (x * dy - y * dx).atan2(x * (x + dx) + y * (y + dy));
    if turn.abs() == PI {
        turn = if x < 0. { -PI } else { PI }
    }
    let radius = (reach - FRAC_1_SQRT_2)
        .max(0.)
        .min((1. - t) * x.hypot(y) + t * (x + dx).hypot(y + dy));
    let (sin, cos) = (y.atan2(x) + t * turn).sin_cos();
    Some(vec![
        mix(ax, bx, t, false) + round(radius * cos),
        mix(ay, by, t, false) + round(radius * sin),
        mix(a, b, t, true),
    ])
}

fn blend(mode: &str, t: f64, x: &[f64], y: &[f64], extra: &[f64]) -> Result<Vec<f64>> {
    if x.is_empty() || y.is_empty() {
        return Ok(if t < 0.5 { x } else { y }.to_vec());
    }
    if matches!(mode, "depth" | "turn" | "spatial" | "roll") {
        if x.len() != y.len() {
            return Err(Error::from_reason("Mismatched motion channels"));
        }
        return Ok(x
            .iter()
            .zip(y)
            .enumerate()
            .map(|(i, (&a, &b))| match mode {
                "turn" if t != 0. => shortest(a + t * shortest(b - a)),
                "spatial" if i == 3 => a + t * shortest(b - a),
                "roll" => mix(a, b, t, false),
                _ => a + t * (b - a),
            })
            .collect());
    }
    if x.len() < 2 || y.len() < 2 {
        return Err(Error::from_reason("Incomplete transition pose"));
    }
    if mode == "arm" && t != 0. {
        if let Some(result) = wrist(extra, t) {
            return Ok(result);
        }
    }
    let mut fraction = t;
    let mut lift = 0.;
    if mode == "leg" && t != 0. && x[0] != y[0] && x[1] == y[1] {
        if let &[floor, reach, stagger] = extra {
            if x[1] == floor {
                if stagger >= 0. {
                    fraction = (2. * t - stagger).clamp(0., 1.)
                }
                if fraction > 0. && fraction < 1. {
                    lift =
                        round((PI * fraction).sin() * (x[0] - y[0]).abs().min(reach * 0.3)).max(1.);
                }
            }
        }
    }
    Ok(vec![
        mix(x[0], y[0], fraction, mode == "fk"),
        mix(x[1], y[1], fraction, false) - lift,
        mix(
            *x.get(2).unwrap_or(&0.),
            *y.get(2).unwrap_or(&0.),
            fraction,
            true,
        ),
    ])
}

#[napi(catch_unwind)]
pub fn blend_track(
    mode: String,
    weights: Vec<f64>,
    a: Vec<Vec<f64>>,
    b: Vec<Vec<f64>>,
    context: Vec<Vec<f64>>,
) -> Result<Vec<Vec<f64>>> {
    if weights.len() != a.len()
        || a.len() != b.len()
        || weights.len() > 180
        || (!context.is_empty() && context.len() != weights.len())
    {
        return Err(Error::from_reason("Invalid transition tracks"));
    }
    weights
        .into_iter()
        .enumerate()
        .map(|(i, t)| {
            blend(
                &mode,
                t,
                &a[i],
                &b[i],
                context.get(i).map_or(&[], Vec::as_slice),
            )
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn opposite_wrist_poses_take_lower_arc_in_either_direction() {
        for d in [-8., 8.] {
            let end = wrist(
                &[
                    10.,
                    10.,
                    10. + d,
                    10.,
                    170.,
                    10.,
                    10.,
                    10. - d,
                    10.,
                    -170.,
                    10.,
                ],
                0.5,
            )
            .unwrap();
            assert_eq!(end, [10., 18., 180.]);
        }
    }
    #[test]
    fn step_moves_only_one_shoe_at_a_time() {
        for (parity, y) in [(0., 7.), (1., 10.)] {
            let step = blend("leg", 0.25, &[0., 10.], &[6., 10.], &[10., 10., parity]).unwrap();
            assert_eq!(step[1], y);
        }
    }
}
