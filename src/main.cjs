const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { app, BrowserWindow, globalShortcut, ipcMain, Menu, powerMonitor, screen, Tray } = require('electron');
const { watchBrowserMedia } = require('./browser-media.cjs');
const { watchWindowsSurface } = require('./windows-surface.cjs');

const onWindows = process.platform === 'win32';
const fixedBounds = onWindows || process.platform === 'darwin';
const iconPath = path.join(__dirname, 'icon.ico');
const hoverGrace = 20;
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
  expanded: { width: 824, height: 332 },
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
let dragState = null;
let lastLayoutSig = '';
let pomodoroWakeTimer;
let alarmWavPath;
let activeAlarmProcess;

function ensureAlarmWav() {
  if (alarmWavPath && fs.existsSync(alarmWavPath)) return alarmWavPath;
  const target = path.join(app.getPath('temp'), 'island-pomodoro-chime-v1.wav');
  if (fs.existsSync(target)) {
    alarmWavPath = target;
    return alarmWavPath;
  }
  const sampleRate = 22050;
  const totalSec = 3.15;
  const numSamples = Math.ceil(sampleRate * totalSec);
  const mix = new Float32Array(numSamples);
  const notes = [
    { freq: 659.25, offset: 0.00, decay: 0.65 },
    { freq: 830.61, offset: 0.22, decay: 0.65 },
    { freq: 987.77, offset: 0.44, decay: 0.92 },
    { freq: 659.25, offset: 1.32, decay: 0.65 },
    { freq: 830.61, offset: 1.54, decay: 0.65 },
    { freq: 987.77, offset: 1.76, decay: 0.72 },
    { freq: 1318.51, offset: 1.98, decay: 1.05 },
  ];
  const harmonics = [
    { ratio: 1, peak: 0.54, decayScale: 1.0 },
    { ratio: 2, peak: 0.18, decayScale: 0.55 },
    { ratio: 3, peak: 0.06, decayScale: 0.28 },
  ];
  for (const { freq, offset, decay } of notes) {
    const startIdx = Math.floor(offset * sampleRate);
    for (const { ratio, peak, decayScale } of harmonics) {
      const dur = Math.max(0.18, decay * decayScale);
      const len = Math.min(numSamples - startIdx, Math.ceil(dur * sampleRate));
      const omega = 2 * Math.PI * freq * ratio / sampleRate;
      const attackSamples = Math.max(1, Math.floor(0.014 * sampleRate));
      const decayRate = Math.log(0.0008 / peak) / Math.max(1, len - attackSamples);
      for (let i = 0; i < len; i++) {
        const env = i < attackSamples
          ? (i / attackSamples) * peak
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
  for (let i = 0; i < numSamples; i++) {
    // Soft-clip limiter matching the Web Audio compressor feel.
    const v = Math.tanh(mix[i] * 0.85);
    buf.writeInt16LE(Math.max(-32767, Math.min(32767, Math.round(v * 32767))), 44 + i * 2);
  }
  fs.writeFileSync(target, buf);
  alarmWavPath = target;
  return alarmWavPath;
}

function playNativeAlarm() {
  if (!onWindows) return false;
  try {
    const wav = ensureAlarmWav();
    if (activeAlarmProcess && !activeAlarmProcess.killed) {
      try { activeAlarmProcess.kill(); } catch {}
    }
    const child = spawn('powershell.exe', [
      '-NoProfile',
      '-NonInteractive',
      '-WindowStyle',
      'Hidden',
      '-Command',
      '(New-Object System.Media.SoundPlayer $env:ISLAND_CHIME).PlaySync()',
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
    height: windowSizes.expanded.height,
  };
  const size = fixedBounds || expanded
    ? expandedSize
    : { ...windowSizes.compact, width: Math.min(compactWidth, areaWidth) };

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
      y: areaY + settings.topOffset,
    },
    layout: { align, companion, offsetX },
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
  const sig = `${layout.align}|${layout.companion}|${layout.offsetX}`;
  if (!force && sig === lastLayoutSig) return;
  lastLayoutSig = sig;
  island.webContents.send('island:layout', layout);
}

function islandBounds() {
  return computeIslandGeometry().bounds;
}

function positionIsland(forceLayout = false) {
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

function finishHide() {
  clearTimeout(hideTimer);
  hideTimer = undefined;
  if (isHidden() && island && !island.isDestroyed()) {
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
  const hz = screen.getPrimaryDisplay().displayFrequency || 60;
  return Math.max(4, Math.floor(1000 / Math.max(60, hz)));
}

function ensureIslandVisible() {
  if (quitting || !island || island.isDestroyed() || isHidden()) return;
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
    island.webContents.send('island:browser-media', browserMedia);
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
    && y >= surface.y && y < surface.y + surface.height + hoverGrace;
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
    schedulePointerPoll(pointerInterval || 16);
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
  const visual = Boolean(pointInSurface(x, y, pointerRegion) || pointInSurface(x, y, companion));
  const baseZone = visual || (pointerRegion.expanded
    && Boolean(pointInGrace(x, y, pointerRegion) || pointInGrace(x, y, companion)));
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
    || (y >= -20 && y <= windowSizes.expanded.height + 80
      && x >= -80 && x <= windowSizes.expanded.width + 80);
  // Track a moving pointer at the display rate without querying the display on every tick.
  const idle = now - cursorMovedAt > 500;
  schedulePointerPoll(nearIsland ? (idle ? 32 : pointerInterval) : (idle ? 90 : 50));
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
    if (!quitting && island && !island.isDestroyed()) {
      island.loadFile(path.join(__dirname, 'index.html'));
    }
  });
  if (fixedBounds) {
    island.setIgnoreMouseEvents(true);
    pointerOrigin = island.getContentBounds();
    pointerInterval = pointerPollInterval();
  }
  island.webContents.on('did-finish-load', () => {
    lastLayoutSig = '';
    sendLayout(computeIslandGeometry().layout, true);
    island?.webContents.send('island:browser-media', browserMedia);
    if (island?.isVisible() && !isHidden()) sendVisibility(true);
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
    stopPointerPoll();
    clearTimeout(hideTimer);
    clearTimeout(showSettleTimer);
    clearTimeout(pomodoroWakeTimer);
    pomodoroWakeTimer = undefined;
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
    const nextRegion = { ...surface, expanded, companion: expanded ? readSurface(region.companion) : undefined };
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
    if (!Number.isFinite(endsAt)) return;
    const delay = Math.max(0, endsAt - Date.now()) + 20;
    pomodoroWakeTimer = setTimeout(() => {
      pomodoroWakeTimer = undefined;
      if (island && !island.isDestroyed() && !island.webContents.isDestroyed()) {
        island.webContents.send('island:timer-fire');
      }
    }, delay);
  });

  ipcMain.on('island:play-alarm', (event) => {
    if (!isIslandFrame(event)) return;
    playNativeAlarm();
  });

  ipcMain.on('island:drag-start', (event) => {
    if (!isIslandFrame(event) || !island || island.isDestroyed()) return;
    const cursor = screen.getCursorScreenPoint();
    const geom = computeIslandGeometry();
    dragState = {
      startCursorX: cursor.x,
      startCenterX: geom.centerX,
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
    const span = Math.max(1, dragState.maxCenter - dragState.minCenter);
    const nextCenter = Math.max(dragState.minCenter, Math.min(dragState.maxCenter,
      dragState.startCenterX + (cursor.x - dragState.startCursorX)));
    settings.horizontalPosition = 'custom';
    settings.customX = (nextCenter - dragState.minCenter) / span;
    positionIsland();
  });

  ipcMain.on('island:drag-end', (event) => {
    if (!isIslandFrame(event) || !dragState) return;
    const geom = computeIslandGeometry();
    const mid = dragState.areaX + Math.round(dragState.areaWidth / 2);
    if (Math.abs(geom.centerX - mid) <= 20) {
      settings.horizontalPosition = 'center';
      settings.customX = 0.5;
    } else if (geom.centerX - dragState.minCenter <= 16) {
      settings.horizontalPosition = 'left';
      settings.customX = 0;
    } else if (dragState.maxCenter - geom.centerX <= 16) {
      settings.horizontalPosition = 'right';
      settings.customX = 1;
    }
    dragState = null;
    saveSettings();
    positionIsland(true);
    notifySettingsWindow();
    if (fixedBounds) schedulePointerPoll(pointerInterval || 16);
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
      if (!isHidden() && island && !island.webContents.isLoadingMainFrame()) {
        island.webContents.send('island:browser-media', session);
      }
    });
    screen.on('display-metrics-changed', () => positionIsland(true));
    screen.on('display-added', () => positionIsland(true));
    screen.on('display-removed', () => positionIsland(true));
    powerMonitor.on('resume', ensureIslandVisible);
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
    globalShortcut.unregisterAll();
    tray?.destroy();
    mediaWatcher?.stop();
    surfaceWatcher?.stop();
    if (activeAlarmProcess && !activeAlarmProcess.killed) {
      try { activeAlarmProcess.kill(); } catch {}
    }
  });
}
