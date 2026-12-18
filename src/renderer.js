(() => {
  'use strict';

  const island = window.Island || {};
  const byId = (id) => document.getElementById(id);
  const desktopWindow = window.islandWindow ?? {};
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');

  const cssToken = (name) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  const readBorderRadius = (element) => {
    const raw = parseFloat(getComputedStyle(element).borderTopLeftRadius);
    return Number.isFinite(raw) ? raw : 0;
  };

  const ctx = {
    byId,
    desktopWindow,
    reducedMotion,
    cssToken,
    readBorderRadius,
    dom: {
      island: document.querySelector('.island'),
      hoverZone: document.querySelector('.hover-zone'),
      completionWave: byId('completion-wave'),
      compact: document.querySelector('.compact'),
      expandedView: byId('expanded'),
      expandButton: byId('expand'),
      compactBrowser: byId('compact-browser'),
      compactSep: byId('compact-sep'),
      compactEvent: byId('compact-event'),
      compactEventTime: byId('compact-event-time'),
      compactEventTitle: byId('compact-event-title'),
      compactFocus: byId('compact-focus'),
      compactTasks: byId('compact-tasks'),
      monthlyWindow: byId('monthly-window'),
      tabs: [...document.querySelectorAll('.tabs [role="tab"]')],
    },
    state: {
      wantsExpanded: false,
      pointerInside: false,
      islandVisible: !desktopWindow.onVisibilityChange,
      draggingIsland: false,
      suppressClickUntil: 0,
      compactWidth: undefined,
      compactHeight: undefined,
      browserMedia: null,
      timeFormat: 'system',
      hoverToExpand: true,
      soundEnabled: true,
      hasImminentEvent: false,
      mediaPlaying: false,
      focusDotMode: null,
      pinnedTask: '',
      openTaskCount: 0,
    },
    store: island.store,
    wave: island.wave,
    shell: island.shell,
    compact: island.compact,
    calendar: island.calendar,
    media: island.media,
    focus: island.focus,
    todo: island.todo,
  };

  island.wave.init(ctx);
  island.shell.init(ctx);
  island.compact.init(ctx);
  island.calendar.init(ctx);
  island.media.init(ctx);
  island.focus.init(ctx);
  island.todo.init(ctx);

  island.compact.updateClock();
  island.focus.updateTimer();
  island.shell.syncTabDots();

  reducedMotion.addEventListener('change', () => {
    island.focus.updateTimer();
    island.media.updateBrowserProgress();
  });

  island.compact.startObserving();
})();
