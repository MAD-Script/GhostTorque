/*
  EV Engine – ESP32-C3 motion sensor
  ----------------------------------
  Reads an MPU-6050 (accelerometer + gyro) over I2C and streams it to the EV Engine web app
  over BLE at 50 Hz. Optionally measures wheel speed from a hall/reed pulse input, which gives
  the app a real speed (an accelerometer alone cannot: integrating acceleration drifts).

  Wiring (default ESP32-C3 pins, change below if your board differs)
      MPU-6050 VCC -> 3V3      GND -> GND
      MPU-6050 SDA -> GPIO21 (D21) / GPIO8 on C3     SCL -> GPIO22 (D22) / GPIO9 on C3
      Wheel sensor (optional)  signal -> GPIO WHEEL_PIN (to GND via the sensor, uses INPUT_PULLUP)

  Build: Arduino IDE / arduino-cli with the "esp32" core (2.x or 3.x), board "ESP32C3 Dev Module".
         No extra libraries needed (BLE + Wire ship with the core).
         Enable "USB CDC On Boot" if you want Serial logs.

  IMPORTANT: keep the board still for ~1 s after power-up; the gyro bias is measured then.
  Mount it rigidly in the vehicle in ANY orientation; the app learns the forward direction
  during its calibration step.

  Packet (16 bytes, little-endian) – must match js/ble.js
      int16 ax, ay, az   milli-g          int16 gx, gy, gz  0.1 deg/s
      uint16 speed       0.1 km/h, 0xFFFF = no wheel sensor
      uint16 t           millis() & 0xFFFF
*/

#include <Wire.h>
#include <BLEDevice.h>
#include <BLEServer.h>
#include <BLEUtils.h>
#include <BLE2902.h>

// ───────────── configuration ─────────────
// I2C pins are picked by chip: classic ESP32 (DevKit) = SDA 21 / SCL 22, ESP32-C3 = SDA 8 / SCL 9.
#if CONFIG_IDF_TARGET_ESP32C3
static const int      PIN_SDA          = 8;
static const int      PIN_SCL          = 9;
#else
static const int      PIN_SDA          = 21;
static const int      PIN_SCL          = 22;
#endif
static const uint8_t  MPU_ADDR         = 0x68;      // 0x69 if AD0 is pulled high
static const uint32_t SAMPLE_PERIOD_US = 20000;     // 50 Hz

static const int      WHEEL_PIN        = -1;        // set a GPIO number to enable wheel speed
static const float    WHEEL_CIRC_M     = 2.0f;      // wheel circumference in metres
static const int      PULSES_PER_REV   = 1;         // magnets / teeth per wheel revolution

#define SERVICE_UUID "e5a10001-7d3b-4c1e-9a52-6a3f0c1b2d00"
#define MOTION_UUID  "e5a10002-7d3b-4c1e-9a52-6a3f0c1b2d00"
#define DEVICE_NAME  "EV-Engine-Motion"

// MPU-6050 scale: ±8 g (4096 LSB/g), ±500 dps (65.5 LSB/dps)
static const float ACC_LSB_PER_G   = 4096.0f;
static const float GYRO_LSB_PER_DPS = 65.5f;

// ───────────── state ─────────────
BLECharacteristic *motionChar = nullptr;
volatile bool connected = false;
float gyroBias[3] = {0, 0, 0};
uint32_t nextSampleUs = 0;

volatile uint32_t lastPulseUs = 0;
volatile uint32_t pulsePeriodUs = 0;

struct __attribute__((packed)) Packet {
  int16_t ax, ay, az;
  int16_t gx, gy, gz;
  uint16_t speed;
  uint16_t t;
};

void IRAM_ATTR onWheelPulse() {
  uint32_t now = micros();
  uint32_t dt = now - lastPulseUs;
  if (dt > 3000) {            // 3 ms debounce
    pulsePeriodUs = dt;
    lastPulseUs = now;
  }
}

class ServerCb : public BLEServerCallbacks {
  void onConnect(BLEServer *) override { connected = true; }
  void onDisconnect(BLEServer *) override {
    connected = false;
    BLEDevice::startAdvertising();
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
  mpuWrite(0x1B, 0x08);   // gyro ±500 dps
  mpuWrite(0x1C, 0x10);   // accel ±8 g
}

void calibrateGyro() {
  const int N = 200;
  double sum[3] = {0, 0, 0};
  int got = 0;
  for (int i = 0; i < N; i++) {
    int16_t r[6];
    if (mpuReadRaw(r)) {
      sum[0] += r[3]; sum[1] += r[4]; sum[2] += r[5];
      got++;
    }
    delay(5);
  }
  if (got > 0) for (int i = 0; i < 3; i++) gyroBias[i] = (float)(sum[i] / got);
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
  Serial.println("EV Engine motion sensor ready");
}

uint16_t wheelSpeedTenthKmh() {
  if (WHEEL_PIN < 0) return 0xFFFF;
  noInterrupts();
  uint32_t last = lastPulseUs;
  uint32_t period = pulsePeriodUs;
  interrupts();
  if (period == 0 || (micros() - last) > 1500000UL) return 0;      // stopped
  float mps = WHEEL_CIRC_M / ((period / 1e6f) * PULSES_PER_REV);
  float kmh = mps * 3.6f;
  if (kmh > 6000.0f) kmh = 6000.0f;
  return (uint16_t)(kmh * 10.0f);
}

void loop() {
  uint32_t now = micros();
  if ((int32_t)(now - nextSampleUs) < 0) return;
  nextSampleUs += SAMPLE_PERIOD_US;
  if ((int32_t)(now - nextSampleUs) > 0) nextSampleUs = now + SAMPLE_PERIOD_US;   // fell behind

  if (!connected) return;

  int16_t r[6];
  if (!mpuReadRaw(r)) {
    static uint32_t lastWarn = 0;
    if (millis() - lastWarn > 2000) { lastWarn = millis(); Serial.println("MPU read failed (I2C). Check wiring."); }
    return;
  }

  Packet p;
  p.ax = (int16_t)lroundf(r[0] * 1000.0f / ACC_LSB_PER_G);
  p.ay = (int16_t)lroundf(r[1] * 1000.0f / ACC_LSB_PER_G);
  p.az = (int16_t)lroundf(r[2] * 1000.0f / ACC_LSB_PER_G);
  p.gx = (int16_t)lroundf((r[3] - gyroBias[0]) * 10.0f / GYRO_LSB_PER_DPS);
  p.gy = (int16_t)lroundf((r[4] - gyroBias[1]) * 10.0f / GYRO_LSB_PER_DPS);
  p.gz = (int16_t)lroundf((r[5] - gyroBias[2]) * 10.0f / GYRO_LSB_PER_DPS);
  p.speed = wheelSpeedTenthKmh();
  p.t = (uint16_t)(millis() & 0xFFFF);

  motionChar->setValue((uint8_t *)&p, sizeof(p));
  motionChar->notify();
}
