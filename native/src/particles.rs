//! Deterministic effect rendering. Particle identity and time are independent
//! of evaluation order, so seeking to any animation frame is reproducible.
use crate::{geometry::round, raster::Surface};
use napi::{Error, Result};
use napi_derive::napi;
use std::f64::consts::{PI, TAU};
fn noise(seed: u32, id: u32, lane: u32) -> f64 {
    let mut x = seed ^ (id + 1).wrapping_mul(0x9e3779b1) ^ (lane + 1).wrapping_mul(0x85ebca6b);
    x = (x ^ (x >> 16)).wrapping_mul(0x7feb352d);
    x = (x ^ (x >> 15)).wrapping_mul(0x846ca68b);
    (x ^ (x >> 16)) as f64 / 4294967296.
}
struct Brush {
    image: Surface,
    x: i32,
    y: i32,
    z: i32,
    ramp: Vec<u32>,
}
impl Brush {
    fn dot(&mut self, x: f64, y: f64, light: f64) {
        let u = self.x + self.z * round(x) as i32;
        let v = self.y + self.z * round(y) as i32;
        let color = self.ramp[round(light.clamp(0., 1.) * (self.ramp.len() - 1) as f64) as usize];
        for j in v.max(0)..(v + self.z).min(self.image.h) {
            for i in u.max(0)..(u + self.z).min(self.image.w) {
                self.image.put((j * self.image.w + i) as usize, color)
            }
        }
    }
    fn streak(&mut self, x: f64, y: f64, dx: f64, dy: f64, light: f64) {
        let n = dx.abs().max(dy.abs()).ceil().max(1.) as i32;
        for i in (0..=n).rev() {
            let t = i as f64 / n as f64;
            self.dot(x + t * dx, y + t * dy, light - 0.45 * t)
        }
    }
    fn star(&mut self, x: f64, y: f64, light: f64) {
        if light > 0.72 {
            for d in [-1., 1.] {
                self.dot(x + d, y, light - 0.42);
                self.dot(x, y + d, light - 0.42);
                if light > 0.95 {
                    self.dot(x, y + 2. * d, light - 0.64)
                }
            }
        }
        self.dot(x, y, light)
    }
    fn puff(&mut self, x: f64, y: f64, rx: f64, ry: f64, light: f64, coverage: f64) {
        let (rx, ry) = (rx.max(0.7), ry.max(0.7));
        for j in -(ry as i32)..=ry as i32 {
            let width = (rx * (1. - (j as f64 / ry).powi(2)).max(0.).sqrt()).floor() as i32;
            for i in -width..=width {
                if [0.125, 0.625, 0.875, 0.375][((i & 1) + 2 * (j & 1)) as usize] <= coverage {
                    self.dot(
                        round(x) + i as f64,
                        round(y) + j as f64,
                        light - 0.14 * i as f64 / rx - 0.22 * j as f64 / ry,
                    );
                }
            }
        }
    }
    fn ring(&mut self, r: f64, aspect: f64, light: f64, broken: f64, dx: f64) {
        let steps = (TAU * r.max(1.)).ceil() as u32;
        for i in 0..steps {
            let a = i as f64 / steps as f64 * TAU;
            if (a * 6. + 0.35).cos() < broken * 2. - 1. {
                continue;
            }
            self.dot(
                dx + a.cos() * r,
                a.sin() * r * aspect,
                light + a.sin() * 0.16,
            );
        }
    }
}
#[napi(object, object_to_js = false)]
pub struct Effect {
    pub kind: String,
    pub id: String,
    pub seed: Option<u32>,
    pub count: Option<u32>,
    pub wind: Option<f64>,
    pub radius: Option<f64>,
    pub cycles: Option<f64>,
    pub period: f64,
    pub density: u32,
    pub local: bool,
    pub x: i32,
    pub y: i32,
    pub zoom: i32,
    pub elapsed: f64,
    pub span: f64,
    pub frames: f64,
}

#[napi(catch_unwind)]
pub fn particles(img: Surface, ramp: Vec<u32>, fx: Effect) -> Result<()> {
    img.check()?;
    if ramp.is_empty()
        || fx.count.unwrap_or(fx.density) > 256
        || fx.radius.is_some_and(|r| !(1. ..=512.).contains(&r))
        || fx.span <= 0.
        || !(1..=512).contains(&fx.zoom)
        || fx.wind.is_some_and(|w| w.abs() > 128.)
    {
        return Err(Error::from_reason("Invalid particle parameters"));
    }
    let mut brush = Brush {
        image: img,
        x: fx.x,
        y: fx.y,
        z: fx.zoom,
        ramp,
    };
    let kind = fx.kind.as_str();
    let cycles = fx.cycles.unwrap_or_else(|| {
        if fx.period > 0. {
            round(fx.span / fx.period)
                .min((fx.frames / 4.).floor())
                .max(1.)
        } else {
            1.
        }
    });
    let t = (fx.elapsed * cycles % fx.span) / fx.span;
    let angle = TAU * t;
    let seed = fx.seed.unwrap_or_else(|| {
        fx.id
            .encode_utf16()
            .fold(0u32, |s, c| s.wrapping_mul(31).wrapping_add(c as u32))
    });
    let rand = |i, lane| noise(seed, i, lane);
    let radius = fx.radius.unwrap_or_else(|| {
        round(brush.image.w.min(brush.image.h) as f64 * if kind == "smoke" { 0.32 } else { 0.2 })
            .clamp(5., 24.)
    });
    let wind = fx.wind.unwrap_or(0.);
    let mut count = fx.count.unwrap_or(fx.density);
    if matches!(kind, "rain" | "snow" | "leaves" | "fog" | "fireflies") {
        let (w, h) = if fx.local {
            (2. * radius + 1., 2. * radius + 1.)
        } else {
            (brush.image.w as f64, brush.image.h as f64)
        };
        if fx.count.is_none() {
            count = round(fx.density as f64 * (w * h).sqrt() / 64.).clamp(3., 256.) as u32
        }
        for i in 0..count {
            let age = (t + (i as f64 + rand(i, 1)) / count as f64).fract();
            let phase = TAU * age;
            let depth = rand(i, 2);
            let offset = rand(i, 3) * TAU;
            let x0 = rand(i, 0) * w - (w / 2.).floor();
            let arc = (phase + offset).sin();
            if kind == "fireflies" {
                let x = x0 + arc * (w * 0.045) + wind * angle.sin() * 0.5;
                let y = (rand(i, 4) - 0.5) * h * 0.9 + (phase * 2. + offset).cos() * h * 0.055;
                brush.star(
                    x,
                    y,
                    0.16 + 0.84 * (0.5 + 0.5 * (phase * 2. + offset).cos()).powi(2),
                );
                continue;
            }
            if kind == "fog" {
                let size = (w * (0.11 + depth * 0.13)).clamp(2., 24.);
                let drift = fx.wind.unwrap_or_else(|| (w / 4.).ceil());
                let x = x0 + phase.sin() * drift * 0.5;
                let lanes = round(count as f64 / 3.).max(1.);
                let y = ((i as f64 % lanes + 0.5) / lanes - 0.5) * h * 0.66
                    + (phase + offset).cos() * 2.;
                let light = 0.16 + 0.4 * depth;
                brush.puff(x, y, size, 1. + depth * 1.6, light, 0.36 + 0.17 * arc);
                brush.puff(
                    x + size * 0.48,
                    y - 1.,
                    size * 0.54,
                    0.8,
                    light + 0.22,
                    0.64,
                );
                brush.streak(x, y + 1., -size * 1.35, 0., light + 0.22);
                continue;
            }
            let dx = fx
                .wind
                .unwrap_or_else(|| if kind == "rain" { -round(h * 0.19) } else { 0. });
            let shift = (x0 + (w / 2.).floor() + dx * (age - 0.5)) / w;
            let x = (shift - shift.floor()) * w - (w / 2.).floor();
            let length = if kind == "rain" {
                round(1. + depth * 3.).max(1.)
            } else {
                2.
            };
            let y = age * (h + length + 2.) - (h / 2.).floor() - 1.;
            match kind {
                "rain" => brush.streak(
                    x,
                    y,
                    -dx * length / (h + length + 2.),
                    -length,
                    0.44 + depth * 0.5,
                ),
                "snow" => brush.star(
                    x + arc * 2.,
                    y,
                    0.39 + depth * 0.47 + 0.1 * (phase * 3.).sin(),
                ),
                _ => {
                    let u = x + arc * (w * 0.14).min(6.);
                    let v = y + (phase * 2. + offset).cos();
                    let tilt = round((phase * 3. + offset).sin());
                    brush.dot(u - 1., v + tilt, 0.05);
                    brush.dot(u, v, 0.65 + 0.25 * arc);
                    brush.dot(u + 1., v - tilt, 0.9);
                    if tilt != 0. {
                        brush.dot(u, v + 1., 0.28)
                    }
                }
            }
        }
        return Ok(());
    }
    if kind == "fire" {
        for side in [-1., 1., 0.] {
            let phase = angle + rand((side + 1.) as u32, 0) * TAU;
            let height =
                round(radius * if side != 0. { 0.53 } else { 0.87 } * (1. + 0.16 * phase.sin()));
            for j in (0..=height as i32).rev() {
                let q = j as f64 / height.max(1.);
                let center = side * radius * (0.2 - 0.12 * q)
                    + wind * q * q
                    + radius * 0.13 * q * (phase - 6. * q).sin();
                let half = radius
                    * if side != 0. { 0.14 } else { 0.23 }
                    * (1. - q * q)
                    * (0.88 + 0.12 * (phase * 2. + 5. * q).sin());
                let limit = round(half) as i32;
                for x in -limit..=limit {
                    let edge = x.abs() as f64 / (half + 0.6);
                    brush.dot(
                        center + x as f64,
                        -(j as f64),
                        0.98 - 0.63 * q - 0.52 * edge - if side != 0. { 0.25 } else { 0. },
                    );
                }
            }
        }
    }
    if matches!(kind, "fire" | "sparks" | "smoke") {
        for i in 0..count {
            let age = (t + (i as f64 + rand(i, 0)) / count as f64).fract();
            let amplitude = rand(i, 1) - 0.5;
            let depth = rand(i, 2);
            let drift = wind * age + (age * 7. + rand(i, 3) * TAU).sin() * radius * 0.09;
            if kind == "smoke" {
                let size = (radius * (0.08 + age * 0.16)).min(6.);
                brush.puff(
                    drift + amplitude * age * radius * 0.4,
                    -age * radius,
                    size,
                    size * 0.86,
                    0.24 + age * 0.5,
                    1. - age * age,
                );
            } else {
                let fire = kind == "fire";
                let x = drift + amplitude * radius * if fire { 0.6 } else { 1.55 } * age.sqrt();
                let y = -radius
                    * if fire {
                        0.4 + age * (0.55 + depth * 0.42)
                    } else {
                        age * (1.9 + depth) - age * age * 1.6
                    };
                if fire {
                    brush.dot(x, y, 0.9 - age * 0.85)
                } else {
                    brush.streak(x, y, -x * 0.11, (0.57 - age) * 3., 1. - age * 0.9)
                }
            }
        }
        return Ok(());
    }
    let spread = t * (2. - t);
    let shift = wind * t;
    if matches!(kind, "ripple" | "splash") {
        let waves = if kind == "ripple" { count } else { 2 };
        for i in 0..waves {
            let phase = t - i as f64 / waves as f64 * 0.48;
            if phase < 0. {
                break;
            }
            let r = 1. + (radius - 1.) * phase * (2. - phase);
            brush.ring(
                r,
                0.32,
                0.93 - 0.62 * phase,
                0.1 + 0.8 * phase * phase,
                shift,
            );
        }
        if kind == "ripple" {
            return Ok(());
        }
        if t < 0.44 {
            let u = (t + 0.08) / 0.52;
            let height = round(radius * 2.15 * u * (1. - u));
            for side in [-1., 1.] {
                for y in 0..=height as i32 {
                    let v = y as f64 / height.max(1.);
                    let x = shift + side * radius * (0.1 + 0.23 * u + v * v * 0.19);
                    brush.streak(
                        x,
                        -(y as f64),
                        -side * radius * 0.13 * (1. - v),
                        0.,
                        0.65 + 0.34 * v,
                    )
                }
            }
        }
    }
    if matches!(kind, "magic" | "impact") {
        if t < 0.24 {
            brush.star(shift, 0., 1.)
        }
        if kind == "magic" {
            brush.ring(
                1. + spread * radius * 0.75,
                1.,
                0.85 - t * 0.65,
                0.04 + t * 0.83,
                shift,
            )
        }
    }
    for i in 0..count {
        let depth = rand(i, 1);
        let side = if i % 2 != 0 { -1. } else { 1. };
        let a = TAU * (i as f64 + rand(i, 0) * 0.7) / count as f64;
        match kind {
            "splash" => {
                let u = (t + 0.05) * (1. + depth * 0.55);
                if u >= 1. {
                    continue;
                }
                let x = shift + side * radius * (0.14 + rand(i, 3) * 0.81) * u;
                let y = -4. * radius * (0.3 + rand(i, 4) * 0.6) * u * (1. - u);
                brush.streak(x, y, -side * 0.5, (0.5 - u) * 3., 1. - 0.5 * u);
            }
            "dust" => {
                let x = shift + side * radius * (0.15 + depth * 0.7) * (0.07 + spread);
                let y = -radius * (0.1 + rand(i, 0) * 0.36) * (t * 2.35).sin();
                let size = (radius * (0.06 + 0.17 * (PI * t).sin())).min(7.);
                brush.puff(
                    x,
                    y,
                    size,
                    size * (0.57 + rand(i, 2) * 0.36),
                    0.38 + depth * 0.4,
                    1. - t * t,
                );
            }
            _ => {
                let theta = a + if kind == "magic" { t * 2.5 } else { 0. };
                let (dy, dx) = theta.sin_cos();
                let r = radius * (0.62 + 0.38 * depth) * (0.14 + 0.86 * spread);
                let (x, y) = (shift + dx * r, dy * r);
                if kind == "magic" {
                    brush.star(x, y, 0.5 + 0.5 * (angle * 2. + a).cos())
                } else {
                    let len = radius * (0.26 + depth * 0.21) * (1. - t);
                    brush.streak(x, y, dx * len, dy * len, 1. - t * 0.75)
                }
            }
        }
    }
    Ok(())
}
