use crate::geometry::round;
use napi::{Error, Result};
use napi_derive::napi;
use std::collections::HashMap;
use std::f64::consts::PI;
const RAD: f64 = PI / 180.;
#[napi(object)]
#[derive(Clone)]
pub struct Dot {
    pub x: i32,
    pub y: i32,
    pub color: String,
}
#[derive(Default)]
struct Ink {
    slots: HashMap<(i32, i32), usize>,
    dots: Vec<Dot>,
}
impl Ink {
    fn stamp(&mut self, x: i32, y: i32, color: &str, replace: bool) {
        let dot = Dot {
            x,
            y,
            color: color.to_owned(),
        };
        if let Some(&i) = self.slots.get(&(x, y)) {
            if replace {
                self.dots[i] = dot
            }
        } else {
            self.slots.insert((x, y), self.dots.len());
            self.dots.push(dot)
        }
    }
}
fn grid(text: &str, pivot: Option<(i32, i32)>) -> Vec<Dot> {
    let rows: Vec<_> = text.split('/').collect();
    let (ox, oy) = pivot.unwrap_or_else(|| {
        (
            (rows.iter().map(|r| r.len()).max().unwrap_or(0) / 2) as i32,
            (rows.len() / 2) as i32,
        )
    });
    let mut dots = Vec::new();
    for (y, r) in rows.iter().enumerate() {
        for (x, c) in r.chars().enumerate() {
            if c != '.' {
                dots.push(Dot {
                    x: x as i32 - ox,
                    y: y as i32 - oy,
                    color: c.to_string(),
                })
            }
        }
    }
    dots
}
#[napi]
pub fn tip_pixels(text: String) -> Vec<Dot> {
    grid(&text, None)
}
#[napi]
pub fn hand_pixels(text: String, ox: i32, oy: i32, angle: f64) -> Vec<Dot> {
    let (s, c) = (angle * RAD).sin_cos();
    let mut ink = Ink::default();
    let mut extras = Vec::new();
    for d in grid(&text, Some((ox, oy))) {
        let px = d.x as f64 * c - d.y as f64 * s;
        let py = d.x as f64 * s + d.y as f64 * c;
        let mut hit = false;
        for y in py.floor() as i32..=py.ceil() as i32 {
            for x in px.floor() as i32..=px.ceil() as i32 {
                let (dx, dy) = (x as f64 - px, y as f64 - py);
                if round(dx * c + dy * s) == 0. && round(dy * c - dx * s) == 0. {
                    ink.stamp(x, y, &d.color, true);
                    hit = true
                }
            }
        }
        if !hit {
            extras.push((round(px) as i32, round(py) as i32, d.color))
        }
    }
    for (x, y, color) in extras {
        ink.stamp(x, y, &color, false)
    }
    ink.dots
}

#[napi(object)]
pub struct Foot {
    pub angle: f64,
    pub pivot: String,
    pub pivot_x: i32,
    pub shift: i32,
    pub down: i32,
    pub side: i32,
}
#[napi(object)]
pub struct Boot {
    pub foot: Foot,
    pub pixels: Vec<Dot>,
}

// Work in the shoe's forward coordinates. The forefoot stops rotating at
// the ball before the complete shoe rotates around the toe.
#[napi(catch_unwind)]
pub fn pose_boot(tip: String, colors: String, pad: i32, right: bool, angle: f64) -> Result<Boot> {
    if !(0..=32).contains(&pad) || !colors.is_ascii() || colors.len() != 4 {
        return Err(Error::from_reason("Invalid boot"));
    }
    let dir = if right { 1 } else { -1 };
    let mut dots = grid(&tip, None);
    if dots.is_empty() || dots.iter().all(|p| p.x == dots[0].x) {
        let mut base = Vec::new();
        for x in -pad..=pad + 1 {
            for y in 0..=pad {
                let k = if y == pad || x == pad + 1 { 0 } else { 2 };
                base.push(Dot {
                    x: x * dir,
                    y,
                    color: colors[k..=k].to_owned(),
                })
            }
        }
        base.append(&mut dots);
        dots = base;
    }
    let bottom = dots.iter().map(|d| d.y).max().unwrap();
    let sole = dots.iter().filter(|d| d.y == bottom).map(|d| d.x * dir);
    let heel = sole.clone().min().unwrap();
    let toe = sole.max().unwrap();
    let ball = toe - round((toe - heel) as f64 / 3.) as i32;
    let pitch = angle * dir as f64;
    let pivot = if pitch < 0. {
        "heel"
    } else if pitch == 0. {
        "flat"
    } else if pitch <= 26. {
        "ball"
    } else {
        "toe"
    };
    let floor = pad.max(bottom);
    let lift = pitch.min(26.) * RAD;
    let push = (pitch - 26.).max(0.) * RAD;
    let center = if pitch < 0. { heel } else { ball };
    let rotate = |x: i32, y: i32| {
        let u = x * dir;
        let t = if pitch > 0. && u > ball { 0. } else { lift };
        let a = center as f64 + t.cos() * (u - center) as f64
            - t.sin() * (y - floor) as f64
            - toe as f64;
        let b = t.sin() * (u - center) as f64 + t.cos() * (y - floor) as f64;
        (
            toe as f64 + push.cos() * a - push.sin() * b,
            floor as f64 + push.sin() * a + push.cos() * b,
            t + push,
        )
    };
    let ankle = rotate(0, 0);
    let shift = dir * round(ankle.0) as i32;
    let down = pad.max(floor - round(ankle.1) as i32);
    let mut ink = Ink::default();
    for p in dots {
        let (u, v, turn) = rotate(p.x, p.y + floor - bottom);
        let (s, c) = turn.sin_cos();
        let mut stamp = |x: i32, y: i32| {
            ink.stamp(dir * x - shift, floor.min(y) - floor + down, &p.color, true)
        };
        let mut hits = false;
        for x in u.floor() as i32..=u.ceil() as i32 {
            for y in v.floor() as i32..=v.ceil() as i32 {
                let (dx, dy) = (x as f64 - u, y as f64 - v);
                if (c * dx + s * dy).abs() <= 0.5 && (c * dy - s * dx).abs() <= 0.5 {
                    stamp(x, y);
                    hits = true
                }
            }
        }
        if !hits {
            stamp(round(u) as i32, round(v) as i32)
        }
    }
    let desired =
        dir * match pivot {
            "heel" => heel,
            "toe" => toe,
            "ball" => ball,
            _ => 0,
        } - shift;
    let pivot_x = ink
        .dots
        .iter()
        .filter(|d| d.y == down)
        .min_by_key(|d| (d.x - desired).abs())
        .map_or(0, |p| p.x);
    let side = ink.dots.iter().map(|p| p.x.abs()).fold(pad, i32::max);
    Ok(Boot {
        foot: Foot {
            angle,
            pivot: pivot.into(),
            pivot_x,
            shift,
            down,
            side,
        },
        pixels: ink.dots,
    })
}

#[napi]
pub fn roll_cycle(phase: f64, n: f64, stance: f64, running: bool, direction: f64) -> f64 {
    let (strike, release) = if running { (-11., 54.) } else { (-20., 42.) };
    let degrees = if phase < stance {
        let t = phase / (stance - 1.);
        if t < 0.2 {
            strike * (1. - t / 0.2)
        } else if t < 0.55 {
            0.
        } else {
            release * ((t - 0.55) / 0.45)
        }
    } else {
        let t = (phase - stance + 1.) / (n - stance + 1.);
        release + (strike - release) * t * t * (3. - 2. * t) + 14. * (2. * PI * t).sin()
    };
    direction * round(degrees)
}
