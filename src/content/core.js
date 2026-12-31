(function () {
  'use strict';

  const FLAG = '__RINGER_INITIALIZED__';
  if (window[FLAG]) return;
  window[FLAG] = true;

  const Ringer = globalThis.Ringer;
  if (!Ringer || !Array.isArray(Ringer.adapters)) return;

  const {
    MSG,
    STORAGE_KEYS,
    DEFAULT_SETTINGS,
    ACTIVITY_DEFAULTS,
    createTitleTracker,
    isRealMouseMove
  } = Ringer;

  let currentUrl;
  try {
    currentUrl = new URL(window.location.href);
  } catch {
    return;
  }

  const adapter = Ringer.adapters.find((item) => item.matches(currentUrl));
  if (!adapter) return;

  let settings = {
    ...DEFAULT_SETTINGS,
    platforms: { ...DEFAULT_SETTINGS.platforms }
  };
  let lastActivityAt = Date.now();
  let lastSentActivityAt = 0;
  let lastMousePos = null;
  let titleObserver = null;
  let headObserver = null;
  let adapterCleanup = null;
  const recentDedupeKeys = new Map();

  function safeSendMessage(payload) {
    try {
      if (!chrome.runtime || !chrome.runtime.id) return;
      chrome.runtime.sendMessage(payload, () => {
        // Silence benign "receiving end does not exist" after extension reload
        void chrome.runtime.lastError;
      });
    } catch {
      // Extension context invalidated; cleanup happens lazily
    }
  }

  function loadSettings() {
    try {
      chrome.storage.local.get(STORAGE_KEYS.SETTINGS, (data) => {
        if (chrome.runtime.lastError) return;
        const stored = data && data[STORAGE_KEYS.SETTINGS];
        if (stored && typeof stored === 'object') {
          settings = {
            ...DEFAULT_SETTINGS,
            ...stored,
            platforms: {
              ...DEFAULT_SETTINGS.platforms,
              ...(stored.platforms || {})
            }
          };
        }
      });
    } catch {
      // Ignore context invalidation
    }
  }

  if (chrome.storage && chrome.storage.onChanged) {
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area === 'local' && changes[STORAGE_KEYS.SETTINGS]) {
        const next = changes[STORAGE_KEYS.SETTINGS].newValue;
        if (next && typeof next === 'object') {
          settings = {
            ...DEFAULT_SETTINGS,
            ...next,
            platforms: {
              ...DEFAULT_SETTINGS.platforms,
              ...(next.platforms || {})
            }
          };
        }
      }
    });
  }

  function pruneDedupe(now) {
    for (const [key, ts] of recentDedupeKeys.entries()) {
      if (now - ts > ACTIVITY_DEFAULTS.DEDUPE_COOLDOWN_MS * 4) {
        recentDedupeKeys.delete(key);
      }
    }
  }

  function emitSignal(signal) {
    const now = Date.now();
    pruneDedupe(now);
    const dedupeKey = signal && signal.dedupeKey ? String(signal.dedupeKey) : '';
    if (dedupeKey) {
      const prev = recentDedupeKeys.get(dedupeKey);
      if (prev && now - prev < ACTIVITY_DEFAULTS.DEDUPE_COOLDOWN_MS) {
        return;
      }
      recentDedupeKeys.set(dedupeKey, now);
    }

    if (settings.debugLogging) {
      console.log('[Ringer]', adapter.id, 'signal:', signal && signal.signalType, {
        idleMs: Math.max(0, now - lastActivityAt),
        isVisible: document.visibilityState === 'visible',
        hasFocus: document.hasFocus(),
        dedupeKey
      });
    }

    safeSendMessage({
      type: MSG.MESSAGE_SIGNAL,
      platform: adapter.id,
      signalType: (signal && signal.signalType) || 'unknown',
      idleMs: Math.max(0, now - lastActivityAt),
      isVisible: document.visibilityState === 'visible',
      hasFocus: document.hasFocus(),
      ts: now
    });
  }

  function recordActivity(forceSend = false) {
    const now = Date.now();
    const wasLongIdle = now - lastActivityAt >= ACTIVITY_DEFAULTS.THROTTLE_MS;
    lastActivityAt = now;

    // Immediately notify SW if recovering from >= 2s pause so ringing stops instantaneously
    if (forceSend || wasLongIdle || now - lastSentActivityAt >= ACTIVITY_DEFAULTS.THROTTLE_MS) {
      lastSentActivityAt = now;
      safeSendMessage({
        type: MSG.USER_ACTIVITY,
        platform: adapter.id,
        ts: now
      });
    }
  }

  function onMouseMove(event) {
    const nextPos = { x: event.clientX, y: event.clientY };
    if (!lastMousePos) {
      lastMousePos = nextPos;
      return;
    }
    if (isRealMouseMove(lastMousePos, nextPos, ACTIVITY_DEFAULTS.MOVE_THRESHOLD_PX)) {
      lastMousePos = nextPos;
      recordActivity(false);
    }
  }

  function onDirectInteraction() {
    recordActivity(true);
  }

  function attachActivityListeners() {
    const passive = { passive: true, capture: true };
    // Intentionally omit 'scroll' because incoming messages auto-scroll chat feeds
    // and must not be mistaken for real user activity.
    window.addEventListener('mousemove', onMouseMove, passive);
    window.addEventListener('mousedown', onDirectInteraction, passive);
    window.addEventListener('pointerdown', onDirectInteraction, passive);
    window.addEventListener('keydown', onDirectInteraction, passive);
    window.addEventListener('wheel', onDirectInteraction, passive);
    window.addEventListener('touchstart', onDirectInteraction, passive);
  }

  function attachTitleObserver() {
    const tracker = createTitleTracker();
    tracker.update(document.title);

    function checkTitle() {
      const res = tracker.update(document.title);
      if (res.isIncrease) {
        emitSignal({
          signalType: 'title',
          dedupeKey: `${adapter.id}-title-${res.count}`
        });
      }
    }

    let currentTitleEl = document.querySelector('head > title');
    if (currentTitleEl) {
      titleObserver = new MutationObserver(checkTitle);
      titleObserver.observe(currentTitleEl, {
        childList: true,
        subtree: true,
        characterData: true
      });
    }

    // Re-attach if SPA replaces <title> element
    const head = document.head || document.querySelector('head');
    if (head) {
      headObserver = new MutationObserver(() => {
        const nextTitleEl = document.querySelector('head > title');
        if (nextTitleEl && nextTitleEl !== currentTitleEl) {
          currentTitleEl = nextTitleEl;
          if (titleObserver) titleObserver.disconnect();
          titleObserver = new MutationObserver(checkTitle);
          titleObserver.observe(currentTitleEl, {
            childList: true,
            subtree: true,
            characterData: true
          });
        }
        checkTitle();
      });
      headObserver.observe(head, { childList: true });
    }
  }

  function onWindowMessage(event) {
    if (event.source !== window) return;
    const data = event.data;
    if (!data || data.source !== 'ringer-ext' || data.type !== 'RINGER_NOTIFICATION') {
      return;
    }
    emitSignal({
      signalType: 'notification',
      dedupeKey: `${adapter.id}-notif-${Math.floor((data.ts || Date.now()) / 1500)}`
    });
  }

  function cleanup() {
    if (adapterCleanup) {
      adapterCleanup();
      adapterCleanup = null;
    }
    if (titleObserver) titleObserver.disconnect();
    if (headObserver) headObserver.disconnect();
    window.removeEventListener('message', onWindowMessage);
  }

  loadSettings();
  attachActivityListeners();
  attachTitleObserver();
  window.addEventListener('message', onWindowMessage);
  window.addEventListener('pagehide', cleanup);

  // Heartbeat initial activity so SW knows this tab started active only if user was here
  safeSendMessage({
    type: MSG.USER_ACTIVITY,
    platform: adapter.id,
    ts: lastActivityAt
  });

  if (document.body) {
    adapterCleanup = adapter.start({
      constants: { ACTIVITY_DEFAULTS },
      getSettings: () => settings,
      emitSignal
    });
  }
})();
