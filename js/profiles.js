// Vehicle sound profiles.
//
// Every profile is a *synthesis recipe*, not a recording. The firing pattern, cylinder count and
// rev range drive the pulse train; the timbre numbers shape it. Firing orders for the licensed
// names below are approximations of the real engines' character.
//
//  fire   : crank angles (degrees) at which cylinders fire, over one engine cycle
//           (720° for a four-stroke, 360° for a two-stroke)
//  amps   : optional per-pulse loudness (uneven exhaust lengths, bank differences...)
//  w      : width of one exhaust pulse as a fraction of the cycle (small = punchy, large = smooth)
//  sharp  : 0..1, how hard the pulse snaps shut (higher = crisper / more "bark")
//  rough  : random cylinder-to-cylinder variation (0..0.5)
//  noise  : combustion noise riding on each pulse
//  drive  : saturation amount (adds grit/harmonics, increases with load)
//  lp     : [base Hz, extra Hz] low-pass cutoff (opens up with rpm and load)
//  res    : exhaust resonance { f Hz, q, gain dB }
//  whine  : optional supercharger/turbo/gear whine { ratio (x crank speed), level }
//  pops   : 0..1 backfire on lift-off
//  inertia: seconds the engine takes to spin up (flywheel mass)
//  vmax   : km/h at the redline in top gear -> sets the gearing
//  gears  : number of gears

const even = (n, cycle = 720) => Array.from({ length: n }, (_, i) => (i * cycle) / n);

const base = {
  kind: 'engine', stroke: 4, w: 0.1, sharp: 0.4, rough: 0.05, noise: 0.3, drive: 2.2,
  lp: [700, 5200], res: { f: 220, q: 1.2, gain: 5 }, pops: 0.2, inertia: 0.14,
  idle: 900, redline: 7000, vmax: 240, gears: 6, gain: 1,
};
const mk = (o) => ({ ...base, ...o });

export const CATEGORIES = [
  { id: 'all', label: 'All' },
  { id: 'car', label: 'Cars' },
  { id: 'bike', label: 'Bikes' },
  { id: 'classic', label: 'Classic' },
  { id: 'fun', label: 'Fun' },
  { id: 'scifi', label: 'Sci-Fi' },
];

export const ACCENTS = { car: '#ffb21f', bike: '#ff5a4f', scifi: '#21e6ff' };

export const PROFILES = [
  // ───────────────────────────── CARS ─────────────────────────────
  mk({
    id: 'civic-type-r', cat: 'car', brand: 'Honda', name: 'Civic Type R', spec: 'Turbo inline-4',
    fire: even(4), w: 0.16, sharp: 0.5, noise: 0.35, drive: 2.6, lp: [800, 5600],
    res: { f: 260, q: 1.4, gain: 6 }, idle: 850, redline: 7000, vmax: 275,
    whine: { ratio: 9, level: 0.05 }, pops: 0.5, inertia: 0.12,
  }),
  mk({
    id: 's2000', cat: 'car', brand: 'Honda', name: 'S2000', spec: 'VTEC inline-4, 9k rpm',
    fire: even(4), w: 0.15, sharp: 0.6, noise: 0.3, drive: 2.2, lp: [900, 7800],
    res: { f: 340, q: 1.6, gain: 7 }, idle: 950, redline: 8800, vmax: 260, pops: 0.3, inertia: 0.09,
  }),
  mk({
    id: 'm3-e46', cat: 'car', brand: 'BMW', name: 'M3 (E46)', spec: 'Inline-6',
    fire: even(6), w: 0.12, sharp: 0.35, rough: 0.04, drive: 2.0, lp: [900, 6200],
    res: { f: 240, q: 1.3, gain: 6 }, idle: 850, redline: 8000, vmax: 280, pops: 0.25, inertia: 0.13,
  }),
  mk({
    id: 'gtr-r35', cat: 'car', brand: 'Nissan', name: 'GT-R (R35)', spec: 'Twin-turbo V6',
    fire: even(6), w: 0.11, sharp: 0.5, rough: 0.07, noise: 0.45, drive: 3.0, lp: [700, 4600],
    res: { f: 170, q: 1.1, gain: 7 }, idle: 800, redline: 7000, vmax: 315,
    whine: { ratio: 14, level: 0.045 }, pops: 0.55, inertia: 0.17,
  }),
  mk({
    id: 'mustang-gt', cat: 'car', brand: 'Ford', name: 'Mustang GT', spec: 'Cross-plane V8',
    fire: even(8), amps: [1, 0.62, 0.95, 0.7, 1, 0.62, 0.95, 0.7], w: 0.085, sharp: 0.45,
    rough: 0.16, noise: 0.4, drive: 3.0, lp: [450, 3800], res: { f: 110, q: 1.0, gain: 8 },
    idle: 750, redline: 7000, vmax: 260, pops: 0.8, inertia: 0.24,
  }),
  mk({
    id: 'hellcat', cat: 'car', brand: 'Dodge', name: 'Challenger Hellcat', spec: 'Supercharged V8',
    fire: even(8), amps: [1, 0.7, 0.95, 0.65, 1, 0.7, 0.95, 0.65], w: 0.085, sharp: 0.4,
    rough: 0.18, noise: 0.45, drive: 3.4, lp: [420, 3400], res: { f: 95, q: 1.0, gain: 9 },
    idle: 700, redline: 6200, vmax: 300, whine: { ratio: 2.7 * 4, level: 0.16 }, pops: 0.9, inertia: 0.28,
  }),
  mk({
    id: 'f458', cat: 'car', brand: 'Ferrari', name: '458 Italia', spec: 'Flat-plane V8',
    fire: even(8), w: 0.085, sharp: 0.65, rough: 0.03, noise: 0.25, drive: 2.0, lp: [900, 8800],
    res: { f: 420, q: 1.8, gain: 7 }, idle: 1000, redline: 9000, vmax: 330, pops: 0.35, inertia: 0.1,
  }),
  mk({
    id: 'huracan', cat: 'car', brand: 'Lamborghini', name: 'Huracán', spec: 'V10',
    fire: even(10), w: 0.07, sharp: 0.55, rough: 0.04, noise: 0.28, drive: 2.3, lp: [800, 8200],
    res: { f: 360, q: 1.6, gain: 7 }, idle: 950, redline: 8500, vmax: 325, pops: 0.5, inertia: 0.12,
  }),
  mk({
    id: 'aventador', cat: 'car', brand: 'Lamborghini', name: 'Aventador', spec: 'V12',
    fire: even(12), w: 0.06, sharp: 0.5, rough: 0.03, noise: 0.25, drive: 2.1, lp: [700, 7600],
    res: { f: 300, q: 1.5, gain: 7 }, idle: 900, redline: 8500, vmax: 350, pops: 0.45, inertia: 0.15,
  }),
  mk({
    id: 'f1-v10', cat: 'car', brand: 'F1', name: 'V10 (2000s)', spec: 'Race V10, 18k rpm',
    fire: even(10), w: 0.06, sharp: 0.8, rough: 0.02, noise: 0.2, drive: 1.8, lp: [1400, 11000],
    res: { f: 700, q: 2.0, gain: 6 }, idle: 4500, redline: 18000, vmax: 360, gears: 7,
    pops: 0.3, inertia: 0.05,
  }),
  mk({
    id: '911-gt3', cat: 'car', brand: 'Porsche', name: '911 GT3', spec: 'Flat-6 boxer',
    fire: even(6), w: 0.11, sharp: 0.55, rough: 0.05, noise: 0.3, drive: 2.3, lp: [800, 7400],
    res: { f: 280, q: 1.5, gain: 6 }, idle: 900, redline: 9000, vmax: 315, pops: 0.35, inertia: 0.1,
  }),
  mk({
    id: 'rx7', cat: 'car', brand: 'Mazda', name: 'RX-7', spec: 'Twin-rotor Wankel',
    fire: even(4), w: 0.14, sharp: 0.85, rough: 0.09, noise: 0.7, drive: 3.2, lp: [1100, 7000],
    res: { f: 520, q: 2.2, gain: 8 }, idle: 1000, redline: 8500, vmax: 250, pops: 0.7, inertia: 0.09,
  }),
  mk({
    id: 'wrx', cat: 'car', brand: 'Subaru', name: 'WRX STI', spec: 'Boxer rumble',
    fire: [0, 170, 385, 545], w: 0.16, sharp: 0.5, rough: 0.12, noise: 0.4, drive: 3.0,
    lp: [500, 4200], res: { f: 135, q: 1.1, gain: 9 }, idle: 800, redline: 6800, vmax: 255,
    whine: { ratio: 12, level: 0.05 }, pops: 0.9, inertia: 0.17,
  }),

  // ───────────────────────────── BIKES ─────────────────────────────
  mk({
    id: 'panigale-v4', cat: 'bike', brand: 'Ducati', name: 'Panigale V4', spec: 'Twin-pulse V4',
    fire: [0, 90, 290, 380], w: 0.12, sharp: 0.7, rough: 0.07, noise: 0.35, drive: 2.8,
    lp: [900, 8400], res: { f: 300, q: 1.6, gain: 7 }, idle: 1300, redline: 13000, vmax: 300,
    gears: 6, pops: 0.8, inertia: 0.06,
  }),
  mk({
    id: 'ducati-ltwin', cat: 'bike', brand: 'Ducati', name: '1299 / Monster', spec: '90° L-twin',
    fire: [0, 270], w: 0.15, sharp: 0.55, rough: 0.09, noise: 0.4, drive: 3.0, lp: [450, 4200],
    res: { f: 150, q: 1.2, gain: 9 }, idle: 1100, redline: 10500, vmax: 270, gears: 6,
    pops: 0.9, inertia: 0.09,
  }),
  mk({
    id: 'big-bang-v4', cat: 'bike', brand: 'MotoGP', name: 'Big-bang V4', spec: 'Race V4 firing together',
    fire: [0, 70, 360, 430], w: 0.1, sharp: 0.85, rough: 0.05, noise: 0.3, drive: 2.5,
    lp: [1200, 10000], res: { f: 380, q: 1.9, gain: 7 }, idle: 3000, redline: 16000, vmax: 345,
    gears: 6, pops: 0.7, inertia: 0.04,
  }),
  mk({
    id: 'fireblade', cat: 'bike', brand: 'Honda', name: 'CBR1000RR-R', spec: 'Inline-4, 14k rpm',
    fire: even(4), w: 0.15, sharp: 0.7, rough: 0.03, noise: 0.28, drive: 2.0, lp: [1000, 9500],
    res: { f: 420, q: 1.7, gain: 6 }, idle: 1200, redline: 14500, vmax: 300, gears: 6,
    pops: 0.5, inertia: 0.05,
  }),
  mk({
    id: 'africa-twin', cat: 'bike', brand: 'Honda', name: 'Africa Twin', spec: '270° parallel twin',
    fire: [0, 270], w: 0.16, sharp: 0.4, rough: 0.1, noise: 0.35, drive: 2.5, lp: [400, 3600],
    res: { f: 130, q: 1.1, gain: 8 }, idle: 1100, redline: 7500, vmax: 190, gears: 6,
    pops: 0.5, inertia: 0.11,
  }),
  mk({
    id: 'goldwing', cat: 'bike', brand: 'Honda', name: 'Gold Wing', spec: 'Flat-6 tourer',
    fire: even(6), w: 0.12, sharp: 0.2, rough: 0.02, noise: 0.15, drive: 1.4, lp: [350, 2200],
    res: { f: 120, q: 0.9, gain: 5 }, idle: 900, redline: 6000, vmax: 200, gears: 6,
    pops: 0.05, inertia: 0.2,
  }),
  mk({
    id: 'super-cub', cat: 'bike', brand: 'Honda', name: 'Super Cub', spec: 'Single-cylinder thumper',
    fire: [0], w: 0.11, sharp: 0.3, rough: 0.12, noise: 0.4, drive: 2.2, lp: [500, 3600],
    res: { f: 170, q: 1.2, gain: 7 }, idle: 1500, redline: 9000, vmax: 110, gears: 4,
    pops: 0.2, inertia: 0.1,
  }),
  mk({
    id: 'cr250-2t', cat: 'bike', brand: 'Honda', name: 'CR250 2-stroke', spec: 'Two-stroke single',
    stroke: 2, fire: [0], w: 0.2, sharp: 0.85, rough: 0.14, noise: 0.65, drive: 3.4,
    lp: [900, 7000], res: { f: 520, q: 2.0, gain: 9 }, idle: 2500, redline: 11000, vmax: 150,
    gears: 5, pops: 0.6, inertia: 0.045,
  }),
  mk({
    id: 'harley-v2', cat: 'bike', brand: 'Harley-Davidson', name: 'Milwaukee V-twin', spec: '45° V-twin, potato-potato',
    fire: [0, 315], amps: [1, 0.85], w: 0.12, sharp: 0.3, rough: 0.16, noise: 0.3, drive: 2.8,
    lp: [300, 2300], res: { f: 85, q: 1.0, gain: 10 }, idle: 850, redline: 5800, vmax: 170, gears: 6,
    pops: 0.7, inertia: 0.28,
  }),
  mk({
    id: 'r1-crossplane', cat: 'bike', brand: 'Yamaha', name: 'YZF-R1', spec: 'Cross-plane inline-4',
    fire: [0, 270, 450, 540], w: 0.13, sharp: 0.6, rough: 0.05, noise: 0.3, drive: 2.5,
    lp: [800, 8800], res: { f: 330, q: 1.5, gain: 7 }, idle: 1200, redline: 14000, vmax: 295,
    gears: 6, pops: 0.7, inertia: 0.055,
  }),
  mk({
    id: 'h2-supercharged', cat: 'bike', brand: 'Kawasaki', name: 'Ninja H2', spec: 'Supercharged inline-4',
    fire: even(4), w: 0.15, sharp: 0.55, rough: 0.04, noise: 0.3, drive: 2.3, lp: [900, 8600],
    res: { f: 380, q: 1.6, gain: 6 }, idle: 1200, redline: 13500, vmax: 330, gears: 6,
    whine: { ratio: 4.8, level: 0.3 }, pops: 0.6, inertia: 0.06,
  }),
  mk({
    id: 'speed-triple', cat: 'bike', brand: 'Triumph', name: 'Speed Triple', spec: 'T-plane triple',
    fire: [0, 270, 450], w: 0.15, sharp: 0.55, rough: 0.06, noise: 0.32, drive: 2.5,
    lp: [600, 6200], res: { f: 240, q: 1.4, gain: 7 }, idle: 1100, redline: 10500, vmax: 250,
    gears: 6, pops: 0.6, inertia: 0.08,
  }),
  mk({
    id: 'bmw-boxer', cat: 'bike', brand: 'BMW', name: 'R 1250 GS', spec: 'Boxer twin',
    fire: [0, 360], w: 0.17, sharp: 0.35, rough: 0.08, noise: 0.3, drive: 2.3, lp: [350, 3000],
    res: { f: 110, q: 1.0, gain: 7 }, idle: 1000, redline: 8500, vmax: 215, gears: 6,
    pops: 0.2, inertia: 0.16,
  }),

  // ───────────────────────────── SCI-FI ─────────────────────────────
  {
    id: 'tron-legacy', cat: 'scifi', kind: 'electric', brand: 'Tron', name: 'Legacy Light Cycle',
    spec: 'Glassy harmonic whine',
    el: { f0: [150, 1050], curve: 0.85, h: [1, 0.55, 0.42, 0.3, 0.22, 0.15, 0.1, 0.07], spread: 0.0045, trem: [7, 0.07], buzz: [0, 0], whoosh: 0.1 },
    idle: 700, redline: 9000, vmax: 280, gears: 1, inertia: 0.1, pops: 0, gain: 1,
    lp: [2500, 9000], res: { f: 900, q: 1.2, gain: 3 }, drive: 1.2, w: 0, sharp: 0, rough: 0, noise: 0,
  },
  {
    id: 'tron-1982', cat: 'scifi', kind: 'electric', brand: 'Tron', name: 'Classic Light Cycle',
    spec: 'Buzzy square-wave hum',
    el: { f0: [65, 420], curve: 1.0, h: [1, 0.05, 0.6, 0.04, 0.42, 0.03, 0.3, 0.02], spread: 0.002, trem: [0, 0], buzz: [48, 0.45], whoosh: 0.04 },
    idle: 600, redline: 9000, vmax: 220, gears: 1, inertia: 0.12, pops: 0, gain: 1,
    lp: [1800, 6000], res: { f: 400, q: 1.5, gain: 4 }, drive: 1.8, w: 0, sharp: 0, rough: 0, noise: 0,
  },
  {
    id: 'speeder', cat: 'scifi', kind: 'electric', brand: 'Sci-Fi', name: 'Hover Speeder',
    spec: 'Turbulent repulsor drone',
    el: { f0: [85, 520], curve: 0.9, h: [1, 0.75, 0.5, 0.32, 0.2, 0.12], spread: 0.012, trem: [15, 0.22], buzz: [0, 0], whoosh: 0.55 },
    idle: 700, redline: 9000, vmax: 240, gears: 1, inertia: 0.16, pops: 0, gain: 1,
    lp: [1200, 5200], res: { f: 300, q: 1.0, gain: 4 }, drive: 1.6, w: 0, sharp: 0, rough: 0, noise: 0,
  },
  {
    id: 'turbine', cat: 'scifi', kind: 'electric', brand: 'Sci-Fi', name: 'Jet Turbine',
    spec: 'Spool-up whine and roar',
    el: { f0: [420, 3600], curve: 1.25, h: [1, 0.3, 0.14, 0.06], spread: 0.006, trem: [0, 0], buzz: [0, 0], whoosh: 0.95 },
    idle: 900, redline: 10000, vmax: 300, gears: 1, inertia: 0.35, pops: 0, gain: 1,
    lp: [2200, 9000], res: { f: 1400, q: 1.0, gain: 3 }, drive: 1.3, w: 0, sharp: 0, rough: 0, noise: 0,
  },
  {
    id: 'spinner', cat: 'scifi', kind: 'electric', brand: 'Sci-Fi', name: 'Blade Runner Spinner',
    spec: 'Slow pulsing saw drone',
    el: { f0: [52, 250], curve: 0.9, h: [1, 0.5, 0.33, 0.25, 0.2, 0.16, 0.14, 0.12], spread: 0.008, trem: [3.2, 0.3], buzz: [0, 0], whoosh: 0.15 },
    idle: 700, redline: 9000, vmax: 200, gears: 1, inertia: 0.2, pops: 0, gain: 1,
    lp: [900, 4200], res: { f: 180, q: 1.2, gain: 5 }, drive: 1.6, w: 0, sharp: 0, rough: 0, noise: 0,
  },
];

// ───────────────────────── more cars, classics and fun machines (v0.3) ─────────────────────────
// tag: 'classic' | 'fun' adds the vehicle to the Classic / Fun tabs as well as its own category.
const bank = (...a) => a; // per-cylinder loudness helper for uneven V8 banks
const V8A = bank(1, 0.62, 0.95, 0.7, 1, 0.62, 0.95, 0.7);

PROFILES.push(
  // ── more modern cars ──
  mk({
    id: 'bac-mono', cat: 'car', brand: 'BAC', name: 'Mono', spec: 'Race-bred NA inline-4',
    fire: even(4), w: 0.14, sharp: 0.75, rough: 0.06, noise: 0.55, drive: 2.8, lp: [1000, 9000],
    res: { f: 480, q: 1.8, gain: 8 }, idle: 1500, redline: 8000, vmax: 275, gears: 6, pops: 0.6, inertia: 0.06,
    whine: { ratio: 8, level: 0.05 },
  }),
  mk({
    id: 'bmw-m1', cat: 'car', tag: 'classic', brand: 'BMW', name: 'M1 Procar', spec: 'Race inline-6, 9k rpm',
    fire: even(6), w: 0.1, sharp: 0.8, rough: 0.04, noise: 0.4, drive: 2.4, lp: [1000, 9500],
    res: { f: 420, q: 1.7, gain: 7 }, idle: 1800, redline: 9000, vmax: 300, gears: 5, pops: 0.5, inertia: 0.06,
  }),
  mk({
    id: 'quattro-s1', cat: 'car', tag: 'fun', brand: 'Audi', name: 'Quattro S1 (Group B)', spec: 'Anti-lag turbo inline-5',
    fire: even(5), w: 0.13, sharp: 0.8, rough: 0.22, noise: 0.75, drive: 3.6, lp: [700, 5500],
    res: { f: 300, q: 1.6, gain: 8 }, idle: 1100, redline: 7500, vmax: 230, gears: 5, pops: 1.0, inertia: 0.08,
    whine: { ratio: 14, level: 0.09 },
  }),
  mk({
    id: 'three-pot', cat: 'car', brand: 'Hatchback', name: '1.0 Three-cylinder', spec: 'Turbo triple, thrummy',
    fire: even(3), w: 0.2, sharp: 0.3, rough: 0.1, noise: 0.35, drive: 2.2, lp: [500, 3500],
    res: { f: 200, q: 1.2, gain: 6 }, idle: 850, redline: 6500, vmax: 190, gears: 5, pops: 0.3, inertia: 0.1,
    whine: { ratio: 11, level: 0.04 },
  }),
  mk({
    id: 'diesel-hatch', cat: 'car', brand: 'Diesel', name: 'Turbo-diesel hatch', spec: 'Inline-4 clatter',
    fire: even(4), w: 0.1, sharp: 0.9, rough: 0.12, noise: 0.8, drive: 3.0, lp: [400, 2200],
    res: { f: 150, q: 1.0, gain: 8 }, idle: 800, redline: 4800, vmax: 210, gears: 6, pops: 0, inertia: 0.2,
    whine: { ratio: 10, level: 0.05 },
  }),
  mk({
    id: 'diesel-truck', cat: 'car', tag: 'fun', brand: 'Diesel', name: 'Big-rig inline-6', spec: 'Heavy truck diesel',
    fire: even(6), w: 0.09, sharp: 0.9, rough: 0.1, noise: 0.85, drive: 3.0, lp: [350, 1800],
    res: { f: 90, q: 1.0, gain: 9 }, idle: 600, redline: 2800, vmax: 130, gears: 8, pops: 0, inertia: 0.4,
    whine: { ratio: 11, level: 0.1 },
  }),

  // ── classic cars ──
  mk({
    id: 'model-t', cat: 'car', tag: 'classic', brand: 'Ford', name: 'Model T', spec: '1920s side-valve four',
    fire: even(4), w: 0.22, sharp: 0.1, rough: 0.2, noise: 0.3, drive: 1.4, lp: [250, 1400],
    res: { f: 100, q: 0.9, gain: 5 }, idle: 450, redline: 2400, vmax: 70, gears: 2, pops: 0, inertia: 0.3,
  }),
  mk({
    id: 'beetle', cat: 'car', tag: 'classic', brand: 'Volkswagen', name: 'Beetle', spec: 'Air-cooled flat-4',
    fire: even(4), w: 0.18, sharp: 0.3, rough: 0.14, noise: 0.4, drive: 2.0, lp: [350, 2200],
    res: { f: 140, q: 1.1, gain: 6 }, idle: 800, redline: 5000, vmax: 120, gears: 4, pops: 0.5, inertia: 0.16,
  }),
  mk({
    id: 'mini-cooper', cat: 'car', tag: 'classic', brand: 'Mini', name: 'Cooper S', spec: '1960s A-series four',
    fire: even(4), w: 0.17, sharp: 0.5, rough: 0.1, noise: 0.4, drive: 2.4, lp: [500, 3600],
    res: { f: 230, q: 1.3, gain: 6 }, idle: 900, redline: 6500, vmax: 135, gears: 4, pops: 0.5, inertia: 0.1,
  }),
  mk({
    id: 'e-type', cat: 'car', tag: 'classic', brand: 'Jaguar', name: 'E-Type', spec: 'XK straight-six',
    fire: even(6), w: 0.12, sharp: 0.35, rough: 0.05, noise: 0.3, drive: 1.9, lp: [450, 3600],
    res: { f: 160, q: 1.2, gain: 7 }, idle: 750, redline: 5500, vmax: 240, gears: 4, pops: 0.4, inertia: 0.16,
  }),
  mk({
    id: 'cobra-427', cat: 'car', tag: 'classic', brand: 'Shelby', name: 'Cobra 427', spec: 'Big-block V8',
    fire: even(8), amps: V8A, w: 0.085, sharp: 0.5, rough: 0.2, noise: 0.5, drive: 3.4, lp: [350, 3200],
    res: { f: 80, q: 1.0, gain: 10 }, idle: 700, redline: 6500, vmax: 260, gears: 4, pops: 1.0, inertia: 0.3,
  }),
  mk({
    id: 'ferrari-250-gto', cat: 'car', tag: 'classic', brand: 'Ferrari', name: '250 GTO', spec: 'Colombo V12',
    fire: even(12), w: 0.06, sharp: 0.55, rough: 0.05, noise: 0.3, drive: 2.0, lp: [600, 6200],
    res: { f: 280, q: 1.4, gain: 7 }, idle: 900, redline: 7500, vmax: 280, gears: 5, pops: 0.5, inertia: 0.12,
  }),
  mk({
    id: '911-aircooled', cat: 'car', tag: 'classic', brand: 'Porsche', name: '911 (air-cooled)', spec: 'Flat-6 with cooling fan',
    fire: even(6), w: 0.11, sharp: 0.4, rough: 0.08, noise: 0.45, drive: 2.3, lp: [500, 4200],
    res: { f: 200, q: 1.2, gain: 6 }, idle: 850, redline: 6800, vmax: 250, gears: 5, pops: 0.3, inertia: 0.12,
    whine: { ratio: 3.5, level: 0.05 },
  }),
  mk({
    id: 'charger-hemi', cat: 'car', tag: 'classic', brand: 'Dodge', name: 'Charger R/T', spec: '426 Hemi V8',
    fire: even(8), amps: bank(1, 0.65, 0.95, 0.7, 1, 0.65, 0.95, 0.7), w: 0.085, sharp: 0.45, rough: 0.2,
    noise: 0.45, drive: 3.2, lp: [380, 3000], res: { f: 90, q: 1.0, gain: 9 }, idle: 650, redline: 5800,
    vmax: 220, gears: 3, pops: 0.8, inertia: 0.3,
  }),
  mk({
    id: '2cv', cat: 'car', tag: 'classic', brand: 'Citroën', name: '2CV', spec: 'Air-cooled flat-twin',
    fire: [0, 360], w: 0.2, sharp: 0.3, rough: 0.18, noise: 0.4, drive: 1.8, lp: [300, 1800],
    res: { f: 130, q: 1.0, gain: 5 }, idle: 700, redline: 4500, vmax: 110, gears: 4, pops: 0.2, inertia: 0.12,
  }),
  mk({
    id: 'stratos', cat: 'car', tag: 'classic', brand: 'Lancia', name: 'Stratos', spec: 'Dino V6 rally legend',
    fire: even(6), w: 0.11, sharp: 0.6, rough: 0.05, noise: 0.35, drive: 2.4, lp: [800, 7000],
    res: { f: 360, q: 1.6, gain: 7 }, idle: 1000, redline: 8000, vmax: 230, gears: 5, pops: 0.6, inertia: 0.08,
  }),

  // ── classic bikes ──
  mk({
    id: 'bullet-350', cat: 'bike', tag: 'classic', brand: 'Royal Enfield', name: 'Bullet 350', spec: 'Classic long-stroke single',
    fire: [0], w: 0.12, sharp: 0.3, rough: 0.14, noise: 0.35, drive: 2.3, lp: [300, 2200],
    res: { f: 110, q: 1.1, gain: 9 }, idle: 800, redline: 5500, vmax: 115, gears: 4, pops: 0.6, inertia: 0.2,
  }),
  mk({
    id: 'bonneville', cat: 'bike', tag: 'classic', brand: 'Triumph', name: 'Bonneville T120', spec: '360° parallel twin',
    fire: [0, 360], w: 0.16, sharp: 0.4, rough: 0.1, noise: 0.3, drive: 2.3, lp: [350, 3200],
    res: { f: 140, q: 1.1, gain: 8 }, idle: 1000, redline: 7000, vmax: 185, gears: 4, pops: 0.6, inertia: 0.12,
  }),
  mk({
    id: 'cb750-four', cat: 'bike', tag: 'classic', brand: 'Honda', name: 'CB750 Four', spec: '1969 inline-4',
    fire: even(4), w: 0.16, sharp: 0.45, rough: 0.05, noise: 0.3, drive: 2.1, lp: [500, 4800],
    res: { f: 280, q: 1.3, gain: 6 }, idle: 1100, redline: 8500, vmax: 195, gears: 5, pops: 0.5, inertia: 0.09,
  }),
  mk({
    id: 'cbx-1000', cat: 'bike', tag: 'classic', brand: 'Honda', name: 'CBX 1000', spec: 'Six-cylinder scream',
    fire: even(6), w: 0.12, sharp: 0.5, rough: 0.03, noise: 0.28, drive: 2.0, lp: [700, 8200],
    res: { f: 380, q: 1.5, gain: 7 }, idle: 1200, redline: 9500, vmax: 220, gears: 5, pops: 0.5, inertia: 0.08,
  }),
  mk({
    id: 'h1-mach3', cat: 'bike', tag: 'classic', brand: 'Kawasaki', name: 'H1 Mach III', spec: '500cc two-stroke triple',
    stroke: 2, fire: even(3, 360), w: 0.22, sharp: 0.8, rough: 0.14, noise: 0.7, drive: 3.4, lp: [700, 6200],
    res: { f: 480, q: 1.8, gain: 9 }, idle: 1500, redline: 8000, vmax: 190, gears: 5, pops: 0.7, inertia: 0.06,
  }),
  mk({
    id: 'rd350', cat: 'bike', tag: 'classic', brand: 'Yamaha', name: 'RD350', spec: 'Two-stroke twin',
    stroke: 2, fire: [0, 180], w: 0.2, sharp: 0.8, rough: 0.12, noise: 0.65, drive: 3.2, lp: [700, 6000],
    res: { f: 450, q: 1.7, gain: 9 }, idle: 1500, redline: 9000, vmax: 170, gears: 6, pops: 0.7, inertia: 0.05,
  }),
  mk({
    id: 'le-mans', cat: 'bike', tag: 'classic', brand: 'Moto Guzzi', name: 'Le Mans', spec: 'Transverse 90° V-twin',
    fire: [0, 270], w: 0.15, sharp: 0.3, rough: 0.12, noise: 0.35, drive: 2.5, lp: [300, 2600],
    res: { f: 100, q: 1.0, gain: 9 }, idle: 900, redline: 7500, vmax: 210, gears: 5, pops: 0.6, inertia: 0.14,
  }),
  mk({
    id: 'black-shadow', cat: 'bike', tag: 'classic', brand: 'Vincent', name: 'Black Shadow', spec: '50° V-twin',
    fire: [0, 410], w: 0.12, sharp: 0.35, rough: 0.18, noise: 0.4, drive: 2.6, lp: [300, 2400],
    res: { f: 90, q: 1.0, gain: 10 }, idle: 700, redline: 5800, vmax: 200, gears: 4, pops: 0.8, inertia: 0.22,
  }),
  mk({
    id: 'vespa-2t', cat: 'bike', tag: 'classic', brand: 'Vespa', name: 'Scooter 2-stroke', spec: 'Ring-ding single',
    stroke: 2, fire: [0], w: 0.22, sharp: 0.7, rough: 0.15, noise: 0.5, drive: 2.6, lp: [600, 4200],
    res: { f: 330, q: 1.5, gain: 8 }, idle: 1800, redline: 6500, vmax: 85, gears: 4, pops: 0.2, inertia: 0.08,
  }),

  // ── fun machines ──
  mk({
    id: 'steam-loco', cat: 'car', tag: 'fun', brand: 'Rails', name: 'Steam locomotive', spec: 'Chuff-chuff-chuff',
    stroke: 2, fire: even(4, 360), w: 0.07, sharp: 0.6, rough: 0.25, noise: 2.6, drive: 2.2, lp: [450, 2600],
    res: { f: 140, q: 0.9, gain: 6 }, idle: 70, redline: 420, vmax: 160, gears: 1, pops: 0, inertia: 0.5,
  }),
  mk({
    id: 'radial-plane', cat: 'car', tag: 'fun', brand: 'Aviation', name: 'Radial prop plane', spec: '9-cylinder radial',
    fire: even(9), w: 0.09, sharp: 0.25, rough: 0.2, noise: 0.5, drive: 2.2, lp: [300, 1800],
    res: { f: 140, q: 1.0, gain: 7 }, idle: 650, redline: 2700, vmax: 300, gears: 1, pops: 0.3, inertia: 0.45,
    whine: { ratio: 1.0, level: 0.1 },
  }),
  mk({
    id: 'farm-tractor', cat: 'car', tag: 'fun', brand: 'Farm', name: 'Two-cylinder tractor', spec: 'Uneven pop-pop-pop',
    fire: [0, 180], w: 0.14, sharp: 0.4, rough: 0.2, noise: 0.4, drive: 2.0, lp: [250, 1200],
    res: { f: 70, q: 1.0, gain: 8 }, idle: 450, redline: 1500, vmax: 45, gears: 4, pops: 0, inertia: 0.5,
  }),
  {
    id: 'alien', cat: 'scifi', tag: 'fun', kind: 'electric', brand: 'Sci-Fi', name: 'Alien Hive', spec: 'Warbling inhuman drone',
    el: { f0: [60, 900], curve: 0.7, h: [1, 0.2, 0.8, 0.1, 0.5, 0.35, 0.15, 0.6], spread: 0.03, trem: [5.5, 0.45], buzz: [23, 0.35], whoosh: 0.3 },
    idle: 700, redline: 9000, vmax: 240, gears: 1, inertia: 0.15, pops: 0, gain: 1,
    lp: [1500, 6000], res: { f: 600, q: 2.0, gain: 6 }, drive: 1.6, w: 0, sharp: 0, rough: 0, noise: 0,
  },
  {
    id: 'hyperdrive', cat: 'scifi', tag: 'fun', kind: 'electric', brand: 'Sci-Fi', name: 'Hyperdrive', spec: 'Rising warp whine',
    el: { f0: [200, 2400], curve: 1.4, h: [1, 0.8, 0.6, 0.45, 0.3, 0.2, 0.14, 0.1, 0.07, 0.05], spread: 0.01, trem: [11, 0.15], buzz: [0, 0], whoosh: 0.35 },
    idle: 600, redline: 10000, vmax: 280, gears: 1, inertia: 0.18, pops: 0, gain: 1,
    lp: [2500, 9000], res: { f: 1200, q: 1.3, gain: 4 }, drive: 1.3, w: 0, sharp: 0, rough: 0, noise: 0,
  },
);

for (const p of PROFILES) {
  if (p.kind === 'engine') {
    const cycle = p.stroke === 2 ? 360 : 720;
    p.fireN = p.fire.map((a) => a / cycle);
    p.ampsN = p.amps || p.fire.map(() => 1);
  }
}

export const byId = (id) => PROFILES.find((p) => p.id === id) || PROFILES[0];
