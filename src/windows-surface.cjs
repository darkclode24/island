const { subscribe } = require('./island-helper.cjs');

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
  initialPaused = false,
  initialHideInFullscreen = true,
} = {}) {
  if (process.platform !== 'win32') return null;

  const hwnd = readNativeHwnd(window);
  let stopped = false;
  let ready = false;
  let userHidden = Boolean(initialUserHidden);
  let paused = Boolean(initialPaused);
  let hideInFullscreen = Boolean(initialHideInFullscreen);
  let retryTimer;
  let retryAttempts = 0;

  function sendInit() {
    if (stopped || window.isDestroyed() || !sub) return;
    sub.send(`init ${hwnd} ${process.pid} ${userHidden ? 1 : 0} ${hideInFullscreen ? 1 : 0} ${paused ? 1 : 0}`);
  }

  function scheduleReinit() {
    if (stopped || window.isDestroyed() || retryTimer || retryAttempts >= 5) return;
    const delay = Math.min(30000, 2000 * (2 ** retryAttempts));
    retryAttempts += 1;
    retryTimer = setTimeout(() => {
      retryTimer = undefined;
      if (!stopped && !window.isDestroyed() && sub?.isReady()) {
        sendInit();
      }
    }, delay);
  }

  const sub = subscribe('surface', {
    onReady() {
      if (stopped || window.isDestroyed()) return;
      ready = false;
      clearTimeout(retryTimer);
      retryTimer = undefined;
      sendInit();
    },
    onMessage(msg) {
      if (stopped) return;
      if (msg.type === 'ready') {
        ready = true;
        retryAttempts = 0;
        clearTimeout(retryTimer);
        retryTimer = undefined;
      } else if (msg.type === 'fullscreen') {
        onFullscreenChange?.(Boolean(msg.value));
      } else if (msg.type === 'pointer-busy') {
        onPointerBusyChange?.(Boolean(msg.value));
      } else if (msg.type === 'restored') {
        onRestored?.();
      } else if (msg.type === 'error') {
        ready = false;
        onPointerBusyChange?.(false);
        scheduleReinit();
      }
    },
    onDisconnect() {
      ready = false;
      clearTimeout(retryTimer);
      retryTimer = undefined;
      onPointerBusyChange?.(false);
    },
  });

  if (!sub) return null;

  return {
    setUserHidden(hidden) {
      const next = Boolean(hidden);
      if (userHidden === next) return;
      userHidden = next;
      sub.send(next ? 'hidden:1' : 'hidden:0');
    },
    setHideInFullscreen(value) {
      const next = Boolean(value);
      if (hideInFullscreen === next) return;
      hideInFullscreen = next;
      sub.send(next ? 'hide-fullscreen:1' : 'hide-fullscreen:0');
    },
    setPaused(value) {
      const next = Boolean(value);
      if (paused === next) return;
      paused = next;
      sub.send(next ? 'paused:1' : 'paused:0');
      if (next) onPointerBusyChange?.(false);
    },
    preloadChime(wavPath) {
      if (!wavPath || !sub.isRunning()) return false;
      return sub.send(`preload-chime:${wavPath}`);
    },
    warmChime(wavPath) {
      if (!wavPath || !sub.isRunning()) return false;
      return sub.send(`warm-chime:${wavPath}`);
    },
    playChime(wavPath) {
      if (!ready || !wavPath || !sub.isRunning()) return false;
      return sub.send(`chime:${wavPath}`);
    },
    stop() {
      if (stopped) return;
      stopped = true;
      ready = false;
      clearTimeout(retryTimer);
      retryTimer = undefined;
      sub.send('stop');
      sub.unsubscribe();
    },
  };
}

module.exports = { watchWindowsSurface };
