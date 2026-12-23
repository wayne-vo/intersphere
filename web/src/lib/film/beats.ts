/**
 * Finds the beat of a song, so that pictures change with the music. Plain signal processing in the page:
 * how suddenly the sound changes (onsets), the tempo that repeats in it, and then the beats that fit both best
 * (dynamic programming after Ellis, "Beat Tracking by Dynamic Programming").
 */
export interface Beats {
  /** Seconds. */
  times: number[];
  /** Index of the first beat that starts a bar; every fourth after it does, too. */
  downbeat: number;
  /** Seconds between two beats. */
  period: number;
  /** Loudness for every second of the song. */
  loud: number[];
}

const RATE = 22050;
const SIZE = 1024;
const HOP = 256;
/** Films take at most two minutes, plus room to choose the part. */
const MAX_SECONDS = 180;
const FPS = RATE / HOP;

/** Real input, magnitudes of the lower half. */
function makeFft(n: number) {
  const bits = Math.log2(n);
  const rev = Uint16Array.from({ length: n }, (_, i) => {
    let r = 0;
    for (let b = 0; b < bits; b++) r |= ((i >> b) & 1) << (bits - 1 - b);
    return r;
  });
  const cos = Float32Array.from({ length: n / 2 }, (_, i) => Math.cos((2 * Math.PI * i) / n));
  const sin = Float32Array.from({ length: n / 2 }, (_, i) => Math.sin((2 * Math.PI * i) / n));
  const re = new Float32Array(n);
  const im = new Float32Array(n);
  return (input: Float32Array, at: number, window: Float32Array, out: Float32Array) => {
    for (let i = 0; i < n; i++) {
      re[rev[i]] = (input[at + i] ?? 0) * window[i];
      im[i] = 0;
    }
    for (let len = 2; len <= n; len <<= 1) {
      const half = len >> 1;
      const step = n / len;
      for (let s = 0; s < n; s += len)
        for (let k = 0; k < half; k++) {
          const c = cos[k * step];
          const d = sin[k * step];
          const a = s + k;
          const b = a + half;
          const tr = re[b] * c + im[b] * d;
          const ti = im[b] * c - re[b] * d;
          re[b] = re[a] - tr;
          im[b] = im[a] - ti;
          re[a] += tr;
          im[a] += ti;
        }
    }
    for (let i = 0; i < n / 2; i++) out[i] = Math.hypot(re[i], im[i]);
  };
}

function mono(buffer: AudioBuffer): Float32Array {
  const seconds = Math.min(buffer.duration, MAX_SECONDS);
  const out = new Float32Array(Math.floor(seconds * RATE));
  const step = buffer.sampleRate / RATE;
  const channels = Array.from({ length: Math.min(2, buffer.numberOfChannels) }, (_, i) => buffer.getChannelData(i));
  for (let i = 0; i < out.length; i++) {
    const from = Math.floor(i * step);
    const to = Math.max(from + 1, Math.floor((i + 1) * step));
    let sum = 0;
    for (const ch of channels) for (let j = from; j < to; j++) sum += ch[j] ?? 0;
    out[i] = sum / ((to - from) * channels.length);
  }
  return out;
}

const pause = () => new Promise((r) => setTimeout(r));

export async function findBeats(buffer: AudioBuffer): Promise<Beats> {
  const x = mono(buffer);
  await pause();
  const frames = Math.max(1, Math.floor((x.length - SIZE) / HOP));
  const fft = makeFft(SIZE);
  const window = Float32Array.from({ length: SIZE }, (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / SIZE));
  // Bands that get wider upwards, like hearing.
  const BANDS = 32;
  const edges = Array.from({ length: BANDS + 1 }, (_, i) => Math.round(Math.exp(Math.log(2) + (Math.log(SIZE / 2) - Math.log(2)) * (i / BANDS))));
  const mag = new Float32Array(SIZE / 2);
  let prev = new Float32Array(BANDS);
  let cur = new Float32Array(BANDS);
  const onset = new Float32Array(frames);
  const bass = new Float32Array(frames);
  for (let f = 0; f < frames; f++) {
    // Often enough that a phone keeps reacting.
    if (f % 800 === 799) await pause();
    fft(x, f * HOP, window, mag);
    for (let b = 0; b < BANDS; b++) {
      let sum = 0;
      const to = Math.max(edges[b] + 1, edges[b + 1]);
      for (let k = edges[b]; k < to; k++) sum += mag[k];
      cur[b] = Math.log1p(20 * (sum / (to - edges[b])));
      const up = cur[b] - prev[b];
      if (f && up > 0) {
        onset[f] += up;
        if (b < 10) bass[f] += up;
      }
    }
    [prev, cur] = [cur, prev];
  }
  normalise(onset);
  normalise(bass);

  const period = tempo(onset);
  const beats = track(onset, period);
  // Quiet beginnings and endings have no onsets: go on at the same pace.
  const spb = period / FPS;
  const times = beats.map((f) => (f * HOP + SIZE / 2) / RATE);
  if (!times.length) times.push(0);
  while (times[0] - spb > 0) times.unshift(times[0] - spb);
  while (times[times.length - 1] + spb < buffer.duration) times.push(times[times.length - 1] + spb);

  // A bar most likely starts where the bass sets in.
  const strength = [0, 0, 0, 0];
  times.forEach((time, i) => {
    const f = Math.round((time * RATE - SIZE / 2) / HOP);
    let best = 0;
    for (let d = -3; d <= 3; d++) best = Math.max(best, (bass[f + d] ?? 0) + 0.5 * (onset[f + d] ?? 0));
    strength[i % 4] += best;
  });

  const loud: number[] = [];
  for (let s = 0; s * RATE < x.length; s++) {
    let sum = 0;
    const part = x.subarray(s * RATE, (s + 1) * RATE);
    for (const v of part) sum += v * v;
    loud.push(Math.sqrt(sum / part.length));
  }
  return { times, downbeat: strength.indexOf(Math.max(...strength)), period: spb, loud };
}

/** Takes the local average away and brings the rest to a common size. */
function normalise(x: Float32Array) {
  const reach = Math.round(FPS * 0.75);
  const sums = new Float64Array(x.length + 1);
  for (let i = 0; i < x.length; i++) sums[i + 1] = sums[i] + x[i];
  let power = 0;
  for (let i = 0; i < x.length; i++) {
    const a = Math.max(0, i - reach);
    const b = Math.min(x.length, i + reach);
    x[i] = Math.max(0, x[i] - (sums[b] - sums[a]) / (b - a));
    power += x[i] * x[i];
  }
  const scale = Math.sqrt(power / x.length) || 1;
  for (let i = 0; i < x.length; i++) x[i] /= scale;
}

/** Frames per beat: the repetition that is strongest, near a tempo people would tap to. */
function tempo(onset: Float32Array): number {
  const corr = (lag: number) => {
    let sum = 0;
    for (let i = lag; i < onset.length; i++) sum += onset[i] * onset[i - lag];
    return sum / Math.max(1, onset.length - lag);
  };
  const from = Math.floor((60 / 170) * FPS);
  const to = Math.ceil((60 / 55) * FPS);
  const at = Array.from({ length: to * 4 + 3 }, (_, lag) => (lag >= from - 1 ? corr(lag) : 0));
  let best = from;
  let score = -1;
  for (let lag = from; lag <= to; lag++) {
    // Bars and half bars repeat, too: that tells the beat from other repetitions.
    const wide = (l: number) => Math.max(at[l - 1], at[l], at[l + 1]);
    const s = (at[lag] + 0.5 * wide(lag * 2) + 0.25 * wide(lag * 4)) * Math.exp(-0.5 * (Math.log2((60 * FPS) / lag / 105) / 0.9) ** 2);
    if (s > score) [best, score] = [lag, s];
  }
  // More exact than whole frames: the peak of four beats, divided by four.
  let four = best * 4;
  for (let l = best * 4 - 2; l <= best * 4 + 2; l++) if (at[l] > at[four]) four = l;
  return four / 4;
}

function track(onset: Float32Array, period: number): number[] {
  const n = onset.length;
  const score = new Float32Array(n);
  const from = new Int32Array(n).fill(-1);
  const TIGHT = 100;
  const lo = Math.round(period / 2);
  const hi = Math.round(period * 2);
  const cost = Float32Array.from({ length: hi + 1 }, (_, d) => (d < lo ? 0 : -TIGHT * Math.log(d / period) ** 2));
  for (let i = 0; i < n; i++) {
    let best = 0;
    let arg = -1;
    for (let d = lo; d <= hi && d <= i; d++) {
      const s = score[i - d] + cost[d];
      if (s > best) [best, arg] = [s, i - d];
    }
    score[i] = onset[i] + best;
    from[i] = arg;
  }
  // The best end lies within the last beat or two.
  let end = n - 1;
  for (let i = Math.max(0, n - Math.round(period * 1.5)); i < n; i++) if (score[i] > score[end]) end = i;
  const out: number[] = [];
  for (let i = end; i >= 0; i = from[i]) out.push(i);
  return out.reverse();
}
