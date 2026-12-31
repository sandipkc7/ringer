import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const OUT_DIR = path.resolve(__dirname, '..', 'sounds');
const SAMPLE_RATE = 22050;
const TWO_PI = Math.PI * 2;

function clamp(value, min = -1, max = 1) {
  return Math.max(min, Math.min(max, value));
}

function envelope(localTime, duration, attackSec = 0.008, releaseSec = 0.02) {
  if (localTime < 0 || localTime > duration) return 0;
  let gain = 1;
  if (attackSec > 0 && localTime < attackSec) {
    gain = Math.min(gain, localTime / attackSec);
  }
  if (releaseSec > 0 && duration - localTime < releaseSec) {
    gain = Math.min(gain, (duration - localTime) / releaseSec);
  }
  return gain;
}

function renderWav(durationSec, sampleFn) {
  const numSamples = Math.floor(durationSec * SAMPLE_RATE);
  const dataSize = numSamples * 2; // 16-bit mono
  const buffer = Buffer.alloc(44 + dataSize);

  buffer.write('RIFF', 0);
  buffer.writeUInt32LE(36 + dataSize, 4);
  buffer.write('WAVE', 8);
  buffer.write('fmt ', 12);
  buffer.writeUInt32LE(16, 16); // PCM chunk size
  buffer.writeUInt16LE(1, 20); // AudioFormat = PCM
  buffer.writeUInt16LE(1, 22); // NumChannels = mono
  buffer.writeUInt32LE(SAMPLE_RATE, 24);
  buffer.writeUInt32LE(SAMPLE_RATE * 2, 28); // ByteRate
  buffer.writeUInt16LE(2, 32); // BlockAlign
  buffer.writeUInt16LE(16, 34); // BitsPerSample
  buffer.write('data', 36);
  buffer.writeUInt32LE(dataSize, 40);

  for (let i = 0; i < numSamples; i++) {
    const t = i / SAMPLE_RATE;
    const raw = clamp(sampleFn(t, durationSec));
    buffer.writeInt16LE(Math.round(raw * 32767), 44 + i * 2);
  }
  return buffer;
}

// 1. Classic Alarm: crisp digital clock double-double pulse
function makeClassicAlarm() {
  const duration = 2.0;
  const pulses = [
    { start: 0.05, len: 0.14, freq: 880 },
    { start: 0.24, len: 0.14, freq: 880 },
    { start: 0.43, len: 0.14, freq: 1108.73 },
    { start: 0.62, len: 0.18, freq: 1108.73 },
    { start: 1.05, len: 0.14, freq: 880 },
    { start: 1.24, len: 0.14, freq: 880 },
    { start: 1.43, len: 0.14, freq: 1108.73 },
    { start: 1.62, len: 0.18, freq: 1108.73 }
  ];

  return renderWav(duration, (t) => {
    let out = 0;
    for (const p of pulses) {
      if (t >= p.start && t <= p.start + p.len) {
        const lt = t - p.start;
        const env = envelope(lt, p.len, 0.008, 0.02);
        // Slightly warm square-ish harmonic tone
        const tone =
          0.62 * Math.sin(TWO_PI * p.freq * lt) +
          0.20 * Math.sin(TWO_PI * p.freq * 2 * lt) +
          0.12 * Math.sin(TWO_PI * p.freq * 3 * lt);
        out += 0.68 * env * tone;
      }
    }
    return out;
  });
}

// 2. Urgent Siren: smooth alternating two-tone sweep
function makeUrgentSiren() {
  const duration = 1.6;
  return renderWav(duration, (t) => {
    // Seamless periodic glide between 640 Hz and 980 Hz
    const phase = Math.sin(TWO_PI * (t / duration) - Math.PI / 2) * 0.5 + 0.5;
    const freq = 640 + 340 * phase;
    // Integrate analytic phase for glitch-free continuous frequency sweep:
    // integral of (640 + 170 - 170*cos(2*pi*t/T)) = 810*t - (170*T/(2*pi))*sin(2*pi*t/T)
    const omega = TWO_PI / duration;
    const integratedPhase = TWO_PI * 810 * t - (TWO_PI * 170 / omega) * Math.sin(omega * t);
    const wave =
      0.65 * Math.sin(integratedPhase) +
      0.22 * Math.sin(integratedPhase * 2) +
      0.08 * Math.sin(integratedPhase * 3);
    // Gentle amplitude pulse synced to sweep
    const amp = 0.55 + 0.25 * (freq - 640) / 340;
    return amp * wave * 0.72;
  });
}

// 3. Radar Ping: clean sonar double-ping with resonant tail
function makeRadarPing() {
  const duration = 2.0;
  const pings = [
    { start: 0.04, freq: 1046.5, decay: 5.5, gain: 0.75 },
    { start: 0.34, freq: 1318.5, decay: 4.5, gain: 0.62 }
  ];

  return renderWav(duration, (t) => {
    let out = 0;
    for (const p of pings) {
      if (t >= p.start) {
        const lt = t - p.start;
        const attack = Math.min(1, lt / 0.006);
        const tail = Math.exp(-p.decay * lt);
        const tone =
          0.78 * Math.sin(TWO_PI * p.freq * lt) +
          0.16 * Math.sin(TWO_PI * p.freq * 2.0 * lt) * Math.exp(-3 * lt) +
          0.06 * Math.sin(TWO_PI * p.freq * 3.01 * lt) * Math.exp(-5 * lt);
        out += p.gain * attack * tail * tone;
      }
    }
    // Smooth loop boundary fade on last 15ms
    if (t > duration - 0.015) {
      out *= (duration - t) / 0.015;
    }
    return out;
  });
}

// 4. Soft Chime: warm repeating triad bell arpeggio
function makeSoftChime() {
  const duration = 2.4;
  const notes = [
    { start: 0.05, freq: 523.25, decay: 2.8, gain: 0.45 }, // C5
    { start: 0.25, freq: 659.25, decay: 2.8, gain: 0.42 }, // E5
    { start: 0.45, freq: 783.99, decay: 2.6, gain: 0.40 }, // G5
    { start: 0.68, freq: 1046.50, decay: 2.2, gain: 0.48 } // C6
  ];

  return renderWav(duration, (t) => {
    let out = 0;
    for (const n of notes) {
      if (t >= n.start) {
        const lt = t - n.start;
        const attack = Math.min(1, lt / 0.012);
        const tail = Math.exp(-n.decay * lt);
        const bell =
          0.74 * Math.sin(TWO_PI * n.freq * lt) +
          0.18 * Math.sin(TWO_PI * n.freq * 2.0 * lt) * Math.exp(-2.2 * lt) +
          0.08 * Math.sin(TWO_PI * n.freq * 3.98 * lt) * Math.exp(-4.5 * lt);
        out += n.gain * attack * tail * bell;
      }
    }
    if (t > duration - 0.025) {
      out *= (duration - t) / 0.025;
    }
    return out;
  });
}

fs.mkdirSync(OUT_DIR, { recursive: true });

const assets = [
  ['classic-alarm.wav', makeClassicAlarm()],
  ['urgent-siren.wav', makeUrgentSiren()],
  ['radar-ping.wav', makeRadarPing()],
  ['soft-chime.wav', makeSoftChime()]
];

for (const [name, wav] of assets) {
  const fullPath = path.join(OUT_DIR, name);
  fs.writeFileSync(fullPath, wav);
  console.log(`Generated ${name} (${wav.length} bytes)`);
}
