'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  normalizeSettings,
  mergeSettings,
  normalizePlatformSoundId,
  resolveSoundIdForPlatform
} = require('../src/shared/settings.js');
const { DEFAULT_SETTINGS } = require('../src/shared/constants.js');

test('normalizeSettings applies defaults and clamps invalid values', () => {
  assert.deepEqual(normalizeSettings(null), DEFAULT_SETTINGS);

  const clamped = normalizeSettings({
    idleTimeoutSeconds: 1,
    alarmDelaySeconds: -10,
    volume: 2.5,
    soundId: 'nonexistent',
    platforms: { whatsapp: false }
  });
  assert.equal(clamped.idleTimeoutSeconds, 5);
  assert.equal(clamped.alarmDelaySeconds, 0);
  assert.equal(clamped.volume, 1);
  assert.equal(clamped.soundId, 'classic-alarm');
  assert.equal(clamped.platforms.whatsapp, false);
  assert.equal(clamped.platforms.telegram, true);
  assert.equal(clamped.platforms.messenger, true);
  assert.equal(clamped.platforms.business, true);
  assert.equal(clamped.platformSounds.whatsapp, 'default');
  assert.equal(clamped.platformSounds.telegram, 'default');
  assert.equal(clamped.platformSounds.messenger, 'default');
  assert.equal(clamped.platformSounds.business, 'default');

  const high = normalizeSettings({
    idleTimeoutSeconds: 99999,
    alarmDelaySeconds: 9999,
    volume: -1,
    soundId: 'custom'
  });
  assert.equal(high.idleTimeoutSeconds, 3600);
  assert.equal(high.alarmDelaySeconds, 300);
  assert.equal(high.volume, 0);
  assert.equal(high.soundId, 'custom');
});

test('mergeSettings merges nested platform toggles and per-site sounds cleanly', () => {
  const initial = normalizeSettings({
    platforms: { whatsapp: true, telegram: true },
    platformSounds: { whatsapp: 'urgent-siren', telegram: 'default' }
  });
  const updated = mergeSettings(initial, {
    platforms: { telegram: false },
    platformSounds: { telegram: 'radar-ping' },
    idleTimeoutSeconds: 30
  });
  assert.equal(updated.platforms.whatsapp, true);
  assert.equal(updated.platforms.telegram, false);
  assert.equal(updated.platformSounds.whatsapp, 'urgent-siren');
  assert.equal(updated.platformSounds.telegram, 'radar-ping');
  assert.equal(updated.idleTimeoutSeconds, 30);
});

test('normalizePlatformSoundId and resolveSoundIdForPlatform handle overrides and fallback', () => {
  assert.equal(normalizePlatformSoundId('default'), 'default');
  assert.equal(normalizePlatformSoundId('invalid-id'), 'default');
  assert.equal(normalizePlatformSoundId('custom'), 'custom');
  assert.equal(normalizePlatformSoundId('soft-chime'), 'soft-chime');

  const settings = normalizeSettings({
    soundId: 'classic-alarm',
    platformSounds: { whatsapp: 'urgent-siren', telegram: 'default' }
  });
  assert.equal(resolveSoundIdForPlatform(settings, 'whatsapp'), 'urgent-siren');
  assert.equal(resolveSoundIdForPlatform(settings, 'telegram'), 'classic-alarm');
  assert.equal(resolveSoundIdForPlatform(settings, null), 'classic-alarm');
});
