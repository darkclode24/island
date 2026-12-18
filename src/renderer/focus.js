(() => {
  'use strict';

  const defaultMinutes = { focus: 25, break: 5 };
  const durationLimit = { focus: 120, break: 30 };
  const COMPACT_RING_C = 2 * Math.PI * 8.5;
  const dialArcDash = new WeakMap();
  const dialArcOffset = new WeakMap();

  let ctx;
  let durationMinutes;
  let sessionTarget;
  let completedSessions;
  let timer;
  let focusView = 'timer';
  let draftFocusMinutes;
  let draftBreakMinutes;
  let draftSessionTarget;
  let timerTimeout;
  let toneContext;
  let bellSetupTimeout;
  let bellSuspendTimeout;
  let lastSessionPipsSig = '';

  let focusPanel;
  let focusTimerLayer;
  let focusSettingsLayer;
  let focusModeSwitch;
  let focusTime;
  let focusToggle;
  let focusReset;
  let focusTask;
  let focusStatus;
  let focusProgressFill;
  let sessionPipsEl;
  let focusSessions;
  let focusSettingsBtn;
  let focusSettingsCancel;
  let focusSettingsDone;
  let focusSettingsNote;
  let focusResetNow;
  let settingRowFocus;
  let settingRowBreak;
  let settingRowSessions;
  let focusDurDec;
  let focusDurInc;
  let focusDurVal;
  let breakDurDec;
  let breakDurInc;
  let breakDurVal;
  let sessionDec;
  let sessionInc;
  let sessionTargetVal;
  let sessionClear;
  let compactFocus;
  let compactFocusProgress;
  let compactFocusBreakArc;
  let modeButtons;

  function validMinutes(value, mode) {
    return Number.isInteger(value) && value >= 1 && value <= durationLimit[mode] ? value : null;
  }

  function newTimer(mode) {
    const durationMs = durationMinutes[mode] * 60000;
    return { mode, durationMs, remainingMs: durationMs, endsAt: null };
  }

  function readTimer(saved) {
    if (!saved || !Object.hasOwn(defaultMinutes, saved.mode)) return newTimer('focus');
    const { mode } = saved;
    const durationMs = (validMinutes(saved.durationMs / 60000, mode) ?? defaultMinutes[mode]) * 60000;
    const remainingMs = Number.isFinite(saved.remainingMs)
      ? Math.min(durationMs, Math.max(0, saved.remainingMs))
      : durationMs;
    const endsAt = Number.isFinite(saved.endsAt) ? saved.endsAt : null;
    if (endsAt === null && remainingMs === durationMs) return newTimer(mode);
    return { mode, durationMs, remainingMs, endsAt };
  }

  function remainingTime() {
    if (timer.endsAt === null) return timer.remainingMs;
    return Math.min(timer.durationMs, Math.max(0, timer.endsAt - Date.now()));
  }

  function saveTimer() {
    const { store, desktopWindow } = ctx;
    store.writeSaved(store.STORAGE_KEYS.timer, { ...timer, completedSessions, sessionTarget });
    desktopWindow.scheduleTimer?.(timer.endsAt);
  }

  function prepareTimerBell() {
    if (ctx.state.soundEnabled === false || timer.endsAt === null || !remainingTime()) return;
    toneContext ??= new AudioContext();
    toneContext.resume().catch(() => {});
  }

  function syncTimerBell(bellPlaying = false) {
    clearTimeout(bellSetupTimeout);
    clearTimeout(bellSuspendTimeout);
    if (timer.endsAt !== null) {
      // Defer the first device open past the ring animation, also on a restored countdown.
      if (toneContext || remainingTime() < 1000) prepareTimerBell();
      else bellSetupTimeout = setTimeout(prepareTimerBell, 400);
    } else if (toneContext) {
      // Allow the Apple glass chime tail to finish before releasing the audio device.
      bellSuspendTimeout = setTimeout(() => {
        if (timer.endsAt === null) toneContext?.suspend().catch(() => {});
      }, bellPlaying ? 2200 : 600);
    }
  }

  function scheduleBellChime(audioCtx) {
    const start = audioCtx.currentTime + 0.02;
    const filter = audioCtx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = 1800;
    filter.Q.value = 0.7;

    const master = audioCtx.createGain();
    master.gain.value = 0.58;
    filter.connect(master).connect(audioCtx.destination);

    // Warm, velvety Apple-style chime: soft F5 -> A5 + D5 bloom with felt-mallet attack.
    const voices = [
      {
        freq: 698.46, offset: 0.00, decay: 0.78, attack: 0.024,
        harmonics: [
          { ratio: 1, peak: 0.36, decayScale: 1.0 },
          { ratio: 2, peak: 0.05, decayScale: 0.28 },
        ],
      },
      {
        freq: 880.00, offset: 0.18, decay: 1.38, attack: 0.028,
        harmonics: [
          { ratio: 1, peak: 0.42, decayScale: 1.0 },
          { ratio: 2, peak: 0.045, decayScale: 0.22 },
        ],
      },
      {
        freq: 587.33, offset: 0.18, decay: 1.28, attack: 0.032,
        harmonics: [
          { ratio: 1, peak: 0.22, decayScale: 1.0 },
        ],
      },
    ];

    for (const { freq, offset, decay, attack, harmonics } of voices) {
      const at = start + offset;
      for (const { ratio, peak, decayScale } of harmonics) {
        const osc = audioCtx.createOscillator();
        const gain = audioCtx.createGain();
        const dur = Math.max(0.18, decay * decayScale);
        osc.type = 'sine';
        osc.frequency.value = freq * ratio;
        gain.gain.setValueAtTime(0.0001, at);
        gain.gain.linearRampToValueAtTime(peak, at + attack);
        gain.gain.exponentialRampToValueAtTime(0.0008, at + dur);
        osc.connect(gain).connect(filter);
        osc.start(at);
        osc.stop(at + dur + 0.04);
      }
    }
  }

  function playTimerBell() {
    if (ctx.state.soundEnabled === false) return;
    const { desktopWindow } = ctx;
    // Use Chromium Web Audio (direct WASAPI) for both visible and hidden states so sound is
    // instant (zero process-spawn/compile lag) and 100% identical, falling back to native WAV only on failure.
    try {
      toneContext ??= new AudioContext();
      const audioCtx = toneContext;
      if (audioCtx.state === 'running') {
        scheduleBellChime(audioCtx);
        desktopWindow.ackAlarmPlayed?.();
        return;
      }
      let settled = false;
      const fallback = setTimeout(() => {
        if (settled) return;
        settled = true;
        desktopWindow.playSystemAlarm?.();
      }, 150);
      audioCtx.resume().then(() => {
        if (settled) return;
        settled = true;
        clearTimeout(fallback);
        if (audioCtx.state === 'running') {
          scheduleBellChime(audioCtx);
          desktopWindow.ackAlarmPlayed?.();
        } else {
          desktopWindow.playSystemAlarm?.();
        }
      }).catch(() => {
        if (settled) return;
        settled = true;
        clearTimeout(fallback);
        desktopWindow.playSystemAlarm?.();
      });
    } catch {
      desktopWindow.playSystemAlarm?.();
    }
  }

  function settleTimer(skipBell = false) {
    const remainingMs = remainingTime();
    if (timer.endsAt !== null && remainingMs === 0) {
      clearTimeout(timerTimeout);
      timerTimeout = undefined;
      timer = { ...timer, remainingMs: 0, endsAt: null };
      if (timer.mode === 'focus') completedSessions = completedSessions === sessionTarget ? 1 : completedSessions + 1;
      saveTimer();
      if (!skipBell) playTimerBell();
      syncTimerBell(true);
      ctx.wave.playCompletionWave(!ctx.state.islandVisible);
      ctx.wave.pulseIslandBorder();
    }
    return remainingMs;
  }

  function setDialArc(circleEl, circumference, fraction) {
    const f = Math.max(0, Math.min(1, fraction));
    if (dialArcDash.get(circleEl) !== circumference) {
      dialArcDash.set(circleEl, circumference);
      circleEl.style.strokeDasharray = `${circumference}`;
    }
    const offset = (circumference * (1 - f)).toFixed(2);
    if (dialArcOffset.get(circleEl) !== offset) {
      dialArcOffset.set(circleEl, offset);
      circleEl.style.strokeDashoffset = offset;
    }
  }

  function isFocusPanelVisible() {
    return ctx.state.islandVisible && ctx.state.wantsExpanded && ctx.dom.island.dataset.panel === 'panel-focus';
  }

  function isSettingsOpen() {
    return focusView === 'settings';
  }

  function renderSessionPips(running) {
    const sig = `${sessionTarget}|${completedSessions}|${running}|${timer.mode}`;
    if (sig === lastSessionPipsSig) return;
    lastSessionPipsSig = sig;
    sessionPipsEl.innerHTML = '';
    if (sessionTarget <= 6) {
      sessionPipsEl.hidden = false;
      focusSessions.hidden = true;
      for (let i = 0; i < sessionTarget; i++) {
        const pip = document.createElement('span');
        pip.className = 'session-pip';
        pip.dataset.filled = String(i < completedSessions);
        pip.dataset.current = String(i === completedSessions && running && timer.mode === 'focus');
        sessionPipsEl.appendChild(pip);
      }
    } else {
      sessionPipsEl.hidden = true;
      focusSessions.hidden = false;
    }
  }

  function isTimerInProgress() {
    const remainingMs = remainingTime();
    return remainingMs > 0 && (timer.endsAt !== null || remainingMs < timer.durationMs);
  }

  function syncSettingsUI() {
    focusDurVal.textContent = `${draftFocusMinutes} min`;
    breakDurVal.textContent = `${draftBreakMinutes} min`;
    sessionTargetVal.textContent = String(draftSessionTarget);
    focusDurDec.disabled = draftFocusMinutes <= 1;
    focusDurInc.disabled = draftFocusMinutes >= durationLimit.focus;
    breakDurDec.disabled = draftBreakMinutes <= 1;
    breakDurInc.disabled = draftBreakMinutes >= durationLimit.break;
    sessionDec.disabled = draftSessionTarget <= 1;
    sessionInc.disabled = draftSessionTarget >= 12;
    sessionClear.hidden = completedSessions === 0;
    const durationEdited = draftFocusMinutes !== durationMinutes.focus
      || draftBreakMinutes !== durationMinutes.break
      || timer.durationMs !== durationMinutes[timer.mode] * 60000;
    focusSettingsNote.hidden = !(isTimerInProgress() && durationEdited);
  }

  function scheduleTimerTick(remainingMs) {
    clearTimeout(timerTimeout);
    timerTimeout = undefined;
    if (timer.endsAt === null) return;
    const { state, desktopWindow } = ctx;
    const countdownVisible = isFocusPanelVisible() || (state.islandVisible && !state.wantsExpanded);
    const delay = !state.islandVisible && desktopWindow?.scheduleTimer
      ? remainingMs + 1200
      : (countdownVisible ? (remainingMs % 1000 || 1000) : remainingMs) + 8;
    timerTimeout = setTimeout(updateTimer, delay);
  }

  function updateTimer(skipBell = false) {
    const remainingMs = settleTimer(skipBell);
    const running = timer.endsAt !== null;
    const complete = remainingMs === 0;
    const otherMode = timer.mode === 'focus' ? 'break' : 'focus';
    const duration = timer.durationMs;
    const isIdle = !running && remainingMs === duration;
    const action = running ? 'Pause' : !complete && remainingMs < duration ? 'Resume' : 'Start';
    const label = `${action} ${complete ? otherMode : timer.mode}`;
    const countdown = ctx.store.durationText(Math.ceil(remainingMs / 1000)).padStart(5, '0');
    const frac = duration > 0 ? remainingMs / duration : 0;

    focusPanel.dataset.view = focusView;
    focusPanel.dataset.mode = timer.mode;
    focusPanel.dataset.running = String(running);
    focusPanel.dataset.idle = String(isIdle);
    focusModeSwitch.dataset.mode = timer.mode;
    focusModeSwitch.style.setProperty('--seg', timer.mode === 'break' ? '1' : '0');
    focusTimerLayer.inert = focusView !== 'timer';
    focusSettingsLayer.inert = focusView !== 'settings';

    if (focusTime.textContent !== countdown) focusTime.textContent = countdown;
    if (focusToggle.getAttribute('aria-label') !== label) {
      focusToggle.setAttribute('aria-label', label);
    }
    focusReset.dataset.hidden = String(isIdle);
    focusReset.disabled = isIdle;
    focusProgressFill.style.transform = `scaleX(${Math.max(0, Math.min(1, frac)).toFixed(4)})`;

    const counter = `${completedSessions}/${sessionTarget}`;
    if (focusSessions.textContent !== counter) {
      focusSessions.textContent = counter;
    }
    renderSessionPips(running);
    if (focusView === 'settings') syncSettingsUI();

    const setComplete = complete && timer.mode === 'focus' && completedSessions === sessionTarget;
    const status = complete
      ? (setComplete
        ? (sessionTarget === 1 ? 'Session set complete' : `All ${sessionTarget} focus sessions complete`)
        : `${timer.mode === 'focus' ? 'Focus' : 'Break'} complete`)
      : '';
    if (focusStatus.textContent !== status) focusStatus.textContent = status;
    focusStatus.hidden = !status;

    const hideCompact = isIdle;
    const paused = !running && !complete && !hideCompact;
    const pauseChanged = compactFocus.hasAttribute('data-paused') !== paused;
    const completeStr = String(complete);
    const completeChanged = compactFocus.dataset.complete !== completeStr;
    if (pauseChanged) compactFocus.toggleAttribute('data-paused', paused);
    if (compactFocus.dataset.mode !== timer.mode) {
      compactFocus.dataset.mode = timer.mode;
    }
    if (completeChanged) compactFocus.dataset.complete = completeStr;
    setDialArc(compactFocusProgress, COMPACT_RING_C, frac);
    setDialArc(compactFocusBreakArc, COMPACT_RING_C, frac);
    const compactLabel = paused
      ? `Paused, ${countdown}`
      : complete
        ? `${status}, ${completedSessions} of ${sessionTarget} sessions`
        : `${timer.mode === 'break' ? 'Break' : 'Focus'}, ${countdown}`;
    if (pauseChanged || compactFocus.hidden !== hideCompact || compactFocus.dataset.label !== compactLabel) {
      compactFocus.dataset.label = compactLabel;
      compactFocus.hidden = hideCompact;
      ctx.compact.updateCompactDetails();
    }

    const dotMode = (running || (!complete && remainingMs < duration)) ? timer.mode : null;
    if (ctx.state.focusDotMode !== dotMode) {
      ctx.state.focusDotMode = dotMode;
      ctx.shell.syncTabDots();
    }

    for (const button of modeButtons) {
      const pressed = String(button.dataset.mode === timer.mode);
      if (button.getAttribute('aria-pressed') !== pressed) button.setAttribute('aria-pressed', pressed);
    }

    scheduleTimerTick(remainingMs);
  }

  function resetTimer(mode = timer.mode) {
    settleTimer();
    timer = newTimer(mode);
    syncTimerBell();
    saveTimer();
    updateTimer();
  }

  function openFocusSettings() {
    settleTimer();
    draftFocusMinutes = durationMinutes.focus;
    draftBreakMinutes = durationMinutes.break;
    draftSessionTarget = sessionTarget;
    focusView = 'settings';
    syncSettingsUI();
    updateTimer();
  }

  function closeFocusSettings(commit, forceReset = false) {
    if (commit) {
      const durChanged = draftFocusMinutes !== durationMinutes.focus
        || draftBreakMinutes !== durationMinutes.break;
      const targetChanged = draftSessionTarget !== sessionTarget;
      durationMinutes.focus = draftFocusMinutes;
      durationMinutes.break = draftBreakMinutes;
      sessionTarget = draftSessionTarget;
      if (completedSessions > sessionTarget) completedSessions = sessionTarget;
      ctx.store.writeSaved(ctx.store.STORAGE_KEYS.durations, durationMinutes);
      if (forceReset || (durChanged && !isTimerInProgress())) {
        timer = newTimer(timer.mode);
        syncTimerBell();
      }
      if (forceReset || durChanged || targetChanged) saveTimer();
    } else {
      draftFocusMinutes = durationMinutes.focus;
      draftBreakMinutes = durationMinutes.break;
      draftSessionTarget = sessionTarget;
    }
    focusView = 'timer';
    updateTimer();
  }

  function resetSubView() {
    if (focusView === 'settings') {
      closeFocusSettings(false);
    }
  }

  function stepDraftDuration(mode, delta, button) {
    if (mode === 'focus') {
      draftFocusMinutes = ctx.store.stepDurationMinutes(draftFocusMinutes, delta, 1, durationLimit.focus, 5);
    } else {
      draftBreakMinutes = ctx.store.stepDurationMinutes(draftBreakMinutes, delta, 1, durationLimit.break, 1);
    }
    syncSettingsUI();
    if (button) button.blur();
  }

  function stepDraftSessions(delta, button) {
    draftSessionTarget = Math.max(1, Math.min(12, draftSessionTarget + delta));
    syncSettingsUI();
    if (button) button.blur();
  }

  function init(sharedCtx) {
    ctx = sharedCtx;
    const { byId, store, desktopWindow, dom } = ctx;

    const savedDurations = store.readSaved(store.STORAGE_KEYS.durations);
    durationMinutes = {
      focus: validMinutes(savedDurations?.focus, 'focus') ?? defaultMinutes.focus,
      break: validMinutes(savedDurations?.break, 'break') ?? defaultMinutes.break,
    };

    const savedTimer = store.readSaved(store.STORAGE_KEYS.timer);
    sessionTarget = Number.isInteger(savedTimer?.sessionTarget) && savedTimer.sessionTarget >= 1
      && savedTimer.sessionTarget <= 12 ? savedTimer.sessionTarget : 4;
    completedSessions = Number.isSafeInteger(savedTimer?.completedSessions) && savedTimer.completedSessions >= 0
      ? savedTimer.completedSessions : 0;
    if (completedSessions > sessionTarget) completedSessions = (completedSessions - 1) % sessionTarget + 1;

    draftFocusMinutes = durationMinutes.focus;
    draftBreakMinutes = durationMinutes.break;
    draftSessionTarget = sessionTarget;
    timer = readTimer(savedTimer);

    focusPanel = byId('panel-focus');
    focusTimerLayer = byId('focus-timer-layer');
    focusSettingsLayer = byId('focus-settings-layer');
    focusModeSwitch = byId('focus-mode-switch');
    focusTime = byId('focus-time');
    focusToggle = byId('focus-toggle');
    focusReset = byId('focus-reset');
    focusTask = byId('focus-task');
    focusStatus = byId('focus-status');
    focusProgressFill = byId('focus-progress-fill');
    sessionPipsEl = byId('session-pips');
    focusSessions = byId('focus-sessions');
    focusSettingsBtn = byId('focus-settings-btn');
    focusSettingsCancel = byId('focus-settings-cancel');
    focusSettingsDone = byId('focus-settings-done');
    focusSettingsNote = byId('focus-settings-note');
    focusResetNow = byId('focus-reset-now');
    settingRowFocus = byId('setting-row-focus');
    settingRowBreak = byId('setting-row-break');
    settingRowSessions = byId('setting-row-sessions');
    focusDurDec = byId('focus-dur-dec');
    focusDurInc = byId('focus-dur-inc');
    focusDurVal = byId('focus-dur-val');
    breakDurDec = byId('break-dur-dec');
    breakDurInc = byId('break-dur-inc');
    breakDurVal = byId('break-dur-val');
    sessionDec = byId('session-dec');
    sessionInc = byId('session-inc');
    sessionTargetVal = byId('session-target-val');
    sessionClear = byId('session-clear');
    compactFocus = dom.compactFocus;
    compactFocusProgress = byId('compact-focus-progress');
    compactFocusBreakArc = byId('compact-focus-break-arc');
    modeButtons = [...document.querySelectorAll('#focus-mode-switch [data-mode]')];

    focusSettingsBtn.addEventListener('click', (event) => {
      openFocusSettings();
      if (event.detail > 0) focusSettingsBtn.blur();
    });

    focusSettingsCancel.addEventListener('click', (event) => {
      closeFocusSettings(false);
      if (event.detail > 0) focusSettingsCancel.blur();
    });

    focusSettingsDone.addEventListener('click', (event) => {
      closeFocusSettings(true);
      if (event.detail > 0) focusSettingsDone.blur();
    });

    focusResetNow.addEventListener('click', (event) => {
      closeFocusSettings(true, true);
      if (event.detail > 0) focusResetNow.blur();
    });

    focusTask.addEventListener('click', (event) => {
      ctx.shell.selectTab(byId('tab-todo'), event.detail === 0);
      if (event.detail > 0) focusTask.blur();
    });

    focusDurDec.addEventListener('click', (event) => {
      stepDraftDuration('focus', -(event.shiftKey ? 1 : 5), event.detail > 0 ? focusDurDec : null);
    });
    focusDurInc.addEventListener('click', (event) => {
      stepDraftDuration('focus', event.shiftKey ? 1 : 5, event.detail > 0 ? focusDurInc : null);
    });
    breakDurDec.addEventListener('click', (event) => {
      stepDraftDuration('break', -1, event.detail > 0 ? breakDurDec : null);
    });
    breakDurInc.addEventListener('click', (event) => {
      stepDraftDuration('break', 1, event.detail > 0 ? breakDurInc : null);
    });
    sessionDec.addEventListener('click', (event) => {
      stepDraftSessions(-1, event.detail > 0 ? sessionDec : null);
    });
    sessionInc.addEventListener('click', (event) => {
      stepDraftSessions(1, event.detail > 0 ? sessionInc : null);
    });
    sessionClear.addEventListener('click', (event) => {
      settleTimer();
      if (completedSessions !== 0) {
        completedSessions = 0;
        saveTimer();
        updateTimer();
      }
      if (event.detail > 0) sessionClear.blur();
    });

    settingRowFocus.addEventListener('wheel', (event) => {
      if (focusView !== 'settings') return;
      event.preventDefault();
      const dir = event.deltaY < 0 ? 1 : -1;
      stepDraftDuration('focus', dir * (event.shiftKey ? 1 : 5));
    }, { passive: false });

    settingRowBreak.addEventListener('wheel', (event) => {
      if (focusView !== 'settings') return;
      event.preventDefault();
      stepDraftDuration('break', event.deltaY < 0 ? 1 : -1);
    }, { passive: false });

    settingRowSessions.addEventListener('wheel', (event) => {
      if (focusView !== 'settings') return;
      event.preventDefault();
      stepDraftSessions(event.deltaY < 0 ? 1 : -1);
    }, { passive: false });

    for (const button of modeButtons) {
      button.addEventListener('click', (event) => {
        const targetMode = button.dataset.mode;
        if (timer.mode !== targetMode) {
          resetTimer(targetMode);
        }
        if (event.detail > 0) button.blur();
      });
    }

    focusToggle.addEventListener('click', (event) => {
      const remainingMs = settleTimer();
      if (timer.endsAt !== null) {
        timer.remainingMs = remainingMs;
        timer.endsAt = null;
      } else {
        if (timer.remainingMs === 0) timer = newTimer(timer.mode === 'focus' ? 'break' : 'focus');
        timer.endsAt = Date.now() + timer.remainingMs;
      }
      saveTimer();
      updateTimer();
      syncTimerBell();
      if (event.detail > 0) focusToggle.blur();
    });

    focusReset.addEventListener('click', (event) => {
      resetTimer();
      if (event.detail > 0) focusReset.blur();
    });

    document.addEventListener('keydown', (event) => {
      if (focusView !== 'settings' || !isFocusPanelVisible() || event.isComposing) return;
      if (event.key === 'Enter' && !event.target?.closest?.('button')) {
        event.preventDefault();
        closeFocusSettings(true);
      }
    });

    if (timer.endsAt !== null) {
      desktopWindow.scheduleTimer?.(timer.endsAt);
      syncTimerBell();
    }
    desktopWindow.onTimerFire?.((info) => updateTimer(Boolean(info?.alarmPlayed)));
  }

  window.Island = window.Island || {};
  window.Island.focus = {
    init,
    updateTimer,
    closeFocusSettings,
    isSettingsOpen,
    resetSubView,
    playTimerBell,
  };
})();
