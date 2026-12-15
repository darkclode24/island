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

function watchBrowserMedia(onUpdate) {
  if (process.platform !== 'win32') return null;

  let helper;
  let retry;
  let retryDelay = 2000;
  let visible = true;
  let mediaPanelOpen = false;

  function start() {
    if (!visible || helper) return;
    clearTimeout(retry);
    helper = startMediaHelper(onUpdate, {
      initialVisible: visible,
      initialMediaPanelOpen: mediaPanelOpen,
      onReady() {
        retryDelay = 2000;
      },
      onFailure() {
        helper = undefined;
        if (visible) {
          const wait = retryDelay;
          retryDelay = Math.min(10000, Math.round(retryDelay * 2));
          retry = setTimeout(start, wait);
        }
      },
    });
  }
  start();

  return {
    setVisible(value) {
      visible = Boolean(value);
      if (visible) start();
      else clearTimeout(retry);
      helper?.setVisible(visible);
    },
    setMediaPanelOpen(value) {
      mediaPanelOpen = Boolean(value);
      helper?.setMediaPanelOpen(mediaPanelOpen);
    },
    playback: (action) => helper?.playback(action),
    seek: (seconds) => helper?.seek(seconds),
    skip: (direction) => helper?.skip(direction),
    selectSource: (sourceId) => helper?.selectSource(sourceId),
    stop() {
      clearTimeout(retry);
      helper?.stop();
    },
  };
}

function startMediaHelper(onUpdate, { initialVisible = true, initialMediaPanelOpen = false, onReady, onFailure }) {
  const shell = path.join(process.env.SystemRoot || 'C:\\Windows',
    'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  const scriptPath = resolveScriptPath('windows-media.ps1');
  const child = spawn(shell, [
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
  const output = createInterface({ input: child.stdout });
  let ready = false;
  let sessionKey;
  let playing = false;
  let visible = Boolean(initialVisible);
  let mediaPanelOpen = Boolean(initialMediaPanelOpen);
  let poll;
  let timeout;
  let boostTicks = 0;
  const pendingActions = new Map();
  let stopped = false;

  function stop() {
    if (stopped) return;
    stopped = true;
    clearTimeout(poll);
    clearTimeout(timeout);
    output.close();
    try { child.stdin?.end(); } catch {}
    try { child.kill(); } catch {}
    if (sessionKey) onUpdate(null);
  }

  function fail() {
    if (stopped) return;
    stop();
    onFailure?.();
  }

  function statusCommand() {
    return mediaPanelOpen ? 'status-active' : 'status';
  }

  function nextPollDelay() {
    if (boostTicks > 0) {
      boostTicks--;
      return 220;
    }
    if (mediaPanelOpen && playing) return 240;
    if (playing) return 850;
    return 1500;
  }

  function request(command) {
    if (stopped || !ready || !child.stdin.writable) return;
    clearTimeout(poll);
    timeout = setTimeout(fail, 8000);
    try {
      child.stdin.write(`${command}\n`);
    } catch {
      fail();
    }
  }

  function refresh() {
    if (visible && ready && !timeout) request(statusCommand());
  }

  function queueAction(kind, command, requireSession = true) {
    if (stopped) return;
    boostTicks = 4;
    if (ready && !timeout) {
      request(command);
      return;
    }
    pendingActions.delete(kind);
    pendingActions.set(kind, { command, sessionKey: requireSession ? sessionKey : null });
  }

  // Allow generous time for cold WinRT + Core Audio initialization on first start.
  timeout = setTimeout(fail, 25000);

  output.on('line', (line) => {
    if (stopped) return;
    if (!ready) {
      if (line === 'ready') {
        ready = true;
        clearTimeout(timeout);
        timeout = undefined;
        onReady?.();
        if (pendingActions.size > 0) {
          const [kind, action] = pendingActions.entries().next().value;
          pendingActions.delete(kind);
          request(action.command);
          return;
        }
        refresh();
      }
      return;
    }

    clearTimeout(timeout);
    timeout = undefined;
    if (line && (line !== 'null' || sessionKey)) {
      try {
        const session = JSON.parse(line);
        const prevKey = sessionKey;
        sessionKey = session?.sessionKey;
        playing = Boolean(session?.playing);
        if (prevKey !== sessionKey) boostTicks = Math.max(boostTicks, 3);
        onUpdate(session);
      } catch {
        // Leave the last valid update on screen if the helper emits an incomplete line.
      }
    }
    for (const [kind, action] of pendingActions) {
      pendingActions.delete(kind);
      if (!action.sessionKey || (sessionKey && action.sessionKey === sessionKey)) {
        request(action.command);
        return;
      }
    }
    // Status is response-driven. User commands always bypass the idle delay.
    if (visible) poll = setTimeout(refresh, nextPollDelay());
  });

  child.once('error', fail);
  child.once('close', fail);
  child.stdin.on('error', fail);

  return {
    setVisible(value) {
      const next = Boolean(value);
      if (visible === next || stopped) return;
      visible = next;
      clearTimeout(poll);
      if (visible) {
        boostTicks = 2;
        refresh();
      } else {
        pendingActions.clear();
      }
    },
    setMediaPanelOpen(value) {
      const next = Boolean(value);
      if (mediaPanelOpen === next || stopped) return;
      mediaPanelOpen = next;
      if (visible && ready && !timeout && next) {
        clearTimeout(poll);
        refresh();
      }
    },
    playback(action) {
      queueAction('playback', action, true);
    },
    seek(seconds) {
      queueAction('seek', `seek ${Math.round(seconds * 1000)}`, true);
    },
    skip(direction) {
      queueAction('skip', direction, true);
    },
    selectSource(sourceId) {
      if (typeof sourceId === 'string' && sourceId.trim()) {
        queueAction('select', `select ${sourceId.trim()}`, false);
      }
    },
    stop,
  };
}

module.exports = { watchBrowserMedia };
