//! Dense body, limb and contact tracks for the optional gait tool.
use crate::{
    curves::travel,
    extremities::{pose_boot, roll_cycle},
    geometry::round,
};
use napi::{Error, Result};
use napi_derive::napi;
use serde::{Deserialize, Serialize};
use std::f64::consts::{PI, TAU};
#[derive(Deserialize)]
struct Leg {
    x: f64,
    ankle: f64,
    tip: String,
    colors: String,
    pad: i32,
    right: bool,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Options {
    action: String,
    frames: usize,
    ground_y: f64,
    legs: Vec<Leg>,
    arms: Vec<bool>,
    advance: f64,
    direction: f64,
    lean: f64,
    bob: f64,
    lift: f64,
    len: f64,
    arm_swing: Option<f64>,
    foot_roll: Option<bool>,
}
#[derive(Serialize)]
struct Lock {
    start: usize,
    end: usize,
    x: f64,
}
#[derive(Serialize)]
struct Path {
    points: Vec<[f64; 2]>,
    roll: Vec<f64>,
    lock: Lock,
}
#[derive(Serialize)]
struct Gait {
    body: Vec<[f64; 3]>,
    legs: Vec<Path>,
    arms: Vec<Vec<[f64; 3]>>,
}
#[napi(catch_unwind)]
pub fn gait(input: String) -> Result<String> {
    let o: Options = serde_json::from_str(&input).map_err(|e| Error::from_reason(e.to_string()))?;
    let n = o.frames;
    if !(6..=60).contains(&n) || !n.is_multiple_of(2) || o.legs.len() > 4 {
        return Err(Error::from_reason("Invalid gait"));
    }
    let running = o.action == "run";
    let moving = running || o.action == "walk" || o.action == "trot";
    let jump = o.action == "jump";
    let (direction, lean, bob, lift, len) = (o.direction, o.lean, o.bob, o.lift, o.len);
    let four = o.legs.len() == 4;
    let stance = if running { (n / 3).max(2) } else { n / 2 };
    let rise = n / 4;
    let land = n - rise;
    let frames = n as f64;
    let arc = |i: usize, up: usize, down: usize| {
        4. * (i - up) as f64 * (down - i) as f64 / ((down - up) as f64).powi(2)
    };
    let flight = |i| {
        if i > rise && i < land {
            arc(i, rise, land)
        } else {
            0.
        }
    };
    let squat = |i| {
        if i <= rise {
            (PI * i as f64 / rise as f64).sin()
        } else if i >= land {
            (PI * (i - land) as f64 / (n - land) as f64).sin()
        } else {
            0.
        }
    };
    let body = (0..n)
        .map(|i| {
            let y = if jump {
                squat(i) * len * 0.23 - flight(i) * lift
            } else if moving {
                bob * (2. * TAU * i as f64 / frames).sin()
            } else {
                bob * 0.5 * (1. - (TAU * i as f64 / frames).cos())
            };
            let angle = lean
                + if jump {
                    round(9. * direction * squat(i))
                } else {
                    0.
                };
            [0., round(y), angle]
        })
        .collect();
    let mut legs = Vec::new();
    for (index, l) in o.legs.iter().enumerate() {
        let start = if index == 0 || index == 3 { 0 } else { n / 2 };
        let spread = travel(o.advance, start as f64, (start + stance - 1) as f64, frames) / 2.;
        let front = round(l.x + spread);
        let back = front - 2. * spread;
        let stagger = four && n >= 8;
        let release = rise - usize::from(stagger && index < 2);
        let landing = land + usize::from(stagger && index >= 2);
        let lock = if moving {
            Lock {
                start,
                end: start + stance - 1,
                x: front,
            }
        } else if jump {
            Lock {
                start: landing,
                end: release,
                x: l.x,
            }
        } else {
            Lock {
                start: 0,
                end: n - 1,
                x: l.x,
            }
        };
        let mut points = Vec::with_capacity(n);
        let mut roll = Vec::new();
        for i in 0..n {
            if !moving {
                if !jump || i <= release || i >= landing {
                    points.push([l.x, l.ankle]);
                    continue;
                }
                let tuck = arc(i, release, landing);
                let side = if index % 2 != 0 { 1. } else { -1. };
                let extend = if four {
                    [0.26, 0.26, -0.26, 0.07][index]
                } else {
                    side * 0.13
                };
                points.push([
                    l.x + round(tuck * extend * direction * len),
                    l.ankle - round(flight(i) * lift + tuck * len * (0.22 + side * 0.07)).max(1.),
                ]);
                continue;
            }
            let phase = (i + n - start) % n;
            let (shift, y) = if o.foot_roll.unwrap_or(false) {
                let a = roll_cycle(phase as f64, frames, stance as f64, running, direction);
                roll.push(a);
                let f = pose_boot(l.tip.clone(), l.colors.clone(), l.pad, l.right, a)?.foot;
                (f.shift as f64, o.ground_y - f.down as f64)
            } else {
                (0., l.ankle)
            };
            if phase < stance {
                points.push([
                    front + shift - travel(o.advance, start as f64, (start + phase) as f64, frames),
                    y,
                ]);
                continue;
            }
            let t = (phase - stance + 1) as f64 / (n - stance + 1) as f64;
            let stretch = direction * len * if running { 0.32 } else { 0.12 } * (t * TAU).sin();
            let height = lift
                * (t * PI).sin()
                * if running {
                    1. + 0.38 * (t * PI).cos()
                } else {
                    1.
                };
            points.push([
                round(back + (front - back) * t - stretch) + shift,
                y - round(height).max(1.),
            ])
        }
        legs.push(Path { points, roll, lock })
    }
    let arms = o
        .arms
        .iter()
        .enumerate()
        .map(|(index, &left)| {
            let flex = if running {
                88.
            } else if moving {
                42.
            } else {
                25.
            };
            let neutral = (if left { 1. } else { -1. }) * flex / 2.
                - lean
                - direction
                    * if running {
                        24.
                    } else if moving {
                        8.
                    } else if index != 0 {
                        15.
                    } else {
                        -8.
                    };
            let swing = o.arm_swing.unwrap_or(if running {
                55.
            } else if moving {
                32.
            } else if jump {
                87.
            } else {
                4.
            });
            (0..n)
                .map(|i| {
                    let cycle = (TAU * (i as f64 - if running { 0. } else { -0.5 }) / frames).cos()
                        * if index != 0 { -1. } else { 1. };
                    let angle = neutral
                        + direction
                            * if jump {
                                32. * squat(i) - swing * flight(i)
                            } else {
                                swing * cycle
                            };
                    [
                        i as f64,
                        round(angle),
                        round(
                            flex + if moving {
                                9. * (TAU * i as f64 / frames).sin()
                            } else {
                                0.
                            },
                        ),
                    ]
                })
                .collect()
        })
        .collect();
    serde_json::to_string(&Gait { body, legs, arms }).map_err(|e| Error::from_reason(e.to_string()))
}

#[napi(catch_unwind)]
pub fn hip_shift(frame: u32, legs: Vec<Vec<f64>>) -> Result<f64> {
    let mut shift: f64 = 0.;
    for leg in legs {
        let &[dx, dy, upper, lower, min_flex] = leg.as_slice() else {
            return Err(Error::from_reason("Invalid leg"));
        };
        let r2 = upper * upper + lower * lower + 2. * upper * lower * (min_flex * PI / 180.).cos();
        if dx * dx > r2 {
            return Err(Error::from_reason(format!(
                "Stride too long at frame {frame}. Reduce advanceX or lean."
            )));
        }
        shift = shift.max(dy - (r2 - dx * dx).sqrt().floor())
    }
    Ok(shift)
}
