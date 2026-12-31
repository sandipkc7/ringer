(function (root) {
  'use strict';

  const PLATFORMS = Object.freeze({
    WHATSAPP: 'whatsapp',
    TELEGRAM: 'telegram',
    MESSENGER: 'messenger',
    BUSINESS: 'business'
  });

  const PLATFORM_INFO = Object.freeze({
    whatsapp: Object.freeze({
      id: 'whatsapp',
      displayName: 'WhatsApp Web',
      hostPattern: 'https://web.whatsapp.com/*',
      badgeLabel: 'WA'
    }),
    telegram: Object.freeze({
      id: 'telegram',
      displayName: 'Telegram Web',
      hostPattern: 'https://web.telegram.org/*',
      badgeLabel: 'TG'
    }),
    messenger: Object.freeze({
      id: 'messenger',
      displayName: 'Messenger',
      hostPattern: 'https://www.messenger.com/*',
      badgeLabel: 'FB'
    }),
    business: Object.freeze({
      id: 'business',
      displayName: 'FB Business Inbox',
      hostPattern: 'https://business.facebook.com/latest/inbox/*',
      badgeLabel: 'BS'
    })
  });

  const PLANNED_PLATFORMS = Object.freeze([]);

  const SOUND_PRESETS = Object.freeze([
    Object.freeze({
      id: 'classic-alarm',
      label: 'Classic Alarm',
      description: 'Crisp digital double-pulse',
      path: 'sounds/classic-alarm.wav'
    }),
    Object.freeze({
      id: 'urgent-siren',
      label: 'Urgent Siren',
      description: 'Smooth alternating two-tone sweep',
      path: 'sounds/urgent-siren.wav'
    }),
    Object.freeze({
      id: 'radar-ping',
      label: 'Radar Ping',
      description: 'Clean sonar double-ping',
      path: 'sounds/radar-ping.wav'
    }),
    Object.freeze({
      id: 'soft-chime',
      label: 'Soft Chime',
      description: 'Repeating warm triad bell',
      path: 'sounds/soft-chime.wav'
    })
  ]);

  const DEFAULT_SETTINGS = Object.freeze({
    enabled: true,
    idleTimeoutSeconds: 60,
    alarmDelaySeconds: 0,
    triggerWhenWindowUnfocused: true,
    ignoreMutedChats: true,
    soundId: 'classic-alarm',
    platformSounds: Object.freeze({
      whatsapp: 'default',
      telegram: 'default',
      messenger: 'default',
      business: 'default'
    }),
    volume: 0.8,
    platforms: Object.freeze({
      whatsapp: true,
      telegram: true,
      messenger: true,
      business: true
    }),
    debugLogging: false
  });

  const LIMITS = Object.freeze({
    MIN_IDLE_SECONDS: 5,
    MAX_IDLE_SECONDS: 3600,
    MIN_ALARM_DELAY_SECONDS: 0,
    MAX_ALARM_DELAY_SECONDS: 300,
    MAX_CUSTOM_AUDIO_BYTES: 10 * 1024 * 1024, // 10 MB
    MAX_EVENT_LOG_ENTRIES: 25
  });

  const ACTIVITY_DEFAULTS = Object.freeze({
    MOVE_THRESHOLD_PX: 8,
    THROTTLE_MS: 2000,
    HYDRATION_GRACE_MS: 1500,
    DEDUPE_COOLDOWN_MS: 1200,
    MAX_SEEN_IDS: 500
  });

  const STORAGE_KEYS = Object.freeze({
    SETTINGS: 'ringer_settings',
    SESSION_STATE: 'ringer_session_state'
  });

  const ALARM_NAMES = Object.freeze({
    SNOOZE_END: 'ringer_snooze_end',
    DELAY_PREFIX: 'ringer_delay_tab_'
  });

  const MSG = Object.freeze({
    // Content -> Background
    MESSAGE_SIGNAL: 'RINGER_MESSAGE_SIGNAL',
    USER_ACTIVITY: 'RINGER_USER_ACTIVITY',

    // UI -> Background
    GET_STATE: 'RINGER_GET_STATE',
    UPDATE_SETTINGS: 'RINGER_UPDATE_SETTINGS',
    STOP_TAB_ALARM: 'RINGER_STOP_TAB_ALARM',
    STOP_ALL_ALARMS: 'RINGER_STOP_ALL_ALARMS',
    SNOOZE: 'RINGER_SNOOZE',
    CLEAR_SNOOZE: 'RINGER_CLEAR_SNOOZE',
    FOCUS_TAB: 'RINGER_FOCUS_TAB',
    PREVIEW_SOUND: 'RINGER_PREVIEW_SOUND',
    STOP_PREVIEW: 'RINGER_STOP_PREVIEW',
    UNLOCK_AUDIO: 'RINGER_UNLOCK_AUDIO',
    CUSTOM_SOUND_UPDATED: 'RINGER_CUSTOM_SOUND_UPDATED',
    CLEAR_LOG: 'RINGER_CLEAR_LOG',

    // Background -> Offscreen
    OFFSCREEN_PLAY_ALARM: 'RINGER_OFFSCREEN_PLAY_ALARM',
    OFFSCREEN_STOP_ALARM: 'RINGER_OFFSCREEN_STOP_ALARM',
    OFFSCREEN_SET_VOLUME: 'RINGER_OFFSCREEN_SET_VOLUME',
    OFFSCREEN_PREVIEW_SOUND: 'RINGER_OFFSCREEN_PREVIEW_SOUND',
    OFFSCREEN_STOP_PREVIEW: 'RINGER_OFFSCREEN_STOP_PREVIEW',
    OFFSCREEN_UNLOCK_AUDIO: 'RINGER_OFFSCREEN_UNLOCK_AUDIO',
    OFFSCREEN_GET_STATUS: 'RINGER_OFFSCREEN_GET_STATUS',
    OFFSCREEN_RELOAD_SOURCE: 'RINGER_OFFSCREEN_RELOAD_SOURCE',

    // Offscreen -> Background
    AUDIO_BLOCKED: 'RINGER_AUDIO_BLOCKED',
    AUDIO_READY: 'RINGER_AUDIO_READY'
  });

  const CONTENT_SCRIPT_FILES = Object.freeze({
    whatsapp: Object.freeze([
      'src/shared/constants.js',
      'src/shared/platform-matcher.js',
      'src/shared/unread-tracker.js',
      'src/shared/activity-policy.js',
      'src/content/adapters/whatsapp.js',
      'src/content/core.js'
    ]),
    telegram: Object.freeze([
      'src/shared/constants.js',
      'src/shared/platform-matcher.js',
      'src/shared/unread-tracker.js',
      'src/shared/activity-policy.js',
      'src/content/adapters/telegram.js',
      'src/content/core.js'
    ]),
    messenger: Object.freeze([
      'src/shared/constants.js',
      'src/shared/platform-matcher.js',
      'src/shared/unread-tracker.js',
      'src/shared/activity-policy.js',
      'src/content/adapters/messenger.js',
      'src/content/core.js'
    ]),
    business: Object.freeze([
      'src/shared/constants.js',
      'src/shared/platform-matcher.js',
      'src/shared/unread-tracker.js',
      'src/shared/activity-policy.js',
      'src/content/adapters/business.js',
      'src/content/core.js'
    ])
  });

  const api = {
    PLATFORMS,
    PLATFORM_INFO,
    PLANNED_PLATFORMS,
    SOUND_PRESETS,
    DEFAULT_SETTINGS,
    LIMITS,
    ACTIVITY_DEFAULTS,
    STORAGE_KEYS,
    ALARM_NAMES,
    MSG,
    CONTENT_SCRIPT_FILES
  };

  root.Ringer = Object.assign(root.Ringer || {}, api);
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
})(globalThis);
