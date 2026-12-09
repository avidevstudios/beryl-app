/**
 * Phase UI: ten short original instrumental loops, two for each mood (calm,
 * upbeat, lo-fi, Afro-style beat, acoustic-style), for the song library,
 * so Status and posts have songs to pick in the demo. Everything here is
 * synthesised in code from sine waves and noise: no samples, no recordings,
 * nothing taken from anywhere else. Owned by Avidevstudios.
 *
 *   npm run songs:make-loops -- <folder>
 *
 * Writes ten WAV files of about 30 seconds, a cover for each (PNG), and a seed.json
 * ready for `npm run songs:seed -- <folder>`. The output is the same every
 * time (fixed random seeds), so the files can be made again at any time.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { deflateSync } from "node:zlib";

const RATE = 44_100;
const LICENCE_LINK = "https://github.com/avidevstudios/beryl-app/blob/main/docs/licenses/beryl-original-loops.md";

// ---------------------------------------------------------------------------
// A stereo buffer that wraps around: a note ringing past the end continues at
// the start, so the file loops without a click or a gap.
// ---------------------------------------------------------------------------
class LoopBuffer {
  readonly left: Float32Array;
  readonly right: Float32Array;
  constructor(readonly length: number) {
    this.left = new Float32Array(length);
    this.right = new Float32Array(length);
  }
  /** Adds a mono voice at `start` seconds, panned -1 (left) to 1 (right). */
  add(start: number, samples: Float32Array, pan = 0, gain = 1) {
    const l = Math.cos(((pan + 1) * Math.PI) / 4) * gain;
    const r = Math.sin(((pan + 1) * Math.PI) / 4) * gain;
    const s0 = Math.round(start * RATE);
    for (let i = 0; i < samples.length; i++) {
      const j = (s0 + i) % this.length;
      this.left[j]! += samples[i]! * l;
      this.right[j]! += samples[i]! * r;
    }
  }
}

/** A small seeded random generator (mulberry32), so the noise is the same every run. */
function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const midi = (n: number) => 440 * 2 ** ((n - 69) / 12);

function voice(seconds: number, fn: (t: number, i: number) => number): Float32Array {
  const out = new Float32Array(Math.round(seconds * RATE));
  for (let i = 0; i < out.length; i++) out[i] = fn(i / RATE, i);
  return out;
}

/** Attack, then an exponential fade. */
const env = (t: number, attack: number, decay: number) => (t < attack ? t / attack : Math.exp(-(t - attack) / decay));

// --- Instruments -----------------------------------------------------------

/** Electric piano: a few harmonics, a slow fade and a soft tremolo. */
function epiano(note: number, seconds: number): Float32Array {
  const f = midi(note);
  return voice(seconds, (t) => {
    const e = env(t, 0.006, 0.9) * (1 - Math.max(0, t - (seconds - 0.08)) / 0.08);
    const trem = 1 + 0.08 * Math.sin(2 * Math.PI * 4.2 * t);
    const tone = Math.sin(2 * Math.PI * f * t) + 0.35 * Math.sin(2 * Math.PI * 2 * f * t) * Math.exp(-t * 3) + 0.12 * Math.sin(2 * Math.PI * 3 * f * t) * Math.exp(-t * 6);
    return tone * e * trem * 0.22;
  });
}

/** Bass: a round sine with a little second harmonic. */
function bass(note: number, seconds: number): Float32Array {
  const f = midi(note);
  return voice(seconds, (t) => {
    const e = env(t, 0.004, 0.35) * (t > seconds - 0.03 ? (seconds - t) / 0.03 : 1);
    return (Math.sin(2 * Math.PI * f * t) + 0.25 * Math.sin(2 * Math.PI * 2 * f * t)) * e * 0.5;
  });
}

/** Kick: a sine that drops quickly in pitch. */
function kick(): Float32Array {
  let phase = 0;
  return voice(0.4, (t) => {
    const f = 45 + 85 * Math.exp(-t * 30);
    phase += (2 * Math.PI * f) / RATE;
    return Math.sin(phase) * Math.exp(-t * 9) * 0.9;
  });
}

/** Noise through a simple one-pole high-pass, for hats and shakers. */
function hat(seconds: number, decay: number, seed: number, level = 0.18): Float32Array {
  const rand = rng(seed);
  let prev = 0;
  let prevOut = 0;
  return voice(seconds, (t) => {
    const x = rand() * 2 - 1;
    const y = 0.86 * (prevOut + x - prev);
    prev = x;
    prevOut = y;
    return y * Math.exp(-t / decay) * level;
  });
}

/** Snare or clap: a noise burst with a short tone under it. */
function snare(seed: number): Float32Array {
  const rand = rng(seed);
  return voice(0.3, (t) => (0.55 * (rand() * 2 - 1) * Math.exp(-t * 18) + 0.4 * Math.sin(2 * Math.PI * 190 * t) * Math.exp(-t * 25)) * 0.45);
}

/** Marimba-like pluck: a fundamental and a fast-fading fourth harmonic. */
function pluck(note: number): Float32Array {
  const f = midi(note);
  return voice(0.7, (t) => (Math.sin(2 * Math.PI * f * t) * Math.exp(-t * 6) + 0.3 * Math.sin(2 * Math.PI * 4 * f * t) * Math.exp(-t * 22)) * 0.3);
}

/** Synth arpeggio note: a soft, band-limited saw (six harmonics). */
function arp(note: number, seconds: number): Float32Array {
  const f = midi(note);
  return voice(seconds, (t) => {
    let s = 0;
    for (let h = 1; h <= 6; h++) s += Math.sin(2 * Math.PI * h * f * t) / h;
    return s * env(t, 0.005, 0.12) * 0.16;
  });
}

/** Pad: detuned sines that swell in and out. */
function pad(notes: number[], seconds: number): Float32Array {
  return voice(seconds, (t) => {
    const swell = Math.sin((Math.PI * t) / seconds) ** 1.5;
    let s = 0;
    for (const n of notes) {
      const f = midi(n);
      s += Math.sin(2 * Math.PI * f * 0.997 * t) + Math.sin(2 * Math.PI * f * 1.003 * t);
    }
    return (s / (notes.length * 2)) * swell * 0.22;
  });
}

/** Plucked string (Karplus-Strong): a burst of seeded noise in a short delay line that loses its highs as it rings, like a guitar string. */
function guitar(note: number, seconds: number, seed: number, bright = 0.5, level = 0.32): Float32Array {
  const rand = rng(seed);
  const n = Math.max(2, Math.round(RATE / midi(note)));
  const line = new Float32Array(n);
  let prev = 0;
  for (let i = 0; i < n; i++) {
    const x = rand() * 2 - 1;
    prev = bright * x + (1 - bright) * prev; // a darker pluck for lower brightness
    line[i] = prev;
  }
  const out = new Float32Array(Math.round(seconds * RATE));
  for (let i = 0; i < out.length; i++) {
    const j = i % n;
    const y = line[j]!;
    line[j] = 0.4985 * (y + line[(j + 1) % n]!);
    const fade = i > out.length - 600 ? (out.length - i) / 600 : 1;
    out[i] = y * level * fade;
  }
  return out;
}

/** A strum: the strings one after the other, downwards or upwards. */
function strum(buf: LoopBuffer, start: number, notes: number[], seconds: number, seed: number, down = true, level = 0.32) {
  const order = down ? notes : [...notes].reverse();
  order.forEach((note, k) => buf.add(start + k * 0.012, guitar(note, seconds, seed + k, down ? 0.6 : 0.45, level), -0.25 + (k / notes.length) * 0.5));
}

/** Conga or hand drum: a short tone that drops a little in pitch, with a slap of noise. */
function conga(freq: number, seed: number, level = 0.4): Float32Array {
  const rand = rng(seed);
  let phase = 0;
  return voice(0.35, (t) => {
    phase += (2 * Math.PI * freq * (1 + 0.3 * Math.exp(-t * 40))) / RATE;
    return (Math.sin(phase) * Math.exp(-t * 11) + 0.25 * (rand() * 2 - 1) * Math.exp(-t * 90)) * level;
  });
}

/** Bell: a sine and a bright, slightly out-of-tune overtone that rings on. */
function bell(note: number, level = 0.18): Float32Array {
  const f = midi(note);
  return voice(2.2, (t) => (Math.sin(2 * Math.PI * f * t) * Math.exp(-t * 1.6) + 0.35 * Math.sin(2 * Math.PI * 2.76 * f * t) * Math.exp(-t * 3.5)) * level);
}

/** Vinyl crackle and hiss across the whole loop (lo-fi). */
function crackle(buf: LoopBuffer, seed: number, level = 1) {
  const rand = rng(seed);
  let hiss = 0;
  for (let i = 0; i < buf.length; i++) {
    hiss = 0.92 * hiss + 0.08 * (rand() * 2 - 1);
    let x = hiss * 0.012;
    if (rand() < 0.0005) x += (rand() * 2 - 1) * 0.25;
    buf.left[i]! += x * level;
    buf.right[i]! += x * level * 0.9;
  }
}

// --- The loops ------------------------------------------------------

interface Loop {
  file: string;
  title: string;
  mood: string;
  hue: number;
  render: () => LoopBuffer;
}

/** "Lagoon Drift": slow, warm electric piano chords over a soft beat. 96 bpm, 12 bars, 30 s. */
function lagoonDrift(): LoopBuffer {
  const beat = 60 / 96;
  const bar = beat * 4;
  const buf = new LoopBuffer(Math.round(bar * 12 * RATE));
  const chords = [
    [53, 57, 60, 64], // Fmaj7
    [52, 55, 59, 62], // Em7
    [50, 53, 57, 60], // Dm7
    [48, 52, 55, 59], // Cmaj7
  ];
  const roots = [41, 40, 38, 36];
  for (let b = 0; b < 12; b++) {
    const t = b * bar;
    const c = chords[b % 4]!;
    c.forEach((n, k) => buf.add(t + k * 0.018, epiano(n, bar * 0.95), -0.3 + k * 0.2));
    buf.add(t + beat * 2.5, epiano(c[3]! + 12, beat * 1.2), 0.4, 0.5);
    buf.add(t, bass(roots[b % 4]!, beat * 1.5));
    buf.add(t + beat * 2.5, bass(roots[b % 4]! + 7, beat * 1.2), 0, 0.8);
    buf.add(t, kick());
    buf.add(t + beat * 2.5, kick(), 0, 0.7);
    buf.add(t + beat, snare(100 + b), 0.1, 0.7);
    buf.add(t + beat * 3, snare(200 + b), 0.1, 0.7);
    for (let h = 0; h < 8; h++) buf.add(t + h * (beat / 2) + (h % 2 ? 0.03 : 0), hat(0.12, 0.03, 300 + b * 8 + h, h % 2 ? 0.1 : 0.14), 0.35);
  }
  return buf;
}

/** "Yaba Steps": a bright, bouncing groove with a marimba line. 112 bpm, 14 bars, 30 s. */
function yabaSteps(): LoopBuffer {
  const beat = 60 / 112;
  const bar = beat * 4;
  const sixteenth = beat / 4;
  const buf = new LoopBuffer(Math.round(bar * 14 * RATE));
  const scale = [57, 60, 62, 64, 67, 69, 72]; // A minor pentatonic, up an octave at the top
  const line = [0, 2, 3, 2, 4, 3, 2, 1, 0, 2, 4, 5, 4, 3, 2, 3];
  const bassLine = [45, 45, 48, 43];
  const clave = [0, 3, 6, 10, 12]; // a 3-2 clave in sixteenths
  for (let b = 0; b < 14; b++) {
    const t = b * bar;
    for (const k of [0, 6, 8, 14]) buf.add(t + k * sixteenth, kick(), 0, k === 0 ? 1 : 0.75);
    for (const k of clave) buf.add(t + k * sixteenth, pluck(84), 0.5, 0.35);
    buf.add(t + beat, snare(500 + b), -0.15, 0.55);
    buf.add(t + beat * 3, snare(600 + b), -0.15, 0.55);
    for (let s = 0; s < 16; s++) buf.add(t + s * sixteenth, hat(0.08, 0.02, 700 + b * 16 + s, s % 4 === 2 ? 0.16 : 0.08), -0.45);
    for (let s = 0; s < 16; s += 2) {
      const note = scale[(line[(s + b * 2) % 16]! + (b % 2)) % scale.length]!;
      buf.add(t + s * sixteenth, pluck(note), 0.25);
    }
    const root = bassLine[b % 4]!;
    for (const [k, n] of [
      [0, root],
      [3, root],
      [6, root + 7],
      [10, root + 12],
      [12, root + 10],
    ] as const)
      buf.add(t + k * sixteenth, bass(n, sixteenth * 2.5), 0, 0.85);
  }
  return buf;
}

/** "Night Market": a pulsing synth arpeggio over a wide pad. 128 bpm, 16 bars, 30 s. */
function nightMarket(): LoopBuffer {
  const beat = 60 / 128;
  const bar = beat * 4;
  const buf = new LoopBuffer(Math.round(bar * 16 * RATE));
  const chords = [
    [57, 60, 64, 67], // Am7
    [53, 57, 60, 64], // Fmaj7
    [48, 52, 55, 59], // Cmaj7
    [55, 59, 62, 66], // G with a raised fourth, a little tension
  ];
  for (let b = 0; b < 16; b++) {
    const t = b * bar;
    const c = chords[Math.floor(b / 2) % 4]!;
    if (b % 2 === 0) buf.add(t, pad(c.map((n) => n - 12), bar * 2), 0, 1);
    for (let s = 0; s < 16; s++) {
      const n = c[[0, 1, 2, 3, 2, 1][s % 6]!]! + (s % 8 >= 4 ? 12 : 0);
      buf.add(t + s * (beat / 4), arp(n, beat / 4), s % 2 ? 0.45 : -0.45);
    }
    for (let k = 0; k < 4; k++) buf.add(t + k * beat, kick(), 0, 0.9);
    for (let k = 0; k < 4; k++) buf.add(t + k * beat + beat / 2, hat(0.1, 0.025, 900 + b * 4 + k, 0.15), 0.2);
    buf.add(t + beat, snare(1000 + b), 0, 0.5);
    buf.add(t + beat * 3, snare(1100 + b), 0, 0.5);
    buf.add(t, bass(c[0]! - 24, bar * 0.9), 0, 0.9);
  }
  return buf;
}

/** "Harmattan Morning" (calm): slow pads and bells, no drums. 80 bpm, 10 bars, 30 s. */
function harmattanMorning(): LoopBuffer {
  const bar = (60 / 80) * 4;
  const buf = new LoopBuffer(Math.round(bar * 10 * RATE));
  const chords = [
    [62, 66, 69, 73], // Dmaj7
    [59, 62, 66, 69], // Bm7
    [55, 59, 62, 66], // Gmaj7
    [57, 61, 64, 66], // A6
    [55, 59, 62, 66], // Gmaj7
  ];
  const tune = [74, 76, 78, 81, 83, 86];
  const rand = rng(11);
  for (let p = 0; p < 5; p++) buf.add(p * bar * 2, pad(chords[p]!.map((n) => n - 12), bar * 2.2), 0, 1.2);
  for (let b = 0; b < 10; b++) {
    for (let e = 0; e < 8; e++) if (rand() < 0.38) buf.add(b * bar + e * (bar / 8), bell(tune[Math.floor(rand() * tune.length)]!), rand() * 1.2 - 0.6);
    for (let k = 1; k < 8; k += 2) buf.add(b * bar + k * (bar / 8), hat(0.1, 0.04, 1200 + b * 8 + k, 0.05), 0.3);
  }
  return buf;
}

/** "Still Water" (calm): a soft piano arpeggio over long bass notes. 72 bpm, 9 bars, 30 s. */
function stillWater(): LoopBuffer {
  const beat = 60 / 72;
  const bar = beat * 4;
  const buf = new LoopBuffer(Math.round(bar * 9 * RATE));
  const chords = [
    [48, 55, 62, 64, 71], // Cmaj9
    [45, 52, 59, 60, 67], // Am9
    [41, 48, 55, 57, 64], // Fmaj9
  ];
  for (let b = 0; b < 9; b++) {
    const c = chords[b % 3]!;
    buf.add(b * bar, bass(c[0]! - 12, bar * 0.98), 0, 0.6);
    const pattern = [1, 2, 3, 4, 3, 2, 3, 4];
    pattern.forEach((k, e) => buf.add(b * bar + e * (beat / 2), epiano(c[k]!, beat * 2.2), -0.4 + e * 0.1, 0.6));
  }
  return buf;
}

/** "Sunday Rush" (upbeat): four on the floor, bright chord stabs, a busy bass. 120 bpm, 16 bars, 32 s. */
function sundayRush(): LoopBuffer {
  const beat = 60 / 120;
  const bar = beat * 4;
  const buf = new LoopBuffer(Math.round(bar * 16 * RATE));
  const chords = [
    [60, 64, 67], // C
    [55, 59, 62], // G
    [57, 60, 64], // Am
    [53, 57, 60], // F
  ];
  for (let b = 0; b < 16; b++) {
    const t = b * bar;
    const c = chords[Math.floor(b / 2) % 4]!;
    for (let k = 0; k < 4; k++) {
      buf.add(t + k * beat, kick(), 0, 1);
      buf.add(t + k * beat + beat / 2, hat(0.18, 0.06, 1300 + b * 4 + k, 0.16), 0.3);
      buf.add(t + k * beat + beat / 2, bass(c[0]! - 24, beat * 0.45), 0, 0.9);
      c.forEach((n, j) => buf.add(t + k * beat + beat / 2, arp(n + 12, beat * 0.3), -0.3 + j * 0.3, 0.9));
    }
    buf.add(t + beat, snare(1400 + b), 0, 0.6);
    buf.add(t + beat * 3, snare(1500 + b), 0, 0.6);
  }
  return buf;
}

/** "Rainy Balcony" (lo-fi): dusty electric piano, lazy swung drums, vinyl crackle. 80 bpm, 10 bars, 30 s. */
function rainyBalcony(): LoopBuffer {
  const beat = 60 / 80;
  const bar = beat * 4;
  const swing = beat * 0.12;
  const buf = new LoopBuffer(Math.round(bar * 10 * RATE));
  const chords = [
    [57, 60, 64, 67, 71], // Am9
    [50, 54, 57, 60, 64], // D9
    [55, 59, 62, 66], // Gmaj7
    [48, 52, 55, 59], // Cmaj7
    [52, 56, 59, 62], // E7
  ];
  for (let b = 0; b < 10; b++) {
    const t = b * bar;
    const c = chords[b % 5]!;
    c.forEach((n, k) => buf.add(t + 0.03 + k * 0.025, epiano(n - 12, bar * 0.9), -0.2 + k * 0.1, 0.8));
    buf.add(t, bass(c[0]! - 24, beat * 1.8), 0, 0.8);
    buf.add(t + beat * 2.5 + swing, bass(c[0]! - 17, beat), 0, 0.6);
    buf.add(t, kick(), 0, 0.85);
    buf.add(t + beat * 1.5 + swing, kick(), 0, 0.6);
    buf.add(t + beat * 2.6, kick(), 0, 0.7);
    buf.add(t + beat + 0.04, snare(1600 + b), 0, 0.6);
    buf.add(t + beat * 3 + 0.04, snare(1700 + b), 0, 0.6);
    for (let h = 0; h < 8; h++) buf.add(t + h * (beat / 2) + (h % 2 ? swing : 0), hat(0.1, 0.03, 1800 + b * 8 + h, h % 2 ? 0.07 : 0.11), 0.4);
  }
  crackle(buf, 19);
  return buf;
}

/** "Danfo Groove" (Afro-style beat): congas, shaker, a syncopated bass and short keys. 108 bpm, 14 bars, 31 s. */
function danfoGroove(): LoopBuffer {
  const beat = 60 / 108;
  const bar = beat * 4;
  const s16 = beat / 4;
  const buf = new LoopBuffer(Math.round(bar * 14 * RATE));
  const chords = [
    [62, 65, 69, 72], // Dm7
    [55, 59, 62, 65], // G7
  ];
  for (let b = 0; b < 14; b++) {
    const t = b * bar;
    const c = chords[b % 2]!;
    for (const k of [0, 7, 10]) buf.add(t + k * s16, kick(), 0, k === 0 ? 1 : 0.7);
    buf.add(t + 8 * s16, snare(1900 + b), 0.1, 0.45);
    for (let s = 0; s < 16; s++) buf.add(t + s * s16, hat(0.06, 0.018, 2000 + b * 16 + s, s % 2 ? 0.09 : 0.06), -0.5);
    for (const [k, f] of [
      [2, 220],
      [3, 220],
      [6, 165],
      [11, 220],
      [14, 165],
      [15, 196],
    ] as const)
      buf.add(t + k * s16, conga(f, 2100 + b * 16 + k), 0.45);
    for (const [k, n] of [
      [0, c[0]! - 24],
      [3, c[0]! - 24],
      [6, c[0]! - 17],
      [8, c[0]! - 12],
      [11, c[0]! - 14],
    ] as const)
      buf.add(t + k * s16, bass(n, s16 * 2.2), 0, 0.85);
    for (const k of [2, 6, 10, 14]) c.forEach((n, j) => buf.add(t + k * s16, epiano(n, s16 * 1.2), -0.2 + j * 0.15, 0.55));
  }
  return buf;
}

/** "Porch Strings" (acoustic-style): a strummed guitar with a soft stomp and tambourine. 90 bpm, 12 bars, 32 s. */
function porchStrings(): LoopBuffer {
  const beat = 60 / 90;
  const bar = beat * 4;
  const buf = new LoopBuffer(Math.round(bar * 12 * RATE));
  const shapes = [
    [43, 47, 50, 55, 59, 67], // G
    [40, 47, 52, 55, 59, 64], // Em
    [48, 52, 55, 60, 64], // C
    [50, 57, 62, 66], // D
  ];
  const pattern: [number, boolean][] = [
    [0, true],
    [1, true],
    [1.5, false],
    [2.5, false],
    [3, true],
    [3.5, false],
  ];
  for (let b = 0; b < 12; b++) {
    const t = b * bar;
    const shape = shapes[b % 4]!;
    pattern.forEach(([at, down], k) => strum(buf, t + at * beat, down ? shape : shape.slice(2), beat * 1.1, 2200 + b * 10 + k, down, down ? 0.3 : 0.2));
    buf.add(t, kick(), 0, 0.55);
    buf.add(t + beat * 2, kick(), 0, 0.5);
    buf.add(t + beat, hat(0.22, 0.07, 2300 + b, 0.12), 0.35);
    buf.add(t + beat * 3, hat(0.22, 0.07, 2400 + b, 0.12), 0.35);
  }
  return buf;
}

/** "Market Day Folk" (acoustic-style): a fingerpicked guitar with a little tune on top and a shaker. 96 bpm, 12 bars, 30 s. */
function marketDayFolk(): LoopBuffer {
  const beat = 60 / 96;
  const bar = beat * 4;
  const buf = new LoopBuffer(Math.round(bar * 12 * RATE));
  const chords = [
    [45, 52, 57, 60, 64], // Am
    [41, 48, 53, 57, 60], // F
    [48, 52, 55, 60, 64], // C
    [43, 47, 50, 55, 59], // G
  ];
  const picks = [0, 2, 3, 4, 1, 3, 2, 4];
  const tune = [76, 74, 72, 74, 76, 79, 76, 74, 72, 71, 72, 74];
  for (let b = 0; b < 12; b++) {
    const t = b * bar;
    const c = chords[b % 4]!;
    picks.forEach((k, e) => buf.add(t + e * (beat / 2), guitar(c[k]!, beat * 1.6, 2500 + b * 8 + e, 0.5, 0.3), -0.3 + (k / 4) * 0.6));
    buf.add(t + beat * 1.5, guitar(tune[b]!, beat * 2, 2600 + b, 0.7, 0.22), 0.4);
    buf.add(t + beat * 3, guitar(tune[(b + 5) % 12]!, beat * 1.5, 2700 + b, 0.7, 0.18), 0.4);
    for (let s = 0; s < 8; s++) buf.add(t + s * (beat / 2), hat(0.09, 0.03, 2800 + b * 8 + s, s % 2 ? 0.08 : 0.05), -0.4);
  }
  return buf;
}

/** Ten loops, two for each mood. */
const LOOPS: Loop[] = [
  { file: "harmattan-morning", title: "Harmattan Morning", mood: "calm", hue: 195, render: harmattanMorning },
  { file: "still-water", title: "Still Water", mood: "calm", hue: 210, render: stillWater },
  { file: "night-market", title: "Night Market", mood: "upbeat", hue: 265, render: nightMarket },
  { file: "sunday-rush", title: "Sunday Rush", mood: "upbeat", hue: 340, render: sundayRush },
  { file: "lagoon-drift", title: "Lagoon Drift", mood: "lo-fi", hue: 172, render: lagoonDrift },
  { file: "rainy-balcony", title: "Rainy Balcony", mood: "lo-fi", hue: 230, render: rainyBalcony },
  { file: "yaba-steps", title: "Yaba Steps", mood: "Afro-style beat", hue: 32, render: yabaSteps },
  { file: "danfo-groove", title: "Danfo Groove", mood: "Afro-style beat", hue: 48, render: danfoGroove },
  { file: "porch-strings", title: "Porch Strings", mood: "acoustic-style", hue: 20, render: porchStrings },
  { file: "market-day-folk", title: "Market Day Folk", mood: "acoustic-style", hue: 90, render: marketDayFolk },
];

// --- WAV -------------------------------------------------------------------

/** 16-bit stereo PCM WAV, peak at -1 dBFS with a gentle soft clip. */
export function toWav(buf: LoopBuffer): Buffer {
  // A DC blocker (one-pole high-pass near 5 Hz), run round the loop twice so it starts settled and the loop point stays seamless.
  for (const ch of [buf.left, buf.right]) {
    let x1 = 0;
    let y1 = 0;
    for (let pass = 0; pass < 2; pass++) {
      for (let i = 0; i < buf.length; i++) {
        const x = ch[i]!;
        const y = x - x1 + 0.9993 * y1;
        x1 = x;
        y1 = y;
        if (pass === 1) ch[i] = y;
      }
    }
  }
  let peak = 0;
  for (let i = 0; i < buf.length; i++) peak = Math.max(peak, Math.abs(buf.left[i]!), Math.abs(buf.right[i]!));
  const gain = peak > 0 ? 0.89 / peak : 1;
  const data = Buffer.alloc(buf.length * 4);
  for (let i = 0; i < buf.length; i++) {
    const l = Math.tanh(buf.left[i]! * gain * 1.1) / Math.tanh(1.1);
    const r = Math.tanh(buf.right[i]! * gain * 1.1) / Math.tanh(1.1);
    data.writeInt16LE(Math.round(Math.max(-1, Math.min(1, l)) * 32767), i * 4);
    data.writeInt16LE(Math.round(Math.max(-1, Math.min(1, r)) * 32767), i * 4 + 2);
  }
  const header = Buffer.alloc(44);
  header.write("RIFF", 0);
  header.writeUInt32LE(36 + data.length, 4);
  header.write("WAVE", 8);
  header.write("fmt ", 12);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20); // PCM
  header.writeUInt16LE(2, 22); // stereo
  header.writeUInt32LE(RATE, 24);
  header.writeUInt32LE(RATE * 4, 28);
  header.writeUInt16LE(4, 32);
  header.writeUInt16LE(16, 34);
  header.write("data", 36);
  header.writeUInt32LE(data.length, 40);
  return Buffer.concat([header, data]);
}

// --- Cover (PNG) -------------------------------------------------------------

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
function crc32(bytes: Buffer): number {
  let c = 0xffffffff;
  for (const b of bytes) c = CRC_TABLE[(c ^ b) & 0xff]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(type: string, body: Buffer): Buffer {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(body.length);
  const typed = Buffer.concat([Buffer.from(type, "ascii"), body]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(typed));
  return Buffer.concat([len, typed, crc]);
}

function hsl(h: number, s: number, l: number): [number, number, number] {
  const a = s * Math.min(l, 1 - l);
  const f = (n: number) => {
    const k = (n + h / 30) % 12;
    return Math.round(255 * (l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1))));
  };
  return [f(0), f(8), f(4)];
}

/** A 512 px square cover: navy, with soft rings of the loop's colour and a row of sound bars. */
export function cover(hue: number, seed: number): Buffer {
  const size = 512;
  const rand = rng(seed);
  const bars = Array.from({ length: 24 }, () => 0.15 + rand() * 0.7);
  const raw = Buffer.alloc((size * 3 + 1) * size);
  const [br, bg, bb] = [0, 16, 32]; // #001020
  const [cr, cg, cb] = hsl(hue, 0.9, 0.55);
  for (let y = 0; y < size; y++) {
    raw[y * (size * 3 + 1)] = 0; // no filter
    for (let x = 0; x < size; x++) {
      const dx = x - size * 0.5;
      const dy = y - size * 0.42;
      const d = Math.sqrt(dx * dx + dy * dy) / size;
      let a = Math.max(0, 0.55 - d) * 0.9 * (0.6 + 0.4 * Math.cos(d * 60));
      const col = Math.floor((x - 64) / 16);
      if (x >= 64 && x < 448 && col >= 0 && col < 24 && (x - 64) % 16 < 10) {
        const h = bars[col]! * 120;
        if (y > 400 - h && y < 400) a = 0.95;
      }
      const o = y * (size * 3 + 1) + 1 + x * 3;
      raw[o] = Math.round(br + (cr - br) * a);
      raw[o + 1] = Math.round(bg + (cg - bg) * a);
      raw[o + 2] = Math.round(bb + (cb - bb) * a);
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // RGB
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", ihdr), chunk("IDAT", deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
}

function main() {
  const folder = process.argv.slice(2).find((a) => !a.startsWith("--"));
  if (!folder) {
    console.error("Usage: npm run songs:make-loops -- <folder>");
    process.exit(1);
  }
  mkdirSync(folder, { recursive: true });
  const songs = LOOPS.map((loop, i) => {
    const buf = loop.render();
    writeFileSync(join(folder, `${loop.file}.wav`), toWav(buf));
    writeFileSync(join(folder, `${loop.file}.png`), cover(loop.hue, 42 + i));
    console.log(`wrote ${loop.file}.wav (${loop.mood}, ${(buf.length / RATE).toFixed(1)} s) and ${loop.file}.png`);
    return {
      title: loop.title,
      artist: "Avidevstudios",
      licenceName: "Original, owned by Avidevstudios",
      licenceLink: LICENCE_LINK,
      audio: `${loop.file}.wav`,
      cover: `${loop.file}.png`,
    };
  });
  writeFileSync(join(folder, "seed.json"), `${JSON.stringify({ songs }, null, 2)}\n`);
  console.log(`wrote seed.json. Next: npm run songs:seed -- ${folder}`);
}

if (process.argv[1] && /make-original-loops/.test(process.argv[1])) main();
