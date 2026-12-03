// Web Bluetooth link to the ESP32 motion sensor (see firmware/ev_engine_motion).
//
// Packet v2 (little-endian), batched so 100 Hz of data survives a slow BLE link:
//   uint16 t0         device millis of the first sample
//   uint8  n          samples in this packet
//   uint8  period_ms  spacing between samples
//   n x { int16 ax ay az (milli-g), int16 gx gy gz (0.1 deg/s) }
//   uint16 speed      0.1 km/h from an optional wheel sensor, 0xFFFF = none
// Legacy v1 (16 bytes: one sample + speed + t) is still understood.

export const SERVICE = 'e5a10001-7d3b-4c1e-9a52-6a3f0c1b2d00';
export const MOTION = 'e5a10002-7d3b-4c1e-9a52-6a3f0c1b2d00';

const G = 9.80665;
const D2R = Math.PI / 180;

export const bleSupported = () => typeof navigator !== 'undefined' && 'bluetooth' in navigator;

export class BleSource {
  constructor(onSample, onState, onLog) {
    this.onSample = onSample;
    this.onState = onState || (() => {});
    this.log = onLog || (() => {});
    this.count = 0;
    this.dev = null;
    this.ch = null;
    this.devT = null;
    this.t = 0;
    this.closing = false;
    this.handler = (e) => this.parse(e.target.value);
  }

  async start() {
    if (!bleSupported()) {
      throw new Error('Web Bluetooth is unavailable here. Use Chrome on Android or desktop (HTTPS or localhost).');
    }
    this.closing = false;
    this.log('Opening Bluetooth device chooser…');
    this.dev = await navigator.bluetooth.requestDevice({
      filters: [{ services: [SERVICE] }, { namePrefix: 'EV-Engine' }],
      optionalServices: [SERVICE],
    });
    this.log(`Picked "${this.dev.name}" (${this.dev.id.slice(0, 8)}…)`);
    this.dev.addEventListener('gattserverdisconnected', () => this.onDrop());
    await this.open();
  }

  async open() {
    this.onState('connecting');
    this.log('GATT connect…');
    const server = await this.dev.gatt.connect();
    this.log('Connected, looking up motion service…');
    const svc = await server.getPrimaryService(SERVICE);
    this.ch = await svc.getCharacteristic(MOTION);
    this.log('Found characteristic, starting notifications…');
    this.devT = null;
    this.count = 0;
    this.ch.addEventListener('characteristicvaluechanged', this.handler);
    await this.ch.startNotifications();
    this.log('Notifications ON. Waiting for the first packet…');
    this.onState('connected');
  }

  async onDrop() {
    if (this.closing) return;
    this.log('Link dropped, reconnecting…');
    this.onState('reconnecting');
    for (let i = 0; i < 5 && !this.closing; i++) {
      await new Promise((r) => setTimeout(r, 1500));
      try {
        await this.open();
        return;
      } catch (_) { /* keep trying */ }
    }
    this.onState('lost');
  }

  stop() {
    this.closing = true;
    try {
      if (this.ch) this.ch.removeEventListener('characteristicvaluechanged', this.handler);
      if (this.dev && this.dev.gatt.connected) this.dev.gatt.disconnect();
    } catch (_) { /* ignore */ }
    this.onState('off');
  }

  parse(dv) {
    const len = dv.byteLength;
    const mg = (o) => (dv.getInt16(o, true) / 1000) * G;
    const dps = (o) => dv.getInt16(o, true) * 0.1 * D2R;

    if (len === 16) {
      // legacy single-sample packet
      this.count++;
      if (this.count === 1) this.log('First packet received (legacy format).');
      const sp = dv.getUint16(12, true);
      const ms = dv.getUint16(14, true);
      if (this.devT != null) this.t += ((ms - this.devT) & 0xffff) / 1000;
      this.devT = ms;
      this.onSample({ t: this.t, acc: [mg(0), mg(2), mg(4)], gyro: [dps(6), dps(8), dps(10)], speed: sp === 0xffff ? null : (sp * 0.1) / 3.6 });
      return;
    }

    if (len < 18) { this.log(`Bad packet: ${len} bytes`); return; }
    const t0 = dv.getUint16(0, true);
    const n = dv.getUint8(2);
    const period = dv.getUint8(3) / 1000;
    if (len !== 4 + 12 * n + 2) {
      this.log(`Bad packet: ${len} bytes for ${n} samples (is the link MTU too small?)`);
      return;
    }
    this.count++;
    if (this.count === 1) this.log(`First packet received: ${n} samples every ${Math.round(period * 1000)} ms. Data is flowing.`);
    if (this.devT != null) this.t += ((t0 - this.devT) & 0xffff) / 1000;
    this.devT = t0;
    const sp = dv.getUint16(4 + 12 * n, true);
    for (let i = 0; i < n; i++) {
      const o = 4 + 12 * i;
      this.onSample({
        t: this.t + i * period,
        acc: [mg(o), mg(o + 2), mg(o + 4)],
        gyro: [dps(o + 6), dps(o + 8), dps(o + 10)],
        speed: i === n - 1 && sp !== 0xffff ? (sp * 0.1) / 3.6 : null,
      });
    }
  }
}
