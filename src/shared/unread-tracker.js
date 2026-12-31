(function (root) {
  'use strict';

  // Strip directional / zero-width Unicode characters commonly injected by WhatsApp/Telegram
  const INVISIBLE_CHARS_RE = /[\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g;
  const LEADING_COUNT_RE = /^\((\d+)\+?\)/;
  const NEW_MESSAGES_TEXT_RE = /^(\d+)\s+new\s+messages?\b/i;

  function sanitizeTitle(title) {
    return String(title || '').replace(INVISIBLE_CHARS_RE, '').trim();
  }

  function parseUnreadCountFromTitle(title) {
    const clean = sanitizeTitle(title);
    if (!clean) return 0;

    const leading = clean.match(LEADING_COUNT_RE);
    if (leading) {
      return Number.parseInt(leading[1], 10) || 0;
    }

    const textCount = clean.match(NEW_MESSAGES_TEXT_RE);
    if (textCount) {
      return Number.parseInt(textCount[1], 10) || 0;
    }

    return 0;
  }

  function parseBadgeCount(text) {
    const clean = sanitizeTitle(text).replace(/,/g, '');
    if (!clean) return 0;
    const match = clean.match(/(\d+)/);
    return match ? Number.parseInt(match[1], 10) || 0 : 0;
  }

  function createTitleTracker(initialState) {
    let initialized = Boolean(initialState && initialState.initialized);
    let lastCount =
      initialState && Number.isFinite(initialState.lastCount)
        ? initialState.lastCount
        : 0;

    return {
      update(title) {
        const count = parseUnreadCountFromTitle(title);
        if (!initialized) {
          initialized = true;
          lastCount = count;
          return {
            isIncrease: false,
            initializedNow: true,
            count,
            prevCount: count,
            delta: 0
          };
        }

        const prevCount = lastCount;
        lastCount = count;

        if (count > prevCount) {
          return {
            isIncrease: true,
            initializedNow: false,
            count,
            prevCount,
            delta: count - prevCount
          };
        }

        return {
          isIncrease: false,
          initializedNow: false,
          count,
          prevCount,
          delta: 0
        };
      },
      getState() {
        return { initialized, lastCount };
      },
      reset() {
        initialized = false;
        lastCount = 0;
      }
    };
  }

  function createSidebarBadgeTracker(options) {
    const topWindow = (options && options.topWindow) || 3;
    const maxTracked = (options && options.maxTracked) || 1000;
    let initialized = false;
    const seen = new Map();

    function setSeen(key, count) {
      if (seen.has(key)) {
        seen.delete(key);
      }
      seen.set(key, count);
      while (seen.size > maxTracked) {
        const oldestKey = seen.keys().next().value;
        seen.delete(oldestKey);
      }
    }

    return {
      update(entries, config) {
        const list = Array.isArray(entries) ? entries : [];
        const ignoreMuted =
          config && typeof config.ignoreMuted === 'boolean'
            ? config.ignoreMuted
            : true;

        // Ignore transient empty DOM snapshots (e.g. loading spinner / route transition)
        if (list.length === 0) {
          return { isIncrease: false, initializedNow: false, increased: [] };
        }

        if (!initialized) {
          initialized = true;
          for (const entry of list) {
            if (!entry || !entry.key) continue;
            setSeen(entry.key, Math.max(0, Number(entry.count) || 0));
          }
          return { isIncrease: false, initializedNow: true, increased: [] };
        }

        const increased = [];
        for (const entry of list) {
          if (!entry || !entry.key) continue;
          const count = Math.max(0, Number(entry.count) || 0);
          const muted = Boolean(entry.muted);
          const index = Number.isFinite(entry.index) ? entry.index : Number.POSITIVE_INFINITY;

          if (seen.has(entry.key)) {
            const prevCount = seen.get(entry.key);
            setSeen(entry.key, count);
            if (count > prevCount && !(ignoreMuted && muted)) {
              increased.push({ key: entry.key, prevCount, count, delta: count - prevCount });
            }
          } else {
            setSeen(entry.key, count);
            // Guard against virtualized list scroll pagination:
            // only treat an unseen unread chat as new if it appears near the top of the list.
            if (count > 0 && index < topWindow && !(ignoreMuted && muted)) {
              increased.push({ key: entry.key, prevCount: 0, count, delta: count });
            }
          }
        }

        return {
          isIncrease: increased.length > 0,
          initializedNow: false,
          increased
        };
      },
      isInitialized() {
        return initialized;
      },
      reset() {
        initialized = false;
        seen.clear();
      }
    };
  }

  function createActiveFeedTracker(options) {
    const graceMs = (options && Number.isFinite(options.graceMs)) ? options.graceMs : 1500;
    const maxSeen = (options && Number.isFinite(options.maxSeen)) ? options.maxSeen : 500;

    let currentChatKey = null;
    let baselineUntil = 0;
    const seenIds = new Set();

    function remember(id) {
      if (!id) return;
      if (seenIds.has(id)) {
        seenIds.delete(id);
      }
      seenIds.add(id);
      while (seenIds.size > maxSeen) {
        const oldest = seenIds.values().next().value;
        seenIds.delete(oldest);
      }
    }

    return {
      resetChat(chatKey, now, existingIds) {
        currentChatKey = chatKey || '__default__';
        baselineUntil = (Number.isFinite(now) ? now : Date.now()) + graceMs;
        seenIds.clear();
        if (Array.isArray(existingIds)) {
          for (const id of existingIds) {
            remember(id);
          }
        }
      },
      getChatKey() {
        return currentChatKey;
      },
      isInGracePeriod(now) {
        return (Number.isFinite(now) ? now : Date.now()) < baselineUntil;
      },
      recordIncoming(event) {
        if (!event || typeof event !== 'object') return false;
        const ts = Number.isFinite(event.now) ? event.now : Date.now();
        const id = event.id ? String(event.id) : '';
        const isAtBottom = Boolean(event.isAtBottom);

        if (id && seenIds.has(id)) {
          return false;
        }
        if (id) {
          remember(id);
        }

        if (currentChatKey === null || ts < baselineUntil) {
          return false;
        }
        if (!isAtBottom) {
          return false;
        }
        return true;
      }
    };
  }

  const api = {
    sanitizeTitle,
    parseUnreadCountFromTitle,
    parseBadgeCount,
    createTitleTracker,
    createSidebarBadgeTracker,
    createActiveFeedTracker
  };

  root.Ringer = Object.assign(root.Ringer || {}, api);
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
})(globalThis);
