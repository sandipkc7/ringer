(function (root) {
  'use strict';

  const {
    createActiveFeedTracker,
    createSidebarBadgeTracker,
    parseBadgeCount,
    detectTelegramVariant
  } = root.Ringer;

  // Declarative selectors for Telegram Web K (/k/) and Web A (/a/)
  const SELECTORS_K = {
    variant: 'k',
    chatPane: '.bubbles, .chat.active .bubbles-inner',
    headerTitle: '.chat-info .peer-title, .top .peer-title',
    peerContainer: '.chat.active[data-peer-id], [data-peer-id]',
    incomingBubble: '.bubble:not(.is-out):not(.is-date):not(.is-system):not(.service)',
    outgoingMarker: '.is-out',
    systemMarker: '.is-date, .is-system, .service',
    idAttr: 'data-mid',
    sidebarPane: '.chatlist, .chatlist-parts',
    sidebarRow: '.chatlist-chat, a.row',
    rowTitle: '.peer-title, .dialog-title .user-title',
    unreadBadge: '.dialog-subtitle-badge.unread, .badge.badge-unread',
    mutedMarker: '.is-muted, .dialog-muted'
  };

  const SELECTORS_A = {
    variant: 'a',
    chatPane: '.messages-container, .MessageList',
    headerTitle: '.MiddleHeader .fullName, .MiddleHeader .chat-title, .chat-title',
    peerContainer: '.MessageList',
    incomingBubble: '.Message:not(.own)',
    outgoingMarker: '.own',
    systemMarker: '.ActionMessage, .sticky-date',
    idAttr: 'data-message-id',
    sidebarPane: '.chat-list',
    sidebarRow: '.ListItem, a.ListItem-button, a[href^="#"]',
    rowTitle: '.fullName, .title h3, .chat-title',
    unreadBadge: '.chat-badge-transition.shown, .chat-badge-transition, .ChatBadge.unread, [class*="chat-badge"]',
    mutedMarker: '.muted, .icon-muted, [class*="muted"]'
  };

  function hashKey(str) {
    let h = 5381;
    const input = String(str || '');
    for (let i = 0; i < input.length; i++) {
      h = ((h << 5) + h) ^ input.charCodeAt(i);
    }
    return (h >>> 0).toString(36);
  }

  function pickSelectors() {
    const variant = detectTelegramVariant(window.location.href);
    if (variant === 'k') return SELECTORS_K;
    if (variant === 'a') return SELECTORS_A;
    // Fallback DOM probe if opened at web.telegram.org root
    if (document.querySelector('.bubbles, .chatlist')) return SELECTORS_K;
    if (document.querySelector('.MessageList, .MiddleHeader')) return SELECTORS_A;
    return SELECTORS_K;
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

  function createTelegramAdapter() {
    return {
      id: 'telegram',
      displayName: 'Telegram Web',
      matches(url) {
        return url && url.hostname.toLowerCase() === 'web.telegram.org';
      },
      start(ctx) {
        const feedTracker = createActiveFeedTracker({
          graceMs: ctx.constants.ACTIVITY_DEFAULTS.HYDRATION_GRACE_MS,
          maxSeen: ctx.constants.ACTIVITY_DEFAULTS.MAX_SEEN_IDS
        });
        const sidebarTracker = createSidebarBadgeTracker({ topWindow: 3 });

        let sel = pickSelectors();
        let observedChatPane = null;
        let observedSidebar = null;
        let chatObserver = null;
        let sidebarObserver = null;
        let lastKnownLastNode = null;
        let sidebarTimer = null;
        let lastHref = window.location.href;

        function findIncomingNode(el) {
          if (!el || el.nodeType !== Node.ELEMENT_NODE) return null;
          let candidate = null;
          if (el.matches(sel.incomingBubble)) {
            candidate = el;
          } else if (el.querySelector) {
            candidate = el.querySelector(sel.incomingBubble);
          }
          if (!candidate) return null;
          if (
            candidate.matches(sel.outgoingMarker) ||
            candidate.closest(sel.outgoingMarker) ||
            candidate.matches(sel.systemMarker)
          ) {
            return null;
          }
          return candidate;
        }

        function getMessageId(node) {
          const direct = node.getAttribute(sel.idAttr);
          if (direct) return direct;
          const child = node.querySelector(`[${sel.idAttr}]`);
          if (child) return child.getAttribute(sel.idAttr) || '';
          const slice = (node.textContent || '').trim().slice(0, 80);
          return slice ? hashKey(slice) : '';
        }

        function getActiveChatKey() {
          if (sel.variant === 'a' && window.location.hash) {
            return hashKey(`a|${window.location.hash}`);
          }
          const peerEl = document.querySelector(sel.peerContainer);
          const peerId = peerEl ? peerEl.getAttribute('data-peer-id') || '' : '';
          if (peerId) {
            return hashKey(`${sel.variant}|${peerId}`);
          }
          const headerEl = document.querySelector(sel.headerTitle);
          const headerText = headerEl ? (headerEl.textContent || '').trim() : '';
          return hashKey(`${sel.variant}|${window.location.hash}|${headerText}`);
        }

        function isActiveChatMuted() {
          const activeRow = document.querySelector(
            sel.variant === 'k'
              ? '.chatlist-chat.active, a.row.active'
              : '.ListItem.chat-item-wrapper.selected, .chat-item.selected'
          );
          if (activeRow && activeRow.querySelector(sel.mutedMarker)) {
            return true;
          }
          return false;
        }

        function resetFeedBaseline(pane) {
          const existingNodes = pane.querySelectorAll(sel.incomingBubble);
          const existingIds = [];
          for (const n of existingNodes) {
            if (n.matches(sel.outgoingMarker) || n.matches(sel.systemMarker)) continue;
            const id = getMessageId(n);
            if (id) existingIds.push(id);
          }
          feedTracker.resetChat(getActiveChatKey(), Date.now(), existingIds);
          lastKnownLastNode =
            existingNodes.length > 0 ? existingNodes[existingNodes.length - 1] : null;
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
            const muted = ctx.getSettings().ignoreMutedChats && isActiveChatMuted();

            for (const mutation of mutations) {
              for (const added of mutation.addedNodes) {
                const msgNode = findIncomingNode(added);
                if (!msgNode) continue;

                const id = getMessageId(msgNode);
                const scroller = getScrollableAncestor(msgNode);
                const nearBottom =
                  !scroller ||
                  scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight <= 260;
                const appendedAfterLast =
                  !lastKnownLastNode ||
                  !document.contains(lastKnownLastNode) ||
                  Boolean(
                    lastKnownLastNode.compareDocumentPosition(msgNode) &
                      Node.DOCUMENT_POSITION_FOLLOWING
                  );
                const isAtBottom = nearBottom || appendedAfterLast;

                if (appendedAfterLast) {
                  lastKnownLastNode = msgNode;
                }

                const isNew = feedTracker.recordIncoming({ id, isAtBottom, now });
                if (debug) {
                  console.log('[Ringer] telegram incoming:', {
                    variant: sel.variant,
                    id,
                    isNew,
                    muted,
                    isAtBottom,
                    inGrace: feedTracker.isInGracePeriod(now)
                  });
                }
                if (isNew && !muted) {
                  ctx.emitSignal({
                    signalType: 'active-chat-dom',
                    dedupeKey: `tg-${sel.variant}-dom-${id || now}`
                  });
                }
              }
            }
          });

          chatObserver.observe(pane, { childList: true, subtree: true });
        }

        function scanSidebar() {
          if (!observedSidebar) return;
          const rows = observedSidebar.querySelectorAll(sel.sidebarRow);
          const entries = [];
          const seenKeys = new Set();

          for (let i = 0; i < rows.length; i++) {
            const row = rows[i];
            const peerId = row.getAttribute('data-peer-id') || '';
            const href = row.getAttribute('href') || (row.querySelector('a[href^="#"]')?.getAttribute('href') || '');
            const titleEl = row.querySelector(sel.rowTitle);
            const rawTitle = titleEl ? (titleEl.textContent || '').trim() : '';
            const keySource = peerId || href || rawTitle;
            if (!keySource) continue;

            const key = hashKey(keySource);
            if (seenKeys.has(key)) continue;
            seenKeys.add(key);

            const badgeEl = row.querySelector(sel.unreadBadge);
            const count = badgeEl ? parseBadgeCount(badgeEl.textContent) : 0;
            const muted =
              row.matches(sel.mutedMarker) || Boolean(row.querySelector(sel.mutedMarker));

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
            console.log('[Ringer] telegram sidebar:', {
              variant: sel.variant,
              rows: entries.length,
              unreadRows: entries.filter((e) => e.count > 0).length,
              isIncrease: res.isIncrease
            });
          }
          if (res.isIncrease) {
            const first = res.increased[0];
            ctx.emitSignal({
              signalType: 'sidebar-unread',
              dedupeKey: `tg-${sel.variant}-sb-${first.key}-${first.count}`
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
            attributeFilter: ['class']
          });
        }

        function syncContainers() {
          const nextSel = pickSelectors();
          if (nextSel.variant !== sel.variant) {
            sel = nextSel;
            observedChatPane = null;
            observedSidebar = null;
            sidebarTracker.reset();
          }

          if (window.location.href !== lastHref) {
            lastHref = window.location.href;
            if (observedChatPane) {
              resetFeedBaseline(observedChatPane);
            }
          }

          const pane = document.querySelector(sel.chatPane);
          if (pane && pane !== observedChatPane) {
            attachChatObserver(pane);
          } else if (!pane && observedChatPane) {
            if (chatObserver) chatObserver.disconnect();
            chatObserver = null;
            observedChatPane = null;
          }

          const sidebar = document.querySelector(sel.sidebarPane);
          if (sidebar && sidebar !== observedSidebar) {
            attachSidebarObserver(sidebar);
          }
        }

        syncContainers();
        const rootObserver = new MutationObserver(() => {
          syncContainers();
        });
        rootObserver.observe(document.body, { childList: true, subtree: true });
        window.addEventListener('hashchange', syncContainers);

        return () => {
          rootObserver.disconnect();
          window.removeEventListener('hashchange', syncContainers);
          if (chatObserver) chatObserver.disconnect();
          if (sidebarObserver) sidebarObserver.disconnect();
          if (sidebarTimer) window.clearTimeout(sidebarTimer);
        };
      }
    };
  }

  root.Ringer.adapters = root.Ringer.adapters || [];
  root.Ringer.adapters.push(createTelegramAdapter());
})(globalThis);
