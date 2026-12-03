package com.evengine.app

import android.annotation.SuppressLint
import android.bluetooth.BluetoothAdapter
import android.bluetooth.BluetoothDevice
import android.bluetooth.BluetoothGatt
import android.bluetooth.BluetoothGattCallback
import android.bluetooth.BluetoothGattCharacteristic
import android.bluetooth.BluetoothManager
import android.bluetooth.BluetoothProfile
import android.bluetooth.le.BluetoothLeScanner
import android.bluetooth.le.ScanCallback
import android.bluetooth.le.ScanFilter
import android.bluetooth.le.ScanResult
import android.bluetooth.le.ScanSettings
import android.content.Context
import android.os.Handler
import android.os.Looper
import android.os.ParcelUuid
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.util.UUID

/**
 * Connects to the ESP32 motion sensor (firmware/ev_engine_motion). No system pairing is needed:
 * the app scans for the sensor's service, connects, and subscribes to motion notifications.
 * It reconnects by itself if the bike is switched off and on.
 *
 * Packet (16 bytes, little-endian): int16 ax ay az (milli-g), int16 gx gy gz (0.1 deg/s),
 * uint16 speed (0.1 km/h, 0xFFFF = none), uint16 device millis.
 */
@SuppressLint("MissingPermission")
class BleLink(
    private val ctx: Context,
    private val hub: SensorHub,
    private val onState: (String) -> Unit,
    private val log: (String) -> Unit,
) {
    companion object {
        val SERVICE: UUID = UUID.fromString("e5a10001-7d3b-4c1e-9a52-6a3f0c1b2d00")
        val MOTION: UUID = UUID.fromString("e5a10002-7d3b-4c1e-9a52-6a3f0c1b2d00")
        val CCCD: UUID = UUID.fromString("00002902-0000-1000-8000-00805f9b34fb")
        private const val G = 9.80665
    }

    private val main = Handler(Looper.getMainLooper())
    private val adapter: BluetoothAdapter? = (ctx.getSystemService(Context.BLUETOOTH_SERVICE) as BluetoothManager).adapter
    private var scanner: BluetoothLeScanner? = null
    private var gatt: BluetoothGatt? = null
    private var stopped = true
    private var scanning = false
    private var devT = -1
    private var t = 0.0
    private var count = 0

    fun start() {
        stopped = false
        val a = adapter
        if (a == null || !a.isEnabled) {
            onState("Bluetooth is off"); log("Bluetooth adapter is off or missing"); return
        }
        hub.resetStream()
        scan()
    }

    fun stop() {
        stopped = true
        main.removeCallbacksAndMessages(null)
        stopScan()
        gatt?.close(); gatt = null
        onState("off")
    }

    private val scanCb = object : ScanCallback() {
        override fun onScanResult(type: Int, r: ScanResult) {
            log("Found ${r.device.name ?: "sensor"} (${r.device.address}), RSSI ${r.rssi}")
            stopScan()
            connect(r.device)
        }
        override fun onScanFailed(code: Int) {
            log("Scan failed, code $code"); onState("scan failed"); retryLater()
        }
    }

    private fun scan() {
        if (stopped || scanning) return
        scanner = adapter?.bluetoothLeScanner
        val s = scanner ?: run { onState("no scanner"); log("No BLE scanner (Bluetooth off?)"); return }
        val filter = ScanFilter.Builder().setServiceUuid(ParcelUuid(SERVICE)).build()
        val settings = ScanSettings.Builder().setScanMode(ScanSettings.SCAN_MODE_LOW_LATENCY).build()
        scanning = true
        onState("scanning")
        log("Scanning for EV-Engine-Motion…")
        s.startScan(listOf(filter), settings, scanCb)
    }

    private fun stopScan() {
        if (scanning) { try { scanner?.stopScan(scanCb) } catch (_: Exception) {}; scanning = false }
    }

    private fun connect(dev: BluetoothDevice) {
        onState("connecting")
        log("Connecting…")
        gatt = dev.connectGatt(ctx, false, cb, BluetoothDevice.TRANSPORT_LE)
    }

    private fun retryLater() {
        if (stopped) return
        main.postDelayed({ scan() }, 1500)
    }

    private val cb = object : BluetoothGattCallback() {
        override fun onConnectionStateChange(g: BluetoothGatt, status: Int, newState: Int) {
            if (newState == BluetoothProfile.STATE_CONNECTED) {
                log("Connected. Requesting fast link and larger packets…")
                g.requestConnectionPriority(BluetoothGatt.CONNECTION_PRIORITY_HIGH)
                // Bigger MTU lets the sensor batch several samples per packet. Services are discovered
                // once the MTU exchange finishes (or right away if the request is refused).
                if (!g.requestMtu(185)) g.discoverServices()
            } else if (newState == BluetoothProfile.STATE_DISCONNECTED) {
                log("Disconnected (status $status)")
                g.close()
                if (gatt === g) gatt = null
                if (!stopped) { onState("reconnecting"); retryLater() }
            }
        }

        override fun onMtuChanged(g: BluetoothGatt, mtu: Int, status: Int) {
            log("MTU = $mtu (status $status). Discovering services…")
            g.requestConnectionPriority(BluetoothGatt.CONNECTION_PRIORITY_HIGH)
            g.discoverServices()
        }

        override fun onServicesDiscovered(g: BluetoothGatt, status: Int) {
            val ch = g.getService(SERVICE)?.getCharacteristic(MOTION)
            if (ch == null) { log("Motion service not found on this device"); g.disconnect(); return }
            g.setCharacteristicNotification(ch, true)
            val d = ch.getDescriptor(CCCD)
            if (d == null) { log("Notification descriptor missing"); g.disconnect(); return }
            devT = -1; t = 0.0; count = 0
            @Suppress("DEPRECATION")
            run {
                d.value = android.bluetooth.BluetoothGattDescriptor.ENABLE_NOTIFICATION_VALUE
                g.writeDescriptor(d)
            }
        }

        override fun onDescriptorWrite(g: BluetoothGatt, d: android.bluetooth.BluetoothGattDescriptor, status: Int) {
            log("Notifications ON (status $status). Waiting for data…")
            onState("connected")
        }

        // API 33+
        override fun onCharacteristicChanged(g: BluetoothGatt, c: BluetoothGattCharacteristic, value: ByteArray) {
            parse(value)
        }

        // API < 33
        @Suppress("DEPRECATION", "OVERRIDE_DEPRECATION")
        override fun onCharacteristicChanged(g: BluetoothGatt, c: BluetoothGattCharacteristic) {
            parse(c.value ?: return)
        }
    }

    /** v2 batched packet: u16 t0, u8 n, u8 period_ms, n x 6 x i16, u16 speed. 16-byte v1 still accepted. */
    private fun parse(b: ByteArray) {
        val bb = ByteBuffer.wrap(b).order(ByteOrder.LITTLE_ENDIAN)
        val mg = { o: Int -> bb.getShort(o) / 1000.0 * G }
        val dps = { o: Int -> bb.getShort(o) * 0.1 * Math.PI / 180.0 }

        if (b.size == 16) {
            val sp = bb.getShort(12).toInt() and 0xFFFF
            val ms = bb.getShort(14).toInt() and 0xFFFF
            if (devT >= 0) t += ((ms - devT) and 0xFFFF) / 1000.0
            devT = ms
            count++
            if (count == 1) log("First packet received (legacy format).")
            hub.ingest(t, doubleArrayOf(mg(0), mg(2), mg(4)), doubleArrayOf(dps(6), dps(8), dps(10)), if (sp == 0xFFFF) null else sp * 0.1 / 3.6)
            return
        }

        if (b.size < 18) { log("Bad packet: ${b.size} bytes"); return }
        val t0 = bb.getShort(0).toInt() and 0xFFFF
        val n = b[2].toInt() and 0xFF
        val period = (b[3].toInt() and 0xFF) / 1000.0
        if (b.size != 4 + 12 * n + 2) { log("Bad packet: ${b.size} bytes for $n samples (MTU too small?)"); return }
        count++
        if (count == 1) log("First packet received: $n samples every ${(period * 1000).toInt()} ms. Data is flowing.")
        if (devT >= 0) t += ((t0 - devT) and 0xFFFF) / 1000.0
        devT = t0
        val sp = bb.getShort(4 + 12 * n).toInt() and 0xFFFF
        for (i in 0 until n) {
            val o = 4 + 12 * i
            hub.ingest(
                t + i * period,
                doubleArrayOf(mg(o), mg(o + 2), mg(o + 4)),
                doubleArrayOf(dps(o + 6), dps(o + 8), dps(o + 10)),
                if (i == n - 1 && sp != 0xFFFF) sp * 0.1 / 3.6 else null,
            )
        }
    }
}
