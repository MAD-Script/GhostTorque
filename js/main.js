import { PROFILES, CATEGORIES, ACCENTS, byId } from './profiles.js';
import { AudioEngine } from './engine.js';
import { Vehicle } from './vehicle.js';
import { SensorHub, PhoneSource } from './sensors.js';
import { BleSource, bleSupported } from './ble.js';
import { drawDial } from './ui.js';

const $ = (s) => document.querySelector(s);
const SETTINGS_KEY = 'evengine.settings.v1';
const isTouchPhone = /Android|iPhone|iPad|iPod/i.test(navigator.userAgent);

// ───────────────────────────── settings ─────────────────────────────
const defaults = {
  profile: 'mustang-gt', source: isTouchPhone ? 'phone' : 'manual', gps: true, flip: false,
  volume: 80, sens: 6, bright: 0, boom: 0, grit: 0, mph: false, cat: 'all',
};
let settings = { ...defaults };
try { Object.assign(settings, JSON.parse(localStorage.getItem(SETTINGS_KEY) || '{}')); } catch (_) { /* ignore */ }
const save = () => { try { localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings)); } catch (_) { /* ignore */ } };

// ───────────────────────────── core objects ─────────────────────────────
const engine = new AudioEngine();
const vehicle = new Vehicle();
const hub = new SensorHub();
let running = false;
let bleState = 'off';
let wakeLock = null;
let preview = null;
window.__ev = { engine, vehicle, hub, get settings() { return settings; } }; // handy for debugging

// ───────────────────────────── helpers ─────────────────────────────
let toastTimer;
function toast(msg, ms = 3600) {
  const t = $('#toast');
  t.textContent = msg;
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.hidden = true; }, ms);
}

async function requestWake() {
  try { if ('wakeLock' in navigator) wakeLock = await navigator.wakeLock.request('screen'); } catch (_) { /* ignore */ }
}
function releaseWake() {
  try { if (wakeLock) wakeLock.release(); } catch (_) { /* ignore */ }
  wakeLock = null;
}
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && running) requestWake();
});

// ───────────────────────────── vehicle picker ─────────────────────────────
function applyTweaks() {
  vehicle.sensitivity = 7.5 - 0.6 * settings.sens;
  engine.setTweak({
    volume: settings.volume / 100,
    bright: 2 ** (settings.bright / 100),
    boom: settings.boom,
    grit: 2 ** (settings.grit / 100),
  });
}

function selectProfile(id) {
  const p = byId(id);
  settings.profile = p.id;
  save();
  vehicle.setProfile(p);
  engine.setProfile(p);
  document.documentElement.style.setProperty('--accent', ACCENTS[p.cat]);
  $('#vBrand').textContent = p.brand;
  $('#vName').textContent = p.name;
  $('#vSpec').textContent = p.spec;
  document.querySelectorAll('.v').forEach((el) => el.setAttribute('aria-pressed', String(el.dataset.id === p.id)));
}

function renderTabs() {
  const tabs = $('#tabs');
  tabs.innerHTML = '';
  for (const c of CATEGORIES) {
    const b = document.createElement('button');
    b.textContent = c.label;
    b.setAttribute('role', 'tab');
    b.setAttribute('aria-selected', String(settings.cat === c.id));
    b.onclick = () => { settings.cat = c.id; save(); renderTabs(); renderGrid(); };
    tabs.append(b);
  }
}

function renderGrid() {
  const q = $('#search').value.trim().toLowerCase();
  const catLabel = { car: 'car cars', bike: 'bike bikes motorcycle', scifi: 'sci-fi scifi tron' };
  const list = PROFILES.filter((p) => {
    if (settings.cat !== 'all' && p.cat !== settings.cat && p.tag !== settings.cat) return false;
    if (!q) return true;
    return `${p.brand} ${p.name} ${p.spec} ${catLabel[p.cat]} ${p.tag || ''}`.toLowerCase().includes(q);
  });
  const grid = $('#grid');
  grid.innerHTML = '';
  if (!list.length) {
    grid.innerHTML = '<div class="empty">No match. Try “V8”, “Honda” or “Tron”.</div>';
    return;
  }
  for (const p of list) {
    const b = document.createElement('button');
    b.className = 'v';
    b.dataset.id = p.id;
    b.dataset.cat = p.cat;
    b.setAttribute('aria-pressed', String(p.id === settings.profile));
    const brand = document.createElement('small');
    brand.textContent = p.brand;
    const name = document.createElement('b');
    name.textContent = p.name;
    const spec = document.createElement('em');
    spec.textContent = p.spec;
    b.append(brand, name, spec);
    b.onclick = () => selectProfile(p.id);
    grid.append(b);
  }
}

// ───────────────────────────── sensors ─────────────────────────────
function showSourceBox() {
  const s = settings.source;
  document.querySelectorAll('#srcSeg button').forEach((b) => b.setAttribute('aria-selected', String(b.dataset.src === s)));
  $('#srcPhone').classList.toggle('show', s === 'phone');
  $('#srcBle').classList.toggle('show', s === 'ble');
  $('#srcManual').classList.toggle('show', s === 'manual');
  $('#sensorLive').style.display = s === 'manual' ? 'none' : '';
}

async function activateSource(kind) {
  hub.detach();
  hub.startGps(false);
  if (kind === 'phone') {
    const src = new PhoneSource((s) => hub.ingest(s));
    hub.attach(src);
    try {
      await src.start();
    } catch (e) {
      toast(e.message);
    }
  }
  if (kind !== 'manual' && running && settings.gps) hub.startGps(true);
}

async function setSource(kind) {
  settings.source = kind;
  save();
  showSourceBox();
  if (running || kind === 'manual') await activateSource(kind);
  else hub.detach();
}

$('#srcSeg').addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (b) setSource(b.dataset.src);
});

const diagLines = [];
function diag(msg) {
  const t = new Date().toLocaleTimeString();
  diagLines.push(`${t}  ${msg}`);
  if (diagLines.length > 60) diagLines.shift();
  const box = $('#diag');
  box.textContent = diagLines.join('\n');
  box.scrollTop = box.scrollHeight;
}
diag(`Secure context (HTTPS/localhost): ${window.isSecureContext ? 'YES' : 'NO  <- Web Bluetooth and motion sensors are blocked on plain http:// addresses'}`);
diag(`Web Bluetooth available: ${bleSupported() ? 'YES' : 'NO  <- use Chrome on Android / desktop (not iPhone Safari, Firefox, or in-app browsers)'}`);
diag(`Browser: ${navigator.userAgent.replace(/\s+/g, ' ').slice(0, 90)}`);

$('#btnBle').addEventListener('click', async () => {
  $('#diagBox').open = true;
  if (!bleSupported()) {
    diag('Cannot connect: navigator.bluetooth is missing in this browser/page.');
    toast('Web Bluetooth is unavailable here. Open the diagnostics below.', 6000);
    return;
  }
  hub.detach();
  const src = new BleSource((s) => hub.ingest(s), (st) => { bleState = st; diag(`state: ${st}`); }, diag);
  hub.attach(src);
  try {
    await src.start();
    toast('ESP32 connected');
  } catch (e) {
    bleState = 'off';
    diag(`ERROR ${e.name}: ${e.message}`);
    if (e.name !== 'NotFoundError') toast(e.message, 5000); // NotFoundError = user closed the chooser
  }
});

$('#chkGps').addEventListener('change', (e) => {
  settings.gps = e.target.checked;
  save();
  if (running && settings.source !== 'manual') hub.startGps(settings.gps);
});
$('#chkFlip').addEventListener('change', (e) => {
  settings.flip = e.target.checked;
  hub.setFlip(settings.flip);
  save();
});

$('#btnCal').addEventListener('click', async () => {
  if (settings.source === 'manual') return toast('Calibration is for Phone / ESP32 sources.');
  if (settings.source === 'ble' && bleState !== 'connected') return toast('Connect the ESP32-C3 first.');
  if (settings.source === 'phone' && !hub.source) await activateSource('phone');
  if (!hub.alive && settings.source === 'phone') await new Promise((r) => setTimeout(r, 400));
  if (!hub.alive) return toast('No sensor data yet. On a phone this needs HTTPS or localhost.', 5000);
  hub.startCalibration();
});
$('#calCancel').addEventListener('click', () => hub.cancelCalibration());

// ───────────────────────────── manual controls ─────────────────────────────
const keys = { up: false, down: false };
let keyPedal = 0;
let braking = false;
const pedalEl = $('#pedal');
const springBack = () => { pedalEl.value = 0; };
pedalEl.addEventListener('pointerup', springBack);
pedalEl.addEventListener('pointercancel', springBack);
pedalEl.addEventListener('touchend', springBack);
const brakeBtn = $('#brake');
const setBrake = (on) => { braking = on; brakeBtn.classList.toggle('on', on); };
brakeBtn.addEventListener('pointerdown', (e) => { brakeBtn.setPointerCapture(e.pointerId); setBrake(true); });
brakeBtn.addEventListener('pointerup', () => setBrake(false));
brakeBtn.addEventListener('pointercancel', () => setBrake(false));
addEventListener('keydown', (e) => {
  if (e.target.tagName === 'INPUT' && e.target.type === 'search') return;
  if (e.code === 'ArrowUp') { keys.up = true; e.preventDefault(); }
  if (e.code === 'ArrowDown' || e.code === 'Space') { keys.down = true; e.preventDefault(); }
});
addEventListener('keyup', (e) => {
  if (e.code === 'ArrowUp') keys.up = false;
  if (e.code === 'ArrowDown' || e.code === 'Space') keys.down = false;
});

function manualInput(dt) {
  keyPedal += ((keys.up ? 1 : 0) - keyPedal) * (1 - Math.exp(-dt / 0.18));
  return {
    pedal: Math.max(pedalEl.value / 100, keyPedal),
    brake: braking || keys.down ? 1 : 0,
  };
}

// ───────────────────────────── start / stop / preview ─────────────────────────────
async function ensureAudio() {
  if (!engine.ready) {
    try {
      await engine.init();
    } catch (e) {
      toast(`Audio failed to start: ${e.message}`, 6000);
      throw e;
    }
    engine.setProfile(byId(settings.profile));
    applyTweaks();
  }
  await engine.resume();
}

async function startEngine() {
  await ensureAudio();
  if (!vehicle.on) vehicle.start();
  running = true;
  $('#btnStart').textContent = 'Stop engine';
  $('#btnStart').classList.add('live');
  requestWake();
  await activateSource(settings.source);
}

function stopEngine() {
  running = false;
  vehicle.stop();
  vehicle.v = 0;
  hub.startGps(false);
  if (settings.source !== 'manual') hub.detach();
  releaseWake();
  $('#btnStart').textContent = 'Start engine';
  $('#btnStart').classList.remove('live');
}

$('#btnStart').addEventListener('click', async () => {
  try {
    if (running) stopEngine();
    else await startEngine();
  } catch (_) { /* toast already shown */ }
});

$('#btnPreview').addEventListener('click', async () => {
  if (preview) return;
  try { await ensureAudio(); } catch (_) { return; }
  const wasOn = vehicle.on;
  if (!wasOn) vehicle.start();
  vehicle.v = 0;
  vehicle.gear = 0;
  preview = { t: wasOn ? 0 : -1.9, wasOn };
  $('#btnPreview').textContent = 'Previewing…';
});

function previewInput(dt) {
  preview.t += dt;
  const t = preview.t;
  let pedal = 0;
  let brake = 0;
  if (t < 0) pedal = 0;
  else if (t < 0.5) pedal = 0;
  else if (t < 1.0) pedal = (t - 0.5) / 0.5;
  else if (t < 5.6) pedal = 1;
  else brake = 0.8;
  if ((t > 5.6 && vehicle.v < 0.3) || t > 11) {
    if (!preview.wasOn) { vehicle.stop(); vehicle.v = 0; }
    preview = null;
    $('#btnPreview').textContent = 'Rev preview';
    return { pedal: 0, brake: 0 };
  }
  return { pedal, brake };
}

// ───────────────────────────── settings UI ─────────────────────────────
const sliders = { sVol: 'volume', sSens: 'sens', sBright: 'bright', sBoom: 'boom', sGrit: 'grit' };
for (const [id, key] of Object.entries(sliders)) {
  const el = $(`#${id}`);
  el.value = settings[key];
  el.addEventListener('input', () => { settings[key] = Number(el.value); save(); applyTweaks(); });
}
$('#inTop').value = settings.topSpeed || '';
$('#inTop').addEventListener('input', (e) => {
  settings.topSpeed = Number(e.target.value) || 0;
  vehicle.vmaxOverride = settings.topSpeed;
  save();
});
vehicle.vmaxOverride = settings.topSpeed || 0;
$('#chkMph').checked = settings.mph;
$('#chkMph').addEventListener('change', (e) => { settings.mph = e.target.checked; save(); });
$('#btnReset').addEventListener('click', () => {
  Object.assign(settings, { bright: 0, boom: 0, grit: 0 });
  for (const [id, key] of Object.entries(sliders)) $(`#${id}`).value = settings[key];
  save();
  applyTweaks();
});
$('#search').addEventListener('input', renderGrid);
$('#chkGps').checked = settings.gps;
$('#chkFlip').checked = settings.flip;
hub.setFlip(settings.flip);

// ───────────────────────────── per-frame ─────────────────────────────
const el = {
  speed: $('#speed'), unit: $('#speedUnit'), gear: $('#gear'), dial: $('#dial'),
  chipSensor: $('#chipSensor'), chipSpeed: $('#chipSpeed'), aBar: $('#aBar'), aTxt: $('#aTxt'),
  calStatus: $('#calStatus'), warn: $('#modeWarn'), sheet: $('#calSheet'), calMsg: $('#calMsg'), calBar: $('#calBar'),
};
let last = performance.now();
let sheetOpen = false;
let uiTick = 0;

function setChip(node, text, cls) {
  node.textContent = text;
  node.className = `chip ${cls || ''}`;
}

function updateStatus() {
  const s = settings.source;
  if (s === 'manual') setChip(el.chipSensor, 'Manual', '');
  else if (s === 'phone') {
    if (!hub.source) setChip(el.chipSensor, 'Phone idle', '');
    else if (hub.alive) setChip(el.chipSensor, `Phone ${Math.round(hub.rate)} Hz`, 'ok');
    else setChip(el.chipSensor, 'Phone: no data', 'bad');
  } else {
    const label = { off: 'ESP32 off', connecting: 'ESP32 connecting…', connected: hub.alive ? `ESP32 ${Math.round(hub.rate)} Hz` : 'ESP32 waiting…', reconnecting: 'ESP32 reconnecting…', lost: 'ESP32 lost' }[bleState];
    setChip(el.chipSensor, label, bleState === 'connected' && hub.alive ? 'ok' : bleState === 'lost' ? 'bad' : '');
  }

  const mode = vehicle.mode;
  const modeLabel = { gps: 'GPS speed', wheel: 'Wheel speed', accel: 'Accel only', manual: 'Simulated' }[mode];
  setChip(el.chipSpeed, running || preview ? modeLabel : '–', mode === 'accel' && s !== 'manual' ? '' : running ? 'ok' : '');

  const c = hub.cal;
  el.calStatus.textContent = hub.calibrated
    ? c.msg || 'Calibrated'
    : c.msg || 'Not calibrated: tap Calibrate once the phone is mounted.';

  let warn = '';
  if (s !== 'manual') {
    if (hub.moved) warn = 'The device seems to have moved since calibration. Calibrate again.';
    else if (hub.gpsError && settings.gps && running) warn = `GPS: ${hub.gpsError}`;
    else if (running && hub.calibrated && vehicle.mode === 'accel') {
      warn = 'Accel-only mode: revs follow acceleration and fade when you cruise. Enable GPS (or add a wheel sensor) for steady cruising revs.';
    }
  }
  el.warn.hidden = !warn;
  el.warn.textContent = warn;
}

function frame(now) {
  const dt = (now - last) / 1000;
  last = now;

  let inp;
  if (preview) inp = { manual: previewInput(dt) };
  else if (settings.source === 'manual') inp = { manual: manualInput(dt) };
  else {
    const sp = hub.speeds(settings.gps);
    inp = { aFwd: hub.calibrated && hub.alive ? hub.aFwd : 0, gpsSpeed: sp.gpsSpeed, wheelSpeed: sp.wheelSpeed };
  }

  const st = vehicle.update(dt, inp);
  if (engine.ready) {
    engine.update(st);
    for (const ev of st.events) if (ev.type === 'pop') engine.pop(ev.level);
  }

  const p = vehicle.profile;
  const speed = settings.mph ? st.speedKmh * 0.621371 : st.speedKmh;
  el.speed.textContent = Math.round(speed);
  el.unit.textContent = settings.mph ? 'mph' : 'km/h';
  const g = !st.on ? '–' : st.gear ? st.gear : p.gears > 1 ? 'N' : 'EV';
  el.gear.textContent = `${g} · ${Math.round(st.rpm).toLocaleString('en-US')} rpm`;
  drawDial(el.dial, { rpm: st.rpm, redline: p.redline, accent: ACCENTS[p.cat], limiter: st.limiter, on: st.on });

  // live acceleration meter
  const a = settings.source === 'manual' ? 0 : hub.aFwd;
  const frac = Math.max(-1, Math.min(1, a / 6));
  el.aBar.style.left = frac >= 0 ? '50%' : `${50 + frac * 50}%`;
  el.aBar.style.width = `${Math.abs(frac) * 50}%`;
  el.aTxt.textContent = settings.source !== 'manual' && !hub.calibrated
    ? 'Calibrate to see acceleration'
    : `${a >= 0 ? '+' : ''}${a.toFixed(1)} m/s²`;

  // calibration sheet
  const cs = hub.cal.state;
  if (cs === 'hold' || cs === 'accel') {
    if (!sheetOpen) { el.sheet.hidden = false; sheetOpen = true; }
    $('#calTitle').textContent = cs === 'hold' ? 'Step 1 of 2 · Hold still' : 'Step 2 of 2 · Accelerate forward';
    el.calMsg.textContent = hub.cal.msg;
    el.calBar.style.width = `${Math.round(hub.cal.progress * 100)}%`;
  } else if (sheetOpen) {
    sheetOpen = false;
    el.sheet.hidden = true;
    if (cs === 'done') toast('Calibrated. Drive!');
    else if (hub.cal.msg) toast(hub.cal.msg);
  }

  if ((uiTick += dt) > 0.25) { uiTick = 0; updateStatus(); }
  requestAnimationFrame(frame);
}

// ───────────────────────────── boot ─────────────────────────────
renderTabs();
renderGrid();
selectProfile(settings.profile);
applyTweaks();
showSourceBox();
requestAnimationFrame(frame);

if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
  navigator.serviceWorker.register('sw.js').catch(() => {});
}
