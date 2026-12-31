(function (root) {
  'use strict';

  const { createActiveFeedTracker, createSidebarBadgeTracker, parseBadgeCount } = root.Ringer;

  // Declarative data-pagelet / ARIA selectors captured from live Meta Business Suite Inbox.
  // Works across all pages/businesses (asset_id, business_id, mailbox_id, selected_item_id).
  const SELECTORS = {
    messageListContainer:
      '[aria-label="Message list container with messages, suggestions, and typing indicators"], [aria-label*="Message list container" i]',
    chatPane:
      '[aria-label="Message list container with messages, suggestions, and typing indicators"], [aria-label*="Message list container" i], [data-pagelet="BizInboxDetailSectionWrapper"], [role="main"]',
    textMessage: '[data-scope="text_message"]',
    messageTable: '[data-scope="messages_table"]',
    messageScope: '[data-scope="text_message"], [data-scope="messages_table"], [role="row"]',
    messageRow: '[role="row"], [data-scope="text_message"], [data-scope="messages_table"]',
    sidebarPrimary:
      '[data-pagelet="GenericBizInboxThreadListViewBody"], [data-pagelet="BizP13NInboxUinifiedThreadListView"], [data-pagelet="GenericThreadListView"]',
    sidebarFallback: 'div[role="grid"]',
    sidebarRow: '[role="row"], [role="listitem"], [role="button"][tabindex="0"], a[href]',
    unreadMarker: '[aria-label*="unread" i], [aria-label*="Mark as read" i]',
    mutedMarker: '[aria-label*="muted" i], [aria-label*="Unmute" i]'
  };

  const OUTGOING_TEXT_RE = /(^\s*(you sent|you:|delivered|seen by)|\bsent by\b)/i;
  const TYPING_TEXT_RE = /\b(is typing|are typing)\b/i;
  const LOADING_TEXT_RE = /^\s*loading\.{0,3}\s*$/i;

  function hashKey(str) {
    let h = 5381;
    const input = String(str || '');
    for (let i = 0; i < input.length; i++) {
      h = ((h << 5) + h) ^ input.charCodeAt(i);
    }
    return (h >>> 0).toString(36);
  }

  function isTypingRow(row) {
    const text = (row.textContent || '').trim();
    return TYPING_TEXT_RE.test(text);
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
    try {
      const u = new URL(window.location.href);
      const assetId = u.searchParams.get('asset_id') || '';
      const selectedId = u.searchParams.get('selected_item_id') || '';
      const threadType = u.searchParams.get('thread_type') || '';
      return hashKey(`${u.pathname}|${assetId}|${selectedId}|${threadType}`);
    } catch {
      return hashKey(window.location.href);
    }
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

    // Secondary geometric heuristic: check right-alignment of inner bubble inside pane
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

  function findRealFeed(container) {
    if (!container) return null;
    // Walk down wrapper divs until we find the container with multiple message blocks.
    let best = container;
    let cur = container;
    for (let depth = 0; depth < 6 && cur; depth++) {
      const nonEmpty = [];
      for (const child of cur.children) {
        if ((child.textContent || '').trim().length > 0) {
          nonEmpty.push(child);
        }
      }
      if (nonEmpty.length === 1) {
        cur = nonEmpty[0];
        best = cur;
      } else if (nonEmpty.length > 1) {
        best = cur;
        break;
      } else {
        break;
      }
    }
    return best;
  }

  function isIgnoredText(text) {
    const t = String(text || '').trim();
    if (!t) return true;
    return TYPING_TEXT_RE.test(t) || LOADING_TEXT_RE.test(t);
  }

  function isMessageRow(el, pane, realFeed) {
    if (!el || el.nodeType !== Node.ELEMENT_NODE) return null;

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
    } else if (realFeed && (el.parentElement === realFeed || realFeed.contains(el))) {
      // Find the direct child block of the real message feed
      let block = el;
      while (block && block.parentElement && block.parentElement !== realFeed) {
        block = block.parentElement;
      }
      if (block && block.parentElement === realFeed) {
        row = block;
      }
    } else if (pane && pane.matches && pane.matches(SELECTORS.messageListContainer)) {
      if (el.parentElement === pane) row = el;
    }
    if (!row) return null;

    const text = (row.textContent || '').trim();
    const hasContent =
      row.matches(SELECTORS.messageScope) ||
      row.querySelector('[dir="auto"], img, video, audio') ||
      text.length > 0;
    if (!hasContent || isIgnoredText(text)) return null;
    if (row.querySelector('[role="textbox"], [contenteditable="true"]')) return null;

    return row;
  }

  function extractRowId(row) {
    const scope = row.getAttribute('data-testid') || row.getAttribute('id') || '';
    const text = (row.textContent || '').trim().slice(0, 80);
    return scope || text ? hashKey(`${scope}|${text}`) : '';
  }

  function collectExistingRowIds(pane, realFeed) {
    let rows = pane.querySelectorAll(SELECTORS.textMessage);
    if (rows.length === 0) {
      rows = pane.querySelectorAll(SELECTORS.messageTable);
    }
    if (rows.length === 0) {
      rows = pane.querySelectorAll('[role="row"]');
    }
    if (rows.length === 0 && realFeed) {
      rows = realFeed.children;
    }
    const ids = [];
    for (const row of rows) {
      const id = extractRowId(row);
      if (id) ids.push(id);
    }
    return ids;
  }

  function hasBoldUnreadText(row) {
    const spans = row.querySelectorAll('span, div');
    let checked = 0;
    for (const el of spans) {
      if (el.children.length > 0) continue;
      const text = (el.textContent || '').trim();
      if (!text || text.length < 2) continue;
      checked++;
      if (checked > 10) break;
      const fw = Number.parseInt(window.getComputedStyle(el).fontWeight, 10);
      if (Number.isFinite(fw) && fw >= 700) {
        return true;
      }
    }
    return false;
  }

  function getThreadListRows(sidebar) {
    let rows = sidebar.querySelectorAll(SELECTORS.sidebarRow);
    if (rows.length > 0) return rows;

    // Business Suite Inbox often renders thread items as plain clickable divs
    const feed = findRealFeed(sidebar);
    if (feed && feed.children.length > 0) {
      const out = [];
      for (const child of feed.children) {
        if ((child.textContent || '').trim().length > 0) {
          out.push(child);
        }
      }
      return out;
    }
    return [];
  }

  function createBusinessAdapter() {
    return {
      id: 'business',
      displayName: 'FB Business Inbox',
      matches(url) {
        if (!url) return false;
        const host = url.hostname.toLowerCase();
        return host === 'business.facebook.com' && /\/inbox(\/|$)/i.test(url.pathname);
      },
      start(ctx) {
        const feedTracker = createActiveFeedTracker({
          graceMs: ctx.constants.ACTIVITY_DEFAULTS.HYDRATION_GRACE_MS,
          maxSeen: ctx.constants.ACTIVITY_DEFAULTS.MAX_SEEN_IDS
        });
        const sidebarTracker = createSidebarBadgeTracker({ topWindow: 5 });

        let observedChatPane = null;
        let observedSidebar = null;
        let chatObserver = null;
        let sidebarObserver = null;
        let lastKnownLastRow = null;
        let sidebarTimer = null;
        let lastKey = getActiveChatKey();

        function resetFeedBaseline(pane) {
          const realFeed = findRealFeed(pane);
          const existingIds = collectExistingRowIds(pane, realFeed);
          feedTracker.resetChat(getActiveChatKey(), Date.now(), existingIds);
          const rows =
            realFeed && realFeed.children.length > 0
              ? realFeed.children
              : pane.querySelectorAll(SELECTORS.messageRow);
          lastKnownLastRow = rows.length > 0 ? rows[rows.length - 1] : null;
        }

        function findChatPane() {
          const direct = document.querySelector(SELECTORS.messageListContainer);
          if (direct) return direct;
          const candidates = document.querySelectorAll(SELECTORS.chatPane);
          for (const el of candidates) {
            if (el.querySelector(SELECTORS.messageScope)) return el;
          }
          return candidates[0] || null;
        }

        function attachChatObserver(pane) {
          if (chatObserver) chatObserver.disconnect();
          observedChatPane = pane;
          resetFeedBaseline(pane);

          chatObserver = new MutationObserver((mutations) => {
            const currentKey = getActiveChatKey();
            if (currentKey !== feedTracker.getChatKey()) {
              lastKey = currentKey;
              resetFeedBaseline(pane);
              return;
            }

            const now = Date.now();
            const debug = ctx.getSettings().debugLogging;
            const realFeed = findRealFeed(pane);
            for (const mutation of mutations) {
              for (const added of mutation.addedNodes) {
                const row = isMessageRow(added, pane, realFeed);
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
                    console.log('[Ringer] business skip:', {
                      reason: typing ? 'typing' : 'outgoing',
                      text: (row.textContent || '').trim().slice(0, 50)
                    });
                  }
                  continue;
                }

                const isNew = feedTracker.recordIncoming({ id, isAtBottom, now });
                if (debug) {
                  console.log('[Ringer] business incoming:', {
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
                    dedupeKey: `bs-dom-${id || now}`
                  });
                }
              }
            }
          });

          chatObserver.observe(pane, { childList: true, subtree: true });
        }

        function findSidebarPane() {
          const primaries = document.querySelectorAll(SELECTORS.sidebarPrimary);
          for (const el of primaries) {
            if (el.querySelector(SELECTORS.sidebarRow)) return el;
          }
          const fallbacks = document.querySelectorAll(SELECTORS.sidebarFallback);
          for (const el of fallbacks) {
            if (el.querySelector(SELECTORS.unreadMarker)) return el;
          }
          return primaries[0] || fallbacks[0] || null;
        }

        function scanSidebar() {
          if (!observedSidebar) return;
          const rows = getThreadListRows(observedSidebar);
          const entries = [];
          const seenKeys = new Set();

          for (let i = 0; i < rows.length; i++) {
            const row = rows[i];
            const rawAria = row.getAttribute('aria-label') || '';
            const rawText = (row.textContent || '').trim();
            const keySource = rawAria || rawText.slice(0, 60);
            if (!keySource) continue;

            const key = hashKey(keySource);
            if (seenKeys.has(key)) continue;
            seenKeys.add(key);

            const unreadEl = row.querySelector(SELECTORS.unreadMarker);
            const isUnread =
              Boolean(unreadEl) ||
              /\b(unread|new message)/i.test(rawAria) ||
              hasBoldUnreadText(row);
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
            console.log('[Ringer] business sidebar:', {
              rows: entries.length,
              unreadRows: entries.filter((e) => e.count > 0).length,
              isIncrease: res.isIncrease
            });
          }
          if (res.isIncrease) {
            const first = res.increased[0];
            ctx.emitSignal({
              signalType: 'sidebar-unread',
              dedupeKey: `bs-sb-${first.key}-${first.count}`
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
          const currentKey = getActiveChatKey();
          if (currentKey !== lastKey) {
            lastKey = currentKey;
            if (observedChatPane) {
              resetFeedBaseline(observedChatPane);
            }
          }

          const pane = findChatPane();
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
  root.Ringer.adapters.push(createBusinessAdapter());
})(globalThis);
