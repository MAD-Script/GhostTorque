package com.evengine.app

import android.media.AudioAttributes
import android.media.AudioFormat
import android.media.AudioTrack
import android.os.Process
import java.util.concurrent.ConcurrentLinkedQueue
import kotlin.math.PI
import kotlin.math.abs
import kotlin.math.cos
import kotlin.math.exp
import kotlin.math.max
import kotlin.math.min
import kotlin.math.pow
import kotlin.math.sin
import kotlin.math.sqrt
import kotlin.math.tanh
import kotlin.random.Random

/** RBJ cookbook biquad. */
class Biquad {
    private var b0 = 1.0; private var b1 = 0.0; private var b2 = 0.0
    private var a1 = 0.0; private var a2 = 0.0
    private var z1 = 0.0; private var z2 = 0.0

    fun process(x: Double): Double {
        val y = b0 * x + z1
        z1 = b1 * x - a1 * y + z2
        z2 = b2 * x - a2 * y
        return y
    }

    private fun set(nb0: Double, nb1: Double, nb2: Double, na0: Double, na1: Double, na2: Double) {
        b0 = nb0 / na0; b1 = nb1 / na0; b2 = nb2 / na0; a1 = na1 / na0; a2 = na2 / na0
    }

    fun highpass(fs: Double, f: Double, q: Double) {
        val w = 2 * PI * f / fs; val c = cos(w); val al = sin(w) / (2 * q)
        set((1 + c) / 2, -(1 + c), (1 + c) / 2, 1 + al, -2 * c, 1 - al)
    }

    fun lowpass(fs: Double, f: Double, q: Double) {
        val w = 2 * PI * f / fs; val c = cos(w); val al = sin(w) / (2 * q)
        set((1 - c) / 2, 1 - c, (1 - c) / 2, 1 + al, -2 * c, 1 - al)
    }

    fun bandpass(fs: Double, f: Double, q: Double) {
        val w = 2 * PI * f / fs; val c = cos(w); val al = sin(w) / (2 * q)
        set(al, 0.0, -al, 1 + al, -2 * c, 1 - al)
    }

    fun peaking(fs: Double, f: Double, q: Double, gainDb: Double) {
        val a = 10.0.pow(gainDb / 40); val w = 2 * PI * f / fs; val c = cos(w); val al = sin(w) / (2 * q)
        set(1 + al * a, -2 * c, 1 - al * a, 1 + al / a, -2 * c, 1 - al / a)
    }
}

/**
 * Real-time engine synthesizer. This is a direct port of the website's AudioWorklet:
 * exhaust-pulse train per cylinder (or a harmonic stack for sci-fi) -> high-pass -> exhaust
 * resonance -> low-pass that opens with rpm/load -> pops -> master gain -> soft clip.
 *
 * Runs on its own high-priority thread feeding a low-latency float AudioTrack.
 */
class EngineSynth {
    companion object {
        const val FS = 48000
        private const val BLOCK = 128
        private const val TWO_PI = 2 * PI
    }

    // Controls (written from other threads)
    @Volatile var rpmT = 0.0
    @Volatile var loadT = 0.0
    @Volatile var on = false
    @Volatile var volume = 0.8
    @Volatile var bright = 1.0
    @Volatile var boom = 0.0
    @Volatile var grit = 1.0
    @Volatile private var pending: Profile? = null

    private class PopEv(val level: Double) {
        var t = 0.0
        var thumpPh = 0.0
        val bp = Biquad().also { it.bandpass(FS.toDouble(), 450 + Random.nextDouble() * 1100, 0.7) }
    }

    private val popQueue = ConcurrentLinkedQueue<PopEv>()
    private val activePops = ArrayList<PopEv>()

    // Render state (render thread only)
    private var p: Profile? = null
    private var rpm = 0.0
    private var load = 0.0
    private var gain = 0.0
    private var cutS = 1000.0
    private var phase = 0.0
    private val last = DoubleArray(16)
    private val jit = DoubleArray(16)
    private val amp = DoubleArray(16)
    private val fire = DoubleArray(16)
    private var nCyl = 0
    private var nlp = 0.0
    private var nlp2 = 0.0
    private var dc = 0.0
    private var whinePh = 0.0
    private var trPh = 0.0
    private var bzPh = 0.0
    private val ph = DoubleArray(16)
    private val det = DoubleArray(16)
    private var norm = 1.0
    private val hp = Biquad().also { it.highpass(FS.toDouble(), 32.0, 0.707) }
    private val res = Biquad()
    private val lp = Biquad()

    private var thread: Thread? = null
    @Volatile private var running = false

    fun setProfile(pr: Profile) { pending = pr }
    fun pop(level: Double) { popQueue.add(PopEv(level)) }

    @Synchronized
    fun start() {
        if (running) return
        running = true
        thread = Thread({ loop() }, "EngineSynth").also { it.start() }
    }

    @Synchronized
    fun stop() {
        running = false
        thread?.join(1000)
        thread = null
    }

    private fun loop() {
        Process.setThreadPriority(Process.THREAD_PRIORITY_URGENT_AUDIO)
        val minBuf = AudioTrack.getMinBufferSize(FS, AudioFormat.CHANNEL_OUT_MONO, AudioFormat.ENCODING_PCM_FLOAT)
        val track = AudioTrack.Builder()
            .setAudioAttributes(
                AudioAttributes.Builder()
                    .setUsage(AudioAttributes.USAGE_MEDIA)
                    .setContentType(AudioAttributes.CONTENT_TYPE_MUSIC)
                    .build(),
            )
            .setAudioFormat(
                AudioFormat.Builder()
                    .setEncoding(AudioFormat.ENCODING_PCM_FLOAT)
                    .setSampleRate(FS)
                    .setChannelMask(AudioFormat.CHANNEL_OUT_MONO)
                    .build(),
            )
            .setBufferSizeInBytes(max(minBuf, BLOCK * 4 * 4))
            .setPerformanceMode(AudioTrack.PERFORMANCE_MODE_LOW_LATENCY)
            .setTransferMode(AudioTrack.MODE_STREAM)
            .build()
        val buf = FloatArray(BLOCK)
        track.play()
        try {
            while (running) {
                render(buf, BLOCK)
                track.write(buf, 0, BLOCK, AudioTrack.WRITE_BLOCKING)
            }
        } finally {
            track.stop()
            track.release()
        }
    }

    // ───────────────────────────── DSP ─────────────────────────────

    private fun pulse(x: Double, invW: Double, sharp: Double): Double {
        val u = x * invW
        var a = u * 12.5
        a = if (a > 1) 1.0 else a * a * (3 - 2 * a)
        val v = 1 - u
        val v2 = v * v
        return a * v2 * (1 - sharp + sharp * v2)
    }

    private fun applyProfile(c: Profile) {
        p = c
        if (!c.electric) {
            val n = min(c.fire.size, 16)
            nCyl = n
            for (k in 0 until n) {
                fire[k] = c.fire[k]; amp[k] = c.amps[k]; jit[k] = 1.0; last[k] = 1.0
            }
            // Normalise loudness from one clean cycle (same as the web version).
            val m = 2048
            val invW = 1 / c.w
            var sum = 0.0
            var sum2 = 0.0
            for (i in 0 until m) {
                val phv = i.toDouble() / m
                var s = 0.0
                for (k in 0 until n) {
                    var x = phv - fire[k]
                    if (x < 0) x += 1.0
                    if (x < c.w) s += amp[k] * pulse(x, invW, c.sharp)
                }
                sum += s; sum2 += s * s
            }
            val mean = sum / m
            norm = 0.3 / sqrt(max(1e-9, sum2 / m - mean * mean))
        } else {
            val el = c.el!!
            val hn = min(el.h.size, 16)
            var e = 0.0
            for (h in 0 until hn) {
                det[h] = (Random.nextDouble() * 2 - 1) * el.spread
                e += el.h[h] * el.h[h]
            }
            norm = 0.3 / sqrt(e / 2)
        }
    }

    private fun render(out: FloatArray, n: Int) {
        pending?.let { applyProfile(it); pending = null }
        val c = p
        val dt = n.toDouble() / FS
        rpm += (rpmT - rpm) * (1 - exp(-dt / 0.022))
        load += (loadT - load) * (1 - exp(-dt / 0.04))
        if (c == null) { out.fill(0f); return }

        // slow-moving filters, updated once per block
        val rpmN = min(1.2, rpm / c.redline)
        val open = 0.35 * rpmN + 0.65 * load * (0.35 + 0.65 * rpmN)
        val cutoff = min(17000.0, (c.lpBase + c.lpRange * open) * bright)
        cutS += (cutoff - cutS) * (1 - exp(-dt / 0.05))
        lp.lowpass(FS.toDouble(), cutS, 0.8)
        res.peaking(FS.toDouble(), c.resF, c.resQ, c.resGain + boom)

        if (c.electric) renderElectric(out, n, c) else renderEngine(out, n, c)

        // gain ramp, filters, pops, soft clip
        val gTarget = if (on) volume * volume * 1.25 * (0.6 + 0.4 * load) else 0.0
        val g0 = gain
        gain += (gTarget - gain) * (1 - exp(-dt / (if (on) 0.05 else 0.15)))
        var queued = popQueue.poll()
        while (queued != null) {
            if (activePops.size < 8) activePops.add(queued)
            queued = popQueue.poll()
        }
        for (i in 0 until n) {
            var y = lp.process(res.process(hp.process(out[i].toDouble())))
            if (activePops.isNotEmpty()) y += popSample()
            val g = g0 + (gain - g0) * (i + 1) / n
            val o = tanh(y * g * 0.9)
            out[i] = if (o.isNaN()) 0f else o.toFloat()
        }
    }

    private fun popSample(): Double {
        var s = 0.0
        val iter = activePops.iterator()
        while (iter.hasNext()) {
            val e = iter.next()
            val env = exp(-e.t / 0.03)
            val nz = Random.nextDouble() * 2 - 1
            s += e.bp.process(nz) * env * 0.9 * e.level * 3.0
            val f = 45 + 105 * exp(-e.t / 0.04)
            e.thumpPh += TWO_PI * f / FS
            s += sin(e.thumpPh) * exp(-e.t / 0.05) * 0.55 * e.level
            e.t += 1.0 / FS
            if (e.t > 0.2) iter.remove()
        }
        return s
    }

    private fun renderEngine(out: FloatArray, n: Int, c: Profile) {
        val cycleRevs = if (c.stroke == 4) 2.0 else 1.0
        val dPhase = rpm / 60.0 / cycleRevs / FS
        val w = c.w
        val invW = 1 / w
        val rpmN = min(1.2, rpm / c.redline)
        val noiseAmt = c.noise * (0.25 + 0.75 * load)
        val mech = 0.012 + 0.05 * rpmN
        val drive = c.drive * grit * (0.6 + 0.8 * load)
        val level = 0.25 + 0.75 * load
        val whineLevel = if (c.whineLevel > 0) c.whineLevel * (0.3 + 0.7 * load) * min(1.0, rpmN * 1.5) else 0.0
        val whineInc = TWO_PI * (rpm / 60) * c.whineRatio / FS
        val idle = if (rpm < 1) 0.0 else 1.0
        for (i in 0 until n) {
            phase += dPhase
            if (phase >= 1) phase -= 1
            var s = 0.0
            for (k in 0 until nCyl) {
                var x = phase - fire[k]
                if (x < 0) x += 1.0
                if (x < last[k]) jit[k] = 1 + (Random.nextDouble() * 2 - 1) * c.rough
                last[k] = x
                if (x < w) s += amp[k] * jit[k] * pulse(x, invW, c.sharp)
            }
            s *= norm
            val nz = Random.nextDouble() * 2 - 1
            nlp += 0.35 * (nz - nlp)
            nlp2 += 0.06 * (nz - nlp2)
            s += noiseAmt * nlp * abs(s) * 1.6
            s += mech * nlp2 * 0.9 * idle
            if (whineLevel > 0) {
                whinePh += whineInc
                if (whinePh > TWO_PI) whinePh -= TWO_PI
                s += whineLevel * (sin(whinePh) + 0.35 * sin(whinePh * 2))
            }
            dc += 0.002 * (s - dc)
            out[i] = (tanh(drive * (s - dc)) * level * 0.85).toFloat()
        }
    }

    private fun renderElectric(out: FloatArray, n: Int, c: Profile) {
        val el = c.el!!
        val hn = min(el.h.size, 16)
        val rpmN = min(1.2, rpm / c.redline)
        val f0 = el.f0Min + (el.f0Max - el.f0Min) * rpmN.pow(el.curve)
        val drive = c.drive * grit * (0.7 + 0.5 * load)
        val level = (0.5 + 0.5 * load) * (0.45 + 0.55 * min(1.0, rpmN * 1.4))
        val trInc = TWO_PI * el.tremHz / FS
        val bzInc = TWO_PI * el.buzzHz / FS
        val whoosh = el.whoosh * (0.2 + 0.8 * rpmN) * (0.45 + 0.55 * load)
        val incs = DoubleArray(hn) { TWO_PI * f0 * (it + 1) * (1 + det[it]) / FS }
        for (i in 0 until n) {
            var s = 0.0
            for (h in 0 until hn) {
                var pp = ph[h] + incs[h]
                if (pp > TWO_PI) pp -= TWO_PI
                ph[h] = pp
                s += el.h[h] * sin(pp)
            }
            s *= norm
            if (el.tremDepth > 0) {
                trPh += trInc
                if (trPh > TWO_PI) trPh -= TWO_PI
                s *= 1 + el.tremDepth * sin(trPh)
            }
            if (el.buzzDepth > 0) {
                bzPh += bzInc
                if (bzPh > TWO_PI) bzPh -= TWO_PI
                s *= 1 - el.buzzDepth + el.buzzDepth * tanh(4 * sin(bzPh))
            }
            val nz = Random.nextDouble() * 2 - 1
            nlp += 0.12 * (nz - nlp)
            s += whoosh * nlp * 0.9
            dc += 0.002 * (s - dc)
            out[i] = (tanh(drive * (s - dc)) * level * 0.85).toFloat()
        }
    }
}
