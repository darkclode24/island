const { spawn } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const { createInterface } = require('node:readline');

function resolveHelperPath(filename) {
  const unpackedDir = __dirname.replace(/app\.asar([\\/]|$)/i, 'app.asar.unpacked$1');
  const candidate = path.join(unpackedDir, filename);
  if (fs.existsSync(candidate)) return candidate;
  return path.join(__dirname, filename);
}

const restartDelaysMs = [2000, 4000, 8000, 30000, 60000];
const maxConsecutiveFailures = 5;
const startupTimeoutMs = 15000;
const stabilityWindowMs = 10000;
const shutdownKillGraceMs = 250;

const subscribers = new Map();
let nextSubId = 1;
let child;
let output;
let restartTimer;
let startupTimer;
let stabilityTimer;
let ready = false;
let shuttingDown = false;
let consecutiveFailures = 0;

function clearLifecycleTimers() {
  clearTimeout(startupTimer);
  startupTimer = undefined;
  clearTimeout(stabilityTimer);
  stabilityTimer = undefined;
}

function clearRestartTimer() {
  clearTimeout(restartTimer);
  restartTimer = undefined;
}

function sendRaw(line) {
  if (child && !child.killed && child.stdin?.writable) {
    try {
      child.stdin.write(`${line}\n`);
      return true;
    } catch {
      return false;
    }
  }
  return false;
}

function notifyChannel(channel, fn) {
  for (const entry of subscribers.values()) {
    if (channel === null || entry.channel === channel) {
      try { fn(entry.handlers); } catch {}
    }
  }
}

function cleanupProcess(graceful) {
  clearLifecycleTimers();
  const proc = child;
  const rl = output;
  child = undefined;
  output = undefined;
  ready = false;

  if (rl) {
    try { rl.removeAllListeners(); } catch {}
    try { rl.close(); } catch {}
  }

  if (proc) {
    try { proc.removeAllListeners('error'); } catch {}
    try { proc.removeAllListeners('close'); } catch {}
    try { proc.stdin?.removeAllListeners('error'); } catch {}
    try { proc.stderr?.removeAllListeners('data'); } catch {}

    if (graceful && !proc.killed && proc.stdin?.writable) {
      try { proc.stdin.write('quit\n'); } catch {}
    }
    try { proc.stdin?.end(); } catch {}

    if (!proc.killed && proc.exitCode === null) {
      if (graceful) {
        const killTimer = setTimeout(() => {
          if (!proc.killed && proc.exitCode === null) {
            try { proc.kill(); } catch {}
          }
        }, shutdownKillGraceMs);
        if (typeof killTimer.unref === 'function') killTimer.unref();
      } else {
        try { proc.kill(); } catch {}
      }
    }
  }
}

function hasActiveSubscribers() {
  return subscribers.size > 0;
}

function startHelper() {
  if (process.platform !== 'win32') return false;
  if (shuttingDown || !hasActiveSubscribers()) return false;
  if (child && !child.killed && child.exitCode === null) return true;
  if (consecutiveFailures >= maxConsecutiveFailures) return false;

  const exePath = resolveHelperPath('island-helper.exe');
  if (!fs.existsSync(exePath)) {
    console.warn(`[island-helper] Missing ${exePath}; run "npm run build:helper" to build it.`);
    return false;
  }

  clearRestartTimer();
  clearLifecycleTimers();
  ready = false;

  let settled = false;
  let currentChild;
  let currentOutput;
  try {
    currentChild = spawn(exePath, ['--parent-pid', String(process.pid)], {
      windowsHide: true,
      stdio: ['pipe', 'pipe', 'pipe'],
    });
  } catch {
    scheduleRestart();
    return false;
  }

  child = currentChild;
  currentOutput = createInterface({ input: currentChild.stdout, crlfDelay: Infinity });
  output = currentOutput;

  // Drain stderr so the OS pipe buffer can never fill and block the helper.
  currentChild.stderr?.on('data', () => {});
  currentChild.stdin?.on('error', () => {});

  const handleExit = () => {
    if (settled || child !== currentChild) return;
    settled = true;
    cleanupProcess(false);
    notifyChannel(null, (h) => h.onDisconnect?.());
    if (!shuttingDown && hasActiveSubscribers()) {
      scheduleRestart();
    }
  };

  startupTimer = setTimeout(() => {
    startupTimer = undefined;
    if (!ready && !settled && child === currentChild) {
      handleExit();
    }
  }, startupTimeoutMs);

  currentOutput.on('line', (line) => {
    if (settled || child !== currentChild || !line) return;
    let msg;
    try {
      msg = JSON.parse(line);
    } catch {
      return;
    }
    if (!msg || typeof msg !== 'object') return;

    if (msg.ch === 'helper' && msg.type === 'ready') {
      if (!ready) {
        ready = true;
        clearTimeout(startupTimer);
        startupTimer = undefined;
        clearTimeout(stabilityTimer);
        stabilityTimer = setTimeout(() => {
          stabilityTimer = undefined;
          if (!settled && child === currentChild && ready) {
            consecutiveFailures = 0;
          }
        }, stabilityWindowMs);
        notifyChannel(null, (h) => h.onReady?.());
      }
      return;
    }

    if (typeof msg.ch === 'string') {
      notifyChannel(msg.ch, (h) => h.onMessage?.(msg));
    }
  });

  currentChild.once('error', handleExit);
  currentChild.once('close', handleExit);
  return true;
}

function scheduleRestart() {
  if (shuttingDown || !hasActiveSubscribers()) return;
  consecutiveFailures += 1;
  if (consecutiveFailures >= maxConsecutiveFailures) return;
  const delay = restartDelaysMs[Math.min(consecutiveFailures - 1, restartDelaysMs.length - 1)];
  clearRestartTimer();
  restartTimer = setTimeout(() => {
    restartTimer = undefined;
    startHelper();
  }, delay);
}

function subscribe(channel, handlers = {}) {
  if (process.platform !== 'win32') return null;
  const id = nextSubId++;
  let active = true;
  shuttingDown = false;
  subscribers.set(id, { channel, handlers });

  if (!child) {
    startHelper();
  } else if (ready) {
    queueMicrotask(() => {
      if (active && ready) {
        try { handlers.onReady?.(); } catch {}
      }
    });
  }

  return {
    send(command) {
      if (!active || !command) return false;
      return sendRaw(`${channel} ${command}`);
    },
    isReady() {
      return active && ready && Boolean(child && !child.killed && child.exitCode === null);
    },
    isRunning() {
      return active && Boolean(child && !child.killed && child.exitCode === null && child.stdin?.writable);
    },
    ensureStarted() {
      if (!active) return false;
      if (consecutiveFailures >= maxConsecutiveFailures) {
        consecutiveFailures = 0;
      }
      return startHelper();
    },
    unsubscribe() {
      if (!active) return;
      active = false;
      subscribers.delete(id);
      if (!hasActiveSubscribers()) {
        clearRestartTimer();
        cleanupProcess(true);
      }
    },
  };
}

function shutdownHelper() {
  shuttingDown = true;
  clearRestartTimer();
  subscribers.clear();
  cleanupProcess(true);
}

module.exports = { subscribe, shutdownHelper, resolveHelperPath };
