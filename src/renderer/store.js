(() => {
  'use strict';

  const STORAGE_KEYS = {
    calendar: 'island.calendar.events',
    timer: 'island.timer',
    durations: 'island.timer.durations',
    todos: 'island.todos',
  };

  const DATE_KEY_RE = /^\d{4}-\d{2}-\d{2}$/;
  const TIME_24_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
  const TIME_ONLY_RE = /^\s*(?:(\d{1,2}):([0-5]\d)(?:\s*(am|pm))?|(\d{1,2})\s*(am|pm))\s*$/i;
  const LEADING_TIME_RE = /^(\s*)(?:(\d{1,2}):([0-5]\d)(?:\s*(am|pm))?|(\d{1,2})\s*(am|pm))\s+(.*)$/i;

  const timeFormatters = new Map();

  function padTime(number) {
    return String(number).padStart(2, '0');
  }

  function durationText(seconds) {
    const wholeSeconds = Math.max(0, Math.floor(seconds || 0));
    return `${Math.floor(wholeSeconds / 60)}:${padTime(wholeSeconds % 60)}`;
  }

  function formatDuration(seconds) {
    if (typeof seconds !== 'number' || !Number.isFinite(seconds) || seconds <= 0) {
      return '0:00';
    }
    const wholeSeconds = Math.floor(seconds);
    const hours = Math.floor(wholeSeconds / 3600);
    const minutes = Math.floor((wholeSeconds % 3600) / 60);
    const secs = wholeSeconds % 60;
    if (hours > 0) {
      return `${hours}:${padTime(minutes)}:${padTime(secs)}`;
    }
    return `${minutes}:${padTime(secs)}`;
  }

  function stepDurationMinutes(current, delta, min = 1, max = 90, step = 5) {
    const cur = Number.isFinite(current) ? Math.round(current) : min;
    const d = Number.isFinite(delta) ? Math.trunc(delta) : 0;
    const lo = Number.isFinite(min) ? Math.round(min) : 1;
    const hi = Math.max(lo, Number.isFinite(max) ? Math.round(max) : 90);
    const s = Number.isFinite(step) && step > 0 ? Math.round(step) : 5;
    if (d === 0) return Math.max(lo, Math.min(hi, cur));
    let next;
    if (Math.abs(d) < s) {
      next = cur + d;
    } else if (d > 0) {
      const snapped = Math.floor(cur / s) * s + s;
      const extra = Math.max(0, Math.round(d / s) - 1) * s;
      next = snapped + extra;
    } else {
      const snapped = Math.ceil(cur / s) * s - s;
      const extra = Math.max(0, Math.round(-d / s) - 1) * s;
      next = snapped - extra;
    }
    return Math.max(lo, Math.min(hi, next));
  }

  function dateKey(date) {
    return `${String(date.getFullYear()).padStart(4, '0')}-${padTime(date.getMonth() + 1)}-${padTime(date.getDate())}`;
  }

  function localDate(year, month, day) {
    const date = new Date(0);
    date.setHours(12, 0, 0, 0);
    date.setFullYear(year, month, day);
    return date;
  }

  function keyDate(key) {
    const [year, month, day] = key.split('-').map(Number);
    return localDate(year, month - 1, day);
  }

  function monthStart(date, offset = 0) {
    return localDate(date.getFullYear(), date.getMonth() + offset, 1);
  }

  function to24Hour(hourStr, minStr, meridiem) {
    const hour = Number(hourStr);
    const minute = minStr === undefined ? 0 : Number(minStr);
    if (!Number.isInteger(hour) || !Number.isInteger(minute) || minute < 0 || minute > 59) {
      return null;
    }
    let h24 = hour;
    if (meridiem) {
      if (hour < 1 || hour > 12) return null;
      const lower = meridiem.toLowerCase();
      if (lower === 'am') {
        h24 = hour === 12 ? 0 : hour;
      } else if (lower === 'pm') {
        h24 = hour === 12 ? 12 : hour + 12;
      } else {
        return null;
      }
    } else if (hour < 0 || hour > 23) {
      return null;
    }
    return `${padTime(h24)}:${padTime(minute)}`;
  }

  function normalizeTimeString(value) {
    if (typeof value !== 'string') return null;
    const match = value.match(TIME_ONLY_RE);
    if (!match) return null;
    const hourStr = match[1] ?? match[4];
    const minStr = match[1] !== undefined ? match[2] : undefined;
    const meridiem = match[3] ?? match[5];
    return to24Hour(hourStr, minStr, meridiem);
  }

  function extractLeadingTime(rawInput) {
    if (typeof rawInput !== 'string') return null;
    const match = rawInput.match(LEADING_TIME_RE);
    if (!match) return null;
    const hourStr = match[2] ?? match[5];
    const minStr = match[2] !== undefined ? match[3] : undefined;
    const meridiem = match[4] ?? match[6];
    const time = to24Hour(hourStr, minStr, meridiem);
    if (!time) return null;
    const rest = match[7];
    return {
      time,
      rest,
      prefixLength: rawInput.length - rest.length,
    };
  }

  function parseEventInput(rawText) {
    const trimmed = String(rawText ?? '').trim();
    if (!trimmed) return { time: null, title: '' };
    const extracted = extractLeadingTime(trimmed);
    if (extracted) {
      const title = extracted.rest.trim();
      if (title) return { time: extracted.time, title };
    }
    return { time: null, title: trimmed };
  }

  function getTimeFormatter(timeFormat = 'system') {
    const key = timeFormat === '12h' || timeFormat === '24h' ? timeFormat : 'system';
    let formatter = timeFormatters.get(key);
    if (!formatter) {
      const hour12 = key === '12h' ? true : key === '24h' ? false : undefined;
      formatter = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit', hour12 });
      timeFormatters.set(key, formatter);
    }
    return formatter;
  }

  function formatTime(hours, minutes, timeFormat = 'system') {
    const h = Number(hours);
    const m = Number(minutes);
    if (!Number.isInteger(h) || !Number.isInteger(m) || h < 0 || h > 23 || m < 0 || m > 59) {
      return '';
    }
    const sample = new Date(2000, 0, 1, h, m, 0, 0);
    return getTimeFormatter(timeFormat).format(sample);
  }

  function formatTimeString(hhmm, timeFormat = 'system') {
    if (typeof hhmm !== 'string') return '';
    const match = hhmm.trim().match(/^(\d{1,2}):([0-5]\d)$/);
    if (!match) return '';
    const hours = Number(match[1]);
    const minutes = Number(match[2]);
    if (hours < 0 || hours > 23) return '';
    return formatTime(hours, minutes, timeFormat);
  }

  function generateEventId() {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
      return crypto.randomUUID();
    }
    return `evt_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
  }

  function normalizeCalendarItem(item, fallbackDate) {
    if (typeof item === 'string') {
      if (!fallbackDate || !DATE_KEY_RE.test(fallbackDate)) return null;
      const parsed = parseEventInput(item);
      if (!parsed.title) return null;
      return {
        id: generateEventId(),
        date: fallbackDate,
        time: parsed.time,
        title: parsed.title,
        done: false,
      };
    }
    if (!item || typeof item !== 'object') return null;

    const date = typeof item.date === 'string' && DATE_KEY_RE.test(item.date)
      ? item.date
      : (typeof fallbackDate === 'string' && DATE_KEY_RE.test(fallbackDate) ? fallbackDate : null);
    if (!date) return null;

    const id = typeof item.id === 'string' && item.id.trim() ? item.id.trim() : generateEventId();
    const done = Boolean(item.done ?? item.archived);

    let time = null;
    let title = '';
    if (typeof item.title === 'string') {
      if (item.time !== undefined) {
        title = item.title.trim();
        time = item.time === null || item.time === '' ? null : normalizeTimeString(String(item.time));
      } else {
        const parsed = parseEventInput(item.title);
        time = parsed.time;
        title = parsed.title;
      }
    } else if (typeof item.text === 'string') {
      const parsed = parseEventInput(item.text);
      time = parsed.time;
      title = parsed.title;
    }

    if (!title) return null;
    return { id, date, time, title, done };
  }

  function migrateCalendarEvents(raw) {
    if (!raw || typeof raw !== 'object') return [];
    const migrated = [];
    if (Array.isArray(raw)) {
      for (const item of raw) {
        const normalized = normalizeCalendarItem(item);
        if (normalized) migrated.push(normalized);
      }
      return migrated;
    }
    for (const [key, value] of Object.entries(raw)) {
      if (!DATE_KEY_RE.test(key) || !Array.isArray(value)) continue;
      for (const item of value) {
        const normalized = normalizeCalendarItem(item, key);
        if (normalized) migrated.push(normalized);
      }
    }
    return migrated;
  }

  function isMigratedCalendarArray(raw) {
    if (!Array.isArray(raw)) return false;
    return raw.every((item) => (
      item
      && typeof item === 'object'
      && typeof item.id === 'string' && item.id.trim().length > 0
      && typeof item.date === 'string' && DATE_KEY_RE.test(item.date)
      && (item.time === null || (typeof item.time === 'string' && TIME_24_RE.test(item.time)))
      && typeof item.title === 'string' && item.title.trim().length > 0
      && typeof item.done === 'boolean'
      && !Object.hasOwn(item, 'text')
      && !Object.hasOwn(item, 'archived')
    ));
  }

  function migrateTodos(raw) {
    if (!Array.isArray(raw)) return [];
    let foundActiveTask = false;
    return raw
      .filter((task) => task && typeof task.text === 'string' && typeof task.done === 'boolean')
      .map((task) => {
        const active = !task.done && Boolean(task.active) && !foundActiveTask;
        if (active) foundActiveTask = true;
        return { text: task.text, done: task.done, active };
      });
  }

  function readSaved(key) {
    if (typeof localStorage === 'undefined') return null;
    try {
      return JSON.parse(localStorage.getItem(key));
    } catch {
      return null;
    }
  }

  function writeSaved(key, value) {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(key, JSON.stringify(value));
  }

  function loadCalendarEvents() {
    const raw = readSaved(STORAGE_KEYS.calendar);
    const events = migrateCalendarEvents(raw);
    if (raw !== null && !isMigratedCalendarArray(raw)) {
      writeSaved(STORAGE_KEYS.calendar, events);
    }
    return events;
  }

  function saveCalendarEvents(events) {
    writeSaved(STORAGE_KEYS.calendar, events);
  }

  function loadTodos() {
    return migrateTodos(readSaved(STORAGE_KEYS.todos));
  }

  function saveTodos(tasks) {
    writeSaved(STORAGE_KEYS.todos, tasks);
  }

  const api = {
    STORAGE_KEYS,
    padTime,
    durationText,
    formatDuration,
    stepDurationMinutes,
    dateKey,
    localDate,
    keyDate,
    monthStart,
    normalizeTimeString,
    extractLeadingTime,
    parseEventInput,
    formatTime,
    formatTimeString,
    generateEventId,
    migrateCalendarEvents,
    isMigratedCalendarArray,
    migrateTodos,
    readSaved,
    writeSaved,
    loadCalendarEvents,
    saveCalendarEvents,
    loadTodos,
    saveTodos,
  };

  if (typeof window !== 'undefined') {
    window.Island = window.Island || {};
    window.Island.store = api;
  }

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
})();
