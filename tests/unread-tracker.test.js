'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  parseUnreadCountFromTitle,
  parseBadgeCount,
  createTitleTracker,
  createSidebarBadgeTracker,
  createActiveFeedTracker
} = require('../src/shared/unread-tracker.js');

test('parseUnreadCountFromTitle handles WhatsApp/Telegram title formats', () => {
  assert.equal(parseUnreadCountFromTitle('WhatsApp'), 0);
  assert.equal(parseUnreadCountFromTitle('(1) WhatsApp'), 1);
  assert.equal(parseUnreadCountFromTitle('\u200e(14)\u200f Telegram Web'), 14);
  assert.equal(parseUnreadCountFromTitle('(99+) WhatsApp'), 99);
  assert.equal(parseUnreadCountFromTitle('3 new messages'), 3);
  assert.equal(parseUnreadCountFromTitle('1 new message'), 1);
  assert.equal(parseUnreadCountFromTitle(''), 0);
  assert.equal(parseUnreadCountFromTitle(null), 0);
});

test('parseBadgeCount extracts integer safely', () => {
  assert.equal(parseBadgeCount('5'), 5);
  assert.equal(parseBadgeCount('2 unread messages'), 2);
  assert.equal(parseBadgeCount('1,204'), 1204);
  assert.equal(parseBadgeCount(''), 0);
});

test('createTitleTracker establishes baseline and fires only on increases', () => {
  const tracker = createTitleTracker();
  const base = tracker.update('(3) WhatsApp');
  assert.equal(base.isIncrease, false);
  assert.equal(base.initializedNow, true);
  assert.equal(base.count, 3);

  assert.equal(tracker.update('(3) WhatsApp').isIncrease, false);

  const inc1 = tracker.update('(4) WhatsApp');
  assert.equal(inc1.isIncrease, true);
  assert.equal(inc1.delta, 1);

  assert.equal(tracker.update('(2) WhatsApp').isIncrease, false);
  assert.equal(tracker.update('WhatsApp').isIncrease, false);

  const inc2 = tracker.update('(1) WhatsApp');
  assert.equal(inc2.isIncrease, true);
  assert.equal(inc2.count, 1);
});

test('createTitleTracker hydrates from persisted state', () => {
  const tracker = createTitleTracker({ initialized: true, lastCount: 2 });
  assert.equal(tracker.update('(2) Telegram').isIncrease, false);
  assert.equal(tracker.update('(5) Telegram').isIncrease, true);
});

test('createSidebarBadgeTracker guards against baseline, scroll pagination, and mutes', () => {
  const tracker = createSidebarBadgeTracker({ topWindow: 3 });

  // Baseline load with already-unread chats must NOT fire
  const initRes = tracker.update(
    [
      { key: 'alice', count: 2, muted: false, index: 0 },
      { key: 'bob', count: 0, muted: false, index: 1 }
    ],
    { ignoreMuted: true }
  );
  assert.equal(initRes.isIncrease, false);

  // Transient empty list must NOT wipe baseline
  assert.equal(tracker.update([], { ignoreMuted: true }).isIncrease, false);

  // Virtualized scroll mounts old unread chat below top fold -> ignored
  const scrollRes = tracker.update(
    [{ key: 'old-group', count: 10, muted: false, index: 8 }],
    { ignoreMuted: true }
  );
  assert.equal(scrollRes.isIncrease, false);

  // Muted chat increases count -> ignored when ignoreMuted is true
  const mutedRes = tracker.update(
    [
      { key: 'noisy-muted', count: 0, muted: true, index: 1 }
    ],
    { ignoreMuted: true }
  );
  assert.equal(mutedRes.isIncrease, false);
  assert.equal(
    tracker.update([{ key: 'noisy-muted', count: 3, muted: true, index: 1 }], { ignoreMuted: true })
      .isIncrease,
    false
  );
  // Existing chat becomes unmuted/increases -> fires when ignoreMuted is false
  assert.equal(
    tracker.update([{ key: 'noisy-muted', count: 4, muted: true, index: 1 }], { ignoreMuted: false })
      .isIncrease,
    true
  );

  // Known chat increases count -> fires
  const knownInc = tracker.update(
    [{ key: 'bob', count: 1, muted: false, index: 0 }],
    { ignoreMuted: true }
  );
  assert.equal(knownInc.isIncrease, true);
  assert.equal(knownInc.increased[0].key, 'bob');

  // Brand-new unread chat appearing at top window -> fires
  const newTop = tracker.update(
    [{ key: 'charlie', count: 1, muted: false, index: 0 }],
    { ignoreMuted: true }
  );
  assert.equal(newTop.isIncrease, true);
  assert.equal(newTop.increased[0].key, 'charlie');
});

test('createActiveFeedTracker handles hydration grace period, bottom check, and dedupe', () => {
  const tracker = createActiveFeedTracker({ graceMs: 1500, maxSeen: 3 });

  // Before resetChat -> never fires
  assert.equal(tracker.recordIncoming({ id: 'm1', isAtBottom: true, now: 100 }), false);

  tracker.resetChat('chat-a', 1000, ['old-1', 'old-2']);
  // Inside grace period -> suppressed
  assert.equal(tracker.recordIncoming({ id: 'new-during-grace', isAtBottom: true, now: 2000 }), false);
  // Same id after grace -> suppressed because already seen
  assert.equal(tracker.recordIncoming({ id: 'new-during-grace', isAtBottom: true, now: 3000 }), false);
  // Existing baseline id -> suppressed
  assert.equal(tracker.recordIncoming({ id: 'old-1', isAtBottom: true, now: 3000 }), false);
  // History pagination node not at bottom -> suppressed
  assert.equal(tracker.recordIncoming({ id: 'hist-1', isAtBottom: false, now: 3000 }), false);
  // Real new incoming message at bottom after grace -> fires
  assert.equal(tracker.recordIncoming({ id: 'live-1', isAtBottom: true, now: 3000 }), true);
  // Duplicate delivery -> suppressed
  assert.equal(tracker.recordIncoming({ id: 'live-1', isAtBottom: true, now: 3100 }), false);
});
