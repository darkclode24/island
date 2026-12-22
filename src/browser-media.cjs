const { subscribe } = require('./island-helper.cjs');

function watchBrowserMedia(onUpdate) {
  if (process.platform !== 'win32') return null;

  let visible = true;
  let paused = false;
  let mediaPanelOpen = false;
  const isActive = () => visible && !paused;

  let ready = false;
  let sessionKey;
  let playing = false;
  let poll;
  let timeout;
  let retry;
  let retryDelay = 2000;
  let inFlight = false;
  let pendingRefresh = false;
  let lastStateAt = 0;
  let invalidateTimer;
  let boostTicks = 0;
  const pendingActions = new Map();
  let stopped = false;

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

  function clearTimers() {
    clearTimeout(poll);
    poll = undefined;
    clearTimeout(timeout);
    timeout = undefined;
    clearTimeout(invalidateTimer);
    invalidateTimer = undefined;
    pendingRefresh = false;
  }

  function scheduleMediaRetry() {
    if (stopped || !isActive() || retry) return;
    const wait = retryDelay;
    retryDelay = Math.min(10000, Math.round(retryDelay * 2));
    retry = setTimeout(() => {
      retry = undefined;
      if (stopped || !isActive()) return;
      if (!sub?.isRunning()) {
        sub?.ensureStarted();
        return;
      }
      if (!ready) {
        sub.send('start');
      }
    }, wait);
  }

  function handlePollTimeout() {
    if (stopped) return;
    inFlight = false;
    clearTimers();
    if (ready && isActive()) {
      poll = setTimeout(refresh, retryDelay);
      retryDelay = Math.min(10000, Math.round(retryDelay * 2));
    } else if (isActive()) {
      scheduleMediaRetry();
    }
  }

  function request(command) {
    if (stopped || !ready || !sub?.isRunning() || inFlight) return;
    clearTimeout(poll);
    poll = undefined;
    clearTimeout(invalidateTimer);
    invalidateTimer = undefined;
    pendingRefresh = false;
    inFlight = true;
    clearTimeout(timeout);
    timeout = setTimeout(handlePollTimeout, 8000);
    if (!sub.send(command)) {
      inFlight = false;
      clearTimeout(timeout);
      timeout = undefined;
      scheduleMediaRetry();
    }
  }

  function refresh() {
    if (isActive() && ready && !inFlight && !timeout) request(statusCommand());
  }

  function queueAction(kind, command, requireSession = true) {
    if (stopped || paused) return;
    boostTicks = 4;
    if (ready && !inFlight && !timeout) {
      request(command);
      return;
    }
    pendingActions.delete(kind);
    pendingActions.set(kind, { command, sessionKey: requireSession ? sessionKey : null });
  }

  const sub = subscribe('media', {
    onReady() {
      if (stopped) return;
      // Helper started (or was already running before this subscription attached).
      ready = false;
      inFlight = false;
      clearTimers();
      if (isActive()) {
        timeout = setTimeout(handlePollTimeout, 25000);
        sub.send('start');
      }
    },
    onMessage(msg) {
      if (stopped) return;
      if (msg.type === 'ready') {
        ready = true;
        retryDelay = 2000;
        clearTimeout(retry);
        retry = undefined;
        clearTimeout(timeout);
        timeout = undefined;
        if (pendingActions.size > 0) {
          const [kind, action] = pendingActions.entries().next().value;
          pendingActions.delete(kind);
          request(action.command);
          return;
        }
        refresh();
        return;
      }

      if (msg.type === 'error') {
        ready = false;
        inFlight = false;
        clearTimers();
        if (isActive()) scheduleMediaRetry();
        return;
      }

      if (msg.type === 'invalidate') {
        if (!isActive() || !ready) return;
        if (inFlight) {
          pendingRefresh = true;
          return;
        }
        const wait = Math.max(0, 40 - (Date.now() - lastStateAt));
        clearTimeout(poll);
        poll = undefined;
        if (wait === 0) {
          clearTimeout(invalidateTimer);
          invalidateTimer = undefined;
          refresh();
        } else if (!invalidateTimer) {
          invalidateTimer = setTimeout(() => {
            invalidateTimer = undefined;
            refresh();
          }, wait);
        }
        return;
      }

      if (msg.type !== 'state' || !inFlight) return;
      inFlight = false;
      lastStateAt = Date.now();
      clearTimeout(timeout);
      timeout = undefined;
      retryDelay = 2000;

      if (!msg.unchanged && (msg.data !== null || sessionKey)) {
        const session = msg.data;
        const prevKey = sessionKey;
        sessionKey = session?.sessionKey;
        playing = Boolean(session?.playing);
        if (prevKey !== sessionKey) boostTicks = Math.max(boostTicks, 3);
        onUpdate(session);
      }

      for (const [kind, action] of pendingActions) {
        pendingActions.delete(kind);
        if (!action.sessionKey || (sessionKey && action.sessionKey === sessionKey)) {
          request(action.command);
          return;
        }
      }

      clearTimeout(poll);
      poll = undefined;
      if (isActive()) {
        if (pendingRefresh) {
          pendingRefresh = false;
          poll = setTimeout(refresh, 30);
        } else {
          poll = setTimeout(refresh, nextPollDelay());
        }
      }
    },
    onDisconnect() {
      ready = false;
      inFlight = false;
      sessionKey = undefined;
      pendingActions.clear();
      clearTimers();
      clearTimeout(retry);
      retry = undefined;
    },
  });

  if (!sub) return null;

  return {
    setVisible(value) {
      const next = Boolean(value);
      if (visible === next || stopped) return;
      visible = next;
      clearTimeout(poll);
      poll = undefined;
      clearTimeout(invalidateTimer);
      invalidateTimer = undefined;
      pendingRefresh = false;
      if (isActive()) {
        boostTicks = 2;
        if (!ready && sub.isReady()) {
          clearTimeout(timeout);
          timeout = setTimeout(handlePollTimeout, 25000);
          sub.send('start');
        } else refresh();
      } else {
        clearTimeout(retry);
        retry = undefined;
        pendingActions.clear();
      }
    },
    setPaused(value) {
      const next = Boolean(value);
      if (paused === next || stopped) return;
      paused = next;
      clearTimeout(poll);
      poll = undefined;
      clearTimeout(invalidateTimer);
      invalidateTimer = undefined;
      pendingRefresh = false;
      if (paused) {
        clearTimeout(retry);
        retry = undefined;
        pendingActions.clear();
        if (ready && timeout) {
          clearTimeout(timeout);
          timeout = undefined;
        }
      } else if (isActive()) {
        boostTicks = 2;
        if (!ready && sub.isReady()) {
          timeout = setTimeout(handlePollTimeout, 25000);
          sub.send('start');
        } else if (inFlight) {
          clearTimeout(timeout);
          timeout = setTimeout(handlePollTimeout, 8000);
        } else {
          refresh();
        }
      }
    },
    setMediaPanelOpen(value) {
      const next = Boolean(value);
      if (mediaPanelOpen === next || stopped) return;
      mediaPanelOpen = next;
      if (isActive() && ready && !inFlight && !timeout && next) {
        clearTimeout(poll);
        poll = undefined;
        refresh();
      }
    },
    playback(action) {
      queueAction('playback', action, true);
    },
    seek(seconds) {
      if (!Number.isFinite(seconds)) return;
      queueAction('seek', `seek ${Math.round(Math.max(0, seconds) * 1000)}`, true);
    },
    skip(direction) {
      queueAction('skip', direction, true);
    },
    selectSource(sourceId) {
      if (typeof sourceId !== 'string' || /[\x00-\x1f\x7f]/.test(sourceId)) return;
      const trimmed = sourceId.trim();
      if (trimmed) {
        queueAction('select', `select ${trimmed}`, false);
      }
    },
    stop() {
      if (stopped) return;
      stopped = true;
      ready = false;
      inFlight = false;
      clearTimers();
      clearTimeout(retry);
      retry = undefined;
      pendingActions.clear();
      sub.unsubscribe();
      if (sessionKey) onUpdate(null);
    },
  };
}

module.exports = { watchBrowserMedia };
