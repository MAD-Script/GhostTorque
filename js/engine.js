// Real-time engine synthesizer.
//
//  AudioWorklet (pulse train per cylinder / harmonic stack for sci-fi)
//    -> high-pass -> exhaust resonance -> low-pass (opens with rpm + load) -> bus
//    + backfire "pops" (noise burst + thump) injected straight into the bus
//    -> compressor -> speakers
//
// The worklet source lives in a normal function so it gets linted and highlighted; at runtime we
// stringify it into a Blob URL (this also works when the page is opened from a plain static host).

function workletMain() {
  const TWO_PI = Math.PI * 2;

  // One exhaust pulse. x = fraction of the cycle since the cylinder fired, invW = 1 / pulse width.
  function pulse(x, invW, sharp) {
    const u = x * invW;
    let a = u * 12.5; // fast, smooth attack over the first 8 % of the pulse
    a = a > 1 ? 1 : a * a * (3 - 2 * a);
    const v = 1 - u;
    const v2 = v * v;
    return a * v2 * (1 - sharp + sharp * v2);
  }

  class EngineProcessor extends AudioWorkletProcessor {
    static get parameterDescriptors() {
      return [
        { name: 'rpm', defaultValue: 0, minValue: 0, maxValue: 40000, automationRate: 'k-rate' },
        { name: 'load', defaultValue: 0, minValue: 0, maxValue: 1, automationRate: 'k-rate' },
      ];
    }

    constructor() {
      super();
      this.c = null;
      this.phase = 0;
      this.last = new Float64Array(16);
      this.jit = new Float32Array(16);
      this.amp = new Float32Array(16);
      this.fire = new Float32Array(16);
      this.n = 0;
      this.nlp = 0;
      this.nlp2 = 0;
      this.dc = 0;
      this.whinePh = 0;
      this.trPh = 0;
      this.bzPh = 0;
      this.ph = new Float64Array(16);
      this.det = new Float32Array(16);
      this.norm = 1;
      this.rng = 2463534242;
      this.port.onmessage = (e) => {
        if (e.data && e.data.cfg) this.setCfg(e.data.cfg);
      };
    }

    rand() {
      let x = this.rng;
      x ^= x << 13;
      x ^= x >>> 17;
      x ^= x << 5;
      this.rng = x;
      return (x >>> 0) / 4294967296;
    }

    setCfg(c) {
      this.c = c;
      if (c.kind === 'engine') {
        const n = Math.min(c.fire.length, 16);
        this.n = n;
        for (let k = 0; k < n; k++) {
          this.fire[k] = c.fire[k];
          this.amp[k] = c.amps[k];
          this.jit[k] = 1;
          this.last[k] = 1;
        }
        // Normalise loudness: measure the AC level of one clean cycle so a single-cylinder
        // thumper and a V12 come out at comparable volume.
        const M = 2048;
        const invW = 1 / c.w;
        let sum = 0;
        let sum2 = 0;
        for (let i = 0; i < M; i++) {
          const ph = i / M;
          let s = 0;
          for (let k = 0; k < n; k++) {
            let x = ph - this.fire[k];
            if (x < 0) x += 1;
            if (x < c.w) s += this.amp[k] * pulse(x, invW, c.sharp);
          }
          sum += s;
          sum2 += s * s;
        }
        const mean = sum / M;
        const rms = Math.sqrt(Math.max(1e-9, sum2 / M - mean * mean));
        this.norm = 0.3 / rms;
      } else {
        const el = c.el;
        const H = Math.min(el.h.length, 16);
        let e = 0;
        for (let h = 0; h < H; h++) {
          this.det[h] = (this.rand() * 2 - 1) * el.spread;
          e += el.h[h] * el.h[h];
        }
        this.norm = 0.3 / Math.sqrt(e / 2);
      }
    }

    process(inputs, outputs, params) {
      const out = outputs[0][0];
      const c = this.c;
      if (!out) return true;
      if (!c) {
        out.fill(0);
        return true;
      }
      const sr = sampleRate;
      const rpm = params.rpm[0];
      const load = params.load[0];
      const N = out.length;

      if (c.kind === 'engine') {
        const n = this.n;
        const cycleRevs = c.stroke === 4 ? 2 : 1;
        const dPhase = rpm / 60 / cycleRevs / sr;
        const w = c.w;
        const invW = 1 / w;
        const rpmN = Math.min(1.2, rpm / c.redline);
        const noiseAmt = c.noise * (0.25 + 0.75 * load);
        const mech = 0.012 + 0.05 * rpmN;
        const drive = c.drive * (0.6 + 0.8 * load);
        const level = 0.25 + 0.75 * load;
        const whineLevel = c.whine ? c.whine.level * (0.3 + 0.7 * load) * Math.min(1, rpmN * 1.5) : 0;
        const whineInc = c.whine ? (TWO_PI * (rpm / 60) * c.whine.ratio) / sr : 0;
        const idle = rpm < 1 ? 0 : 1;

        for (let i = 0; i < N; i++) {
          this.phase += dPhase;
          if (this.phase >= 1) this.phase -= 1;
          let s = 0;
          for (let k = 0; k < n; k++) {
            let x = this.phase - this.fire[k];
            if (x < 0) x += 1;
            if (x < this.last[k]) this.jit[k] = 1 + (this.rand() * 2 - 1) * c.rough;
            this.last[k] = x;
            if (x < w) s += this.amp[k] * this.jit[k] * pulse(x, invW, c.sharp);
          }
          s *= this.norm;
          const nz = this.rand() * 2 - 1;
          this.nlp += 0.35 * (nz - this.nlp);
          this.nlp2 += 0.06 * (nz - this.nlp2);
          s += noiseAmt * this.nlp * Math.abs(s) * 1.6; // combustion crackle, locked to each pulse
          s += mech * this.nlp2 * 0.9 * idle; // mechanical / intake wash
          if (whineLevel > 0) {
            this.whinePh += whineInc;
            if (this.whinePh > TWO_PI) this.whinePh -= TWO_PI;
            s += whineLevel * (Math.sin(this.whinePh) + 0.35 * Math.sin(this.whinePh * 2));
          }
          this.dc += 0.002 * (s - this.dc);
          const y = s - this.dc;
          out[i] = Math.tanh(drive * y) * level * 0.85;
        }
      } else {
        const el = c.el;
        const H = Math.min(el.h.length, 16);
        const rpmN = Math.min(1.2, rpm / c.redline);
        const f0 = el.f0[0] + (el.f0[1] - el.f0[0]) * Math.pow(rpmN, el.curve);
        const drive = c.drive * (0.7 + 0.5 * load);
        const level = (0.5 + 0.5 * load) * (0.45 + 0.55 * Math.min(1, rpmN * 1.4));
        const trInc = (TWO_PI * el.trem[0]) / sr;
        const bzInc = (TWO_PI * el.buzz[0]) / sr;
        const whoosh = el.whoosh * (0.2 + 0.8 * rpmN) * (0.45 + 0.55 * load);
        const incs = [];
        for (let h = 0; h < H; h++) incs.push((TWO_PI * f0 * (h + 1) * (1 + this.det[h])) / sr);
        for (let i = 0; i < N; i++) {
          let s = 0;
          for (let h = 0; h < H; h++) {
            let p = this.ph[h] + incs[h];
            if (p > TWO_PI) p -= TWO_PI;
            this.ph[h] = p;
            s += el.h[h] * Math.sin(p);
          }
          s *= this.norm;
          if (el.trem[1] > 0) {
            this.trPh += trInc;
            if (this.trPh > TWO_PI) this.trPh -= TWO_PI;
            s *= 1 + el.trem[1] * Math.sin(this.trPh);
          }
          if (el.buzz[1] > 0) {
            this.bzPh += bzInc;
            if (this.bzPh > TWO_PI) this.bzPh -= TWO_PI;
            s *= 1 - el.buzz[1] + el.buzz[1] * Math.tanh(4 * Math.sin(this.bzPh));
          }
          const nz = this.rand() * 2 - 1;
          this.nlp += 0.12 * (nz - this.nlp);
          s += whoosh * this.nlp * 0.9;
          this.dc += 0.002 * (s - this.dc);
          out[i] = Math.tanh(drive * (s - this.dc)) * level * 0.85;
        }
      }
      return true;
    }
  }

  registerProcessor('engine-processor', EngineProcessor);
}

export class AudioEngine {
  constructor() {
    this.ctx = null;
    this.node = null;
    this.profile = null;
    this.tweak = { volume: 0.8, bright: 1, boom: 0, grit: 1 };
    this.ready = false;
  }

  /** Create the audio graph. Pass an OfflineAudioContext to render without speakers (tests). */
  async init(ctx = new (window.AudioContext || window.webkitAudioContext)({ latencyHint: 'interactive' })) {
    this.ctx = ctx;
    const url = URL.createObjectURL(
      new Blob([`(${workletMain.toString()})()`], { type: 'application/javascript' }),
    );
    await ctx.audioWorklet.addModule(url);
    URL.revokeObjectURL(url);

    this.node = new AudioWorkletNode(ctx, 'engine-processor', {
      numberOfInputs: 0,
      numberOfOutputs: 1,
      outputChannelCount: [1],
    });
    this.rpmP = this.node.parameters.get('rpm');
    this.loadP = this.node.parameters.get('load');

    this.hp = ctx.createBiquadFilter();
    this.hp.type = 'highpass';
    this.hp.frequency.value = 32;
    this.res = ctx.createBiquadFilter();
    this.res.type = 'peaking';
    this.lp = ctx.createBiquadFilter();
    this.lp.type = 'lowpass';
    this.lp.Q.value = 0.8;
    this.bus = ctx.createGain();
    this.master = ctx.createGain();
    this.master.gain.value = 0;
    this.comp = ctx.createDynamicsCompressor();
    this.comp.threshold.value = -14;
    this.comp.knee.value = 12;
    this.comp.ratio.value = 4;
    this.comp.attack.value = 0.004;
    this.comp.release.value = 0.15;

    this.node.connect(this.hp).connect(this.res).connect(this.lp).connect(this.bus);
    this.bus.connect(this.master).connect(this.comp).connect(ctx.destination);

    // Pre-baked noise burst for backfire crackle.
    const len = Math.floor(ctx.sampleRate * 0.2);
    this.popBuf = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = this.popBuf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.exp(-i / (ctx.sampleRate * 0.03));

    this.ready = true;
    if (this.profile) this.setProfile(this.profile);
    this.applyTweaks();
  }

  setProfile(p) {
    this.profile = p;
    if (!this.ready) return;
    const cfg = {
      kind: p.kind,
      redline: p.redline,
      drive: p.drive * this.tweak.grit,
    };
    if (p.kind === 'engine') {
      Object.assign(cfg, {
        fire: p.fireN, amps: p.ampsN, stroke: p.stroke, w: p.w, sharp: p.sharp,
        rough: p.rough, noise: p.noise, whine: p.whine || null,
      });
    } else {
      cfg.el = p.el;
    }
    this.node.port.postMessage({ cfg });
    const t = this.ctx.currentTime;
    this.res.frequency.setTargetAtTime(p.res.f, t, 0.05);
    this.res.Q.setTargetAtTime(p.res.q, t, 0.05);
    this.applyTweaks();
  }

  setTweak(patch) {
    Object.assign(this.tweak, patch);
    if (!this.ready) return;
    if ('grit' in patch && this.profile) this.setProfile(this.profile);
    this.applyTweaks();
  }

  applyTweaks() {
    if (!this.ready || !this.profile) return;
    const t = this.ctx.currentTime;
    this.res.gain.setTargetAtTime(this.profile.res.gain + this.tweak.boom, t, 0.05);
  }

  /** Called every frame with the simulated vehicle state. */
  update(state) {
    if (!this.ready || !this.profile) return;
    const p = this.profile;
    const t = this.ctx.currentTime;
    this.rpmP.setTargetAtTime(state.rpm, t, 0.022);
    this.loadP.setTargetAtTime(state.load, t, 0.04);
    const rpmN = Math.min(1.2, state.rpm / p.redline);
    const open = 0.35 * rpmN + 0.65 * state.load * (0.35 + 0.65 * rpmN);
    const cutoff = Math.min(17000, (p.lp[0] + p.lp[1] * open) * this.tweak.bright);
    this.lp.frequency.setTargetAtTime(cutoff, t, 0.05);
    const v = this.tweak.volume;
    const target = state.on ? v * v * 1.25 * (0.6 + 0.4 * state.load) : 0;
    this.master.gain.setTargetAtTime(target, t, state.on ? 0.05 : 0.15);
  }

  /** Backfire / exhaust pop. level 0..1 */
  pop(level = 1) {
    if (!this.ready) return;
    const ctx = this.ctx;
    const t = ctx.currentTime;
    const src = ctx.createBufferSource();
    src.buffer = this.popBuf;
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = 450 + Math.random() * 1100;
    bp.Q.value = 0.7;
    const g = ctx.createGain();
    g.gain.value = 0.9 * level;
    src.connect(bp).connect(g).connect(this.bus);
    src.start(t);

    const o = ctx.createOscillator();
    const og = ctx.createGain();
    o.frequency.setValueAtTime(150, t);
    o.frequency.exponentialRampToValueAtTime(45, t + 0.09);
    og.gain.setValueAtTime(0.55 * level, t);
    og.gain.exponentialRampToValueAtTime(0.001, t + 0.12);
    o.connect(og).connect(this.bus);
    o.start(t);
    o.stop(t + 0.15);
  }

  async resume() {
    if (this.ctx && this.ctx.state === 'suspended') await this.ctx.resume();
  }
}
