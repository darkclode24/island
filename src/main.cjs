const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { app, BrowserWindow, globalShortcut, ipcMain, Menu, powerMonitor, screen, Tray } = require('electron');
const { watchBrowserMedia } = require('./browser-media.cjs');
const { watchWindowsSurface } = require('./windows-surface.cjs');

const onWindows = process.platform === 'win32';
const fixedBounds = onWindows || process.platform === 'darwin';
const iconPath = path.join(__dirname, 'icon.ico');
const hoverGrace = 44;
const centerPullRadius = 96;
const centerEngageRadius = 42;
const centerReleaseRadius = 60;
const centerSnapThreshold = 60;
const pointerBusyCooldownMs = 150;
const defaultShortcut = 'Alt+Shift+I';
const validTopOffsets = new Set([0, 6, 12, 20]);
const validHorizontalPositions = new Set(['left', 'center', 'right', 'custom']);
const defaultSettings = {
  toggleShortcut: defaultShortcut,
  hideInFullscreen: true,
  topOffset: 12,
  horizontalPosition: 'center',
  customX: 0.5,
};
const windowSizes = {
  compact: { width: 208, height: 48 },
  expanded: { width: 824, height: 408 },
};

let island;
let settingsWindow;
let tray;
let expanded = false;
let compactWidth = windowSizes.compact.width;
let browserMedia = null;
let mediaWatcher;
let surfaceWatcher;
let hiddenForFullscreen = false;
let hiddenByUser = false;
let effectivelyHidden = false;
let registeredShortcut = '';
let settings = { ...defaultSettings };
let quitting = false;
let hideTimer;
let showSettleTimer;
let pointerTimer;
let pointerInterval;
let lastCursor;
let cursorMovedAt = 0;
let pointerRegion;
let pointerOrigin;
let shrinkHold;
let insideVisual = false;
let insideZone = false;
let pointerActionActive = false;
let pointerActionEndedAt = 0;
let dragState = null;
let snapFrame;
let snapFrameId = 0;
let lastLayoutSig = '';
let pomodoroWakeTimer;
let pomodoroWarmTimer;
let scheduledTimerEndsAt = null;
let alarmWavPath;
let silentWarmWavPath;
let activeAlarmProcess;
let lastNativeAlarmAt = 0;
let alarmFallbackTimer;
let alarmWaveTimer;
let playingHiddenWave = false;

function ensureAlarmWav() {
  if (alarmWavPath && fs.existsSync(alarmWavPath)) return alarmWavPath;
  const target = path.join(app.getPath('temp'), 'island-pomodoro-chime-v4.wav');
  if (fs.existsSync(target)) {
    alarmWavPath = target;
    return alarmWavPath;
  }
  const sampleRate = 22050;
  const totalSec = 1.75;
  const numSamples = Math.ceil(sampleRate * totalSec);
  const mix = new Float32Array(numSamples);
  // Warm, velvety Apple-style chime: soft F5 -> A5 + D5 bloom with felt-mallet attack.
  const voices = [
    {
      freq: 698.46, offset: 0.00, decay: 0.78, attack: 0.024,
      harmonics: [
        { ratio: 1, peak: 0.36, decayScale: 1.0 },
        { ratio: 2, peak: 0.05, decayScale: 0.28 },
      ],
    },
    {
      freq: 880.00, offset: 0.18, decay: 1.38, attack: 0.028,
      harmonics: [
        { ratio: 1, peak: 0.42, decayScale: 1.0 },
        { ratio: 2, peak: 0.045, decayScale: 0.22 },
      ],
    },
    {
      freq: 587.33, offset: 0.18, decay: 1.28, attack: 0.032,
      harmonics: [
        { ratio: 1, peak: 0.22, decayScale: 1.0 },
      ],
    },
  ];
  for (const { freq, offset, decay, attack, harmonics } of voices) {
    const startIdx = Math.floor(offset * sampleRate);
    for (const { ratio, peak, decayScale } of harmonics) {
      const dur = Math.max(0.18, decay * decayScale);
      const len = Math.min(numSamples - startIdx, Math.ceil(dur * sampleRate));
      const omega = 2 * Math.PI * freq * ratio / sampleRate;
      const attackSamples = Math.max(1, Math.floor(attack * sampleRate));
      const decayRate = Math.log(0.0008 / peak) / Math.max(1, len - attackSamples);
      for (let i = 0; i < len; i++) {
        const env = i < attackSamples
          ? 0.5 * (1 - Math.cos(Math.PI * i / attackSamples)) * peak
          : peak * Math.exp(decayRate * (i - attackSamples));
        mix[startIdx + i] += Math.sin(omega * i) * env;
      }
    }
  }
  const dataSize = numSamples * 2;
  const buf = Buffer.alloc(44 + dataSize);
  buf.write('RIFF', 0);
  buf.writeUInt32LE(36 + dataSize, 4);
  buf.write('WAVE', 8);
  buf.write('fmt ', 12);
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20);
  buf.writeUInt16LE(1, 22);
  buf.writeUInt32LE(sampleRate, 24);
  buf.writeUInt32LE(sampleRate * 2, 28);
  buf.writeUInt16LE(2, 32);
  buf.writeUInt16LE(16, 34);
  buf.write('data', 36);
  buf.writeUInt32LE(dataSize, 40);
  // Gentle 1800 Hz 1-pole low-pass + 0.58 master gain for warm, velvety Apple tone.
  const rc = 1 / (2 * Math.PI * 1800);
  const dt = 1 / sampleRate;
  const lpAlpha = dt / (rc + dt);
  let lp = 0;
  for (let i = 0; i < numSamples; i++) {
    lp += lpAlpha * (mix[i] - lp);
    const v = Math.max(-1, Math.min(1, lp * 0.58));
    buf.writeInt16LE(Math.round(v * 32767), 44 + i * 2);
  }
  fs.writeFileSync(target, buf);
  alarmWavPath = target;
  return alarmWavPath;
}

function ensureSilentWarmWav() {
  if (silentWarmWavPath && fs.existsSync(silentWarmWavPath)) return silentWarmWavPath;
  const target = path.join(app.getPath('temp'), 'island-audio-warm-v1.wav');
  if (fs.existsSync(target)) {
    silentWarmWavPath = target;
    return silentWarmWavPath;
  }
  const sampleRate = 22050;
  const numSamples = Math.ceil(sampleRate * 0.06);
  const dataSize = numSamples * 2;
  const buf = Buffer.alloc(44 + dataSize);
  buf.write('RIFF', 0);
  buf.writeUInt32LE(36 + dataSize, 4);
  buf.write('WAVE', 8);
  buf.write('fmt ', 12);
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20);
  buf.writeUInt16LE(1, 22);
  buf.writeUInt32LE(sampleRate, 24);
  buf.writeUInt32LE(sampleRate * 2, 28);
  buf.writeUInt16LE(2, 32);
  buf.writeUInt16LE(16, 34);
  buf.write('data', 36);
  buf.writeUInt32LE(dataSize, 40);
  fs.writeFileSync(target, buf);
  silentWarmWavPath = target;
  return silentWarmWavPath;
}

function warmAudioEndpoint() {
  if (!onWindows) return false;
  try {
    return Boolean(surfaceWatcher?.warmChime?.(ensureSilentWarmWav()));
  } catch {
    return false;
  }
}

function playNativeAlarm() {
  if (!onWindows) return false;
  const now = Date.now();
  if (now - lastNativeAlarmAt < 2500) return true;
  lastNativeAlarmAt = now;
  try {
    const wav = ensureAlarmWav();
    // Use the already-warm C# surface helper for zero-latency (<5 ms) playback in sync with the light.
    if (surfaceWatcher?.playChime?.(wav)) {
      return true;
    }
    if (activeAlarmProcess && !activeAlarmProcess.killed) {
      try { activeAlarmProcess.kill(); } catch {}
    }
    const shell = path.join(process.env.SystemRoot || 'C:\\Windows',
      'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
    const child = spawn(shell, [
      '-NoProfile',
      '-NonInteractive',
      '-WindowStyle',
      'Hidden',
      '-Command',
      '$p = New-Object System.Media.SoundPlayer $env:ISLAND_CHIME; $p.Load(); $p.PlaySync()',
    ], {
      env: { ...process.env, ISLAND_CHIME: wav },
      stdio: 'ignore',
      windowsHide: true,
    });
    activeAlarmProcess = child;
    child.on('exit', () => {
      if (activeAlarmProcess === child) activeAlarmProcess = undefined;
    });
    return true;
  } catch {
    return false;
  }
}

function stopHiddenCompletionWave() {
  clearTimeout(alarmWaveTimer);
  alarmWaveTimer = undefined;
  playingHiddenWave = false;
}

function triggerHiddenCompletionWave(playSound = false) {
  if (quitting || !island || island.isDestroyed()) return;
  stopHiddenCompletionWave();
  playingHiddenWave = true;
  const { bounds, layout } = computeIslandGeometry();
  const { y: areaY } = screen.getPrimaryDisplay().workArea;
  // Sit flush with the top edge of the monitor so the hidden wave emanates from the screen edge.
  island.setBounds({ ...bounds, y: areaY });
  sendLayout(layout, true);
  if (fixedBounds) island.setIgnoreMouseEvents(true);
  island.showInactive();
  island.moveTop();
  island.setAlwaysOnTop(true, 'screen-saver');
  if (!island.webContents.isDestroyed()) {
    island.webContents.send('island:completion-wave', { hidden: true, playSound });
  }
  alarmWaveTimer = setTimeout(() => {
    alarmWaveTimer = undefined;
    playingHiddenWave = false;
    if (isHidden() && island && !island.isDestroyed()) {
      island.hide();
    }
  }, 2000);
}

function scheduleAlarmFallback() {
  clearTimeout(alarmFallbackTimer);
  alarmFallbackTimer = setTimeout(() => {
    alarmFallbackTimer = undefined;
    playNativeAlarm();
  }, 320);
}

function fireScheduledPomodoro() {
  clearTimeout(pomodoroWakeTimer);
  pomodoroWakeTimer = undefined;
  scheduledTimerEndsAt = null;
  if (!island || island.isDestroyed() || island.webContents.isDestroyed()) {
    playNativeAlarm();
    return;
  }
  if (isHidden()) {
    triggerHiddenCompletionWave(false);
  }
  scheduleAlarmFallback();
  island.webContents.send('island:timer-fire', { alarmPlayed: false });
}

const isHidden = () => hiddenByUser || (settings.hideInFullscreen && hiddenForFullscreen);

function settingsFilePath() {
  return path.join(app.getPath('userData'), 'settings.json');
}

function loadSettings() {
  try {
    const raw = JSON.parse(fs.readFileSync(settingsFilePath(), 'utf8'));
    if (raw && typeof raw === 'object') {
      settings = {
        toggleShortcut: typeof raw.toggleShortcut === 'string' ? raw.toggleShortcut.trim() : defaultSettings.toggleShortcut,
        hideInFullscreen: typeof raw.hideInFullscreen === 'boolean' ? raw.hideInFullscreen : defaultSettings.hideInFullscreen,
        topOffset: validTopOffsets.has(raw.topOffset) ? raw.topOffset : defaultSettings.topOffset,
        horizontalPosition: validHorizontalPositions.has(raw.horizontalPosition) ? raw.horizontalPosition : defaultSettings.horizontalPosition,
        customX: Number.isFinite(raw.customX) ? Math.max(0, Math.min(1, raw.customX)) : defaultSettings.customX,
      };
    }
  } catch {
    settings = { ...defaultSettings };
  }
}

function saveSettings() {
  try {
    fs.mkdirSync(app.getPath('userData'), { recursive: true });
    fs.writeFileSync(settingsFilePath(), `${JSON.stringify(settings, null, 2)}\n`, 'utf8');
  } catch {
    // Ignore write failures in read-only or restricted environments.
  }
}

function loginSettingsTarget() {
  // Portable builds extract the running binary to a temporary directory.
  return { path: process.env.PORTABLE_EXECUTABLE_FILE || process.execPath };
}

function getLaunchAtLogin() {
  return app.isPackaged && app.getLoginItemSettings(loginSettingsTarget()).openAtLogin;
}

function setLaunchAtLogin(enabled) {
  if (!app.isPackaged) return false;
  const target = loginSettingsTarget();
  app.setLoginItemSettings({ ...target, openAtLogin: Boolean(enabled) });
  return app.getLoginItemSettings(target).openAtLogin;
}

function getSettingsState() {
  return {
    version: app.getVersion(),
    toggleShortcut: settings.toggleShortcut,
    defaultShortcut,
    hideInFullscreen: settings.hideInFullscreen,
    topOffset: settings.topOffset,
    horizontalPosition: settings.horizontalPosition,
    customX: settings.customX,
    hiddenByUser,
    canLaunchAtLogin: app.isPackaged,
    launchAtLogin: getLaunchAtLogin(),
  };
}

function notifySettingsWindow() {
  if (settingsWindow && !settingsWindow.isDestroyed() && !settingsWindow.webContents.isDestroyed()) {
    settingsWindow.webContents.send('settings:state', getSettingsState());
  }
}

function applyToggleShortcut(nextAccelerator) {
  const normalized = typeof nextAccelerator === 'string' ? nextAccelerator.trim() : '';
  const previous = registeredShortcut;
  if (previous) {
    globalShortcut.unregister(previous);
    registeredShortcut = '';
  }
  if (!normalized) {
    settings.toggleShortcut = '';
    saveSettings();
    updateTrayMenu();
    notifySettingsWindow();
    return { ok: true, state: getSettingsState() };
  }
  let ok = false;
  try {
    ok = globalShortcut.register(normalized, toggleUserHidden);
  } catch {
    ok = false;
  }
  if (!ok) {
    if (previous) {
      try {
        if (globalShortcut.register(previous, toggleUserHidden)) {
          registeredShortcut = previous;
        }
      } catch {
        // Ignore restore failure.
      }
    }
    return {
      ok: false,
      error: 'Shortcut is already in use or invalid',
      state: getSettingsState(),
    };
  }
  registeredShortcut = normalized;
  settings.toggleShortcut = normalized;
  saveSettings();
  updateTrayMenu();
  notifySettingsWindow();
  return { ok: true, state: getSettingsState() };
}

function computeIslandGeometry() {
  const { x: areaX, y: areaY, width: areaWidth } = screen.getPrimaryDisplay().workArea;
  const expandedSize = {
    width: Math.min(windowSizes.expanded.width, areaWidth),
    height: windowSizes.expanded.height + settings.topOffset,
  };
  const size = fixedBounds || expanded
    ? expandedSize
    : { ...windowSizes.compact, width: Math.min(compactWidth, areaWidth), height: windowSizes.compact.height + settings.topOffset };

  const halfPanel = 192; // 180px half expanded island + 12px screen margin
  const minCenter = areaX + Math.min(halfPanel, Math.floor(areaWidth / 2));
  const maxCenter = areaX + Math.max(areaWidth - halfPanel, Math.floor(areaWidth / 2));

  let winX;
  let align = 'center';
  let companion = 'right';
  let offsetX = 0;
  let centerX = areaX + Math.round(areaWidth / 2);

  if (settings.horizontalPosition === 'left') {
    winX = areaX;
    align = 'left';
    companion = 'right';
    centerX = minCenter;
  } else if (settings.horizontalPosition === 'right') {
    winX = areaX + areaWidth - size.width;
    align = 'right';
    companion = 'left';
    centerX = maxCenter;
  } else if (settings.horizontalPosition === 'custom') {
    centerX = minCenter + Math.round(settings.customX * Math.max(0, maxCenter - minCenter));
    const halfWin = Math.round(size.width / 2);
    winX = Math.max(areaX, Math.min(centerX - halfWin, areaX + areaWidth - size.width));
    offsetX = centerX - (winX + halfWin);
    align = 'center';
    companion = centerX + 192 + 216 + 12 > areaX + areaWidth ? 'left' : 'right';
  } else {
    winX = areaX + Math.round((areaWidth - size.width) / 2);
    align = 'center';
    companion = centerX + 192 + 216 + 12 > areaX + areaWidth ? 'left' : 'right';
  }

  return {
    bounds: {
      ...size,
      x: winX,
      y: areaY,
    },
    layout: { align, companion, offsetX, topOffset: settings.topOffset },
    centerX,
    minCenter,
    maxCenter,
    areaX,
    areaWidth,
  };
}

function sendLayout(layout, force = false) {
  if (!island || island.isDestroyed() || island.webContents.isDestroyed()
    || island.webContents.isLoadingMainFrame()) return;
  const sig = `${layout.align}|${layout.companion}|${layout.offsetX}|${layout.topOffset ?? settings.topOffset}`;
  if (!force && sig === lastLayoutSig) return;
  lastLayoutSig = sig;
  island.webContents.send('island:layout', layout);
}

function islandBounds() {
  return computeIslandGeometry().bounds;
}

// Use the visible window's frame clock for native movement too. A reply
// from a canceled drag must never advance a later snap.
function requestSnapFrame(callback) {
  if (!island || island.isDestroyed() || island.webContents.isDestroyed()) return;
  snapFrame = callback;
  island.webContents.send('island:request-snap-frame', ++snapFrameId);
}

function cancelSnapAnimation() {
  snapFrame = undefined;
}

function positionIsland(forceLayout = false) {
  cancelSnapAnimation();
  if (!island || island.isDestroyed()) return;
  const { bounds, layout } = computeIslandGeometry();
  island.setBounds(bounds);
  if (fixedBounds) {
    pointerOrigin = island.getContentBounds();
    pointerInterval = pointerPollInterval();
  }
  sendLayout(layout, forceLayout);
  if (!isHidden() && island.isVisible()) {
    island.setAlwaysOnTop(true, 'screen-saver');
  }
}

function applyCustomCenter(centerX, minCenter, maxCenter) {
  if (!island || island.isDestroyed()) return;
  const span = Math.max(1, maxCenter - minCenter);
  settings.horizontalPosition = 'custom';
  settings.customX = Math.max(0, Math.min(1, (centerX - minCenter) / span));
  const { bounds, layout } = computeIslandGeometry();
  island.setBounds(bounds);
  if (fixedBounds) pointerOrigin = island.getContentBounds();
  sendLayout(layout);
}

function tickDragMagnet() {
  if (!dragState || !island || island.isDestroyed()) return;
  const mid = dragState.areaX + Math.round(dragState.areaWidth / 2);
  const rawCenter = dragState.lastRawCenter;
  const distFromMid = rawCenter - mid;
  const absDist = Math.abs(distFromMid);
  let targetCenter = rawCenter;

  if (dragState.inCenterZone) {
    // Subtle progressive give as the user pulls toward the break-free threshold.
    const ratio = Math.min(1, absDist / centerReleaseRadius);
    const stretch = absDist * 0.08 + (ratio ** 2) * 8;
    targetCenter = mid + Math.round(Math.sign(distFromMid) * stretch);
  } else if (absDist < centerPullRadius) {
    const pull = ((1 - absDist / centerPullRadius) ** 2) * 18;
    targetCenter = Math.round(rawCenter - Math.sign(distFromMid) * pull);
  }

  let nextCenter = targetCenter;
  if (dragState.magnetGlide) {
    const { from, startedAt, duration, mode } = dragState.magnetGlide;
    const t = Math.min(1, (performance.now() - startedAt) / duration);
    let eased;
    if (mode === 'engage') {
      const c1 = 1.25;
      const c3 = c1 + 1;
      eased = t >= 1 ? 1 : 1 + c3 * ((t - 1) ** 3) + c1 * ((t - 1) ** 2);
    } else {
      // Smooth ease-out with no overshoot so breaking free feels calm and fluid.
      eased = 1 - ((1 - t) ** 3);
    }
    nextCenter = Math.round(from + (targetCenter - from) * eased);
    if (t >= 1) {
      dragState.magnetGlide = null;
    } else {
      requestSnapFrame(tickDragMagnet);
    }
  }

  if (nextCenter === dragState.currentCenter) return;
  dragState.currentCenter = nextCenter;
  applyCustomCenter(nextCenter, dragState.minCenter, dragState.maxCenter);
}

function settleToCenterQuietly(fromCenter, targetCenter) {
  cancelSnapAnimation();
  if (!island || island.isDestroyed()) return;
  const duration = 120;
  const startedAt = performance.now();

  const tick = () => {
    if (!island || island.isDestroyed() || dragState || isHidden()) return;
    const t = Math.min(1, (performance.now() - startedAt) / duration);
    const eased = 1 - ((1 - t) ** 3);
    const currentCenter = Math.round(fromCenter + (targetCenter - fromCenter) * eased);

    if (t >= 1 || currentCenter === targetCenter) {
      positionIsland(true);
      return;
    }

    const { x: areaX, y: areaY, width: areaWidth } = screen.getPrimaryDisplay().workArea;
    const expandedSize = {
      width: Math.min(windowSizes.expanded.width, areaWidth),
      height: windowSizes.expanded.height + settings.topOffset,
    };
    const size = fixedBounds || expanded
      ? expandedSize
      : { ...windowSizes.compact, width: Math.min(compactWidth, areaWidth), height: windowSizes.compact.height + settings.topOffset };
    const halfWin = Math.round(size.width / 2);
    const winX = Math.max(areaX, Math.min(currentCenter - halfWin, areaX + areaWidth - size.width));
    const offsetX = currentCenter - (winX + halfWin);
    const companion = currentCenter + 192 + 216 + 12 > areaX + areaWidth ? 'left' : 'right';
    island.setBounds({ ...size, x: winX, y: areaY });
    if (fixedBounds) pointerOrigin = island.getContentBounds();
    sendLayout({ align: 'center', companion, offsetX, topOffset: settings.topOffset });
    requestSnapFrame(tick);
  };

  requestSnapFrame(tick);
}

function finishHide() {
  clearTimeout(hideTimer);
  hideTimer = undefined;
  if (!playingHiddenWave && isHidden() && island && !island.isDestroyed()) {
    island.hide();
  }
}

function stopPointerPoll() {
  clearTimeout(pointerTimer);
  pointerTimer = undefined;
}

function schedulePointerPoll(delay) {
  if (!fixedBounds || isHidden() || quitting || !island || island.isDestroyed()) return;
  clearTimeout(pointerTimer);
  pointerTimer = setTimeout(updatePointerZone, delay);
}

function sendVisibility(visible) {
  if (island && !island.isDestroyed() && !island.webContents.isDestroyed()
    && !island.webContents.isLoadingMainFrame()) {
    island.webContents.send('island:visibility', visible);
  }
}

function pointerPollInterval() {
  const display = island && !island.isDestroyed()
    ? screen.getDisplayMatching(island.getBounds())
    : screen.getPrimaryDisplay();
  const hz = display.displayFrequency > 0 ? display.displayFrequency : 60;
  return Math.max(1, Math.floor(1000 / hz));
}

function ensureIslandVisible() {
  if (quitting || !island || island.isDestroyed() || isHidden()) return;
  stopHiddenCompletionWave();
  clearTimeout(hideTimer);
  hideTimer = undefined;
  clearTimeout(showSettleTimer);
  showSettleTimer = undefined;
  insideVisual = false;
  insideZone = false;
  shrinkHold = undefined;
  if (island.isMinimized()) island.restore();
  positionIsland();
  island.showInactive();
  island.moveTop();
  island.setAlwaysOnTop(true, 'screen-saver');
  if (fixedBounds) {
    pointerOrigin = island.getContentBounds();
    island.setIgnoreMouseEvents(true);
    schedulePointerPoll(pointerPollInterval());
  }
  sendVisibility(true);
  // Re-assert topmost after Windows finishes fullscreen exit DWM transitions.
  showSettleTimer = setTimeout(() => {
    showSettleTimer = undefined;
    if (quitting || !island || island.isDestroyed() || isHidden()) return;
    if (!island.isVisible()) island.showInactive();
    island.moveTop();
    island.setAlwaysOnTop(true, 'screen-saver');
    if (fixedBounds) pointerOrigin = island.getContentBounds();
  }, 160);
}

function syncIslandVisibility() {
  const nextHidden = isHidden();
  if (effectivelyHidden === nextHidden) return;
  effectivelyHidden = nextHidden;
  mediaWatcher?.setVisible(!nextHidden);
  if (!island || island.isDestroyed()) return;
  if (nextHidden) {
    cancelSnapAnimation();
    clearTimeout(showSettleTimer);
    showSettleTimer = undefined;
    insideVisual = false;
    insideZone = false;
    shrinkHold = undefined;
    dragState = null;
    stopPointerPoll();
    if (fixedBounds) island.setIgnoreMouseEvents(true);
    if (!island.webContents.isDestroyed()) {
      island.webContents.send('island:pointer-zone', false);
    }
    sendVisibility(false);
    clearTimeout(hideTimer);
    hideTimer = setTimeout(finishHide, 190);
  } else {
    if (island && !island.isDestroyed() && !island.webContents.isDestroyed() && !island.webContents.isLoadingMainFrame()) {
      island.webContents.send('island:browser-media', browserMedia);
    }
    ensureIslandVisible();
  }
}

function setFullscreenHidden(hidden) {
  if (hiddenForFullscreen === hidden) return;
  hiddenForFullscreen = hidden;
  syncIslandVisibility();
}

function setUserHidden(hidden) {
  if (hiddenByUser === hidden) return;
  hiddenByUser = hidden;
  surfaceWatcher?.setUserHidden(hiddenByUser);
  syncIslandVisibility();
  updateTrayMenu();
  notifySettingsWindow();
}

function toggleUserHidden() {
  setUserHidden(!hiddenByUser);
}

function pointInPill(x, y, { width, height, radius }) {
  if (x < 0 || y < 0 || x >= width || y >= height) return false;
  const r = Math.min(radius, width / 2, height / 2);
  const dx = Math.max(r - x, x - width + r, 0);
  const dy = Math.max(r - y, y - height + r, 0);
  return dx ** 2 + dy ** 2 <= r ** 2;
}

function pointInSurface(x, y, surface) {
  return surface && pointInPill(x - surface.x, y - surface.y, surface);
}

function pointInGrace(x, y, surface) {
  return surface && x >= surface.x - hoverGrace && x < surface.x + surface.width + hoverGrace
    && y >= surface.y - hoverGrace && y < surface.y + surface.height + hoverGrace;
}

function readSurface(region) {
  if (!region) return undefined;
  const { x, y, width, height, radius } = region;
  if ([x, y, width, height, radius].every(Number.isFinite)) return { x, y, width, height, radius };
  return undefined;
}

function updatePointerZone() {
  pointerTimer = undefined;
  if (isHidden() || quitting || !island || island.isDestroyed()) return;
  if (dragState) {
    // Pointer capture drives dragging. Resume hit testing on release.
    return;
  }
  if (!island.isVisible() || island.isMinimized() || !pointerOrigin || !pointerRegion) {
    schedulePointerPoll(50);
    return;
  }
  const cursor = screen.getCursorScreenPoint();
  const now = Date.now();
  if (cursor.x !== lastCursor?.x || cursor.y !== lastCursor?.y) {
    lastCursor = cursor;
    cursorMovedAt = now;
  }
  const x = cursor.x - pointerOrigin.x;
  const y = cursor.y - pointerOrigin.y;
  const { companion } = pointerRegion;
  const pointerBusy = pointerActionActive || (now - pointerActionEndedAt < pointerBusyCooldownMs);
  const suppressHoverExpand = pointerBusy && !pointerRegion.expanded && !insideVisual && !insideZone;
  const visual = !suppressHoverExpand
    && Boolean(pointInSurface(x, y, pointerRegion) || pointInSurface(x, y, companion));
  const baseZone = !suppressHoverExpand && (visual || (pointerRegion.expanded
    && Boolean(pointInGrace(x, y, pointerRegion) || pointInGrace(x, y, companion))));
  let zone = baseZone;
  if (shrinkHold) {
    if (!pointerRegion.expanded || baseZone) {
      shrinkHold = undefined;
    } else {
      const moved = Math.hypot(cursor.x - shrinkHold.x, cursor.y - shrinkHold.y) > 6;
      const inOld = Boolean(pointInGrace(x, y, shrinkHold.region)
        || pointInGrace(x, y, shrinkHold.region.companion));
      if (!moved && inOld) zone = true;
      else shrinkHold = undefined;
    }
  }
  if (visual !== insideVisual) {
    insideVisual = visual;
    island.setIgnoreMouseEvents(!visual);
  }
  if (zone !== insideZone) {
    insideZone = zone;
    island.webContents.send('island:pointer-zone', zone, x);
  }
  const nearIsland = visual || zone || Boolean(shrinkHold)
    || (y >= -hoverGrace - 20 && y <= windowSizes.expanded.height + hoverGrace + 60
      && x >= -hoverGrace - 60 && x <= windowSizes.expanded.width + hoverGrace + 60);
  // Track a moving pointer at the display rate without querying the display on every tick.
  const idle = now - cursorMovedAt > 500;
  // A fast approach can cross the entire hover zone between distant polls.
  schedulePointerPoll(nearIsland ? (idle ? 16 : pointerInterval) : (idle ? 40 : 16));
}

function createIsland() {
  expanded = false;
  hiddenForFullscreen = false;
  pointerRegion = undefined;
  shrinkHold = undefined;
  insideVisual = false;
  insideZone = false;
  island = new BrowserWindow({
    ...islandBounds(),
    title: 'Island',
    icon: iconPath,
    ...(onWindows ? { type: 'toolbar', skipTaskbar: true } : {}),
    show: false,
    frame: false,
    transparent: true,
    backgroundColor: '#00000000',
    hasShadow: false,
    resizable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    alwaysOnTop: true,
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      backgroundThrottling: false,
    },
  });

  island.setAlwaysOnTop(true, 'screen-saver');
  island.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  island.webContents.on('will-navigate', (event) => event.preventDefault());
  island.webContents.on('render-process-gone', () => {
    cancelSnapAnimation();
    dragState = null;
    if (!quitting && island && !island.isDestroyed()) {
      island.loadFile(path.join(__dirname, 'index.html'));
    }
  });
  if (fixedBounds) {
    island.setIgnoreMouseEvents(true);
    pointerOrigin = island.getContentBounds();
    pointerInterval = pointerPollInterval();
  }
  // Both ready-to-show and did-finish-load can fire while isLoadingMainFrame()
  // still blocks layout and visibility messages. Sync again once loading stops.
  island.webContents.on('did-stop-loading', () => {
    lastLayoutSig = '';
    sendLayout(computeIslandGeometry().layout, true);
    island?.webContents.send('island:browser-media', browserMedia);
    if (island?.isVisible() && !isHidden()) {
      sendVisibility(true);
      if (fixedBounds) schedulePointerPoll(pointerInterval);
    }
  });
  island.once('ready-to-show', () => {
    if (!island || island.isDestroyed()) return;
    if (!isHidden()) {
      island.showInactive();
      island.setAlwaysOnTop(true, 'screen-saver');
      sendVisibility(true);
    }
    if (fixedBounds) {
      pointerOrigin = island.getContentBounds();
      schedulePointerPoll(pointerPollInterval());
    }
    if (onWindows) {
      surfaceWatcher?.stop();
      surfaceWatcher = watchWindowsSurface(island, {
        initialUserHidden: hiddenByUser,
        onFullscreenChange: setFullscreenHidden,
        onPointerBusyChange: (busy) => {
          if (pointerActionActive && !busy) pointerActionEndedAt = Date.now();
          pointerActionActive = busy;
        },
        onRestored: () => {
          if (!island || island.isDestroyed()) return;
          // A restarted helper can restore the window without seeing fullscreen end.
          // It emits "restored" only after checking that no fullscreen app is active.
          if (hiddenForFullscreen) {
            setFullscreenHidden(false);
            return;
          }
          if (isHidden()) return;
          island.showInactive();
          if (fixedBounds) {
            pointerOrigin = island.getContentBounds();
            schedulePointerPoll(pointerPollInterval());
          }
          sendVisibility(true);
        },
      });
      try { surfaceWatcher?.preloadChime(ensureAlarmWav()); } catch {}
    }
  });
  island.on('minimize', () => {
    if (!quitting && !isHidden()) ensureIslandVisible();
  });
  island.on('hide', () => {
    if (!quitting && !isHidden()) {
      setTimeout(ensureIslandVisible, 50);
    }
  });
  island.on('closed', () => {
    cancelSnapAnimation();
    stopPointerPoll();
    pointerActionActive = false;
    pointerActionEndedAt = 0;
    clearTimeout(hideTimer);
    clearTimeout(showSettleTimer);
    clearTimeout(pomodoroWakeTimer);
    pomodoroWakeTimer = undefined;
    clearTimeout(pomodoroWarmTimer);
    pomodoroWarmTimer = undefined;
    clearTimeout(alarmFallbackTimer);
    alarmFallbackTimer = undefined;
    scheduledTimerEndsAt = null;
    stopHiddenCompletionWave();
    surfaceWatcher?.stop();
    surfaceWatcher = undefined;
    island = undefined;
  });
  island.loadFile(path.join(__dirname, 'index.html'));
}

function openSettingsWindow() {
  if (settingsWindow && !settingsWindow.isDestroyed()) {
    if (settingsWindow.isMinimized()) settingsWindow.restore();
    settingsWindow.show();
    settingsWindow.focus();
    notifySettingsWindow();
    return;
  }
  settingsWindow = new BrowserWindow({
    width: 372,
    height: 458,
    title: 'Island Settings',
    icon: iconPath,
    show: false,
    frame: false,
    transparent: true,
    backgroundColor: '#00000000',
    resizable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    alwaysOnTop: true,
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'settings-preload.cjs'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
    },
  });
  settingsWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  settingsWindow.webContents.on('will-navigate', (event) => event.preventDefault());
  settingsWindow.once('ready-to-show', () => {
    if (!settingsWindow || settingsWindow.isDestroyed()) return;
    settingsWindow.show();
    settingsWindow.focus();
    if (island && !island.isDestroyed()) island.webContents.send('island:prepare-wave');
  });
  settingsWindow.on('closed', () => {
    settingsWindow = undefined;
  });
  settingsWindow.loadFile(path.join(__dirname, 'settings.html'));
}

function updateTrayMenu() {
  if (!tray || tray.isDestroyed()) return;
  tray.setContextMenu(Menu.buildFromTemplate([
    {
      label: hiddenByUser ? 'Show Island' : 'Hide Island',
      accelerator: settings.toggleShortcut || undefined,
      click: toggleUserHidden,
    },
    { type: 'separator' },
    {
      label: 'Launch at login',
      type: 'checkbox',
      enabled: app.isPackaged,
      checked: getLaunchAtLogin(),
      click(item) {
        item.checked = setLaunchAtLogin(item.checked);
        notifySettingsWindow();
      },
    },
    {
      label: 'Settings...',
      click: openSettingsWindow,
    },
    { type: 'separator' },
    { label: 'Quit Island', role: 'quit' },
  ]));
}

function createTray() {
  tray = new Tray(iconPath);
  tray.setToolTip('Island');
  tray.on('click', () => {
    if (hiddenByUser) setUserHidden(false);
  });
  updateTrayMenu();
}

function isIslandFrame(event) {
  return island && event.sender === island.webContents
    && event.senderFrame === island.webContents.mainFrame;
}

function isSettingsFrame(event) {
  return settingsWindow && event.sender === settingsWindow.webContents
    && event.senderFrame === settingsWindow.webContents.mainFrame;
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');
  // Windows can compile GPU shaders on the first transparent render pass
  // even with CPU rasterization. Composite the small windows in software too.
  // Leave vsync and WebGL enabled for display pacing and the timer wave.
  if (onWindows && !app.commandLine.hasSwitch('enable-gpu-rasterization')) {
    app.commandLine.appendSwitch('disable-gpu-rasterization');
    if (!app.commandLine.hasSwitch('enable-gpu-compositing')) {
      app.commandLine.appendSwitch('disable-gpu-compositing');
    }
  }
  app.on('second-instance', () => {
    setUserHidden(false);
    ensureIslandVisible();
  });

  ipcMain.handle('island:set-expanded', (event, value, width) => {
    if (fixedBounds || !isIslandFrame(event) || typeof value !== 'boolean') return;
    if (!value && Number.isFinite(width) && width > 0) {
      compactWidth = Math.max(1, Math.min(Math.ceil(width), windowSizes.expanded.width));
    }
    expanded = value;
    positionIsland();
  });

  ipcMain.on('island:hide-complete', (event) => {
    if (isIslandFrame(event)) finishHide();
  });

  ipcMain.handle('settings:get', (event) => {
    if (!isSettingsFrame(event)) return null;
    return getSettingsState();
  });

  ipcMain.handle('settings:set-shortcut', (event, accelerator) => {
    if (!isSettingsFrame(event)) return null;
    return applyToggleShortcut(accelerator);
  });

  ipcMain.handle('settings:set', (event, key, value) => {
    if (!isSettingsFrame(event)) return null;
    if (key === 'launchAtLogin' && typeof value === 'boolean') {
      setLaunchAtLogin(value);
      updateTrayMenu();
    } else if (key === 'hideInFullscreen' && typeof value === 'boolean') {
      settings.hideInFullscreen = value;
      saveSettings();
      syncIslandVisibility();
    } else if (key === 'topOffset' && validTopOffsets.has(value)) {
      settings.topOffset = value;
      saveSettings();
      positionIsland();
    } else if (key === 'horizontalPosition' && validHorizontalPositions.has(value) && value !== 'custom') {
      settings.horizontalPosition = value;
      if (value === 'left') settings.customX = 0;
      else if (value === 'center') settings.customX = 0.5;
      else if (value === 'right') settings.customX = 1;
      saveSettings();
      positionIsland();
    }
    const state = getSettingsState();
    notifySettingsWindow();
    return state;
  });

  ipcMain.handle('settings:toggle-island', (event) => {
    if (!isSettingsFrame(event)) return null;
    toggleUserHidden();
    return getSettingsState();
  });

  ipcMain.on('settings:test-pulse', (event) => {
    if (!isSettingsFrame(event) || !island || island.isDestroyed()) return;
    lastNativeAlarmAt = 0;
    scheduleAlarmFallback();
    if (isHidden()) {
      triggerHiddenCompletionWave(true);
    } else if (!island.webContents.isDestroyed()) {
      island.webContents.send('island:completion-wave', { hidden: false, playSound: true, animateBorder: true });
    }
  });

  ipcMain.on('settings:close', (event) => {
    if (isSettingsFrame(event) && settingsWindow && !settingsWindow.isDestroyed()) {
      settingsWindow.close();
    }
  });

  ipcMain.on('island:pointer-region', (event, region) => {
    if (!fixedBounds || !isIslandFrame(event) || !region) return;
    const surface = readSurface(region);
    if (!surface) return;
    const expanded = region.expanded === true;
    const nextRegion = { ...surface, expanded, companion: readSurface(region.companion) };
    if (!shrinkHold && pointerRegion?.expanded && expanded && insideZone && pointerOrigin) {
      const shrank = nextRegion.height < pointerRegion.height - 1
        || nextRegion.width < pointerRegion.width - 1
        || (Boolean(pointerRegion.companion) && !nextRegion.companion);
      if (shrank) {
        const cursor = screen.getCursorScreenPoint();
        const x = cursor.x - pointerOrigin.x;
        const y = cursor.y - pointerOrigin.y;
        const inNew = Boolean(pointInGrace(x, y, nextRegion) || pointInGrace(x, y, nextRegion.companion));
        const inOld = Boolean(pointInGrace(x, y, pointerRegion) || pointInGrace(x, y, pointerRegion.companion));
        if (!inNew && inOld) {
          shrinkHold = { region: pointerRegion, x: cursor.x, y: cursor.y };
        }
      }
    } else if (!expanded) {
      shrinkHold = undefined;
    }
    pointerRegion = nextRegion;
  });

  ipcMain.on('island:browser-playback', (event, playing, sessionKey) => {
    if (isIslandFrame(event) && typeof playing === 'boolean' && typeof sessionKey === 'string'
      && browserMedia?.canToggle && browserMedia.sessionKey === sessionKey) {
      mediaWatcher?.playback(playing ? 'play' : 'pause');
    }
  });

  ipcMain.on('island:browser-seek', (event, seconds, sessionKey) => {
    const seek = browserMedia?.timeline?.seek;
    if (isIslandFrame(event) && Number.isFinite(seconds) && typeof sessionKey === 'string'
      && browserMedia?.sessionKey === sessionKey && seek) {
      mediaWatcher?.seek(Math.max(seek.min, Math.min(seek.max, seconds)));
    }
  });

  ipcMain.on('island:browser-skip', (event, direction, sessionKey) => {
    const supported = direction === 'previous' ? browserMedia?.canPrevious
      : direction === 'next' && browserMedia?.canNext;
    if (isIslandFrame(event) && typeof sessionKey === 'string'
      && browserMedia?.sessionKey === sessionKey && supported) {
      mediaWatcher?.skip(direction);
    }
  });

  ipcMain.on('island:browser-select-source', (event, sourceId) => {
    if (isIslandFrame(event) && typeof sourceId === 'string' && sourceId.trim()) {
      mediaWatcher?.selectSource(sourceId.trim());
    }
  });

  ipcMain.on('island:media-panel-open', (event, open) => {
    if (isIslandFrame(event) && typeof open === 'boolean') {
      mediaWatcher?.setMediaPanelOpen(open);
    }
  });

  ipcMain.on('island:timer-schedule', (event, endsAt) => {
    if (!isIslandFrame(event)) return;
    clearTimeout(pomodoroWakeTimer);
    pomodoroWakeTimer = undefined;
    clearTimeout(pomodoroWarmTimer);
    pomodoroWarmTimer = undefined;
    if (!Number.isFinite(endsAt)) {
      scheduledTimerEndsAt = null;
      return;
    }
    scheduledTimerEndsAt = endsAt;
    if (onWindows) {
      try { surfaceWatcher?.preloadChime(ensureAlarmWav()); } catch {}
    }
    const delay = Math.max(0, endsAt - Date.now()) + 2;
    if (onWindows && delay > 900) {
      // Silently wake an idle Windows audio endpoint ~800 ms before the chime fires.
      pomodoroWarmTimer = setTimeout(() => {
        pomodoroWarmTimer = undefined;
        warmAudioEndpoint();
      }, delay - 800);
    }
    pomodoroWakeTimer = setTimeout(fireScheduledPomodoro, delay);
  });

  ipcMain.on('island:play-alarm', (event) => {
    if (!isIslandFrame(event)) return;
    clearTimeout(alarmFallbackTimer);
    alarmFallbackTimer = undefined;
    playNativeAlarm();
    if (isHidden() && !playingHiddenWave) {
      triggerHiddenCompletionWave(false);
    }
  });

  ipcMain.on('island:alarm-ack', (event) => {
    if (!isIslandFrame(event)) return;
    clearTimeout(alarmFallbackTimer);
    alarmFallbackTimer = undefined;
  });

  ipcMain.on('island:snap-frame', (event, id) => {
    if (!isIslandFrame(event) || id !== snapFrameId || !snapFrame) return;
    const tick = snapFrame;
    snapFrame = undefined;
    tick();
  });

  ipcMain.on('island:drag-start', (event) => {
    if (!isIslandFrame(event) || !island || island.isDestroyed()) return;
    cancelSnapAnimation();
    const cursor = screen.getCursorScreenPoint();
    const geom = computeIslandGeometry();
    const mid = geom.areaX + Math.round(geom.areaWidth / 2);
    dragState = {
      startCursorX: cursor.x,
      startCenterX: geom.centerX,
      currentCenter: geom.centerX,
      lastRawCenter: geom.centerX,
      inCenterZone: Math.abs(geom.centerX - mid) <= centerEngageRadius,
      magnetGlide: null,
      minCenter: geom.minCenter,
      maxCenter: geom.maxCenter,
      areaX: geom.areaX,
      areaWidth: geom.areaWidth,
    };
    if (fixedBounds) {
      insideVisual = true;
      island.setIgnoreMouseEvents(false);
    }
  });

  ipcMain.on('island:drag-move', (event) => {
    if (!isIslandFrame(event) || !dragState || !island || island.isDestroyed()) return;
    const cursor = screen.getCursorScreenPoint();
    const mid = dragState.areaX + Math.round(dragState.areaWidth / 2);
    const rawCenter = Math.max(dragState.minCenter, Math.min(dragState.maxCenter,
      dragState.startCenterX + (cursor.x - dragState.startCursorX)));
    dragState.lastRawCenter = rawCenter;
    const absDist = Math.abs(rawCenter - mid);

    if (!dragState.inCenterZone && absDist <= centerEngageRadius) {
      dragState.inCenterZone = true;
      dragState.magnetGlide = {
        from: dragState.currentCenter,
        startedAt: performance.now(),
        duration: 160,
        mode: 'engage',
      };
      if (!island.webContents.isDestroyed()) {
        island.webContents.send('island:snapped', 'center-engage');
      }
    } else if (dragState.inCenterZone && absDist > centerReleaseRadius) {
      dragState.inCenterZone = false;
      dragState.magnetGlide = {
        from: dragState.currentCenter,
        startedAt: performance.now(),
        duration: 200,
        mode: 'release',
      };
      if (!island.webContents.isDestroyed()) {
        const dir = rawCenter >= mid ? 'right' : 'left';
        island.webContents.send('island:snapped', `center-release-${dir}`);
      }
    }

    if (!snapFrame) tickDragMagnet();
  });

  ipcMain.on('island:drag-end', (event) => {
    if (!isIslandFrame(event) || !dragState) return;
    cancelSnapAnimation();
    const geom = computeIslandGeometry();
    const mid = dragState.areaX + Math.round(dragState.areaWidth / 2);
    const fromCenter = geom.centerX;
    const rawDist = Math.abs(dragState.lastRawCenter - mid);
    let snappedCenter = false;
    if (dragState.inCenterZone || rawDist <= centerSnapThreshold || Math.abs(fromCenter - mid) <= centerSnapThreshold) {
      settings.horizontalPosition = 'center';
      settings.customX = 0.5;
      snappedCenter = true;
    } else if (fromCenter - dragState.minCenter <= 16) {
      settings.horizontalPosition = 'left';
      settings.customX = 0;
    } else if (dragState.maxCenter - fromCenter <= 16) {
      settings.horizontalPosition = 'right';
      settings.customX = 1;
    }
    dragState = null;
    saveSettings();
    notifySettingsWindow();
    if (snappedCenter && Math.abs(fromCenter - mid) >= 1) {
      settleToCenterQuietly(fromCenter, mid);
    } else {
      positionIsland(true);
    }
    if (fixedBounds) schedulePointerPoll(pointerInterval);
  });

  app.whenReady().then(() => {
    loadSettings();
    if (onWindows) {
      app.setAppUserModelId('app.island.desktop');
      createTray();
    }
    createIsland();
    if (settings.toggleShortcut) {
      applyToggleShortcut(settings.toggleShortcut);
    }
    mediaWatcher = watchBrowserMedia((session) => {
      // Keep a complete snapshot for reloads. Ordinary timeline updates omit artwork.
      const sameTrack = session && browserMedia?.sessionKey === session.sessionKey;
      const hasArtworkField = Boolean(session && Object.hasOwn(session, 'artwork'));
      browserMedia = sameTrack && !hasArtworkField
        ? { ...session, artwork: browserMedia.artwork }
        : session;
      if (!isHidden() && island && !island.isDestroyed() && !island.webContents.isDestroyed() && !island.webContents.isLoadingMainFrame()) {
        island.webContents.send('island:browser-media', session);
      }
    });
    screen.on('display-metrics-changed', () => positionIsland(true));
    screen.on('display-added', () => positionIsland(true));
    screen.on('display-removed', () => positionIsland(true));
    powerMonitor.on('resume', () => {
      ensureIslandVisible();
      if (Number.isFinite(scheduledTimerEndsAt) && Date.now() >= scheduledTimerEndsAt) {
        fireScheduledPomodoro();
      }
    });
    powerMonitor.on('unlock-screen', ensureIslandVisible);
    app.on('activate', () => {
      if (!island) createIsland();
    });
  });

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit();
  });
  app.on('will-quit', () => {
    globalShortcut.unregisterAll();
  });
  app.on('before-quit', () => {
    quitting = true;
    clearTimeout(alarmFallbackTimer);
    alarmFallbackTimer = undefined;
    globalShortcut.unregisterAll();
    tray?.destroy();
    mediaWatcher?.stop();
    surfaceWatcher?.stop();
    if (activeAlarmProcess && !activeAlarmProcess.killed) {
      try { activeAlarmProcess.kill(); } catch {}
    }
  });
}
