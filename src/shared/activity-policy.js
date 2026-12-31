(function (root) {
  'use strict';

  function shouldTriggerAlarm(params) {
    const {
      settings,
      platform,
      now,
      snoozedUntil,
      tabActive,
      windowFocused,
      idleMs
    } = params || {};

    if (!settings || !settings.enabled) {
      return { trigger: false, reason: 'disabled' };
    }

    if (!platform || !settings.platforms || !settings.platforms[platform]) {
      return { trigger: false, reason: 'platform_disabled' };
    }

    const currentTs = Number.isFinite(now) ? now : Date.now();
    if (Number.isFinite(snoozedUntil) && snoozedUntil > currentTs) {
      return { trigger: false, reason: 'snoozed' };
    }

    if (!tabActive) {
      return { trigger: true, reason: 'background_tab' };
    }

    if (!windowFocused && settings.triggerWhenWindowUnfocused) {
      return { trigger: true, reason: 'window_unfocused' };
    }

    const timeoutMs = (Number(settings.idleTimeoutSeconds) || 60) * 1000;
    const elapsedIdle = Number.isFinite(idleMs) ? Math.max(0, idleMs) : 0;

    if (elapsedIdle >= timeoutMs) {
      return { trigger: true, reason: 'tab_idle' };
    }

    return { trigger: false, reason: 'active_user' };
  }

  function shouldStopAlarmOnActivity(params) {
    const { ringingEntry, tabActive, windowFocused, activityAt } = params || {};
    if (!ringingEntry || !tabActive || !windowFocused) {
      return false;
    }
    const ts = Number.isFinite(activityAt) ? activityAt : 0;
    const startedAt = Number.isFinite(ringingEntry.startedAt) ? ringingEntry.startedAt : 0;
    return ts > startedAt;
  }

  function isRealMouseMove(prev, next, thresholdPx) {
    const threshold = Number.isFinite(thresholdPx) ? thresholdPx : 8;
    if (!next || !Number.isFinite(next.x) || !Number.isFinite(next.y)) {
      return false;
    }
    if (!prev || !Number.isFinite(prev.x) || !Number.isFinite(prev.y)) {
      return false;
    }
    const dist = Math.hypot(next.x - prev.x, next.y - prev.y);
    return dist >= threshold;
  }

  const api = {
    shouldTriggerAlarm,
    shouldStopAlarmOnActivity,
    isRealMouseMove
  };

  root.Ringer = Object.assign(root.Ringer || {}, api);
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
})(globalThis);
