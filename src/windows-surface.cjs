const { spawn } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const { createInterface } = require('node:readline');

function resolveScriptPath(filename) {
  const unpackedDir = __dirname.replace(/app\.asar([\\/]|$)/i, 'app.asar.unpacked$1');
  const candidate = path.join(unpackedDir, filename);
  if (fs.existsSync(candidate)) return candidate;
  return path.join(__dirname, filename);
}

function readNativeHwnd(window) {
  const handle = window.getNativeWindowHandle();
  if (handle.length >= 8) return handle.readBigUInt64LE(0).toString();
  return handle.readUInt32LE(0).toString();
}

function watchWindowsSurface(window, {
  onFullscreenChange,
  onPointerBusyChange,
  onRestored,
  initialUserHidden = false,
} = {}) {
  if (process.platform !== 'win32') return null;

  const shell = path.join(process.env.SystemRoot || 'C:\\Windows',
    'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  const scriptPath = resolveScriptPath('windows-surface.ps1');
  const hwnd = readNativeHwnd(window);
  let child;
  let output;
  let restartTimer;
  let stopped = false;
  let ready = false;
  let userHidden = Boolean(initialUserHidden);

  function sendCommand(line) {
    if (child && !child.killed && child.stdin?.writable) {
      try { child.stdin.write(`${line}\n`); } catch {}
    }
  }

  function cleanupChild() {
    output?.close();
    output = undefined;
    if (child && !child.killed) {
      try { child.stdin?.end(); } catch {}
      try { child.kill(); } catch {}
    }
    child = undefined;
  }

  function start() {
    if (stopped || window.isDestroyed()) return;
    child = spawn(shell, [
      '-NoProfile',
      '-NonInteractive',
      '-ExecutionPolicy',
      'Bypass',
      '-File',
      scriptPath,
    ], {
      windowsHide: true,
      stdio: ['pipe', 'pipe', 'ignore'],
    });
    output = createInterface({ input: child.stdout });
    output.on('line', (line) => {
      if (stopped) return;
      if (line === 'ready') ready = true;
      else if (line === 'fullscreen:1') onFullscreenChange?.(true);
      else if (line === 'fullscreen:0') onFullscreenChange?.(false);
      else if (line === 'pointer-busy:1') onPointerBusyChange?.(true);
      else if (line === 'pointer-busy:0') onPointerBusyChange?.(false);
      else if (line === 'restored') onRestored?.();
    });
    const scheduleRestart = () => {
      ready = false;
      cleanupChild();
      onPointerBusyChange?.(false);
      if (stopped || window.isDestroyed()) return;
      clearTimeout(restartTimer);
      restartTimer = setTimeout(start, 1000);
    };
    child.once('error', scheduleRestart);
    child.once('close', scheduleRestart);
    child.stdin.on('error', () => {});
    sendCommand(`${hwnd} ${process.pid} ${userHidden ? 1 : 0}`);
  }

  start();

  return {
    setUserHidden(hidden) {
      const next = Boolean(hidden);
      if (userHidden === next) return;
      userHidden = next;
      sendCommand(next ? 'hidden:1' : 'hidden:0');
    },
    preloadChime(wavPath) {
      if (!wavPath || !child || child.killed || !child.stdin?.writable) return false;
      sendCommand(`preload-chime:${wavPath}`);
      return true;
    },
    warmChime(wavPath) {
      if (!wavPath || !child || child.killed || !child.stdin?.writable) return false;
      sendCommand(`warm-chime:${wavPath}`);
      return true;
    },
    playChime(wavPath) {
      if (!ready || !wavPath || !child || child.killed || !child.stdin?.writable) return false;
      sendCommand(`chime:${wavPath}`);
      return true;
    },
    stop() {
      if (stopped) return;
      stopped = true;
      clearTimeout(restartTimer);
      cleanupChild();
    },
  };
}

module.exports = { watchWindowsSurface };
