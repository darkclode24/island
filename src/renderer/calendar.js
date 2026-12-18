(() => {
  'use strict';

  let ctx;
  let calendarEvents = [];

  let calendarPanel;
  let calendarMonthLayer;
  let calendarPickerLayer;
  let calendarDayLayer;
  let calendarMonthButton;
  let calendarTodayButton;
  let previousMonthButton;
  let nextMonthButton;
  let pickerBackButton;
  let previousYearButton;
  let nextYearButton;
  let pickerYearLabel;
  let dayBackButton;
  let dayEventCount;
  let calendarWeekdays;
  let calendarDays;
  let calendarPicker;
  let selectedDate;
  let eventForm;
  let eventInput;
  let eventTimePill;
  let eventTimeSep;
  let eventScroll;
  let eventEmpty;
  let eventList;
  let addEventButton;
  let monthlyHeading;
  let monthlyCount;
  let monthlyScroll;
  let monthlyList;
  let monthlyArchive;
  let monthlyArchiveToggle;
  let monthlyArchiveLabel;
  let monthlyArchivedList;
  let compactTime;
  let compactTimeText;
  let compactTimeDot;

  const monthFormat = new Intl.DateTimeFormat(undefined, { month: 'short', year: 'numeric' });
  const monthLongFormat = new Intl.DateTimeFormat(undefined, { month: 'long', year: 'numeric' });
  const monthNameFormat = new Intl.DateTimeFormat(undefined, { month: 'long' });
  const shortMonthFormat = new Intl.DateTimeFormat(undefined, { month: 'short' });
  const dateFormat = new Intl.DateTimeFormat(undefined, { dateStyle: 'full' });
  const dayFormat = new Intl.DateTimeFormat(undefined, { weekday: 'short', month: 'short', day: 'numeric' });
  const monthDayFormat = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' });
  const weekdayFormat = new Intl.DateTimeFormat(undefined, { weekday: 'short' });
  const firstWeekday = (new Intl.Locale(weekdayFormat.resolvedOptions().locale).getWeekInfo?.().firstDay ?? 1) % 7;

  let eventTime = null;
  let todayKey;
  let viewMonth;
  let pickerYear;
  let activeSubView = 'month';
  let selectedDay = null;
  let monthHasEvents = false;
  let archivedExpanded = false;
  let archivedEvents = [];
  let renderedMonth;
  let addEventMotion;

  function dayEntries(date) {
    return calendarEvents
      .filter((entry) => entry.date === date)
      .sort((a, b) => (a.time ?? '24:00').localeCompare(b.time ?? '24:00'));
  }

  function isEntrySoon(entry, now = new Date()) {
    if (!entry || entry.done || !entry.time) return false;
    const nowMin = Math.floor(now.getTime() / 60000) * 60000;
    const [y, m, d] = entry.date.split('-').map(Number);
    const [h, min] = entry.time.split(':').map(Number);
    const startMs = new Date(y, m - 1, d, h, min).getTime();
    const diffMs = startMs - nowMin;
    return diffMs >= 0 && diffMs <= 15 * 60000;
  }

  function updateReminder(now) {
    const { store, state, dom } = ctx;
    const { compactEvent, compactEventTime, compactEventTitle } = dom;
    const nowMin = Math.floor(now.getTime() / 60000) * 60000;
    const upcomingHorizonMs = nowMin + 48 * 3600000;
    let hasUpcoming = false;
    const soonMatches = [];

    // Walk local dates through the 48-hour horizon, including midnight/DST rollover.
    for (let dayOffset = 0; ; dayOffset++) {
      const day = store.localDate(now.getFullYear(), now.getMonth(), now.getDate() + dayOffset);
      if (day.setHours(0, 0, 0, 0) > upcomingHorizonMs) break;
      const key = store.dateKey(day);
      for (const item of dayEntries(key)) {
        if (item.done) continue;
        if (item.time) {
          const [h, m] = item.time.split(':').map(Number);
          const startMs = new Date(day.getFullYear(), day.getMonth(), day.getDate(), h, m).getTime();
          const diffMs = startMs - nowMin;
          if (diffMs >= 0 && diffMs <= 48 * 3600000) hasUpcoming = true;
          if (diffMs >= 0 && diffMs <= 15 * 60000) soonMatches.push({ item, startMs });
        } else {
          hasUpcoming = true;
        }
      }
    }

    soonMatches.sort((a, b) => a.startMs - b.startMs);
    const earliest = soonMatches[0];
    const hasSoon = Boolean(earliest);

    compactTimeDot.hidden = !hasUpcoming;
    const reminderLabel = hasSoon ? 'Event within 15 minutes' : hasUpcoming ? 'Event within 48 hours' : '';
    const clockLabel = reminderLabel ? `${compactTimeText.textContent}, ${reminderLabel}` : '';
    if (compactTime.dataset.label !== clockLabel) {
      compactTime.dataset.label = clockLabel;
    }
    compactTime.toggleAttribute('data-reminder-soon', hasSoon);

    const prevImminent = state.hasImminentEvent;
    state.hasImminentEvent = hasSoon;

    if (earliest) {
      const dueAtSameTime = soonMatches.filter((entry) => entry.startMs === earliest.startMs);
      const next = earliest.item;
      compactEvent.dataset.date = next.date;
      const suffix = dueAtSameTime.length > 1 ? ` +${dueAtSameTime.length - 1}` : '';
      const displayTime = store.formatTimeString(next.time, state.timeFormat);
      compactEventTime.textContent = displayTime;
      compactEventTitle.textContent = `${next.title}${suffix}`;
      compactEvent.dataset.label = `${displayTime} ${next.title}${suffix}`;
    } else {
      delete compactEvent.dataset.date;
      compactEvent.dataset.label = '';
    }

    ctx.compact.updateCompactDetails();
    if (prevImminent !== hasSoon) ctx.shell.syncTabDots();
  }

  function setCalendarLayer(view) {
    activeSubView = view;
    calendarMonthLayer.dataset.state = view === 'month' ? 'active' : 'left';
    calendarPickerLayer.dataset.state = view === 'picker' ? 'active' : 'right';
    calendarDayLayer.dataset.state = view === 'day' ? 'active' : 'right';
    calendarMonthLayer.inert = view !== 'month';
    calendarPickerLayer.inert = view !== 'picker';
    calendarDayLayer.inert = view !== 'day';
    calendarMonthButton.setAttribute('aria-expanded', String(view === 'picker'));
  }

  function markCalendarDates(newEventDate) {
    const { store } = ctx;
    const now = new Date();
    const statsByDate = new Map();
    for (const entry of calendarEvents) {
      let stat = statsByDate.get(entry.date);
      if (!stat) {
        stat = { count: 0, allDone: true, soon: false };
        statsByDate.set(entry.date, stat);
      }
      stat.count += 1;
      if (!entry.done) {
        stat.allDone = false;
        if (isEntrySoon(entry, now)) stat.soon = true;
      }
    }

    const dayButtons = [...calendarDays.children].filter((button) => Boolean(button.dataset.date));
    const preferredKey = selectedDay ?? (calendarDays.contains(document.activeElement)
      ? document.activeElement.dataset.date : todayKey);
    const tabStop = dayButtons.find((button) => button.dataset.date === preferredKey) ?? dayButtons[0];
    for (const button of dayButtons) {
      const { date: key } = button.dataset;
      const stat = statsByDate.get(key);
      const count = stat?.count ?? 0;
      button.tabIndex = button === tabStop ? 0 : -1;
      button.toggleAttribute('data-events', count > 0);
      button.toggleAttribute('data-archived', count > 0 && Boolean(stat?.allDone));
      button.toggleAttribute('data-soon', Boolean(stat?.soon));
      if (key === newEventDate) button.setAttribute('data-dot-pop', '');
      if (!count) button.removeAttribute('data-dot-pop');
      button.setAttribute('aria-pressed', key === selectedDay);
      if (key === todayKey) button.setAttribute('aria-current', 'date');
      else button.removeAttribute('aria-current');
      const label = dateFormat.format(store.keyDate(key));
      button.setAttribute('aria-label', count ? `${label}, ${count} ${count === 1 ? 'event' : 'events'}` : label);
    }
  }

  function renderCalendar() {
    const { store } = ctx;
    const now = new Date();
    const year = viewMonth.getFullYear();
    const month = viewMonth.getMonth();
    const offset = (viewMonth.getDay() - firstWeekday + 7) % 7;
    const daysInMonth = store.localDate(year, month + 1, 0).getDate();
    const prevMonthDays = store.localDate(year, month, 0).getDate();
    const buttons = [];

    calendarMonthButton.textContent = monthFormat.format(viewMonth);
    calendarTodayButton.hidden = year === now.getFullYear() && month === now.getMonth();

    for (let i = 0; i < 42; i++) {
      const button = document.createElement('button');
      button.type = 'button';
      if (i < offset) {
        button.className = 'calendar-day muted';
        button.disabled = true;
        button.tabIndex = -1;
        button.setAttribute('aria-hidden', 'true');
        button.textContent = String(prevMonthDays - offset + i + 1);
      } else if (i >= offset + daysInMonth) {
        button.className = 'calendar-day muted';
        button.disabled = true;
        button.tabIndex = -1;
        button.setAttribute('aria-hidden', 'true');
        button.textContent = String(i - offset - daysInMonth + 1);
      } else {
        const day = i - offset + 1;
        const date = store.localDate(year, month, day);
        button.className = 'calendar-day';
        button.dataset.date = store.dateKey(date);
        button.textContent = String(day);
      }
      buttons.push(button);
    }
    calendarDays.replaceChildren(...buttons);
    markCalendarDates();
    renderMonthlyEvents(undefined, true);
    ctx.shell.sendPointerRegion();
  }

  function updateMonthlyVisibility() {
    const { dom, state } = ctx;
    const visible = state.wantsExpanded && dom.island.dataset.panel === 'panel-calendar' && monthHasEvents;
    dom.monthlyWindow.toggleAttribute('data-visible', visible);
    dom.monthlyWindow.inert = !visible;
    ctx.shell.sendPointerRegion();
  }

  function deleteEventWithUndo(entry) {
    const index = calendarEvents.indexOf(entry);
    if (index < 0) return;
    calendarEvents.splice(index, 1);
    saveCalendar();
    const snippet = entry.title.length > 18 ? `${entry.title.slice(0, 18)}...` : entry.title;
    ctx.shell.showUndoToast(calendarPanel, `Deleted "${snippet}"`, () => {
      calendarEvents.splice(Math.min(index, calendarEvents.length), 0, entry);
      saveCalendar({ date: entry.date, id: entry.id });
    }, 3500);
  }

  function createEventRow(entry, options = {}) {
    const { added, editId, showDate = false, scope = 'day', onBeforeDelete } = options;
    const { store, state } = ctx;
    const row = document.createElement('li');
    row.className = `item-row${entry.done ? ' done' : ''}`;
    row.dataset.id = entry.id;
    row.dataset.date = entry.date;
    if (added && (added === entry.id || added?.id === entry.id)) row.classList.add('event-arrival');
    if (entry.done) row.toggleAttribute('data-done', true);

    const checkbox = document.createElement('input');
    checkbox.type = 'checkbox';
    checkbox.checked = entry.done;
    checkbox.setAttribute('aria-label', entry.done ? `Mark ${entry.title} open` : `Mark ${entry.title} done`);
    checkbox.addEventListener('change', () => {
      entry.done = checkbox.checked;
      saveCalendar();
    });

    const main = document.createElement('div');
    main.className = 'item-main';

    if (showDate || entry.time) {
      const meta = document.createElement(entry.time && !showDate ? 'time' : 'span');
      meta.className = 'item-time';
      if (entry.time && !showDate) meta.dateTime = entry.time;
      const parts = [];
      if (showDate) parts.push(monthDayFormat.format(store.keyDate(entry.date)));
      if (entry.time) parts.push(store.formatTimeString(entry.time, state.timeFormat));
      meta.textContent = parts.join(' · ');
      if (isEntrySoon(entry)) meta.toggleAttribute('data-soon', true);
      main.append(meta);
    }

    const title = document.createElement('span');
    title.className = 'item-title';
    const titleText = document.createElement('span');
    titleText.textContent = entry.title;
    title.append(titleText);

    const editValue = entry.time ? `${entry.time} ${entry.title}` : entry.title;
    const edit = ctx.shell.makeEditable(title, editValue, 'Edit event', (text) => {
      const parsed = store.parseEventInput(text);
      if (!parsed.title) return;
      entry.time = parsed.time;
      entry.title = parsed.title;
      saveCalendar();
      const container = scope === 'agenda' ? ctx.dom.monthlyWindow : eventList;
      return container.querySelector(`[data-id="${CSS.escape(entry.id)}"] .editable`);
    });

    main.append(title);

    const actions = document.createElement('div');
    actions.className = 'item-actions';

    const remove = document.createElement('button');
    remove.className = 'icon-button del';
    remove.type = 'button';
    const displayLabel = entry.time
      ? `${store.formatTimeString(entry.time, state.timeFormat)} ${entry.title}`
      : entry.title;
    remove.setAttribute('aria-label', `Remove event ${displayLabel}`);
    const removeIcon = document.createElement('i');
    removeIcon.className = 'icon icon-x';
    removeIcon.setAttribute('aria-hidden', 'true');
    remove.append(removeIcon);
    remove.addEventListener('click', (event) => {
      onBeforeDelete?.(event, row);
      deleteEventWithUndo(entry);
    });

    actions.append(remove);
    row.append(checkbox, main, actions);
    return { row, edit: entry.id === editId ? edit : null };
  }

  function renderMonthlyEvents(added, resetScroll = false) {
    const { store } = ctx;
    const month = store.dateKey(viewMonth).slice(0, 7);
    const changed = renderedMonth !== month;
    if (changed) archivedExpanded = false;
    renderedMonth = month;
    const events = calendarEvents
      .filter((entry) => entry.date.startsWith(`${month}-`))
      .sort((a, b) => a.date.localeCompare(b.date) || (a.time ?? '24:00').localeCompare(b.time ?? '24:00'));

    monthlyHeading.textContent = monthNameFormat.format(viewMonth);

    const previousScroll = changed || resetScroll ? 0 : monthlyScroll.scrollTop;
    archivedEvents = events.filter((item) => item.done);
    monthlyArchivedList.replaceChildren();
    monthHasEvents = events.length > 0;
    if (!monthHasEvents) {
      monthlyCount.textContent = '0 open';
      monthlyList.replaceChildren();
      monthlyArchive.hidden = true;
      updateMonthlyVisibility();
      return;
    }

    const activeEvents = events.filter((item) => !item.done);
    monthlyCount.textContent = activeEvents.length
      ? `${activeEvents.length} open`
      : `${archivedEvents.length} done`;

    const fragment = document.createDocumentFragment();
    let lastDate = '';
    for (const item of activeEvents) {
      if (item.date !== lastDate) {
        lastDate = item.date;
        const groupBtn = document.createElement('button');
        groupBtn.type = 'button';
        groupBtn.className = 'agenda-group';
        const formatted = monthDayFormat.format(store.keyDate(item.date));
        groupBtn.textContent = item.date === todayKey ? `Today · ${formatted}` : formatted;
        groupBtn.addEventListener('click', () => openDayView(item.date));
        fragment.append(groupBtn);
      }
      const { row } = createEventRow(item, {
        added,
        scope: 'agenda',
        onBeforeDelete: (event, rowEl) => {
          if (event.detail !== 0) return;
          const nextRow = rowEl.nextElementSibling ?? rowEl.previousElementSibling;
          const fallback = monthlyArchive.hidden ? calendarMonthButton : monthlyArchiveToggle;
          requestAnimationFrame(() => (nextRow?.querySelector?.('.editable') ?? fallback).focus());
        },
      });
      fragment.append(row);
    }

    monthlyList.replaceChildren(fragment);
    monthlyArchive.hidden = archivedEvents.length === 0;
    monthlyArchiveLabel.textContent = `Done (${archivedEvents.length})`;
    updateMonthlyArchive();
    updateMonthlyVisibility();
    monthlyScroll.scrollTop = previousScroll;
    ctx.shell.updateOverflow(monthlyScroll);
  }

  function updateMonthlyArchive() {
    if (archivedExpanded && !monthlyArchivedList.childElementCount) {
      monthlyArchivedList.replaceChildren(...archivedEvents.map((item) => createEventRow(item, {
        showDate: true,
        scope: 'agenda',
      }).row));
    }
    monthlyArchiveToggle.setAttribute('aria-expanded', String(archivedExpanded));
    monthlyArchivedList.hidden = !archivedExpanded;
  }

  function saveCalendar(added) {
    ctx.store.saveCalendarEvents(calendarEvents);
    updateReminder(new Date());
    markCalendarDates(added?.first ? added.date : undefined);
    renderEvents(added?.id);
    renderMonthlyEvents(added);
  }

  function renderEvents(addedId, editId) {
    if (!selectedDay) return;
    const { store } = ctx;
    const events = dayEntries(selectedDay);
    selectedDate.textContent = dayFormat.format(store.keyDate(selectedDay));
    dayEventCount.textContent = `${events.length} ${events.length === 1 ? 'event' : 'events'}`;
    let startEdit;
    const rows = events.map((entry, position) => {
      const built = createEventRow(entry, {
        added: addedId,
        editId,
        scope: 'day',
        onBeforeDelete: (event) => {
          if (event.detail !== 0) return;
          const remainingCount = dayEntries(selectedDay).length - 1;
          requestAnimationFrame(() => {
            (eventList.children[Math.min(position, remainingCount - 1)]?.querySelector('button') ?? eventInput)
              .focus({ preventScroll: true });
          });
        },
      });
      if (built.edit) startEdit = built.edit;
      return built.row;
    });
    eventList.replaceChildren(...rows);
    eventList.hidden = !rows.length;
    eventEmpty.hidden = rows.length > 0;
    startEdit?.();
    eventList.querySelector('.event-arrival')?.scrollIntoView({ block: 'nearest' });
    ctx.shell.updateOverflow(eventScroll);
  }

  function focusCalendarDay(button) {
    calendarDays.querySelector('[tabindex="0"]')?.setAttribute('tabindex', '-1');
    button.tabIndex = 0;
    button.focus({ preventScroll: true });
  }

  function setEventTime(value) {
    eventTime = value;
    eventTimePill.textContent = value ? ctx.store.formatTimeString(value, ctx.state.timeFormat) : '';
    eventTimePill.hidden = eventTimeSep.hidden = !value;
    eventInput.placeholder = value ? 'Event title...' : '14:30 Standup or add event...';
    eventInput.maxLength = value ? 174 : 180;
    addEventButton.disabled = !eventInput.value.trim();
  }

  function releaseEventTimeToInput() {
    if (!eventTime) return;
    const restored = eventTime;
    setEventTime(null);
    eventInput.value = eventInput.value ? `${restored} ${eventInput.value}` : restored;
    addEventButton.disabled = false;
    eventInput.focus({ preventScroll: true });
    eventInput.setSelectionRange(restored.length, restored.length);
  }

  function updateEventField(event) {
    if (event.isComposing) return;
    const extracted = !eventTime ? ctx.store.extractLeadingTime(eventInput.value) : null;
    if (extracted && eventInput.selectionStart >= extracted.prefixLength) {
      const { selectionStart, selectionEnd, selectionDirection } = eventInput;
      eventInput.value = extracted.rest;
      eventInput.setSelectionRange(
        Math.max(0, selectionStart - extracted.prefixLength),
        Math.max(0, selectionEnd - extracted.prefixLength),
        selectionDirection,
      );
      setEventTime(extracted.time);
    }
    addEventButton.disabled = !eventInput.value.trim();
  }

  function openDayView(key, editId) {
    ctx.shell.cancelLeaveTimeout();
    selectedDay = key;
    eventInput.value = '';
    setEventTime(null);
    markCalendarDates();
    eventScroll.scrollTop = 0;
    renderEvents(undefined, editId);
    setCalendarLayer('day');
    if (editId === undefined) eventInput.focus({ preventScroll: true });
    ctx.shell.sendPointerRegion();
  }

  function closeDayView(restoreFocus = false) {
    if (activeSubView !== 'day') return;
    const opener = selectedDay ? calendarDays.querySelector(`[data-date="${selectedDay}"]`) : null;
    selectedDay = null;
    setCalendarLayer('month');
    markCalendarDates();
    if (restoreFocus && opener) focusCalendarDay(opener);
    ctx.shell.sendPointerRegion();
  }

  function isDayViewOpen() {
    return activeSubView === 'day';
  }

  function renderMonthPicker() {
    const { store } = ctx;
    pickerYearLabel.textContent = String(pickerYear);
    const now = new Date();
    const nowYear = now.getFullYear();
    const nowMonth = now.getMonth();
    const viewYear = viewMonth.getFullYear();
    const viewMonthIndex = viewMonth.getMonth();
    const buttons = [];
    for (let month = 0; month < 12; month++) {
      const button = document.createElement('button');
      button.className = 'calendar-picker-month';
      button.type = 'button';
      button.dataset.month = String(month);
      const label = shortMonthFormat.format(store.localDate(pickerYear, month, 1));
      button.textContent = label;
      button.setAttribute('aria-label', monthLongFormat.format(store.localDate(pickerYear, month, 1)));
      button.setAttribute('aria-pressed', String(pickerYear === viewYear && month === viewMonthIndex));
      if (pickerYear === nowYear && month === nowMonth) button.setAttribute('aria-current', 'date');
      const prefix = `${String(pickerYear).padStart(4, '0')}-${store.padTime(month + 1)}-`;
      if (calendarEvents.some((entry) => entry.date.startsWith(prefix))) button.setAttribute('data-events', '');
      buttons.push(button);
    }
    calendarPicker.replaceChildren(...buttons);
  }

  function openMonthPicker() {
    pickerYear = viewMonth.getFullYear();
    renderMonthPicker();
    setCalendarLayer('picker');
    ctx.shell.sendPointerRegion();
  }

  function closeMonthPicker(focusButton = false) {
    if (activeSubView !== 'picker') return;
    setCalendarLayer('month');
    if (focusButton) calendarMonthButton.focus({ preventScroll: true });
    ctx.shell.sendPointerRegion();
  }

  function isMonthPickerOpen() {
    return activeSubView === 'picker';
  }

  function resetView() {
    if (activeSubView === 'month') return;
    selectedDay = null;
    setCalendarLayer('month');
    markCalendarDates();
    ctx.shell.sendPointerRegion();
  }

  function showMonth(date) {
    viewMonth = ctx.store.monthStart(date);
    selectedDay = null;
    if (activeSubView !== 'month') setCalendarLayer('month');
    renderCalendar();
  }

  function showMonthForDate(key) {
    if (!key) return;
    showMonth(ctx.store.keyDate(key));
  }

  function handleDayRollover(now) {
    const { store, state } = ctx;
    const today = store.dateKey(now);
    if (today !== todayKey) {
      const wasCurrentMonth = store.dateKey(viewMonth).slice(0, 7) === todayKey.slice(0, 7);
      todayKey = today;
      if (wasCurrentMonth && !state.wantsExpanded && store.dateKey(viewMonth).slice(0, 7) !== today.slice(0, 7)) {
        showMonth(now);
      } else {
        calendarTodayButton.hidden = viewMonth.getFullYear() === now.getFullYear() && viewMonth.getMonth() === now.getMonth();
        markCalendarDates();
      }
    }
  }

  function refreshTimeDisplay() {
    if (eventTime) {
      eventTimePill.textContent = ctx.store.formatTimeString(eventTime, ctx.state.timeFormat);
    }
    renderEvents();
    renderMonthlyEvents();
    updateReminder(new Date());
  }

  function init(sharedCtx) {
    ctx = sharedCtx;
    const { byId, store } = ctx;

    calendarEvents = store.loadCalendarEvents();

    calendarPanel = byId('panel-calendar');
    calendarMonthLayer = byId('calendar-month-layer');
    calendarPickerLayer = byId('calendar-picker-layer');
    calendarDayLayer = byId('calendar-day-layer');
    calendarMonthButton = byId('calendar-month');
    calendarTodayButton = byId('calendar-today');
    previousMonthButton = byId('previous-month');
    nextMonthButton = byId('next-month');
    pickerBackButton = byId('picker-back');
    previousYearButton = byId('previous-year');
    nextYearButton = byId('next-year');
    pickerYearLabel = byId('picker-year-label');
    dayBackButton = byId('day-back');
    dayEventCount = byId('day-event-count');
    calendarWeekdays = byId('calendar-weekdays');
    calendarDays = byId('calendar-days');
    calendarPicker = byId('calendar-picker');
    selectedDate = byId('calendar-date');
    eventForm = byId('event-form');
    eventInput = byId('event-input');
    eventTimePill = byId('event-time-pill');
    eventTimeSep = byId('event-time-sep');
    eventScroll = byId('event-scroll');
    eventEmpty = byId('event-empty');
    eventList = byId('event-list');
    addEventButton = byId('add-event');
    monthlyHeading = byId('monthly-heading');
    monthlyCount = byId('monthly-count');
    monthlyScroll = byId('monthly-scroll');
    monthlyList = byId('monthly-list');
    monthlyArchive = byId('monthly-archive');
    monthlyArchiveToggle = byId('monthly-archive-toggle');
    monthlyArchiveLabel = byId('monthly-archive-label');
    monthlyArchivedList = byId('monthly-archived-list');
    compactTime = byId('compact-time');
    compactTimeText = byId('compact-time-text');
    compactTimeDot = byId('compact-time-dot');

    todayKey = store.dateKey(new Date());
    viewMonth = store.monthStart(new Date());
    pickerYear = viewMonth.getFullYear();

    monthlyArchiveToggle.addEventListener('click', (event) => {
      archivedExpanded = !archivedExpanded;
      updateMonthlyArchive();
      ctx.shell.updateOverflow(monthlyScroll);
      if (event.detail > 0) monthlyArchiveToggle.blur();
    });

    eventInput.addEventListener('input', updateEventField);
    eventInput.addEventListener('compositionend', updateEventField);
    eventInput.addEventListener('selectionchange', (event) => {
      if (!eventTime && eventInput.selectionStart > 0) updateEventField(event);
    });

    eventInput.addEventListener('keydown', (event) => {
      if (!event.isComposing && event.key === 'Backspace' && eventTime
        && eventInput.selectionStart === 0 && eventInput.selectionEnd === 0) {
        event.preventDefault();
        releaseEventTimeToInput();
      }
    });

    eventTimePill.addEventListener('click', () => releaseEventTimeToInput());
    dayBackButton.addEventListener('click', (event) => {
      closeDayView(event.detail === 0);
      if (event.detail > 0) dayBackButton.blur();
    });
    pickerBackButton.addEventListener('click', (event) => {
      closeMonthPicker(event.detail === 0);
      if (event.detail > 0) pickerBackButton.blur();
    });

    for (let index = 0; index < 7; index++) {
      const weekday = document.createElement('span');
      weekday.textContent = weekdayFormat.format(store.localDate(2024, 0, 7 + (firstWeekday + index) % 7));
      calendarWeekdays.append(weekday);
    }

    previousMonthButton.addEventListener('click', () => showMonth(store.monthStart(viewMonth, -1)));
    nextMonthButton.addEventListener('click', () => showMonth(store.monthStart(viewMonth, 1)));
    calendarTodayButton.addEventListener('click', (event) => {
      showMonth(new Date());
      if (event.detail > 0) calendarTodayButton.blur();
    });
    previousYearButton.addEventListener('click', () => {
      pickerYear = Math.max(1970, pickerYear - 1);
      renderMonthPicker();
    });
    nextYearButton.addEventListener('click', () => {
      pickerYear = Math.min(2100, pickerYear + 1);
      renderMonthPicker();
    });
    calendarMonthButton.addEventListener('click', (event) => {
      openMonthPicker();
      if (event.detail > 0) calendarMonthButton.blur();
    });
    calendarPicker.addEventListener('click', (event) => {
      const button = event.target.closest('button[data-month]');
      if (!button) return;
      const month = Number(button.dataset.month);
      setCalendarLayer('month');
      showMonth(store.localDate(pickerYear, month, 1));
    });
    calendarDays.addEventListener('click', (event) => {
      const key = event.target.closest('[data-date]')?.dataset.date;
      if (key) openDayView(key);
    });
    calendarDays.addEventListener('keydown', (event) => {
      const offsets = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 };
      if (!Object.hasOwn(offsets, event.key) || !event.target.dataset.date) return;
      event.preventDefault();
      const current = store.keyDate(event.target.dataset.date);
      const date = store.localDate(current.getFullYear(), current.getMonth(), current.getDate() + offsets[event.key]);
      const selector = `[data-date="${store.dateKey(date)}"]`;
      if (!calendarDays.querySelector(selector)) showMonth(date);
      focusCalendarDay(calendarDays.querySelector(selector));
    });
    eventForm.addEventListener('submit', (event) => {
      event.preventDefault();
      const raw = eventInput.value.trim();
      if (!raw || !selectedDay) return;
      let time = eventTime;
      let title = raw;
      if (!time) {
        const parsed = store.parseEventInput(raw);
        time = parsed.time;
        title = parsed.title;
      }
      if (!title) return;
      const hadEvents = dayEntries(selectedDay).length > 0;
      const newEntry = {
        id: store.generateEventId(),
        date: selectedDay,
        time,
        title,
        done: false,
      };
      calendarEvents.push(newEntry);
      eventInput.value = '';
      setEventTime(null);
      saveCalendar({ date: selectedDay, id: newEntry.id, first: !hadEvents });
      eventInput.focus({ preventScroll: true });
      if (!ctx.reducedMotion.matches) {
        addEventMotion?.cancel();
        addEventMotion = addEventButton.animate([
          { scale: 0.9 },
          { scale: 1.035, offset: 0.65 },
          { scale: 1 },
        ], { duration: 180, easing: 'ease-out' });
      }
    });

    for (const scroll of [eventScroll, monthlyScroll]) {
      const update = () => ctx.shell.updateOverflow(scroll);
      scroll.addEventListener('scroll', update);
      new ResizeObserver(update).observe(scroll);
    }

    setCalendarLayer('month');
    renderCalendar();
  }

  window.Island = window.Island || {};
  window.Island.calendar = {
    init,
    updateReminder,
    updateMonthlyVisibility,
    openDayView,
    closeDayView,
    isDayViewOpen,
    openEventPopup: openDayView,
    closeEventPopup: closeDayView,
    isMonthPickerOpen,
    closeMonthPicker,
    resetView,
    showMonthForDate,
    handleDayRollover,
    refreshTimeDisplay,
  };
})();
