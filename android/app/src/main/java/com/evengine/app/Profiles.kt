package com.evengine.app

import android.content.Context
import org.json.JSONArray
import org.json.JSONObject

/** Sci-fi (harmonic stack) parameters. */
class Electric(
    val f0Min: Double, val f0Max: Double, val curve: Double,
    val h: DoubleArray, val spread: Double,
    val tremHz: Double, val tremDepth: Double,
    val buzzHz: Double, val buzzDepth: Double,
    val whoosh: Double,
)

/** One vehicle sound recipe. Loaded from assets/profiles.json (exported from the website's profiles.js). */
class Profile(
    val id: String, val cat: String, val tag: String, val brand: String, val name: String, val spec: String,
    val electric: Boolean, val stroke: Int,
    val fire: DoubleArray, val amps: DoubleArray,
    val w: Double, val sharp: Double, val rough: Double, val noise: Double, val drive: Double,
    val lpBase: Double, val lpRange: Double,
    val resF: Double, val resQ: Double, val resGain: Double,
    val whineRatio: Double, val whineLevel: Double,
    val pops: Double, val inertia: Double,
    val idle: Double, val redline: Double, val vmax: Double, val gears: Int,
    val el: Electric?,
)

object Profiles {
    var version: String = "?"
        private set
    var list: List<Profile> = emptyList()
        private set

    fun load(ctx: Context) {
        if (list.isNotEmpty()) return
        val text = ctx.assets.open("profiles.json").bufferedReader().use { it.readText() }
        val root = JSONObject(text)
        version = root.optString("version", "?")
        val arr = root.getJSONArray("profiles")
        list = (0 until arr.length()).map { parse(arr.getJSONObject(it)) }
    }

    fun byId(id: String): Profile = list.firstOrNull { it.id == id } ?: list.first()

    private fun JSONArray?.doubles(): DoubleArray =
        if (this == null) DoubleArray(0) else DoubleArray(length()) { getDouble(it) }

    private fun parse(o: JSONObject): Profile {
        val lp = o.getJSONArray("lp")
        val res = o.getJSONObject("res")
        val whine = o.optJSONObject("whine")
        val el = o.optJSONObject("el")?.let { e ->
            val f0 = e.getJSONArray("f0")
            val trem = e.getJSONArray("trem")
            val buzz = e.getJSONArray("buzz")
            Electric(
                f0.getDouble(0), f0.getDouble(1), e.getDouble("curve"),
                e.getJSONArray("h").doubles(), e.getDouble("spread"),
                trem.getDouble(0), trem.getDouble(1), buzz.getDouble(0), buzz.getDouble(1),
                e.getDouble("whoosh"),
            )
        }
        return Profile(
            id = o.getString("id"), cat = o.getString("cat"), tag = o.optString("tag", ""), brand = o.getString("brand"),
            name = o.getString("name"), spec = o.getString("spec"),
            electric = o.getString("kind") == "electric", stroke = o.optInt("stroke", 4),
            fire = o.optJSONArray("fireN").doubles(), amps = o.optJSONArray("ampsN").doubles(),
            w = o.optDouble("w", 0.1), sharp = o.optDouble("sharp", 0.4), rough = o.optDouble("rough", 0.05),
            noise = o.optDouble("noise", 0.3), drive = o.optDouble("drive", 2.0),
            lpBase = lp.getDouble(0), lpRange = lp.getDouble(1),
            resF = res.getDouble("f"), resQ = res.getDouble("q"), resGain = res.getDouble("gain"),
            whineRatio = whine?.optDouble("ratio", 0.0) ?: 0.0, whineLevel = whine?.optDouble("level", 0.0) ?: 0.0,
            pops = o.optDouble("pops", 0.0), inertia = o.optDouble("inertia", 0.14),
            idle = o.getDouble("idle"), redline = o.getDouble("redline"), vmax = o.getDouble("vmax"),
            gears = o.getInt("gears"), el = el,
        )
    }
}
