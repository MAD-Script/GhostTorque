package com.evengine.app

import kotlin.math.abs
import kotlin.math.exp
import kotlin.math.max
import kotlin.math.min
import kotlin.math.pow
import kotlin.math.sin
import kotlin.random.Random

class Manual(val pedal: Double, val brake: Double)

class VState(
    val on: Boolean, val rpm: Double, val load: Double, val speedKmh: Double,
    val gear: Int, val shifting: Boolean, val limiter: Boolean, val mode: String,
    val pops: List<Double>,
)

private fun clamp(x: Double, a: Double, b: Double) = min(b, max(a, x))
private fun smooth(dt: Double, tau: Double) = 1 - exp(-dt / max(1e-3, tau))

private class PopTimer(val t: Double, val level: Double)

/**
 * Virtual drivetrain (port of the website's vehicle.js): speed fusion, auto gearbox, rev limiter,
 * lift-off pops. Turns "speed + acceleration" into rpm/load for the synth.
 */
class Vehicle {
    lateinit var profile: Profile
    var sensitivity = 3.5
    var vmaxOverride = 0.0

    var v = 0.0
    private var gear = 0
    private var rpm = 0.0
    private var load = 0.0
    private var targetLoadPrev = 0.0
    private var shiftT = 0.0
    private var blip = 0.0
    private var limT = 0.0
    private var limiter = false
    private var ignT = -1.0
    private var clock = 0.0
    private var mode = "accel"
    private val popQueue = ArrayList<PopTimer>()

    val on: Boolean get() = ignT >= 0

    fun selectProfile(p: Profile) { profile = p; gear = 0 }
    fun start() { ignT = 0.0; rpm = 0.0 }
    fun stop() { ignT = -1.0; rpm = 0.0; load = 0.0 }
    fun resetSpeed() { v = 0.0; gear = 0 }

    private fun topSpeed(p: Profile) = if (vmaxOverride > 0) vmaxOverride else p.vmax
    private fun vRed(g: Int) = topSpeed(profile) * ((g + 1).toDouble() / profile.gears).pow(0.9)

    fun update(dtIn: Double, aFwd: Double, gpsSpeed: Double?, wheelSpeed: Double?, manual: Manual?): VState {
        val p = profile
        val dt = clamp(dtIn, 0.001, 0.1)
        clock += dt
        val n = p.gears
        val popsOut = ArrayList<Double>()

        var a = aFwd
        var pedalTarget: Double? = null
        if (manual != null) {
            val vmaxMs = topSpeed(p) / 3.6
            a = manual.pedal * 6.5 * (1 - (v / vmaxMs).pow(2)) - manual.brake * 9 -
                (if (v > 0.2) 0.25 + 0.0008 * v * v else 0.0)
            pedalTarget = manual.pedal
        }

        // speed estimate
        v += a * dt
        if (wheelSpeed != null) {
            v += (wheelSpeed - v) * smooth(dt, 0.08); mode = "wheel"
        } else if (gpsSpeed != null) {
            v += (gpsSpeed - v) * smooth(dt, 0.8)
            if (gpsSpeed < 0.4 && abs(a) < 0.4) v *= 1 - smooth(dt, 0.25)
            mode = "gps"
        } else if (manual == null) {
            v *= 1 - smooth(dt, 25.0); mode = "accel"
        } else {
            mode = "manual"
        }
        v = max(0.0, v)
        val vk = v * 3.6

        // throttle / load
        val targetLoad = if (pedalTarget != null) pedalTarget
        else clamp((if (v > 1) 0.12 else 0.0) + max(0.0, a - 0.2) / sensitivity, 0.0, 1.0)
        load += (targetLoad - load) * smooth(dt, if (targetLoad > load) 0.07 else 0.22)

        if (targetLoadPrev > 0.5 && targetLoad < 0.15 && rpm > p.redline * 0.4 && p.pops > 0) {
            val count = Math.round(p.pops * (1 + Random.nextDouble() * 4)).toInt()
            var t = clock + 0.05
            repeat(count) {
                popQueue.add(PopTimer(t, 0.35 + Random.nextDouble() * 0.65 * p.pops))
                t += 0.05 + Random.nextDouble() * 0.1
            }
        }
        targetLoadPrev = targetLoad
        while (popQueue.isNotEmpty() && popQueue[0].t <= clock) popsOut.add(popQueue.removeAt(0).level)

        // gearbox
        var geared = vk / vRed(gear) * p.redline
        if (shiftT > 0) {
            shiftT -= dt
        } else if (n > 1) {
            val up = p.redline * (0.58 + 0.32 * load)
            val down = p.redline * (0.2 + 0.1 * load)
            if (geared > up && gear < n - 1) {
                gear++; shiftT = 0.3
            } else if (geared < down && gear > 0) {
                val after = vk / vRed(gear - 1) * p.redline
                if (after < p.redline * 0.85) {
                    gear--; shiftT = 0.3; blip = 0.1 * p.redline
                }
            }
            geared = vk / vRed(gear) * p.redline
        }
        val shifting = shiftT > 0.12

        // rpm
        var targetRpm: Double
        if (ignT >= 0 && ignT < 1.7) {
            ignT += dt
            val t = ignT
            targetRpm = when {
                t < 0.9 -> 210 + 40 * sin(t * 38)
                t < 1.15 -> p.idle * 1.8
                else -> p.idle * (1 + 0.5 * exp(-(t - 1.15) * 4))
            }
        } else {
            if (ignT >= 0) ignT += dt
            val launchBlend = clamp(1 - vk / (vRed(0) * 0.25), 0.0, 1.0)
            val launchRpm = p.idle + (p.redline * 0.58 - p.idle) * min(1.0, load * 1.3)
            targetRpm = max(p.idle, max(geared, launchRpm * launchBlend))
            if (pedalTarget != null && v < 0.5) targetRpm = max(targetRpm, p.idle + (p.redline * 0.7 - p.idle) * pedalTarget)
            if (blip > 1) { targetRpm += blip; blip *= exp(-dt / 0.15) }
        }
        targetRpm = min(targetRpm, p.redline * 1.02)

        var loadOut = if (shifting) load * 0.1 else load
        if (ignT > 1.7 && rpm > p.redline * 0.985 && load > 0.6) {
            limT = (limT + dt) % 0.11
            limiter = limT < 0.05
            if (limiter) { targetRpm = p.redline * 0.95; loadOut = 0.0 }
        } else {
            limT = 0.0; limiter = false
        }

        var tau = (if (targetRpm > rpm) p.inertia else p.inertia * 1.4) / (1 + load)
        if (ignT >= 0 && ignT < 1.7) tau = 0.05
        rpm += (targetRpm - rpm) * smooth(dt, tau)
        if (ignT < 0) rpm = 0.0

        return VState(on, rpm, if (on) loadOut else 0.0, vk, if (n > 1) gear + 1 else 0, shifting, limiter, mode, popsOut)
    }
}
