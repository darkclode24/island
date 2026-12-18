(() => {
  'use strict';

  let ctx;
  let clockTimeout;
  let lastCompactLabel = '';
  let compactTimeText;
  let compactTasksIcon;
  let compactBrowserTitleWrap;

  function updateCompactDetails() {
    const {
      compactBrowser,
      compactSep,
      compactFocus,
      compactTasks,
      compactEvent,
      expandButton,
    } = ctx.dom;
    const hasMedia = Boolean(ctx.state.browserMedia);
    const orbChanged = compactBrowser.hidden !== !hasMedia;
    compactBrowser.hidden = !hasMedia;

    const hasEvent = Boolean(ctx.state.hasImminentEvent);
    const hasPinnedTask = Boolean(ctx.state.pinnedTask);
    const hasOpenTasks = (ctx.state.openTaskCount ?? 0) > 0;
    const focusActive = !compactFocus.hidden;

    // Flexible middle slot priority:
    // (1) Imminent reminder (<= 15m), else (2) Pinned task title, else (3) Active media track title, else (4) Open task count
    compactEvent.hidden = !hasEvent;
    const showPinnedTask = !hasEvent && hasPinnedTask;
    const showMediaTitle = !hasEvent && !hasPinnedTask && hasMedia;
    const showOpenCount = !hasEvent && !hasPinnedTask && !hasMedia && hasOpenTasks;

    compactTasks.hidden = !(showPinnedTask || showOpenCount);
    if (compactTasksIcon) compactTasksIcon.hidden = showPinnedTask || focusActive;
    compactBrowserTitleWrap.hidden = !showMediaTitle;

    const hasMiddle = !compactEvent.hidden || !compactTasks.hidden || !compactBrowserTitleWrap.hidden;
    const isIdle = !hasMiddle && !focusActive;
    if (compactSep) compactSep.hidden = isIdle;
    expandButton.dataset.idle = String(isIdle);
    const visibleStatus = [...expandButton.children, compactBrowser]
      .filter((item) => item && !item.hidden)
      .map((item) => (item.dataset.label || item.textContent).trim())
      .filter(Boolean);
    const label = ['Expand Island', ...visibleStatus].join('. ');
    if (label !== lastCompactLabel) {
      lastCompactLabel = label;
      expandButton.setAttribute('aria-label', label);
    }
    if (orbChanged) ctx.shell.sendPointerRegion();
  }

  function updateClock() {
    clearTimeout(clockTimeout);
    const now = new Date();
    const time = ctx.store.formatTime(now.getHours(), now.getMinutes(), ctx.state.timeFormat);
    if (compactTimeText.textContent !== time) {
      compactTimeText.textContent = time;
      updateCompactDetails();
    }
    ctx.calendar?.handleDayRollover(now);
    ctx.calendar?.updateReminder(now);
    const delay = Math.max(250, 60000 - (now.getTime() % 60000) + 25);
    if (ctx.state.islandVisible) clockTimeout = setTimeout(updateClock, delay);
  }

  function stopClock() {
    clearTimeout(clockTimeout);
  }

  function measureCompactWidth() {
    const { compact, hoverZone } = ctx.dom;
    const width = compact.offsetWidth + 2;
    const height = compact.offsetHeight + 2;
    if (width === ctx.state.compactWidth && height === ctx.state.compactHeight) return;
    ctx.state.compactWidth = width;
    ctx.state.compactHeight = height;
    hoverZone.style.setProperty('--compact-width', `${width}px`);
    ctx.shell.onCompactResize();
  }

  function startObserving() {
    measureCompactWidth();
    // The observed contents size their parent, which has its own pointer-region observer.
    // Commit the new pill size outside the current ResizeObserver delivery.
    new ResizeObserver(() => requestAnimationFrame(measureCompactWidth)).observe(ctx.dom.compact);
  }

  function init(sharedCtx) {
    ctx = sharedCtx;
    compactTimeText = ctx.byId('compact-time-text');
    compactTasksIcon = ctx.byId('compact-tasks-icon');
    compactBrowserTitleWrap = ctx.byId('compact-browser-title-wrap');
  }

  window.Island = window.Island || {};
  window.Island.compact = {
    init,
    updateClock,
    stopClock,
    updateCompactDetails,
    measureCompactWidth,
    startObserving,
  };
})();
