const { spawn } = require('node:child_process');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const { createInterface } = require('node:readline');

function watchBrowserMedia(onUpdate) {
  if (process.platform !== 'win32') return null;

  let helper;
  let retry;
  let visible = true;
  function start() {
    if (!visible || helper) return;
    clearTimeout(retry);
    helper = startMediaHelper(onUpdate, () => {
      helper = undefined;
      if (visible) retry = setTimeout(start, 10000);
    });
  }
  start();

  return {
    setVisible(value) {
      visible = value;
      if (visible) start();
      else clearTimeout(retry);
      helper?.setVisible(value);
    },
    playback: (action) => helper?.playback(action),
    seek: (seconds) => helper?.seek(seconds),
    skip: (direction) => helper?.skip(direction),
    stop() {
      clearTimeout(retry);
      helper?.stop();
    },
  };
}

function startMediaHelper(onUpdate, onFailure) {
  const shell = path.join(process.env.SystemRoot || 'C:\\Windows',
    'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  const source = readFileSync(path.join(__dirname, 'windows-media.ps1'), 'utf8');
  const encoded = Buffer.from(source, 'utf16le').toString('base64');
  const child = spawn(shell, ['-NoProfile', '-NonInteractive', '-EncodedCommand', encoded], {
    windowsHide: true,
    stdio: ['pipe', 'pipe', 'ignore'],
  });
  const output = createInterface({ input: child.stdout });
  let sessionKey;
  let playing = false;
  let visible = true;
  let poll;
  let timeout;
  const pendingActions = new Map();
  let stopped = false;

  function stop() {
    if (stopped) return;
    stopped = true;
    clearTimeout(poll);
    clearTimeout(timeout);
    output.close();
    child.kill();
    if (sessionKey) onUpdate(null);
  }

  function fail() {
    if (stopped) return;
    stop();
    onFailure();
  }

  function request(command) {
    if (!stopped && child.stdin.writable) {
      clearTimeout(poll);
      timeout = setTimeout(fail, 10000);
      child.stdin.write(`${command}\n`);
    }
  }

  function refresh() {
    if (visible && !timeout) request('status');
  }

  function queueAction(kind, command) {
    if (!timeout) {
      request(command);
      return;
    }
    pendingActions.delete(kind);
    pendingActions.set(kind, { command, sessionKey });
  }

  output.on('line', (line) => {
    if (stopped) return;
    clearTimeout(timeout);
    timeout = undefined;
    if (line && (line !== 'null' || sessionKey)) {
      try {
        const session = JSON.parse(line);
        sessionKey = session?.sessionKey;
        playing = Boolean(session?.playing);
        onUpdate(session);
      } catch {
        // Leave the last valid update on screen if the helper emits an incomplete line.
      }
    }
    for (const [kind, action] of pendingActions) {
      pendingActions.delete(kind);
      if (sessionKey && action.sessionKey === sessionKey) {
        request(action.command);
        return;
      }
    }
    // Status is response-driven. User commands always bypass the idle delay.
    if (visible) poll = setTimeout(refresh, playing ? 1000 : 2000);
  });

  child.once('error', fail);
  child.once('close', fail);
  child.stdin.on('error', fail);
  refresh();

  return {
    setVisible(value) {
      if (visible === value || stopped) return;
      visible = value;
      clearTimeout(poll);
      if (visible) refresh();
      else pendingActions.clear();
    },
    playback(action) {
      queueAction('playback', action);
    },
    seek(seconds) {
      queueAction('seek', `seek ${Math.round(seconds * 1000)}`);
    },
    skip(direction) {
      queueAction('skip', direction);
    },
    stop,
  };
}

module.exports = { watchBrowserMedia };
