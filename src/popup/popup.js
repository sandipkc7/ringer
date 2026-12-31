(function () {
  'use strict';

  const { MSG, SOUND_PRESETS, STORAGE_KEYS, audioStore } = globalThis.Ringer;

  const els = {
    statusPill: document.getElementById('status-pill'),
    masterToggle: document.getElementById('master-toggle'),
    audioWarning: document.getElementById('audio-warning'),
    audioWarningText: document.getElementById('audio-warning-text'),
    unlockAudioBtn: document.getElementById('unlock-audio-btn'),
    ringingBanner: document.getElementById('ringing-banner'),
    ringingHeading: document.getElementById('ringing-heading'),
    ringingList: document.getElementById('ringing-list'),
    stopAllBtn: document.getElementById('stop-all-btn'),
    pendingBanner: document.getElementById('pending-banner'),
    pendingHeading: document.getElementById('pending-heading'),
    pendingRemaining: document.getElementById('pending-remaining'),
    cancelPendingBtn: document.getElementById('cancel-pending-btn'),
    snoozeActive: document.getElementById('snooze-active'),
    snoozeRemaining: document.getElementById('snooze-remaining'),
    resumeSnoozeBtn: document.getElementById('resume-snooze-btn'),
    timeoutSelect: document.getElementById('timeout-select'),
    delaySelect: document.getElementById('delay-select'),
    soundSelect: document.getElementById('sound-select'),
    previewBtn: document.getElementById('preview-btn'),
    volumeSlider: document.getElementById('volume-slider'),
    volumeValue: document.getElementById('volume-value'),
    toggleWhatsapp: document.getElementById('toggle-whatsapp'),
    toggleTelegram: document.getElementById('toggle-telegram'),
    toggleMessenger: document.getElementById('toggle-messenger'),
    toggleBusiness: document.getElementById('toggle-business'),
    soundWhatsapp: document.getElementById('sound-whatsapp'),
    soundTelegram: document.getElementById('sound-telegram'),
    soundMessenger: document.getElementById('sound-messenger'),
    soundBusiness: document.getElementById('sound-business'),
    previewWhatsappBtn: document.getElementById('preview-whatsapp-btn'),
    previewTelegramBtn: document.getElementById('preview-telegram-btn'),
    previewMessengerBtn: document.getElementById('preview-messenger-btn'),
    previewBusinessBtn: document.getElementById('preview-business-btn'),
    monitoredCount: document.getElementById('monitored-count'),
    openOptionsBtn: document.getElementById('open-options-btn')
  };

  let currentState = null;
  let customAudioMeta = null;
  let isPreviewing = false;
  let previewStopTimer = null;
  let tickTimer = null;

  function send(msg) {
    return new Promise((resolve) => {
      chrome.runtime.sendMessage(msg, (response) => {
        if (chrome.runtime.lastError) {
          resolve({ ok: false, error: chrome.runtime.lastError.message });
          return;
        }
        resolve(response || { ok: false });
      });
    });
  }

  function formatDuration(ms) {
    const totalSec = Math.max(0, Math.floor(ms / 1000));
    const mins = Math.floor(totalSec / 60);
    const secs = totalSec % 60;
    return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }

  function populateSoundOptions(selectedId) {
    els.soundSelect.innerHTML = '';
    for (const preset of SOUND_PRESETS) {
      const opt = document.createElement('option');
      opt.value = preset.id;
      opt.textContent = preset.label;
      els.soundSelect.appendChild(opt);
    }
    if (customAudioMeta) {
      const opt = document.createElement('option');
      opt.value = 'custom';
      opt.textContent = `Custom: ${customAudioMeta.name}`;
      els.soundSelect.appendChild(opt);
    }
    const target =
      selectedId === 'custom' && customAudioMeta ? 'custom' : selectedId || SOUND_PRESETS[0].id;
    els.soundSelect.value = target;
  }

  function getSoundLabel(soundId) {
    if (soundId === 'custom' && customAudioMeta) {
      return `Custom: ${customAudioMeta.name}`;
    }
    const preset = SOUND_PRESETS.find((p) => p.id === soundId);
    return preset ? preset.label : SOUND_PRESETS[0].label;
  }

  function populatePlatformSoundSelect(selectEl, selectedId, defaultSoundId) {
    selectEl.innerHTML = '';
    const defOpt = document.createElement('option');
    defOpt.value = 'default';
    defOpt.textContent = `Use default (${getSoundLabel(defaultSoundId)})`;
    selectEl.appendChild(defOpt);

    for (const preset of SOUND_PRESETS) {
      const opt = document.createElement('option');
      opt.value = preset.id;
      opt.textContent = preset.label;
      selectEl.appendChild(opt);
    }
    if (customAudioMeta) {
      const opt = document.createElement('option');
      opt.value = 'custom';
      opt.textContent = `Custom: ${customAudioMeta.name}`;
      selectEl.appendChild(opt);
    }
    const target =
      selectedId === 'custom' && !customAudioMeta ? 'default' : selectedId || 'default';
    selectEl.value = target;
  }

  function ensureTimeoutOption(seconds) {
    for (const stale of els.timeoutSelect.querySelectorAll('[data-custom-timeout="1"]')) {
      stale.remove();
    }
    const val = String(seconds);
    const exists = Array.from(els.timeoutSelect.options).some((opt) => opt.value === val);
    if (!exists) {
      const customOpt = document.createElement('option');
      customOpt.value = val;
      customOpt.dataset.customTimeout = '1';
      customOpt.textContent = `${seconds}s (custom)`;
      els.timeoutSelect.appendChild(customOpt);
    }
    els.timeoutSelect.value = val;
  }

  function ensureDelayOption(seconds) {
    for (const stale of els.delaySelect.querySelectorAll('[data-custom-delay="1"]')) {
      stale.remove();
    }
    const val = String(seconds);
    const exists = Array.from(els.delaySelect.options).some((opt) => opt.value === val);
    if (!exists) {
      const customOpt = document.createElement('option');
      customOpt.value = val;
      customOpt.dataset.customDelay = '1';
      customOpt.textContent = `${seconds}s (custom)`;
      els.delaySelect.appendChild(customOpt);
    }
    els.delaySelect.value = val;
  }

  function renderTimers() {
    if (!currentState) return;
    const now = Date.now();
    if (currentState.snoozedUntil && currentState.snoozedUntil > now) {
      els.snoozeRemaining.textContent = formatDuration(currentState.snoozedUntil - now);
    }
    const pendingTabs = currentState.pendingTabs || [];
    if (pendingTabs.length > 0) {
      const next = pendingTabs[0];
      els.pendingRemaining.textContent = formatDuration(next.triggerAt - now);
    }
    const elapsedEls = els.ringingList.querySelectorAll('[data-started-at]');
    for (const el of elapsedEls) {
      const started = Number(el.dataset.startedAt);
      const label = el.dataset.platformLabel || 'Tab';
      el.textContent = `${label} · ${formatDuration(now - started)}`;
    }
  }

  function renderState(state) {
    if (!state || !state.settings) return;
    currentState = state;
    const { settings, ringingTabs, snoozedUntil, audioBlocked, audioError, monitoredTabCount } =
      state;
    const now = Date.now();
    const snoozed = Boolean(snoozedUntil && snoozedUntil > now);
    const ringing = ringingTabs.length > 0 && !snoozed;

    // Status pill
    els.statusPill.className = 'status-pill';
    if (ringing) {
      els.statusPill.classList.add('status-ringing');
      els.statusPill.textContent = `Ringing (${ringingTabs.length})`;
    } else if (!settings.enabled) {
      els.statusPill.classList.add('status-paused');
      els.statusPill.textContent = 'Paused';
    } else if (snoozed) {
      els.statusPill.classList.add('status-snoozed');
      els.statusPill.textContent = 'Snoozed';
    } else {
      els.statusPill.classList.add('status-monitoring');
      els.statusPill.textContent = 'Monitoring';
    }

    els.masterToggle.checked = Boolean(settings.enabled);
    els.toggleWhatsapp.checked = Boolean(settings.platforms && settings.platforms.whatsapp);
    els.toggleTelegram.checked = Boolean(settings.platforms && settings.platforms.telegram);
    els.toggleMessenger.checked = Boolean(settings.platforms && settings.platforms.messenger);
    els.toggleBusiness.checked = Boolean(settings.platforms && settings.platforms.business);
    ensureTimeoutOption(settings.idleTimeoutSeconds);
    ensureDelayOption(settings.alarmDelaySeconds || 0);
    populateSoundOptions(settings.soundId);
    const platformSounds = settings.platformSounds || {};
    populatePlatformSoundSelect(els.soundWhatsapp, platformSounds.whatsapp, settings.soundId);
    populatePlatformSoundSelect(els.soundTelegram, platformSounds.telegram, settings.soundId);
    populatePlatformSoundSelect(els.soundMessenger, platformSounds.messenger, settings.soundId);
    populatePlatformSoundSelect(els.soundBusiness, platformSounds.business, settings.soundId);

    const volPct = Math.round((settings.volume || 0) * 100);
    els.volumeSlider.value = String(volPct);
    els.volumeValue.textContent = `${volPct}%`;

    // Audio warning banner
    els.audioWarning.classList.toggle('hidden', !audioBlocked);
    if (audioBlocked && audioError) {
      els.audioWarningText.textContent = 'Click below to unlock and verify alarm playback.';
    }

    // Ringing banner
    els.ringingBanner.classList.toggle('hidden', !ringing);
    if (ringing) {
      els.ringingHeading.textContent =
        ringingTabs.length === 1 ? 'Alarm Ringing' : `${ringingTabs.length} Alarms Ringing`;
      els.ringingList.innerHTML = '';

      for (const tab of ringingTabs) {
        const item = document.createElement('div');
        item.className = 'ringing-item';

        const meta = document.createElement('div');
        meta.className = 'ringing-meta';

        const name = document.createElement('span');
        name.className = 'ringing-name';
        name.textContent = tab.title || tab.platform;

        const platformLabel =
          tab.platform === 'whatsapp'
            ? 'WhatsApp Web'
            : tab.platform === 'telegram'
              ? 'Telegram Web'
              : tab.platform === 'messenger'
                ? 'Messenger'
                : tab.platform === 'business'
                  ? 'FB Business Inbox'
                  : tab.platform;

        const sub = document.createElement('span');
        sub.className = 'ringing-sub mono';
        sub.dataset.startedAt = String(tab.startedAt);
        sub.dataset.platformLabel = platformLabel;
        sub.textContent = `${platformLabel} · ${formatDuration(now - tab.startedAt)}`;

        meta.appendChild(name);
        meta.appendChild(sub);

        const actions = document.createElement('div');
        actions.className = 'ringing-actions';

        const openBtn = document.createElement('button');
        openBtn.type = 'button';
        openBtn.className = 'btn btn-secondary btn-sm';
        openBtn.textContent = 'Open';
        openBtn.addEventListener('click', async () => {
          const res = await send({ type: MSG.FOCUS_TAB, tabId: tab.tabId, clearAlarm: false });
          if (res.state) renderState(res.state);
        });

        const stopBtn = document.createElement('button');
        stopBtn.type = 'button';
        stopBtn.className = 'btn btn-danger-solid btn-sm';
        stopBtn.textContent = 'Stop';
        stopBtn.addEventListener('click', async () => {
          const res = await send({ type: MSG.STOP_TAB_ALARM, tabId: tab.tabId });
          if (res.state) renderState(res.state);
        });

        actions.appendChild(openBtn);
        actions.appendChild(stopBtn);
        item.appendChild(meta);
        item.appendChild(actions);
        els.ringingList.appendChild(item);
      }
    }

    // Pending delay banner
    const pendingTabs = Array.isArray(state.pendingTabs) ? state.pendingTabs : [];
    const showPending = !ringing && !snoozed && pendingTabs.length > 0;
    els.pendingBanner.classList.toggle('hidden', !showPending);
    if (showPending) {
      const next = pendingTabs[0];
      els.pendingHeading.textContent =
        pendingTabs.length === 1 ? 'Alarm starting in' : `${pendingTabs.length} alarms starting in`;
      els.pendingRemaining.textContent = formatDuration(next.triggerAt - now);
    }

    // Snooze banner
    els.snoozeActive.classList.toggle('hidden', !snoozed);
    if (snoozed) {
      els.snoozeRemaining.textContent = formatDuration(snoozedUntil - now);
    }

    const count = Number(monitoredTabCount) || 0;
    els.monitoredCount.textContent = `${count} tab${count === 1 ? '' : 's'} monitored`;
  }

  async function updateSettings(patch) {
    const res = await send({ type: MSG.UPDATE_SETTINGS, patch });
    if (res && res.state) {
      renderState(res.state);
    }
  }

  function resetPreviewButton() {
    isPreviewing = false;
    els.previewBtn.textContent = 'Test';
    if (previewStopTimer) {
      window.clearTimeout(previewStopTimer);
      previewStopTimer = null;
    }
  }

  // --- Events ---

  els.masterToggle.addEventListener('change', () => {
    updateSettings({ enabled: els.masterToggle.checked });
  });

  els.toggleWhatsapp.addEventListener('change', () => {
    updateSettings({ platforms: { whatsapp: els.toggleWhatsapp.checked } });
  });

  els.toggleTelegram.addEventListener('change', () => {
    updateSettings({ platforms: { telegram: els.toggleTelegram.checked } });
  });

  els.soundWhatsapp.addEventListener('change', () => {
    updateSettings({ platformSounds: { whatsapp: els.soundWhatsapp.value } });
  });

  els.soundTelegram.addEventListener('change', () => {
    updateSettings({ platformSounds: { telegram: els.soundTelegram.value } });
  });

  els.toggleMessenger.addEventListener('change', () => {
    updateSettings({ platforms: { messenger: els.toggleMessenger.checked } });
  });

  els.soundMessenger.addEventListener('change', () => {
    updateSettings({ platformSounds: { messenger: els.soundMessenger.value } });
  });

  els.toggleBusiness.addEventListener('change', () => {
    updateSettings({ platforms: { business: els.toggleBusiness.checked } });
  });

  els.soundBusiness.addEventListener('change', () => {
    updateSettings({ platformSounds: { business: els.soundBusiness.value } });
  });

  async function previewResolvedSound(overrideSoundId) {
    const soundId =
      overrideSoundId && overrideSoundId !== 'default'
        ? overrideSoundId
        : els.soundSelect.value;
    await send({
      type: MSG.PREVIEW_SOUND,
      soundId,
      volume: Number(els.volumeSlider.value) / 100
    });
    if (previewStopTimer) window.clearTimeout(previewStopTimer);
    previewStopTimer = window.setTimeout(() => {
      send({ type: MSG.STOP_PREVIEW });
      resetPreviewButton();
    }, 3500);
  }

  els.previewWhatsappBtn.addEventListener('click', () => {
    previewResolvedSound(els.soundWhatsapp.value);
  });

  els.previewTelegramBtn.addEventListener('click', () => {
    previewResolvedSound(els.soundTelegram.value);
  });

  els.previewMessengerBtn.addEventListener('click', () => {
    previewResolvedSound(els.soundMessenger.value);
  });

  els.previewBusinessBtn.addEventListener('click', () => {
    previewResolvedSound(els.soundBusiness.value);
  });

  els.timeoutSelect.addEventListener('change', () => {
    updateSettings({ idleTimeoutSeconds: Number(els.timeoutSelect.value) });
  });

  els.delaySelect.addEventListener('change', () => {
    updateSettings({ alarmDelaySeconds: Number(els.delaySelect.value) });
  });

  els.cancelPendingBtn.addEventListener('click', async () => {
    const res = await send({ type: MSG.STOP_ALL_ALARMS });
    if (res && res.state) renderState(res.state);
  });

  els.soundSelect.addEventListener('change', () => {
    updateSettings({ soundId: els.soundSelect.value });
  });

  els.volumeSlider.addEventListener('input', () => {
    els.volumeValue.textContent = `${els.volumeSlider.value}%`;
  });

  els.volumeSlider.addEventListener('change', () => {
    updateSettings({ volume: Number(els.volumeSlider.value) / 100 });
  });

  els.previewBtn.addEventListener('click', async () => {
    if (isPreviewing) {
      await send({ type: MSG.STOP_PREVIEW });
      resetPreviewButton();
      return;
    }
    const res = await send({
      type: MSG.PREVIEW_SOUND,
      soundId: els.soundSelect.value,
      volume: Number(els.volumeSlider.value) / 100
    });
    if (res && res.ok) {
      isPreviewing = true;
      els.previewBtn.textContent = 'Stop';
      previewStopTimer = window.setTimeout(async () => {
        await send({ type: MSG.STOP_PREVIEW });
        resetPreviewButton();
      }, 4000);
    }
  });

  els.unlockAudioBtn.addEventListener('click', async () => {
    const res = await send({
      type: MSG.UNLOCK_AUDIO,
      soundId: els.soundSelect.value
    });
    if (res && res.state) {
      renderState(res.state);
    }
  });

  els.stopAllBtn.addEventListener('click', async () => {
    const res = await send({ type: MSG.STOP_ALL_ALARMS });
    if (res && res.state) renderState(res.state);
  });

  els.resumeSnoozeBtn.addEventListener('click', async () => {
    const res = await send({ type: MSG.CLEAR_SNOOZE });
    if (res && res.state) renderState(res.state);
  });

  for (const btn of document.querySelectorAll('[data-snooze]')) {
    btn.addEventListener('click', async () => {
      const minutes = Number(btn.dataset.snooze);
      const res = await send({ type: MSG.SNOOZE, minutes });
      if (res && res.state) renderState(res.state);
    });
  }

  els.openOptionsBtn.addEventListener('click', () => {
    chrome.runtime.openOptionsPage();
  });

  // React to live state changes while popup is open
  chrome.storage.onChanged.addListener(async (_changes, area) => {
    if (area === 'session' || area === 'local') {
      const state = await send({ type: MSG.GET_STATE });
      if (state && state.settings) renderState(state);
    }
  });

  window.addEventListener('unload', () => {
    if (tickTimer) window.clearInterval(tickTimer);
    if (isPreviewing) {
      chrome.runtime.sendMessage({ type: MSG.STOP_PREVIEW });
    }
  });

  async function init() {
    try {
      customAudioMeta = await audioStore.getCustomAudioMeta();
    } catch {
      customAudioMeta = null;
    }
    const state = await send({ type: MSG.GET_STATE });
    if (state && state.settings) {
      renderState(state);
    }
    tickTimer = window.setInterval(renderTimers, 1000);
  }

  init();
})();
