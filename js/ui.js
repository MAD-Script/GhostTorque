// Tachometer drawing. Pure canvas, no dependencies.

const START = (150 * Math.PI) / 180;
const SWEEP = (240 * Math.PI) / 180;

export function drawDial(canvas, { rpm, redline, accent, limiter, on }) {
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const cssW = canvas.clientWidth;
  const cssH = canvas.clientHeight;
  if (!cssW) return;
  if (canvas.width !== Math.round(cssW * dpr) || canvas.height !== Math.round(cssH * dpr)) {
    canvas.width = Math.round(cssW * dpr);
    canvas.height = Math.round(cssH * dpr);
  }
  const ctx = canvas.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, cssW, cssH);

  const cx = cssW / 2;
  const R = Math.min(cssW * 0.46, cssH * 0.6);
  const cy = R + cssH * 0.08;
  const step = redline > 12000 ? 2000 : 1000;
  const max = Math.ceil(redline / step) * step;
  const ang = (v) => START + SWEEP * Math.min(1, v / max);
  const style = getComputedStyle(document.documentElement);
  const dim = style.getPropertyValue('--line').trim() || '#2a2f3a';
  const text = style.getPropertyValue('--muted').trim() || '#8a93a6';
  const danger = '#ff3b4e';

  // track
  ctx.lineCap = 'round';
  ctx.lineWidth = R * 0.07;
  ctx.strokeStyle = dim;
  ctx.beginPath();
  ctx.arc(cx, cy, R, START, START + SWEEP);
  ctx.stroke();

  // redline zone
  ctx.strokeStyle = danger;
  ctx.globalAlpha = 0.55;
  ctx.beginPath();
  ctx.arc(cx, cy, R, ang(redline * 0.9), ang(redline));
  ctx.stroke();
  ctx.globalAlpha = 1;

  // value arc
  const a1 = ang(rpm);
  if (rpm > 20) {
    ctx.strokeStyle = limiter || rpm > redline * 0.9 ? danger : accent;
    ctx.shadowColor = ctx.strokeStyle;
    ctx.shadowBlur = 16;
    ctx.beginPath();
    ctx.arc(cx, cy, R, START, a1);
    ctx.stroke();
    ctx.shadowBlur = 0;
  }

  // ticks + labels
  ctx.fillStyle = text;
  ctx.font = `600 ${Math.round(R * 0.085)}px ui-monospace, "Cascadia Mono", Consolas, monospace`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  for (let v = 0; v <= max; v += step) {
    const a = ang(v);
    const r1 = R * 0.86;
    const r2 = R * 0.77;
    ctx.strokeStyle = text;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(cx + Math.cos(a) * r1, cy + Math.sin(a) * r1);
    ctx.lineTo(cx + Math.cos(a) * r2, cy + Math.sin(a) * r2);
    ctx.stroke();
    ctx.fillText(String(v / 1000), cx + Math.cos(a) * R * 0.66, cy + Math.sin(a) * R * 0.66);
  }

  // needle
  ctx.lineWidth = 3;
  ctx.strokeStyle = on ? '#fff' : text;
  ctx.beginPath();
  ctx.moveTo(cx + Math.cos(a1) * R * 0.28, cy + Math.sin(a1) * R * 0.28);
  ctx.lineTo(cx + Math.cos(a1) * R * 0.74, cy + Math.sin(a1) * R * 0.74);
  ctx.stroke();
  ctx.fillStyle = on ? accent : dim;
  ctx.beginPath();
  ctx.arc(cx, cy, R * 0.05, 0, Math.PI * 2);
  ctx.fill();

}
