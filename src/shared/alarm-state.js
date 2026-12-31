(function (root) {
  'use strict';

  function createEmptyState() {
    return {
      ringingTabs: {},
      pendingTabs: {},
      snoozedUntil: null
    };
  }

  function cloneState(state) {
    return {
      ringingTabs: state && state.ringingTabs ? { ...state.ringingTabs } : {},
      pendingTabs: state && state.pendingTabs ? { ...state.pendingTabs } : {},
      snoozedUntil:
        state && Number.isFinite(state.snoozedUntil) ? state.snoozedUntil : null
    };
  }

  function addRingingTab(state, entry) {
    const next = cloneState(state);
    if (!entry || !Number.isFinite(entry.tabId)) return next;
    const key = String(entry.tabId);
    const existing = next.ringingTabs[key];
    next.ringingTabs[key] = existing
      ? {
          ...existing,
          title: entry.title || existing.title,
          url: entry.url || existing.url,
          lastSignalAt: entry.lastSignalAt || entry.startedAt || existing.startedAt,
          signalType: entry.signalType || existing.signalType,
          reason: entry.reason || existing.reason
        }
      : {
          tabId: entry.tabId,
          platform: entry.platform || 'unknown',
          title: entry.title || '',
          url: entry.url || '',
          startedAt: entry.startedAt || Date.now(),
          lastSignalAt: entry.lastSignalAt || entry.startedAt || Date.now(),
          signalType: entry.signalType || 'unknown',
          reason: entry.reason || 'background_tab'
        };
    return next;
  }

  function removeRingingTab(state, tabId) {
    const next = cloneState(state);
    delete next.ringingTabs[String(tabId)];
    return next;
  }

  function clearAllRinging(state) {
    const next = cloneState(state);
    next.ringingTabs = {};
    return next;
  }

  function applySnooze(state, untilTs) {
    const next = cloneState(state);
    next.ringingTabs = {};
    next.snoozedUntil = Number.isFinite(untilTs) ? untilTs : null;
    return next;
  }

  function clearSnooze(state) {
    const next = cloneState(state);
    next.snoozedUntil = null;
    return next;
  }

  function getRingingCount(state) {
    if (!state || !state.ringingTabs) return 0;
    return Object.keys(state.ringingTabs).length;
  }

  function getPendingCount(state) {
    if (!state || !state.pendingTabs) return 0;
    return Object.keys(state.pendingTabs).length;
  }

  function isSnoozed(state, now) {
    const ts = Number.isFinite(now) ? now : Date.now();
    return Boolean(state && Number.isFinite(state.snoozedUntil) && state.snoozedUntil > ts);
  }

  function isActivelyRinging(state, now) {
    return getRingingCount(state) > 0 && !isSnoozed(state, now);
  }

  function getActiveRingingEntry(state) {
    if (!state || !state.ringingTabs) return null;
    const entries = Object.values(state.ringingTabs);
    if (entries.length === 0) return null;
    entries.sort((a, b) => {
      const aLast = Number(a.lastSignalAt || a.startedAt || 0);
      const bLast = Number(b.lastSignalAt || b.startedAt || 0);
      if (bLast !== aLast) return bLast - aLast;
      return Number(b.startedAt || 0) - Number(a.startedAt || 0);
    });
    return entries[0];
  }

  function getBadgeState(state, now, options) {
    const enabled = options && typeof options.enabled === 'boolean' ? options.enabled : true;
    const audioBlocked = Boolean(options && options.audioBlocked);
    const count = getRingingCount(state);

    if (count > 0 && !isSnoozed(state, now)) {
      return {
        text: count > 9 ? '9+' : String(count),
        color: '#dc2626',
        title: `Ringer: ${count} tab${count === 1 ? '' : 's'} ringing!`
      };
    }

    if (audioBlocked) {
      return {
        text: '!',
        color: '#ea580c',
        title: 'Ringer: Click popup to enable alarm audio'
      };
    }

    if (!enabled) {
      return {
        text: 'OFF',
        color: '#64748b',
        title: 'Ringer: Paused'
      };
    }

    if (isSnoozed(state, now)) {
      return {
        text: 'ZZZ',
        color: '#d97706',
        title: 'Ringer: Snoozed'
      };
    }

    const pendingCount = getPendingCount(state);
    if (pendingCount > 0) {
      return {
        text: '...',
        color: '#d97706',
        title: `Ringer: ${pendingCount} alarm${pendingCount === 1 ? '' : 's'} queued (delay)`
      };
    }

    return {
      text: '',
      color: '#4f46e5',
      title: 'Ringer: Monitoring messaging tabs'
    };
  }

  const api = {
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
  };

  root.Ringer = Object.assign(root.Ringer || {}, api);
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
})(globalThis);
