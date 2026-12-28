const api = window.islandSettings;
const versionEl = document.getElementById('version');
const closeBtn = document.getElementById('close');
const shortcutBtn = document.getElementById('shortcut-button');
const shortcutReset = document.getElementById('shortcut-reset');
const shortcutClear = document.getElementById('shortcut-clear');
const shortcutHint = document.getElementById('shortcut-hint');
const launchAtLogin = document.getElementById('launch-at-login');
const loginHint = document.getElementById('login-hint');
const hideFullscreen = document.getElementById('hide-fullscreen');
const updateButton = document.getElementById('update');
const updateStatus = document.getElementById('update-status');
const dailyUpdates = document.getElementById('auto-update');
const dailyLabel = document.getElementById('auto-update-label');
const positionGroup = document.getElementById('horizontal-position');
const positionHint = document.getElementById('position-hint');
const topOffsetGroup = document.getElementById('top-offset');
const clockFormatGroup = document.getElementById('clock-format');
const visibilityStatus = document.getElementById('visibility-status');
const testPulseBtn = document.getElementById('test-pulse');
const toggleIslandBtn = document.getElementById('toggle-island');

const defaultShortcutHint = 'Global key combo to toggle Island';
const conflictShortcutHint = 'Shortcut in use by another app, click to change';
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
const shell = document.querySelector('.shell');
let currentState = null;
let recording = false;
let transientHint = false;
let closing = false;

function syncSegmentedThumb(group) {
  const selected = group.querySelector('button[aria-pressed="true"]');
  if (selected) {
    group.style.setProperty('--thumb-x', `${selected.offsetLeft - 2}px`);
    group.style.setProperty('--thumb-w', `${selected.offsetWidth}px`);
    group.dataset.hasSelection = 'true';
  } else {
    group.dataset.hasSelection = 'false';
  }
}

function closeWithMotion() {
  if (closing) return;
  closing = true;
  const sendClose = () => {
    try { Promise.resolve(api.close?.()).catch(() => {}); } catch {}
  };
  if (reducedMotion.matches) {
    sendClose();
    return;
  }
  document.body.setAttribute('data-closing', '');
  let done = false;
  let fallbackTimer;
  const onTransitionEnd = (event) => {
    if (event.target === shell && event.propertyName === 'opacity') finish();
  };
  const finish = () => {
    if (done) return;
    done = true;
    clearTimeout(fallbackTimer);
    shell?.removeEventListener('transitionend', onTransitionEnd);
    sendClose();
  };
  shell?.addEventListener('transitionend', onTransitionEnd);
  fallbackTimer = setTimeout(finish, 130);
}

function formatAccelerator(accelerator) {
  if (!accelerator) return 'Not set';
  return accelerator
    .replace(/CommandOrControl|Control/g, 'Ctrl')
    .replace(/\+/g, ' + ');
}

function keyToAcceleratorPart(event) {
  const { code, key } = event;
  if (/^Key[A-Z]$/.test(code)) return code.slice(3);
  if (/^Digit[0-9]$/.test(code)) return code.slice(5);
  if (/^F([1-9]|1[0-9]|2[0-4])$/.test(code)) return code;
  const codeMap = {
    Space: 'Space',
    Tab: 'Tab',
    Enter: 'Return',
    Minus: '-',
    Equal: '=',
    BracketLeft: '[',
    BracketRight: ']',
    Backslash: '\\',
    Semicolon: ';',
    Quote: "'",
    Backquote: '`',
    Comma: ',',
    Period: '.',
    Slash: '/',
    ArrowUp: 'Up',
    ArrowDown: 'Down',
    ArrowLeft: 'Left',
    ArrowRight: 'Right',
    Home: 'Home',
    End: 'End',
    PageUp: 'PageUp',
    PageDown: 'PageDown',
    Insert: 'Insert',
  };
  if (codeMap[code]) return codeMap[code];
  if (key && key.length === 1 && /[a-z0-9]/i.test(key)) return key.toUpperCase();
  return null;
}

function setHint(text, isError = false, isWarning = false) {
  shortcutHint.textContent = text;
  shortcutHint.toggleAttribute('data-error', isError);
  shortcutHint.classList.toggle('is-warning', isWarning);
}

function renderUpdate(update) {
  const { phase, portable, version, percent, installOnQuit, daily } = update || {};
  const [message, label, action] = {
    idle: [portable ? 'Portable edition' : 'Check GitHub for new versions', 'Check for updates', 'check'],
    checking: ['Looking for updates...', 'Checking...'],
    current: ['Island is up to date', 'Check again', 'check'],
    available: [`Version ${version} available`, portable ? 'Open release' : 'Download', portable ? 'release' : 'download'],
    downloading: [`Downloading v${version}`, percent == null ? 'Starting...' : `${percent}%`],
    ready: [installOnQuit ? 'Installs when you quit Island' : 'Restart to finish updating', 'Restart now', 'restart'],
    installing: ['Applying update...', 'Restarting...'],
    error: ['Update failed. Try again.', 'Retry', 'check'],
  }[phase] || ['Available in Windows releases', 'Check for updates'];
  updateStatus.textContent = message;
  updateStatus.toggleAttribute('data-error', phase === 'error');
  updateButton.textContent = label;
  updateButton.dataset.action = action || '';
  updateButton.disabled = !action;
  dailyUpdates.disabled = !update;
  dailyUpdates.checked = Boolean(daily);
  dailyLabel.textContent = portable ? 'Check daily for portable updates' : 'Auto-update daily';
  document.getElementById('install-hint').hidden = Boolean(portable);
}

function render(state) {
  if (!state) return;
  const prevState = currentState;
  currentState = state;
  if (prevState && (state.toggleShortcut !== prevState.toggleShortcut || state.shortcutConflict !== prevState.shortcutConflict)) {
    transientHint = false;
  }
  versionEl.textContent = `v${state.version}`;
  renderUpdate(state.update);
  if (!recording) {
    shortcutBtn.textContent = formatAccelerator(state.toggleShortcut);
    shortcutBtn.toggleAttribute('data-empty', !state.toggleShortcut);
    shortcutBtn.removeAttribute('data-recording');
    if (!transientHint) {
      if (state.shortcutConflict && state.toggleShortcut) {
        setHint(conflictShortcutHint, false, true);
      } else {
        setHint(defaultShortcutHint, false, false);
      }
    }
  }
  shortcutReset.disabled = state.toggleShortcut === state.defaultShortcut;
  shortcutClear.disabled = !state.toggleShortcut;

  launchAtLogin.disabled = !state.canLaunchAtLogin;
  launchAtLogin.checked = Boolean(state.launchAtLogin);
  loginHint.textContent = state.canLaunchAtLogin
    ? 'Start Island automatically with Windows'
    : 'Available in the installed Island app';

  hideFullscreen.checked = Boolean(state.hideInFullscreen);

  positionGroup.querySelectorAll('button').forEach((button) => {
    const selected = button.dataset.position === state.horizontalPosition;
    button.setAttribute('aria-pressed', String(selected));
  });
  positionHint.textContent = state.horizontalPosition === 'custom'
    ? 'Custom position (pick preset to snap)'
    : 'Snap to edge or drag Island';

  topOffsetGroup.querySelectorAll('button').forEach((button) => {
    const selected = Number(button.dataset.offset) === state.topOffset;
    button.setAttribute('aria-pressed', String(selected));
  });
  clockFormatGroup.querySelectorAll('button').forEach((button) => {
    const selected = button.dataset.clockFormat === (state.clockFormat || '12h');
    button.setAttribute('aria-pressed', String(selected));
  });
  syncSegmentedThumb(positionGroup);
  syncSegmentedThumb(topOffsetGroup);
  syncSegmentedThumb(clockFormatGroup);

  visibilityStatus.textContent = state.hiddenByUser ? 'Island is hidden' : 'Island is visible';
  toggleIslandBtn.textContent = state.hiddenByUser ? 'Show now' : 'Hide now';
}

function stopRecording(restoreHint = true) {
  if (!recording) return;
  recording = false;
  shortcutBtn.removeAttribute('data-recording');
  if (restoreHint) {
    transientHint = false;
    if (currentState) render(currentState);
    else setHint(defaultShortcutHint);
  } else if (currentState) {
    render(currentState);
  }
}

shortcutBtn.addEventListener('click', () => {
  if (recording) {
    stopRecording();
    return;
  }
  recording = true;
  transientHint = false;
  shortcutBtn.setAttribute('data-recording', '');
  shortcutBtn.removeAttribute('data-empty');
  shortcutBtn.textContent = 'Press keys...';
  setHint('Include Ctrl, Alt, or Shift (Esc to cancel)');
});

shortcutBtn.addEventListener('blur', () => {
  if (recording) stopRecording();
});

document.addEventListener('keydown', async (event) => {
  if (!recording) {
    if (event.key === 'Escape') closeWithMotion();
    return;
  }
  event.preventDefault();
  event.stopPropagation();

  if (event.key === 'Escape') {
    stopRecording();
    return;
  }
  if ((event.key === 'Backspace' || event.key === 'Delete') && !event.ctrlKey && !event.altKey && !event.shiftKey && !event.metaKey) {
    stopRecording(false);
    try {
      const result = await api.setShortcut('');
      if (result?.state) render(result.state);
      transientHint = true;
      setHint('Shortcut disabled');
    } catch {
      if (currentState) render(currentState);
      transientHint = true;
      setHint('Could not clear shortcut', true);
    }
    return;
  }
  if (['Control', 'Shift', 'Alt', 'Meta'].includes(event.key)) return;

  const mainKey = keyToAcceleratorPart(event);
  if (!mainKey) {
    setHint('Unsupported key, try another combo', true);
    return;
  }

  const modifiers = [];
  if (event.ctrlKey) modifiers.push('Control');
  if (event.altKey) modifiers.push('Alt');
  if (event.shiftKey) modifiers.push('Shift');
  if (event.metaKey) modifiers.push('Super');

  if (!modifiers.length && !/^F([1-9]|1[0-9]|2[0-4])$/.test(mainKey)) {
    setHint('Add Ctrl, Alt, or Shift to the shortcut', true);
    return;
  }

  const accelerator = [...modifiers, mainKey].join('+');
  stopRecording(false);
  try {
    const result = await api.setShortcut(accelerator);
    if (result?.ok) {
      transientHint = false;
      if (result.state) render(result.state);
      else setHint(defaultShortcutHint);
    } else {
      if (result?.state) render(result.state);
      transientHint = true;
      setHint(result?.error || 'Shortcut is already in use by another app', true);
    }
  } catch {
    if (currentState) render(currentState);
    transientHint = true;
    setHint('Could not update shortcut', true);
  }
});

shortcutReset.addEventListener('click', async () => {
  if (!currentState) return;
  stopRecording(false);
  try {
    const result = await api.setShortcut(currentState.defaultShortcut);
    if (result?.ok) {
      transientHint = false;
      if (result.state) render(result.state);
      else setHint(defaultShortcutHint);
    } else {
      if (result?.state) render(result.state);
      transientHint = true;
      setHint(result?.error || 'Could not register default shortcut', true);
    }
  } catch {
    if (currentState) render(currentState);
    transientHint = true;
    setHint('Could not register default shortcut', true);
  }
});

shortcutClear.addEventListener('click', async () => {
  stopRecording(false);
  try {
    const result = await api.setShortcut('');
    if (result?.state) render(result.state);
    transientHint = true;
    setHint('Shortcut disabled');
  } catch {
    if (currentState) render(currentState);
    transientHint = true;
    setHint('Could not clear shortcut', true);
  }
});

async function applySetting(key, value) {
  try {
    const state = await api.setSetting(key, value);
    if (state) render(state);
  } catch {
    if (currentState) render(currentState);
  }
}

launchAtLogin.addEventListener('change', () => {
  applySetting('launchAtLogin', launchAtLogin.checked);
});

hideFullscreen.addEventListener('change', () => {
  applySetting('hideInFullscreen', hideFullscreen.checked);
});

dailyUpdates.addEventListener('change', () => {
  applySetting('autoUpdateDaily', dailyUpdates.checked);
});

updateButton.addEventListener('click', async () => {
  updateButton.disabled = true;
  try {
    render(await api.update(updateButton.dataset.action));
  } catch {
    render(currentState);
    updateStatus.textContent = 'Could not update Island. Try again.';
  }
});

positionGroup.addEventListener('click', (event) => {
  const button = event.target.closest('button[data-position]');
  if (!button) return;
  applySetting('horizontalPosition', button.dataset.position);
});

topOffsetGroup.addEventListener('click', (event) => {
  const button = event.target.closest('button[data-offset]');
  if (!button) return;
  applySetting('topOffset', Number(button.dataset.offset));
});

clockFormatGroup.addEventListener('click', (event) => {
  const button = event.target.closest('button[data-clock-format]');
  if (!button) return;
  applySetting('clockFormat', button.dataset.clockFormat);
});

testPulseBtn.addEventListener('click', () => {
  try { Promise.resolve(api.testPulse?.()).catch(() => {}); } catch {}
});

toggleIslandBtn.addEventListener('click', async () => {
  try {
    const state = await api.toggleIsland();
    if (state) render(state);
  } catch {
    if (currentState) render(currentState);
  }
});

closeBtn.addEventListener('click', closeWithMotion);

api.onState((state) => render(state));
api.getState()
  .then((state) => {
    if (state) render(state);
  })
  .catch(() => {})
  .finally(() => {
    requestAnimationFrame(() => requestAnimationFrame(() => {
      syncSegmentedThumb(positionGroup);
      syncSegmentedThumb(topOffsetGroup);
      syncSegmentedThumb(clockFormatGroup);
      document.body.setAttribute('data-ready', '');
    }));
  });
document.fonts?.ready.then(() => {
  syncSegmentedThumb(positionGroup);
  syncSegmentedThumb(topOffsetGroup);
  syncSegmentedThumb(clockFormatGroup);
});
