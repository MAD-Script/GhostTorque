// Sensor layer: raw accelerometer/gyro samples in, "forward acceleration" out.
//
//  PhoneSource (devicemotion) ─┐
//  BleSource   (ESP32-C3)     ─┴─> SensorHub ─> GravityTracker ─> forward axis ─> aFwd
//  GeoSource   (GPS speed)    ───────────────^ (speed only)
//
// Calibration learns two things: where gravity points while parked, and which direction in the
// device frame is "forward" (the direction of your first firm acceleration). After that the
// device can be mounted at any angle. The gravity tracker uses the gyro to follow pitch/roll
// changes (hills, bike lean) so they are not mistaken for acceleration.

const D2R = Math.PI / 180;
const G = 9.80665;

const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const scale = (a, k) => [a[0] * k, a[1] * k, a[2] * k];
const len = (a) => Math.hypot(a[0], a[1], a[2]);
const norm = (a) => {
  const l = len(a) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
};
const cross = (a, b) => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];

/** Tracks the gravity ("up") vector in the device frame. */
export class GravityTracker {
  constructor() {
    this.u = null;
    this.age = 0;
  }

  /** freeze = true while the vehicle is known to be accelerating: gyro tracking only, no blending. */
  update(acc, gyro, dt, freeze = false) {
    if (!this.u) {
      this.u = acc.slice();
      return;
    }
    this.age += dt;
    if (gyro) {
      // a world-fixed vector seen from a rotating body frame: du/dt = -w x u
      const c = cross(gyro, this.u);
      this.u = [this.u[0] - c[0] * dt, this.u[1] - c[1] * dt, this.u[2] - c[2] * dt];
    }
    const err = Math.abs(len(acc) - G);
    let gate = err < 1.0 ? 1 : 0.12; // distrust the accelerometer while it is clearly accelerating
    if (freeze && this.age > 3) gate = gyro ? 0 : 0.05;
    const tau = this.age < 3 ? 0.4 : gyro ? 8 : 3;
    const k = Math.min(1, (dt / tau) * gate);
    this.u = [
      this.u[0] + (acc[0] - this.u[0]) * k,
      this.u[1] + (acc[1] - this.u[1]) * k,
      this.u[2] + (acc[2] - this.u[2]) * k,
    ];
  }
}

export class PhoneSource {
  constructor(onSample) {
    this.onSample = onSample;
    this.h = (e) => {
      const a = e.accelerationIncludingGravity;
      if (!a || a.x == null) return;
      const r = e.rotationRate;
      // rotationRate: alpha = about z, beta = about x, gamma = about y (deg/s)
      const gyro = r && r.alpha != null ? [r.beta * D2R, r.gamma * D2R, r.alpha * D2R] : null;
      this.onSample({ t: performance.now() / 1000, acc: [a.x, a.y, a.z], gyro, speed: null });
    };
  }

  async start() {
    if (typeof DeviceMotionEvent === 'undefined') throw new Error('This browser has no motion sensors.');
    if (typeof DeviceMotionEvent.requestPermission === 'function') {
      const r = await DeviceMotionEvent.requestPermission(); // iOS
      if (r !== 'granted') throw new Error('Motion permission was denied.');
    }
    window.addEventListener('devicemotion', this.h);
  }

  stop() {
    window.removeEventListener('devicemotion', this.h);
  }
}

export class GeoSource {
  constructor(onFix) {
    this.onFix = onFix;
    this.id = null;
  }

  start() {
    if (!('geolocation' in navigator)) throw new Error('No geolocation.');
    this.id = navigator.geolocation.watchPosition(
      (p) => this.onFix({ speed: p.coords.speed, accuracy: p.coords.accuracy }),
      (e) => this.onFix({ error: e.message }),
      { enableHighAccuracy: true, maximumAge: 500, timeout: 10000 },
    );
  }

  stop() {
    if (this.id != null) navigator.geolocation.clearWatch(this.id);
    this.id = null;
  }
}

const CAL_KEY = 'evengine.cal.v1';

export class SensorHub {
  constructor() {
    this.tracker = new GravityTracker();
    this.f = null; // forward unit vector, device frame
    this.uCal = null; // gravity direction at calibration (to notice a moved phone)
    this.aFwd = 0;
    this.aLat = 0;
    this.rate = 0;
    this.lastT = null;
    this.lastArrival = 0;
    this.gpsSpeed = null;
    this.gpsAt = 0;
    this.gpsAcc = null;
    this.gpsError = null;
    this.wheelSpeed = null;
    this.wheelAt = 0;
    this.cal = { state: 'idle', progress: 0, msg: '' };
    this.moved = false;
    this.source = null;
    this.geo = null;
    this.flip = false;
    this._n = 0;
    this._rateT = performance.now();
    try {
      const s = JSON.parse(localStorage.getItem(CAL_KEY) || 'null');
      if (s && s.f && s.uCal) {
        this.f = s.f;
        this.uCal = s.uCal;
        this.cal = { state: 'done', progress: 1, msg: 'Saved calibration loaded' };
      }
    } catch (_) { /* storage may be blocked */ }
  }

  get calibrated() {
    return !!this.f;
  }

  get alive() {
    return performance.now() - this.lastArrival < 1000;
  }

  /** Speed inputs for the vehicle simulation (null if stale/disabled). */
  speeds(useGps) {
    const now = performance.now();
    return {
      wheelSpeed: this.wheelSpeed != null && now - this.wheelAt < 1500 ? this.wheelSpeed : null,
      gpsSpeed: useGps && this.gpsSpeed != null && now - this.gpsAt < 3000 ? this.gpsSpeed : null,
    };
  }

  setFlip(flip) {
    this.flip = flip;
  }

  attach(source) {
    this.detach();
    this.source = source;
    this.tracker = new GravityTracker();
    this.lastT = null;
  }

  detach() {
    if (this.source && this.source.stop) this.source.stop();
    this.source = null;
  }

  startGps(on) {
    if (on && !this.geo) {
      this.geo = new GeoSource((fix) => {
        if (fix.error) {
          this.gpsError = fix.error;
          return;
        }
        this.gpsError = null;
        this.gpsAcc = fix.accuracy;
        if (fix.speed != null && !Number.isNaN(fix.speed)) {
          this.gpsSpeed = fix.speed;
          this.gpsAt = performance.now();
        }
      });
      this.geo.start();
    } else if (!on && this.geo) {
      this.geo.stop();
      this.geo = null;
      this.gpsSpeed = null;
    }
  }

  startCalibration() {
    this.cal = { state: 'hold', progress: 0, msg: 'Mount the phone and keep the vehicle still…' };
    this._hold = { t: 0, samples: [] };
    this._acc = null;
    this.f = null;
  }

  cancelCalibration() {
    this.cal = { state: 'idle', progress: 0, msg: '' };
  }

  /** Feed one raw sample. */
  ingest(s) {
    const now = performance.now();
    this.lastArrival = now;
    this._n++;
    if (now - this._rateT > 1000) {
      this.rate = (this._n * 1000) / (now - this._rateT);
      this._n = 0;
      this._rateT = now;
    }
    if (s.speed != null) {
      this.wheelSpeed = s.speed;
      this.wheelAt = now;
    }
    const dt = this.lastT == null ? 0.02 : Math.min(0.1, Math.max(0.002, s.t - this.lastT));
    this.lastT = s.t;

    this.tracker.update(s.acc, s.gyro, dt, !!this.f && (Math.abs(this.aFwd) > 0.4 || Math.abs(this.aLat) > 0.8));
    const u = this.tracker.u;
    const uHat = norm(u);

    // ── calibration state machine ───────────────────────────────────────────────────
    const c = this.cal;
    if (c.state === 'hold') {
      const h = this._hold;
      h.t += dt;
      h.samples.push(s.acc);
      c.progress = Math.min(1, h.t / 1.5) * 0.5;
      if (h.t >= 1.5) {
        const m = [0, 0, 0];
        for (const a of h.samples) { m[0] += a[0]; m[1] += a[1]; m[2] += a[2]; }
        const k = 1 / h.samples.length;
        const mean = scale(m, k);
        const dev = Math.max(...h.samples.map((a) => len(sub(a, mean))));
        if (dev > 0.9) {
          this._hold = { t: 0, samples: [] };
          c.msg = 'Too much movement — hold still…';
        } else {
          this.tracker.u = mean;
          this.tracker.age = 10;
          this._acc = { S: [0, 0, 0], sumMag: 0, t: 0, wait: 0 };
          this._uHold = norm(mean);
          c.state = 'accel';
          c.msg = 'Now accelerate forward firmly (or push the vehicle forward)';
        }
      }
    } else if (c.state === 'accel') {
      const A = this._acc;
      A.wait += dt;
      const uh = this._uHold;
      const d = sub(s.acc, u);
      const h = sub(d, scale(uh, dot(d, uh)));
      const m = len(h);
      if (m > 1.1) {
        A.S = [A.S[0] + h[0] * dt, A.S[1] + h[1] * dt, A.S[2] + h[2] * dt];
        A.sumMag += m * dt;
        A.t += dt;
        c.progress = 0.5 + Math.min(1, A.t / 0.5) * 0.5;
        if (A.t >= 0.5) {
          const coherence = len(A.S) / A.sumMag;
          if (coherence > 0.8) {
            this.f = norm(A.S);
            this.uCal = uh;
            c.state = 'done';
            c.progress = 1;
            c.msg = 'Calibrated — forward direction learned';
            this.saveCal();
          } else {
            A.S = [0, 0, 0];
            A.sumMag = 0;
            A.t = 0;
            c.msg = 'Direction unclear — accelerate straight ahead';
          }
        }
      }
      if (A.wait > 20) {
        c.state = 'idle';
        c.msg = 'Timed out — try again';
      }
    }

    // ── forward acceleration ────────────────────────────────────────────────────────
    if (this.f) {
      const lin = sub(s.acc, u);
      const fwd = this.flip ? scale(this.f, -1) : this.f;
      const raw = dot(lin, fwd);
      const lat = dot(lin, cross(uHat, fwd));
      const k = 1 - Math.exp(-dt / 0.12);
      this.aFwd += (raw - this.aFwd) * k;
      this.aLat += (lat - this.aLat) * k;
      if (this.tracker.age > 4 && this.uCal) this.moved = dot(uHat, this.uCal) < 0.9;
    } else {
      this.aFwd *= 0.9;
      this.aLat *= 0.9;
    }
  }

  saveCal() {
    try {
      localStorage.setItem(CAL_KEY, JSON.stringify({ f: this.f, uCal: this.uCal }));
    } catch (_) { /* ignore */ }
  }

  clearCal() {
    this.f = null;
    this.uCal = null;
    this.cal = { state: 'idle', progress: 0, msg: '' };
    try { localStorage.removeItem(CAL_KEY); } catch (_) { /* ignore */ }
  }
}
