// Exports js/profiles.js to JSON so the Android app (and future "download new vehicle models"
// features) read exactly the same vehicle data as the website.
//   node tools/export-profiles.mjs
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const { PROFILES } = await import(pathToFileURL(resolve(root, 'js/profiles.js')).href);
const pkg = JSON.parse(readFileSync(resolve(root, 'package.json'), 'utf8'));

const out = {
  version: pkg.version,
  count: PROFILES.length,
  profiles: PROFILES.map((p) => ({
    id: p.id, cat: p.cat, tag: p.tag ?? '', brand: p.brand, name: p.name, spec: p.spec, kind: p.kind,
    stroke: p.stroke ?? 4, fireN: p.fireN ?? [], ampsN: p.ampsN ?? [],
    w: p.w, sharp: p.sharp, rough: p.rough, noise: p.noise, drive: p.drive,
    lp: p.lp, res: p.res, whine: p.whine ?? null, el: p.el ?? null,
    pops: p.pops, inertia: p.inertia, idle: p.idle, redline: p.redline, vmax: p.vmax, gears: p.gears,
  })),
};

const text = JSON.stringify(out, null, 1);
for (const target of ['profiles.json', 'android/app/src/main/assets/profiles.json']) {
  const file = resolve(root, target);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, text);
  console.log(`wrote ${target} (${out.count} vehicles, v${out.version})`);
}
