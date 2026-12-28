'use strict';

const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { EventEmitter } = require('node:events');
const fs = require('node:fs');
const Module = require('node:module');
const os = require('node:os');
const path = require('node:path');

const repoRoot = path.resolve(__dirname, '..');
const helperPath = path.join(repoRoot, 'src', 'island-helper.exe');
const mainPath = path.join(repoRoot, 'src', 'main.cjs');

function testNativeHelper() {
  if (!fs.existsSync(helperPath)) {
    throw new Error(`Helper binary not found: ${helperPath}. Run npm run build:helper first.`);
  }

  const psScript = `
$ErrorActionPreference = 'Stop'
$helperPath = $env:ISLAND_TEST_HELPER
$asm = [Reflection.Assembly]::LoadFile($helperPath)
$sw = $asm.GetType('IslandHelper.SurfaceWatcher', $true)
$rectType = $asm.GetType('IslandHelper.SurfaceWatcher+RECT', $true)
$flags = [Reflection.BindingFlags]'NonPublic,Static'
$evalMethod = $sw.GetMethod('IsFullscreenStyleAndBounds', $flags)
$updateMethod = $sw.GetMethod('UpdateFullscreenState', $flags)
if ($null -eq $evalMethod) { throw 'Missing IsFullscreenStyleAndBounds' }
if ($null -eq $updateMethod) { throw 'Missing UpdateFullscreenState' }

function New-Rect($l, $t, $r, $b) {
  $rect = [Activator]::CreateInstance($rectType)
  $rectType.GetField('Left').SetValue($rect, [int]$l)
  $rectType.GetField('Top').SetValue($rect, [int]$t)
  $rectType.GetField('Right').SetValue($rect, [int]$r)
  $rectType.GetField('Bottom').SetValue($rect, [int]$b)
  return $rect
}

function Assert-Eq($actual, $expected, $name) {
  if ($actual -ne $expected) {
    throw "FAIL [$name]: expected=$expected actual=$actual"
  }
}

$mon = New-Rect 0 0 1920 1080
$workAutoHide = New-Rect 0 0 1920 1080
$workNearAutoHide = New-Rect 0 0 1920 1078
$workNormal = New-Rect 0 0 1920 1032
$rectFull = New-Rect 0 0 1920 1080
$rectShort1px = New-Rect 0 0 1920 1079
$rectSmaller = New-Rect 100 100 1280 800

# Style 0x170B0000: Chromium fullscreen entered from maximized (retains WS_MAXIMIZEBOX, drops caption and thickframe).
Assert-Eq ($evalMethod.Invoke($null, @($rectFull, $mon, $workAutoHide, [long]0x170B0000, $true))) $true 'chromium-fs-from-max-autohide'
Assert-Eq ($evalMethod.Invoke($null, @($rectFull, $mon, $workNearAutoHide, [long]0x170B0000, $true))) $true 'chromium-fs-from-max-near-autohide'

# Style 0x17CF0000: framed maximized window.
Assert-Eq ($evalMethod.Invoke($null, @($rectFull, $mon, $workAutoHide, [long]0x17CF0000, $true))) $false 'framed-maximized-autohide'
Assert-Eq ($evalMethod.Invoke($null, @($rectFull, $mon, $workNormal, [long]0x17CF0000, $true))) $false 'framed-maximized-normal'

# Zoomed WS_THICKFRAME (with or without WS_MAXIMIZEBOX) on auto-hide taskbar.
Assert-Eq ($evalMethod.Invoke($null, @($rectFull, $mon, $workAutoHide, [long]0x17040000, $true))) $false 'zoomed-thickframe-autohide'
Assert-Eq ($evalMethod.Invoke($null, @($rectFull, $mon, $workAutoHide, [long]0x17050000, $true))) $false 'zoomed-thickframe-maxbox-autohide'
Assert-Eq ($evalMethod.Invoke($null, @($rectFull, $mon, $workNearAutoHide, [long]0x17040000, $true))) $false 'zoomed-thickframe-near-autohide'
Assert-Eq ($evalMethod.Invoke($null, @($rectFull, $mon, $workNormal, [long]0x17040000, $true))) $true 'frameless-thickframe-covers-normal-taskbar'

# Zoomed WS_CAPTION without WS_THICKFRAME on auto-hide taskbar.
Assert-Eq ($evalMethod.Invoke($null, @($rectFull, $mon, $workAutoHide, [long]0x17C80000, $true))) $false 'zoomed-caption-autohide'

# Smaller / 1px short windows do not count.
Assert-Eq ($evalMethod.Invoke($null, @($rectShort1px, $mon, $workAutoHide, [long]0x170B0000, $true))) $false '1px-short'
Assert-Eq ($evalMethod.Invoke($null, @($rectSmaller, $mon, $workAutoHide, [long]0x16000000, $false))) $false 'ordinary-smaller'

# Borderless monitor-covering window.
Assert-Eq ($evalMethod.Invoke($null, @($rectFull, $mon, $workAutoHide, [long]0x16000000, $false))) $true 'borderless-covering'
Assert-Eq ($evalMethod.Invoke($null, @($rectFull, $mon, $workNormal, [long]0x16000000, $false))) $true 'borderless-covering-normal-taskbar'

# State transitions: initial false on init/reinit, initial true, deduplication, clearedAt only on true->false.
[object[]]$args = @($false, $null, [long]-1, [long]100)
$emitted = $updateMethod.Invoke($null, $args)
Assert-Eq $emitted $true 'init-false-emits'
Assert-Eq $args[1] $false 'init-false-state'
Assert-Eq $args[2] ([long]-1) 'init-false-no-cleared-at'

[object[]]$args = @($false, $args[1], $args[2], [long]200)
Assert-Eq ($updateMethod.Invoke($null, $args)) $false 'dedup-false-false'
Assert-Eq $args[2] ([long]-1) 'dedup-false-false-no-cleared-at'

[object[]]$args = @($true, $args[1], $args[2], [long]300)
Assert-Eq ($updateMethod.Invoke($null, $args)) $true 'transition-false-true'
Assert-Eq $args[1] $true 'transition-false-true-state'
Assert-Eq $args[2] ([long]-1) 'transition-false-true-no-cleared-at'

[object[]]$args = @($true, $args[1], $args[2], [long]400)
Assert-Eq ($updateMethod.Invoke($null, $args)) $false 'dedup-true-true'
Assert-Eq $args[2] ([long]-1) 'dedup-true-true-no-cleared-at'

[object[]]$args = @($false, $args[1], $args[2], [long]550)
Assert-Eq ($updateMethod.Invoke($null, $args)) $true 'transition-true-false'
Assert-Eq $args[1] $false 'transition-true-false-state'
Assert-Eq $args[2] ([long]550) 'transition-true-false-sets-cleared-at'

[object[]]$args = @($true, $null, [long]-1, [long]50)
Assert-Eq ($updateMethod.Invoke($null, $args)) $true 'reinit-true-emits'
Assert-Eq $args[1] $true 'reinit-true-state'
Assert-Eq $args[2] ([long]-1) 'reinit-true-no-cleared-at'

[object[]]$args = @($false, $null, [long]-1, [long]60)
Assert-Eq ($updateMethod.Invoke($null, $args)) $true 'reinit-false-emits'
Assert-Eq $args[1] $false 'reinit-false-state'
Assert-Eq $args[2] ([long]-1) 'reinit-false-no-cleared-at'

Write-Output 'native-ok'
`;

  const out = execFileSync(
    'powershell.exe',
    ['-NoProfile', '-NonInteractive', '-Command', psScript],
    {
      env: { ...process.env, ISLAND_TEST_HELPER: helperPath },
      encoding: 'utf8',
    },
  );
  assert.match(out, /native-ok/);
}

async function testMainStateMachine() {
  const tmpUserData = fs.mkdtempSync(path.join(os.tmpdir(), 'island-fs-test-'));
  const originalLoad = Module._load;
  const originalPlatform = Object.getOwnPropertyDescriptor(process, 'platform');
  const ipcHandlers = new Map();
  const ipcListeners = new Map();
  const windows = [];
  let trayMenuTemplate = [];
  let surfaceCallbacks = null;
  const surfaceCalls = [];
  let visibilityEvents = [];
  const windowActions = [];

  class MockWebContents extends EventEmitter {
    constructor() {
      super();
      this.mainFrame = {};
    }
    setWindowOpenHandler() {}
    isDestroyed() { return false; }
    isLoadingMainFrame() { return false; }
    send(channel, payload) {
      if (channel === 'island:visibility') visibilityEvents.push(payload);
    }
  }

  class MockBrowserWindow extends EventEmitter {
    constructor(opts) {
      super();
      this.opts = opts;
      this.webContents = new MockWebContents();
      this._visible = false;
      this._destroyed = false;
      this._bounds = { x: opts.x || 0, y: opts.y || 0, width: opts.width || 200, height: opts.height || 40 };
      windows.push(this);
    }
    setAlwaysOnTop() {}
    setIgnoreMouseEvents() {}
    setResizable() {}
    setBounds(b) { this._bounds = { ...b }; }
    getBounds() { return { ...this._bounds }; }
    getContentBounds() { return { ...this._bounds }; }
    isDestroyed() { return this._destroyed; }
    isVisible() { return this._visible; }
    isMinimized() { return false; }
    restore() {}
    show() { this._visible = true; windowActions.push(`show:${this.opts.title}`); }
    showInactive() { this._visible = true; windowActions.push(`showInactive:${this.opts.title}`); }
    focus() {}
    moveTop() {}
    hide() { this._visible = false; windowActions.push(`hide:${this.opts.title}`); }
    close() { this._destroyed = true; this.emit('closed'); }
    destroy() { this._destroyed = true; this.emit('closed'); }
    loadFile() {}
  }

  class MockTray extends EventEmitter {
    setToolTip() {}
    setContextMenu(menu) { trayMenuTemplate = menu; }
    isDestroyed() { return false; }
    destroy() {}
  }

  const electronStub = {
    app: {
      isPackaged: false,
      commandLine: { appendSwitch() {} },
      requestSingleInstanceLock: () => true,
      quit() {},
      on() {},
      whenReady: () => Promise.resolve(),
      setAppUserModelId() {},
      getPath: () => tmpUserData,
      getVersion: () => '1.2.0',
      getLoginItemSettings: () => ({ openAtLogin: false }),
      setLoginItemSettings() {},
    },
    BrowserWindow: MockBrowserWindow,
    globalShortcut: {
      register: () => true,
      unregister() {},
      unregisterAll() {},
    },
    ipcMain: {
      handle(ch, fn) { ipcHandlers.set(ch, fn); },
      on(ch, fn) { ipcListeners.set(ch, fn); },
    },
    Menu: {
      setApplicationMenu() {},
      buildFromTemplate: (tpl) => tpl,
    },
    powerMonitor: new EventEmitter(),
    screen: Object.assign(new EventEmitter(), {
      getPrimaryDisplay: () => ({ workArea: { x: 0, y: 0, width: 1920, height: 1080 }, displayFrequency: 60 }),
      getDisplayMatching: () => ({ displayFrequency: 60 }),
      getCursorScreenPoint: () => ({ x: 960, y: 500 }),
    }),
    session: {
      defaultSession: {
        setPermissionRequestHandler() {},
        setPermissionCheckHandler() {},
      },
    },
    Tray: MockTray,
  };

  Object.defineProperty(process, 'platform', { value: 'win32', configurable: true });
  Module._load = function patchedLoad(request, parent, isMain) {
    if (request === 'electron') return electronStub;
    if (request === './browser-media.cjs') {
      return {
        watchBrowserMedia: () => ({
          setVisible() {},
          setPaused() {},
          setMediaPanelOpen() {},
          stop() {},
        }),
      };
    }
    if (request === './windows-surface.cjs') {
      return {
        watchWindowsSurface: (_win, callbacks) => {
          surfaceCallbacks = callbacks;
          return {
            setUserHidden: (v) => surfaceCalls.push(`userHidden:${v}`),
            setHideInFullscreen: (v) => surfaceCalls.push(`hideInFullscreen:${v}`),
            setPaused: (v) => surfaceCalls.push(`paused:${v}`),
            preloadChime() {},
            warmChime() { return false; },
            playChime() { return false; },
            stop() {},
          };
        },
      };
    }
    if (request === './island-helper.cjs') {
      return { shutdownHelper() {} };
    }
    return originalLoad.call(this, request, parent, isMain);
  };

  try {
    delete require.cache[mainPath];
    require(mainPath);
    await new Promise((resolve) => setImmediate(resolve));

    const islandWin = windows.find((w) => w.opts.title === 'Island');
    assert.ok(islandWin, 'Island window created');
    islandWin.emit('ready-to-show');
    assert.ok(surfaceCallbacks, 'watchWindowsSurface registered');

    // Open settings window via tray menu so settings IPC handlers pass isSettingsFrame.
    const settingsItem = trayMenuTemplate.find((item) => item.label === 'Settings...');
    settingsItem.click();
    const settingsWin = windows.find((w) => w.opts.title === 'Island Settings');
    assert.ok(settingsWin, 'Settings window created');
    const settingsEvent = { sender: settingsWin.webContents, senderFrame: settingsWin.webContents.mainFrame };
    const setSetting = ipcHandlers.get('settings:set');
    const toggleIsland = ipcHandlers.get('settings:toggle-island');

    // Clear initial events.
    visibilityEvents = [];
    windowActions.length = 0;

    // 1. With hideInFullscreen=true, fullscreen hides island and onRestored does not restore it.
    surfaceCallbacks.onFullscreenChange(true);
    assert.deepEqual(visibilityEvents, [false]);
    windowActions.length = 0;
    surfaceCallbacks.onRestored();
    assert.equal(windowActions.length, 0, 'onRestored must not show when hidden for fullscreen');
    assert.deepEqual(visibilityEvents, [false]);
    const hideComplete = ipcListeners.get('island:hide-complete');
    hideComplete({ sender: islandWin.webContents, senderFrame: islandWin.webContents.mainFrame });
    assert.equal(islandWin.isVisible(), false, 'hide acknowledgement hides the native window');

    // 2. Reinit emitting initial false clears hiddenForFullscreen and shows island.
    surfaceCallbacks.onFullscreenChange(false);
    assert.deepEqual(visibilityEvents, [false, true]);
    assert.equal(islandWin.isVisible(), true, 'fullscreen exit restores the native window');

    // 3. Disable hideInFullscreen, enter fullscreen, receive onRestored, then re-enable without exiting fullscreen.
    visibilityEvents = [];
    await setSetting(settingsEvent, 'hideInFullscreen', false);
    surfaceCallbacks.onFullscreenChange(true);
    assert.deepEqual(visibilityEvents, [], 'stays visible while hideInFullscreen is false');

    surfaceCallbacks.onRestored();
    assert.deepEqual(visibilityEvents, [true], 'restored event keeps visible while hideInFullscreen is false');

    visibilityEvents = [];
    await setSetting(settingsEvent, 'hideInFullscreen', true);
    assert.deepEqual(visibilityEvents, [false], 're-enabling hideInFullscreen hides immediately because onRestored kept fullscreen state');

    // 4. Manual hide during fullscreen: exiting fullscreen must keep island hidden until user unhides.
    visibilityEvents = [];
    await toggleIsland(settingsEvent);
    surfaceCallbacks.onFullscreenChange(false);
    assert.deepEqual(visibilityEvents, [], 'manual hide stays hidden when fullscreen exits');
    surfaceCallbacks.onRestored();
    assert.deepEqual(visibilityEvents, [], 'onRestored stays hidden when manually hidden');

    await toggleIsland(settingsEvent);
    assert.deepEqual(visibilityEvents, [true], 'unhiding after fullscreen exit shows island');

  } finally {
    for (const win of windows) win.destroy();
    Module._load = originalLoad;
    if (originalPlatform) Object.defineProperty(process, 'platform', originalPlatform);
    fs.rmSync(tmpUserData, { recursive: true, force: true });
  }
}

(async () => {
  testNativeHelper();
  await testMainStateMachine();
  console.log('All fullscreen regression checks passed.');
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
