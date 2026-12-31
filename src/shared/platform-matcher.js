(function (root) {
  'use strict';

  const constants =
    typeof module !== 'undefined' && module.exports
      ? require('./constants.js')
      : root.Ringer;

  const { PLATFORM_INFO } = constants;

  function parseUrl(input) {
    if (!input) return null;
    if (input instanceof URL) return input;
    try {
      return new URL(String(input));
    } catch {
      return null;
    }
  }

  function matchPlatform(input) {
    const url = parseUrl(input);
    if (!url || (url.protocol !== 'https:' && url.protocol !== 'http:')) {
      return null;
    }

    const host = url.hostname.toLowerCase();
    if (host === 'web.whatsapp.com') {
      return PLATFORM_INFO.whatsapp;
    }
    if (host === 'web.telegram.org') {
      return PLATFORM_INFO.telegram;
    }
    if (
      host === 'www.messenger.com' ||
      host === 'messenger.com' ||
      ((host === 'www.facebook.com' || host === 'facebook.com') &&
        url.pathname.toLowerCase().startsWith('/messages'))
    ) {
      return PLATFORM_INFO.messenger;
    }
    if (host === 'business.facebook.com' && /\/inbox(\/|$)/i.test(url.pathname)) {
      return PLATFORM_INFO.business;
    }

    return null;
  }

  function detectTelegramVariant(input) {
    const url = parseUrl(input);
    if (!url || url.hostname.toLowerCase() !== 'web.telegram.org') {
      return 'unknown';
    }
    const path = url.pathname.toLowerCase();
    if (path.startsWith('/k')) return 'k';
    if (path.startsWith('/a')) return 'a';
    return 'unknown';
  }

  const api = {
    matchPlatform,
    detectTelegramVariant
  };

  root.Ringer = Object.assign(root.Ringer || {}, api);
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
})(globalThis);
