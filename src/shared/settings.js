(function (root) {
  'use strict';

  const constants =
    typeof module !== 'undefined' && module.exports
      ? require('./constants.js')
      : root.Ringer;

  const { DEFAULT_SETTINGS, SOUND_PRESETS, LIMITS } = constants;
  const VALID_PRESET_IDS = new Set(SOUND_PRESETS.map((p) => p.id));

  function clampNumber(value, min, max, fallback) {
    const num = Number(value);
    if (!Number.isFinite(num)) return fallback;
    return Math.min(max, Math.max(min, num));
  }

  function normalizeSoundId(soundId) {
    if (soundId === 'custom') return 'custom';
    if (typeof soundId === 'string' && VALID_PRESET_IDS.has(soundId)) {
      return soundId;
    }
    return DEFAULT_SETTINGS.soundId;
  }

  function normalizePlatformSoundId(soundId) {
    if (soundId === 'default' || soundId === '' || soundId == null) {
      return 'default';
    }
    if (soundId === 'custom') return 'custom';
    if (typeof soundId === 'string' && VALID_PRESET_IDS.has(soundId)) {
      return soundId;
    }
    return 'default';
  }

  function resolveSoundIdForPlatform(settings, platform) {
    const normalized = normalizeSettings(settings);
    if (platform && normalized.platformSounds && normalized.platformSounds[platform]) {
      const override = normalized.platformSounds[platform];
      if (override && override !== 'default') {
        return override;
      }
    }
    return normalized.soundId;
  }

  function normalizeSettings(input) {
    const raw = input && typeof input === 'object' ? input : {};
    const rawPlatforms =
      raw.platforms && typeof raw.platforms === 'object' ? raw.platforms : {};
    const rawPlatformSounds =
      raw.platformSounds && typeof raw.platformSounds === 'object' ? raw.platformSounds : {};

    return {
      enabled:
        typeof raw.enabled === 'boolean' ? raw.enabled : DEFAULT_SETTINGS.enabled,
      idleTimeoutSeconds: Math.round(
        clampNumber(
          raw.idleTimeoutSeconds,
          LIMITS.MIN_IDLE_SECONDS,
          LIMITS.MAX_IDLE_SECONDS,
          DEFAULT_SETTINGS.idleTimeoutSeconds
        )
      ),
      alarmDelaySeconds: Math.round(
        clampNumber(
          raw.alarmDelaySeconds,
          LIMITS.MIN_ALARM_DELAY_SECONDS,
          LIMITS.MAX_ALARM_DELAY_SECONDS,
          DEFAULT_SETTINGS.alarmDelaySeconds
        )
      ),
      triggerWhenWindowUnfocused:
        typeof raw.triggerWhenWindowUnfocused === 'boolean'
          ? raw.triggerWhenWindowUnfocused
          : DEFAULT_SETTINGS.triggerWhenWindowUnfocused,
      ignoreMutedChats:
        typeof raw.ignoreMutedChats === 'boolean'
          ? raw.ignoreMutedChats
          : DEFAULT_SETTINGS.ignoreMutedChats,
      soundId: normalizeSoundId(raw.soundId),
      platformSounds: {
        whatsapp: normalizePlatformSoundId(rawPlatformSounds.whatsapp),
        telegram: normalizePlatformSoundId(rawPlatformSounds.telegram),
        messenger: normalizePlatformSoundId(rawPlatformSounds.messenger),
        business: normalizePlatformSoundId(rawPlatformSounds.business)
      },
      volume: Number(clampNumber(raw.volume, 0, 1, DEFAULT_SETTINGS.volume).toFixed(2)),
      platforms: {
        whatsapp:
          typeof rawPlatforms.whatsapp === 'boolean'
            ? rawPlatforms.whatsapp
            : DEFAULT_SETTINGS.platforms.whatsapp,
        telegram:
          typeof rawPlatforms.telegram === 'boolean'
            ? rawPlatforms.telegram
            : DEFAULT_SETTINGS.platforms.telegram,
        messenger:
          typeof rawPlatforms.messenger === 'boolean'
            ? rawPlatforms.messenger
            : DEFAULT_SETTINGS.platforms.messenger,
        business:
          typeof rawPlatforms.business === 'boolean'
            ? rawPlatforms.business
            : DEFAULT_SETTINGS.platforms.business
      },
      debugLogging:
        typeof raw.debugLogging === 'boolean'
          ? raw.debugLogging
          : DEFAULT_SETTINGS.debugLogging
    };
  }

  function mergeSettings(current, patch) {
    const base = normalizeSettings(current);
    const nextPatch = patch && typeof patch === 'object' ? patch : {};
    const merged = {
      ...base,
      ...nextPatch,
      platforms: {
        ...base.platforms,
        ...(nextPatch.platforms && typeof nextPatch.platforms === 'object'
          ? nextPatch.platforms
          : {})
      },
      platformSounds: {
        ...base.platformSounds,
        ...(nextPatch.platformSounds && typeof nextPatch.platformSounds === 'object'
          ? nextPatch.platformSounds
          : {})
      }
    };
    return normalizeSettings(merged);
  }

  function getPresetById(soundId) {
    return SOUND_PRESETS.find((p) => p.id === soundId) || null;
  }

  const api = {
    normalizeSettings,
    mergeSettings,
    normalizeSoundId,
    normalizePlatformSoundId,
    resolveSoundIdForPlatform,
    getPresetById
  };

  root.Ringer = Object.assign(root.Ringer || {}, api);
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
})(globalThis);
