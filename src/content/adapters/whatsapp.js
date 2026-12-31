(function (root) {
  'use strict';

  const { createActiveFeedTracker, createSidebarBadgeTracker, parseBadgeCount } = root.Ringer;

  // Declarative selectors isolated here so future WhatsApp Web DOM updates are quick to patch.
  const SELECTORS = {
    chatPane: '#main, [role="main"]',
    chatHeaderTitle: '#main header span[dir="auto"][title], #main header span[dir="auto"], #main header [title], [role="main"] header span[dir="auto"]',
    messageRow: 'div.message-in, div[data-id], div[role="row"]',
    incomingMarker: '.message-in, [data-pre-plain-text]',
    outgoingMarker: '.message-out',
    sidebarPrimary: '#pane-side',
    sidebarFallback: 'div[aria-label*="Chat list" i]',
    sidebarRow: '[role="row"], [role="listitem"]',
    rowTitle: 'span[dir="auto"][title], span[title], [dir="auto"]',
    unreadBadge: 'span[aria-label*="unread" i], [data-testid="icon-unread-count"]',
    mutedMarker: '[data-icon="muted"], span[aria-label*="muted" i]'
  };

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

  function isIncomingRow(el) {
    if (!el || el.nodeType !== Node.ELEMENT_NODE) return null;
    // Direct incoming row or container with incoming child
    let candidate = null;
    if (el.matches(SELECTORS.incomingMarker)) {
      candidate = el.closest('[data-id]') || el;
    } else if (el.querySelector) {
      const inner = el.querySelector(SELECTORS.incomingMarker);
      if (inner) {
        candidate = inner.closest('[data-id]') || inner;
      }
    }
    if (!candidate) return null;

    // Exclude outgoing messages reliably via class and WhatsApp's data-id prefix ("true_" = sent by self)
    if (
      candidate.matches(SELECTORS.outgoingMarker) ||
      candidate.closest(SELECTORS.outgoingMarker) ||
      candidate.querySelector(SELECTORS.outgoingMarker)
    ) {
      return null;
    }

    const dataId =
      candidate.getAttribute('data-id') ||
      (candidate.querySelector('[data-id]') && candidate.querySelector('[data-id]').getAttribute('data-id')) ||
      '';
    if (dataId && /^true_/i.test(dataId)) {
      return null;
    }

    return { node: candidate, dataId };
  }

  function extractMessageId(node, dataId) {
    if (dataId) return dataId;
    const pre =
      (node.getAttribute && node.getAttribute('data-pre-plain-text')) ||
      (node.querySelector('[data-pre-plain-text]') &&
        node.querySelector('[data-pre-plain-text]').getAttribute('data-pre-plain-text')) ||
      '';
    const textSlice = (node.textContent || '').trim().slice(0, 80);
    return pre || textSlice ? hashKey(`${pre}|${textSlice}`) : '';
  }

  function collectIncomingNodes(pane) {
    const nodes = pane.querySelectorAll(SELECTORS.incomingMarker);
    const ids = [];
    for (const n of nodes) {
      const match = isIncomingRow(n);
      if (match) {
        const id = extractMessageId(match.node, match.dataId);
        if (id) ids.push(id);
      }
    }
    return ids;
  }

  function getActiveChatKey(pane) {
    const titleEl = document.querySelector(SELECTORS.chatHeaderTitle);
    const headerText = titleEl ? (titleEl.getAttribute('title') || titleEl.textContent || '').trim() : '';
    if (headerText) {
      return hashKey(headerText);
    }
    const idEls = pane ? pane.querySelectorAll('[data-id]') : [];
    const lastIdEl = idEls.length > 0 ? idEls[idEls.length - 1] : null;
    const remotePart = lastIdEl ? String(lastIdEl.getAttribute('data-id')).split('_')[1] || '' : '';
    return hashKey(remotePart || '__unknown__');
  }

  function isActiveChatMuted(pane) {
    if (!pane) return false;
    const header = pane.querySelector('header');
    return Boolean(header && header.querySelector(SELECTORS.mutedMarker));
  }

  function createWhatsAppAdapter() {
    return {
      id: 'whatsapp',
      displayName: 'WhatsApp Web',
      matches(url) {
        return url && url.hostname.toLowerCase() === 'web.whatsapp.com';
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
        let lastKnownLastNode = null;
        let sidebarTimer = null;

        function resetFeedBaseline(pane) {
          const existing = collectIncomingNodes(pane);
          const chatKey = getActiveChatKey(pane);
          feedTracker.resetChat(chatKey, Date.now(), existing);
          const allIncoming = pane.querySelectorAll(SELECTORS.incomingMarker);
          lastKnownLastNode = allIncoming.length > 0 ? allIncoming[allIncoming.length - 1] : null;
        }

        function attachChatObserver(pane) {
          if (chatObserver) chatObserver.disconnect();
          observedChatPane = pane;
          resetFeedBaseline(pane);

          chatObserver = new MutationObserver((mutations) => {
            // Detect chat switch inside the same #main element
            const currentKey = getActiveChatKey(pane);
            if (currentKey !== feedTracker.getChatKey()) {
              resetFeedBaseline(pane);
              return;
            }

            const now = Date.now();
            const ignoreMuted = ctx.getSettings().ignoreMutedChats;
            const muted = ignoreMuted && isActiveChatMuted(pane);

            for (const mutation of mutations) {
              for (const added of mutation.addedNodes) {
                if (!added || added.nodeType !== Node.ELEMENT_NODE) continue;
                const match = isIncomingRow(added);
                if (!match) continue;

                const id = extractMessageId(match.node, match.dataId);
                const scroller = getScrollableAncestor(match.node);
                const nearBottom =
                  !scroller ||
                  scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight <= 240;
                const appendedAfterLast =
                  !lastKnownLastNode ||
                  !document.contains(lastKnownLastNode) ||
                  Boolean(
                    lastKnownLastNode.compareDocumentPosition(match.node) &
                      Node.DOCUMENT_POSITION_FOLLOWING
                  );
                const isAtBottom = nearBottom || appendedAfterLast;

                if (appendedAfterLast) {
                  lastKnownLastNode = match.node;
                }

                const isNew = feedTracker.recordIncoming({ id, isAtBottom, now });
                if (isNew && !muted) {
                  ctx.emitSignal({
                    signalType: 'active-chat-dom',
                    dedupeKey: `wa-dom-${id || now}`
                  });
                }
              }
            }
          });

          chatObserver.observe(pane, { childList: true, subtree: true });
        }

        function scanSidebar() {
          if (!observedSidebar) return;
          const rows = observedSidebar.querySelectorAll(SELECTORS.sidebarRow);
          const entries = [];
          for (let i = 0; i < rows.length; i++) {
            const row = rows[i];
            const titleEl = row.querySelector(SELECTORS.rowTitle);
            const rawTitle = titleEl
              ? (titleEl.getAttribute('title') || titleEl.textContent || '').trim()
              : '';
            if (!rawTitle) continue;

            const badgeEl = row.querySelector(SELECTORS.unreadBadge);
            let count = 0;
            if (badgeEl) {
              const aria = badgeEl.getAttribute('aria-label') || '';
              count = parseBadgeCount(aria) || parseBadgeCount(badgeEl.textContent) || 1;
            }
            const muted = Boolean(row.querySelector(SELECTORS.mutedMarker));
            entries.push({
              key: hashKey(rawTitle),
              count,
              muted,
              index: i
            });
          }

          const res = sidebarTracker.update(entries, {
            ignoreMuted: ctx.getSettings().ignoreMutedChats
          });
          if (res.isIncrease) {
            const first = res.increased[0];
            ctx.emitSignal({
              signalType: 'sidebar-unread',
              dedupeKey: `wa-sb-${first.key}-${first.count}`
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
            }, 180);
          });
          sidebarObserver.observe(sidebar, {
            childList: true,
            subtree: true,
            characterData: true,
            attributes: true,
            attributeFilter: ['aria-label']
          });
        }

        function findSidebarPane() {
          const primary = document.querySelector(SELECTORS.sidebarPrimary);
          if (primary) return primary;
          const fallbacks = document.querySelectorAll(SELECTORS.sidebarFallback);
          for (const el of fallbacks) {
            if (el.querySelector(SELECTORS.sidebarRow)) return el;
          }
          return fallbacks[0] || null;
        }

        function syncContainers() {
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

        return () => {
          rootObserver.disconnect();
          if (chatObserver) chatObserver.disconnect();
          if (sidebarObserver) sidebarObserver.disconnect();
          if (sidebarTimer) window.clearTimeout(sidebarTimer);
        };
      }
    };
  }

  root.Ringer.adapters = root.Ringer.adapters || [];
  root.Ringer.adapters.push(createWhatsAppAdapter());
})(globalThis);
