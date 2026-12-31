'use strict';

importScripts(
  '/src/shared/constants.js',
  '/src/shared/settings.js',
  '/src/shared/platform-matcher.js',
  '/src/shared/unread-tracker.js',
  '/src/shared/activity-policy.js',
  '/src/shared/alarm-state.js'
);

const {
  STORAGE_KEYS,
  ALARM_NAMES,
  MSG,
  LIMITS,
  CONTENT_SCRIPT_FILES,
  normalizeSettings,
  mergeSettings,
  resolveSoundIdForPlatform,
  matchPlatform,
  createTitleTracker,
  shouldTriggerAlarm,
  shouldStopAlarmOnActivity,
  createEmptyState,
  addRingingTab,
  removeRingingTab,
  clearAllRinging,
  applySnooze,
  clearSnooze,
  isSnoozed,
  isActivelyRinging,
  getActiveRingingEntry,
  getBadgeState
} = globalThis.Ringer;

const NOTIFICATION_PREFIX = 'ringer-tab-';
const AUDIO_BLOCKED_NOTIFICATION_ID = 'ringer-audio-blocked';
const OFFSCREEN_URL = 'src/offscreen/offscreen.html';

let creatingOffscreenPromise = null;
let stateLock = Promise.resolve();
const pendingTimers = new Map();

function delayAlarmName(tabId) {
  return `${ALARM_NAMES.DELAY_PREFIX}${tabId}`;
}

function clearPendingTimer(tabId) {
  const key = String(tabId);
  const timerId = pendingTimers.get(key);
  if (timerId !== undefined) {
    clearTimeout(timerId);
    pendingTimers.delete(key);
  }
}

async function cancelPendingForTab(session, tabId) {
  const key = String(tabId);
  clearPendingTimer(tabId);
  await chrome.alarms.clear(delayAlarmName(tabId));
  if (session && session.pendingTabs && session.pendingTabs[key]) {
    delete session.pendingTabs[key];
    return true;
  }
  return false;
}

async function cancelAllPending(session) {
  const ids = new Set(Object.keys(pendingTimers));
  if (session && session.pendingTabs) {
    for (const key of Object.keys(session.pendingTabs)) {
      ids.add(key);
    }
    session.pendingTabs = {};
  }
  for (const key of ids) {
    clearPendingTimer(key);
    await chrome.alarms.clear(delayAlarmName(key));
  }
}

function schedulePendingPromotion(tabId, triggerAt) {
  const key = String(tabId);
  clearPendingTimer(tabId);
  chrome.alarms.create(delayAlarmName(tabId), { when: triggerAt });
  const delayMs = Math.max(0, triggerAt - Date.now());
  const timerId = setTimeout(() => {
    pendingTimers.delete(key);
    promotePendingTab(Number(tabId));
  }, delayMs);
  pendingTimers.set(key, timerId);
}

function withStateLock(fn) {
  const run = stateLock.then(fn, fn);
  stateLock = run.catch(() => {});
  return run;
}

function createInitialSessionData() {
  return {
    ...createEmptyState(),
    titleBaselines: {},
    lastActivityByTab: {},
    audioBlocked: false,
    audioError: null,
    eventLog: []
  };
}

async function getSettings() {
  const data = await chrome.storage.local.get(STORAGE_KEYS.SETTINGS);
  return normalizeSettings(data[STORAGE_KEYS.SETTINGS]);
}

async function saveSettings(next) {
  const normalized = normalizeSettings(next);
  await chrome.storage.local.set({ [STORAGE_KEYS.SETTINGS]: normalized });
  return normalized;
}

async function getSessionData() {
  const data = await chrome.storage.session.get(STORAGE_KEYS.SESSION_STATE);
  const raw = data[STORAGE_KEYS.SESSION_STATE];
  if (!raw || typeof raw !== 'object') {
    return createInitialSessionData();
  }
  return {
    ringingTabs: raw.ringingTabs && typeof raw.ringingTabs === 'object' ? raw.ringingTabs : {},
    pendingTabs: raw.pendingTabs && typeof raw.pendingTabs === 'object' ? raw.pendingTabs : {},
    snoozedUntil: Number.isFinite(raw.snoozedUntil) ? raw.snoozedUntil : null,
    titleBaselines:
      raw.titleBaselines && typeof raw.titleBaselines === 'object' ? raw.titleBaselines : {},
    lastActivityByTab:
      raw.lastActivityByTab && typeof raw.lastActivityByTab === 'object'
        ? raw.lastActivityByTab
        : {},
    audioBlocked: Boolean(raw.audioBlocked),
    audioError: raw.audioError || null,
    eventLog: Array.isArray(raw.eventLog) ? raw.eventLog : []
  };
}

async function saveSessionData(session) {
  await chrome.storage.session.set({ [STORAGE_KEYS.SESSION_STATE]: session });
  return session;
}

function appendLog(session, settings, entry) {
  if (!settings.debugLogging && entry.outcome !== 'triggered' && entry.outcome !== 'audio_blocked') {
    return;
  }
  const logEntry = {
    ts: Date.now(),
    platform: entry.platform || 'system',
    signalType: entry.signalType || 'info',
    tabId: Number.isFinite(entry.tabId) ? entry.tabId : null,
    outcome: entry.outcome || ''
  };
  session.eventLog = [logEntry, ...(session.eventLog || [])].slice(
    0,
    LIMITS.MAX_EVENT_LOG_ENTRIES
  );
}

async function hasOffscreenDocument() {
  const fullUrl = chrome.runtime.getURL(OFFSCREEN_URL);
  if (typeof chrome.runtime.getContexts === 'function') {
    const contexts = await chrome.runtime.getContexts({
      contextTypes: ['OFFSCREEN_DOCUMENT'],
      documentUrls: [fullUrl]
    });
    return contexts.length > 0;
  }
  if (chrome.offscreen && typeof chrome.offscreen.hasDocument === 'function') {
    return chrome.offscreen.hasDocument();
  }
  return false;
}

async function ensureOffscreenDocument() {
  if (await hasOffscreenDocument()) {
    return;
  }
  if (creatingOffscreenPromise) {
    await creatingOffscreenPromise;
    return;
  }
  creatingOffscreenPromise = chrome.offscreen
    .createDocument({
      url: OFFSCREEN_URL,
      reasons: ['AUDIO_PLAYBACK'],
      justification: 'Play continuous looping alarm sound when a new message arrives.'
    })
    .catch((err) => {
      // Tolerate benign race if Chrome reports document already exists
      if (!String(err && err.message).includes('Only a single offscreen')) {
        throw err;
      }
    })
    .finally(() => {
      creatingOffscreenPromise = null;
    });

  await creatingOffscreenPromise;
}

async function sendToOffscreen(type, payload = {}, createIfMissing = true) {
  if (createIfMissing) {
    await ensureOffscreenDocument();
  } else if (!(await hasOffscreenDocument())) {
    return { ok: true, skipped: true };
  }

  try {
    return await chrome.runtime.sendMessage({
      target: 'offscreen',
      type,
      ...payload
    });
  } catch (err) {
    return { ok: false, error: err ? err.message : String(err) };
  }
}

async function syncBadge(session, settings) {
  const badge = getBadgeState(session, Date.now(), {
    enabled: settings.enabled,
    audioBlocked: session.audioBlocked
  });
  await Promise.all([
    chrome.action.setBadgeText({ text: badge.text }),
    chrome.action.setBadgeBackgroundColor({ color: badge.color }),
    chrome.action.setTitle({ title: badge.title })
  ]);
}

async function clearTabNotification(tabId) {
  try {
    await chrome.notifications.clear(NOTIFICATION_PREFIX + tabId);
  } catch {
    // Ignore missing notification
  }
}

async function clearAllTabNotifications(tabIds) {
  await Promise.all(tabIds.map((id) => clearTabNotification(id)));
}

async function showRingingNotification(entry) {
  const platformName =
    entry.platform === 'whatsapp'
      ? 'WhatsApp Web'
      : entry.platform === 'telegram'
        ? 'Telegram Web'
        : entry.platform === 'messenger'
          ? 'Messenger'
          : entry.platform === 'business'
            ? 'FB Business Inbox'
            : 'Messaging Tab';

  const reasonText =
    entry.reason === 'tab_idle'
      ? 'Tab was inactive'
      : entry.reason === 'window_unfocused'
        ? 'Chrome window was unfocused'
        : 'Tab was in the background';

  try {
    await chrome.notifications.create(NOTIFICATION_PREFIX + entry.tabId, {
      type: 'basic',
      iconUrl: chrome.runtime.getURL('icons/icon-128.png'),
      title: `New message on ${platformName}`,
      message: `${reasonText}. Open the tab and interact to silence the alarm.`,
      priority: 2,
      requireInteraction: true,
      buttons: [{ title: 'Open Tab' }, { title: 'Stop Alarm' }]
    });
  } catch {
    // Ignore notification errors in restricted OS modes
  }
}

async function showAudioBlockedNotification() {
  try {
    await chrome.notifications.create(AUDIO_BLOCKED_NOTIFICATION_ID, {
      type: 'basic',
      iconUrl: chrome.runtime.getURL('icons/icon-128.png'),
      title: 'Ringer alarm sound was blocked by Chrome',
      message: 'Click the Ringer toolbar icon and tap "Enable & Test Audio" to unlock sound.',
      priority: 2,
      requireInteraction: true
    });
  } catch {
    // Ignore notification failures
  }
}

async function syncAudioState(session, settings) {
  const now = Date.now();
  if (isActivelyRinging(session, now)) {
    const activeEntry = getActiveRingingEntry(session);
    const soundId = resolveSoundIdForPlatform(settings, activeEntry ? activeEntry.platform : null);
    const res = await sendToOffscreen(
      MSG.OFFSCREEN_PLAY_ALARM,
      {
        soundId,
        volume: settings.volume
      },
      true
    );
    if (res && res.blocked) {
      session.audioBlocked = true;
      session.audioError = res.error || 'Autoplay blocked by browser';
      appendLog(session, settings, {
        platform: 'system',
        signalType: 'audio',
        outcome: 'audio_blocked'
      });
      await showAudioBlockedNotification();
    } else if (res && res.ok) {
      session.audioBlocked = false;
      session.audioError = null;
      await chrome.notifications.clear(AUDIO_BLOCKED_NOTIFICATION_ID).catch(() => {});
    }
  } else {
    await sendToOffscreen(MSG.OFFSCREEN_STOP_ALARM, {}, false);
  }
}

async function queryTabAndWindow(tabId) {
  try {
    const tab = await chrome.tabs.get(tabId);
    const win = await chrome.windows.get(tab.windowId);
    return { tab, win };
  } catch {
    return null;
  }
}

async function promotePendingTab(tabId) {
  return withStateLock(async () => {
    const [settings, session] = await Promise.all([getSettings(), getSessionData()]);
    const tabKey = String(tabId);
    const pending = session.pendingTabs[tabKey];
    if (!pending) return { ok: true, promoted: false };

    clearPendingTimer(tabId);
    await chrome.alarms.clear(delayAlarmName(tabId));
    delete session.pendingTabs[tabKey];

    const now = Date.now();
    if (!settings.enabled || !settings.platforms?.[pending.platform] || isSnoozed(session, now)) {
      await saveSessionData(session);
      await syncBadge(session, settings);
      return { ok: true, promoted: false };
    }

    const info = await queryTabAndWindow(tabId);
    if (!info) {
      await saveSessionData(session);
      await syncBadge(session, settings);
      return { ok: true, promoted: false };
    }

    const alreadyRinging = Boolean(session.ringingTabs[tabKey]);
    const nextState = addRingingTab(session, {
      tabId,
      platform: pending.platform,
      title: info.tab.title || pending.title,
      url: info.tab.url || pending.url,
      startedAt: now,
      lastSignalAt: now,
      signalType: pending.signalType,
      reason: pending.reason
    });
    session.ringingTabs = nextState.ringingTabs;

    appendLog(session, settings, {
      platform: pending.platform,
      signalType: pending.signalType,
      tabId,
      outcome: 'triggered'
    });

    await syncAudioState(session, settings);
    await saveSessionData(session);
    await syncBadge(session, settings);

    if (!alreadyRinging) {
      await showRingingNotification(session.ringingTabs[tabKey]);
    }

    return { ok: true, promoted: true };
  });
}

async function handleMessageSignal(tabId, message) {
  return withStateLock(async () => {
    const info = await queryTabAndWindow(tabId);
    if (!info) return { ok: false, reason: 'tab_gone' };

    const { tab, win } = info;
    const platformObj = matchPlatform(tab.url);
    if (!platformObj) return { ok: false, reason: 'unsupported_url' };

    const [settings, session] = await Promise.all([getSettings(), getSessionData()]);
    const now = Date.now();

    // Auto-clear expired snooze if alarm wakeup hasn't fired yet
    if (session.snoozedUntil && session.snoozedUntil <= now) {
      session.snoozedUntil = null;
      await chrome.alarms.clear(ALARM_NAMES.SNOOZE_END);
    }

    const tabKey = String(tabId);
    let idleMs;
    if (Number.isFinite(message.idleMs)) {
      idleMs = message.idleMs;
    } else if (Number.isFinite(session.lastActivityByTab[tabKey])) {
      idleMs = Math.max(0, now - session.lastActivityByTab[tabKey]);
    } else {
      // Unknown activity from SW-only title backup while tab is active & focused:
      // treat as active until content script reports inactivity.
      idleMs = 0;
    }

    const decision = shouldTriggerAlarm({
      settings,
      platform: platformObj.id,
      now,
      snoozedUntil: session.snoozedUntil,
      tabActive: Boolean(tab.active),
      windowFocused: Boolean(win.focused),
      idleMs
    });

    if (!decision.trigger) {
      appendLog(session, settings, {
        platform: platformObj.id,
        signalType: message.signalType || 'unknown',
        tabId,
        outcome: `ignored: ${decision.reason}`
      });
      await saveSessionData(session);
      await syncBadge(session, settings);
      return { ok: true, triggered: false, reason: decision.reason };
    }

    const alreadyRinging = Boolean(session.ringingTabs[tabKey]);
    const delaySeconds = Number(settings.alarmDelaySeconds) || 0;

    // If not already ringing and a global alarm delay is configured, queue it
    if (!alreadyRinging && delaySeconds > 0) {
      if (session.pendingTabs[tabKey]) {
        // Keep the existing earlier triggerAt so burst messages never push the delay forward
        return { ok: true, triggered: false, pending: true, reason: 'already_delayed' };
      }
      const triggerAt = now + delaySeconds * 1000;
      session.pendingTabs[tabKey] = {
        tabId,
        platform: platformObj.id,
        title: tab.title || platformObj.displayName,
        url: tab.url || '',
        signalType: message.signalType || 'unknown',
        reason: decision.reason,
        queuedAt: now,
        triggerAt
      };
      appendLog(session, settings, {
        platform: platformObj.id,
        signalType: message.signalType || 'unknown',
        tabId,
        outcome: `delayed_${delaySeconds}s`
      });
      await saveSessionData(session);
      await syncBadge(session, settings);
      schedulePendingPromotion(tabId, triggerAt);
      return { ok: true, triggered: false, pending: true, triggerAt };
    }

    const nextState = addRingingTab(session, {
      tabId,
      platform: platformObj.id,
      title: tab.title || platformObj.displayName,
      url: tab.url || '',
      startedAt: now,
      lastSignalAt: now,
      signalType: message.signalType || 'unknown',
      reason: decision.reason
    });
    session.ringingTabs = nextState.ringingTabs;

    appendLog(session, settings, {
      platform: platformObj.id,
      signalType: message.signalType || 'unknown',
      tabId,
      outcome: 'triggered'
    });

    await syncAudioState(session, settings);
    await saveSessionData(session);
    await syncBadge(session, settings);

    if (!alreadyRinging) {
      await showRingingNotification(session.ringingTabs[tabKey]);
    }

    return { ok: true, triggered: true, reason: decision.reason };
  });
}

async function handleUserActivity(tabId, message) {
  return withStateLock(async () => {
    const [settings, session] = await Promise.all([getSettings(), getSessionData()]);
    const now = Date.now();
    const activityAt =
      Number.isFinite(message.ts) && message.ts <= now + 5000 ? message.ts : now;
    const tabKey = String(tabId);
    session.lastActivityByTab[tabKey] = activityAt;

    const ringingEntry = session.ringingTabs[tabKey];
    const pendingEntry = session.pendingTabs[tabKey];
    if (!ringingEntry && !pendingEntry) {
      await saveSessionData(session);
      return { ok: true, stopped: false };
    }

    const info = await queryTabAndWindow(tabId);
    if (!info) {
      await cancelPendingForTab(session, tabId);
      const next = removeRingingTab(session, tabId);
      session.ringingTabs = next.ringingTabs;
      await syncAudioState(session, settings);
      await saveSessionData(session);
      await syncBadge(session, settings);
      await clearTabNotification(tabId);
      return { ok: true, stopped: true };
    }

    if (pendingEntry && info.tab.active && info.win.focused && activityAt > pendingEntry.queuedAt) {
      await cancelPendingForTab(session, tabId);
      appendLog(session, settings, {
        platform: pendingEntry.platform,
        signalType: 'activity',
        tabId,
        outcome: 'delay_cancelled'
      });
      await saveSessionData(session);
      await syncBadge(session, settings);
      if (!ringingEntry) {
        return { ok: true, stopped: true };
      }
    }

    if (!ringingEntry) {
      await saveSessionData(session);
      return { ok: true, stopped: false };
    }

    const stop = shouldStopAlarmOnActivity({
      ringingEntry,
      tabActive: Boolean(info.tab.active),
      windowFocused: Boolean(info.win.focused),
      activityAt
    });

    if (stop) {
      const next = removeRingingTab(session, tabId);
      session.ringingTabs = next.ringingTabs;
      appendLog(session, settings, {
        platform: ringingEntry.platform,
        signalType: 'activity',
        tabId,
        outcome: 'stopped'
      });
      await syncAudioState(session, settings);
      await saveSessionData(session);
      await syncBadge(session, settings);
      await clearTabNotification(tabId);
      return { ok: true, stopped: true };
    }

    await saveSessionData(session);
    return { ok: true, stopped: false };
  });
}

async function stopTabAlarm(tabId, outcomeLabel = 'stopped_manual') {
  return withStateLock(async () => {
    const [settings, session] = await Promise.all([getSettings(), getSessionData()]);
    const tabKey = String(tabId);
    const entry = session.ringingTabs[tabKey];
    const hadPending = await cancelPendingForTab(session, tabId);
    if (!entry && !hadPending) return { ok: true, changed: false };

    session.ringingTabs = removeRingingTab(session, tabId).ringingTabs;
    if (entry) {
      appendLog(session, settings, {
        platform: entry.platform,
        signalType: 'manual',
        tabId,
        outcome: outcomeLabel
      });
    } else if (hadPending) {
      appendLog(session, settings, {
        platform: 'system',
        signalType: 'manual',
        tabId,
        outcome: 'delay_cancelled'
      });
    }
    await syncAudioState(session, settings);
    await saveSessionData(session);
    await syncBadge(session, settings);
    await clearTabNotification(tabId);
    return { ok: true, changed: true };
  });
}

async function stopAllAlarms() {
  return withStateLock(async () => {
    const [settings, session] = await Promise.all([getSettings(), getSessionData()]);
    const prevIds = Object.keys(session.ringingTabs).map((k) => Number(k));
    await cancelAllPending(session);
    session.ringingTabs = clearAllRinging(session).ringingTabs;
    if (prevIds.length > 0) {
      appendLog(session, settings, {
        platform: 'system',
        signalType: 'manual',
        outcome: 'stopped_all'
      });
    }
    await sendToOffscreen(MSG.OFFSCREEN_STOP_ALARM, {}, false);
    await saveSessionData(session);
    await syncBadge(session, settings);
    await clearAllTabNotifications(prevIds);
    return { ok: true };
  });
}

async function snoozeAlarms(minutes) {
  return withStateLock(async () => {
    const mins = Math.max(1, Math.min(240, Number(minutes) || 5));
    const untilTs = Date.now() + mins * 60 * 1000;
    const [settings, session] = await Promise.all([getSettings(), getSessionData()]);
    const prevIds = Object.keys(session.ringingTabs).map((k) => Number(k));
    await cancelAllPending(session);
    const next = applySnooze(session, untilTs);
    session.ringingTabs = next.ringingTabs;
    session.snoozedUntil = next.snoozedUntil;

    appendLog(session, settings, {
      platform: 'system',
      signalType: 'snooze',
      outcome: `snoozed_${mins}m`
    });

    await chrome.alarms.create(ALARM_NAMES.SNOOZE_END, { when: untilTs });
    await sendToOffscreen(MSG.OFFSCREEN_STOP_ALARM, {}, false);
    await saveSessionData(session);
    await syncBadge(session, settings);
    await clearAllTabNotifications(prevIds);
    return { ok: true, snoozedUntil: untilTs };
  });
}

async function clearActiveSnooze() {
  return withStateLock(async () => {
    const [settings, session] = await Promise.all([getSettings(), getSessionData()]);
    session.snoozedUntil = clearSnooze(session).snoozedUntil;
    await chrome.alarms.clear(ALARM_NAMES.SNOOZE_END);
    await saveSessionData(session);
    await syncBadge(session, settings);
    return { ok: true };
  });
}

async function focusTab(tabId, clearAlarmAfterFocus) {
  try {
    const tab = await chrome.tabs.get(tabId);
    await chrome.windows.update(tab.windowId, { focused: true });
    await chrome.tabs.update(tabId, { active: true });
    if (clearAlarmAfterFocus) {
      await stopTabAlarm(tabId, 'opened_from_notification');
    }
    return { ok: true };
  } catch {
    await stopTabAlarm(tabId, 'tab_gone');
    return { ok: false, error: 'Tab is no longer open.' };
  }
}

const MONITORED_URL_PATTERNS = [
  'https://web.whatsapp.com/*',
  'https://web.telegram.org/*',
  'https://www.messenger.com/*',
  'https://messenger.com/*',
  'https://www.facebook.com/messages/*',
  'https://business.facebook.com/latest/inbox/*',
  'https://business.facebook.com/*/inbox/*'
];

async function injectIntoOpenTabs() {
  const tabs = await chrome.tabs.query({
    url: MONITORED_URL_PATTERNS
  });

  for (const tab of tabs) {
    if (!tab.id || !tab.url) continue;
    const platformObj = matchPlatform(tab.url);
    if (!platformObj) continue;
    const files = CONTENT_SCRIPT_FILES[platformObj.id];
    if (!files) continue;

    try {
      await chrome.scripting.executeScript({
        target: { tabId: tab.id },
        files: ['src/content/notification-hook.js'],
        world: 'MAIN'
      });
    } catch {
      // Ignore if tab cannot receive MAIN-world injection
    }

    try {
      await chrome.scripting.executeScript({
        target: { tabId: tab.id },
        files: [...files]
      });
    } catch {
      // Ignore restricted tabs
    }
  }
}

async function buildUiState() {
  const [settings, session] = await Promise.all([getSettings(), getSessionData()]);
  const now = Date.now();
  const snoozed = isSnoozed(session, now);
  const monitoredTabs = await chrome.tabs.query({
    url: MONITORED_URL_PATTERNS
  });

  return {
    settings,
    ringingTabs: Object.values(session.ringingTabs || {}).sort(
      (a, b) => a.startedAt - b.startedAt
    ),
    pendingTabs: Object.values(session.pendingTabs || {}).sort(
      (a, b) => a.triggerAt - b.triggerAt
    ),
    snoozedUntil: snoozed ? session.snoozedUntil : null,
    audioBlocked: Boolean(session.audioBlocked),
    audioError: session.audioError || null,
    eventLog: session.eventLog || [],
    monitoredTabCount: monitoredTabs.length,
    now
  };
}

// --- Lifecycle Listeners ---

chrome.runtime.onInstalled.addListener(async () => {
  const settings = await saveSettings(await getSettings());
  const session = await getSessionData();
  await saveSessionData(session);
  await syncBadge(session, settings);
  await injectIntoOpenTabs();
});

chrome.runtime.onStartup.addListener(async () => {
  const settings = await getSettings();
  const session = createInitialSessionData();
  await saveSessionData(session);
  await syncBadge(session, settings);
});

chrome.alarms.onAlarm.addListener(async (alarm) => {
  if (alarm.name === ALARM_NAMES.SNOOZE_END) {
    await clearActiveSnooze();
    return;
  }
  if (alarm.name.startsWith(ALARM_NAMES.DELAY_PREFIX)) {
    const tabId = Number(alarm.name.slice(ALARM_NAMES.DELAY_PREFIX.length));
    if (Number.isFinite(tabId)) {
      await promotePendingTab(tabId);
    }
  }
});

chrome.tabs.onUpdated.addListener(async (tabId, changeInfo, tab) => {
  // Handle navigation away from supported platforms
  if (typeof changeInfo.url === 'string') {
    const platformObj = matchPlatform(changeInfo.url);
    if (!platformObj) {
      await withStateLock(async () => {
        const [settings, session] = await Promise.all([getSettings(), getSessionData()]);
        const tabKey = String(tabId);
        let changed = false;
        if (session.titleBaselines[tabKey]) {
          delete session.titleBaselines[tabKey];
          changed = true;
        }
        if (session.lastActivityByTab[tabKey]) {
          delete session.lastActivityByTab[tabKey];
          changed = true;
        }
        if (await cancelPendingForTab(session, tabId)) {
          changed = true;
        }
        if (session.ringingTabs[tabKey]) {
          session.ringingTabs = removeRingingTab(session, tabId).ringingTabs;
          await syncAudioState(session, settings);
          await clearTabNotification(tabId);
          changed = true;
        }
        if (changed) {
          await saveSessionData(session);
          await syncBadge(session, settings);
        }
      });
      return;
    }
  }

  // Unthrottled service-worker backup for title unread count changes
  if (typeof changeInfo.title === 'string') {
    const platformObj = matchPlatform((tab && tab.url) || changeInfo.url);
    if (!platformObj) return;

    const shouldTrigger = await withStateLock(async () => {
      const session = await getSessionData();
      const tabKey = String(tabId);
      const tracker = createTitleTracker(session.titleBaselines[tabKey]);
      const result = tracker.update(changeInfo.title);
      session.titleBaselines[tabKey] = tracker.getState();
      await saveSessionData(session);
      return result.isIncrease;
    });

    if (shouldTrigger) {
      await handleMessageSignal(tabId, {
        platform: platformObj.id,
        signalType: 'sw-title'
      });
    }
  }
});

chrome.tabs.onRemoved.addListener(async (tabId) => {
  await withStateLock(async () => {
    const [settings, session] = await Promise.all([getSettings(), getSessionData()]);
    const tabKey = String(tabId);
    const hadRinging = Boolean(session.ringingTabs[tabKey]);
    await cancelPendingForTab(session, tabId);
    delete session.titleBaselines[tabKey];
    delete session.lastActivityByTab[tabKey];
    if (hadRinging) {
      session.ringingTabs = removeRingingTab(session, tabId).ringingTabs;
      await syncAudioState(session, settings);
      await clearTabNotification(tabId);
    }
    await saveSessionData(session);
    await syncBadge(session, settings);
  });
});

chrome.notifications.onClicked.addListener(async (notificationId) => {
  if (notificationId === AUDIO_BLOCKED_NOTIFICATION_ID) {
    await chrome.notifications.clear(notificationId).catch(() => {});
    return;
  }
  if (notificationId.startsWith(NOTIFICATION_PREFIX)) {
    const tabId = Number(notificationId.slice(NOTIFICATION_PREFIX.length));
    if (Number.isFinite(tabId)) {
      await focusTab(tabId, true);
    }
  }
});

chrome.notifications.onButtonClicked.addListener(async (notificationId, buttonIndex) => {
  if (!notificationId.startsWith(NOTIFICATION_PREFIX)) return;
  const tabId = Number(notificationId.slice(NOTIFICATION_PREFIX.length));
  if (!Number.isFinite(tabId)) return;

  if (buttonIndex === 0) {
    await focusTab(tabId, true);
  } else if (buttonIndex === 1) {
    await stopTabAlarm(tabId, 'stopped_from_notification');
  }
});

// --- Runtime Message Router ---

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (!message || typeof message !== 'object' || message.target === 'offscreen') {
    return false;
  }

  const respond = (promise) => {
    promise
      .then((result) => sendResponse(result))
      .catch((err) => sendResponse({ ok: false, error: err ? err.message : String(err) }));
    return true;
  };

  switch (message.type) {
    case MSG.MESSAGE_SIGNAL: {
      const tabId = sender && sender.tab ? sender.tab.id : null;
      if (!Number.isFinite(tabId)) {
        sendResponse({ ok: false, error: 'Missing sender tab' });
        return false;
      }
      return respond(handleMessageSignal(tabId, message));
    }

    case MSG.USER_ACTIVITY: {
      const tabId = sender && sender.tab ? sender.tab.id : null;
      if (!Number.isFinite(tabId)) {
        sendResponse({ ok: false, error: 'Missing sender tab' });
        return false;
      }
      return respond(handleUserActivity(tabId, message));
    }

    case MSG.GET_STATE:
      return respond(buildUiState());

    case MSG.UPDATE_SETTINGS:
      return respond(
        withStateLock(async () => {
          const current = await getSettings();
          const nextSettings = await saveSettings(mergeSettings(current, message.patch));
          const session = await getSessionData();

          if (!nextSettings.enabled) {
            const prevIds = Object.keys(session.ringingTabs).map((k) => Number(k));
            await cancelAllPending(session);
            session.ringingTabs = clearAllRinging(session).ringingTabs;
            await sendToOffscreen(MSG.OFFSCREEN_STOP_ALARM, {}, false);
            await clearAllTabNotifications(prevIds);
          } else {
            // Live-update volume / sound source on active alarm if ringing
            await sendToOffscreen(
              MSG.OFFSCREEN_SET_VOLUME,
              { volume: nextSettings.volume },
              false
            );
            if (isActivelyRinging(session, Date.now())) {
              await syncAudioState(session, nextSettings);
            }
          }

          await saveSessionData(session);
          await syncBadge(session, nextSettings);
          return { ok: true, state: await buildUiState() };
        })
      );

    case MSG.STOP_TAB_ALARM:
      return respond(
        stopTabAlarm(Number(message.tabId)).then(async () => ({
          ok: true,
          state: await buildUiState()
        }))
      );

    case MSG.STOP_ALL_ALARMS:
      return respond(
        stopAllAlarms().then(async () => ({ ok: true, state: await buildUiState() }))
      );

    case MSG.SNOOZE:
      return respond(
        snoozeAlarms(message.minutes).then(async () => ({
          ok: true,
          state: await buildUiState()
        }))
      );

    case MSG.CLEAR_SNOOZE:
      return respond(
        clearActiveSnooze().then(async () => ({
          ok: true,
          state: await buildUiState()
        }))
      );

    case MSG.FOCUS_TAB:
      return respond(
        focusTab(Number(message.tabId), Boolean(message.clearAlarm)).then(async (res) => ({
          ...res,
          state: await buildUiState()
        }))
      );

    case MSG.PREVIEW_SOUND:
      return respond(
        (async () => {
          const settings = await getSettings();
          const res = await sendToOffscreen(
            MSG.OFFSCREEN_PREVIEW_SOUND,
            {
              soundId: message.soundId || settings.soundId,
              volume: Number.isFinite(message.volume) ? message.volume : settings.volume
            },
            true
          );
          if (res && res.ok) {
            await withStateLock(async () => {
              const session = await getSessionData();
              session.audioBlocked = false;
              session.audioError = null;
              await saveSessionData(session);
              await syncBadge(session, settings);
              await chrome.notifications.clear(AUDIO_BLOCKED_NOTIFICATION_ID).catch(() => {});
            });
          }
          return res;
        })()
      );

    case MSG.STOP_PREVIEW:
      return respond(sendToOffscreen(MSG.OFFSCREEN_STOP_PREVIEW, {}, false));

    case MSG.UNLOCK_AUDIO:
      return respond(
        (async () => {
          const settings = await getSettings();
          const res = await sendToOffscreen(
            MSG.OFFSCREEN_UNLOCK_AUDIO,
            {
              soundId: message.soundId || settings.soundId,
              volume: settings.volume
            },
            true
          );
          if (res && res.ok) {
            await withStateLock(async () => {
              const session = await getSessionData();
              session.audioBlocked = false;
              session.audioError = null;
              await saveSessionData(session);
              await syncBadge(session, settings);
              await chrome.notifications.clear(AUDIO_BLOCKED_NOTIFICATION_ID).catch(() => {});
            });
          }
          return { ...res, state: await buildUiState() };
        })()
      );

    case MSG.CUSTOM_SOUND_UPDATED:
      return respond(
        (async () => {
          const [settings, session] = await Promise.all([getSettings(), getSessionData()]);
          const activeEntry = getActiveRingingEntry(session);
          const soundId = resolveSoundIdForPlatform(
            settings,
            activeEntry ? activeEntry.platform : null
          );
          await sendToOffscreen(
            MSG.OFFSCREEN_RELOAD_SOURCE,
            { soundId, volume: settings.volume },
            false
          );
          return { ok: true };
        })()
      );

    case MSG.CLEAR_LOG:
      return respond(
        withStateLock(async () => {
          const session = await getSessionData();
          session.eventLog = [];
          await saveSessionData(session);
          return { ok: true, state: await buildUiState() };
        })
      );

    case MSG.AUDIO_BLOCKED:
      return respond(
        withStateLock(async () => {
          const [settings, session] = await Promise.all([getSettings(), getSessionData()]);
          session.audioBlocked = true;
          session.audioError = message.error || 'Autoplay blocked';
          await saveSessionData(session);
          await syncBadge(session, settings);
          await showAudioBlockedNotification();
          return { ok: true };
        })
      );

    case MSG.AUDIO_READY:
      return respond(
        withStateLock(async () => {
          const [settings, session] = await Promise.all([getSettings(), getSessionData()]);
          session.audioBlocked = false;
          session.audioError = null;
          await saveSessionData(session);
          await syncBadge(session, settings);
          return { ok: true };
        })
      );

    default:
      return false;
  }
});
