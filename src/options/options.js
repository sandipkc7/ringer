(function () {
  'use strict';

  const { MSG, SOUND_PRESETS, audioStore } = globalThis.Ringer;

  const els = {
    unlockBtn: document.getElementById('unlock-btn'),
    saveToast: document.getElementById('save-toast'),
    presetGrid: document.getElementById('preset-grid'),
    volumeSlider: document.getElementById('volume-slider'),
    volumeValue: document.getElementById('volume-value'),
    dropzone: document.getElementById('dropzone'),
    fileInput: document.getElementById('file-input'),
    uploadError: document.getElementById('upload-error'),
    customSoundCard: document.getElementById('custom-sound-card'),
    customName: document.getElementById('custom-name'),
    customMeta: document.getElementById('custom-meta'),
    useCustomBtn: document.getElementById('use-custom-btn'),
    previewCustomBtn: document.getElementById('preview-custom-btn'),
    removeCustomBtn: document.getElementById('remove-custom-btn'),
    timeoutInput: document.getElementById('timeout-input'),
    delayInput: document.getElementById('delay-input'),
    unfocusedToggle: document.getElementById('unfocused-toggle'),
    mutedToggle: document.getElementById('muted-toggle'),
    whatsappToggle: document.getElementById('whatsapp-toggle'),
    telegramToggle: document.getElementById('telegram-toggle'),
    messengerToggle: document.getElementById('messenger-toggle'),
    businessToggle: document.getElementById('business-toggle'),
    whatsappSoundSelect: document.getElementById('whatsapp-sound-select'),
    telegramSoundSelect: document.getElementById('telegram-sound-select'),
    messengerSoundSelect: document.getElementById('messenger-sound-select'),
    businessSoundSelect: document.getElementById('business-sound-select'),
    previewWhatsappSoundBtn: document.getElementById('preview-whatsapp-sound-btn'),
    previewTelegramSoundBtn: document.getElementById('preview-telegram-sound-btn'),
    previewMessengerSoundBtn: document.getElementById('preview-messenger-sound-btn'),
    previewBusinessSoundBtn: document.getElementById('preview-business-sound-btn'),
    debugLogToggle: document.getElementById('debug-log-toggle'),
    clearLogBtn: document.getElementById('clear-log-btn'),
    logTbody: document.getElementById('log-tbody')
  };

  let state = null;
  let customMeta = null;
  let toastTimer = null;
  let previewTimer = null;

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

  function showToast(text = 'Saved') {
    els.saveToast.textContent = text;
    els.saveToast.classList.remove('hidden');
    if (toastTimer) window.clearTimeout(toastTimer);
    toastTimer = window.setTimeout(() => {
      els.saveToast.classList.add('hidden');
    }, 1800);
  }

  function formatBytes(bytes) {
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  }

  function showError(message) {
    if (!message) {
      els.uploadError.classList.add('hidden');
      els.uploadError.textContent = '';
      return;
    }
    els.uploadError.textContent = message;
    els.uploadError.classList.remove('hidden');
  }

  async function previewSound(soundId) {
    if (previewTimer) {
      window.clearTimeout(previewTimer);
      previewTimer = null;
    }
    const res = await send({
      type: MSG.PREVIEW_SOUND,
      soundId,
      volume: Number(els.volumeSlider.value) / 100
    });
    if (res && res.ok) {
      showToast('Playing preview');
      previewTimer = window.setTimeout(() => {
        send({ type: MSG.STOP_PREVIEW });
      }, 4000);
    } else if (res && res.error) {
      showError(`Preview failed: ${res.error}`);
    }
  }

  function renderPresets(selectedId) {
    els.presetGrid.innerHTML = '';
    for (const preset of SOUND_PRESETS) {
      const card = document.createElement('div');
      card.className = `preset-card${selectedId === preset.id ? ' selected' : ''}`;
      card.tabIndex = 0;
      card.role = 'button';

      const title = document.createElement('div');
      title.className = 'preset-title';
      title.textContent = preset.label;

      const desc = document.createElement('div');
      desc.className = 'preset-desc';
      desc.textContent = preset.description;

      const actions = document.createElement('div');
      actions.className = 'preset-actions';

      const tag = document.createElement('span');
      tag.className = 'selected-tag';
      tag.textContent = selectedId === preset.id ? 'Selected' : '';

      const testBtn = document.createElement('button');
      testBtn.type = 'button';
      testBtn.className = 'btn btn-secondary btn-sm';
      testBtn.textContent = 'Test';
      testBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        previewSound(preset.id);
      });

      actions.appendChild(tag);
      actions.appendChild(testBtn);
      card.appendChild(title);
      card.appendChild(desc);
      card.appendChild(actions);

      card.addEventListener('click', () => updateSettings({ soundId: preset.id }));
      card.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          updateSettings({ soundId: preset.id });
        }
      });

      els.presetGrid.appendChild(card);
    }
  }

  function renderCustomSound(selectedId) {
    if (!customMeta) {
      els.customSoundCard.classList.add('hidden');
      return;
    }
    els.customSoundCard.classList.remove('hidden');
    els.customName.textContent = customMeta.name;
    const when = new Date(customMeta.updatedAt).toLocaleString();
    els.customMeta.textContent = `${formatBytes(customMeta.size)} · Uploaded ${when}`;
    els.useCustomBtn.textContent = selectedId === 'custom' ? 'Active' : 'Use Custom';
    els.useCustomBtn.disabled = selectedId === 'custom';
  }

  function renderLog(entries) {
    els.logTbody.innerHTML = '';
    if (!Array.isArray(entries) || entries.length === 0) {
      const tr = document.createElement('tr');
      const td = document.createElement('td');
      td.colSpan = 5;
      td.className = 'muted empty-cell';
      td.textContent = 'No events logged yet.';
      tr.appendChild(td);
      els.logTbody.appendChild(tr);
      return;
    }

    for (const entry of entries) {
      const tr = document.createElement('tr');
      const cells = [
        new Date(entry.ts).toLocaleTimeString(),
        entry.platform || '-',
        entry.signalType || '-',
        entry.tabId != null ? String(entry.tabId) : '-',
        entry.outcome || '-'
      ];
      for (const text of cells) {
        const td = document.createElement('td');
        td.textContent = text;
        tr.appendChild(td);
      }
      els.logTbody.appendChild(tr);
    }
  }

  function getSoundLabel(soundId) {
    if (soundId === 'custom' && customMeta) {
      return `Custom: ${customMeta.name}`;
    }
    const preset = SOUND_PRESETS.find((p) => p.id === soundId);
    return preset ? preset.label : SOUND_PRESETS[0].label;
  }

  function renderPlatformSoundSelect(selectEl, selectedId, defaultSoundId) {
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
    if (customMeta) {
      const opt = document.createElement('option');
      opt.value = 'custom';
      opt.textContent = `Custom: ${customMeta.name}`;
      selectEl.appendChild(opt);
    }
    selectEl.value =
      selectedId === 'custom' && !customMeta ? 'default' : selectedId || 'default';
  }

  function render(nextState) {
    if (!nextState || !nextState.settings) return;
    state = nextState;
    const s = nextState.settings;
    renderPresets(s.soundId);
    renderCustomSound(s.soundId);
    const platformSounds = s.platformSounds || {};
    renderPlatformSoundSelect(els.whatsappSoundSelect, platformSounds.whatsapp, s.soundId);
    renderPlatformSoundSelect(els.telegramSoundSelect, platformSounds.telegram, s.soundId);
    renderPlatformSoundSelect(els.messengerSoundSelect, platformSounds.messenger, s.soundId);
    renderPlatformSoundSelect(els.businessSoundSelect, platformSounds.business, s.soundId);

    const volPct = Math.round((s.volume || 0) * 100);
    els.volumeSlider.value = String(volPct);
    els.volumeValue.textContent = `${volPct}%`;
    els.timeoutInput.value = String(s.idleTimeoutSeconds);
    els.delayInput.value = String(s.alarmDelaySeconds || 0);
    els.unfocusedToggle.checked = Boolean(s.triggerWhenWindowUnfocused);
    els.mutedToggle.checked = Boolean(s.ignoreMutedChats);
    els.whatsappToggle.checked = Boolean(s.platforms && s.platforms.whatsapp);
    els.telegramToggle.checked = Boolean(s.platforms && s.platforms.telegram);
    els.messengerToggle.checked = Boolean(s.platforms && s.platforms.messenger);
    els.businessToggle.checked = Boolean(s.platforms && s.platforms.business);
    els.debugLogToggle.checked = Boolean(s.debugLogging);

    renderLog(nextState.eventLog);
  }

  async function updateSettings(patch) {
    const res = await send({ type: MSG.UPDATE_SETTINGS, patch });
    if (res && res.state) {
      render(res.state);
      showToast('Saved');
    }
  }

  async function handleFileSelected(file) {
    showError('');
    if (!file) return;
    try {
      customMeta = await audioStore.saveCustomAudio(file, {
        name: file.name,
        mimeType: file.type
      });
      await send({ type: MSG.CUSTOM_SOUND_UPDATED });
      await updateSettings({ soundId: 'custom' });
      showToast('Custom sound saved');
    } catch (err) {
      showError(err ? err.message : 'Failed to save custom audio file.');
    } finally {
      els.fileInput.value = '';
    }
  }

  // --- Event Listeners ---

  els.unlockBtn.addEventListener('click', async () => {
    showError('');
    const soundId = state ? state.settings.soundId : 'classic-alarm';
    const res = await send({ type: MSG.UNLOCK_AUDIO, soundId });
    if (res && res.state) render(res.state);
    if (res && res.ok) {
      showToast('Audio unlocked & tested');
    } else {
      showError((res && res.error) || 'Could not play audio.');
    }
  });

  els.volumeSlider.addEventListener('input', () => {
    els.volumeValue.textContent = `${els.volumeSlider.value}%`;
  });

  els.volumeSlider.addEventListener('change', () => {
    updateSettings({ volume: Number(els.volumeSlider.value) / 100 });
  });

  els.dropzone.addEventListener('click', () => els.fileInput.click());
  els.dropzone.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      els.fileInput.click();
    }
  });
  els.dropzone.addEventListener('dragover', (e) => {
    e.preventDefault();
    els.dropzone.classList.add('dragover');
  });
  els.dropzone.addEventListener('dragleave', () => {
    els.dropzone.classList.remove('dragover');
  });
  els.dropzone.addEventListener('drop', (e) => {
    e.preventDefault();
    els.dropzone.classList.remove('dragover');
    const file = e.dataTransfer && e.dataTransfer.files ? e.dataTransfer.files[0] : null;
    handleFileSelected(file);
  });
  els.fileInput.addEventListener('change', () => {
    const file = els.fileInput.files ? els.fileInput.files[0] : null;
    handleFileSelected(file);
  });

  els.useCustomBtn.addEventListener('click', () => updateSettings({ soundId: 'custom' }));
  els.previewCustomBtn.addEventListener('click', () => previewSound('custom'));
  els.removeCustomBtn.addEventListener('click', async () => {
    showError('');
    await audioStore.deleteCustomAudio();
    customMeta = null;
    await send({ type: MSG.CUSTOM_SOUND_UPDATED });
    if (state) {
      const patch = {};
      if (state.settings.soundId === 'custom') {
        patch.soundId = SOUND_PRESETS[0].id;
      }
      const ps = state.settings.platformSounds || {};
      const nextPs = {};
      if (ps.whatsapp === 'custom') nextPs.whatsapp = 'default';
      if (ps.telegram === 'custom') nextPs.telegram = 'default';
      if (ps.messenger === 'custom') nextPs.messenger = 'default';
      if (ps.business === 'custom') nextPs.business = 'default';
      if (Object.keys(nextPs).length > 0) {
        patch.platformSounds = nextPs;
      }
      if (Object.keys(patch).length > 0) {
        await updateSettings(patch);
      } else {
        render(state);
      }
    }
    showToast('Custom sound removed');
  });

  els.timeoutInput.addEventListener('change', () => {
    updateSettings({ idleTimeoutSeconds: Number(els.timeoutInput.value) });
  });

  for (const chip of document.querySelectorAll('[data-timeout]')) {
    chip.addEventListener('click', () => {
      updateSettings({ idleTimeoutSeconds: Number(chip.dataset.timeout) });
    });
  }

  els.delayInput.addEventListener('change', () => {
    updateSettings({ alarmDelaySeconds: Number(els.delayInput.value) });
  });

  for (const chip of document.querySelectorAll('[data-delay]')) {
    chip.addEventListener('click', () => {
      updateSettings({ alarmDelaySeconds: Number(chip.dataset.delay) });
    });
  }

  els.unfocusedToggle.addEventListener('change', () => {
    updateSettings({ triggerWhenWindowUnfocused: els.unfocusedToggle.checked });
  });
  els.mutedToggle.addEventListener('change', () => {
    updateSettings({ ignoreMutedChats: els.mutedToggle.checked });
  });
  els.whatsappToggle.addEventListener('change', () => {
    updateSettings({ platforms: { whatsapp: els.whatsappToggle.checked } });
  });
  els.telegramToggle.addEventListener('change', () => {
    updateSettings({ platforms: { telegram: els.telegramToggle.checked } });
  });
  els.whatsappSoundSelect.addEventListener('change', () => {
    updateSettings({ platformSounds: { whatsapp: els.whatsappSoundSelect.value } });
  });
  els.telegramSoundSelect.addEventListener('change', () => {
    updateSettings({ platformSounds: { telegram: els.telegramSoundSelect.value } });
  });
  els.previewWhatsappSoundBtn.addEventListener('click', () => {
    const val = els.whatsappSoundSelect.value;
    previewSound(val === 'default' ? (state ? state.settings.soundId : 'classic-alarm') : val);
  });
  els.previewTelegramSoundBtn.addEventListener('click', () => {
    const val = els.telegramSoundSelect.value;
    previewSound(val === 'default' ? (state ? state.settings.soundId : 'classic-alarm') : val);
  });
  els.messengerToggle.addEventListener('change', () => {
    updateSettings({ platforms: { messenger: els.messengerToggle.checked } });
  });
  els.messengerSoundSelect.addEventListener('change', () => {
    updateSettings({ platformSounds: { messenger: els.messengerSoundSelect.value } });
  });
  els.previewMessengerSoundBtn.addEventListener('click', () => {
    const val = els.messengerSoundSelect.value;
    previewSound(val === 'default' ? (state ? state.settings.soundId : 'classic-alarm') : val);
  });
  els.businessToggle.addEventListener('change', () => {
    updateSettings({ platforms: { business: els.businessToggle.checked } });
  });
  els.businessSoundSelect.addEventListener('change', () => {
    updateSettings({ platformSounds: { business: els.businessSoundSelect.value } });
  });
  els.previewBusinessSoundBtn.addEventListener('click', () => {
    const val = els.businessSoundSelect.value;
    previewSound(val === 'default' ? (state ? state.settings.soundId : 'classic-alarm') : val);
  });
  els.debugLogToggle.addEventListener('change', () => {
    updateSettings({ debugLogging: els.debugLogToggle.checked });
  });
  els.clearLogBtn.addEventListener('click', async () => {
    const res = await send({ type: MSG.CLEAR_LOG });
    if (res && res.state) render(res.state);
    showToast('Log cleared');
  });

  chrome.storage.onChanged.addListener(async (_changes, area) => {
    if (area === 'session' || area === 'local') {
      const next = await send({ type: MSG.GET_STATE });
      if (next && next.settings) render(next);
    }
  });

  async function init() {
    try {
      customMeta = await audioStore.getCustomAudioMeta();
    } catch {
      customMeta = null;
    }
    const initial = await send({ type: MSG.GET_STATE });
    if (initial && initial.settings) render(initial);
  }

  init();
})();
