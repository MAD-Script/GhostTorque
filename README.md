# GhostTorque

Engine sounds for a silent EV or e-bike. A phone (or an ESP32 with an IMU) measures how you accelerate, and a
live synthesizer plays the matching engine: cars, bikes and sci-fi.

| Part | Folder | What it is |
|---|---|---|
| Website / PWA | repo root (`index.html`, `js/`, `css/`) | Deploys to Vercel. Works in Chrome on Android and desktop. |
| Android app | `android/` | Native Kotlin app. Keeps playing with the screen off (foreground service). |
| ESP32 firmware | `firmware/ev_engine_motion/` | MPU-6050/6500 over BLE, optional wheel-speed input. |
| ESP32 debug sketch | `firmware/ev_engine_debug/` | Prints I2C scan, chip ID, live accel/gyro and BLE state to the Serial Monitor. |
| Vehicle data | `profiles.json` (generated) | 61 sound recipes (cars, bikes, classics, fun machines, sci-fi) shared by the website and the Android app. |

Sounds are synthesized live, not recorded. Names describe the engine character being imitated.

## 1. Website on Vercel

1. Push this repo to GitHub.
2. On vercel.com choose **Add New → Project**, import the repo. Framework preset **Other**, no build command, no output directory.
   `vercel.json` and `.vercelignore` are already set up (they keep `android/`, `firmware/` out of the deployment).
3. Open the Vercel URL on your phone in **Chrome**. It is HTTPS, so motion sensors and Web Bluetooth work.
   Use *Add to Home screen* to install it.

Local test: `node tools/serve.mjs 5217`, then http://localhost:5217.
On a phone over plain `http://192.168.x.x` Chrome **disables Bluetooth and motion sensors**. Use Vercel, or
`adb reverse tcp:5217 tcp:5217` and open `http://localhost:5217` on the phone.

## 2. ESP32 sensor

Wiring (MPU-6050 / 6500 / 9250):

| MPU | ESP32 DevKit | ESP32-C3 |
|---|---|---|
| VCC | 3V3 | 3V3 |
| GND | GND | GND |
| SDA | D21 | GPIO8 |
| SCL | D22 | GPIO9 |

Flash with Arduino IDE (board **ESP32 Dev Module**, or **ESP32C3 Dev Module**) or:

```bash
arduino-cli compile --fqbn esp32:esp32:esp32 firmware/ev_engine_motion
arduino-cli upload  -p COM19 --fqbn esp32:esp32:esp32 firmware/ev_engine_motion
```

**Not connecting? Flash `firmware/ev_engine_debug` first** and open the Serial Monitor at 115200:

- `[I2C] device at 0x68` → wiring is fine. "NOTHING answered" → check 3V3, GND, SDA/SCL and the solder joints.
- `WHO_AM_I = 0x70 -> MPU-6500` is normal and works (many "MPU-6050" boards are really 6500s).
- At rest and flat you should see `az ≈ +1.00 g`, `ax, ay ≈ 0`, gyro near 0.
- `BLE:advertising` then `CLIENT CONNECTED` when the app connects.

In the website, **Motion source → ESP32 → Connect** opens a *Connection diagnostics* panel that states whether the page is a
secure context, whether Web Bluetooth exists, and each connection step.

## 3. Android app

Open `android/` in Android Studio (Koala or newer, it creates the Gradle wrapper) and run it, or let GitHub build it:
the **Android APK** workflow builds `app-debug.apk` on every push touching `android/`, and attaches it to a GitHub
Release when you push a tag like `v0.2.0`.

What it does that the website cannot:

- Foreground service: sound, sensors and Bluetooth keep running with the screen off, with a Stop button in the notification.
- Finds the ESP32 by itself (service UUID), connects, and reconnects when the bike is switched on. No system pairing needed.
- Phone accelerometer + gyro at 100 Hz, GPS speed, same calibration and gearbox as the website.

Status: written but **not yet compiled or run on a device**. Expect a round of small fixes on first build.
Audio uses a low-latency `AudioTrack`; through a Bluetooth speaker expect 150–250 ms delay from the speaker itself.

## How the sensing works

An accelerometer cannot give speed (integrating drifts within seconds). So:

| Input | Gives | Used for |
|---|---|---|
| Accelerometer (phone / ESP32) | forward acceleration | throttle load, instant rev response |
| GPS (phone) or wheel pulse (ESP32) | real speed | gear and steady cruising revs |
| Gyro | pitch / lean | keeps gravity removed on hills and corners |

Without GPS or a wheel sensor it runs in *accel-only* mode: revs follow acceleration and fade as you cruise.
**Calibration** (once per mounting): hold still 1.5 s, then accelerate forward firmly. Set **Your top speed** (e.g. 56 km/h)
so the redline matches your vehicle.

## Vehicles and versions

Vehicles live in `js/profiles.js`. After editing, regenerate the shared JSON:

```bash
node tools/export-profiles.mjs
```

This writes `profiles.json` (web) and `android/app/src/main/assets/profiles.json` (app) with the version from `package.json`.
Bump `version` in `package.json` (and `versionName` in `android/app/build.gradle.kts`) per release; tag it `vX.Y.Z`.
Contributors add a vehicle with a pull request to `js/profiles.js`.

## Limits

- Browsers suspend audio and sensors when the page is backgrounded: use the Android app for screen-off use.
- Synthesized engines give character and pitch, not studio-grade recordings.
- Check local rules on external vehicle sounds.
