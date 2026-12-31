import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

let failures = 0;

function fail(msg) {
  console.error(`[FAIL] ${msg}`);
  failures++;
}

function pass(msg) {
  console.log(`[OK]   ${msg}`);
}

function assertExists(relPath, label) {
  const full = path.join(ROOT, relPath);
  if (!fs.existsSync(full)) {
    fail(`${label}: missing file ${relPath}`);
    return false;
  }
  return true;
}

function walkJsFiles(dir) {
  const results = [];
  if (!fs.existsSync(dir)) return results;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...walkJsFiles(full));
    } else if (entry.name.endsWith('.js') || entry.name.endsWith('.mjs')) {
      results.push(full);
    }
  }
  return results;
}

// 1. Validate manifest.json and every referenced path
const manifestPath = path.join(ROOT, 'manifest.json');
const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
if (manifest.manifest_version !== 3) {
  fail(`manifest_version must be 3, got ${manifest.manifest_version}`);
} else {
  pass('manifest.json is MV3');
}

const referenced = [
  manifest.background?.service_worker,
  manifest.action?.default_popup,
  manifest.options_page,
  ...Object.values(manifest.icons || {}),
  ...Object.values(manifest.action?.default_icon || {})
].filter(Boolean);

for (const cs of manifest.content_scripts || []) {
  referenced.push(...(cs.js || []));
  referenced.push(...(cs.css || []));
}

for (const rel of new Set(referenced)) {
  assertExists(rel, 'manifest ref');
}
assertExists('src/offscreen/offscreen.html', 'offscreen doc');
assertExists('src/offscreen/offscreen.js', 'offscreen script');
pass(`Verified ${new Set(referenced).size} manifest file references`);

// 2. Syntax check all JS/MJS files using node --check
const jsFiles = [
  ...walkJsFiles(path.join(ROOT, 'src')),
  ...walkJsFiles(path.join(ROOT, 'tests')),
  ...walkJsFiles(path.join(ROOT, 'scripts'))
];
let syntaxOk = 0;
for (const file of jsFiles) {
  const res = spawnSync(process.execPath, ['--check', file], { encoding: 'utf8' });
  if (res.status !== 0) {
    fail(`Syntax error in ${path.relative(ROOT, file)}:\n${res.stderr}`);
  } else {
    syntaxOk++;
  }
}
pass(`Syntax checked ${syntaxOk} JavaScript files`);

// 3. Validate PNG icons (signature + exact dimensions)
const PNG_SIG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
for (const size of [16, 32, 48, 128]) {
  const rel = `icons/icon-${size}.png`;
  if (!assertExists(rel, 'icon')) continue;
  const buf = fs.readFileSync(path.join(ROOT, rel));
  if (!buf.subarray(0, 8).equals(PNG_SIG)) {
    fail(`${rel}: invalid PNG signature`);
    continue;
  }
  const width = buf.readUInt32BE(16);
  const height = buf.readUInt32BE(20);
  if (width !== size || height !== size) {
    fail(`${rel}: expected ${size}x${size}, got ${width}x${height}`);
  } else {
    pass(`${rel} valid (${width}x${height}, ${buf.length} bytes)`);
  }
}

// 4. Validate WAV presets (RIFF/WAVE + non-silent RMS + duration >= 0.5s)
const expectedWavs = [
  'sounds/classic-alarm.wav',
  'sounds/urgent-siren.wav',
  'sounds/radar-ping.wav',
  'sounds/soft-chime.wav'
];
for (const rel of expectedWavs) {
  if (!assertExists(rel, 'sound')) continue;
  const buf = fs.readFileSync(path.join(ROOT, rel));
  const riff = buf.toString('ascii', 0, 4);
  const wave = buf.toString('ascii', 8, 12);
  const sampleRate = buf.readUInt32LE(24);
  const bitsPerSample = buf.readUInt16LE(34);
  const dataSize = buf.readUInt32LE(40);
  if (riff !== 'RIFF' || wave !== 'WAVE' || bitsPerSample !== 16) {
    fail(`${rel}: invalid PCM16 WAV header`);
    continue;
  }
  const sampleCount = dataSize / 2;
  const duration = sampleCount / sampleRate;
  let sumSq = 0;
  for (let i = 0; i < sampleCount; i++) {
    const s = buf.readInt16LE(44 + i * 2) / 32768;
    sumSq += s * s;
  }
  const rms = Math.sqrt(sumSq / sampleCount);
  if (duration < 0.5 || rms < 0.01) {
    fail(`${rel}: invalid duration (${duration.toFixed(2)}s) or silent RMS (${rms.toFixed(4)})`);
  } else {
    pass(`${rel} valid (${duration.toFixed(2)}s, ${sampleRate} Hz, RMS=${rms.toFixed(3)})`);
  }
}

if (failures > 0) {
  console.error(`\nVerification failed with ${failures} issue(s).`);
  process.exit(1);
}
console.log('\nAll verification checks passed!');
