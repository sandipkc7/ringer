(function () {
  'use strict';

  const { MSG, getPresetById, audioStore } = globalThis.Ringer;
  const alarmEl = document.getElementById('alarm-audio');
  const previewEl = document.getElementById('preview-audio');

  let activeAlarmKey = null;
  let alarmObjectUrl = null;
  let previewObjectUrl = null;

  function clampVolume(value) {
    const num = Number(value);
    if (!Number.isFinite(num)) return 0.8;
    return Math.max(0, Math.min(1, num));
  }

  function revokeUrl(url) {
    if (url) {
      try {
        URL.revokeObjectURL(url);
      } catch {
        // Ignore already-revoked URLs
      }
    }
  }

  async function resolveSoundSource(soundId) {
    if (soundId === 'custom') {
      try {
        const record = await audioStore.getCustomAudio();
        if (record && record.blob) {
          const url = URL.createObjectURL(record.blob);
          return {
            url,
            isObjectUrl: true,
            cacheKey: `custom:${record.updatedAt || record.size}:${record.name}`
          };
        }
      } catch {
        // Fall through to default preset if IndexedDB is empty or unavailable
      }
    }

    const preset = getPresetById(soundId) || getPresetById('classic-alarm');
    return {
      url: chrome.runtime.getURL(preset.path),
      isObjectUrl: false,
      cacheKey: `preset:${preset.id}`
    };
  }

  function stopPreview() {
    previewEl.pause();
    previewEl.currentTime = 0;
    previewEl.removeAttribute('src');
    previewEl.load();
    revokeUrl(previewObjectUrl);
    previewObjectUrl = null;
  }

  function stopAlarm() {
    alarmEl.pause();
    alarmEl.currentTime = 0;
  }

  function isBlockedError(err) {
    if (!err) return false;
    return err.name === 'NotAllowedError' || /not allowed|user didn't interact/i.test(String(err.message));
  }

  async function loadAlarmSource(soundId, forceReload = false) {
    const resolved = await resolveSoundSource(soundId);
    if (!forceReload && activeAlarmKey === resolved.cacheKey && alarmEl.src) {
      if (resolved.isObjectUrl) {
        revokeUrl(resolved.url);
      }
      return;
    }

    revokeUrl(alarmObjectUrl);
    alarmObjectUrl = resolved.isObjectUrl ? resolved.url : null;
    activeAlarmKey = resolved.cacheKey;
    alarmEl.src = resolved.url;
    alarmEl.loop = true;
    alarmEl.load();
  }

  async function playAlarm(soundId, volume) {
    stopPreview();
    alarmEl.volume = clampVolume(volume);
    await loadAlarmSource(soundId, false);

    if (!alarmEl.paused && alarmEl.currentTime > 0) {
      return { ok: true, alreadyPlaying: true };
    }

    try {
      await alarmEl.play();
      return { ok: true, blocked: false };
    } catch (err) {
      const blocked = isBlockedError(err);
      return {
        ok: false,
        blocked,
        error: err ? `${err.name}: ${err.message}` : 'Playback failed'
      };
    }
  }

  async function previewSound(soundId, volume) {
    stopPreview();
    const resolved = await resolveSoundSource(soundId);
    previewObjectUrl = resolved.isObjectUrl ? resolved.url : null;
    previewEl.src = resolved.url;
    previewEl.loop = false;
    previewEl.volume = clampVolume(volume);
    previewEl.currentTime = 0;

    try {
      await previewEl.play();
      return { ok: true, blocked: false };
    } catch (err) {
      return {
        ok: false,
        blocked: isBlockedError(err),
        error: err ? `${err.name}: ${err.message}` : 'Preview failed'
      };
    }
  }

  async function unlockAudio(soundId, volume) {
    // Play the selected sound briefly (or full single loop if short) to unlock & confirm speakers
    const res = await previewSound(soundId, volume);
    return res;
  }

  previewEl.addEventListener('ended', () => {
    revokeUrl(previewObjectUrl);
    previewObjectUrl = null;
  });

  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (!message || message.target !== 'offscreen') {
      return false;
    }

    const reply = (promise) => {
      promise
        .then((res) => sendResponse(res))
        .catch((err) =>
          sendResponse({
            ok: false,
            blocked: isBlockedError(err),
            error: err ? err.message : String(err)
          })
        );
      return true;
    };

    switch (message.type) {
      case MSG.OFFSCREEN_PLAY_ALARM:
        return reply(playAlarm(message.soundId, message.volume));

      case MSG.OFFSCREEN_STOP_ALARM:
        stopAlarm();
        sendResponse({ ok: true });
        return false;

      case MSG.OFFSCREEN_SET_VOLUME:
        alarmEl.volume = clampVolume(message.volume);
        previewEl.volume = clampVolume(message.volume);
        sendResponse({ ok: true });
        return false;

      case MSG.OFFSCREEN_PREVIEW_SOUND:
        return reply(previewSound(message.soundId, message.volume));

      case MSG.OFFSCREEN_STOP_PREVIEW:
        stopPreview();
        sendResponse({ ok: true });
        return false;

      case MSG.OFFSCREEN_UNLOCK_AUDIO:
        return reply(unlockAudio(message.soundId, message.volume));

      case MSG.OFFSCREEN_RELOAD_SOURCE:
        return reply(
          (async () => {
            const wasPlaying = !alarmEl.paused;
            await loadAlarmSource(message.soundId, true);
            alarmEl.volume = clampVolume(message.volume);
            if (wasPlaying) {
              await alarmEl.play();
            }
            return { ok: true };
          })()
        );

      case MSG.OFFSCREEN_GET_STATUS:
        sendResponse({
          ok: true,
          playing: !alarmEl.paused,
          previewing: !previewEl.paused,
          volume: alarmEl.volume
        });
        return false;

      default:
        return false;
    }
  });
})();
