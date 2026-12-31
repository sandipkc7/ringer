(function (root) {
  'use strict';

  const { createActiveFeedTracker, createSidebarBadgeTracker, parseBadgeCount } = root.Ringer;

  // Declarative ARIA/data-scope selectors so Meta's obfuscated CSS classes don't break detection.
  // Supports standalone messenger.com (standard /t/* & /e2ee/t/*) and facebook.com/messages/*.
  const SELECTORS = {
    chatPane: '[role="main"]',
    messageTable: '[data-scope="messages_table"]',
    textMessage: '[data-scope="text_message"]',
    messageScope: '[data-scope="text_message"], [data-scope="messages_table"]',
    messageRow: '[data-scope="text_message"], [data-scope="messages_table"], [role="row"]',
    sidebarPrimary: 'div[role="navigation"] div[role="grid"], div[aria-label*="Chats" i]',
    sidebarFallback: 'div[role="navigation"]',
    sidebarRow: '[role="row"], [role="listitem"], a[href*="/t/"]',
    threadLink: 'a[href*="/t/"]',
    unreadMarker: '[aria-label*="unread" i], [aria-label*="Mark as read" i]',
    mutedMarker: '[aria-label*="muted" i], [aria-label*="Unmute" i]'
  };

  const OUTGOING_TEXT_RE = /^\s*(you sent|you:|sent\s+\d|delivered|seen by)/i;
  const TYPING_TEXT_RE = /\b(is typing|are typing)\b/i;

  function isTypingRow(row) {
    const text = (row.textContent || '').trim();
    return TYPING_TEXT_RE.test(text);
  }

  function hashKey(str) {
    let h = 5381;
    const input = String(str || '');
    for (let i = 0; i < input.length; i++) {
      h = ((h << 5) + h) ^ input.charCodeAt(i);
    }
    return (h >>> 0).toString(36);
  }

  function getScrollableAncestor(el) {
    let cur = el ? el.parentElement : null;
    while (cur && cur !== document.body) {
      const style = window.getComputedStyle(cur);
      const overflowY = style.overflowY;
      if (
        (overflowY === 'auto' || overflowY === 'scroll') &&
        cur.scrollHeight > cur.clientHeight + 24
      ) {
        return cur;
      }
      cur = cur.parentElement;
    }
    return null;
  }

  function getActiveChatKey() {
    // Messenger URLs embed the thread ID cleanly (/t/<id> or /messages/t/<id>)
    return hashKey(window.location.pathname || '/');
  }

  function isLikelyOutgoing(row, pane) {
    const aria = (row.getAttribute && row.getAttribute('aria-label')) || '';
    if (OUTGOING_TEXT_RE.test(aria)) return true;

    const parentRow = row.closest ? row.closest('[role="row"]') : null;
    const parentAria = (parentRow && parentRow.getAttribute('aria-label')) || '';
    if (OUTGOING_TEXT_RE.test(parentAria)) return true;

    const firstHeading = row.querySelector('h4, h5, span[dir="auto"], div[dir="auto"]');
    const text = firstHeading ? (firstHeading.textContent || '').trim() : '';
    if (OUTGOING_TEXT_RE.test(text)) return true;

    // Secondary geometric heuristic: measure the inner text bubble (not a full-width wrapper)
    const bubble =
      (row.matches(SELECTORS.textMessage) ? row : null) ||
      row.querySelector('[data-scope="text_message"], [dir="auto"]') ||
      row;
    if (bubble && pane) {
      const paneRect = pane.getBoundingClientRect();
      const bubbleRect = bubble.getBoundingClientRect();
      if (paneRect.width > 200 && bubbleRect.width > 0 && bubbleRect.width < paneRect.width * 0.72) {
        const leftGap = bubbleRect.left - paneRect.left;
        const rightGap = paneRect.right - bubbleRect.right;
        if (leftGap > rightGap + 60) {
          return true;
        }
      }
    }

    return false;
  }

  function isMessageRow(el) {
    if (!el || el.nodeType !== Node.ELEMENT_NODE) return null;

    // Prefer [data-scope="text_message"], then [data-scope="messages_table"], then [role="row"]
    let row = null;
    if (el.matches(SELECTORS.textMessage)) {
      row = el;
    } else if (el.querySelector && el.querySelector(SELECTORS.textMessage)) {
      row = el.querySelector(SELECTORS.textMessage);
    } else if (el.matches(SELECTORS.messageTable)) {
      row = el;
    } else if (el.querySelector && el.querySelector(SELECTORS.messageTable)) {
      row = el.querySelector(SELECTORS.messageTable);
    } else if (el.matches('[role="row"]')) {
      row = el;
    } else if (el.querySelector && el.querySelector('[role="row"]')) {
      row = el.querySelector('[role="row"]');
    }
    if (!row) return null;

    // Ignore empty layout rows, typing indicators, or composer wrappers
    const hasContent =
      row.matches(SELECTORS.messageScope) ||
      row.querySelector('[data-scope="text_message"], [data-scope="messages_table"], [dir="auto"], img, video, audio') ||
      (row.textContent || '').trim().length > 0;
    if (!hasContent) return null;
    if (row.querySelector('[role="textbox"], [contenteditable="true"]')) return null;

    return row;
  }

  function extractRowId(row) {
    const scope = row.getAttribute('data-testid') || row.getAttribute('id') || '';
    const text = (row.textContent || '').trim().slice(0, 80);
    return scope || text ? hashKey(`${scope}|${text}`) : '';
  }

  function collectExistingRowIds(pane) {
    let rows = pane.querySelectorAll(SELECTORS.textMessage);
    if (rows.length === 0) {
      rows = pane.querySelectorAll(SELECTORS.messageTable);
    }
    if (rows.length === 0) {
      rows = pane.querySelectorAll('[role="row"]');
    }
    const ids = [];
    for (const row of rows) {
      const id = extractRowId(row);
      if (id) ids.push(id);
    }
    return ids;
  }

  function createMessengerAdapter() {
    return {
      id: 'messenger',
      displayName: 'Messenger',
      matches(url) {
        if (!url) return false;
        const host = url.hostname.toLowerCase();
        if (host === 'www.messenger.com' || host === 'messenger.com') return true;
        if (
          (host === 'www.facebook.com' || host === 'facebook.com') &&
          url.pathname.toLowerCase().startsWith('/messages')
        ) {
          return true;
        }
        return false;
      },
      start(ctx) {
        const feedTracker = createActiveFeedTracker({
          graceMs: ctx.constants.ACTIVITY_DEFAULTS.HYDRATION_GRACE_MS,
          maxSeen: ctx.constants.ACTIVITY_DEFAULTS.MAX_SEEN_IDS
        });
        const sidebarTracker = createSidebarBadgeTracker({ topWindow: 3 });

        let observedChatPane = null;
        let observedSidebar = null;
        let chatObserver = null;
        let sidebarObserver = null;
        let lastKnownLastRow = null;
        let sidebarTimer = null;
        let lastPath = window.location.pathname;

        function resetFeedBaseline(pane) {
          const existingIds = collectExistingRowIds(pane);
          feedTracker.resetChat(getActiveChatKey(), Date.now(), existingIds);
          const rows = pane.querySelectorAll(SELECTORS.messageRow);
          lastKnownLastRow = rows.length > 0 ? rows[rows.length - 1] : null;
        }

        function attachChatObserver(pane) {
          if (chatObserver) chatObserver.disconnect();
          observedChatPane = pane;
          resetFeedBaseline(pane);

          chatObserver = new MutationObserver((mutations) => {
            const currentKey = getActiveChatKey();
            if (currentKey !== feedTracker.getChatKey()) {
              resetFeedBaseline(pane);
              return;
            }

            const now = Date.now();
            const debug = ctx.getSettings().debugLogging;
            for (const mutation of mutations) {
              for (const added of mutation.addedNodes) {
                const row = isMessageRow(added);
                if (!row) continue;

                const typing = isTypingRow(row);
                const outgoing = isLikelyOutgoing(row, pane);
                const id = extractRowId(row);
                const scroller = getScrollableAncestor(row);
                const nearBottom =
                  !scroller ||
                  scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight <= 260;
                const appendedAfterLast =
                  !lastKnownLastRow ||
                  !document.contains(lastKnownLastRow) ||
                  Boolean(
                    lastKnownLastRow.compareDocumentPosition(row) &
                      Node.DOCUMENT_POSITION_FOLLOWING
                  );
                const isAtBottom = nearBottom || appendedAfterLast;

                if (appendedAfterLast && !typing) {
                  lastKnownLastRow = row;
                }

                if (typing || outgoing) {
                  if (debug) {
                    console.log('[Ringer] messenger skip:', {
                      reason: typing ? 'typing' : 'outgoing',
                      text: (row.textContent || '').trim().slice(0, 50)
                    });
                  }
                  continue;
                }

                const isNew = feedTracker.recordIncoming({ id, isAtBottom, now });
                if (debug) {
                  console.log('[Ringer] messenger incoming:', {
                    id,
                    isNew,
                    isAtBottom,
                    inGrace: feedTracker.isInGracePeriod(now),
                    text: (row.textContent || '').trim().slice(0, 50)
                  });
                }
                if (isNew) {
                  ctx.emitSignal({
                    signalType: 'active-chat-dom',
                    dedupeKey: `fb-dom-${id || now}`
                  });
                }
              }
            }
          });

          chatObserver.observe(pane, { childList: true, subtree: true });
        }

        function findSidebarPane() {
          const primary = document.querySelector(SELECTORS.sidebarPrimary);
          if (primary) return primary;
          const fallbacks = document.querySelectorAll(SELECTORS.sidebarFallback);
          for (const el of fallbacks) {
            if (el.querySelector(SELECTORS.threadLink)) return el;
          }
          return null;
        }

        function scanSidebar() {
          if (!observedSidebar) return;
          const rows = observedSidebar.querySelectorAll(SELECTORS.sidebarRow);
          const entries = [];
          const seenKeys = new Set();

          for (let i = 0; i < rows.length; i++) {
            const row = rows[i];
            const link = row.matches(SELECTORS.threadLink)
              ? row
              : row.querySelector(SELECTORS.threadLink);
            const href = link ? link.getAttribute('href') || '' : '';
            const rawAria = row.getAttribute('aria-label') || '';
            const keySource = href || rawAria || (row.textContent || '').trim().slice(0, 40);
            if (!keySource) continue;

            const key = hashKey(keySource);
            if (seenKeys.has(key)) continue;
            seenKeys.add(key);

            const unreadEl = row.querySelector(SELECTORS.unreadMarker);
            const isUnread =
              Boolean(unreadEl) || /\b(unread|new message)/i.test(rawAria);
            let count = 0;
            if (isUnread) {
              const label = (unreadEl && unreadEl.getAttribute('aria-label')) || rawAria;
              count = parseBadgeCount(label) || 1;
            }
            const muted =
              /\bmuted\b/i.test(rawAria) || Boolean(row.querySelector(SELECTORS.mutedMarker));

            entries.push({
              key,
              count,
              muted,
              index: entries.length
            });
          }

          const res = sidebarTracker.update(entries, {
            ignoreMuted: ctx.getSettings().ignoreMutedChats
          });
          if (ctx.getSettings().debugLogging) {
            console.log('[Ringer] messenger sidebar:', {
              rows: entries.length,
              unreadRows: entries.filter((e) => e.count > 0).length,
              isIncrease: res.isIncrease
            });
          }
          if (res.isIncrease) {
            const first = res.increased[0];
            ctx.emitSignal({
              signalType: 'sidebar-unread',
              dedupeKey: `fb-sb-${first.key}-${first.count}`
            });
          }
        }

        function attachSidebarObserver(sidebar) {
          if (sidebarObserver) sidebarObserver.disconnect();
          observedSidebar = sidebar;
          scanSidebar();

          sidebarObserver = new MutationObserver(() => {
            if (sidebarTimer) return;
            sidebarTimer = window.setTimeout(() => {
              sidebarTimer = null;
              scanSidebar();
            }, 220);
          });
          sidebarObserver.observe(sidebar, {
            childList: true,
            subtree: true,
            characterData: true,
            attributes: true,
            attributeFilter: ['aria-label']
          });
        }

        function syncContainers() {
          if (window.location.pathname !== lastPath) {
            lastPath = window.location.pathname;
            if (observedChatPane) {
              resetFeedBaseline(observedChatPane);
            }
          }

          const pane = document.querySelector(SELECTORS.chatPane);
          if (pane && pane !== observedChatPane) {
            attachChatObserver(pane);
          } else if (!pane && observedChatPane) {
            if (chatObserver) chatObserver.disconnect();
            chatObserver = null;
            observedChatPane = null;
          }

          const sidebar = findSidebarPane();
          if (sidebar && sidebar !== observedSidebar) {
            attachSidebarObserver(sidebar);
          }
        }

        syncContainers();
        const rootObserver = new MutationObserver(() => {
          syncContainers();
        });
        rootObserver.observe(document.body, { childList: true, subtree: true });
        window.addEventListener('popstate', syncContainers);

        return () => {
          rootObserver.disconnect();
          window.removeEventListener('popstate', syncContainers);
          if (chatObserver) chatObserver.disconnect();
          if (sidebarObserver) sidebarObserver.disconnect();
          if (sidebarTimer) window.clearTimeout(sidebarTimer);
        };
      }
    };
  }

  root.Ringer.adapters = root.Ringer.adapters || [];
  root.Ringer.adapters.push(createMessengerAdapter());
})(globalThis);
