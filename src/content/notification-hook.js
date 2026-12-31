(function () {
  'use strict';

  const FLAG = '__RINGER_NOTIFICATION_HOOKED__';
  if (window[FLAG]) return;
  window[FLAG] = true;

  function emitSignal() {
    try {
      window.postMessage(
        {
          source: 'ringer-ext',
          type: 'RINGER_NOTIFICATION',
          ts: Date.now()
        },
        window.location.origin
      );
    } catch {
      // Never break host page notifications
    }
  }

  // Non-destructively observe window.Notification constructor (no content read)
  if (typeof window.Notification === 'function') {
    const OriginalNotification = window.Notification;
    const WrappedNotification = function Notification(title, options) {
      emitSignal();
      return new OriginalNotification(title, options);
    };

    WrappedNotification.prototype = OriginalNotification.prototype;
    Object.setPrototypeOf(WrappedNotification, OriginalNotification);

    try {
      window.Notification = WrappedNotification;
    } catch {
      // Ignore if host locked window.Notification
    }
  }

  // Non-destructively observe ServiceWorkerRegistration.prototype.showNotification
  if (
    typeof window.ServiceWorkerRegistration === 'function' &&
    window.ServiceWorkerRegistration.prototype &&
    typeof window.ServiceWorkerRegistration.prototype.showNotification === 'function'
  ) {
    const origShow = window.ServiceWorkerRegistration.prototype.showNotification;
    window.ServiceWorkerRegistration.prototype.showNotification = function showNotification() {
      emitSignal();
      return origShow.apply(this, arguments);
    };
  }
})();
