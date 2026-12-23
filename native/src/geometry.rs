//! Same pixel units and handedness as src/space.ts. Z points at the viewer.
use serde::{Deserialize, Serialize};
use std::ops::{Add, Mul, Sub};

#[derive(Clone, Copy, Debug, Default, PartialEq, Deserialize, Serialize)]
pub struct V(pub f64, pub f64, pub f64);

impl Add for V {
    type Output = V;
    fn add(self, b: V) -> V {
        V(self.0 + b.0, self.1 + b.1, self.2 + b.2)
    }
}
impl Sub for V {
    type Output = V;
    fn sub(self, b: V) -> V {
        V(self.0 - b.0, self.1 - b.1, self.2 - b.2)
    }
}
impl Mul<f64> for V {
    type Output = V;
    fn mul(self, t: f64) -> V {
        V(self.0 * t, self.1 * t, self.2 * t)
    }
}

impl V {
    pub fn dot(self, b: V) -> f64 {
        self.0 * b.0 + self.1 * b.1 + self.2 * b.2
    }
    pub fn cross(self, b: V) -> V {
        V(
            self.1 * b.2 - self.2 * b.1,
            self.2 * b.0 - self.0 * b.2,
            self.0 * b.1 - self.1 * b.0,
        )
    }
    pub fn len(self) -> f64 {
        // Scale before squaring as in JS Math.hypot, including near full extension.
        let s = self.0.abs().max(self.1.abs()).max(self.2.abs());
        if s == 0. {
            return 0.;
        }
        let mut sum = 0.;
        let mut err = 0.;
        for x in [self.0, self.1, self.2] {
            let y = x / s;
            let next = y * y - err;
            let total = sum + next;
            err = (total - sum) - next;
            sum = total;
        }
        s * sum.sqrt()
    }
    pub fn unit(self, fallback: V) -> V {
        let d = self.len();
        if d > 1e-8 {
            self * (1. / d)
        } else {
            fallback
        }
    }
    pub fn perp(self, normal: V) -> V {
        self - normal * normal.dot(self)
    }
    pub fn mix(self, b: V, t: f64) -> V {
        self + (b - self) * t
    }
    pub fn xy(self) -> [f64; 2] {
        [round(self.0), round(self.1)]
    }
    pub fn bounded(self) -> bool {
        self.0.abs().max(self.1.abs()).max(self.2.abs()) <= 2048.
    }
}

// Math.round has ties toward positive infinity, including negative values.
pub fn round(v: f64) -> f64 {
    let f = v.floor();
    if v - f >= 0.5 {
        f + 1.
    } else {
        f
    }
}

#[derive(Clone, Copy, Debug, Deserialize)]
pub struct Capsule {
    pub a: V,
    pub b: V,
    pub radius: f64,
}

impl Capsule {
    pub fn closest(self, q: V) -> V {
        let d = self.b - self.a;
        let den = d.dot(d);
        if den == 0. {
            self.a
        } else {
            self.a + d * (d.dot(q - self.a) / den).clamp(0., 1.)
        }
    }
    pub fn at(self, b: Self, t: f64) -> Self {
        Self {
            a: self.a.mix(b.a, t),
            b: self.b.mix(b.b, t),
            radius: self.radius,
        }
    }

    pub fn penetration(self, other: Self, upper: bool) -> f64 {
        if self.radius == 0. {
            return 0.;
        }
        let sum = self.radius + other.radius;
        // The upper segment can start inside a shoulder or hip while exiting it.
        if upper {
            let normal = self.a - other.closest(self.a);
            if normal.len() <= sum + 1e-6 && normal.dot(self.b - self.a) >= -1e-7 {
                return (sum - (self.b - other.closest(self.b)).len()).max(0.);
            }
        }
        let (x, y) = pair(self.a, self.b, other.a, other.b);
        (sum - (x - y).len()).max(0.)
    }

    pub fn swept(self, other: Self, upper: bool, previous: Option<(Self, Self)>) -> f64 {
        let mut hit = self.penetration(other, upper);
        let Some((before, obstacle)) = previous else {
            return hit;
        };
        if hit >= 1e-5 || before.penetration(obstacle, upper) >= 1e-5 {
            return hit;
        }
        let da = other.a - obstacle.a;
        let db = other.b - obstacle.b;
        let step =
            (self.a - before.a).len().max((self.b - before.b).len()) + da.len().max(db.len());
        if step <= 1e-6 {
            return hit;
        }
        if (da - db).len() < 1e-6 {
            let (x, y) = pair(before.b + da, self.b, other.a, other.b);
            hit = hit.max(self.radius + other.radius - (x - y).len());
        }
        let count = (step / (self.radius + other.radius) * 2.)
            .ceil()
            .clamp(2., 32.) as usize;
        for i in 1..count {
            let t = i as f64 / count as f64;
            hit = hit.max(before.at(self, t).penetration(obstacle.at(other, t), upper));
        }
        hit
    }
}

// Closest points on two finite segments. A sphere is a zero-length segment.
pub fn pair(a: V, b: V, c: V, d: V) -> (V, V) {
    let u = b - a;
    let v = d - c;
    let w = a - c;
    let (uu, uv, vv, uw, vw) = (u.dot(u), u.dot(v), v.dot(v), u.dot(w), v.dot(w));
    if uu < 1e-10 {
        return (
            a,
            Capsule {
                a: c,
                b: d,
                radius: 0.,
            }
            .closest(a),
        );
    }
    if vv < 1e-10 {
        return (Capsule { a, b, radius: 0. }.closest(c), c);
    }
    let den = uu * vv - uv * uv;
    let s = if den > 1e-10 {
        ((uv * vw - uw * vv) / den).clamp(0., 1.)
    } else {
        0.
    };
    let t = ((uv * s + vw) / vv).clamp(0., 1.);
    let s = ((uv * t - uw) / uu).clamp(0., 1.);
    (a.mix(b, s), c.mix(d, t))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn contacts_between_frames_and_moving_spheres() {
        let at = |x| Capsule {
            a: V(x, 0., 0.),
            b: V(x, 1., 0.),
            radius: 0.5,
        };
        assert_eq!(at(3.).penetration(at(0.), false), 0.);
        assert_eq!(at(3.).swept(at(0.), false, Some((at(-3.), at(0.)))), 1.);
        assert_eq!(at(3.).swept(at(1.), false, Some((at(-1.), at(-3.)))), 0.);
        let ball = Capsule {
            b: V(0., 0., 0.),
            ..at(0.)
        };
        assert_eq!(ball.penetration(ball, false), 1.);
        assert_eq!(at(0.).penetration(ball, true), 0.);
    }
    #[test]
    fn pixel_coordinates_follow_js() {
        assert_eq!(V(-0.5, 2.5, 7.).xy(), [0., 3.]);
        assert_eq!(V(-1.51, -0.6, 0.).xy(), [-2., -1.]);
    }
}
