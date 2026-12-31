# Ringer — Messaging Alarm (Chrome Extension)

A zero-build Manifest V3 Chrome extension that plays a **continuous, looping alarm sound** whenever a new message arrives on your messaging tabs — even if the tab is already open and you've stepped away.

## Supported Platforms

- **WhatsApp Web** (`https://web.whatsapp.com/*`)
- **Telegram Web** (`https://web.telegram.org/*` — both **Web K** `/k/` and **Web A** `/a/`)
- **Messenger** (`https://www.messenger.com/*`, `https://messenger.com/*`, and `https://www.facebook.com/messages/*`)
- **Meta Business Suite Inbox** (`https://business.facebook.com/latest/inbox/*` and `https://business.facebook.com/*/inbox/*` — works across all pages and businesses)

---

## Features

- **Triggers when you're away or in another tab:**
  1. The messaging tab is in the **background**.
  2. The Chrome window is **unfocused or minimized** (configurable for dual-monitor setups).
  3. The messaging tab is **already open and focused**, and you have had **no activity** on it for at least the configured **Idle Timeout** (default **60s**).
- **Per-site alarm sounds:** Assign a different alarm tone to WhatsApp Web, Telegram Web, Messenger, and Meta Business Suite Inbox (or use the shared **Default Alarm Sound**).
- **4 built-in looping presets + custom audio upload:**
  - Built-in WAV presets: `Classic Alarm`, `Urgent Siren`, `Radar Ping`, `Soft Chime`.
  - Upload your own MP3, WAV, OGG, M4A, WEBM, AAC, or FLAC file (up to 10 MB) on the **Settings** page — stored locally in IndexedDB.
- **Adjustable Global Alarm Delay (0–300s):** Wait a few seconds after a trigger before sounding the alarm, with a live countdown banner and automatic cancellation if you open and interact first.
- **Multi-tab accuracy:** If multiple tabs receive messages, silencing one keeps the alarm ringing (and switches to the remaining tab's sound) until every ringing tab is acknowledged or stopped.
- **Quick Snooze:** Pause alarms for `5 min`, `15 min`, or `30 min` with a live countdown and automatic resume.
- **Autoplay safeguard & privacy:** If Chrome blocks audio playback (`NotAllowedError`), Ringer shows an orange badge warning, a persistent notification, and a one-click **Enable & Test Audio** button. No message text or sender content is ever stored or logged.

---

## Installation (Load Unpacked)

1. Download the extension using either method:
   - **Download ZIP:** [ringer-main.zip](https://github.com/sandipkc7/ringer/archive/refs/heads/main.zip) and extract it to a folder.
   - **Git clone:**
     ```bash
     git clone https://github.com/sandipkc7/ringer.git
     ```
2. Open Google Chrome and go to `chrome://extensions`.
3. Turn on **Developer mode** (top-right toggle).
4. Click **Load unpacked** and select the extracted/cloned `ringer` folder.
5. Click the puzzle-piece icon in Chrome's toolbar and **pin Ringer** for easy access.
6. Open the **Ringer** popup and click **Test** (or open **Settings → Test & Unlock Audio**) once to verify sound playback.

> Already-open matching tabs are attached automatically on install/update. If an older tab does not respond immediately, refresh it (`F5`) once.

---

## How to Use Ringer

### 1. Opening & Enabling
- Click the **Ringer** toolbar icon to view the live status pill (**Monitoring**, **Ringing**, **Snoozed**, or **Paused**).
- Use the top-right **master switch** to enable or pause monitoring globally.
- Check the footer (`X tabs monitored`) to confirm your messaging tabs are detected.

### 2. Understanding `Idle Timeout` vs. `Alarm Delay`
- **Idle Timeout** (default `60s`, configurable `5–3600s` in Settings): Checks *before* triggering on an **already-open, focused** tab. If you typed, clicked, scrolled with the wheel, or moved the mouse (`≥ 8 px`) within this window, incoming messages won't trigger the alarm. Background tabs trigger immediately regardless of Idle Timeout.
- **Alarm Delay** (default `0s` instant, configurable `0–300s`): Waits *after* a trigger before playing sound. A live **Alarm starting in `00:XX`** banner appears in the popup with a **Cancel** button, and interacting with the tab before it finishes cancels the alarm automatically.

### 3. Setting Different Alarms Per Site
- **Quick method (Popup):** Under **Platforms**, each site has an on/off toggle, a sound dropdown (`Use default`, built-in presets, or your uploaded custom sound), and a **Test** button.
- **Full method (Settings):** Click **Custom sound & settings →** at the bottom-right of the popup to configure per-site sounds, volume, custom timeout/delay values, and unfocused-window behavior.

### 4. Uploading a Custom Alarm Sound
1. Open the **Ringer** popup → click **Custom sound & settings →**.
2. In **Custom Audio Upload**, click the dropzone or drag & drop an audio file (≤ 10 MB).
   *(Uploads live on the Settings page because Windows native file pickers close Chrome extension popups on focus loss.)*
3. Click **Test** to preview it, then select it as your default sound or for any specific platform.

### 5. Stopping & Snoozing Alarms
Once triggered, the alarm keeps ringing continuously until you:
- **Open the ringing tab and interact with it** (click, press a key, scroll wheel, touch, or move the mouse ≥ 8 px).
  *(Merely switching to the tab without interacting keeps it ringing so you can't miss it.)*
- Click **Stop** (or **Stop All**) in the Ringer popup.
- Click **Open Tab** or **Stop Alarm** on the Chrome desktop notification.
- Close or navigate away from the messaging tab.
- Click **5 min**, **15 min**, or **30 min** under **Quick Snooze** to temporarily silence alarms.

---

## Troubleshooting

- **No sound when alarm triggers:** Open the popup or Settings page and click **Test & Unlock Audio**. Check Windows Volume Mixer and make sure the tab/Chrome isn't muted.
- **A site isn't triggering:**
  1. Confirm the site's toggle is ON and the popup footer counts it in `X tabs monitored`.
  2. Reload the extension (`↻`) on `chrome://extensions` and refresh (`F5`) the messaging tab.
  3. Open **Ringer → Custom sound & settings → Recent Detection Log**, check **Verbose debug logging**, then inspect the messaging tab's DevTools **Console** (`F12`, filter by `[Ringer]`).
- **Second monitor workflow:** Turn off **Trigger immediately when Chrome window is unfocused** in Settings to wait for the Idle Timeout even when Chrome isn't the active window.
- **Platform DOM updates:** All CSS/ARIA selectors are isolated at the top of each adapter file under `src/content/adapters/` (`whatsapp.js`, `telegram.js`, `messenger.js`, `business.js`).

---

## Development & Verification

Zero runtime dependencies. Requires Node.js 22+ (and Python 3 only to regenerate PNG icons):

```powershell
npm test                  # Run unit tests with node --test
npm run verify            # Validate manifest.json, JS syntax, PNG icons, and WAV presets
npm run generate:sounds   # Regenerate sounds/*.wav
npm run generate:icons    # Regenerate icons/icon-*.png
```

---

## Project Structure

```
manifest.json                   # MV3 manifest (permissions & host scopes)
scripts/
  generate-sounds.mjs           # Pure Node PCM16 WAV generator
  generate-icons.py             # Pure Python PNG icon generator
  verify.mjs                    # Static manifest, JS, WAV & PNG validator
sounds/                         # 4 built-in looping alarm presets
icons/                          # 16, 32, 48, 128 px extension icons
src/
  shared/                       # Pure logic (settings, matcher, tracker, policy, state, IndexedDB)
  background/service-worker.js  # Alarms, delays, notifications, tab state, offscreen control
  offscreen/                    # Hidden MV3 looping <audio> host
  content/
    notification-hook.js        # Lightweight MAIN-world Notification observer
    core.js                     # Idle timer, activity guard, title observer, SW bridge
    adapters/                   # whatsapp.js, telegram.js, messenger.js, business.js
  popup/                        # Compact toolbar popup UI
  options/                      # Full settings, custom audio upload & debug log
tests/                          # Node built-in unit tests
```
