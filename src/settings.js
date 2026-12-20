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
const positionGroup = document.getElementById('horizontal-position');
const positionHint = document.getElementById('position-hint');
const topOffsetGroup = document.getElementById('top-offset');
const visibilityStatus = document.getElementById('visibility-status');
const testPulseBtn = document.getElementById('test-pulse');
const toggleIslandBtn = document.getElementById('toggle-island');

const defaultShortcutHint = 'Click the shortcut to change it';
let currentState = null;
let recording = false;

function formatAccelerator(accelerator) {
  if (!accelerator) return 'Not set';
  return accelerator
    .replace(/CommandOrControl|Control/g, 'Ctrl')
    .replace(/Super/g, 'Win')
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

function setHint(text, isError = false) {
  shortcutHint.textContent = text;
  shortcutHint.toggleAttribute('data-error', isError);
}

function render(state) {
  currentState = state;
  versionEl.textContent = `v${state.version}`;
  if (!recording) {
    shortcutBtn.textContent = formatAccelerator(state.toggleShortcut);
    shortcutBtn.toggleAttribute('data-empty', !state.toggleShortcut);
    shortcutBtn.removeAttribute('data-recording');
  }
  shortcutReset.disabled = state.toggleShortcut === state.defaultShortcut;
  shortcutClear.disabled = !state.toggleShortcut;

  launchAtLogin.disabled = !state.canLaunchAtLogin;
  launchAtLogin.checked = Boolean(state.launchAtLogin);
  loginHint.textContent = state.canLaunchAtLogin
    ? 'Start Island when you sign in to Windows'
    : 'Available in the installed Island app';

  hideFullscreen.checked = Boolean(state.hideInFullscreen);

  positionGroup.querySelectorAll('button').forEach((button) => {
    const selected = button.dataset.position === state.horizontalPosition;
    button.setAttribute('aria-pressed', String(selected));
  });
  positionHint.textContent = state.horizontalPosition === 'custom'
    ? 'Custom position'
    : 'Choose a preset or drag Island';

  topOffsetGroup.querySelectorAll('button').forEach((button) => {
    const selected = Number(button.dataset.offset) === state.topOffset;
    button.setAttribute('aria-pressed', String(selected));
  });

  visibilityStatus.toggleAttribute('data-hidden', Boolean(state.hiddenByUser));
  visibilityStatus.textContent = state.hiddenByUser ? 'Island is hidden' : 'Island is visible';
  toggleIslandBtn.textContent = state.hiddenByUser ? 'Show now' : 'Hide now';
}

function stopRecording(restoreHint = true) {
  if (!recording) return;
  recording = false;
  shortcutBtn.removeAttribute('data-recording');
  if (currentState) render(currentState);
  if (restoreHint) setHint(defaultShortcutHint);
}

shortcutBtn.addEventListener('click', () => {
  if (recording) {
    stopRecording();
    return;
  }
  recording = true;
  shortcutBtn.setAttribute('data-recording', '');
  shortcutBtn.removeAttribute('data-empty');
  shortcutBtn.textContent = 'Press a shortcut…';
  setHint('Use Ctrl, Alt, or Shift. Press Esc to cancel.');
});

shortcutBtn.addEventListener('blur', () => {
  if (recording) stopRecording();
});

document.addEventListener('keydown', async (event) => {
  if (!recording) {
    if (event.key === 'Escape') api.close();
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
    const result = await api.setShortcut('');
    if (result?.state) render(result.state);
    setHint('Shortcut disabled');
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
  const result = await api.setShortcut(accelerator);
  if (result?.ok) {
    render(result.state);
    setHint(defaultShortcutHint);
  } else {
    if (result?.state) render(result.state);
    setHint(result?.error || 'Shortcut is already in use by another app', true);
  }
});

shortcutReset.addEventListener('click', async () => {
  stopRecording(false);
  const result = await api.setShortcut(currentState.defaultShortcut);
  if (result?.ok) {
    render(result.state);
    setHint(defaultShortcutHint);
  } else {
    if (result?.state) render(result.state);
    setHint(result?.error || 'Could not register default shortcut', true);
  }
});

shortcutClear.addEventListener('click', async () => {
  stopRecording(false);
  const result = await api.setShortcut('');
  if (result?.state) render(result.state);
  setHint('Shortcut disabled');
});

launchAtLogin.addEventListener('change', async () => {
  const state = await api.setSetting('launchAtLogin', launchAtLogin.checked);
  if (state) render(state);
});

hideFullscreen.addEventListener('change', async () => {
  const state = await api.setSetting('hideInFullscreen', hideFullscreen.checked);
  if (state) render(state);
});

positionGroup.addEventListener('click', async (event) => {
  const button = event.target.closest('button[data-position]');
  if (!button) return;
  const state = await api.setSetting('horizontalPosition', button.dataset.position);
  if (state) render(state);
});

topOffsetGroup.addEventListener('click', async (event) => {
  const button = event.target.closest('button[data-offset]');
  if (!button) return;
  const state = await api.setSetting('topOffset', Number(button.dataset.offset));
  if (state) render(state);
});

testPulseBtn.addEventListener('click', () => {
  api.testPulse();
});

toggleIslandBtn.addEventListener('click', async () => {
  const state = await api.toggleIsland();
  if (state) render(state);
});

closeBtn.addEventListener('click', () => api.close());

api.onState((state) => render(state));
api.getState().then((state) => {
  render(state);
  requestAnimationFrame(() => document.body.setAttribute('data-ready', ''));
});
