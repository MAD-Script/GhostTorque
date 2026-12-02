// Web Bluetooth link to the ESP32-C3 motion sensor (see firmware/ev_engine_motion).
//
// Packet (16 bytes, little-endian), notified ~50 times a second:
//   int16  ax, ay, az   milli-g
//   int16  gx, gy, gz   0.1 deg/s
//   uint16 speed        0.1 km/h from an optional wheel sensor, 0xFFFF = none
//   uint16 t            device milliseconds (wraps) – used for accurate dt despite BLE jitter

export const SERVICE = 'e5a10001-7d3b-4c1e-9a52-6a3f0c1b2d00';
export const MOTION = 'e5a10002-7d3b-4c1e-9a52-6a3f0c1b2d00';

const G = 9.80665;
const D2R = Math.PI / 180;

export const bleSupported = () => typeof navigator !== 'undefined' && 'bluetooth' in navigator;

export class BleSource {
  constructor(onSample, onState) {
    this.onSample = onSample;
    this.onState = onState || (() => {});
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
    this.dev = await navigator.bluetooth.requestDevice({
      filters: [{ services: [SERVICE] }, { namePrefix: 'EV-Engine' }],
      optionalServices: [SERVICE],
    });
    this.dev.addEventListener('gattserverdisconnected', () => this.onDrop());
    await this.open();
  }

  async open() {
    this.onState('connecting');
    const server = await this.dev.gatt.connect();
    const svc = await server.getPrimaryService(SERVICE);
    this.ch = await svc.getCharacteristic(MOTION);
    this.devT = null;
    this.ch.addEventListener('characteristicvaluechanged', this.handler);
    await this.ch.startNotifications();
    this.onState('connected');
  }

  async onDrop() {
    if (this.closing) return;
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
    if (dv.byteLength < 16) return;
    const mg = (o) => (dv.getInt16(o, true) / 1000) * G;
    const dps = (o) => dv.getInt16(o, true) * 0.1 * D2R;
    const sp = dv.getUint16(12, true);
    const ms = dv.getUint16(14, true);
    if (this.devT != null) this.t += ((ms - this.devT) & 0xffff) / 1000;
    this.devT = ms;
    this.onSample({
      t: this.t,
      acc: [mg(0), mg(2), mg(4)],
      gyro: [dps(6), dps(8), dps(10)],
      speed: sp === 0xffff ? null : sp * 0.1 / 3.6,
    });
  }
}
