// Virtual drivetrain: turns "how fast am I going and how hard am I accelerating" into the rpm,
// load and gear that the synth needs.
//
// Why speed matters: an accelerometer alone cannot tell you speed (integrating acceleration
// drifts within seconds), so we fuse it with an external speed when there is one
// (phone GPS, or a wheel-speed pulse sent by the ESP32) and fall back to a decaying estimate
// otherwise.

const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const smooth = (dt, tau) => 1 - Math.exp(-dt / Math.max(1e-3, tau));

export class Vehicle {
  constructor() {
    this.profile = null;
    this.reset();
    this.sensitivity = 3.5; // m/s² of forward acceleration that counts as "full throttle"
    this.vmaxOverride = 0; // km/h; 0 = use the profile's gearing
  }

  reset() {
    this.v = 0; // m/s
    this.gear = 0; // index
    this.rpm = 0;
    this.load = 0;
    this.targetLoadPrev = 0;
    this.shiftT = 0;
    this.blip = 0;
    this.limT = 0;
    this.limiter = false;
    this.ignT = -1; // <0 = engine off
    this.popQueue = [];
    this.clock = 0;
    this.mode = 'accel';
  }

  setProfile(p) {
    this.profile = p;
    this.gear = 0;
  }

  get on() {
    return this.ignT >= 0;
  }

  start() {
    this.ignT = 0;
    this.rpm = 0;
    this.v = Math.max(this.v, 0);
  }

  stop() {
    this.ignT = -1;
    this.rpm = 0;
    this.load = 0;
  }

  /** Top speed (km/h) at the redline in gear index g. */
  vRed(g) {
    const p = this.profile;
    const n = p.gears;
    return this.topSpeed(p) * Math.pow((g + 1) / n, 0.9);
  }

  /** Speed at redline in top gear: the user's real top speed if set, else the profile's. */
  topSpeed(p) {
    return this.vmaxOverride > 0 ? this.vmaxOverride : p.vmax;
  }

  /**
   * @param dt seconds
   * @param inp { aFwd m/s², gpsSpeed m/s|null, wheelSpeed m/s|null, manual {pedal, brake}|null }
   * @returns state for the audio engine + UI
   */
  update(dt, inp) {
    const p = this.profile;
    dt = clamp(dt, 0.001, 0.1);
    this.clock += dt;
    const n = p.gears;
    const events = [];

    // ── forward acceleration ──────────────────────────────────────────────────────────
    let a = inp.aFwd || 0;
    let pedalTarget = null;
    if (inp.manual) {
      const m = inp.manual;
      const vmaxMs = this.topSpeed(p) / 3.6;
      a = m.pedal * 6.5 * (1 - (this.v / vmaxMs) ** 2) - m.brake * 9 - (this.v > 0.2 ? 0.25 + 0.0008 * this.v * this.v : 0);
      pedalTarget = m.pedal;
    }

    // ── speed estimate ────────────────────────────────────────────────────────────────
    this.v += a * dt;
    if (inp.wheelSpeed != null) {
      this.v += (inp.wheelSpeed - this.v) * smooth(dt, 0.08);
      this.mode = 'wheel';
    } else if (inp.gpsSpeed != null) {
      this.v += (inp.gpsSpeed - this.v) * smooth(dt, 0.8);
      if (inp.gpsSpeed < 0.4 && Math.abs(a) < 0.4) this.v *= 1 - smooth(dt, 0.25);
      this.mode = 'gps';
    } else if (!inp.manual) {
      this.v *= 1 - smooth(dt, 25); // accel-only: speed is forgotten slowly
      this.mode = 'accel';
    } else {
      this.mode = 'manual';
    }
    this.v = Math.max(0, this.v);
    const vk = this.v * 3.6;

    // ── throttle / load ───────────────────────────────────────────────────────────────
    let targetLoad;
    if (pedalTarget != null) {
      targetLoad = pedalTarget;
    } else {
      const driving = Math.max(0, a - 0.2) / this.sensitivity;
      targetLoad = clamp((this.v > 1 ? 0.12 : 0) + driving, 0, 1);
    }
    const loadTau = targetLoad > this.load ? 0.07 : 0.22;
    this.load += (targetLoad - this.load) * smooth(dt, loadTau);

    // lift-off -> backfire pops
    if (this.targetLoadPrev > 0.5 && targetLoad < 0.15 && this.rpm > p.redline * 0.4 && p.pops > 0) {
      const count = Math.round(p.pops * (1 + Math.random() * 4));
      let t = this.clock + 0.05;
      for (let i = 0; i < count; i++) {
        this.popQueue.push({ t, level: 0.35 + Math.random() * 0.65 * p.pops });
        t += 0.05 + Math.random() * 0.1;
      }
    }
    this.targetLoadPrev = targetLoad;
    while (this.popQueue.length && this.popQueue[0].t <= this.clock) {
      events.push({ type: 'pop', level: this.popQueue.shift().level });
    }

    // ── gearbox ───────────────────────────────────────────────────────────────────────
    let geared = (vk / this.vRed(this.gear)) * p.redline;
    if (this.shiftT > 0) {
      this.shiftT -= dt;
    } else if (n > 1) {
      const up = p.redline * (0.58 + 0.32 * this.load);
      const down = p.redline * (0.2 + 0.1 * this.load);
      if (geared > up && this.gear < n - 1) {
        this.gear++;
        this.shiftT = 0.3;
      } else if (geared < down && this.gear > 0) {
        const after = (vk / this.vRed(this.gear - 1)) * p.redline;
        if (after < p.redline * 0.85) {
          this.gear--;
          this.shiftT = 0.3;
          this.blip = 0.1 * p.redline; // throttle blip on downshift
        }
      }
      geared = (vk / this.vRed(this.gear)) * p.redline;
    }
    const shifting = this.shiftT > 0.12; // clutch in: engine unloaded

    // ── rpm ───────────────────────────────────────────────────────────────────────────
    let targetRpm;
    if (this.ignT >= 0 && this.ignT < 1.7) {
      // starter motor, catch, flare, settle
      this.ignT += dt;
      const t = this.ignT;
      if (t < 0.9) targetRpm = 210 + 40 * Math.sin(t * 38);
      else if (t < 1.15) targetRpm = p.idle * 1.8;
      else targetRpm = p.idle * (1 + 0.5 * Math.exp(-(t - 1.15) * 4));
    } else {
      if (this.ignT >= 0) this.ignT += dt;
      const launchBlend = clamp(1 - vk / (this.vRed(0) * 0.25), 0, 1);
      const launchRpm = p.idle + (p.redline * 0.58 - p.idle) * Math.min(1, this.load * 1.3);
      targetRpm = Math.max(p.idle, geared, launchRpm * launchBlend);
      if (pedalTarget != null && this.v < 0.5) targetRpm = Math.max(targetRpm, p.idle + (p.redline * 0.7 - p.idle) * pedalTarget);
      if (this.blip > 1) {
        targetRpm += this.blip;
        this.blip *= Math.exp(-dt / 0.15);
      }
    }
    targetRpm = Math.min(targetRpm, p.redline * 1.02);

    let loadOut = shifting ? this.load * 0.1 : this.load;

    // rev limiter: rapid fuel cut at the redline under load
    if (this.ignT > 1.7 && this.rpm > p.redline * 0.985 && this.load > 0.6) {
      this.limT = (this.limT + dt) % 0.11;
      this.limiter = this.limT < 0.05;
      if (this.limiter) {
        targetRpm = p.redline * 0.95;
        loadOut = 0;
      }
    } else {
      this.limT = 0;
      this.limiter = false;
    }

    let tau = (targetRpm > this.rpm ? p.inertia : p.inertia * 1.4) / (1 + this.load);
    if (this.ignT >= 0 && this.ignT < 1.7) tau = 0.05;
    this.rpm += (targetRpm - this.rpm) * smooth(dt, tau);
    if (this.ignT < 0) this.rpm = 0;

    return {
      on: this.on,
      rpm: this.rpm,
      load: this.on ? loadOut : 0,
      speedKmh: vk,
      gear: n > 1 ? this.gear + 1 : 0,
      shifting,
      limiter: this.limiter,
      mode: this.mode,
      events,
    };
  }
}
