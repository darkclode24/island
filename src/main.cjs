const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { app, BrowserWindow, globalShortcut, ipcMain, Menu, powerMonitor, screen, session, shell, Tray } = require('electron');
const { createUpdates } = require('./updates.cjs');
const { watchBrowserMedia } = require('./browser-media.cjs');
const { watchWindowsSurface } = require('./windows-surface.cjs');
const { shutdownHelper } = require('./island-helper.cjs');

process.on('uncaughtException', (error) => {
  try { console.error('[island] Uncaught exception:', error); } catch {}
});
process.on('unhandledRejection', (reason) => {
  try { console.error('[island] Unhandled rejection:', reason); } catch {}
});

const onWindows = process.platform === 'win32';
const fixedBounds = onWindows || process.platform === 'darwin';
const iconPath = path.join(__dirname, 'icon.ico');
const hoverGrace = 44;
const collapsedNearPad = 100;
const staleTimerGraceMs = 60000;
const rimLightRadius = 80; // Matches the .rim-light spot radius in styles.css.
const centerPullRadius = 96;
const centerEngageRadius = 42;
const centerReleaseRadius = 60;
const centerSnapThreshold = 60;
const pointerBusyCooldownMs = 150;
const rendererReloadDelaysMs = [500, 1500, 4000, 10000, 30000];
const maxRendererReloads = 5;
const rendererStableResetMs = 30000;
const unresponsiveReloadDelayMs = 8000;
const defaultShortcut = 'Alt+Shift+I';
const validTopOffsets = new Set([0, 6, 12, 20]);
const validHorizontalPositions = new Set(['left', 'center', 'right', 'custom']);
const validClockFormats = new Set(['12h', '24h']);
const defaultSettings = {
  toggleShortcut: defaultShortcut,
  hideInFullscreen: true,
  autoUpdateDaily: true,
  checkPortableDaily: false,
  lastUpdateCheck: 0,
  topOffset: 12,
  horizontalPosition: 'center',
  customX: 0.5,
  clockFormat: '12h',
};
const windowSizes = {
  compact: { width: 208, height: 48 },
  expanded: { width: 824, height: 408 },
};

let island;
let settingsWindow;
let updates;
let tray;
let expanded = false;
let compactWidth = windowSizes.compact.width;
let browserMedia = null;
let mediaWatcher;
let surfaceWatcher;
let hiddenForFullscreen = false;
let hiddenByUser = false;
let effectivelyHidden = false;
let systemSuspended = false;
let screenLocked = false;
let registeredShortcut = '';
let shortcutConflict = false;
let settings = { ...defaultSettings };
let quitting = false;
let hideTimer;
let showSettleTimer;
let pointerTimer;
let pointerInterval;
let lastCursor;
let lastRimPoint = null;
let lastRimSentAt = 0;
let cursorMovedAt = 0;
let pointerRegion;
let pointerOrigin;
let shrinkHold;
let insideVisual = false;
let insideZone = false;
let pointerActionActive = false;
let pointerActionEndedAt = 0;
let dragState = null;
let snapAnimationTimer;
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
let reducedMotion = false;
let rendererReloadCount = 0;
let rendererReloadTimer;
let rendererStableTimer;
let unresponsiveReloadTimer;
let lastIslandSize = null;
let lastBounds = null;

function hasExpectedFileSize(filePath, expectedBytes) {
  try {
    return fs.statSync(filePath).size === expectedBytes;
  } catch {
    return false;
  }
}

function writeFileAtomic(target, buf) {
  const tmp = `${target}.tmp`;
  try {
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(tmp, buf);
    fs.renameSync(tmp, target);
  } catch (error) {
    try { fs.rmSync(tmp, { force: true }); } catch {}
    throw error;
  }
}

function ensureAlarmWav() {
  const sampleRate = 22050;
  const totalSec = 1.75;
  const numSamples = Math.ceil(sampleRate * totalSec);
  const dataSize = numSamples * 2;
  const expectedBytes = 44 + dataSize;
  const audioDir = path.join(app.getPath('userData'), 'audio');
  const target = path.join(audioDir, 'island-pomodoro-chime-v4.wav');
  if (alarmWavPath === target && hasExpectedFileSize(alarmWavPath, expectedBytes)) return alarmWavPath;
  if (hasExpectedFileSize(target, expectedBytes)) {
    alarmWavPath = target;
    return alarmWavPath;
  }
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
  const buf = Buffer.alloc(expectedBytes);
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
  writeFileAtomic(target, buf);
  alarmWavPath = target;
  return alarmWavPath;
}

function ensureSilentWarmWav() {
  const sampleRate = 22050;
  const numSamples = Math.ceil(sampleRate * 0.06);
  const dataSize = numSamples * 2;
  const expectedBytes = 44 + dataSize;
  const audioDir = path.join(app.getPath('userData'), 'audio');
  const target = path.join(audioDir, 'island-audio-warm-v1.wav');
  if (silentWarmWavPath === target && hasExpectedFileSize(silentWarmWavPath, expectedBytes)) return silentWarmWavPath;
  if (hasExpectedFileSize(target, expectedBytes)) {
    silentWarmWavPath = target;
    return silentWarmWavPath;
  }
  const buf = Buffer.alloc(expectedBytes);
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
  writeFileAtomic(target, buf);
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
    child.on('error', () => {
      if (activeAlarmProcess === child) activeAlarmProcess = undefined;
    });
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
  if (hiddenForFullscreen) {
    stopHiddenCompletionWave();
    clearTimeout(alarmFallbackTimer);
    alarmFallbackTimer = undefined;
    playNativeAlarm();
    return;
  }
  stopHiddenCompletionWave();
  playingHiddenWave = true;
  const { bounds, layout } = computeIslandGeometry();
  const { y: areaY } = screen.getPrimaryDisplay().workArea;
  // Sit flush with the top edge of the monitor so the hidden wave emanates from the screen edge.
  setIslandBounds({ ...bounds, y: areaY });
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

function clearPomodoroTimers() {
  clearTimeout(pomodoroWakeTimer);
  pomodoroWakeTimer = undefined;
  clearTimeout(pomodoroWarmTimer);
  pomodoroWarmTimer = undefined;
}

function schedulePomodoroTimers(endsAt) {
  clearPomodoroTimers();
  if (!Number.isFinite(endsAt)) {
    scheduledTimerEndsAt = null;
    return;
  }
  scheduledTimerEndsAt = endsAt;
  if (onWindows) {
    try { surfaceWatcher?.preloadChime(ensureAlarmWav()); } catch {}
  }
  const delay = Math.min(2147483647, Math.max(0, endsAt - Date.now()) + 2);
  if (onWindows && delay > 900) {
    // Silently wake an idle Windows audio endpoint ~800 ms before the chime fires.
    pomodoroWarmTimer = setTimeout(() => {
      pomodoroWarmTimer = undefined;
      warmAudioEndpoint();
    }, delay - 800);
  }
  pomodoroWakeTimer = setTimeout(fireScheduledPomodoro, delay);
}

function reconcileScheduledTimerOnWake() {
  if (!Number.isFinite(scheduledTimerEndsAt)) return;
  const remaining = scheduledTimerEndsAt - Date.now();
  if (remaining > 0) {
    schedulePomodoroTimers(scheduledTimerEndsAt);
    return;
  }
  const overdueMs = -remaining;
  if (overdueMs > staleTimerGraceMs) {
    clearPomodoroTimers();
    clearTimeout(alarmFallbackTimer);
    alarmFallbackTimer = undefined;
    scheduledTimerEndsAt = null;
    return;
  }
  if (screenLocked) {
    clearPomodoroTimers();
    return;
  }
  fireScheduledPomodoro();
}

function sendSystemResume() {
  if (island && !island.isDestroyed() && !island.webContents.isDestroyed()) {
    island.webContents.send('island:system-resume');
  }
}

function fireScheduledPomodoro() {
  if (systemSuspended) return;
  clearPomodoroTimers();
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
const isSystemInactive = () => systemSuspended || screenLocked;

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
        autoUpdateDaily: typeof raw.autoUpdateDaily === 'boolean' ? raw.autoUpdateDaily : defaultSettings.autoUpdateDaily,
        checkPortableDaily: raw.checkPortableDaily === true,
        lastUpdateCheck: Number.isSafeInteger(raw.lastUpdateCheck) ? raw.lastUpdateCheck : 0,
        topOffset: validTopOffsets.has(raw.topOffset) ? raw.topOffset : defaultSettings.topOffset,
        horizontalPosition: validHorizontalPositions.has(raw.horizontalPosition) ? raw.horizontalPosition : defaultSettings.horizontalPosition,
        customX: Number.isFinite(raw.customX) ? Math.max(0, Math.min(1, raw.customX)) : defaultSettings.customX,
        clockFormat: validClockFormats.has(raw.clockFormat) ? raw.clockFormat : defaultSettings.clockFormat,
      };
    }
  } catch {
    settings = { ...defaultSettings };
  }
}

function saveSettings() {
  const settingsPath = settingsFilePath();
  const tmpPath = `${settingsPath}.tmp`;
  try {
    fs.mkdirSync(path.dirname(settingsPath), { recursive: true });
    fs.writeFileSync(tmpPath, `${JSON.stringify(settings, null, 2)}\n`, 'utf8');
    fs.renameSync(tmpPath, settingsPath);
  } catch {
    try { fs.rmSync(tmpPath, { force: true }); } catch {}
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
    update: updates?.getState(),
    toggleShortcut: settings.toggleShortcut,
    defaultShortcut,
    shortcutConflict,
    hideInFullscreen: settings.hideInFullscreen,
    topOffset: settings.topOffset,
    horizontalPosition: settings.horizontalPosition,
    customX: settings.customX,
    clockFormat: settings.clockFormat,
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
    shortcutConflict = false;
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
    shortcutConflict = Boolean(settings.toggleShortcut) && registeredShortcut !== settings.toggleShortcut;
    notifySettingsWindow();
    return {
      ok: false,
      error: 'Shortcut is already in use or invalid',
      state: getSettingsState(),
    };
  }
  registeredShortcut = normalized;
  shortcutConflict = false;
  settings.toggleShortcut = normalized;
  saveSettings();
  updateTrayMenu();
  notifySettingsWindow();
  return { ok: true, state: getSettingsState() };
}

function computeIslandGeometry(workAreaOverride) {
  const { x: areaX, y: areaY, width: areaWidth } = workAreaOverride || screen.getPrimaryDisplay().workArea;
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
    layout: { align, companion, offsetX, topOffset: settings.topOffset, clockFormat: settings.clockFormat },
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
  const sig = `${layout.align}|${layout.companion}|${layout.offsetX}|${layout.topOffset ?? settings.topOffset}|${layout.clockFormat ?? settings.clockFormat}|${layout.gliding ? 1 : 0}`;
  if (!force && sig === lastLayoutSig) return;
  lastLayoutSig = sig;
  island.webContents.send('island:layout', layout);
}

function islandBounds() {
  return computeIslandGeometry().bounds;
}

function cancelSnapAnimation() {
  clearTimeout(snapAnimationTimer);
  snapAnimationTimer = undefined;
}

function setIslandBounds(bounds) {
  if (!island || island.isDestroyed()) return;
  if (lastBounds
    && lastBounds.x === bounds.x
    && lastBounds.y === bounds.y
    && lastBounds.width === bounds.width
    && lastBounds.height === bounds.height) {
    return;
  }
  const sizeChanged = !lastIslandSize || lastIslandSize.width !== bounds.width || lastIslandSize.height !== bounds.height;
  if (sizeChanged) {
    island.setResizable(true);
    island.setBounds(bounds);
    island.setResizable(false);
    lastIslandSize = { width: bounds.width, height: bounds.height };
  } else {
    island.setBounds(bounds);
  }
  lastBounds = { x: bounds.x, y: bounds.y, width: bounds.width, height: bounds.height };
}

function positionIsland(forceLayout = false) {
  cancelSnapAnimation();
  if (!island || island.isDestroyed()) return;
  const { bounds, layout } = computeIslandGeometry();
  setIslandBounds(bounds);
  if (fixedBounds) {
    pointerOrigin = island.getContentBounds();
    pointerInterval = pointerPollInterval();
  }
  sendLayout(layout, forceLayout);
  if (!isHidden() && island.isVisible()) {
    island.setAlwaysOnTop(true, 'screen-saver');
  }
}

function applyCustomCenter(centerX, minCenter, maxCenter, workAreaOverride) {
  if (!island || island.isDestroyed()) return;
  const span = Math.max(1, maxCenter - minCenter);
  settings.horizontalPosition = 'custom';
  settings.customX = Math.max(0, Math.min(1, (centerX - minCenter) / span));
  const { bounds, layout } = computeIslandGeometry(workAreaOverride);
  setIslandBounds(bounds);
  if (fixedBounds) {
    pointerOrigin = island.getContentBounds();
  }
  sendLayout(layout);
}

function tickDragMagnet() {
  snapAnimationTimer = undefined;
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
  if (dragState.magnetGlide && !reducedMotion) {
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
      const stepMs = Math.max(4, Math.min(16, pointerInterval || 16));
      snapAnimationTimer = setTimeout(tickDragMagnet, stepMs);
    }
  } else if (dragState.magnetGlide) {
    dragState.magnetGlide = null;
  }

  dragState.currentCenter = nextCenter;
  applyCustomCenter(nextCenter, dragState.minCenter, dragState.maxCenter, dragState.workArea);
}

function visualCenterForGeometry(geom) {
  const visualWidth = pointerRegion?.width || (expanded ? 360 : 92);
  if (geom.layout.align === 'left') return geom.areaX + 12 + visualWidth / 2;
  if (geom.layout.align === 'right') return geom.areaX + geom.areaWidth - 12 - visualWidth / 2;
  return geom.centerX;
}

function glideIslandTo(fromCenter, targetCenter, duration = 140) {
  cancelSnapAnimation();
  stopPointerPoll();
  if (!island || island.isDestroyed()) return;
  if (reducedMotion || Math.abs(fromCenter - targetCenter) < 1) {
    positionIsland(true);
    if (fixedBounds) schedulePointerPoll(pointerInterval || 16);
    return;
  }
  const stepMs = Math.max(4, Math.min(16, pointerInterval || 16));
  const startedAt = performance.now();

  const tick = () => {
    snapAnimationTimer = undefined;
    if (!island || island.isDestroyed() || dragState || isHidden()) return;
    const t = Math.min(1, (performance.now() - startedAt) / duration);
    const eased = 1 - ((1 - t) ** 3);
    const currentCenter = Math.round(fromCenter + (targetCenter - fromCenter) * eased);

    if (t >= 1 || currentCenter === targetCenter) {
      positionIsland(true);
      if (fixedBounds) schedulePointerPoll(pointerInterval || 16);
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
    setIslandBounds({ ...size, x: winX, y: areaY });
    if (fixedBounds) pointerOrigin = island.getContentBounds();
    sendLayout({ align: 'center', companion, offsetX, topOffset: settings.topOffset, clockFormat: settings.clockFormat, gliding: true });
    snapAnimationTimer = setTimeout(tick, stepMs);
  };

  tick();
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
  lastRimPoint = null;
  lastRimSentAt = 0;
}

function schedulePointerPoll(delay) {
  if (!fixedBounds || isHidden() || isSystemInactive() || quitting || !island || island.isDestroyed()) return;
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
  const hz = display.displayFrequency || 60;
  return Math.max(4, Math.floor(1000 / Math.max(60, hz)));
}

function ensureIslandVisible() {
  if (quitting || !island || island.isDestroyed() || isHidden() || isSystemInactive()) return;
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

function pauseForSystemInactive() {
  cancelSnapAnimation();
  clearTimeout(showSettleTimer);
  showSettleTimer = undefined;
  stopPointerPoll();
  dragState = null;
  shrinkHold = undefined;
  insideVisual = false;
  insideZone = false;
  pointerActionActive = false;
  pointerActionEndedAt = 0;
  if (fixedBounds && island && !island.isDestroyed()) {
    island.setIgnoreMouseEvents(true);
  }
  if (island && !island.isDestroyed() && !island.webContents.isDestroyed()
    && !island.webContents.isLoadingMainFrame()) {
    island.webContents.send('island:pointer-zone', false);
  }
  mediaWatcher?.setPaused(true);
  surfaceWatcher?.setPaused(true);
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

// The transparent margin passes clicks through, so DOM pointer events stop at the rim.
function updateRimPosition(x, y, now = Date.now()) {
  if (!pointerRegion.expanded && !lastRimPoint) return;
  const localX = Math.round(x - pointerRegion.x);
  const localY = Math.round(y - pointerRegion.y);
  const edgeDistance = Math.min(localX, localY, pointerRegion.width - localX, pointerRegion.height - localY);
  if (pointerRegion.expanded && edgeDistance < rimLightRadius && pointInGrace(x, y, pointerRegion)) {
    const minInterval = Math.max(16, pointerInterval || 16);
    if (now - lastRimSentAt < minInterval) return;
    if (lastRimPoint && Math.hypot(localX - lastRimPoint.x, localY - lastRimPoint.y) <= 2) return;
    lastRimPoint = { x: localX, y: localY };
    lastRimSentAt = now;
  } else {
    if (!lastRimPoint) return;
    lastRimPoint = null;
    lastRimSentAt = now;
  }
  island.webContents.send('island:rim-position', lastRimPoint);
}

function pointInExpandedBox(x, y, surface, pad) {
  return Boolean(surface
    && x >= surface.x - pad && x < surface.x + surface.width + pad
    && y >= surface.y - pad && y < surface.y + surface.height + pad);
}

function isNearCollapsedIsland(x, y) {
  if (pointerRegion) {
    return pointInExpandedBox(x, y, pointerRegion, collapsedNearPad)
      || pointInExpandedBox(x, y, pointerRegion.companion, collapsedNearPad);
  }
  const width = windowSizes.compact.width;
  const originWidth = pointerOrigin?.width || windowSizes.expanded.width;
  const fallback = {
    x: Math.round((originWidth - width) / 2),
    y: 0,
    width,
    height: windowSizes.compact.height + settings.topOffset,
  };
  return pointInExpandedBox(x, y, fallback, collapsedNearPad);
}

function updatePointerZone() {
  pointerTimer = undefined;
  if (isHidden() || isSystemInactive() || quitting || !island || island.isDestroyed()) return;
  if (dragState) {
    schedulePointerPoll(pointerInterval || 16);
    return;
  }
  if (!island.isVisible() || island.isMinimized() || !pointerOrigin || !pointerRegion) {
    schedulePointerPoll(50);
    return;
  }
  const cursor = screen.getCursorScreenPoint();
  const now = Date.now();
  const cursorChanged = cursor.x !== lastCursor?.x || cursor.y !== lastCursor?.y;
  if (cursorChanged) {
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
  if (cursorChanged || (!pointerRegion.expanded && lastRimPoint)) {
    updateRimPosition(x, y, now);
  }
  const isExpanded = Boolean(pointerRegion.expanded);
  const nearIsland = visual || zone || Boolean(shrinkHold)
    || (isExpanded
      ? (y >= -hoverGrace - 20 && y <= windowSizes.expanded.height + hoverGrace + 60
        && x >= -hoverGrace - 60 && x <= windowSizes.expanded.width + hoverGrace + 60)
      : isNearCollapsedIsland(x, y));
  // Track a moving pointer at the display rate without querying the display on every tick.
  const idleMs = now - cursorMovedAt;
  const idle = idleMs > 500;
  const deepIdle = !isExpanded && !nearIsland && idleMs > 1500;
  schedulePointerPoll(nearIsland ? (idle ? 32 : pointerInterval) : (deepIdle ? 160 : (idle ? 90 : 50)));
}

function clearRendererRecoveryTimers() {
  clearTimeout(rendererReloadTimer);
  rendererReloadTimer = undefined;
  clearTimeout(rendererStableTimer);
  rendererStableTimer = undefined;
  clearTimeout(unresponsiveReloadTimer);
  unresponsiveReloadTimer = undefined;
}

function resetRendererInteractionState() {
  cancelSnapAnimation();
  dragState = null;
  expanded = false;
  shrinkHold = undefined;
  insideVisual = false;
  insideZone = false;
  lastRimPoint = null;
  lastRimSentAt = 0;
  stopPointerPoll();
  if (fixedBounds && island && !island.isDestroyed()) {
    island.setIgnoreMouseEvents(true);
  }
  mediaWatcher?.setMediaPanelOpen(false);
}

function scheduleRendererRecoveryReset() {
  clearTimeout(rendererStableTimer);
  rendererStableTimer = setTimeout(() => {
    rendererStableTimer = undefined;
    if (!quitting && island && !island.isDestroyed() && !island.webContents.isDestroyed()) {
      rendererReloadCount = 0;
    }
  }, rendererStableResetMs);
}

function scheduleIslandReload() {
  if (quitting || !island || island.isDestroyed()) return;
  if (rendererReloadTimer) return;
  if (rendererReloadCount >= maxRendererReloads) {
    try { console.error('[island] Renderer reload limit reached; skipping further automatic reloads.'); } catch {}
    return;
  }
  const delay = rendererReloadDelaysMs[Math.min(rendererReloadCount, rendererReloadDelaysMs.length - 1)];
  rendererReloadCount += 1;
  clearTimeout(rendererStableTimer);
  rendererStableTimer = undefined;
  rendererReloadTimer = setTimeout(() => {
    rendererReloadTimer = undefined;
    if (quitting || !island || island.isDestroyed() || island.webContents.isDestroyed()) return;
    island.loadFile(path.join(__dirname, 'index.html'));
  }, delay);
}

function createIsland() {
  clearRendererRecoveryTimers();
  expanded = false;
  hiddenForFullscreen = false;
  pointerRegion = undefined;
  shrinkHold = undefined;
  insideVisual = false;
  insideZone = false;
  const initialBounds = islandBounds();
  lastIslandSize = { width: initialBounds.width, height: initialBounds.height };
  lastBounds = { x: initialBounds.x, y: initialBounds.y, width: initialBounds.width, height: initialBounds.height };
  island = new BrowserWindow({
    ...initialBounds,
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
      devTools: !app.isPackaged,
    },
  });

  island.setAlwaysOnTop(true, 'screen-saver');
  island.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  island.webContents.on('will-navigate', (event) => event.preventDefault());
  island.webContents.on('will-attach-webview', (event) => event.preventDefault());
  island.webContents.on('did-start-loading', () => {
    pointerRegion = undefined;
  });
  island.webContents.on('before-input-event', (event, input) => {
    if (input.type !== 'keyDown') return;
    const key = typeof input.key === 'string' ? input.key.toLowerCase() : '';
    const ctrl = input.control || input.meta;
    const isClose = (input.alt && key === 'f4') || (ctrl && !input.alt && key === 'w');
    const isReload = key === 'f5' || (ctrl && !input.alt && key === 'r');
    const isZoom = ctrl && !input.alt && (
      key === '+' || key === '=' || key === '-' || key === '_' || key === '0'
      || input.code === 'NumpadAdd' || input.code === 'NumpadSubtract'
    );
    if (isClose || isReload || isZoom) {
      event.preventDefault();
    }
  });
  island.webContents.on('render-process-gone', (_event, details) => {
    clearTimeout(unresponsiveReloadTimer);
    unresponsiveReloadTimer = undefined;
    pointerRegion = undefined;
    resetRendererInteractionState();
    if (quitting || details?.reason === 'clean-exit' || !island || island.isDestroyed()) return;
    try {
      console.error(`[island] Renderer process gone (${details?.reason || 'unknown'}, exitCode=${details?.exitCode ?? 'unknown'}).`);
    } catch {}
    scheduleIslandReload();
  });
  island.on('unresponsive', () => {
    if (quitting || !island || island.isDestroyed() || unresponsiveReloadTimer) return;
    try { console.warn('[island] Renderer became unresponsive; waiting before recovery.'); } catch {}
    unresponsiveReloadTimer = setTimeout(() => {
      unresponsiveReloadTimer = undefined;
      if (quitting || !island || island.isDestroyed()) return;
      pointerRegion = undefined;
      resetRendererInteractionState();
      scheduleIslandReload();
    }, unresponsiveReloadDelayMs);
  });
  island.on('responsive', () => {
    clearTimeout(unresponsiveReloadTimer);
    unresponsiveReloadTimer = undefined;
  });
  if (fixedBounds) {
    island.setIgnoreMouseEvents(true);
    pointerOrigin = island.getContentBounds();
    pointerInterval = pointerPollInterval();
  }
  island.webContents.on('did-finish-load', () => {
    clearTimeout(unresponsiveReloadTimer);
    unresponsiveReloadTimer = undefined;
    resetRendererInteractionState();
    lastLayoutSig = '';
    if (!island || island.isDestroyed()) return;
    scheduleRendererRecoveryReset();
    sendLayout(computeIslandGeometry().layout, true);
    if (!island.webContents.isDestroyed()) {
      island.webContents.send('island:browser-media', browserMedia);
    }
    if (island.isVisible() && !isHidden()) {
      sendVisibility(true);
      if (fixedBounds) {
        pointerOrigin = island.getContentBounds();
        schedulePointerPoll(pointerPollInterval());
      }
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
        initialPaused: isSystemInactive(),
        initialHideInFullscreen: settings.hideInFullscreen,
        onFullscreenChange: setFullscreenHidden,
        onPointerBusyChange: (busy) => {
          if (pointerActionActive && !busy) pointerActionEndedAt = Date.now();
          pointerActionActive = busy;
        },
        onRestored: () => {
          if (!island || island.isDestroyed()) return;
          if (isHidden() || isSystemInactive()) return;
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
    clearRendererRecoveryTimers();
    cancelSnapAnimation();
    stopPointerPoll();
    pointerActionActive = false;
    pointerActionEndedAt = 0;
    clearTimeout(hideTimer);
    clearTimeout(showSettleTimer);
    clearPomodoroTimers();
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
    width: 356,
    height: Math.min(578, screen.getPrimaryDisplay().workArea.height),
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
      devTools: !app.isPackaged,
    },
  });
  settingsWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  settingsWindow.webContents.on('will-navigate', (event) => event.preventDefault());
  settingsWindow.webContents.on('will-attach-webview', (event) => event.preventDefault());
  settingsWindow.webContents.on('render-process-gone', (_event, details) => {
    if (details?.reason && details.reason !== 'clean-exit') {
      try {
        console.error(`[island] Settings renderer process gone (${details.reason}, exitCode=${details.exitCode ?? 'unknown'}).`);
      } catch {}
    }
    const win = settingsWindow;
    settingsWindow = undefined;
    if (win && !win.isDestroyed()) {
      win.destroy();
    }
  });
  settingsWindow.once('ready-to-show', () => {
    if (!settingsWindow || settingsWindow.isDestroyed()) return;
    settingsWindow.show();
    settingsWindow.focus();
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
  return Boolean(island && !island.isDestroyed() && !island.webContents.isDestroyed()
    && event.sender === island.webContents
    && event.senderFrame === island.webContents.mainFrame);
}

function isSettingsFrame(event) {
  return Boolean(settingsWindow && !settingsWindow.isDestroyed() && !settingsWindow.webContents.isDestroyed()
    && event.sender === settingsWindow.webContents
    && event.senderFrame === settingsWindow.webContents.mainFrame);
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');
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

  ipcMain.handle('settings:update', async (event, action) => {
    if (!isSettingsFrame(event) || !updates) return null;
    await updates.run(action);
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
    } else if (key === 'autoUpdateDaily' && typeof value === 'boolean') {
      updates?.setDaily(value);
    } else if (key === 'hideInFullscreen' && typeof value === 'boolean') {
      settings.hideInFullscreen = value;
      saveSettings();
      surfaceWatcher?.setHideInFullscreen(settings.hideInFullscreen);
      syncIslandVisibility();
    } else if (key === 'topOffset' && validTopOffsets.has(value)) {
      settings.topOffset = value;
      saveSettings();
      positionIsland();
    } else if (key === 'clockFormat' && validClockFormats.has(value)) {
      settings.clockFormat = value;
      saveSettings();
      sendLayout(computeIslandGeometry().layout);
    } else if (key === 'horizontalPosition' && validHorizontalPositions.has(value) && value !== 'custom') {
      const prevCenter = visualCenterForGeometry(computeIslandGeometry());
      settings.horizontalPosition = value;
      if (value === 'left') settings.customX = 0;
      else if (value === 'center') settings.customX = 0.5;
      else if (value === 'right') settings.customX = 1;
      saveSettings();
      const nextCenter = visualCenterForGeometry(computeIslandGeometry());
      if (!isHidden() && island && !island.isDestroyed() && island.isVisible()
        && !reducedMotion && Math.abs(prevCenter - nextCenter) >= 1) {
        glideIslandTo(prevCenter, nextCenter, 190);
      } else {
        positionIsland();
      }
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
      const min = Number.isFinite(seek.min) ? Math.max(0, seek.min) : 0;
      const max = Number.isFinite(seek.max) ? Math.max(min, seek.max) : Math.max(min, seconds);
      mediaWatcher?.seek(Math.max(0, Math.min(max, Math.max(min, seconds))));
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
    if (!isIslandFrame(event) || typeof sourceId !== 'string' || /[\x00-\x1f\x7f]/.test(sourceId)) return;
    const trimmed = sourceId.trim();
    if (!trimmed) return;
    if (!Array.isArray(browserMedia?.sources) || !browserMedia.sources.some((source) => source.id === trimmed)) return;
    mediaWatcher?.selectSource(trimmed);
  });

  ipcMain.on('island:media-panel-open', (event, open) => {
    if (isIslandFrame(event) && typeof open === 'boolean') {
      mediaWatcher?.setMediaPanelOpen(open);
    }
  });

  ipcMain.on('island:timer-schedule', (event, endsAt) => {
    if (!isIslandFrame(event)) return;
    schedulePomodoroTimers(endsAt);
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

  ipcMain.on('island:reduced-motion', (event, value) => {
    if (isIslandFrame(event) && typeof value === 'boolean') reducedMotion = value;
  });

  ipcMain.on('island:drag-start', (event) => {
    if (!isIslandFrame(event) || !island || island.isDestroyed()) return;
    cancelSnapAnimation();
    const cursor = screen.getCursorScreenPoint();
    const workArea = screen.getPrimaryDisplay().workArea;
    const geom = computeIslandGeometry(workArea);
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
      workArea: { x: workArea.x, y: workArea.y, width: workArea.width },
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
      dragState.magnetGlide = reducedMotion ? null : {
        from: dragState.currentCenter,
        startedAt: performance.now(),
        duration: 150,
        mode: 'engage',
      };
      if (!island.webContents.isDestroyed()) {
        island.webContents.send('island:snapped', 'center-engage');
      }
    } else if (dragState.inCenterZone && absDist > centerReleaseRadius) {
      dragState.inCenterZone = false;
      dragState.magnetGlide = reducedMotion ? null : {
        from: dragState.currentCenter,
        startedAt: performance.now(),
        duration: 170,
        mode: 'release',
      };
      if (!island.webContents.isDestroyed()) {
        const dir = rawCenter >= mid ? 'right' : 'left';
        island.webContents.send('island:snapped', `center-release-${dir}`);
      }
    }

    cancelSnapAnimation();
    tickDragMagnet();
  });

  ipcMain.on('island:drag-end', (event) => {
    if (!isIslandFrame(event) || !dragState) return;
    cancelSnapAnimation();
    const geom = computeIslandGeometry();
    const mid = dragState.areaX + Math.round(dragState.areaWidth / 2);
    const fromCenter = geom.centerX;
    const rawDist = Math.abs(dragState.lastRawCenter - mid);
    let snapped = false;
    if (dragState.inCenterZone || rawDist <= centerSnapThreshold || Math.abs(fromCenter - mid) <= centerSnapThreshold) {
      settings.horizontalPosition = 'center';
      settings.customX = 0.5;
      snapped = true;
    } else if (fromCenter - dragState.minCenter <= 16) {
      settings.horizontalPosition = 'left';
      settings.customX = 0;
      snapped = true;
    } else if (dragState.maxCenter - fromCenter <= 16) {
      settings.horizontalPosition = 'right';
      settings.customX = 1;
      snapped = true;
    }
    dragState = null;
    saveSettings();
    notifySettingsWindow();
    const targetCenter = visualCenterForGeometry(computeIslandGeometry());
    if (snapped && Math.abs(fromCenter - targetCenter) >= 1) {
      glideIslandTo(fromCenter, targetCenter, 140);
    } else {
      positionIsland(true);
      if (fixedBounds) schedulePointerPoll(pointerInterval || 16);
    }
  });

  app.whenReady().then(() => {
    session.defaultSession.setPermissionRequestHandler((_wc, _permission, callback) => callback(false));
    session.defaultSession.setPermissionCheckHandler(() => false);
    Menu.setApplicationMenu(null);
    loadSettings();
    if (onWindows && app.isPackaged) {
      const { NsisUpdater } = require('electron-updater');
      const portable = Boolean(process.env.PORTABLE_EXECUTABLE_FILE);
      // Standalone portable builds may lack the installer's app-update.yml.
      const feed = portable ? { provider: 'github', owner: 'darkclode24', repo: 'island' } : undefined;
      updates = createUpdates({
        updater: new NsisUpdater(feed),
        portable,
        settings,
        saveSettings,
        notify: notifySettingsWindow,
        openRelease: (url) => shell.openExternal(url),
      });
      updates.schedule();
    }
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
    const handleDisplayChange = () => {
      dragState = null;
      lastIslandSize = null;
      lastBounds = null;
      cancelSnapAnimation();
      positionIsland(true);
    };
    screen.on('display-metrics-changed', handleDisplayChange);
    screen.on('display-added', handleDisplayChange);
    screen.on('display-removed', handleDisplayChange);
    powerMonitor.on('suspend', () => {
      systemSuspended = true;
      clearPomodoroTimers();
      pauseForSystemInactive();
    });
    powerMonitor.on('lock-screen', () => {
      screenLocked = true;
      pauseForSystemInactive();
    });
    powerMonitor.on('resume', () => {
      if (quitting) return;
      updates?.schedule();
      systemSuspended = false;
      reconcileScheduledTimerOnWake();
      if (!isSystemInactive()) {
        mediaWatcher?.setPaused(false);
        surfaceWatcher?.setPaused(false);
        if (!isHidden()) ensureIslandVisible();
        sendSystemResume();
      }
    });
    powerMonitor.on('unlock-screen', () => {
      if (quitting) return;
      screenLocked = false;
      reconcileScheduledTimerOnWake();
      if (!isSystemInactive()) {
        mediaWatcher?.setPaused(false);
        surfaceWatcher?.setPaused(false);
        if (!isHidden()) ensureIslandVisible();
        sendSystemResume();
      }
    });
    app.on('activate', () => {
      if (!island) createIsland();
    });
  }).catch((error) => {
    try { console.error('[island] Startup failed:', error); } catch {}
  });

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit();
  });
  app.on('will-quit', () => {
    globalShortcut.unregisterAll();
  });
  app.on('before-quit', () => {
    quitting = true;
    updates?.stop();
    clearRendererRecoveryTimers();
    clearTimeout(alarmFallbackTimer);
    alarmFallbackTimer = undefined;
    globalShortcut.unregisterAll();
    tray?.destroy();
    mediaWatcher?.stop();
    surfaceWatcher?.stop();
    shutdownHelper();
    if (activeAlarmProcess && !activeAlarmProcess.killed) {
      try { activeAlarmProcess.kill(); } catch {}
    }
  });
}
