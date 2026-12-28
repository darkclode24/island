const day = 24 * 60 * 60 * 1000;

function createUpdates({ updater, portable, settings, saveSettings, notify, openRelease }) {
  // The two editions share a profile. Checking for portable releases doesn't opt in to installation.
  const dailyKey = portable ? 'checkPortableDaily' : 'autoUpdateDaily';
  let state = { phase: 'idle', portable };
  let timer;
  let stopped = false;
  let busy = false;

  updater.autoDownload = false;
  updater.allowPrerelease = false;
  updater.disableWebInstaller = true;
  updater.autoInstallOnAppQuit = false;

  function show(phase, version, percent) {
    if (stopped) return;
    state = { phase, portable, version, percent };
    notify();
  }

  updater.on('download-progress', ({ percent }) => {
    const value = Math.round(percent);
    if (state.phase === 'downloading' && value !== state.percent) {
      show('downloading', state.version, value);
    }
  });
  updater.on('error', () => {
    if (state.phase === 'installing') show('error');
  });

  function schedule() {
    clearTimeout(timer);
    if (stopped || busy || !settings[dailyKey] || ['ready', 'installing'].includes(state.phase)) return;
    const elapsed = Date.now() - settings.lastUpdateCheck;
    const delay = elapsed >= 0 && elapsed < day ? day - elapsed : 0;
    timer = setTimeout(() => run('check', true), delay);
  }

  async function download(automatic) {
    const { version } = state;
    show('downloading', version);
    // A manual download waits for an explicit restart. Daily updates install on quit.
    updater.autoInstallOnAppQuit = automatic;
    await updater.downloadUpdate();
    show('ready', version);
  }

  async function run(action, automatic = false) {
    if (busy || stopped || (automatic && !settings[dailyKey])) return;
    busy = true;
    try {
      if (action === 'check' && !['ready', 'installing'].includes(state.phase)) {
        show('checking');
        const result = await updater.checkForUpdates();
        if (stopped) return;
        if (!result) throw new Error('Update checks unavailable');
        if (!result.isUpdateAvailable) {
          show('current');
        } else {
          show('available', result.updateInfo.version);
          if (!portable && settings[dailyKey]) await download(true);
        }
      } else if (action === 'download' && state.phase === 'available' && !portable) {
        await download(false);
      } else if (action === 'release' && state.phase === 'available' && portable) {
        await openRelease('https://github.com/darkclode24/island/releases/latest');
      } else if (action === 'restart' && state.phase === 'ready' && !portable) {
        show('installing');
        updater.quitAndInstall(true, true);
      }
    } catch {
      show('error');
    } finally {
      busy = false;
      if (!stopped && settings[dailyKey] && action === 'check') {
        settings.lastUpdateCheck = Date.now();
        saveSettings();
      }
      schedule();
    }
  }

  return {
    getState: () => ({ ...state, daily: settings[dailyKey], installOnQuit: updater.autoInstallOnAppQuit }),
    run,
    schedule,
    setDaily(enabled) {
      settings[dailyKey] = enabled;
      if (!enabled) updater.autoInstallOnAppQuit = false;
      saveSettings();
      schedule();
    },
    stop() {
      stopped = true;
      clearTimeout(timer);
    },
  };
}

module.exports = { createUpdates };
