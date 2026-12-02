package com.evengine.app

import android.Manifest
import android.content.Context
import android.content.Intent
import android.content.SharedPreferences
import android.content.pm.PackageManager
import android.os.PowerManager
import android.os.SystemClock
import androidx.core.content.ContextCompat
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.asStateFlow
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import kotlin.math.pow

data class Settings(
    val profile: String = "mustang-gt",
    val source: String = "phone", // phone | ble | manual
    val gps: Boolean = true,
    val flip: Boolean = false,
    val volume: Int = 80,
    val sens: Float = 6f,
    val bright: Int = 0,
    val boom: Float = 0f,
    val grit: Int = 0,
    val topSpeed: Int = 0,
    val mph: Boolean = false,
    val cat: String = "all",
)

data class UiState(
    val running: Boolean = false,
    val previewing: Boolean = false,
    val rpm: Double = 0.0,
    val speedKmh: Double = 0.0,
    val gear: Int = 0,
    val gearCount: Int = 6,
    val aFwd: Double = 0.0,
    val sensorLabel: String = "",
    val sensorOk: Boolean = false,
    val speedMode: String = "",
    val calState: CalState = CalState.IDLE,
    val calProgress: Double = 0.0,
    val calMsg: String = "",
    val calibrated: Boolean = false,
    val warn: String = "",
    val log: List<String> = emptyList(),
    val limiter: Boolean = false,
)

private class Preview(var t: Double, val wasOn: Boolean)

/**
 * Everything that must outlive the screen lives here and is driven by the foreground service:
 * the synth, the drivetrain simulation, sensors and the Bluetooth link.
 */
object Core {
    lateinit var app: Context
        private set
    private lateinit var prefs: SharedPreferences
    private var inited = false

    val synth = EngineSynth()
    val vehicle = Vehicle()
    lateinit var hub: SensorHub
        private set

    private val _settings = MutableStateFlow(Settings())
    val settings = _settings.asStateFlow()
    private val _ui = MutableStateFlow(UiState())
    val ui = _ui.asStateFlow()

    @Volatile var manualPedal = 0.0
    @Volatile var manualBrake = 0.0

    private var running = false
    private var simThread: Thread? = null
    private var phone: PhoneSensors? = null
    private var gpsOnly: PhoneSensors? = null
    private var ble: BleLink? = null
    private var bleState = "off"
    private var wake: PowerManager.WakeLock? = null
    private var preview: Preview? = null
    private var last: VState? = null
    private val logLines = ArrayList<String>()

    @Synchronized
    fun init(ctx: Context) {
        if (inited) return
        inited = true
        app = ctx.applicationContext
        prefs = app.getSharedPreferences("ev", Context.MODE_PRIVATE)
        Profiles.load(app)
        hub = SensorHub(prefs)
        _settings.value = load()
        vehicle.selectProfile(Profiles.byId(_settings.value.profile))
        synth.setProfile(Profiles.byId(_settings.value.profile))
        applySettings()
        log("EV Engine ready. ${Profiles.list.size} vehicles (profiles v${Profiles.version})")
    }

    // ───────────────────────────── settings ─────────────────────────────

    private fun load() = Settings(
        profile = prefs.getString("profile", "mustang-gt")!!,
        source = prefs.getString("source", "phone")!!,
        gps = prefs.getBoolean("gps", true), flip = prefs.getBoolean("flip", false),
        volume = prefs.getInt("volume", 80), sens = prefs.getFloat("sens", 6f),
        bright = prefs.getInt("bright", 0), boom = prefs.getFloat("boom", 0f), grit = prefs.getInt("grit", 0),
        topSpeed = prefs.getInt("top", 0), mph = prefs.getBoolean("mph", false), cat = prefs.getString("cat", "all")!!,
    )

    fun update(block: (Settings) -> Settings) {
        val old = _settings.value
        val s = block(old)
        _settings.value = s
        prefs.edit().putString("profile", s.profile).putString("source", s.source).putBoolean("gps", s.gps)
            .putBoolean("flip", s.flip).putInt("volume", s.volume).putFloat("sens", s.sens).putInt("bright", s.bright)
            .putFloat("boom", s.boom).putInt("grit", s.grit).putInt("top", s.topSpeed).putBoolean("mph", s.mph)
            .putString("cat", s.cat).apply()
        if (s.profile != old.profile) {
            val p = Profiles.byId(s.profile)
            vehicle.selectProfile(p); synth.setProfile(p)
        }
        applySettings()
        if (running && (s.source != old.source || s.gps != old.gps)) restartSources()
    }

    private fun applySettings() {
        val s = _settings.value
        vehicle.sensitivity = 7.5 - 0.6 * s.sens
        vehicle.vmaxOverride = s.topSpeed.toDouble()
        hub.flip = s.flip
        synth.volume = s.volume / 100.0
        synth.bright = 2.0.pow(s.bright / 100.0)
        synth.boom = s.boom.toDouble()
        synth.grit = 2.0.pow(s.grit / 100.0)
    }

    // ───────────────────────────── lifecycle ─────────────────────────────

    /** Called by the foreground service. */
    @Synchronized
    fun begin() {
        if (running) return
        running = true
        vehicle.start()
        synth.on = true
        synth.start()
        restartSources()
        val pm = app.getSystemService(Context.POWER_SERVICE) as PowerManager
        wake = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "evengine:engine").also { it.acquire(12 * 3600 * 1000L) }
        simThread = Thread({ simLoop() }, "EngineSim").also { it.start() }
        publish()
    }

    @Synchronized
    fun end() {
        if (!running) return
        running = false
        synth.on = false
        vehicle.stop(); vehicle.resetSpeed()
        preview = null
        Thread.sleep(180) // let the master gain fade out
        synth.stop()
        stopSources()
        try { wake?.release() } catch (_: Exception) {}
        wake = null
        publish()
    }

    fun isRunning() = running

    fun startFromUi(ctx: Context) {
        ctx.startForegroundService(Intent(ctx, EngineService::class.java).setAction(EngineService.ACTION_START))
    }

    fun stopFromUi(ctx: Context) {
        ctx.startService(Intent(ctx, EngineService::class.java).setAction(EngineService.ACTION_STOP))
    }

    fun startPreview(ctx: Context) {
        if (preview != null) return
        val wasOn = running
        if (!wasOn) startFromUi(ctx)
        // Wait for the service to bring the engine up, then script a full pull through the gears.
        Thread {
            var waited = 0
            while (!running && waited < 40) { Thread.sleep(50); waited++ }
            vehicle.resetSpeed()
            preview = Preview(if (wasOn) 0.0 else -1.9, wasOn)
        }.start()
    }

    private fun previewInput(dt: Double): Manual {
        val pv = preview ?: return Manual(0.0, 0.0)
        pv.t += dt
        val t = pv.t
        var pedal = 0.0
        var brake = 0.0
        when {
            t < 0.5 -> pedal = 0.0
            t < 1.0 -> pedal = (t - 0.5) / 0.5
            t < 5.6 -> pedal = 1.0
            else -> brake = 0.8
        }
        if ((t > 5.6 && vehicle.v < 0.3) || t > 11) {
            preview = null
            if (!pv.wasOn) {
                app.startService(Intent(app, EngineService::class.java).setAction(EngineService.ACTION_STOP))
            }
            return Manual(0.0, 0.0)
        }
        return Manual(pedal, brake)
    }

    // ───────────────────────────── sources ─────────────────────────────

    private fun has(perm: String) = ContextCompat.checkSelfPermission(app, perm) == PackageManager.PERMISSION_GRANTED

    private fun stopSources() {
        phone?.stop(); phone = null
        gpsOnly?.stop(); gpsOnly = null
        ble?.stop(); ble = null
        bleState = "off"
    }

    @Synchronized
    fun restartSources() {
        stopSources()
        val s = _settings.value
        when (s.source) {
            "phone" -> {
                phone = PhoneSensors(app, hub, true).also {
                    it.start()
                    if (s.gps && has(Manifest.permission.ACCESS_FINE_LOCATION)) it.setGps(true)
                }
            }
            "ble" -> {
                ble = BleLink(app, hub, { st -> bleState = st; log("BLE: $st") }, { m -> log(m) }).also { it.start() }
                if (s.gps && has(Manifest.permission.ACCESS_FINE_LOCATION)) {
                    gpsOnly = PhoneSensors(app, hub, false).also { it.start(); it.setGps(true) }
                }
            }
        }
        publish()
    }

    /** Start the sensors without the engine (for calibrating and checking the ESP32 link). */
    @Synchronized
    fun ensureSensors() {
        val s = _settings.value
        if (s.source == "phone" && phone == null) {
            phone = PhoneSensors(app, hub, true).also { it.start() }
        } else if (s.source == "ble" && ble == null) {
            ble = BleLink(app, hub, { st -> bleState = st; log("BLE: $st") }, { m -> log(m) }).also { it.start() }
        }
    }

    fun startCalibration() {
        ensureSensors()
        hub.startCalibration()
    }

    fun log(msg: String) {
        val t = SimpleDateFormat("HH:mm:ss", Locale.US).format(Date())
        synchronized(logLines) {
            logLines.add("$t  $msg")
            if (logLines.size > 40) logLines.removeAt(0)
        }
        publish()
    }

    // ───────────────────────────── simulation ─────────────────────────────

    private fun simLoop() {
        var lastNs = System.nanoTime()
        var tick = 0
        while (running) {
            val now = System.nanoTime()
            val dt = (now - lastNs) / 1e9
            lastNs = now
            val s = _settings.value
            var aF = 0.0
            var gps: Double? = null
            var wheel: Double? = null
            var manual: Manual? = null
            if (preview != null) manual = previewInput(dt)
            else if (s.source == "manual") manual = Manual(manualPedal, manualBrake)
            else {
                val sp = hub.speeds(s.gps)
                gps = sp.first; wheel = sp.second
                aF = if (hub.calibrated && hub.alive) hub.aFwd else 0.0
            }
            val st = vehicle.update(dt, aF, gps, wheel, manual)
            synth.rpmT = st.rpm; synth.loadT = st.load
            for (l in st.pops) synth.pop(l)
            last = st
            if (++tick % 4 == 0) publish()
            Thread.sleep(16)
        }
    }

    private fun publish() {
        if (!inited) return
        val s = _settings.value
        val st = last
        val p = Profiles.byId(s.profile)
        val alive = hub.alive
        val label: String
        var ok = false
        when (s.source) {
            "manual" -> label = "Manual"
            "phone" -> {
                label = if (alive) "Phone ${hub.rate.toInt()} Hz" else if (phone != null) "Phone: no data" else "Phone idle"
                ok = alive
            }
            else -> {
                label = when (bleState) {
                    "connected" -> if (alive) "ESP32 ${hub.rate.toInt()} Hz" else "ESP32 waiting…"
                    "off" -> "ESP32 off"
                    else -> "ESP32 $bleState"
                }
                ok = bleState == "connected" && alive
            }
        }
        var warn = ""
        if (s.source != "manual") {
            if (hub.moved) warn = "The device seems to have moved since calibration. Calibrate again."
            else if (running && hub.gpsError != null && s.gps) warn = "GPS: ${hub.gpsError}"
            else if (running && hub.calibrated && st?.mode == "accel") {
                warn = "Accel-only mode: revs follow acceleration and fade when cruising. Enable GPS or add a wheel sensor."
            }
        }
        _ui.value = UiState(
            running = running, previewing = preview != null,
            rpm = if (running) st?.rpm ?: 0.0 else 0.0, speedKmh = if (running) st?.speedKmh ?: 0.0 else 0.0,
            gear = st?.gear ?: 0, gearCount = p.gears, aFwd = if (s.source == "manual") 0.0 else hub.aFwd,
            sensorLabel = label, sensorOk = ok, speedMode = if (running) st?.mode ?: "" else "",
            calState = hub.calState, calProgress = hub.calProgress, calMsg = hub.calMsg, calibrated = hub.calibrated,
            warn = warn, log = synchronized(logLines) { logLines.toList() }, limiter = st?.limiter ?: false,
        )
    }

    @Suppress("unused")
    private fun nowMs() = SystemClock.elapsedRealtime()
}
