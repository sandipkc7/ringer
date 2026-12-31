'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  shouldTriggerAlarm,
  shouldStopAlarmOnActivity,
  isRealMouseMove
} = require('../src/shared/activity-policy.js');
const { DEFAULT_SETTINGS } = require('../src/shared/constants.js');

const baseSettings = () => ({
  ...DEFAULT_SETTINGS,
  platforms: { ...DEFAULT_SETTINGS.platforms }
});

test('shouldTriggerAlarm triggers immediately for background tab', () => {
  const res = shouldTriggerAlarm({
    settings: baseSettings(),
    platform: 'whatsapp',
    now: 10_000,
    snoozedUntil: null,
    tabActive: false,
    windowFocused: true,
    idleMs: 0
  });
  assert.deepEqual(res, { trigger: true, reason: 'background_tab' });
});

test('shouldTriggerAlarm handles unfocused window per triggerWhenWindowUnfocused setting', () => {
  const settings = baseSettings();
  settings.triggerWhenWindowUnfocused = true;
  assert.deepEqual(
    shouldTriggerAlarm({
      settings,
      platform: 'telegram',
      now: 10_000,
      snoozedUntil: null,
      tabActive: true,
      windowFocused: false,
      idleMs: 500
    }),
    { trigger: true, reason: 'window_unfocused' }
  );

  settings.triggerWhenWindowUnfocused = false;
  settings.idleTimeoutSeconds = 60;
  assert.deepEqual(
    shouldTriggerAlarm({
      settings,
      platform: 'telegram',
      now: 10_000,
      snoozedUntil: null,
      tabActive: true,
      windowFocused: false,
      idleMs: 10_000
    }),
    { trigger: false, reason: 'active_user' }
  );
  assert.deepEqual(
    shouldTriggerAlarm({
      settings,
      platform: 'telegram',
      now: 10_000,
      snoozedUntil: null,
      tabActive: true,
      windowFocused: false,
      idleMs: 60_000
    }),
    { trigger: true, reason: 'tab_idle' }
  );
});

test('shouldTriggerAlarm enforces idle timeout on active focused tab', () => {
  const settings = baseSettings();
  settings.idleTimeoutSeconds = 60;

  assert.deepEqual(
    shouldTriggerAlarm({
      settings,
      platform: 'whatsapp',
      now: 10_000,
      snoozedUntil: null,
      tabActive: true,
      windowFocused: true,
      idleMs: 59_999
    }),
    { trigger: false, reason: 'active_user' }
  );

  assert.deepEqual(
    shouldTriggerAlarm({
      settings,
      platform: 'whatsapp',
      now: 10_000,
      snoozedUntil: null,
      tabActive: true,
      windowFocused: true,
      idleMs: 60_000
    }),
    { trigger: true, reason: 'tab_idle' }
  );
});

test('shouldTriggerAlarm respects master disable, platform toggle, and snooze', () => {
  const disabled = baseSettings();
  disabled.enabled = false;
  assert.equal(
    shouldTriggerAlarm({
      settings: disabled,
      platform: 'whatsapp',
      now: 10_000,
      tabActive: false,
      windowFocused: false,
      idleMs: 99_000
    }).reason,
    'disabled'
  );

  const noTg = baseSettings();
  noTg.platforms.telegram = false;
  assert.equal(
    shouldTriggerAlarm({
      settings: noTg,
      platform: 'telegram',
      now: 10_000,
      tabActive: false,
      windowFocused: false,
      idleMs: 99_000
    }).reason,
    'platform_disabled'
  );

  assert.equal(
    shouldTriggerAlarm({
      settings: baseSettings(),
      platform: 'whatsapp',
      now: 10_000,
      snoozedUntil: 20_000,
      tabActive: false,
      windowFocused: false,
      idleMs: 99_000
    }).reason,
    'snoozed'
  );
});

test('shouldStopAlarmOnActivity requires active focused tab and interaction after alarm start', () => {
  const entry = { tabId: 1, startedAt: 5000 };
  assert.equal(
    shouldStopAlarmOnActivity({
      ringingEntry: entry,
      tabActive: false,
      windowFocused: true,
      activityAt: 6000
    }),
    false
  );
  assert.equal(
    shouldStopAlarmOnActivity({
      ringingEntry: entry,
      tabActive: true,
      windowFocused: false,
      activityAt: 6000
    }),
    false
  );
  assert.equal(
    shouldStopAlarmOnActivity({
      ringingEntry: entry,
      tabActive: true,
      windowFocused: true,
      activityAt: 5000
    }),
    false
  );
  assert.equal(
    shouldStopAlarmOnActivity({
      ringingEntry: entry,
      tabActive: true,
      windowFocused: true,
      activityAt: 5001
    }),
    true
  );
});

test('isRealMouseMove ignores sub-threshold optical jitter', () => {
  assert.equal(isRealMouseMove({ x: 100, y: 100 }, { x: 103, y: 104 }, 8), false); // dist = 5
  assert.equal(isRealMouseMove({ x: 100, y: 100 }, { x: 108, y: 100 }, 8), true); // dist = 8
  assert.equal(isRealMouseMove(null, { x: 108, y: 100 }, 8), false);
});
