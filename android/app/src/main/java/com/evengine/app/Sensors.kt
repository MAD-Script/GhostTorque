package com.evengine.app

import android.annotation.SuppressLint
import android.content.Context
import android.content.SharedPreferences
import android.hardware.Sensor
import android.hardware.SensorEvent
import android.hardware.SensorEventListener
import android.hardware.SensorManager
import android.location.Location
import android.location.LocationListener
import android.location.LocationManager
import android.os.Handler
import android.os.HandlerThread
import android.os.SystemClock
import kotlin.math.abs
import kotlin.math.exp
import kotlin.math.max
import kotlin.math.min
import kotlin.math.sqrt

private const val G = 9.80665

private fun dot(a: DoubleArray, b: DoubleArray) = a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
private fun sub(a: DoubleArray, b: DoubleArray) = doubleArrayOf(a[0] - b[0], a[1] - b[1], a[2] - b[2])
private fun scale(a: DoubleArray, k: Double) = doubleArrayOf(a[0] * k, a[1] * k, a[2] * k)
private fun len(a: DoubleArray) = sqrt(dot(a, a))
private fun norm(a: DoubleArray): DoubleArray {
    val l = len(a).let { if (it > 0) it else 1.0 }
    return scale(a, 1 / l)
}
private fun cross(a: DoubleArray, b: DoubleArray) = doubleArrayOf(
    a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0],
)

/** Tracks the gravity ("up") vector in the device frame, using the gyro to follow rotation. */
class GravityTracker {
    var u: DoubleArray? = null
    var age = 0.0

    fun update(acc: DoubleArray, gyro: DoubleArray?, dt: Double, freeze: Boolean) {
        val cur = u
        if (cur == null) { u = acc.copyOf(); return }
        age += dt
        var uu = cur
        if (gyro != null) {
            val c = cross(gyro, uu)
            uu = doubleArrayOf(uu[0] - c[0] * dt, uu[1] - c[1] * dt, uu[2] - c[2] * dt)
        }
        val err = abs(len(acc) - G)
        var gate = if (err < 1.0) 1.0 else 0.12
        if (freeze && age > 3) gate = if (gyro != null) 0.0 else 0.05
        val tau = if (age < 3) 0.4 else if (gyro != null) 8.0 else 3.0
        val k = min(1.0, dt / tau * gate)
        u = doubleArrayOf(
            uu[0] + (acc[0] - uu[0]) * k, uu[1] + (acc[1] - uu[1]) * k, uu[2] + (acc[2] - uu[2]) * k,
        )
    }
}

enum class CalState { IDLE, HOLD, ACCEL, DONE }

/**
 * Raw accelerometer/gyro samples in, forward acceleration out. Calibration learns which way is
 * "forward" so the phone/ESP32 can be mounted at any angle.
 */
class SensorHub(private val prefs: SharedPreferences) {
    private var tracker = GravityTracker()
    private var f: DoubleArray? = null
    private var uCal: DoubleArray? = null
    var aFwd = 0.0; private set
    var aLat = 0.0; private set
    var rate = 0.0; private set
    var moved = false; private set
    var calState = CalState.IDLE; private set
    var calProgress = 0.0; private set
    var calMsg = ""; private set
    var flip = false

    @Volatile var gpsSpeed: Double? = null
    @Volatile var gpsAtMs = 0L
    @Volatile var wheelSpeed: Double? = null
    @Volatile var wheelAtMs = 0L
    @Volatile var lastArrivalMs = 0L
    @Volatile var gpsError: String? = null

    private var lastT = -1.0
    private var n = 0
    private var rateT = SystemClock.elapsedRealtime()
    private var holdT = 0.0
    private val holdSamples = ArrayList<DoubleArray>()
    private var accS = doubleArrayOf(0.0, 0.0, 0.0)
    private var accMag = 0.0
    private var accT = 0.0
    private var accWait = 0.0
    private var uHold = doubleArrayOf(0.0, 0.0, 1.0)

    val calibrated: Boolean get() = f != null
    val alive: Boolean get() = SystemClock.elapsedRealtime() - lastArrivalMs < 1000

    init {
        val s = prefs.getString("cal", null)
        if (s != null) {
            val v = s.split(",").mapNotNull { it.toDoubleOrNull() }
            if (v.size == 6) {
                f = doubleArrayOf(v[0], v[1], v[2]); uCal = doubleArrayOf(v[3], v[4], v[5])
                calState = CalState.DONE; calMsg = "Saved calibration loaded"
            }
        }
    }

    fun resetStream() { tracker = GravityTracker(); lastT = -1.0 }

    fun startCalibration() {
        calState = CalState.HOLD; calProgress = 0.0
        calMsg = "Keep the vehicle still…"
        holdT = 0.0; holdSamples.clear(); f = null
    }

    fun cancelCalibration() { calState = CalState.IDLE; calMsg = "" }

    fun clearCalibration() {
        f = null; uCal = null; calState = CalState.IDLE; calMsg = ""
        prefs.edit().remove("cal").apply()
    }

    fun speeds(useGps: Boolean): Pair<Double?, Double?> {
        val now = SystemClock.elapsedRealtime()
        val wheel = wheelSpeed?.takeIf { now - wheelAtMs < 1500 }
        val gps = if (useGps) gpsSpeed?.takeIf { now - gpsAtMs < 3000 } else null
        return Pair(gps, wheel)
    }

    /** Called from the sensor / BLE thread. t in seconds. */
    @Synchronized
    fun ingest(t: Double, acc: DoubleArray, gyro: DoubleArray?, speed: Double?) {
        val nowMs = SystemClock.elapsedRealtime()
        lastArrivalMs = nowMs
        n++
        if (nowMs - rateT > 1000) { rate = n * 1000.0 / (nowMs - rateT); n = 0; rateT = nowMs }
        if (speed != null) { wheelSpeed = speed; wheelAtMs = nowMs }
        val dt = if (lastT < 0) 0.02 else min(0.1, max(0.002, t - lastT))
        lastT = t

        tracker.update(acc, gyro, dt, f != null && (abs(aFwd) > 0.4 || abs(aLat) > 0.8))
        val u = tracker.u ?: return
        val uHat = norm(u)

        when (calState) {
            CalState.HOLD -> {
                holdT += dt; holdSamples.add(acc)
                calProgress = min(1.0, holdT / 1.5) * 0.5
                if (holdT >= 1.5) {
                    val m = doubleArrayOf(0.0, 0.0, 0.0)
                    for (a in holdSamples) { m[0] += a[0]; m[1] += a[1]; m[2] += a[2] }
                    val mean = scale(m, 1.0 / holdSamples.size)
                    val dev = holdSamples.maxOf { len(sub(it, mean)) }
                    if (dev > 0.9) {
                        holdT = 0.0; holdSamples.clear(); calMsg = "Too much movement. Hold still…"
                    } else {
                        tracker.u = mean; tracker.age = 10.0
                        uHold = norm(mean)
                        accS = doubleArrayOf(0.0, 0.0, 0.0); accMag = 0.0; accT = 0.0; accWait = 0.0
                        calState = CalState.ACCEL
                        calMsg = "Now accelerate forward firmly (or push the vehicle forward)"
                    }
                }
            }
            CalState.ACCEL -> {
                accWait += dt
                val d = sub(acc, tracker.u ?: u)
                val h = sub(d, scale(uHold, dot(d, uHold)))
                val m = len(h)
                if (m > 1.1) {
                    accS = doubleArrayOf(accS[0] + h[0] * dt, accS[1] + h[1] * dt, accS[2] + h[2] * dt)
                    accMag += m * dt; accT += dt
                    calProgress = 0.5 + min(1.0, accT / 0.5) * 0.5
                    if (accT >= 0.5) {
                        if (len(accS) / accMag > 0.8) {
                            f = norm(accS); uCal = uHold
                            calState = CalState.DONE; calProgress = 1.0
                            calMsg = "Calibrated. Forward direction learned"
                            saveCal()
                        } else {
                            accS = doubleArrayOf(0.0, 0.0, 0.0); accMag = 0.0; accT = 0.0
                            calMsg = "Direction unclear. Accelerate straight ahead"
                        }
                    }
                }
                if (accWait > 20) { calState = CalState.IDLE; calMsg = "Timed out. Try again" }
            }
            else -> {}
        }

        val fw = f
        if (fw != null) {
            val lin = sub(acc, u)
            val fwd = if (flip) scale(fw, -1.0) else fw
            val raw = dot(lin, fwd)
            val lat = dot(lin, cross(uHat, fwd))
            val k = 1 - exp(-dt / 0.12)
            aFwd += (raw - aFwd) * k
            aLat += (lat - aLat) * k
            val uc = uCal
            if (tracker.age > 4 && uc != null) moved = dot(uHat, uc) < 0.9
        } else {
            aFwd *= 0.9; aLat *= 0.9
        }
    }

    private fun saveCal() {
        val a = f ?: return
        val b = uCal ?: return
        prefs.edit().putString("cal", listOf(a[0], a[1], a[2], b[0], b[1], b[2]).joinToString(",")).apply()
    }
}

/** Phone accelerometer + gyro (+ optional GPS speed). */
class PhoneSensors(ctx: Context, private val hub: SensorHub, private val withMotion: Boolean = true) {
    private val sm = ctx.getSystemService(Context.SENSOR_SERVICE) as SensorManager
    private val lm = ctx.getSystemService(Context.LOCATION_SERVICE) as LocationManager
    private var thread: HandlerThread? = null
    private var gyro: DoubleArray? = null
    private var gpsOn = false

    private val listener = object : SensorEventListener {
        override fun onSensorChanged(e: SensorEvent) {
            when (e.sensor.type) {
                Sensor.TYPE_GYROSCOPE -> gyro = doubleArrayOf(e.values[0].toDouble(), e.values[1].toDouble(), e.values[2].toDouble())
                Sensor.TYPE_ACCELEROMETER -> hub.ingest(
                    e.timestamp / 1e9,
                    doubleArrayOf(e.values[0].toDouble(), e.values[1].toDouble(), e.values[2].toDouble()),
                    gyro, null,
                )
            }
        }
        override fun onAccuracyChanged(s: Sensor?, a: Int) {}
    }

    private val locListener = LocationListener { loc: Location ->
        if (loc.hasSpeed()) {
            hub.gpsSpeed = loc.speed.toDouble()
            hub.gpsAtMs = SystemClock.elapsedRealtime()
            hub.gpsError = null
        }
    }

    fun start() {
        val t = HandlerThread("sensors").also { it.start() }
        thread = t
        val h = Handler(t.looper)
        if (withMotion) {
            hub.resetStream()
            sm.getDefaultSensor(Sensor.TYPE_ACCELEROMETER)?.let { sm.registerListener(listener, it, 10_000, h) }
            sm.getDefaultSensor(Sensor.TYPE_GYROSCOPE)?.let { sm.registerListener(listener, it, 10_000, h) }
        }
    }

    @SuppressLint("MissingPermission")
    fun setGps(on: Boolean) {
        val t = thread ?: return
        if (on && !gpsOn) {
            try {
                lm.requestLocationUpdates(LocationManager.GPS_PROVIDER, 500L, 0f, locListener, t.looper)
                gpsOn = true
            } catch (e: SecurityException) {
                hub.gpsError = "Location permission missing"
            } catch (e: IllegalArgumentException) {
                hub.gpsError = "No GPS provider"
            }
        } else if (!on && gpsOn) {
            lm.removeUpdates(locListener); gpsOn = false; hub.gpsSpeed = null
        }
    }

    fun stop() {
        setGps(false)
        sm.unregisterListener(listener)
        thread?.quitSafely()
        thread = null
    }
}
