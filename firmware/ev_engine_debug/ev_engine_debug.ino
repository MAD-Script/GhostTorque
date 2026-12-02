/*
  EV Engine – MPU + BLE DEBUG sketch
  ----------------------------------
  Flash this INSTEAD of ev_engine_motion to find out what is wrong. Open the Serial Monitor at
  115200 baud. It tells you, in plain words:

    1. Which I2C addresses answer (wiring check: should list 0x68 or 0x69)
    2. The chip ID (WHO_AM_I) so you know which MPU variant/clone you really have
    3. Live accel (g) and gyro (deg/s) every 250 ms – tilt the board and watch the numbers
    4. BLE: advertising / connected state and how many packets were sent
    5. Type a letter in the Serial Monitor:  s = rescan I2C   r = reset MPU   p = toggle packet stream log

  Healthy output at rest, board flat: az ~ +1.00 g, ax and ay ~ 0.00 g, gyro ~ 0.
  It also runs the same BLE service as the real firmware, so the web app can connect to it.
*/

#include <Wire.h>
#include <BLEDevice.h>
#include <BLEServer.h>
#include <BLEUtils.h>
#include <BLE2902.h>

#if CONFIG_IDF_TARGET_ESP32C3
static const int PIN_SDA = 8;
static const int PIN_SCL = 9;
#else
static const int PIN_SDA = 21;
static const int PIN_SCL = 22;
#endif

#define SERVICE_UUID "e5a10001-7d3b-4c1e-9a52-6a3f0c1b2d00"
#define MOTION_UUID  "e5a10002-7d3b-4c1e-9a52-6a3f0c1b2d00"
#define DEVICE_NAME  "EV-Engine-Motion"

uint8_t mpuAddr = 0;
bool mpuOk = false;
volatile bool bleConnected = false;
uint32_t packetsSent = 0;
bool logPackets = false;
BLECharacteristic *motionChar = nullptr;

struct __attribute__((packed)) Packet {
  int16_t ax, ay, az, gx, gy, gz;
  uint16_t speed, t;
};

class ServerCb : public BLEServerCallbacks {
  void onConnect(BLEServer *) override {
    bleConnected = true;
    Serial.println("[BLE] >>> CLIENT CONNECTED");
  }
  void onDisconnect(BLEServer *) override {
    bleConnected = false;
    Serial.println("[BLE] client disconnected, advertising again");
    BLEDevice::startAdvertising();
  }
};

const char *chipName(uint8_t id) {
  switch (id) {
    case 0x68: return "MPU-6050 (genuine)";
    case 0x98: return "MPU-6050 clone (reports 0x98)";
    case 0x70: return "MPU-6500";
    case 0x71: return "MPU-9250";
    case 0x73: return "MPU-9255";
    case 0x72: return "MPU-6050 clone / MPU-6881 (reports 0x72)";
    case 0x19: return "MPU-6886";
    case 0xEA: return "ICM-20948";
    case 0x12: return "ICM-20602";
    default:   return "UNKNOWN chip (may still work)";
  }
}

void scanI2C() {
  Serial.printf("\n[I2C] scanning on SDA=%d SCL=%d ...\n", PIN_SDA, PIN_SCL);
  int found = 0;
  mpuAddr = 0;
  for (uint8_t a = 1; a < 127; a++) {
    Wire.beginTransmission(a);
    if (Wire.endTransmission() == 0) {
      Serial.printf("[I2C]   device at 0x%02X\n", a);
      found++;
      if (a == 0x68 || a == 0x69) mpuAddr = a;
    }
  }
  if (!found) {
    Serial.println("[I2C] NOTHING answered. Check, in this order:");
    Serial.println("      - VCC on 3V3 (not 5V pin through a long wire), GND on GND");
    Serial.println("      - SDA on D21 and SCL on D22 (not swapped), solid joints / breadboard contact");
    Serial.println("      - the module is an MPU-6050/6500/9250 and not an unpowered or dead board");
  } else if (!mpuAddr) {
    Serial.println("[I2C] devices found, but none at 0x68/0x69 – is this really an MPU?");
  }
}

uint8_t readReg(uint8_t reg, bool *ok = nullptr) {
  Wire.beginTransmission(mpuAddr);
  Wire.write(reg);
  if (Wire.endTransmission(false) != 0) { if (ok) *ok = false; return 0; }
  if (Wire.requestFrom((int)mpuAddr, 1) != 1) { if (ok) *ok = false; return 0; }
  if (ok) *ok = true;
  return Wire.read();
}

void writeReg(uint8_t reg, uint8_t v) {
  Wire.beginTransmission(mpuAddr);
  Wire.write(reg);
  Wire.write(v);
  Wire.endTransmission();
}

void initMpu() {
  mpuOk = false;
  if (!mpuAddr) return;
  bool ok;
  uint8_t id = readReg(0x75, &ok);
  if (!ok) { Serial.println("[MPU] could not read WHO_AM_I"); return; }
  Serial.printf("[MPU] address 0x%02X, WHO_AM_I = 0x%02X -> %s\n", mpuAddr, id, chipName(id));
  writeReg(0x6B, 0x00);  // wake
  delay(100);
  writeReg(0x1A, 0x03);
  writeReg(0x1B, 0x08);  // +-500 dps
  writeReg(0x1C, 0x10);  // +-8 g
  uint8_t pwr = readReg(0x6B);
  Serial.printf("[MPU] PWR_MGMT_1 = 0x%02X (should be 0x00 or 0x01 = awake)\n", pwr);
  mpuOk = true;
}

bool readMpu(int16_t r[6]) {
  Wire.beginTransmission(mpuAddr);
  Wire.write(0x3B);
  if (Wire.endTransmission(false) != 0) return false;
  if (Wire.requestFrom((int)mpuAddr, 14) != 14) return false;
  int16_t v[7];
  for (int i = 0; i < 7; i++) { uint8_t h = Wire.read(); uint8_t l = Wire.read(); v[i] = (int16_t)((h << 8) | l); }
  r[0] = v[0]; r[1] = v[1]; r[2] = v[2]; r[3] = v[4]; r[4] = v[5]; r[5] = v[6];
  return true;
}

void setup() {
  Serial.begin(115200);
  delay(800);
  Serial.println("\n=== EV Engine DEBUG ===");
  Serial.printf("Chip: %s, free heap %u\n", ESP.getChipModel(), ESP.getFreeHeap());
  Wire.begin(PIN_SDA, PIN_SCL);
  Wire.setClock(100000);   // slow & robust for jumper wires
  scanI2C();
  initMpu();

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
  Serial.printf("[BLE] advertising as \"%s\"  MAC %s\n", DEVICE_NAME, BLEDevice::getAddress().toString().c_str());
  Serial.println("Commands: s = rescan I2C, r = re-init MPU, p = toggle packet log\n");
}

uint32_t lastPrint = 0, lastSend = 0;

void loop() {
  while (Serial.available()) {
    char c = Serial.read();
    if (c == 's') scanI2C();
    if (c == 'r') { scanI2C(); initMpu(); }
    if (c == 'p') { logPackets = !logPackets; Serial.printf("packet log %s\n", logPackets ? "ON" : "OFF"); }
  }

  uint32_t now = millis();
  int16_t r[6];
  bool got = mpuOk && readMpu(r);

  if (got && bleConnected && now - lastSend >= 20) {
    lastSend = now;
    Packet p;
    p.ax = (int16_t)lroundf(r[0] * 1000.0f / 4096.0f);
    p.ay = (int16_t)lroundf(r[1] * 1000.0f / 4096.0f);
    p.az = (int16_t)lroundf(r[2] * 1000.0f / 4096.0f);
    p.gx = (int16_t)lroundf(r[3] * 10.0f / 65.5f);
    p.gy = (int16_t)lroundf(r[4] * 10.0f / 65.5f);
    p.gz = (int16_t)lroundf(r[5] * 10.0f / 65.5f);
    p.speed = 0xFFFF;
    p.t = (uint16_t)(now & 0xFFFF);
    motionChar->setValue((uint8_t *)&p, sizeof(p));
    motionChar->notify();
    packetsSent++;
    if (logPackets) Serial.printf("[pkt %lu] ax=%d ay=%d az=%d mg\n", (unsigned long)packetsSent, p.ax, p.ay, p.az);
  }

  if (now - lastPrint >= 250) {
    lastPrint = now;
    if (!mpuOk) {
      Serial.printf("[MPU] NOT READY (addr=0x%02X). BLE: %s. Type 'r' after fixing wiring.\n", mpuAddr, bleConnected ? "connected" : "advertising");
    } else if (!got) {
      Serial.println("[MPU] read FAILED (I2C error) – loose wire?");
    } else {
      float ax = r[0] / 4096.0f, ay = r[1] / 4096.0f, az = r[2] / 4096.0f;
      float mag = sqrtf(ax * ax + ay * ay + az * az);
      Serial.printf("acc[g] %+6.2f %+6.2f %+6.2f |a|=%.2f   gyro[dps] %+7.1f %+7.1f %+7.1f   BLE:%s sent=%lu\n",
                    ax, ay, az, mag, r[3] / 65.5f, r[4] / 65.5f, r[5] / 65.5f,
                    bleConnected ? "CONNECTED" : "advertising", (unsigned long)packetsSent);
      if (mag < 0.5f || mag > 1.6f) Serial.println("      ^ |a| should be about 1.00 at rest. All-zero or huge = bad data/wiring.");
    }
  }
}
