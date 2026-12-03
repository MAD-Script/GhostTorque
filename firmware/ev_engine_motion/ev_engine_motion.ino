/*
  GhostTorque – ESP32 motion sensor (v2: batched, 100 Hz)
  --------------------------------------------------------
  Reads an MPU-6050/6500 over I2C at 100 Hz and streams it to the GhostTorque app over BLE.

  Why batched: a BLE link often delivers only ~5-20 notifications per second. Sending one sample per
  notification therefore capped the data at that rate. Now each notification carries several
  samples (BATCH), so 100 Hz of data still arrives even over a slow link.

  Wiring
      MPU VCC -> 3V3     GND -> GND
      MPU SDA -> GPIO21 (D21) on ESP32 DevKit / GPIO8 on ESP32-C3
      MPU SCL -> GPIO22 (D22) on ESP32 DevKit / GPIO9 on ESP32-C3
      Wheel sensor (optional) -> WHEEL_PIN (to GND via the sensor, uses INPUT_PULLUP)

  Build: Arduino IDE / arduino-cli, "esp32" core 2.x or 3.x, board "ESP32 Dev Module" (or ESP32C3 Dev Module).
  Serial (115200) prints one status line per second: link MTU, batch size, packets and samples per second.
  Keep the board still ~1 s after power-up (gyro bias).

  Packet v2 (little-endian):
      uint16 t0           device millis() of the first sample
      uint8  n            number of samples
      uint8  period_ms    spacing between samples
      n x { int16 ax ay az (milli-g), int16 gx gy gz (0.1 deg/s) }      12 bytes each
      uint16 speed        0.1 km/h from the wheel sensor, 0xFFFF = none
  Length = 4 + 12*n + 2. (The old 16-byte single-sample packet is still understood by the apps.)
*/

#include <Wire.h>
#include <BLEDevice.h>
#include <BLEServer.h>
#include <BLEUtils.h>
#include <BLE2902.h>

// ───────────── configuration ─────────────
#if CONFIG_IDF_TARGET_ESP32C3
static const int      PIN_SDA          = 8;
static const int      PIN_SCL          = 9;
#else
static const int      PIN_SDA          = 21;
static const int      PIN_SCL          = 22;
#endif
static const uint8_t  MPU_ADDR         = 0x68;      // 0x69 if AD0 is pulled high
static const uint32_t SAMPLE_PERIOD_US = 10000;     // 100 Hz sampling
static const int      TARGET_BATCH     = 5;         // samples per notification (5 -> 20 packets/s, 50 ms latency)
static const int      MAX_BATCH        = 10;

static const int      WHEEL_PIN        = -1;        // set a GPIO number to enable wheel speed
static const float    WHEEL_CIRC_M     = 2.0f;
static const int      PULSES_PER_REV   = 1;

#define SERVICE_UUID "e5a10001-7d3b-4c1e-9a52-6a3f0c1b2d00"
#define MOTION_UUID  "e5a10002-7d3b-4c1e-9a52-6a3f0c1b2d00"
#define DEVICE_NAME  "EV-Engine-Motion"

// MPU scale: +-4 g (8192 LSB/g, finer than +-8 g; a bike/EV rarely exceeds 1 g), +-500 dps (65.5 LSB/dps)
static const float ACC_LSB_PER_G    = 8192.0f;
static const float GYRO_LSB_PER_DPS = 65.5f;

// ───────────── state ─────────────
BLECharacteristic *motionChar = nullptr;
volatile bool connected = false;
volatile uint16_t attMtu = 23;
float gyroBias[3] = {0, 0, 0};
uint32_t nextSampleUs = 0;

struct Sample { int16_t a[3]; int16_t g[3]; };
Sample batchBuf[MAX_BATCH];
int nBuf = 0;
uint16_t batchT0 = 0;

volatile uint32_t lastPulseUs = 0;
volatile uint32_t pulsePeriodUs = 0;
uint32_t statPackets = 0, statSamples = 0, statLast = 0;

void IRAM_ATTR onWheelPulse() {
  uint32_t now = micros();
  uint32_t dt = now - lastPulseUs;
  if (dt > 3000) { pulsePeriodUs = dt; lastPulseUs = now; }
}

class ServerCb : public BLEServerCallbacks {
  void onConnect(BLEServer *server, esp_ble_gatts_cb_param_t *param) override {
    connected = true;
    attMtu = 23;
    // Ask the phone for a fast link: 7.5-15 ms interval, no latency, 2 s supervision timeout.
    server->updateConnParams(param->connect.remote_bda, 0x06, 0x0C, 0, 200);
    Serial.println("[BLE] client connected, requested fast connection interval");
  }
  void onDisconnect(BLEServer *) override {
    connected = false;
    nBuf = 0;
    Serial.println("[BLE] disconnected, advertising again");
    BLEDevice::startAdvertising();
  }
  void onMtuChanged(BLEServer *, esp_ble_gatts_cb_param_t *param) override {
    attMtu = param->mtu.mtu;
    Serial.printf("[BLE] MTU = %u\n", (unsigned)attMtu);
  }
};

void mpuWrite(uint8_t reg, uint8_t val) {
  Wire.beginTransmission(MPU_ADDR);
  Wire.write(reg);
  Wire.write(val);
  Wire.endTransmission();
}

bool mpuReadRaw(int16_t out[6]) {
  Wire.beginTransmission(MPU_ADDR);
  Wire.write(0x3B);
  if (Wire.endTransmission(false) != 0) return false;
  if (Wire.requestFrom((int)MPU_ADDR, 14) != 14) return false;
  int16_t v[7];
  for (int i = 0; i < 7; i++) {
    uint8_t hi = Wire.read();
    uint8_t lo = Wire.read();
    v[i] = (int16_t)((hi << 8) | lo);
  }
  out[0] = v[0]; out[1] = v[1]; out[2] = v[2];   // accel
  out[3] = v[4]; out[4] = v[5]; out[5] = v[6];   // gyro (v[3] is temperature)
  return true;
}

void mpuInit() {
  mpuWrite(0x6B, 0x00);   // wake up
  delay(50);
  mpuWrite(0x1A, 0x03);   // digital low-pass ~44 Hz (kills vibration)
  mpuWrite(0x19, 0x04);   // sample-rate divider (internal 1 kHz / 5 = 200 Hz) so every read is fresh
  mpuWrite(0x1B, 0x08);   // gyro +-500 dps
  mpuWrite(0x1C, 0x08);   // accel +-4 g
}

void calibrateGyro() {
  const int N = 200;
  double sum[3] = {0, 0, 0};
  int got = 0;
  for (int i = 0; i < N; i++) {
    int16_t r[6];
    if (mpuReadRaw(r)) { sum[0] += r[3]; sum[1] += r[4]; sum[2] += r[5]; got++; }
    delay(5);
  }
  if (got > 0) for (int i = 0; i < 3; i++) gyroBias[i] = (float)(sum[i] / got);
}

uint16_t wheelSpeedTenthKmh() {
  if (WHEEL_PIN < 0) return 0xFFFF;
  noInterrupts();
  uint32_t last = lastPulseUs;
  uint32_t period = pulsePeriodUs;
  interrupts();
  if (period == 0 || (micros() - last) > 1500000UL) return 0;
  float kmh = (WHEEL_CIRC_M / ((period / 1e6f) * PULSES_PER_REV)) * 3.6f;
  if (kmh > 6000.0f) kmh = 6000.0f;
  return (uint16_t)(kmh * 10.0f);
}

static inline void put16(uint8_t *p, int &i, int16_t v) { p[i++] = (uint8_t)(v & 0xFF); p[i++] = (uint8_t)((v >> 8) & 0xFF); }

void sendBatch() {
  if (nBuf == 0) return;
  uint8_t pkt[4 + 12 * MAX_BATCH + 2];
  int i = 0;
  put16(pkt, i, (int16_t)batchT0);
  pkt[i++] = (uint8_t)nBuf;
  pkt[i++] = (uint8_t)(SAMPLE_PERIOD_US / 1000);
  for (int s = 0; s < nBuf; s++) {
    for (int k = 0; k < 3; k++) put16(pkt, i, batchBuf[s].a[k]);
    for (int k = 0; k < 3; k++) put16(pkt, i, batchBuf[s].g[k]);
  }
  put16(pkt, i, (int16_t)wheelSpeedTenthKmh());
  motionChar->setValue(pkt, i);
  motionChar->notify();
  statPackets++;
  statSamples += nBuf;
  nBuf = 0;
}

void setup() {
  Serial.begin(115200);
  Wire.begin(PIN_SDA, PIN_SCL);
  Wire.setClock(400000);
  Wire.beginTransmission(MPU_ADDR);
  if (Wire.endTransmission() != 0) {
    Serial.printf("!! No MPU found at 0x%02X on SDA=%d SCL=%d. Flash firmware/ev_engine_debug to diagnose wiring.\n", MPU_ADDR, PIN_SDA, PIN_SCL);
  }
  mpuInit();
  calibrateGyro();

  if (WHEEL_PIN >= 0) {
    pinMode(WHEEL_PIN, INPUT_PULLUP);
    attachInterrupt(digitalPinToInterrupt(WHEEL_PIN), onWheelPulse, FALLING);
  }

  BLEDevice::init(DEVICE_NAME);
  BLEDevice::setMTU(185);   // allow big notifications; the phone negotiates the final value
  BLEServer *server = BLEDevice::createServer();
  server->setCallbacks(new ServerCb());
  BLEService *svc = server->createService(SERVICE_UUID);
  motionChar = svc->createCharacteristic(MOTION_UUID, BLECharacteristic::PROPERTY_NOTIFY);
  motionChar->addDescriptor(new BLE2902());
  svc->start();

  BLEAdvertising *adv = BLEDevice::getAdvertising();
  adv->addServiceUUID(SERVICE_UUID);
  adv->setScanResponse(true);
  BLEDevice::startAdvertising();

  nextSampleUs = micros();
  Serial.println("GhostTorque motion sensor ready (100 Hz, batched)");
}

void loop() {
  uint32_t now = micros();
  if ((int32_t)(now - nextSampleUs) < 0) return;
  nextSampleUs += SAMPLE_PERIOD_US;
  if ((int32_t)(now - nextSampleUs) > 0) nextSampleUs = now + SAMPLE_PERIOD_US;   // fell behind

  if (!connected) { nBuf = 0; return; }

  int16_t r[6];
  if (!mpuReadRaw(r)) {
    static uint32_t lastWarn = 0;
    if (millis() - lastWarn > 2000) { lastWarn = millis(); Serial.println("MPU read failed (I2C). Check wiring."); }
    return;
  }

  if (nBuf == 0) batchT0 = (uint16_t)(millis() & 0xFFFF);
  Sample &s = batchBuf[nBuf++];
  for (int k = 0; k < 3; k++) {
    s.a[k] = (int16_t)lroundf(r[k] * 1000.0f / ACC_LSB_PER_G);
    s.g[k] = (int16_t)lroundf((r[3 + k] - gyroBias[k]) * 10.0f / GYRO_LSB_PER_DPS);
  }

  int maxByMtu = ((int)attMtu - 3 - 6) / 12;              // samples that fit in one notification
  int target = TARGET_BATCH < maxByMtu ? TARGET_BATCH : maxByMtu;
  if (target < 1) target = 1;
  if (nBuf >= target) sendBatch();

  uint32_t ms = millis();
  if (ms - statLast >= 1000) {
    Serial.printf("[stat] mtu=%u batch=%d  packets/s=%lu  samples/s=%lu  acc[mg] %d %d %d\n",
                  (unsigned)attMtu, target, (unsigned long)statPackets, (unsigned long)statSamples,
                  s.a[0], s.a[1], s.a[2]);
    statPackets = 0; statSamples = 0; statLast = ms;
  }
}
