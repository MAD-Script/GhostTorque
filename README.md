# EV Engine

Engine sounds for a silent EV. A phone (or an ESP32-C3 with an IMU) measures how you accelerate, and a
live synthesizer plays the matching engine: cars, bikes and sci-fi.

- **29 vehicles**: Honda, Ducati, BMW, Ferrari, Harley, Kawasaki, Tron light cycles and more.
  Each one is a synthesis recipe (firing order, cylinders, rev range, exhaust tone), not a recording.
- **Realistic behaviour**: auto gearbox with shift dips and downshift blips, rev limiter, backfire pops on lift-off, starter crank.
- **Sensors**: phone accelerometer + gyro, or ESP32-C3 over Bluetooth (BLE), optionally with wheel speed.
- **PWA**: installable, works offline once loaded.

## Run it

```bash
node tools/serve.mjs 5217
```

Open http://localhost:5217. On desktop, pick **Manual** and use the throttle slider or <kbd>↑</kbd> / <kbd>↓</kbd>.
**Rev preview** plays a full pull through the gears.

### Running on your phone

Motion sensors, Bluetooth and audio worklets need a secure context (HTTPS or `localhost`). Options:

1. **Host it** on any HTTPS static host (GitHub Pages, Netlify, Cloudflare Pages). Easiest for daily use; the PWA then works offline.
2. **USB forwarding (Android, for development)**: enable USB debugging, run `adb reverse tcp:5217 tcp:5217`, then open `http://localhost:5217` in Chrome on the phone.

## How the sensing works

An accelerometer cannot give you speed: integrating acceleration drifts within seconds. So:

| Input | Gives | Used for |
|---|---|---|
| Accelerometer (phone / ESP32) | forward acceleration | throttle load, instant rev response |
| GPS (phone) or wheel pulse (ESP32) | real speed | gear and steady cruising revs |
| Gyro | pitch / lean | keeps gravity removed on hills and in corners |

Without GPS or a wheel sensor it runs in *accel-only* mode: revs follow acceleration and fade as you cruise.

**Calibration** (once per mounting): hold still for 1.5 s, then accelerate forward firmly. The app learns gravity and the forward
direction, so the device can be mounted at any angle. Tick *Reverse axis* if it responds backwards.

## ESP32-C3 sensor

Firmware: [`firmware/ev_engine_motion/ev_engine_motion.ino`](firmware/ev_engine_motion/ev_engine_motion.ino)

- Board: ESP32-C3, Arduino core `esp32` 2.x or 3.x, no extra libraries.
- MPU-6050: SDA→GPIO8, SCL→GPIO9 (edit the constants at the top for your board).
- Optional wheel sensor: set `WHEEL_PIN`, `WHEEL_CIRC_M`, `PULSES_PER_REV`.
- Keep it still for 1 s at power-up (gyro bias). Then in the app choose **ESP32-C3 → Connect**.
- Needs Chrome (Android or desktop). iOS Safari has no Web Bluetooth.

## Adding or tuning a vehicle

Edit [`js/profiles.js`](js/profiles.js). The key fields:
`fire` (crank angles of each cylinder's firing), `w`/`sharp` (pulse shape), `lp`/`res` (exhaust tone), `redline`, `vmax`, `gears`.
Sci-fi entries use `kind: 'electric'` with a harmonic stack (`el`).

## Limits to know about

- **Screen must stay on.** Browsers suspend audio and sensors when the page is backgrounded. The app holds a wake lock, but a locked phone goes silent. A native Android foreground service would remove this; say if you want that port.
- Not tested on a real phone or ESP32 yet: sensor axis conventions and BLE throughput are the first things to verify.
- Synthesized engines are convincing for character and pitch, not studio-grade recordings. Tune per engine in `profiles.js`, or add sampled layers later.
- Use a Bluetooth speaker or the car's audio for real volume; check local rules on external vehicle sounds.
