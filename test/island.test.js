'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const store = require('../src/renderer/store.js');

const ROOT_DIR = path.resolve(__dirname, '..');
const SRC_DIR = path.join(ROOT_DIR, 'src');

function listFiles(dir) {
  const results = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...listFiles(full));
    } else {
      results.push(full);
    }
  }
  return results;
}

test('migrateCalendarEvents handles legacy maps, arrays, time extraction, archived -> done, and is idempotent', () => {
  const legacyMap = {
    '2026-09-14': [
      '14:30 Standup',
      { text: '9:00am Planning', archived: true },
      'Untimed focus block',
    ],
    'invalid-date': ['10:00 Ignored'],
  };

  const fromMap = store.migrateCalendarEvents(legacyMap);
  assert.equal(fromMap.length, 3);
  assert.deepEqual(
    fromMap.map(({ date, time, title, done }) => ({ date, time, title, done })),
    [
      { date: '2026-09-14', time: '14:30', title: 'Standup', done: false },
      { date: '2026-09-14', time: '09:00', title: 'Planning', done: true },
      { date: '2026-09-14', time: null, title: 'Untimed focus block', done: false },
    ],
  );
  for (const item of fromMap) {
    assert.equal(typeof item.id, 'string');
    assert.ok(item.id.length > 0);
  }
  assert.equal(store.isMigratedCalendarArray(fromMap), true);

  // Idempotency: re-migrating already-migrated array preserves every field including id.
  const secondPass = store.migrateCalendarEvents(fromMap);
  assert.deepEqual(secondPass, fromMap);

  const legacyArray = [
    { id: 'evt-1', date: '2026-09-15', text: '14:30 Standup', archived: true },
    { date: '2026-09-16', title: 'Design review', time: '2:30pm', archived: false },
    { date: '2026-09-17', title: '16:00 Sync' },
    { date: 'bad', title: 'Skipped' },
  ];
  const fromArray = store.migrateCalendarEvents(legacyArray);
  assert.equal(fromArray.length, 3);
  assert.equal(fromArray[0].id, 'evt-1');
  assert.equal(fromArray[0].done, true);
  assert.equal(fromArray[0].time, '14:30');
  assert.equal(fromArray[0].title, 'Standup');
  assert.equal('archived' in fromArray[0], false);
  assert.equal('text' in fromArray[0], false);

  assert.equal(fromArray[1].time, '14:30');
  assert.equal(fromArray[1].title, 'Design review');
  assert.equal(fromArray[1].done, false);

  assert.equal(fromArray[2].time, '16:00');
  assert.equal(fromArray[2].title, 'Sync');
  assert.equal(store.isMigratedCalendarArray(fromArray), true);
  assert.deepEqual(store.migrateCalendarEvents(fromArray), fromArray);
});

test('parseEventInput parses 24h, 12h, and untimed inputs', () => {
  assert.deepEqual(store.parseEventInput('9:30 Coffee'), { time: '09:30', title: 'Coffee' });
  assert.deepEqual(store.parseEventInput('14:30 Standup'), { time: '14:30', title: 'Standup' });
  assert.deepEqual(store.parseEventInput('2:30pm Demo'), { time: '14:30', title: 'Demo' });
  assert.deepEqual(store.parseEventInput('2pm Review'), { time: '14:00', title: 'Review' });
  assert.deepEqual(store.parseEventInput('12am Midnight deploy'), { time: '00:00', title: 'Midnight deploy' });
  assert.deepEqual(store.parseEventInput('12pm Lunch'), { time: '12:00', title: 'Lunch' });
  assert.deepEqual(store.parseEventInput('Write release notes'), { time: null, title: 'Write release notes' });
  assert.deepEqual(store.parseEventInput('14:30'), { time: null, title: '14:30' });
  assert.deepEqual(store.parseEventInput('   '), { time: null, title: '' });
});

test('formatTime and formatTimeString respect 12h, 24h, and system formats', () => {
  const expected12 = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit', hour12: true })
    .format(new Date(2000, 0, 1, 14, 30, 0, 0));
  const expected24 = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit', hour12: false })
    .format(new Date(2000, 0, 1, 14, 30, 0, 0));
  const expectedSystem = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' })
    .format(new Date(2000, 0, 1, 14, 30, 0, 0));

  assert.equal(store.formatTime(14, 30, '12h'), expected12);
  assert.equal(store.formatTimeString('14:30', '12h'), expected12);
  assert.match(store.formatTimeString('14:30', '12h'), /2:30/);
  assert.match(store.formatTimeString('00:05', '12h'), /12:05/);

  assert.equal(store.formatTime(14, 30, '24h'), expected24);
  assert.equal(store.formatTimeString('14:30', '24h'), expected24);
  assert.match(store.formatTimeString('14:30', '24h'), /14:30/);

  assert.equal(store.formatTime(14, 30, 'system'), expectedSystem);
  assert.equal(store.formatTimeString('14:30', 'system'), expectedSystem);

  assert.equal(store.formatTime(25, 0, '24h'), '');
  assert.equal(store.formatTimeString('invalid', '12h'), '');
});

test('stepDurationMinutes snaps onto 5-minute grid and clamps to bounds', () => {
  // 5 -> 1 -> 5 -> 10
  assert.equal(store.stepDurationMinutes(5, -5, 1, 120, 5), 1);
  assert.equal(store.stepDurationMinutes(1, 5, 1, 120, 5), 5);
  assert.equal(store.stepDurationMinutes(5, 5, 1, 120, 5), 10);

  // 6 -> 5 -> 1
  assert.equal(store.stepDurationMinutes(6, -5, 1, 120, 5), 5);
  assert.equal(store.stepDurationMinutes(5, -5, 1, 120, 5), 1);

  // Fine steps and bounds
  assert.equal(store.stepDurationMinutes(5, 1, 1, 120, 5), 6);
  assert.equal(store.stepDurationMinutes(1, -5, 1, 120, 5), 1);
  assert.equal(store.stepDurationMinutes(120, 5, 1, 120, 5), 120);
  assert.equal(store.stepDurationMinutes(118, 5, 1, 120, 5), 120);
});

test('formatDuration formats zero, sub-hour, multi-hour, negative, and NaN inputs', () => {
  assert.equal(store.formatDuration(0), '0:00');
  assert.equal(store.formatDuration(84), '1:24');
  assert.equal(store.formatDuration(3661), '1:01:01');
  assert.equal(store.formatDuration(-15), '0:00');
  assert.equal(store.formatDuration(Number.NaN), '0:00');
});

test('styles.css and settings.css contain zero hardcoded hex or rgb/rgba color literals', () => {
  const colorLiteralRe = /#[0-9a-fA-F]{3,8}\b|\brgba?\s*\(/g;
  for (const rel of ['src/styles.css', 'src/settings.css']) {
    const content = fs.readFileSync(path.join(ROOT_DIR, rel), 'utf8');
    const matches = content.match(colorLiteralRe) ?? [];
    assert.deepEqual(matches, [], `${rel} should have no hardcoded color literals, found: ${matches.join(', ')}`);
  }
});

test('src/ contains zero deprecated references', () => {
  const forbidden = ['smooth-caret', 'calendar-overlay', 'calendar-popup', '#64d2ff', 'backdrop-filter'];
  const files = listFiles(SRC_DIR).filter((file) => /\.(html|css|js|cjs|mjs)$/i.test(file));
  assert.ok(files.length > 0);
  for (const file of files) {
    const content = fs.readFileSync(file, 'utf8');
    for (const token of forbidden) {
      assert.equal(
        content.includes(token),
        false,
        `Found forbidden reference "${token}" in ${path.relative(ROOT_DIR, file)}`,
      );
    }
  }
});

test('index.html and settings.html link tokens.css, avoid inline style attributes, and all local assets exist', () => {
  const assetRe = /<(?:script|link)\b[^>]*\b(?:src|href)="([^"]+)"/gi;
  const inlineStyleRe = /\sstyle\s*=/i;
  for (const htmlRel of ['src/index.html', 'src/settings.html']) {
    const htmlPath = path.join(ROOT_DIR, htmlRel);
    const htmlDir = path.dirname(htmlPath);
    const html = fs.readFileSync(htmlPath, 'utf8');
    assert.equal(inlineStyleRe.test(html), false, `${htmlRel} must not use inline style="..." attributes under CSP`);
    const assets = [...html.matchAll(assetRe)].map((m) => m[1]);
    assert.ok(assets.includes('tokens.css'), `${htmlRel} must link tokens.css`);
    for (const asset of assets) {
      if (/^(?:https?:|data:)/i.test(asset)) continue;
      const resolved = path.resolve(htmlDir, asset);
      assert.equal(
        fs.existsSync(resolved),
        true,
        `Missing asset "${asset}" referenced from ${htmlRel} (expected at ${resolved})`,
      );
    }
  }
});

test('DESIGN.md exists and documents Island v2 specification', () => {
  const designPath = path.join(ROOT_DIR, 'DESIGN.md');
  assert.equal(fs.existsSync(designPath), true, 'DESIGN.md must exist');
  const design = fs.readFileSync(designPath, 'utf8');
  assert.match(design, /\b360(?:px)?\b/);
  assert.match(design, /\b272(?:px)?\b/);
  assert.match(design, /Ctrl\+Shift\+Space/);
});
