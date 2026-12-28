const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const test = require('node:test');
const { createUpdates } = require('../src/updates.cjs');

function setup(t, portable = false) {
  const calls = [];
  const settings = { autoUpdateDaily: false, lastUpdateCheck: 0 };
  const updater = Object.assign(new EventEmitter(), {
    async checkForUpdates() {
      calls.push('check');
      return { isUpdateAvailable: true, updateInfo: { version: '1.3.0' } };
    },
    async downloadUpdate() {
      calls.push('download');
      this.emit('download-progress', { percent: 30 });
    },
    quitAndInstall(silent, restart) { calls.push(['install', silent, restart]); },
  });
  const states = [];
  const updates = createUpdates({
    updater, settings, portable,
    saveSettings() {},
    notify: () => states.push(updates.getState()),
    openRelease: (url) => calls.push(url),
  });
  t.after(() => updates.stop());
  return { calls, updater, settings, states, updates };
}

test('manual check, download and explicit restart are separate actions', async (t) => {
  const { calls, updater, states, updates } = setup(t);
  assert.equal(updater.autoDownload, false);
  await updates.run('restart');
  await updates.run('download');
  await Promise.all([updates.run('check'), updates.run('check')]);
  assert.deepEqual(calls, ['check']);
  assert.equal(updates.getState().version, '1.3.0');
  await updates.run('download');
  assert.equal(states.at(-2).percent, 30);
  assert.equal(updates.getState().phase, 'ready');
  assert.equal(updater.autoInstallOnAppQuit, false);
  await updates.run('restart');
  assert.deepEqual(calls, ['check', 'download', ['install', true, true]]);
});

test('daily checks respect the saved time across restarts and stop when disabled', async (t) => {
  const day = 86400000;
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: day * 10 });
  const { calls, updater, updates, settings } = setup(t);
  updater.checkForUpdates = async () => {
    calls.push('check');
    return { isUpdateAvailable: false };
  };
  updates.schedule();
  t.mock.timers.tick(day);
  assert.deepEqual(calls, []);
  settings.lastUpdateCheck = Date.now() - day + 500;
  updates.setDaily(true);
  updates.schedule();
  t.mock.timers.tick(499);
  assert.deepEqual(calls, []);
  t.mock.timers.tick(1);
  await Promise.resolve();
  assert.equal(updates.getState().phase, 'current');
  assert.equal(settings.lastUpdateCheck, Date.now());
  t.mock.timers.tick(day);
  await Promise.resolve();
  updates.setDaily(false);
  t.mock.timers.tick(day);
  assert.deepEqual(calls, ['check', 'check']);
});

test('automatic downloads install on quit unless the user opts out', async (t) => {
  const { updates, updater, calls } = setup(t);
  updates.setDaily(true);
  await updates.run('check', true);
  assert.deepEqual(calls, ['check', 'download']);
  assert.equal(updater.autoInstallOnAppQuit, true);
  updates.setDaily(false);
  assert.equal(updater.autoInstallOnAppQuit, false);
});

test('portable checks can open GitHub but never install Setup', async (t) => {
  const { calls, updates, settings } = setup(t, true);
  updates.setDaily(true);
  assert.equal(settings.autoUpdateDaily, false);
  assert.equal(settings.checkPortableDaily, true);
  await updates.run('check', true);
  await updates.run('download');
  await updates.run('restart');
  await updates.run('release');
  assert.deepEqual(calls, ['check', 'https://github.com/darkclode24/island/releases/latest']);
});

test('failed checks and downloads can be retried', async (t) => {
  const { updates, updater } = setup(t);
  const check = updater.checkForUpdates;
  updater.checkForUpdates = async () => { throw new Error('offline'); };
  await updates.run('check');
  assert.equal(updates.getState().phase, 'error');
  updater.checkForUpdates = check;
  await updates.run('check');
  updater.downloadUpdate = async () => { throw new Error('interrupted'); };
  await updates.run('download');
  assert.equal(updates.getState().phase, 'error');
  await updates.run('check');
  assert.equal(updates.getState().phase, 'available');
});
