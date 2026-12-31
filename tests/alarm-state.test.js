'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  createEmptyState,
  addRingingTab,
  removeRingingTab,
  clearAllRinging,
  applySnooze,
  clearSnooze,
  getRingingCount,
  getPendingCount,
  isSnoozed,
  isActivelyRinging,
  getActiveRingingEntry,
  getBadgeState
} = require('../src/shared/alarm-state.js');

test('multi-tab alarm stays ringing until all ringing tabs are cleared', () => {
  let state = createEmptyState();
  state = addRingingTab(state, { tabId: 1, platform: 'whatsapp', startedAt: 1000, title: 'WA' });
  state = addRingingTab(state, { tabId: 2, platform: 'telegram', startedAt: 2000, title: 'TG' });

  assert.equal(getRingingCount(state), 2);
  assert.equal(isActivelyRinging(state, 2500), true);

  // Removing WhatsApp leaves Telegram ringing
  state = removeRingingTab(state, 1);
  assert.equal(getRingingCount(state), 1);
  assert.equal(isActivelyRinging(state, 2600), true);

  // Re-adding same tab preserves original startedAt
  state = addRingingTab(state, { tabId: 2, platform: 'telegram', startedAt: 9999, title: 'TG (2)' });
  assert.equal(state.ringingTabs['2'].startedAt, 2000);
  assert.equal(state.ringingTabs['2'].title, 'TG (2)');

  // Removing last tab silences alarm
  state = removeRingingTab(state, 2);
  assert.equal(getRingingCount(state), 0);
  assert.equal(isActivelyRinging(state, 3000), false);
});

test('snooze clears ringing tabs and auto-expires based on timestamp', () => {
  let state = addRingingTab(createEmptyState(), { tabId: 7, platform: 'whatsapp', startedAt: 1000 });
  state = applySnooze(state, 60_000);
  assert.equal(getRingingCount(state), 0);
  assert.equal(isSnoozed(state, 30_000), true);
  assert.equal(isSnoozed(state, 60_000), false);

  state = clearSnooze(state);
  assert.equal(isSnoozed(state, 30_000), false);

  state = addRingingTab(state, { tabId: 8, platform: 'telegram', startedAt: 1000 });
  state = clearAllRinging(state);
  assert.equal(getRingingCount(state), 0);
});

test('getActiveRingingEntry picks most recently signaled ringing tab', () => {
  let state = createEmptyState();
  assert.equal(getActiveRingingEntry(state), null);

  state = addRingingTab(state, { tabId: 1, platform: 'whatsapp', startedAt: 1000, lastSignalAt: 1000 });
  assert.equal(getActiveRingingEntry(state).platform, 'whatsapp');

  state = addRingingTab(state, { tabId: 2, platform: 'telegram', startedAt: 2000, lastSignalAt: 2000 });
  assert.equal(getActiveRingingEntry(state).platform, 'telegram');

  // New signal on WhatsApp switches active alarm sound back to WhatsApp
  state = addRingingTab(state, { tabId: 1, platform: 'whatsapp', startedAt: 1000, lastSignalAt: 3000 });
  assert.equal(getActiveRingingEntry(state).platform, 'whatsapp');

  // Clearing WhatsApp falls back to Telegram
  state = removeRingingTab(state, 1);
  assert.equal(getActiveRingingEntry(state).platform, 'telegram');
});

test('getBadgeState prioritizes ringing, then audioBlocked, disabled, snoozed, idle', () => {
  const empty = createEmptyState();
  const ringing = addRingingTab(empty, { tabId: 1, platform: 'whatsapp', startedAt: 1000 });

  assert.equal(getBadgeState(ringing, 2000, { enabled: true, audioBlocked: true }).text, '1');
  assert.equal(getBadgeState(empty, 2000, { enabled: true, audioBlocked: true }).text, '!');
  assert.equal(getBadgeState(empty, 2000, { enabled: false, audioBlocked: false }).text, 'OFF');
  assert.equal(
    getBadgeState(applySnooze(empty, 5000), 2000, { enabled: true, audioBlocked: false }).text,
    'ZZZ'
  );
  const pending = { ...empty, pendingTabs: { '5': { tabId: 5, triggerAt: 9000 } } };
  assert.equal(getPendingCount(pending), 1);
  assert.equal(getBadgeState(pending, 2000, { enabled: true, audioBlocked: false }).text, '...');
  assert.equal(getBadgeState(empty, 2000, { enabled: true, audioBlocked: false }).text, '');
});
