package com.evengine.app

import android.Manifest
import android.graphics.Paint
import android.os.Build
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.compose.setContent
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Checkbox
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Slider
import androidx.compose.material3.SliderDefaults
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.darkColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.nativeCanvas
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlin.math.abs
import kotlin.math.ceil
import kotlin.math.cos
import kotlin.math.min
import kotlin.math.roundToInt
import kotlin.math.sin

private val BG = Color(0xFF0A0C10)
private val PANEL = Color(0xFF12151C)
private val PANEL2 = Color(0xFF181C25)
private val LINE = Color(0xFF262B37)
private val MUTED = Color(0xFF8A93A6)
private val DANGER = Color(0xFFFF3B4E)
private val OK = Color(0xFF3DDC97)

private fun accent(cat: String) = when (cat) {
    "bike" -> Color(0xFFFF5A4F)
    "scifi" -> Color(0xFF21E6FF)
    else -> Color(0xFFFFB21F)
}

class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        Core.init(applicationContext)
        setContent {
            MaterialTheme(colorScheme = darkColorScheme(background = BG, surface = PANEL, primary = Color(0xFFFFB21F))) {
                App()
            }
        }
    }
}

@Composable
private fun App() {
    val ctx = LocalContext.current
    val s by Core.settings.collectAsState()
    val ui by Core.ui.collectAsState()
    val profile = Profiles.byId(s.profile)
    val acc = accent(profile.cat)

    val perms = rememberLauncherForActivityResult(ActivityResultContracts.RequestMultiplePermissions()) {
        Core.startFromUi(ctx) // start even if some were denied; features degrade gracefully
    }
    fun requestAndStart() {
        val need = ArrayList<String>()
        need += Manifest.permission.ACCESS_FINE_LOCATION
        if (Build.VERSION.SDK_INT >= 31) { need += Manifest.permission.BLUETOOTH_SCAN; need += Manifest.permission.BLUETOOTH_CONNECT }
        if (Build.VERSION.SDK_INT >= 33) need += Manifest.permission.POST_NOTIFICATIONS
        perms.launch(need.toTypedArray())
    }

    Box(Modifier.fillMaxSize().background(BG)) {
        LazyColumn(
            Modifier.fillMaxSize().statusBarsPadding(),
            contentPadding = androidx.compose.foundation.layout.PaddingValues(start = 16.dp, end = 16.dp, bottom = 110.dp),
            verticalArrangement = Arrangement.spacedBy(14.dp),
        ) {
            item { Header(ui, acc) }
            item { Hero(ui, s, profile, acc) }
            item { Picker(s, acc) }
            item { SourceCard(s, ui, acc) }
            item { SoundCard(s) }
            item {
                Text(
                    "Sounds are synthesized live, not recorded. Vehicle data v${Profiles.version}.",
                    color = MUTED, fontSize = 12.sp, textAlign = TextAlign.Center, modifier = Modifier.fillMaxWidth(),
                )
            }
        }

        Row(
            Modifier.align(Alignment.BottomCenter).fillMaxWidth().background(BG).navigationBarsPadding().padding(16.dp),
            horizontalArrangement = Arrangement.spacedBy(10.dp),
        ) {
            OutlinedButton(
                onClick = { Core.startPreview(ctx) }, enabled = !ui.previewing,
                modifier = Modifier.weight(1f).height(52.dp),
            ) { Text(if (ui.previewing) "Previewing…" else "Rev preview") }
            Button(
                onClick = { if (ui.running) Core.stopFromUi(ctx) else requestAndStart() },
                colors = ButtonDefaults.buttonColors(containerColor = if (ui.running) DANGER else acc, contentColor = if (ui.running) Color.White else Color(0xFF1A1203)),
                modifier = Modifier.weight(1.6f).height(52.dp),
            ) { Text(if (ui.running) "Stop engine" else "Start engine", fontWeight = FontWeight.Bold) }
        }
    }

    if (ui.calState == CalState.HOLD || ui.calState == CalState.ACCEL) {
        AlertDialog(
            onDismissRequest = { Core.hub.cancelCalibration() },
            title = { Text(if (ui.calState == CalState.HOLD) "Step 1 of 2 · Hold still" else "Step 2 of 2 · Accelerate forward") },
            text = {
                Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
                    Text(ui.calMsg, color = MUTED)
                    LinearProgressIndicator(progress = { ui.calProgress.toFloat() }, modifier = Modifier.fillMaxWidth(), color = acc)
                }
            },
            confirmButton = { TextButton(onClick = { Core.hub.cancelCalibration() }) { Text("Cancel") } },
        )
    }
}

@Composable
private fun Chip(text: String, ok: Boolean = false) {
    Text(
        text, fontSize = 12.sp, color = if (ok) OK else MUTED,
        modifier = Modifier.clip(RoundedCornerShape(99.dp)).background(PANEL).border(1.dp, LINE, RoundedCornerShape(99.dp)).padding(horizontal = 10.dp, vertical = 3.dp),
    )
}

@Composable
private fun Header(ui: UiState, acc: Color) {
    Row(Modifier.fillMaxWidth().padding(top = 8.dp), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
        Row {
            Text("Ghost", fontWeight = FontWeight.SemiBold, fontSize = 18.sp, color = Color.White)
            Text("Torque", fontWeight = FontWeight.ExtraBold, fontSize = 18.sp, color = acc)
        }
        Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
            Chip(ui.sensorLabel.ifEmpty { "–" }, ui.sensorOk)
            if (ui.running) {
                val mode = when (ui.speedMode) {
                    "gps" -> "GPS speed"
                    "wheel" -> "Wheel speed"
                    "accel" -> "Accel only"
                    else -> "Simulated"
                }
                Chip(mode, ui.speedMode != "accel")
            }
        }
    }
}

@Composable
private fun Hero(ui: UiState, s: Settings, p: Profile, acc: Color) {
    Column(horizontalAlignment = Alignment.CenterHorizontally) {
        Box(Modifier.fillMaxWidth().aspectRatio(1.12f)) {
            Dial(ui.rpm, p.redline, acc, ui.limiter, ui.running, Modifier.fillMaxSize())
            Column(Modifier.align(Alignment.Center).padding(top = 70.dp), horizontalAlignment = Alignment.CenterHorizontally) {
                val speed = if (s.mph) ui.speedKmh * 0.621371 else ui.speedKmh
                Row(verticalAlignment = Alignment.Bottom) {
                    Text("${speed.roundToInt()}", fontSize = 60.sp, fontWeight = FontWeight.Bold, fontFamily = FontFamily.Monospace, color = Color.White)
                    Text(if (s.mph) " mph" else " km/h", color = MUTED, fontSize = 13.sp, modifier = Modifier.padding(bottom = 10.dp))
                }
                val g = if (!ui.running) "–" else if (ui.gear > 0) "${ui.gear}" else if (ui.gearCount > 1) "N" else "EV"
                Text(
                    "$g · ${ui.rpm.roundToInt()} rpm", color = acc, fontFamily = FontFamily.Monospace, fontWeight = FontWeight.Bold,
                    modifier = Modifier.clip(RoundedCornerShape(10.dp)).background(PANEL).border(1.dp, LINE, RoundedCornerShape(10.dp)).padding(horizontal = 12.dp, vertical = 3.dp),
                )
            }
        }
        Text(p.brand.uppercase(), color = MUTED, fontSize = 12.sp, letterSpacing = 2.sp)
        Text(p.name, fontSize = 24.sp, fontWeight = FontWeight.SemiBold, color = Color.White)
        Text(p.spec, color = MUTED, fontSize = 13.sp)
    }
}

@Composable
private fun Dial(rpm: Double, redline: Double, acc: Color, limiter: Boolean, on: Boolean, modifier: Modifier) {
    Canvas(modifier) {
        val step = if (redline > 12000) 2000.0 else 1000.0
        val max = ceil(redline / step) * step
        val r = min(size.width * 0.46f, size.height * 0.6f)
        val cx = size.width / 2
        val cy = r + size.height * 0.08f
        val stroke = r * 0.07f
        val tl = Offset(cx - r, cy - r)
        val sz = Size(r * 2, r * 2)
        fun frac(v: Double) = (v / max).coerceIn(0.0, 1.0).toFloat()
        drawArc(LINE, 150f, 240f, false, tl, sz, style = Stroke(stroke, cap = StrokeCap.Round))
        drawArc(DANGER.copy(alpha = 0.55f), 150f + 240f * frac(redline * 0.9), 240f * (frac(redline) - frac(redline * 0.9)), false, tl, sz, style = Stroke(stroke, cap = StrokeCap.Round))
        if (rpm > 20) {
            drawArc(if (limiter || rpm > redline * 0.9) DANGER else acc, 150f, 240f * frac(rpm), false, tl, sz, style = Stroke(stroke, cap = StrokeCap.Round))
        }
        val paint = Paint().apply { color = 0xFF8A93A6.toInt(); textSize = r * 0.085f; textAlign = Paint.Align.CENTER; isAntiAlias = true; isFakeBoldText = true }
        var v = 0.0
        while (v <= max + 1) {
            val a = Math.toRadians(150.0 + 240.0 * v / max)
            val ca = cos(a).toFloat(); val sa = sin(a).toFloat()
            drawLine(MUTED, Offset(cx + ca * r * 0.86f, cy + sa * r * 0.86f), Offset(cx + ca * r * 0.77f, cy + sa * r * 0.77f), 3f)
            drawContext.canvas.nativeCanvas.drawText("${(v / 1000).roundToInt()}", cx + ca * r * 0.66f, cy + sa * r * 0.66f + paint.textSize / 3, paint)
            v += step
        }
        val a = Math.toRadians(150.0 + 240.0 * frac(rpm))
        val ca = cos(a).toFloat(); val sa = sin(a).toFloat()
        drawLine(if (on) Color.White else MUTED, Offset(cx + ca * r * 0.28f, cy + sa * r * 0.28f), Offset(cx + ca * r * 0.74f, cy + sa * r * 0.74f), 6f, StrokeCap.Round)
        drawCircle(if (on) acc else LINE, r * 0.05f, Offset(cx, cy))
    }
}

@Composable
private fun Card(title: String? = null, content: @Composable () -> Unit) {
    Column(Modifier.fillMaxWidth().clip(RoundedCornerShape(16.dp)).background(PANEL).border(1.dp, LINE, RoundedCornerShape(16.dp)).padding(14.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
        if (title != null) Text(title.uppercase(), color = MUTED, fontSize = 12.sp, letterSpacing = 2.sp, fontWeight = FontWeight.SemiBold)
        content()
    }
}

@Composable
private fun Seg(options: List<Pair<String, String>>, selected: String, acc: Color, onPick: (String) -> Unit) {
    Row(Modifier.fillMaxWidth().clip(RoundedCornerShape(12.dp)).background(PANEL2).border(1.dp, LINE, RoundedCornerShape(12.dp)).padding(3.dp), horizontalArrangement = Arrangement.spacedBy(3.dp)) {
        for ((id, label) in options) {
            val on = id == selected
            Text(
                label, textAlign = TextAlign.Center, fontWeight = FontWeight.SemiBold, fontSize = 12.sp, maxLines = 1,
                color = if (on) Color(0xFF1A1203) else MUTED,
                modifier = Modifier.weight(1f).clip(RoundedCornerShape(9.dp)).background(if (on) acc else Color.Transparent).clickable { onPick(id) }.padding(vertical = 10.dp),
            )
        }
    }
}

@Composable
private fun Picker(s: Settings, acc: Color) {
    var query by remember { mutableStateOf("") }
    Card {
        Seg(listOf("all" to "All", "car" to "Cars", "bike" to "Bikes", "classic" to "Classic", "fun" to "Fun", "scifi" to "Sci-Fi"), s.cat, acc) { c -> Core.update { it.copy(cat = c) } }
        OutlinedTextField(
            value = query, onValueChange = { query = it }, singleLine = true, modifier = Modifier.fillMaxWidth(),
            placeholder = { Text("Search: Ducati, V8, boxer, Tron…") },
        )
        val q = query.trim().lowercase()
        val list = Profiles.list.filter { p ->
            (s.cat == "all" || p.cat == s.cat || p.tag == s.cat) && (q.isEmpty() || "${p.brand} ${p.name} ${p.spec}".lowercase().contains(q))
        }
        if (list.isEmpty()) Text("No match. Try “V8”, “Honda” or “Tron”.", color = MUTED)
        for (row in list.chunked(2)) {
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                for (p in row) {
                    val sel = p.id == s.profile
                    Column(
                        Modifier.weight(1f).clip(RoundedCornerShape(12.dp)).background(PANEL2)
                            .border(BorderStroke(if (sel) 2.dp else 1.dp, if (sel) accent(p.cat) else LINE), RoundedCornerShape(12.dp))
                            .clickable { Core.update { it.copy(profile = p.id) } }.padding(10.dp),
                    ) {
                        Text(p.brand.uppercase(), color = accent(p.cat), fontSize = 10.sp, letterSpacing = 1.5.sp)
                        Text(p.name, color = Color.White, fontWeight = FontWeight.SemiBold, fontSize = 14.sp)
                        Text(p.spec, color = MUTED, fontSize = 11.sp)
                    }
                }
                if (row.size == 1) Box(Modifier.weight(1f))
            }
        }
    }
}

@Composable
private fun SourceCard(s: Settings, ui: UiState, acc: Color) {
    val ctx = LocalContext.current
    Card("Motion source") {
        Seg(listOf("phone" to "Phone", "ble" to "ESP32", "manual" to "Manual"), s.source, acc) { src -> Core.update { it.copy(source = src) } }
        when (s.source) {
            "phone" -> Text("Mount the phone rigidly (any angle), then calibrate so it learns which way is forward.", color = MUTED, fontSize = 14.sp)
            "ble" -> {
                Text(
                    "Power the ESP32 sensor. The app finds it automatically (name EV-Engine-Motion), connects, and reconnects whenever the bike is switched on. No Bluetooth settings pairing is needed.",
                    color = MUTED, fontSize = 14.sp,
                )
                OutlinedButton(onClick = { Core.restartSources(); Core.ensureSensors() }) { Text("Scan / reconnect") }
            }
            else -> {
                var pedal by remember { mutableFloatStateOf(0f) }
                Text("Test without sensors.", color = MUTED, fontSize = 14.sp)
                Text("Throttle", color = MUTED, fontSize = 13.sp)
                Slider(
                    value = pedal, onValueChange = { pedal = it; Core.manualPedal = it.toDouble() },
                    onValueChangeFinished = { pedal = 0f; Core.manualPedal = 0.0 },
                    colors = SliderDefaults.colors(thumbColor = acc, activeTrackColor = acc),
                )
                Box(
                    Modifier.fillMaxWidth().clip(RoundedCornerShape(12.dp)).background(PANEL2).border(1.dp, LINE, RoundedCornerShape(12.dp)).padding(16.dp)
                        .pointerInput(Unit) {
                            detectTapGestures(onPress = { Core.manualBrake = 1.0; tryAwaitRelease(); Core.manualBrake = 0.0 })
                        },
                    contentAlignment = Alignment.Center,
                ) { Text("Hold to brake", fontWeight = FontWeight.SemiBold) }
            }
        }

        if (s.source != "manual") {
            val frac = (ui.aFwd / 6.0).coerceIn(-1.0, 1.0).toFloat()
            Box(Modifier.fillMaxWidth().height(28.dp).clip(RoundedCornerShape(9.dp)).background(PANEL2).border(1.dp, LINE, RoundedCornerShape(9.dp))) {
                Canvas(Modifier.fillMaxSize()) {
                    val mid = size.width / 2
                    drawRect(acc.copy(alpha = 0.85f), Offset(if (frac >= 0) mid else mid + frac * mid, 0f), Size(abs(frac) * mid, size.height))
                    drawLine(LINE, Offset(mid, 0f), Offset(mid, size.height), 2f)
                }
                Text(if (ui.calibrated) "${if (ui.aFwd >= 0) "+" else ""}${"%.1f".format(ui.aFwd)} m/s²" else "Calibrate to see acceleration", Modifier.align(Alignment.Center), fontSize = 12.sp, fontFamily = FontFamily.Monospace, color = Color.White)
            }
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                OutlinedButton(onClick = { Core.startCalibration() }) { Text("Calibrate") }
                Checkbox(checked = s.gps, onCheckedChange = { c -> Core.update { it.copy(gps = c) } })
                Text("GPS speed", color = MUTED, fontSize = 13.sp)
                Checkbox(checked = s.flip, onCheckedChange = { c -> Core.update { it.copy(flip = c) } })
                Text("Reverse", color = MUTED, fontSize = 13.sp)
            }
            Text(
                if (ui.calibrated) ui.calMsg.ifEmpty { "Calibrated" } else ui.calMsg.ifEmpty { "Not calibrated: tap Calibrate once it is mounted." },
                color = MUTED, fontSize = 13.sp,
            )
            if (ui.warn.isNotEmpty()) {
                Text(ui.warn, color = Color.White, fontSize = 13.sp, modifier = Modifier.fillMaxWidth().clip(RoundedCornerShape(10.dp)).background(DANGER.copy(alpha = 0.16f)).padding(10.dp))
            }
            if (s.source == "ble") {
                Text("Connection log", color = MUTED, fontSize = 12.sp, letterSpacing = 1.5.sp)
                Text(
                    ui.log.takeLast(12).joinToString("\n").ifEmpty { "No events yet." },
                    fontFamily = FontFamily.Monospace, fontSize = 11.sp, color = Color.White,
                    modifier = Modifier.fillMaxWidth().clip(RoundedCornerShape(10.dp)).background(PANEL2).padding(10.dp),
                )
            }
        }
    }
}

@Composable
private fun SliderRow(label: String, value: Float, range: ClosedFloatingPointRange<Float>, onChange: (Float) -> Unit) {
    Column {
        Text(label, color = MUTED, fontSize = 13.sp)
        Slider(value = value, onValueChange = onChange, valueRange = range)
    }
}

@Composable
private fun SoundCard(s: Settings) {
    Card("Sound") {
        SliderRow("Volume", s.volume.toFloat(), 0f..100f) { v -> Core.update { it.copy(volume = v.roundToInt()) } }
        SliderRow("Throttle sensitivity", s.sens, 1f..10f) { v -> Core.update { it.copy(sens = v) } }
        SliderRow("Brightness", s.bright.toFloat(), -100f..100f) { v -> Core.update { it.copy(bright = v.roundToInt()) } }
        SliderRow("Exhaust boom", s.boom, -6f..12f) { v -> Core.update { it.copy(boom = v) } }
        SliderRow("Grit", s.grit.toFloat(), -100f..100f) { v -> Core.update { it.copy(grit = v.roundToInt()) } }
        OutlinedTextField(
            value = if (s.topSpeed > 0) s.topSpeed.toString() else "",
            onValueChange = { t -> Core.update { it.copy(topSpeed = t.filter(Char::isDigit).take(3).toIntOrNull() ?: 0) } },
            label = { Text("Your top speed (km/h), blank = engine default") }, singleLine = true, modifier = Modifier.fillMaxWidth(),
        )
        Row(verticalAlignment = Alignment.CenterVertically) {
            Checkbox(checked = s.mph, onCheckedChange = { c -> Core.update { it.copy(mph = c) } })
            Text("mph", color = MUTED)
        }
    }
}
