'use strict';

const byId = (id) => document.getElementById(id);
const SVG_NS = 'http://www.w3.org/2000/svg';
function createIcon(name) {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('class', 'icon');
  svg.setAttribute('aria-hidden', 'true');
  const use = document.createElementNS(SVG_NS, 'use');
  use.setAttribute('href', `#icon-${name}`);
  svg.append(use);
  return svg;
}
function setIcon(el, name) {
  const href = `#icon-${name}`;
  const use = el?.firstElementChild;
  if (use && use.getAttribute('href') !== href) use.setAttribute('href', href);
}
const island = document.querySelector('.island');
const hoverZone = document.querySelector('.hover-zone');
const rimLight = byId('rim-light');
const rimSpot = byId('rim-light-spot');
let completionWave = byId('completion-wave');
const compact = document.querySelector('.compact');
const expandedView = byId('expanded');
const expandButton = byId('expand');
const compactEvent = byId('compact-event');
const compactEventTime = byId('compact-event-time');
const compactEventTitle = byId('compact-event-title');
const calendarOverlay = byId('calendar-overlay');
const monthlyWindow = byId('monthly-window');
const tabs = [...document.querySelectorAll('.tabs [role="tab"]')];
const desktopWindow = window.islandWindow;
const isWindows = /Windows/i.test(navigator.userAgent);
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
const EASE_OUT = 'cubic-bezier(0.22, 1, 0.36, 1)';
const EASE_MORPH = 'cubic-bezier(0.16, 1, 0.3, 1)';
const EASE_EXIT = 'cubic-bezier(0.4, 0, 1, 1)';
const islandStyles = getComputedStyle(document.documentElement);
const baseIslandHeight = parseFloat(islandStyles.getPropertyValue('--expanded-height')) || 236;
const maxTodoHeight = parseFloat(islandStyles.getPropertyValue('--todo-max-height')) || 295;
const footerHeight = parseFloat(islandStyles.getPropertyValue('--footer-height')) || 47;
let todoHeight = baseIslandHeight;
let openTimeout;
let leaveTimeout;
let collapsingTimeout;
let orbWaveIdleTimeout;
let wantsExpanded = false;
let pointerInside = false;
let pinned = false;
let suppressHover = false;
let browserMedia = null;
let compactWidth;
let compactHeight;
let customOffsetX = 0;
let lastTabIndex = 0;
let eventPopupOpen = false;
let islandVisible = !desktopWindow.onVisibilityChange;
let hideAckTimeout;
let showFallbackTimeout;
let hideTransitionHandler;
let pointerRegionFrame;
let lastPointerSignature = '';
let clockTimeout;
let timerTimeout;
let lastCompactLabel = '';
let compactTimerLabel = '';
let pillTimerState = 'idle';
let draggingIsland = false;
let dragMoveFrame;
let suppressClickUntil = 0;
let dragCandidate = null;
let compactTimeFlip;

function measureCompactWidth() {
  const width = compact.offsetWidth + 2;
  const height = compact.offsetHeight + 2;
  if (width === compactWidth && height === compactHeight) return false;
  compactWidth = width;
  compactHeight = height;
  hoverZone.style.setProperty('--compact-width', `${width}px`);
  hoverZone.style.setProperty('--compact-height', `${height}px`);
  if (pillTimerState !== 'idle') syncPillTimerGeometry(width, height);
  if (!desktopWindow.fixedBounds && !wantsExpanded) fitCompactWindow();
  sendPointerRegion();
  return true;
}

async function fitCompactWindow() {
  const width = compactWidth;
  await Promise.allSettled(island.getAnimations().map((transition) => transition.finished));
  if (!wantsExpanded && width === compactWidth) desktopWindow.setExpanded(false, width + 16);
}

let panelEnterMotion;

function selectTab(selectedTab, focus = false) {
  const changed = selectedTab.getAttribute('aria-selected') !== 'true';
  const nextIndex = tabs.indexOf(selectedTab);
  const direction = nextIndex >= lastTabIndex ? 1 : -1;
  lastTabIndex = nextIndex;
  for (const tab of tabs) {
    const selected = tab === selectedTab;
    tab.setAttribute('aria-selected', selected);
    tab.tabIndex = selected ? 0 : -1;
    byId(tab.getAttribute('aria-controls')).hidden = !selected;
  }
  const panelId = selectedTab.getAttribute('aria-controls');
  island.dataset.panel = panelId;
  selectedTab.parentElement.style.setProperty('--selected', nextIndex);
  if (changed && panelId === 'panel-todo') updateTodoHeight();
  if (changed) {
    closeTimeEditor();
    closeFocusEditor();
    if (monthPickerOpen) setMonthPickerOpen(false);
    updateBrowserProgress();
    updateTimer();
    if (wantsExpanded && islandVisible && !reducedMotion.matches) {
      const activePanel = byId(panelId);
      panelEnterMotion?.cancel();
      panelEnterMotion = activePanel?.animate([
        { opacity: 0, transform: `translate3d(${direction * 6}px, 0, 0)` },
        { opacity: 1, transform: 'translate3d(0, 0, 0)' },
      ], { duration: 150, easing: EASE_OUT });
    }
  }
  syncMediaPanelOpen();
  updateMonthlyVisibility();
  sendPointerRegion();

  if (focus) selectedTab.focus();
}

for (const tab of tabs) {
  tab.addEventListener('click', (event) => {
    selectTab(tab);
    if (event.detail > 0) tab.blur();
  });
}

document.querySelector('.tabs').addEventListener('keydown', (event) => {
  const index = tabs.indexOf(event.target);
  if (index < 0) return;

  const indexByKey = {
    ArrowLeft: (index + tabs.length - 1) % tabs.length,
    ArrowRight: (index + 1) % tabs.length,
    Home: 0,
    End: tabs.length - 1,
  };
  const next = indexByKey[event.key];
  if (next === undefined) return;
  event.preventDefault();
  selectTab(tabs[next], true);
});

function showExpandedView(expanded, restoreCompactFocus = false) {
  const active = document.activeElement;
  const focusedInside = active && (expandedView.contains(active) || monthlyWindow.contains(active));
  clearTimeout(collapsingTimeout);
  clearTimeout(orbWaveIdleTimeout);
  if (!expanded) {
    island.dataset.collapsing = 'true';
    collapsingTimeout = setTimeout(() => {
      delete island.dataset.collapsing;
    }, 190);
    if (compactBrowser.dataset.visible === 'true') {
      compactBrowser.dataset.waveActive = 'true';
    }
  } else {
    delete island.dataset.collapsing;
    orbWaveIdleTimeout = setTimeout(() => {
      if (wantsExpanded) compactBrowser.dataset.waveActive = 'false';
    }, 80);
  }
  island.dataset.expanded = String(expanded);
  compact.inert = expanded;
  compactBrowser.inert = expanded || compactBrowser.dataset.visible !== 'true';
  expandedView.inert = !expanded;
  expandButton.setAttribute('aria-expanded', expanded);
  updateBrowserProgress();
  syncMediaPanelOpen();
  if (!expanded) {
    updateRimLight(null);
    closeTimeEditor();
    closeFocusEditor();
    if (monthPickerOpen) setMonthPickerOpen(false);
    updateReminder(new Date());
  }
  updateTimer();
  updateMonthlyVisibility();
  sendPointerRegion();
  if (!expanded && focusedInside) {
    if (restoreCompactFocus) expandButton.focus({ preventScroll: true });
    else active.blur();
  }
}

function collapseIsland(manual = false) {
  clearTimeout(openTimeout);
  clearTimeout(leaveTimeout);
  if (manual) {
    pinned = false;
    suppressHover = pointerInside;
  }
  if (!wantsExpanded) return;
  wantsExpanded = false;
  showExpandedView(false, manual);
  if (!desktopWindow.fixedBounds) fitCompactWindow();
}

function tabAtPointer(x) {
  if (!Number.isFinite(x)) return;
  if (compactBrowser.dataset.visible === 'true') {
    const orbRect = compactBrowser.getBoundingClientRect();
    if (x >= orbRect.left - 3.5 && x <= orbRect.right + 3.5) return byId('tab-media');
  }
  const segments = [...expandButton.children].filter((item) => !item.hidden && !item.classList.contains('compact-ghost'));
  const segment = segments.find((item) => x < item.getBoundingClientRect().right) ?? segments.at(-1);
  if (segment === compactEvent) showMonth(keyDate(compactEvent.dataset.date));
  return byId(`tab-${segment.dataset.tab}`);
}

async function expandIsland(manual = false, destination) {
  clearTimeout(leaveTimeout);
  if (manual) pinned = true;
  if (wantsExpanded) return;
  wantsExpanded = true;
  if (destination) selectTab(destination);
  if (!desktopWindow.fixedBounds) await desktopWindow.setExpanded(true);
  if (!wantsExpanded) return;
  showExpandedView(true);
  if (pinned) tabs.find((tab) => tab.tabIndex === 0).focus({ preventScroll: true });
}

function scheduleCollapse() {
  clearTimeout(leaveTimeout);
  if (pinned || isEditing()) return;
  leaveTimeout = setTimeout(() => {
    if (!pointerInside && !pinned && !isEditing()) collapseIsland();
  }, 180);
}

function isEditing() {
  return draggingIsland || eventPopupOpen || (document.hasFocus()
    && document.activeElement?.matches('#todo-input, #event-input, .inline-edit, #focus-time-input, #session-stepper, #session-stepper *'));
}

function updatePointerInside(inside, x) {
  if (pointerInside === inside) return;
  pointerInside = inside;
  if (inside) {
    clearTimeout(leaveTimeout);
    if (!suppressHover && !wantsExpanded) {
      const destination = tabAtPointer(x);
      openTimeout = setTimeout(() => expandIsland(false, destination), 20);
    }
  } else {
    pinned = false;
    suppressHover = false;
    clearTimeout(openTimeout);
    scheduleCollapse();
  }
}

function targetCalendarHeight() {
  const rows = Number(hoverZone.style.getPropertyValue('--calendar-rows')) || 5;
  return Math.max(baseIslandHeight, 2 + 20 + 30 + 16 + 8 + rows * 28 + footerHeight);
}

function flushPointerRegion() {
  pointerRegionFrame = undefined;
  if (!desktopWindow.fixedBounds || !desktopWindow.setPointerRegion) return;
  const align = document.body.dataset.align || 'center';
  const bodyWidth = document.body.clientWidth || window.innerWidth;
  const targetWidth = wantsExpanded ? 360 : (compactWidth || island.offsetWidth || 72);
  const targetHeight = wantsExpanded
    ? (island.dataset.panel === 'panel-calendar'
      ? targetCalendarHeight()
      : island.dataset.panel === 'panel-todo'
        ? todoHeight
        : baseIslandHeight)
    : (compactHeight || island.offsetHeight || 34);
  const mainX = align === 'left'
    ? 12 + customOffsetX
    : align === 'right'
      ? bodyWidth - 12 - targetWidth + customOffsetX
      : (bodyWidth - targetWidth) / 2 + customOffsetX;
  const mainY = hoverZone.offsetTop;
  const main = { x: mainX, y: mainY, width: targetWidth, height: targetHeight, radius: wantsExpanded ? 23 : 17 };
  let companion;
  if (wantsExpanded) {
    if (monthlyWindow.hasAttribute('data-visible')) {
      const compSide = align === 'right' || document.body.dataset.companion === 'left' ? 'left' : 'right';
      companion = {
        x: compSide === 'left' ? mainX - 228 : mainX + 372,
        y: mainY,
        width: 216,
        height: monthlyWindow.offsetHeight || Math.min(targetHeight, targetCalendarHeight()),
        radius: 23,
      };
    }
  } else if (compactBrowser.dataset.visible === 'true') {
    const orbSize = targetHeight;
    companion = {
      x: align === 'right' ? mainX - orbSize - 7 : mainX + targetWidth + 7,
      y: mainY,
      width: orbSize,
      height: orbSize,
      radius: 17,
    };
  }
  const sig = `${Math.round(main.x)},${Math.round(main.y)},${Math.round(main.width)},${Math.round(main.height)},${main.radius},${wantsExpanded ? 1 : 0}|${companion ? `${Math.round(companion.x)},${Math.round(companion.y)},${Math.round(companion.width)},${Math.round(companion.height)}` : ''}`;
  if (sig === lastPointerSignature) return;
  lastPointerSignature = sig;
  desktopWindow.setPointerRegion({ ...main, expanded: wantsExpanded, companion });
}

function sendPointerRegion() {
  if (!desktopWindow.fixedBounds || !desktopWindow.setPointerRegion) return;
  if (pointerRegionFrame === undefined) {
    pointerRegionFrame = requestAnimationFrame(flushPointerRegion);
  }
}

function onVisibilitySettled(event) {
  if (event.target === hoverZone && (event.propertyName === 'transform' || event.propertyName === 'opacity') && islandVisible) {
    hoverZone.removeEventListener('transitionend', onVisibilitySettled);
    lastPointerSignature = '';
    sendPointerRegion();
  }
}

function setIslandVisibility(visible) {
  clearTimeout(hideAckTimeout);
  hideAckTimeout = undefined;
  clearTimeout(showFallbackTimeout);
  showFallbackTimeout = undefined;
  if (hideTransitionHandler) {
    hoverZone.removeEventListener('transitionend', hideTransitionHandler);
    hideTransitionHandler = undefined;
  }
  islandVisible = visible;
  syncMediaPanelOpen();
  if (visible) {
    updateClock();
    updateTimer();
    hoverZone.removeEventListener('transitionend', onVisibilitySettled);
    hoverZone.addEventListener('transitionend', onVisibilitySettled);
    let revealed = false;
    const reveal = () => {
      if (revealed || !islandVisible) return;
      revealed = true;
      clearTimeout(showFallbackTimeout);
      showFallbackTimeout = undefined;
      hoverZone.dataset.visibility = 'visible';
      lastPointerSignature = '';
      sendPointerRegion();
      updateBrowserProgress();
    };
    // Double-rAF ensures Chromium commits the hidden frame after showInactive().
    requestAnimationFrame(() => requestAnimationFrame(reveal));
    showFallbackTimeout = setTimeout(reveal, 60);
  } else {
    hoverZone.removeEventListener('transitionend', onVisibilitySettled);
    updateRimLight(null);
    clearTimeout(clockTimeout);
    updateBrowserProgress();
    updateTimer();
    hoverZone.dataset.visibility = 'hidden';
    if (reducedMotion.matches) {
      desktopWindow.notifyHideComplete?.();
    } else {
      let done = false;
      const finish = () => {
        if (done) return;
        done = true;
        clearTimeout(hideAckTimeout);
        hideAckTimeout = undefined;
        if (hideTransitionHandler) {
          hoverZone.removeEventListener('transitionend', hideTransitionHandler);
          hideTransitionHandler = undefined;
        }
        if (!islandVisible) desktopWindow.notifyHideComplete?.();
      };
      hideTransitionHandler = (event) => {
        if (event.target === hoverZone && event.propertyName === 'transform') finish();
      };
      hoverZone.addEventListener('transitionend', hideTransitionHandler);
      hideAckTimeout = setTimeout(finish, 155);
    }
  }
}

if (desktopWindow.onVisibilityChange) {
  desktopWindow.onVisibilityChange(setIslandVisibility);
} else {
  hoverZone.dataset.visibility = 'visible';
}

const clockFormats = {
  '12h': new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit', hour12: true }),
  '24h': new Intl.DateTimeFormat(undefined, { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }),
};
let clockFormatMode = '12h';

function formatClockTime(date) {
  return (clockFormats[clockFormatMode] ?? clockFormats['12h']).format(date);
}

desktopWindow.onLayoutChange?.((layout) => {
  if (!layout) return;
  document.body.dataset.align = layout.align || 'center';
  document.body.dataset.companion = layout.companion || 'right';
  document.body.dataset.gliding = String(Boolean(layout.gliding));
  if (Number.isFinite(layout.topOffset)) {
    document.body.style.setProperty('--top-offset', `${layout.topOffset}px`);
  }
  if ((layout.clockFormat === '12h' || layout.clockFormat === '24h') && layout.clockFormat !== clockFormatMode) {
    clockFormatMode = layout.clockFormat;
    updateClock();
  }
  customOffsetX = layout.offsetX || 0;
  hoverZone.style.setProperty('--custom-offset-x', `${customOffsetX}px`);
  lastPointerSignature = '';
  sendPointerRegion();
});

let snapMotion;
let orbSnapMotion;

desktopWindow.onSnapped?.((edge) => {
  if (edge === 'center-engage') {
    island.setAttribute('data-center-magnet', '');
    if (reducedMotion.matches) return;
    snapMotion?.cancel();
    orbSnapMotion?.cancel();
    const frames = [
      { scale: 1, translate: '0 0' },
      { scale: 1.032, translate: '0 1px', offset: 0.35 },
      { scale: 0.992, translate: '0 -0.3px', offset: 0.72 },
      { scale: 1, translate: '0 0' },
    ];
    const timing = { duration: 200, easing: EASE_OUT };
    snapMotion = island.animate(frames, timing);
    if (!wantsExpanded && compactBrowser.dataset.visible === 'true') {
      orbSnapMotion = compactBrowser.animate([
        { scale: 1 },
        { scale: 1.032, offset: 0.35 },
        { scale: 0.992, offset: 0.72 },
        { scale: 1 },
      ], timing);
    }
  } else if (edge === 'center-release-left' || edge === 'center-release-right') {
    island.removeAttribute('data-center-magnet');
    if (reducedMotion.matches) return;
    const kick = edge === 'center-release-right' ? 3 : -3;
    snapMotion?.cancel();
    orbSnapMotion?.cancel();
    const frames = [
      { transform: 'translate3d(0, 0, 0) scale(1, 1)' },
      { transform: `translate3d(${kick}px, 0, 0) scale(1.018, 0.99)`, offset: 0.35 },
      { transform: 'translate3d(0, 0, 0) scale(1, 1)' },
    ];
    const timing = { duration: 170, easing: EASE_OUT };
    snapMotion = island.animate(frames, timing);
    if (!wantsExpanded && compactBrowser.dataset.visible === 'true') {
      orbSnapMotion = compactBrowser.animate(frames, timing);
    }
  }
});

island.addEventListener('pointerdown', (event) => {
  if (event.button !== 0 || !desktopWindow.startDrag) return;
  const onCompact = Boolean(event.target.closest('.compact-open'));
  const onInteractive = Boolean(event.target.closest(
    'button, input, textarea, [tabindex="0"], a, label, .media-scrub, .editable, .monthly-title, .ring-stage, .session-stepper',
  ));
  if (!onCompact && onInteractive) return;
  dragCandidate = {
    pointerId: event.pointerId,
    startX: event.screenX,
    started: false,
  };
});

window.addEventListener('pointermove', (event) => {
  if (!dragCandidate || event.pointerId !== dragCandidate.pointerId) return;
  if (!dragCandidate.started) {
    if (Math.abs(event.screenX - dragCandidate.startX) < 6) return;
    dragCandidate.started = true;
    draggingIsland = true;
    window.getSelection?.()?.removeAllRanges();
    clearTimeout(openTimeout);
    clearTimeout(leaveTimeout);
    island.setAttribute('data-dragging', '');
    try { island.setPointerCapture(event.pointerId); } catch {}
    desktopWindow.startDrag();
  }
  if (dragMoveFrame === undefined) {
    dragMoveFrame = requestAnimationFrame(() => {
      dragMoveFrame = undefined;
      if (draggingIsland) desktopWindow.moveDrag?.();
    });
  }
});

function finishIslandDrag(event) {
  if (!dragCandidate || (event && event.pointerId !== dragCandidate.pointerId)) return;
  const wasDragging = dragCandidate.started;
  const { pointerId } = dragCandidate;
  dragCandidate = null;
  if (!wasDragging) return;
  if (dragMoveFrame !== undefined) {
    cancelAnimationFrame(dragMoveFrame);
    dragMoveFrame = undefined;
  }
  suppressClickUntil = Date.now() + 180;
  draggingIsland = false;
  island.removeAttribute('data-dragging');
  island.removeAttribute('data-center-magnet');
  try { island.releasePointerCapture(pointerId); } catch {}
  desktopWindow.endDrag?.();
  lastPointerSignature = '';
  sendPointerRegion();
}

window.addEventListener('pointerup', finishIslandDrag);
window.addEventListener('pointercancel', finishIslandDrag);
island.addEventListener('lostpointercapture', finishIslandDrag);

const RIM_LIGHT_RADIUS = 80;
let pendingRimPoint = null;
let rimRafId;

function updateRimLight(point) {
  if (!point || !islandVisible || !wantsExpanded) {
    pendingRimPoint = null;
    if (rimRafId !== undefined) {
      cancelAnimationFrame(rimRafId);
      rimRafId = undefined;
    }
    rimLight.removeAttribute('data-active');
    return;
  }
  pendingRimPoint = point;
  if (rimRafId === undefined) {
    rimRafId = requestAnimationFrame(() => {
      rimRafId = undefined;
      const next = pendingRimPoint;
      pendingRimPoint = null;
      if (next && islandVisible && wantsExpanded) {
        if (rimSpot) rimSpot.style.transform = `translate3d(${next.x - RIM_LIGHT_RADIUS}px, ${next.y - RIM_LIGHT_RADIUS}px, 0)`;
        rimLight.setAttribute('data-active', '');
      } else {
        rimLight.removeAttribute('data-active');
      }
    });
  }
}

if (desktopWindow.fixedBounds && desktopWindow.onRimPosition) {
  desktopWindow.onRimPosition(updateRimLight);
} else {
  hoverZone.addEventListener('pointermove', (event) => {
    if (!wantsExpanded || event.pointerType === 'touch') return;
    const rect = island.getBoundingClientRect();
    updateRimLight({ x: event.clientX - rect.left, y: event.clientY - rect.top });
  });
  hoverZone.addEventListener('pointerleave', () => updateRimLight(null));
}

if (desktopWindow.fixedBounds && desktopWindow.onPointerZone) {
  desktopWindow.onPointerZone(updatePointerInside);
  monthlyWindow.addEventListener('transitionend', (event) => {
    if (event.target === monthlyWindow && event.propertyName === 'max-height') {
      sendPointerRegion();
    }
  });
  island.addEventListener('transitionend', (event) => {
    if (event.target === island && (event.propertyName === 'width' || event.propertyName === 'height')) {
      sendPointerRegion();
    }
  });
  document.body.addEventListener('transitionend', (event) => {
    if (event.target === document.body && event.propertyName === 'padding-top') {
      lastPointerSignature = '';
      sendPointerRegion();
    }
  });
} else {
  hoverZone.addEventListener('pointerenter', (event) => {
    if (event.pointerType !== 'touch') updatePointerInside(true, event.clientX);
  });
  hoverZone.addEventListener('pointerleave', () => updatePointerInside(false));
}

island.addEventListener('focusout', () => {
  if (!pointerInside && wantsExpanded) scheduleCollapse();
});
window.addEventListener('blur', () => {
  finishIslandDrag();
  pinned = false;
  if (!pointerInside && wantsExpanded) scheduleCollapse();
});

desktopWindow.onOpen?.(() => {
  clearTimeout(openTimeout);
  if (!wantsExpanded) expandIsland(true);
  else if (!isEditing()) tabs.find((tab) => tab.tabIndex === 0).focus();
});

expandButton.addEventListener('click', (event) => {
  if (Date.now() < suppressClickUntil) return;
  expandIsland(event.detail === 0, event.detail ? tabAtPointer(event.clientX) : undefined);
  if (event.detail > 0) expandButton.blur();
});
document.addEventListener('keydown', (event) => {
  if (event.key !== 'Escape' || event.repeat || event.isComposing) return;
  if (eventPopupOpen) {
    event.preventDefault();
    closeEventPopup();
  } else if (monthPickerOpen) {
    event.preventDefault();
    setMonthPickerOpen(false);
    calendarMonthButton.focus({ preventScroll: true });
  } else if (timeEditing) {
    event.preventDefault();
    closeTimeEditor({ commit: false, restoreFocus: true });
  } else if (stepperOpen) {
    event.preventDefault();
    closeFocusEditor({ commit: false, restoreFocus: true });
  } else collapseIsland(true);
});

const compactTime = byId('compact-time');
const compactTimeText = byId('compact-time-text');
const compactTimeDot = byId('compact-time-dot');

function updateClock() {
  clearTimeout(clockTimeout);
  const now = new Date();
  const time = formatClockTime(now);
  if (compactTimeText.textContent !== time) {
    compactTimeText.textContent = time;
    updateCompactDetails();
  }
  const today = dateKey(now);
  if (today !== todayKey) {
    const wasCurrentMonth = dateKey(viewMonth).slice(0, 7) === todayKey.slice(0, 7);
    todayKey = today;
    if (wasCurrentMonth && !wantsExpanded && dateKey(viewMonth).slice(0, 7) !== today.slice(0, 7)) {
      showMonth(now);
    } else markCalendarDates();
  }
  updateReminder(now);
  const delay = Math.max(250, 60000 - (now.getTime() % 60000) + 25);
  if (islandVisible) clockTimeout = setTimeout(updateClock, delay);
}

const padTime = (number) => String(number).padStart(2, '0');

function durationText(seconds) {
  const wholeSeconds = Math.max(0, Math.floor(seconds || 0));
  return `${Math.floor(wholeSeconds / 60)}:${padTime(wholeSeconds % 60)}`;
}

const mediaIdle = byId('media-idle');
const mediaTimelineWrap = byId('media-timeline-wrap');
const mediaTimeline = byId('media-timeline');
const mediaElapsed = byId('media-elapsed');
const mediaDuration = byId('media-duration');
const mediaProgress = byId('media-progress');
const mediaSeek = byId('media-seek');
const browserPlayer = byId('browser-player');
const mediaWaveEl = browserPlayer.querySelector('.media-wave');
const trackMeta = browserPlayer.querySelector('.track-meta');
const browserTitle = byId('browser-title');
const browserStatus = byId('browser-status');
const browserArtwork = byId('browser-artwork');
const browserArtIcon = byId('browser-art-icon');
const mediaSourceSwitch = byId('media-source-switch');
const mediaSourceCount = byId('media-source-count');
const browserPlay = byId('browser-play');
const browserPrevious = byId('browser-previous');
const browserNext = byId('browser-next');
const compactBrowser = byId('compact-browser');
const miniWaveEl = compactBrowser.querySelector('.mini-wave');
const compactBrowserTitleWrap = byId('compact-browser-title-wrap');
const compactBrowserArtwork = byId('compact-browser-artwork');
const compactBrowserTitle = byId('compact-browser-title');
const waveBars = [...browserPlayer.querySelectorAll('.media-wave span')];
const miniBars = [...compactBrowser.querySelectorAll('.mini-wave span')];
compactBrowser.addEventListener('click', (event) => {
  if (Date.now() < suppressClickUntil) return;
  expandIsland(event.detail === 0, byId('tab-media'));
  if (event.detail > 0) compactBrowser.blur();
});
let pendingPlayback;
let playbackTimeout;
let waveReset = [];
let waveBloom;
let trackMetaMotion;
let previousTrackMotion;
let mediaClock;
let mediaFrame;
let mediaTick;
let progressMotion;
let scrubPosition;
let pendingSeek;
let pendingSkip;
let mediaPanelOpenSent = false;
let mediaResumedAt = 0;
let lastMediaPlaying = false;

function syncMediaPanelOpen() {
  const open = Boolean(islandVisible && wantsExpanded && island.dataset.panel === 'panel-media');
  if (open === mediaPanelOpenSent) return;
  mediaPanelOpenSent = open;
  desktopWindow.setMediaPanelOpen?.(open);
}

let lastCompactState = {
  dot: false,
  event: false,
  tasks: false,
  mediaTitle: false,
};

function captureCompactGhost(element) {
  if (!element || element.hidden || element.offsetWidth <= 0) return null;
  return { element, left: element.offsetLeft, width: element.offsetWidth };
}

function mountCompactGhost(snapshot) {
  if (!snapshot) return;
  const ghost = snapshot.element.cloneNode(true);
  ghost.querySelectorAll('[id]').forEach((node) => node.removeAttribute('id'));
  ghost.removeAttribute('id');
  ghost.classList.add('compact-ghost');
  ghost.setAttribute('aria-hidden', 'true');
  ghost.style.left = `${snapshot.left}px`;
  ghost.style.width = `${snapshot.width}px`;
  expandButton.append(ghost);
  ghost.animate([
    { opacity: 1, transform: 'translate3d(0, 0, 0)' },
    { opacity: 0, transform: 'translate3d(-4px, 0, 0)' },
  ], { duration: 95, easing: EASE_EXIT }).onfinish = () => ghost.remove();
}

function spawnCompactGhost(element) {
  mountCompactGhost(captureCompactGhost(element));
}

function setCompactSegmentVisible(element, visible) {
  if (!element || element.hidden === !visible) return;
  if (!visible && !wantsExpanded && islandVisible && !reducedMotion.matches) {
    spawnCompactGhost(element);
  }
  element.hidden = !visible;
}

function updateCompactAriaLabel() {
  const hasMedia = Boolean(browserMedia);
  const visibleStatus = [...expandButton.children]
    .filter((item) => item && !item.hidden && !item.classList.contains('compact-ghost'))
    .concat(hasMedia ? [compactBrowser] : [])
    .map((item) => (item.dataset.label || item.textContent).trim()).filter(Boolean);
  if (compactTimerLabel) visibleStatus.push(compactTimerLabel);
  const label = ['Expand Island', ...visibleStatus].join('. ');
  if (label !== lastCompactLabel) {
    lastCompactLabel = label;
    expandButton.setAttribute('aria-label', label);
  }
}

function updateCompactDetails() {
  const canAnimate = !wantsExpanded && islandVisible && !reducedMotion.matches && Boolean(compactWidth);
  const prevVisualWidth = canAnimate ? island.getBoundingClientRect().width : 0;

  const hasMedia = Boolean(browserMedia);
  const orbWasVisible = compactBrowser.dataset.visible === 'true';
  const orbChanged = orbWasVisible !== hasMedia;

  const nextDot = !compactTimeDot.hidden;
  const nextEvent = !compactEvent.hidden;
  const nextTasks = !compactTasks.hidden;
  const hasOtherDetail = nextTasks || nextEvent;
  const nextMediaTitle = hasMedia && !hasOtherDetail;

  // Read outgoing ghost geometry before mutating hidden/dataset attributes.
  const outgoingGhosts = canAnimate
    ? [
      lastCompactState.event && !nextEvent && captureCompactGhost(compactEvent),
      lastCompactState.tasks && !nextTasks && captureCompactGhost(compactTasks),
      lastCompactState.mediaTitle && !nextMediaTitle && captureCompactGhost(compactBrowserTitleWrap),
    ].filter(Boolean)
    : [];

  compactBrowser.dataset.visible = String(hasMedia);
  compactBrowser.inert = !hasMedia || wantsExpanded;
  if (hasMedia && !wantsExpanded) compactBrowser.dataset.waveActive = 'true';
  else if (!hasMedia) compactBrowser.dataset.waveActive = 'false';

  for (const snapshot of outgoingGhosts) mountCompactGhost(snapshot);

  compactBrowserTitleWrap.hidden = !nextMediaTitle;
  expandButton.dataset.idle = String(!hasOtherDetail && !nextMediaTitle);

  if (canAnimate) {
    if (!lastCompactState.dot && nextDot) {
      compactTimeDot.animate([
        { opacity: 0, transform: 'scale(0.4)' },
        { opacity: 1, transform: 'scale(1)' },
      ], { duration: 150, easing: EASE_OUT });
    }
    const entering = [
      !lastCompactState.event && nextEvent && compactEvent,
      !lastCompactState.tasks && nextTasks && compactTasks,
      !lastCompactState.mediaTitle && nextMediaTitle && compactBrowserTitleWrap,
    ].filter(Boolean);
    for (const el of entering) {
      el.animate([
        { opacity: 0, transform: 'translate3d(-5px, 0, 0)' },
        { opacity: 1, transform: 'translate3d(0, 0, 0)' },
      ], { duration: 150, easing: EASE_OUT });
    }
  }

  lastCompactState = {
    dot: nextDot,
    event: nextEvent,
    tasks: nextTasks,
    mediaTitle: nextMediaTitle,
  };

  updateCompactAriaLabel();

  const resized = measureCompactWidth();
  if (canAnimate && prevVisualWidth > 0 && compactWidth) {
    const align = document.body.dataset.align || 'center';
    const dx = align === 'left'
      ? 0
      : align === 'right'
        ? compactWidth - prevVisualWidth
        : (compactWidth - prevVisualWidth) / 2;
    if (Math.abs(dx) >= 0.5) {
      compactTimeFlip?.cancel();
      compactTimeFlip = compactTime.animate([
        { transform: `translate3d(${dx.toFixed(2)}px, 0, 0)` },
        { transform: 'translate3d(0, 0, 0)' },
      ], { duration: 160, easing: EASE_MORPH });
    }
  }
  if (orbChanged && !resized) sendPointerRegion();
}

function mediaTimeText(seconds) {
  const hours = Math.floor(seconds / 3600);
  return hours ? `${hours}:${durationText(seconds % 3600).padStart(5, '0')}` : durationText(seconds);
}

function timelinePosition(clock, now) {
  const elapsed = Math.max(0, now - clock.at);
  return clock.position + elapsed * clock.rate / 1000 + clock.correction * Math.max(0, 1 - elapsed / 600);
}

function syncMediaTimeline(sessionChanged) {
  const timeline = browserMedia?.timeline;
  const now = Date.now();
  const isPlaying = Boolean(browserMedia?.playing);
  if (sessionChanged) {
    pendingSkip = undefined;
    mediaResumedAt = 0;
  } else if (isPlaying && !lastMediaPlaying) {
    mediaResumedAt = now;
  } else if (!isPlaying) {
    mediaResumedAt = 0;
  }
  lastMediaPlaying = isPlaying;

  if (!Number.isFinite(timeline?.duration) || timeline.duration <= 0 || !Number.isFinite(timeline.position)) {
    mediaClock = undefined;
    scrubPosition = undefined;
    pendingSeek = undefined;
    mediaTimelineWrap.dataset.visible = 'false';
    mediaTimelineWrap.inert = true;
    return;
  }

  const rate = isPlaying ? (Number.isFinite(timeline.rate) && timeline.rate > 0 ? timeline.rate : 1) : 0;
  let elapsed = 0;
  if (rate > 0 && timeline.updatedAt > 0 && timeline.updatedAt <= now + 5000) {
    const anchor = mediaResumedAt > 0 ? Math.max(timeline.updatedAt, mediaResumedAt) : timeline.updatedAt;
    const rawElapsed = Math.max(0, now - anchor);
    if (rawElapsed <= Math.max(30000, timeline.duration * 1000)) {
      elapsed = rawElapsed;
    }
  }
  const position = Math.max(0, Math.min(timeline.duration, timeline.position + elapsed * rate / 1000));
  const canSeek = Number.isFinite(timeline.seek?.min) && Number.isFinite(timeline.seek?.max)
    && timeline.seek.max > timeline.seek.min;
  const difference = mediaClock ? timelinePosition(mediaClock, now) - position : 0;
  const sameDuration = mediaClock?.duration === timeline.duration;
  if (pendingSkip && (!sameDuration || (timeline.updatedAt > pendingSkip.updatedAt && Math.abs(difference) >= 0.5))) {
    pendingSkip = undefined;
  }
  const correction = !sessionChanged && sameDuration && mediaClock.rate === rate && rate ? difference : 0;
  mediaClock = { position, at: now, rate, correction: Math.abs(correction) < 0.5 ? correction : 0, duration: timeline.duration };
  if (!sameDuration) {
    const total = mediaTimeText(timeline.duration);
    mediaDuration.textContent = total;
    // Keep the seek target stationary as elapsed time gains a digit.
    mediaTimeline.style.setProperty('--time-width', `${total.length}ch`);
  }
  mediaTimelineWrap.dataset.visible = 'true';
  mediaTimelineWrap.inert = false;
  mediaSeek.hidden = !canSeek;
  if (canSeek) mediaProgress.setAttribute('aria-hidden', 'true');
  else mediaProgress.removeAttribute('aria-hidden');
  if (canSeek) mediaSeek.max = timeline.duration;
  if (sessionChanged || !canSeek) {
    scrubPosition = undefined;
    pendingSeek = undefined;
  } else if (pendingSeek && timeline.updatedAt >= pendingSeek.at - 150
    && Math.abs(position - pendingSeek.position - (now - pendingSeek.at) * rate / 1000) < 0.75) {
    mediaClock.correction = 0;
    pendingSeek = undefined;
  }
}

function paintBrowserProgress() {
  mediaFrame = undefined;
  const now = Date.now();
  if (pendingSeek && now - pendingSeek.at >= 1600) pendingSeek = undefined;
  if (pendingSkip && now - pendingSkip.at >= 1600) pendingSkip = undefined;
  const seeking = pendingSeek && pendingSeek.position
    + (pendingPlayback?.playing === false ? 0 : now - pendingSeek.at) * mediaClock.rate / 1000;
  const held = pendingPlayback?.playing === false ? pendingPlayback.position : undefined;
  const position = pendingSkip ? 0 : Math.max(0, Math.min(mediaClock.duration,
    scrubPosition ?? seeking ?? held ?? timelinePosition(mediaClock, now)));
  const { duration } = mediaClock;
  const fraction = position / duration;
  const advancing = mediaClock.rate > 0 && !pendingSkip && held === undefined
    && scrubPosition === undefined && position < duration;
  const fill = mediaProgress.firstElementChild;
  if (advancing && !reducedMotion.matches) {
    // Let Chromium interpolate the fill independently of the slider.
    const length = duration * 1000 / mediaClock.rate;
    const elapsed = fraction * length;
    if (progressMotion?.effect.getTiming().duration !== length) {
      progressMotion?.cancel();
      progressMotion = fill.animate([{ transform: 'scaleX(0)' }, { transform: 'scaleX(1)' }],
        { duration: length, fill: 'forwards' });
      progressMotion.currentTime = elapsed;
    } else if (Math.abs(progressMotion.currentTime - elapsed) > 60) {
      progressMotion.currentTime = elapsed;
    }
  } else {
    progressMotion?.cancel();
    progressMotion = undefined;
    fill.style.transform = `scaleX(${fraction})`;
  }
  if (mediaSeek.disabled !== Boolean(pendingSkip)) mediaSeek.disabled = Boolean(pendingSkip);
  if (!mediaSeek.hidden && scrubPosition === undefined && mediaSeek.valueAsNumber !== position) {
    mediaSeek.value = position;
  }
  const percent = String(Math.round(fraction * 100));
  if (mediaProgress.getAttribute('aria-valuenow') !== percent) {
    mediaProgress.setAttribute('aria-valuenow', percent);
  }
  const elapsedText = mediaTimeText(position);
  const valueText = `${elapsedText} of ${mediaDuration.textContent}`;
  if (mediaProgress.getAttribute('aria-valuetext') !== valueText) {
    mediaElapsed.textContent = elapsedText;
    mediaProgress.setAttribute('aria-valuetext', valueText);
    mediaSeek.setAttribute('aria-valuetext', valueText);
  }
  if (advancing || pendingSkip || pendingSeek) {
    const nextSecond = (1 - position % 1) * 1000 / mediaClock.rate;
    const interacting = pendingSkip || pendingSeek || mediaSeek.matches(':hover, :focus-visible');
    mediaTick = setTimeout(updateBrowserProgress, interacting ? 100 : Math.min(1000, nextSecond + 8));
  }
}

function updateBrowserProgress() {
  clearTimeout(mediaTick);
  if (!islandVisible || !wantsExpanded || !mediaClock || island.dataset.panel !== 'panel-media') {
    if (mediaFrame !== undefined) cancelAnimationFrame(mediaFrame);
    mediaFrame = undefined;
    if (progressMotion) {
      // Keep the last frame under the outgoing panel's fade.
      const fraction = progressMotion.effect.getComputedTiming().progress ?? 0;
      mediaProgress.firstElementChild.style.transform = `scaleX(${fraction})`;
      progressMotion.cancel();
      progressMotion = undefined;
    }
    return;
  }
  if (mediaFrame === undefined) mediaFrame = requestAnimationFrame(paintBrowserProgress);
}

function readSeekPosition() {
  const { min, max } = browserMedia.timeline.seek;
  return Math.max(min, Math.min(max, mediaSeek.valueAsNumber));
}

mediaSeek.addEventListener('input', () => {
  if (mediaSeek.hidden || !browserMedia?.timeline?.seek) return;
  scrubPosition = readSeekPosition();
  mediaSeek.value = scrubPosition;
  updateBrowserProgress();
});

function commitSeek() {
  if (scrubPosition === undefined || mediaSeek.hidden || !browserMedia?.timeline?.seek) return;
  const position = readSeekPosition();
  scrubPosition = undefined;
  pendingSeek = { position, at: Date.now() };
  if (pendingPlayback?.playing === false) pendingPlayback.position = position;
  desktopWindow.seekBrowserPlayback(position, browserMedia.sessionKey);
  updateBrowserProgress();
}

mediaSeek.addEventListener('pointerenter', updateBrowserProgress);
mediaSeek.addEventListener('focus', updateBrowserProgress);
mediaSeek.addEventListener('change', commitSeek);
mediaSeek.addEventListener('pointerup', commitSeek);
mediaSeek.addEventListener('keydown', (event) => {
  if (!browserMedia?.timeline?.seek || !['ArrowLeft', 'ArrowRight'].includes(event.key)) return;
  event.preventDefault();
  mediaSeek.valueAsNumber += event.key === 'ArrowRight' ? 5 : -5;
  scrubPosition = readSeekPosition();
  commitSeek();
});

mediaSeek.addEventListener('pointercancel', () => {
  scrubPosition = undefined;
  updateBrowserProgress();
});

function renderPlayback() {
  const playing = pendingPlayback?.playing ?? Boolean(browserMedia?.playing);
  const wasPlaying = browserPlayer.dataset.playing === 'true';
  if (wasPlaying !== playing) {
    for (const animation of waveReset) animation.cancel();
    waveReset = [];
    waveBloom?.cancel();
    waveBloom = undefined;
    const expandedWaveVisible = wantsExpanded && !browserPlayer.closest('[hidden], [inert]');
    const orbWaveVisible = !wantsExpanded && compactBrowser.dataset.visible === 'true';
    const visibleBars = expandedWaveVisible ? waveBars : (orbWaveVisible ? miniBars : []);
    const frames = islandVisible && wasPlaying && !reducedMotion.matches
      ? visibleBars.map((bar) => {
        const frame = getComputedStyle(bar);
        return { transform: frame.transform, opacity: frame.opacity };
      })
      : [];
    browserPlayer.dataset.playing = String(playing);
    compactBrowser.dataset.playing = String(playing);
    if (frames.length) {
      const currentReset = frames.map((frame, index) => visibleBars[index].animate([
        frame,
        { transform: 'scaleY(.20)', opacity: 0.55 },
      ], { duration: 240, easing: EASE_OUT }));
      waveReset = currentReset;
      let remaining = currentReset.length;
      const clearWaveReset = () => {
        if (--remaining === 0 && waveReset === currentReset) {
          waveReset = [];
        }
      };
      for (const animation of currentReset) {
        animation.addEventListener('finish', clearWaveReset, { once: true });
        animation.addEventListener('cancel', clearWaveReset, { once: true });
      }
    } else if (playing && islandVisible && !reducedMotion.matches) {
      const targetWave = expandedWaveVisible ? mediaWaveEl : (orbWaveVisible ? miniWaveEl : null);
      if (targetWave) {
        const bloom = targetWave.animate([
          { transform: 'scaleY(0.36)', opacity: 0.65 },
          { transform: 'scaleY(1)', opacity: 1 },
        ], { duration: 190, easing: EASE_OUT });
        waveBloom = bloom;
        const clearBloom = () => {
          if (waveBloom === bloom) waveBloom = undefined;
        };
        bloom.addEventListener('finish', clearBloom, { once: true });
        bloom.addEventListener('cancel', clearBloom, { once: true });
      }
    }
  }

  browserPlay.disabled = !browserMedia?.canToggle;
  const label = playing ? 'Pause media' : 'Play media';
  if (browserPlay.getAttribute('aria-label') !== label) {
    browserPlay.setAttribute('aria-label', label);
  }
}

function clearPlaybackIntent() {
  clearTimeout(playbackTimeout);
  pendingPlayback = undefined;
}

browserPlay.addEventListener('click', () => {
  if (!browserMedia?.canToggle) return;
  const playing = !(pendingPlayback?.playing ?? browserMedia.playing);
  clearPlaybackIntent();
  const position = pendingSeek?.position ?? (mediaClock ? timelinePosition(mediaClock, Date.now()) : undefined);
  pendingPlayback = { playing, position, sessionKey: browserMedia.sessionKey };
  renderPlayback();
  updateBrowserProgress();
  desktopWindow.setBrowserPlayback(playing, browserMedia.sessionKey);
  playbackTimeout = setTimeout(() => {
    clearPlaybackIntent();
    renderPlayback();
    updateBrowserProgress();
  }, 1500);
});

function skipTrack(direction) {
  const supported = direction === 'previous' ? browserMedia?.canPrevious : browserMedia?.canNext;
  if (!supported) return;
  const { sessionKey, timeline } = browserMedia;
  pendingSkip = { at: Date.now(), updatedAt: timeline?.updatedAt ?? 0 };
  pendingSeek = undefined;
  scrubPosition = undefined;
  clearPlaybackIntent();
  renderPlayback();
  desktopWindow.skipBrowserTrack(direction, sessionKey);
  updateBrowserProgress();
}

browserPrevious.addEventListener('click', () => skipTrack('previous'));
browserNext.addEventListener('click', () => skipTrack('next'));
mediaSourceSwitch.addEventListener('click', (event) => {
  const sources = browserMedia?.sources;
  if (!Array.isArray(sources) || sources.length < 2) return;
  const currentIndex = Math.max(0, sources.findIndex((item) => item.active));
  const nextSource = sources[(currentIndex + 1) % sources.length];
  if (nextSource?.id) desktopWindow.selectMediaSource?.(nextSource.id);
  if (event.detail > 0) mediaSourceSwitch.blur();
});
browserArtwork.addEventListener('error', () => { browserArtwork.dataset.visible = 'false'; });
compactBrowserArtwork.addEventListener('error', () => {
  if (compactBrowserArtwork.hidden) return;
  compactBrowserArtwork.hidden = true;
  compactBrowserArtwork.removeAttribute('src');
  measureCompactWidth();
});

window.islandWindow.onBrowserMedia((session) => {
  const sessionChanged = browserMedia?.sessionKey !== session?.sessionKey;
  const hasArtworkField = Boolean(session && Object.hasOwn(session, 'artwork'));
  const artwork = hasArtworkField ? session.artwork : (sessionChanged ? null : browserMedia?.artwork ?? null);
  const artworkChanged = artwork !== (browserMedia?.artwork ?? null);
  if (session && browserMedia && islandVisible && wantsExpanded && !reducedMotion.matches
    && island.dataset.panel === 'panel-media'
    && (sessionChanged || session.title !== browserMedia.title || artworkChanged)) {
    trackMetaMotion?.cancel();
    previousTrackMotion?.cancel();
    trackMeta.parentNode.querySelector('.previous-track')?.remove();
    const metaWidth = trackMeta.offsetWidth;
    const previous = trackMeta.cloneNode(true);
    previous.querySelectorAll('[id]').forEach((node) => node.removeAttribute('id'));
    previous.classList.add('previous-track');
    previous.setAttribute('aria-hidden', 'true');
    if (metaWidth > 0) previous.style.width = `${metaWidth}px`;
    trackMeta.after(previous);
    previousTrackMotion = previous.animate([
      { opacity: 1, transform: 'translate3d(0, 0, 0)' },
      { opacity: 0, transform: 'translate3d(0, -3px, 0)' },
    ], { duration: 140, easing: EASE_EXIT });
    previousTrackMotion.onfinish = () => previous.remove();
    trackMetaMotion = trackMeta.animate([
      { opacity: 0, transform: 'translate3d(0, 4px, 0)' },
      { opacity: 1, transform: 'translate3d(0, 0, 0)' },
    ], { duration: 170, easing: EASE_OUT });
  }
  browserMedia = session && { ...session, artwork };
  browserPrevious.disabled = !session?.canPrevious;
  browserNext.disabled = !session?.canNext;
  if (pendingPlayback && (pendingPlayback.sessionKey !== session?.sessionKey
    || pendingPlayback.playing === session?.playing)) clearPlaybackIntent();
  const hasSession = Boolean(session);
  mediaIdle.dataset.visible = String(!hasSession);
  mediaIdle.inert = hasSession;
  browserPlayer.dataset.visible = String(hasSession);
  browserPlayer.inert = !hasSession;
  renderPlayback();

  if (session) {
    const title = session.title || `${session.browser || 'Media'} playback`;
    if (browserTitle.textContent !== title) {
      browserTitle.textContent = title;
      compactBrowserTitle.textContent = title;
    }
    const status = [session.artist, session.browser].filter(Boolean).join(' · ');
    if (browserStatus.textContent !== status) {
      browserStatus.textContent = status;
    }
    if (browserArtIcon) setIcon(browserArtIcon, session.kind === 'video' ? 'video' : 'music-2');
    const sources = Array.isArray(session.sources) ? session.sources : [];
    const hasMultiple = sources.length > 1;
    mediaSourceSwitch.dataset.visible = String(hasMultiple);
    mediaSourceSwitch.inert = !hasMultiple;
    if (hasMultiple) {
      const activeIdx = Math.max(0, sources.findIndex((item) => item.active));
      const nextSource = sources[(activeIdx + 1) % sources.length];
      mediaSourceCount.textContent = `${activeIdx + 1}/${sources.length}`;
      const switchLabel = `Switch to ${nextSource?.name || 'next source'} (${sources.length} active sources)`;
      mediaSourceSwitch.setAttribute('aria-label', switchLabel);
    }
    if (typeof session.audioLevel === 'number' && Number.isFinite(session.audioLevel)) {
      const level = Math.max(0, Math.min(1, session.audioLevel));
      browserPlayer.style.setProperty('--wave-gain', (0.38 + level * 0.78).toFixed(2));
    } else if (sessionChanged) {
      browserPlayer.style.setProperty('--wave-gain', '1');
    }
  } else {
    mediaSourceSwitch.dataset.visible = 'false';
    mediaSourceSwitch.inert = true;
    browserPlayer.style.setProperty('--wave-gain', '1');
  }

  if (artworkChanged) {
    browserArtwork.dataset.visible = String(Boolean(artwork));
    if (artwork) {
      browserArtwork.src = artwork;
      compactBrowserArtwork.src = artwork;
      compactBrowserArtwork.hidden = false;
    } else {
      browserArtwork.removeAttribute('src');
      if (hasSession) {
        compactBrowserArtwork.hidden = true;
        compactBrowserArtwork.removeAttribute('src');
      }
    }
  }
  syncMediaTimeline(sessionChanged);
  updateBrowserProgress();
  updateCompactDetails();
  if (artworkChanged && !artwork && !hasSession) {
    compactBrowserArtwork.hidden = true;
    compactBrowserArtwork.removeAttribute('src');
  }
});

function readSaved(key) {
  try {
    return JSON.parse(localStorage.getItem(key));
  } catch {
    return null;
  }
}

function writeSaved(key, value) {
  try {
    localStorage.setItem(key, value);
    return true;
  } catch {
    return false;
  }
}

function makeEditable(label, value, name, commit) {
  label.classList.add('editable');
  label.tabIndex = 0;
  const edit = () => {
    if (label.hidden) return;
    const input = document.createElement('textarea');
    input.className = 'inline-edit';
    input.rows = 1;
    input.maxLength = Math.max(180, value.length);
    input.setAttribute('aria-label', name);
    input.value = value;
    label.hidden = true;
    label.after(input);
    input.focus();
    input.select();
    input.addEventListener('input', () => {
      // The editor wraps visually, but a task or calendar entry is still one line.
      if (input.value.includes('\n')) {
        const { selectionStart, selectionEnd } = input;
        input.value = input.value.replaceAll('\n', ' ');
        input.setSelectionRange(selectionStart, selectionEnd);
      }
    });
    let cancelled = false;
    let returnFocus = label;
    input.addEventListener('keydown', (event) => {
      if (event.isComposing || !['Enter', 'Escape'].includes(event.key)) return;
      event.stopPropagation();
      event.preventDefault();
      cancelled = event.key === 'Escape';
      input.blur();
      // Changing an event time can move its row outside the popup viewport.
      if (returnFocus.isConnected) returnFocus.focus({ preventScroll: returnFocus === label });
    });
    input.addEventListener('blur', () => {
      const text = input.value.trim();
      input.remove();
      label.hidden = false;
      if (!cancelled && text && text !== value) {
        value = text;
        returnFocus = commit(text) ?? label;
      }
    }, { once: true });
  };
  label.addEventListener('dblclick', edit);
  label.addEventListener('keydown', (event) => {
    if (event.key === 'F2' || event.key === 'Enter') {
      event.preventDefault();
      edit();
    }
  });
  return edit;
}

const calendarKey = 'island.calendar.events';
const savedEvents = readSaved(calendarKey);
const calendarEvents = Object.create(null);
for (const [key, value] of Object.entries(savedEvents ?? {})) {
  if (/^\d{4}-\d{2}-\d{2}$/.test(key) && Array.isArray(value)) {
    const events = value.map((event) => {
      if (typeof event === 'string' && event.trim()) return { text: event.trim(), done: false };
      if (event && typeof event.text === 'string' && event.text.trim()) {
        return { text: event.text.trim(), done: Boolean(event.done) };
      }
      return null;
    }).filter(Boolean);
    if (events.length) calendarEvents[key] = events;
  }
}

const calendarMonthButton = byId('calendar-month');
const previousMonthButton = byId('previous-month');
const nextMonthButton = byId('next-month');
const calendarGridView = byId('calendar-grid-view');
const calendarWeekdays = byId('calendar-weekdays');
const calendarDays = byId('calendar-days');
const calendarPicker = byId('calendar-picker');
const calendarPopup = byId('calendar-popup');
const calendarPanels = expandedView.querySelector('.panels');
const calendarNav = expandedView.querySelector('.tabs');
const selectedDate = byId('calendar-date');
const eventForm = byId('event-form');
const eventInput = byId('event-input');
const eventTimePill = byId('event-time-pill');
const eventTimeSep = byId('event-time-sep');
let eventTime = null;
const eventScrollWrap = byId('event-scroll-wrap');
const eventScroll = byId('event-scroll');
const eventList = byId('event-list');
const addEventButton = byId('add-event');
const monthlyCount = byId('monthly-count');
const monthlyScroll = byId('monthly-scroll');
const monthlyList = byId('monthly-list');
const monthlyArchive = byId('monthly-archive');
const monthlyArchiveToggle = byId('monthly-archive-toggle');
const monthlyArchiveBody = byId('monthly-archive-body');
const monthlyArchiveCount = byId('monthly-archive-count');
const monthlyArchivedList = byId('monthly-archived-list');
let monthlyClearTimeout;
let calendarNudgeMotion;
const monthFormat = new Intl.DateTimeFormat(undefined, { month: 'long', year: 'numeric' });
const shortMonthFormat = new Intl.DateTimeFormat(undefined, { month: 'short' });
const dateFormat = new Intl.DateTimeFormat(undefined, { dateStyle: 'full' });
const dayFormat = new Intl.DateTimeFormat(undefined, { weekday: 'short', month: 'short', day: 'numeric' });
const monthDayFormat = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' });
const weekdayFormat = new Intl.DateTimeFormat(undefined, { weekday: 'short' });
const firstWeekday = (new Intl.Locale(weekdayFormat.resolvedOptions().locale).getWeekInfo?.().firstDay ?? 1) % 7;
let todayKey = dateKey(new Date());
let viewMonth = monthStart(new Date());
let monthPickerOpen = false;
let pickerYear = viewMonth.getFullYear();
let selectedDay = null;
let monthlyOpener;
let monthHasEvents = false;
let archivedExpanded = false;
let archivedEvents = [];
let renderedMonth;
let addEventMotion;
let reminderTimeout;
let lastReminderMinute;

function dayEntries(date) {
  return (calendarEvents[date] ?? []).map((entry, index) => {
    const match = entry.text.match(/^((?:[01]\d|2[0-3]):[0-5]\d)\s+(.+)$/);
    return { date, index, entry, done: entry.done, time: match?.[1], title: match?.[2] ?? entry.text };
  }).sort((a, b) => (a.time ?? '24:00').localeCompare(b.time ?? '24:00'));
}

function updateReminder(now) {
  const nowMin = Math.floor(now.getTime() / 60000) * 60000;
  const horizonMs = nowMin + 48 * 3600000;
  let hasUpcoming = false;
  let hasSoon = false;

  // Walk local dates through the absolute 48-hour boundary, including a DST change.
  for (let dayOffset = 0; ; dayOffset++) {
    const day = localDate(now.getFullYear(), now.getMonth(), now.getDate() + dayOffset);
    if (day.setHours(0, 0, 0, 0) > horizonMs) break;
    for (const item of dayEntries(dateKey(day))) {
      if (item.done) continue;
      if (item.time) {
        const [h, m] = item.time.split(':').map(Number);
        const startMs = new Date(day.getFullYear(), day.getMonth(), day.getDate(), h, m).getTime();
        const diffMs = startMs - nowMin;
        if (diffMs >= 0 && diffMs <= 48 * 3600000) hasUpcoming = true;
        if (diffMs >= 0 && diffMs <= 15 * 60000) hasSoon = true;
      } else {
        hasUpcoming = true;
      }
    }
  }

  const reminderLabel = hasSoon ? 'Event within 15 minutes' : hasUpcoming ? 'Event within 48 hours' : '';
  compactTimeDot.hidden = !hasUpcoming;
  const clockLabel = reminderLabel ? `${compactTimeText.textContent}, ${reminderLabel}` : '';
  if (compactTime.dataset.label !== clockLabel) {
    compactTime.dataset.label = clockLabel;
    updateCompactDetails();
  }
  compactTime.toggleAttribute('data-reminder-soon', hasSoon);

  if (wantsExpanded && compactEvent.hidden) return;
  const upcoming = new Date(now.getTime() + 5 * 60000);
  const time = `${padTime(upcoming.getHours())}:${padTime(upcoming.getMinutes())}`;
  const date = dateKey(upcoming);
  const due = dayEntries(date).filter((item) => !item.done && item.time === time);
  const next = due[0];
  if (!next || !islandVisible) {
    if (!compactEvent.hidden) {
      setCompactSegmentVisible(compactEvent, false);
      updateCompactDetails();
    }
    return;
  }
  if (compactEvent.hidden && lastReminderMinute === date + time) return;
  compactEvent.dataset.date = date;
  const suffix = due.length > 1 ? ` +${due.length - 1}` : '';
  const displayTime = formatClockTime(upcoming);
  compactEventTime.textContent = displayTime;
  compactEventTitle.textContent = `${next.title}${suffix}`;
  compactEvent.dataset.label = `${displayTime} ${next.title}${suffix}`;
  if (!compactEvent.hidden) return;
  lastReminderMinute = date + time;
  setCompactSegmentVisible(compactEvent, true);
  updateCompactDetails();
  clearTimeout(reminderTimeout);
  reminderTimeout = setTimeout(() => {
    setCompactSegmentVisible(compactEvent, false);
    updateCompactDetails();
  }, 8000);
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

function markCalendarDates(newEventDate) {
  const preferredKey = selectedDay ?? (calendarDays.contains(document.activeElement)
    ? document.activeElement.dataset.date : todayKey);
  const tabStop = [...calendarDays.children].find((button) => button.dataset.date === preferredKey)
    ?? calendarDays.firstElementChild;
  for (const button of calendarDays.children) {
    const { date: key } = button.dataset;
    const count = calendarEvents[key]?.length ?? 0;
    button.tabIndex = button === tabStop ? 0 : -1;
    button.toggleAttribute('data-events', count > 0);
    button.toggleAttribute('data-archived', count > 0 && calendarEvents[key].every((entry) => entry.done));
    if (key === newEventDate) button.setAttribute('data-dot-pop', '');
    if (!count) button.removeAttribute('data-dot-pop');
    button.setAttribute('aria-pressed', key === selectedDay);
    if (key === todayKey) button.setAttribute('aria-current', 'date');
    else button.removeAttribute('aria-current');
    const label = dateFormat.format(keyDate(key));
    button.setAttribute('aria-label', count ? `${label}, ${count} ${count === 1 ? 'event' : 'events'}` : label);
  }
}

function renderCalendar(direction = 0) {
  const year = viewMonth.getFullYear();
  const month = viewMonth.getMonth();
  const offset = (viewMonth.getDay() - firstWeekday + 7) % 7;
  const daysInMonth = localDate(year, month + 1, 0).getDate();
  const rows = Math.ceil((offset + daysInMonth) / 7);
  hoverZone.style.setProperty('--calendar-rows', rows);
  const buttons = [];
  calendarMonthButton.textContent = monthFormat.format(viewMonth);
  for (let day = 1; day <= daysInMonth; day++) {
    const date = localDate(year, month, day);
    const button = document.createElement('button');
    button.className = 'calendar-day';
    button.type = 'button';
    if (day === 1 && offset > 0) button.style.gridColumnStart = String(offset + 1);
    button.dataset.date = dateKey(date);
    button.textContent = day;
    buttons.push(button);
  }
  calendarDays.replaceChildren(...buttons);
  markCalendarDates();
  if (direction && wantsExpanded && islandVisible && !reducedMotion.matches) {
    calendarNudgeMotion?.cancel();
    calendarNudgeMotion = calendarDays.animate([
      { opacity: 0.2, transform: `translate3d(${direction * 8}px, 0, 0)` },
      { opacity: 1, transform: 'translate3d(0, 0, 0)' },
    ], { duration: 150, easing: EASE_OUT });
  }
  renderMonthlyEvents(undefined, true);
  sendPointerRegion();
}

function updateOverflow(scroll) {
  const remaining = scroll.scrollHeight - scroll.clientHeight - scroll.scrollTop;
  scroll.toggleAttribute('data-scrolled', scroll.scrollTop > 1);
  scroll.toggleAttribute('data-more', remaining > 1);
}

function updateMonthlyVisibility() {
  const visible = wantsExpanded && island.dataset.panel === 'panel-calendar' && monthHasEvents;
  monthlyWindow.toggleAttribute('data-visible', visible);
  monthlyWindow.inert = !visible || eventPopupOpen;
  sendPointerRegion();
}

function createMonthlyRow({ date, index, entry, time, title, done }, added) {
  const row = document.createElement('li');
  row.dataset.date = date;
  row.dataset.index = index;
  row.dataset.time = time ?? '24:00';
  const body = document.createElement('div');
  body.className = 'monthly-item-body';
  const meta = document.createElement('div');
  const day = document.createElement('time');
  day.dateTime = date;
  day.textContent = monthDayFormat.format(keyDate(date));
  meta.className = 'muted monthly-meta';
  meta.append(day);
  if (time) {
    const timeLabel = document.createElement('time');
    timeLabel.dateTime = time;
    timeLabel.textContent = time;
    meta.append(timeLabel);
  }
  const label = document.createElement('span');
  label.className = 'monthly-title';
  label.textContent = title;
  label.tabIndex = 0;
  const openCurrentPopup = () => {
    const currentIndex = calendarEvents[date]?.indexOf(entry) ?? -1;
    if (currentIndex >= 0) openEventPopup(date, currentIndex);
  };
  label.addEventListener('dblclick', openCurrentPopup);
  label.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter' && event.key !== 'F2') return;
    event.preventDefault();
    openCurrentPopup();
  });
  body.append(meta, label);

  const actions = document.createElement('div');
  actions.className = 'monthly-item-actions';

  const toggleDone = document.createElement('button');
  toggleDone.className = 'monthly-action';
  toggleDone.type = 'button';
  toggleDone.setAttribute('aria-label', done ? `Restore ${title}` : `Mark ${title} done`);
  const doneIcon = createIcon(done ? 'rotate-ccw' : 'check');
  toggleDone.append(doneIcon);
  toggleDone.addEventListener('click', (event) => updateEntry(event, false));

  const remove = document.createElement('button');
  remove.className = 'monthly-action';
  remove.type = 'button';
  remove.setAttribute('aria-label', `Delete ${title}`);
  const removeIcon = createIcon('trash-2');
  remove.append(removeIcon);
  remove.addEventListener('click', (event) => updateEntry(event, true));

  function updateEntry(event, deleting) {
    if (row.hasAttribute('data-leaving')) return;
    const dayEvents = calendarEvents[date];
    const currentIndex = dayEvents ? dayEvents.indexOf(entry) : -1;
    if (currentIndex < 0) return;
    const list = row.parentElement;
    const position = list ? Array.prototype.indexOf.call(list.children, row) : -1;
    const keyboard = event.detail === 0;
    const month = dateKey(viewMonth).slice(0, 7);
    const totalEvents = Object.keys(calendarEvents)
      .filter((key) => key.startsWith(`${month}-`))
      .reduce((sum, key) => sum + calendarEvents[key].length, 0);

    // Mutate and persist immediately so closing Island, switching months, or
    // rapidly triggering sibling rows never drops or corrupts calendar data.
    if (deleting) {
      dayEvents.splice(currentIndex, 1);
      if (!dayEvents.length) delete calendarEvents[date];
    } else {
      entry.done = !entry.done;
    }
    const rowMonth = date.slice(0, 7);
    persistCalendar();
    renderEvents();

    const focusNeighbor = () => {
      if (!keyboard) return;
      let neighbor = list?.children[position];
      while (neighbor?.inert) neighbor = neighbor.nextElementSibling;
      if (!neighbor) neighbor = [...(list?.children ?? [])].reverse().find((el) => !el.inert);
      const fallback = monthlyArchive.hidden ? calendarMonthButton : monthlyArchiveToggle;
      (neighbor?.querySelector('.monthly-title') ?? fallback).focus();
    };

    // Let the entire monthly card fade cleanly when removing the month's final event.
    if (deleting && totalEvents <= 1) {
      renderMonthlyEvents();
      focusNeighbor();
      return;
    }

    if (renderedMonth === rowMonth) {
      const monthEvents = Object.keys(calendarEvents)
        .filter((key) => key.startsWith(`${rowMonth}-`))
        .sort()
        .flatMap(dayEntries);
      archivedEvents = monthEvents.filter((item) => item.done);
      monthHasEvents = monthEvents.length > 0;
      const activeCount = monthEvents.length - archivedEvents.length;
      monthlyCount.textContent = activeCount ? `${activeCount} open` : '';
      monthlyArchive.hidden = archivedEvents.length === 0;
      monthlyArchiveCount.textContent = String(archivedEvents.length);
      updateMonthlyVisibility();
    }

    const finish = () => {
      const stillActive = renderedMonth === rowMonth && row.isConnected && row.parentElement === list;
      row.remove();
      if (!stillActive) return;
      const anyLeaving = monthlyList.querySelector('[data-leaving]')
        || monthlyArchivedList.querySelector('[data-leaving]');
      if (!anyLeaving) renderMonthlyEvents();
      else updateOverflow(monthlyScroll);
      focusNeighbor();
    };

    if (!reducedMotion.matches && islandVisible) {
      row.inert = true;
      row.setAttribute('data-leaving', '');
      const height = row.offsetHeight;
      const exit = row.animate([
        { height: `${height}px`, opacity: 1, transform: 'translate3d(0, 0, 0)' },
        { height: '0px', opacity: 0, transform: 'translate3d(-5px, 0, 0)', paddingTop: '0px', paddingBottom: '0px' },
      ], { duration: 165, easing: EASE_EXIT });
      let settled = false;
      const done = () => {
        if (settled) return;
        settled = true;
        finish();
      };
      exit.onfinish = done;
      exit.oncancel = done;
    } else {
      finish();
    }
  }

  actions.append(toggleDone, remove);
  row.append(body, actions);
  if (date === added?.date && index === added.index) {
    row.classList.add('event-arrival');
  }
  return row;
}

function renderMonthlyEvents(added, resetScroll = false) {
  clearTimeout(monthlyClearTimeout);
  monthlyClearTimeout = undefined;
  const month = dateKey(viewMonth).slice(0, 7);
  const changed = renderedMonth !== month;
  if (changed) archivedExpanded = false;
  renderedMonth = month;
  const events = Object.keys(calendarEvents).filter((date) => date.startsWith(`${month}-`)).sort()
    .flatMap(dayEntries);

  const previousScroll = changed || resetScroll ? 0 : monthlyScroll.scrollTop;
  archivedEvents = events.filter((item) => item.done);
  monthHasEvents = events.length > 0;
  if (!monthHasEvents) {
    const wasVisible = monthlyWindow.hasAttribute('data-visible');
    updateMonthlyVisibility();
    const clear = () => {
      monthlyClearTimeout = undefined;
      if (monthHasEvents) return;
      monthlyList.replaceChildren();
      monthlyArchivedList.replaceChildren();
      monthlyArchive.hidden = true;
    };
    // Keep the last row rendered while the companion surface fades out.
    if (wasVisible && !reducedMotion.matches) monthlyClearTimeout = setTimeout(clear, 160);
    else clear();
    return;
  }
  monthlyArchivedList.replaceChildren();
  const activeEvents = events.filter((item) => !item.done);
  const activeRows = activeEvents.map((item) => createMonthlyRow(item, added));

  monthlyCount.textContent = activeEvents.length ? `${activeEvents.length} open` : '';
  monthlyList.replaceChildren(...activeRows);
  monthlyArchive.hidden = archivedEvents.length === 0;
  monthlyArchiveCount.textContent = String(archivedEvents.length);
  updateMonthlyArchive();
  updateMonthlyVisibility();
  // The date popup reveals a new entry. Keep the monthly list where the user left it.
  monthlyScroll.scrollTop = previousScroll;
  updateOverflow(monthlyScroll);
}

function updateMonthlyArchive() {
  if (archivedExpanded && !monthlyArchivedList.childElementCount) {
    monthlyArchivedList.replaceChildren(...archivedEvents.map((item) => createMonthlyRow(item)));
  }
  monthlyArchiveToggle.setAttribute('aria-expanded', String(archivedExpanded));
  monthlyArchiveBody.dataset.open = String(archivedExpanded);
  monthlyArchiveBody.inert = !archivedExpanded;
}

monthlyArchiveToggle.addEventListener('click', (event) => {
  archivedExpanded = !archivedExpanded;
  updateMonthlyArchive();
  updateOverflow(monthlyScroll);
  sendPointerRegion();
  if (event.detail > 0) monthlyArchiveToggle.blur();
});
monthlyArchiveBody.addEventListener('transitionend', (event) => {
  if (event.target === monthlyArchiveBody && event.propertyName === 'grid-template-rows') {
    sendPointerRegion();
  }
});

function persistCalendar(added) {
  writeSaved(calendarKey, JSON.stringify(calendarEvents));
  updateReminder(new Date());
  markCalendarDates(added?.first ? added.date : undefined);
}

function saveCalendar(added) {
  persistCalendar(added);
  renderEvents(added?.index);
  renderMonthlyEvents(added);
}

function renderEvents(addedIndex, editIndex) {
  if (!selectedDay) return;
  const day = selectedDay;
  selectedDate.textContent = dayFormat.format(keyDate(day));
  let startEdit;
  const rows = dayEntries(day).map(({ entry, index, time, title }, position) => {
    const item = document.createElement('li');
    if (index === addedIndex) item.classList.add('event-arrival');
    const label = document.createElement('span');
    const remove = document.createElement('button');
    const icon = createIcon('x');
    if (time) {
      const stamp = document.createElement('time');
      stamp.dateTime = time;
      stamp.textContent = time;
      label.append(stamp);
    }
    label.append(title);
    const edit = makeEditable(label, entry.text, 'Edit event', (text) => {
      entry.text = text;
      saveCalendar();
      const currentIndex = calendarEvents[day]?.indexOf(entry) ?? -1;
      return eventList.querySelector(`[data-index="${currentIndex}"] .editable`);
    });
    item.dataset.index = index;
    if (index === editIndex) startEdit = edit;
    if (entry.done) label.classList.add('muted');
    remove.className = 'icon-button event-remove';
    remove.type = 'button';
    remove.setAttribute('aria-label', `Remove event ${entry.text}`);
    remove.append(icon);
    remove.addEventListener('click', () => {
      if (item.hasAttribute('data-leaving')) return;
      const dayEvents = calendarEvents[day];
      const currentIndex = dayEvents ? dayEvents.indexOf(entry) : -1;
      if (currentIndex < 0) return;
      const hadMultiple = dayEvents.length > 1;
      // Mutate and persist immediately so closing the popup or rapid sibling
      // deletes never drop or splice the wrong entry.
      dayEvents.splice(currentIndex, 1);
      if (!dayEvents.length) delete calendarEvents[day];
      persistCalendar();
      renderMonthlyEvents();
      const finish = () => {
        const sameList = day === selectedDay && item.parentElement === eventList;
        item.remove();
        if (!sameList || eventList.querySelector('[data-leaving]')) return;
        renderEvents();
        if (!eventPopupOpen) return;
        const remaining = eventList.children.length;
        const target = remaining
          ? eventList.children[Math.min(position, remaining - 1)]?.querySelector('button')
          : null;
        (target ?? eventInput).focus({ preventScroll: true });
      };
      if (hadMultiple && !reducedMotion.matches && islandVisible) {
        item.inert = true;
        item.setAttribute('data-leaving', '');
        const height = item.offsetHeight;
        const exit = item.animate([
          { height: `${height}px`, opacity: 1, transform: 'translate3d(0, 0, 0)' },
          { height: '0px', opacity: 0, transform: 'translate3d(-5px, 0, 0)', paddingTop: '0px', paddingBottom: '0px' },
        ], { duration: 165, easing: EASE_EXIT });
        let settled = false;
        const done = () => {
          if (settled) return;
          settled = true;
          finish();
        };
        exit.onfinish = done;
        exit.oncancel = done;
      } else {
        finish();
      }
    });
    item.append(label, remove);
    return item;
  });
  eventList.replaceChildren(...rows);
  const hasRows = rows.length > 0;
  eventScrollWrap.dataset.visible = String(hasRows);
  eventScrollWrap.inert = !hasRows;
  startEdit?.();
  eventList.querySelector('.event-arrival')?.scrollIntoView({ block: 'nearest' });
  updateOverflow(eventScroll);
}

function focusCalendarDay(button) {
  calendarDays.querySelector('[tabindex="0"]')?.setAttribute('tabindex', '-1');
  button.tabIndex = 0;
  button.focus({ preventScroll: true });
}

function setEventTime(value) {
  eventTime = value;
  eventTimePill.textContent = value ?? '';
  eventTimePill.hidden = eventTimeSep.hidden = !value;
  eventInput.placeholder = value ? 'Event title' : 'Add an event';
  // Reserve the same six characters for "HH:MM " in both editing states.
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
  const match = !eventTime && eventInput.value.match(/^((?:[01]\d|2[0-3]):[0-5]\d)\s+(.*)$/);
  if (match && eventInput.selectionStart >= 6) {
    const prefix = eventInput.value.length - match[2].length;
    const { selectionStart, selectionEnd, selectionDirection } = eventInput;
    eventInput.value = match[2];
    eventInput.setSelectionRange(Math.max(0, selectionStart - prefix), Math.max(0, selectionEnd - prefix), selectionDirection);
    setEventTime(match[1]);
  }
  addEventButton.disabled = !eventInput.value.trim();
}
eventInput.addEventListener('input', updateEventField);
eventInput.addEventListener('compositionend', updateEventField);
eventInput.addEventListener('selectionchange', (event) => {
  // Moving back into the title after editing the time need not insert a character.
  if (!eventTime && eventInput.selectionStart >= 6) updateEventField(event);
});

eventInput.addEventListener('keydown', (event) => {
  if (!event.isComposing && event.key === 'Backspace' && eventTime
    && eventInput.selectionStart === 0 && eventInput.selectionEnd === 0) {
    event.preventDefault();
    releaseEventTimeToInput();
  }
});

eventTimePill.addEventListener('click', () => releaseEventTimeToInput());

let overlayCloseTimeout;
let overlayCloseTransitionHandler;

function clearOverlayClosingState() {
  clearTimeout(overlayCloseTimeout);
  overlayCloseTimeout = undefined;
  if (overlayCloseTransitionHandler) {
    calendarOverlay.removeEventListener('transitionend', overlayCloseTransitionHandler);
    overlayCloseTransitionHandler = undefined;
  }
  calendarOverlay.removeAttribute('data-closing');
}

function openEventPopup(key, editIndex) {
  clearTimeout(leaveTimeout);
  clearOverlayClosingState();
  selectedDay = key;
  monthlyOpener = editIndex === undefined ? null : calendarEvents[key][editIndex];
  eventInput.value = '';
  setEventTime(null);
  markCalendarDates();
  eventPopupOpen = true;
  calendarOverlay.dataset.open = 'true';
  calendarOverlay.inert = false;
  calendarPanels.inert = true;
  calendarNav.inert = true;
  updateMonthlyVisibility();
  eventScroll.scrollTop = 0;
  renderEvents(undefined, editIndex);
  if (editIndex === undefined) eventInput.focus({ preventScroll: true });
}

function closeEventPopup() {
  if (!eventPopupOpen) return;
  clearOverlayClosingState();
  const opener = calendarDays.querySelector(`[data-date="${selectedDay}"]`);
  const index = monthlyOpener ? calendarEvents[selectedDay]?.indexOf(monthlyOpener) : -1;
  const monthlyLabel = index >= 0 && monthlyWindow.querySelector(
    `[data-date="${selectedDay}"][data-index="${index}"] .monthly-title`);
  monthlyOpener = null;
  eventPopupOpen = false;
  calendarOverlay.dataset.closing = 'true';
  calendarOverlay.dataset.open = 'false';
  calendarOverlay.inert = true;
  overlayCloseTransitionHandler = (event) => {
    if (event.target === calendarOverlay && event.propertyName === 'opacity') {
      clearOverlayClosingState();
    }
  };
  calendarOverlay.addEventListener('transitionend', overlayCloseTransitionHandler);
  overlayCloseTimeout = setTimeout(clearOverlayClosingState, 150);
  calendarPanels.inert = false;
  calendarNav.inert = false;
  updateMonthlyVisibility();
  selectedDay = null;
  markCalendarDates();
  if (monthlyLabel) {
    // A time edit may have sorted the row out of view. Keep the list in place
    // without returning keyboard focus to an invisible control.
    const row = monthlyLabel.getBoundingClientRect();
    const viewport = monthlyScroll.getBoundingClientRect();
    const visible = row.bottom > viewport.top && row.top < viewport.bottom;
    (visible ? monthlyLabel : monthlyScroll).focus({ preventScroll: true });
  } else if (opener) focusCalendarDay(opener);
  if (!pointerInside) scheduleCollapse();
}

calendarOverlay.addEventListener('click', (event) => {
  if (event.target === calendarOverlay) closeEventPopup();
});
byId('close-events').addEventListener('click', closeEventPopup);
calendarPopup.addEventListener('keydown', (event) => {
  if (event.key !== 'Tab') return;
  const controls = [...calendarPopup.querySelectorAll('button, input, textarea, [tabindex="0"]')]
    .filter((control) => !control.disabled && !control.closest('[hidden], [inert]'));
  const first = controls[0];
  const last = controls.at(-1);
  if ((!event.shiftKey && event.target === last) || (event.shiftKey && event.target === first)) {
    event.preventDefault();
    (event.shiftKey ? last : first).focus();
  }
});

function renderMonthPicker(direction = 0) {
  calendarMonthButton.textContent = String(pickerYear);
  const now = new Date();
  const nowYear = now.getFullYear();
  const nowMonth = now.getMonth();
  const viewYear = viewMonth.getFullYear();
  const viewMonthIndex = viewMonth.getMonth();
  const eventKeys = Object.keys(calendarEvents);
  const buttons = [];
  for (let month = 0; month < 12; month++) {
    const button = document.createElement('button');
    button.className = 'calendar-picker-month';
    button.type = 'button';
    button.dataset.month = String(month);
    const label = shortMonthFormat.format(localDate(pickerYear, month, 1));
    button.textContent = label;
    button.setAttribute('aria-label', monthFormat.format(localDate(pickerYear, month, 1)));
    button.setAttribute('aria-pressed', String(pickerYear === viewYear && month === viewMonthIndex));
    if (pickerYear === nowYear && month === nowMonth) button.setAttribute('aria-current', 'date');
    const prefix = `${String(pickerYear).padStart(4, '0')}-${padTime(month + 1)}-`;
    if (eventKeys.some((key) => key.startsWith(prefix))) button.setAttribute('data-events', '');
    buttons.push(button);
  }
  calendarPicker.replaceChildren(...buttons);
  if (direction && wantsExpanded && islandVisible && !reducedMotion.matches) {
    calendarNudgeMotion?.cancel();
    calendarNudgeMotion = calendarPicker.animate([
      { opacity: 0.2, transform: `translate3d(${direction * 8}px, 0, 0)` },
      { opacity: 1, transform: 'translate3d(0, 0, 0)' },
    ], { duration: 150, easing: EASE_OUT });
  }
}

function setMonthPickerOpen(open) {
  if (monthPickerOpen === open) return;
  monthPickerOpen = open;
  calendarMonthButton.setAttribute('aria-expanded', String(open));
  calendarGridView.dataset.visible = String(!open);
  calendarGridView.inert = open;
  calendarPicker.dataset.visible = String(open);
  calendarPicker.inert = !open;
  if (open) {
    pickerYear = viewMonth.getFullYear();
    previousMonthButton.setAttribute('aria-label', 'Previous year');
    nextMonthButton.setAttribute('aria-label', 'Next year');
    renderMonthPicker();
  } else {
    previousMonthButton.setAttribute('aria-label', 'Previous month');
    nextMonthButton.setAttribute('aria-label', 'Next month');
    calendarMonthButton.textContent = monthFormat.format(viewMonth);
  }
  sendPointerRegion();
}

function showMonth(date, direction = 0) {
  viewMonth = monthStart(date);
  selectedDay = null;
  if (monthPickerOpen) setMonthPickerOpen(false);
  renderCalendar(direction);
}

for (let index = 0; index < 7; index++) {
  const weekday = document.createElement('span');
  weekday.textContent = weekdayFormat.format(localDate(2024, 0, 7 + (firstWeekday + index) % 7));
  calendarWeekdays.append(weekday);
}
previousMonthButton.addEventListener('click', () => {
  if (monthPickerOpen) {
    pickerYear = Math.max(1970, pickerYear - 1);
    renderMonthPicker(-1);
  } else {
    showMonth(monthStart(viewMonth, -1), -1);
  }
});
nextMonthButton.addEventListener('click', () => {
  if (monthPickerOpen) {
    pickerYear = Math.min(2100, pickerYear + 1);
    renderMonthPicker(1);
  } else {
    showMonth(monthStart(viewMonth, 1), 1);
  }
});
calendarMonthButton.addEventListener('click', (event) => {
  setMonthPickerOpen(!monthPickerOpen);
  if (event.detail > 0) calendarMonthButton.blur();
});
calendarMonthButton.addEventListener('contextmenu', (event) => {
  event.preventDefault();
  setMonthPickerOpen(false);
  showMonth(new Date());
});
calendarPicker.addEventListener('click', (event) => {
  const button = event.target.closest('button[data-month]');
  if (!button) return;
  const month = Number(button.dataset.month);
  setMonthPickerOpen(false);
  showMonth(localDate(pickerYear, month, 1));
});
calendarDays.addEventListener('click', (event) => {
  const key = event.target.closest('[data-date]')?.dataset.date;
  if (key) openEventPopup(key);
});
calendarDays.addEventListener('keydown', (event) => {
  const offsets = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 };
  if (!Object.hasOwn(offsets, event.key) || !event.target.dataset.date) return;
  event.preventDefault();
  const current = keyDate(event.target.dataset.date);
  const date = localDate(current.getFullYear(), current.getMonth(), current.getDate() + offsets[event.key]);
  const selector = `[data-date="${dateKey(date)}"]`;
  if (!calendarDays.querySelector(selector)) showMonth(date);
  focusCalendarDay(calendarDays.querySelector(selector));
});
eventForm.addEventListener('submit', (event) => {
  event.preventDefault();
  const raw = eventInput.value.trim();
  if (!raw || !selectedDay) return;
  const text = eventTime ? `${eventTime} ${raw}` : raw;
  const events = calendarEvents[selectedDay] ??= [];
  const index = events.length;
  events.push({ text, done: false });
  eventInput.value = '';
  setEventTime(null);
  saveCalendar({ date: selectedDay, index, first: index === 0 });
  eventInput.focus({ preventScroll: true });
  if (!reducedMotion.matches) {
    addEventMotion?.cancel();
    addEventMotion = addEventButton.animate([
      { scale: 0.92 },
      { scale: 1.03, offset: 0.6 },
      { scale: 1 },
    ], { duration: 150, easing: EASE_OUT });
  }
});
for (const scroll of [eventScroll, monthlyScroll]) {
  const update = () => updateOverflow(scroll);
  scroll.addEventListener('scroll', update);
  new ResizeObserver(update).observe(scroll);
}
renderCalendar();

const timerKey = 'island.timer';
const durationKey = 'island.timer.durations';
const defaultSeconds = { focus: 25 * 60, break: 5 * 60 };
const durationLimitSeconds = { focus: 120 * 60, break: 30 * 60 };
const savedDurations = readSaved(durationKey);
const durationSeconds = {
  focus: validSeconds(savedDurations?.focusSeconds, 'focus')
    ?? validSeconds(Number.isInteger(savedDurations?.focus) ? savedDurations.focus * 60 : null, 'focus')
    ?? defaultSeconds.focus,
  break: validSeconds(savedDurations?.breakSeconds, 'break')
    ?? validSeconds(Number.isInteger(savedDurations?.break) ? savedDurations.break * 60 : null, 'break')
    ?? defaultSeconds.break,
};
const focusPanel = byId('panel-focus');
const focusHeaderRight = byId('focus-header-right');
const sessionSummary = byId('session-summary');
const sessionStepper = byId('session-stepper');
const sessionDec = byId('session-dec');
const sessionInc = byId('session-inc');
const sessionStepperValue = byId('session-stepper-value');
const editDuration = byId('edit-duration');
const focusTimeInput = byId('focus-time-input');
let stepperOpen = false;
let draftSessionTarget = 1;
let stepperMorphAnims = [];
let timeEditing = false;
const focusTime = byId('focus-time');
const focusToggle = byId('focus-toggle');
const focusReset = byId('focus-reset');
const focusStatus = byId('focus-status');
const focusProgressFill = byId('focus-progress-fill');
const sessionPipsEl = byId('session-pips');
const maxSessions = 12;
const sessionPips = Array.from({ length: maxSessions }, () => {
  const pip = document.createElement('span');
  pip.className = 'session-pip';
  sessionPipsEl.append(pip);
  return pip;
});
const sessionClear = byId('session-clear');
const pillTimer = byId('pill-timer');
const pillTimerSvg = byId('pill-timer-svg');
const pillTimerProgress = byId('pill-timer-progress');
const modeButtons = [...document.querySelectorAll('.focus-mode-switch [data-mode]')];
let toneContext;
let bellSetupTimeout;
let bellSuspendTimeout;
const savedTimer = readSaved(timerKey);
let sessionTarget = Number.isInteger(savedTimer?.sessionTarget)
  && savedTimer.sessionTarget >= 1 && savedTimer.sessionTarget <= maxSessions
  ? savedTimer.sessionTarget : maxSessions;
// A smaller target should not erase sessions already completed.
let completedSessions = Number.isSafeInteger(savedTimer?.completedSessions)
  ? Math.min(maxSessions, Math.max(0, savedTimer.completedSessions)) : 0;

const PILL_RING_INSET = 0.5;
const PILL_RING_PATH_LEN = 10000;
const PILL_RING_MIN_PROGRESS = 0.002;
const PILL_RING_MIN_STEP_MS = 33;
const PILL_RING_MAX_STEP_MS = 500;
const PILL_RING_TARGET_PHYS_PX = 0.2;
let lastPillRingW = 0;
let lastPillRingH = 0;
let lastPillRingPerimeter = 0;
let pillRingIdleResetTimeout;
let pillRingProgressTimeout;
let pillTimerMotion;
let focusProgressMotion;
let focusModeMotion;

function capsulePath(w, h, inset = PILL_RING_INSET) {
  const r = Math.max(0.5, h / 2 - inset);
  const cx = w / 2;
  const xL = Math.min(cx, inset + r);
  const xR = Math.max(cx, w - inset - r);
  const yTop = inset;
  const yBot = h - inset;
  return `M ${cx.toFixed(2)} ${yTop.toFixed(2)} L ${xR.toFixed(2)} ${yTop.toFixed(2)} A ${r.toFixed(2)} ${r.toFixed(2)} 0 0 1 ${xR.toFixed(2)} ${yBot.toFixed(2)} L ${xL.toFixed(2)} ${yBot.toFixed(2)} A ${r.toFixed(2)} ${r.toFixed(2)} 0 0 1 ${xL.toFixed(2)} ${yTop.toFixed(2)} Z`;
}

function capsulePerimeter(w, h, inset = PILL_RING_INSET) {
  const r = Math.max(0.5, h / 2 - inset);
  const straight = Math.max(0, w - 2 * (inset + r));
  return 2 * straight + 2 * Math.PI * r;
}

function syncPillTimerGeometry(width, height) {
  const w = Number.isFinite(width) && width > 0 ? width : (pillTimer.offsetWidth || compactWidth || 72);
  const h = Number.isFinite(height) && height > 0 ? height : (pillTimer.offsetHeight || compactHeight || 34);
  if (w <= 0 || h <= 0) return;
  const rw = Math.round(w * 4) / 4;
  const rh = Math.round(h * 4) / 4;
  if (rw === lastPillRingW && rh === lastPillRingH) return;
  lastPillRingW = rw;
  lastPillRingH = rh;
  lastPillRingPerimeter = capsulePerimeter(rw, rh);

  pillTimerSvg.setAttribute('viewBox', `0 0 ${rw} ${rh}`);
  pillTimerProgress.setAttribute('d', capsulePath(rw, rh));
}

function isPillTimerVisible() {
  return islandVisible && !wantsExpanded;
}

function setPillTimerProgress(progress) {
  const clamped = Math.max(0, Math.min(1, progress));
  const offset = (PILL_RING_PATH_LEN * (1 - clamped)).toFixed(1);
  if (pillTimerProgress.style.strokeDashoffset === offset) return;
  pillTimerProgress.style.strokeDashoffset = offset;
}

function stopPillTimerMotion() {
  clearTimeout(pillRingProgressTimeout);
  pillRingProgressTimeout = undefined;
  if (pillTimerMotion) {
    pillTimerMotion.cancel();
    pillTimerMotion = undefined;
  }
}

function pillRingStepMs(duration) {
  const perimeter = lastPillRingPerimeter || capsulePerimeter(compactWidth || 72, compactHeight || 34);
  const dpr = Math.max(1, window.devicePixelRatio || 1);
  const stepCssPx = PILL_RING_TARGET_PHYS_PX / dpr;
  return duration * (stepCssPx / Math.max(1, perimeter));
}

function stepPillRingProgress() {
  pillRingProgressTimeout = undefined;
  if (timer.endsAt === null || !isPillTimerVisible() || reducedMotion.matches) return;
  const duration = timer.durationMs;
  if (duration <= 0) return;
  const remainingMs = remainingTime();
  if (remainingMs <= 0) return;
  const frac = remainingMs / duration;
  const visualProgress = Math.max(PILL_RING_MIN_PROGRESS, Math.min(1, 1 - frac));
  const rawStepMs = pillRingStepMs(duration);
  if (rawStepMs < PILL_RING_MIN_STEP_MS) {
    updatePillRingFlow(true, false, false, duration, remainingMs, frac);
    return;
  }
  setPillTimerProgress(visualProgress);
  const delay = Math.min(PILL_RING_MAX_STEP_MS, Math.max(PILL_RING_MIN_STEP_MS, Math.round(rawStepMs)));
  pillRingProgressTimeout = setTimeout(stepPillRingProgress, delay);
}

function updatePillRingFlow(running, complete, isIdle, duration, remainingMs, frac) {
  const elapsedMs = Math.max(0, Math.min(duration, duration - remainingMs));
  const elapsedProgress = complete ? 1 : isIdle ? 0 : Math.max(0, Math.min(1, 1 - frac));
  const visualProgress = complete ? 1 : isIdle ? 0 : Math.max(PILL_RING_MIN_PROGRESS, elapsedProgress);

  if (!running || duration <= 0 || !isPillTimerVisible() || reducedMotion.matches) {
    stopPillTimerMotion();
    if (!isIdle) setPillTimerProgress(visualProgress);
    return;
  }

  const rawStepMs = pillRingStepMs(duration);
  if (rawStepMs < PILL_RING_MIN_STEP_MS) {
    clearTimeout(pillRingProgressTimeout);
    pillRingProgressTimeout = undefined;
    const minOffset = PILL_RING_PATH_LEN * (1 - PILL_RING_MIN_PROGRESS);
    if (pillTimerMotion?.effect.getTiming().duration !== duration) {
      pillTimerMotion?.cancel();
      pillTimerMotion = pillTimerProgress.animate([
        { strokeDashoffset: minOffset },
        { strokeDashoffset: 0 },
      ], { duration, fill: 'forwards', easing: 'linear' });
      pillTimerMotion.currentTime = elapsedMs;
    } else if (Math.abs(pillTimerMotion.currentTime - elapsedMs) > 60) {
      pillTimerMotion.currentTime = elapsedMs;
    }
    return;
  }

  if (pillTimerMotion) {
    pillTimerMotion.cancel();
    pillTimerMotion = undefined;
  }
  setPillTimerProgress(visualProgress);
  clearTimeout(pillRingProgressTimeout);
  const delay = Math.min(PILL_RING_MAX_STEP_MS, Math.max(PILL_RING_MIN_STEP_MS, Math.round(rawStepMs)));
  pillRingProgressTimeout = setTimeout(stepPillRingProgress, delay);
}

function stopFocusProgressMotion(keepCurrentTransform = true) {
  if (!focusProgressMotion) return;
  if (keepCurrentTransform) {
    const progress = focusProgressMotion.effect.getComputedTiming().progress;
    if (Number.isFinite(progress)) {
      focusProgressFill.style.transform = `scaleX(${Math.max(0, Math.min(1, 1 - progress)).toFixed(4)})`;
    }
  }
  focusProgressMotion.cancel();
  focusProgressMotion = undefined;
}

function validSeconds(value, mode) {
  return Number.isInteger(value) && value >= 1 && value <= durationLimitSeconds[mode] ? value : null;
}

function newTimer(mode) {
  const durationMs = durationSeconds[mode] * 1000;
  return { mode, durationMs, remainingMs: durationMs, endsAt: null };
}

function readTimer() {
  const saved = savedTimer;
  if (!saved || !Object.hasOwn(defaultSeconds, saved.mode)) return newTimer('focus');
  const { mode } = saved;
  const durationMs = (validSeconds(saved.durationMs / 1000, mode) ?? defaultSeconds[mode]) * 1000;
  const remainingMs = Number.isFinite(saved.remainingMs)
    ? Math.min(durationMs, Math.max(0, saved.remainingMs))
    : durationMs;
  const endsAt = Number.isFinite(saved.endsAt) ? saved.endsAt : null;
  if (endsAt === null && remainingMs === durationMs) return newTimer(mode);
  return { mode, durationMs, remainingMs, endsAt };
}

let timer = readTimer();

function remainingTime() {
  if (timer.endsAt === null) return timer.remainingMs;
  return Math.min(timer.durationMs, Math.max(0, timer.endsAt - Date.now()));
}

function saveTimer() {
  writeSaved(timerKey, JSON.stringify({ ...timer, completedSessions, sessionTarget }));
  desktopWindow.scheduleTimer?.(timer.endsAt);
}

const STALE_TIMER_GRACE_MS = 60000;
const BELL_WARM_LEAD_MS = 2000;
const BELL_SUSPEND_DELAY_MS = 2400;

function scheduleBellSuspend(delayMs = BELL_SUSPEND_DELAY_MS) {
  clearTimeout(bellSuspendTimeout);
  bellSuspendTimeout = undefined;
  if (!toneContext) return;
  bellSuspendTimeout = setTimeout(() => {
    bellSuspendTimeout = undefined;
    if (timer.endsAt === null || remainingTime() > BELL_WARM_LEAD_MS) {
      const ctx = toneContext;
      toneContext = undefined;
      ctx?.close().catch(() => {});
    }
  }, delayMs);
}

function prepareTimerBell() {
  if (isWindows && desktopWindow.playSystemAlarm) return;
  if (timer.endsAt === null) return;
  const remainingMs = remainingTime();
  if (!remainingMs || remainingMs > BELL_WARM_LEAD_MS) return;
  if (!toneContext || toneContext.state === 'closed') toneContext = new AudioContext();
  toneContext.resume().catch(() => {});
}

function syncTimerBell(bellPlaying = false) {
  clearTimeout(bellSetupTimeout);
  bellSetupTimeout = undefined;
  if (isWindows && desktopWindow.playSystemAlarm) {
    if (toneContext) scheduleBellSuspend(600);
    return;
  }
  if (timer.endsAt !== null) {
    const remainingMs = remainingTime();
    if (!remainingMs) return;
    if (remainingMs <= BELL_WARM_LEAD_MS) {
      clearTimeout(bellSuspendTimeout);
      bellSuspendTimeout = undefined;
      prepareTimerBell();
    } else {
      bellSetupTimeout = setTimeout(prepareTimerBell, Math.max(0, remainingMs - BELL_WARM_LEAD_MS));
      if (toneContext && toneContext.state === 'running') {
        scheduleBellSuspend(bellPlaying ? BELL_SUSPEND_DELAY_MS : 600);
      }
    }
  } else if (toneContext) {
    // Allow the Apple glass chime tail to finish before releasing the audio device.
    scheduleBellSuspend(bellPlaying ? BELL_SUSPEND_DELAY_MS : 600);
  }
}

function scheduleBellChime(ctx) {
  const start = ctx.currentTime + 0.02;
  const filter = ctx.createBiquadFilter();
  filter.type = 'lowpass';
  filter.frequency.value = 1800;
  filter.Q.value = 0.7;

  const master = ctx.createGain();
  master.gain.value = 0.58;
  filter.connect(master).connect(ctx.destination);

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

  let longestOsc;
  let longestEnd = -1;
  for (const { freq, offset, decay, attack, harmonics } of voices) {
    const at = start + offset;
    for (const { ratio, peak, decayScale } of harmonics) {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      const dur = Math.max(0.18, decay * decayScale);
      const stopAt = at + dur + 0.04;
      osc.type = 'sine';
      osc.frequency.value = freq * ratio;
      gain.gain.setValueAtTime(0.0001, at);
      gain.gain.linearRampToValueAtTime(peak, at + attack);
      gain.gain.exponentialRampToValueAtTime(0.0008, at + dur);
      osc.connect(gain).connect(filter);
      osc.start(at);
      osc.stop(stopAt);
      if (stopAt > longestEnd) {
        longestEnd = stopAt;
        longestOsc = osc;
      }
    }
  }
  if (longestOsc) {
    longestOsc.onended = () => {
      filter.disconnect();
      master.disconnect();
    };
  }
}

function playTimerBell() {
  clearTimeout(bellSuspendTimeout);
  bellSuspendTimeout = undefined;
  // On Windows, prefer the preloaded native chime so Chromium's AudioService never spawns.
  if (isWindows && desktopWindow.playSystemAlarm) {
    desktopWindow.playSystemAlarm();
    return;
  }
  try {
    if (!toneContext || toneContext.state === 'closed') toneContext = new AudioContext();
    const ctx = toneContext;
    if (ctx.state === 'running') {
      scheduleBellChime(ctx);
      scheduleBellSuspend(BELL_SUSPEND_DELAY_MS);
      desktopWindow.ackAlarmPlayed?.();
      return;
    }
    let settled = false;
    const fallback = setTimeout(() => {
      if (settled) return;
      settled = true;
      desktopWindow.playSystemAlarm?.();
    }, 150);
    ctx.resume().then(() => {
      if (settled) {
        scheduleBellSuspend(600);
        return;
      }
      settled = true;
      clearTimeout(fallback);
      if (ctx.state === 'running') {
        scheduleBellChime(ctx);
        scheduleBellSuspend(BELL_SUSPEND_DELAY_MS);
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

const HORIZON_VS = `
  attribute vec2 a_pos;
  void main() { gl_Position = vec4(a_pos, 0.0, 1.0); }
`;

const HORIZON_FS = `
  precision highp float;

  uniform vec2 u_res;
  uniform float u_dpr;
  uniform float u_time;
  uniform float u_hidden;
  uniform float u_reduced;
  uniform vec2 u_edgeFadeLR;
  uniform vec2 u_boxCenter;
  uniform vec2 u_boxHalf;
  uniform float u_boxRadius;

  float sdRoundedBox(vec2 p, vec2 b, float r) {
    vec2 q = abs(p) - b + vec2(r);
    return min(max(q.x, q.y), 0.0) + length(max(q, 0.0)) - r;
  }

  float envNote(float t, float startT, float attack, float decay) {
    float dt = t - startT;
    if (dt <= 0.0) return 0.0;
    return smoothstep(0.0, attack, dt) * exp(-dt * decay);
  }

  // Physically decelerating acoustic wave: fast launch, smooth dispersion & width expansion.
  float appleWave(float dist, float t, float startT, float maxReach, float decel, float baseW, float fadeRate) {
    float dt = t - startT;
    if (dt <= 0.0) return 0.0;
    float progress = 1.0 - exp(-dt * decel);
    float front = maxReach * progress;
    float width = baseW + front * 0.22;
    float band = exp(-pow((dist - front) / width, 2.0));
    float env = smoothstep(0.0, 0.05, dt) * exp(-dt * fadeRate);
    return band * env;
  }

  // Subtle 8-bit dither eliminates concentric banding on dark OLED/IPS displays.
  float hash12(vec2 p) {
    vec3 p3 = fract(vec3(p.xyx) * 0.1031);
    p3 += dot(p3, p3.yzx + 33.33);
    return fract((p3.x + p3.y) * p3.z);
  }

  void main() {
    vec2 px = vec2(gl_FragCoord.x, u_res.y - gl_FragCoord.y) / max(u_dpr, 1.0);
    vec2 cssRes = u_res / max(u_dpr, 1.0);
    float t = u_time;

    // One unified musical breath synced to F5 (0.00s) -> A5+D5 chord bloom (0.18s).
    float n1 = envNote(t, 0.00, 0.055, 2.8) * 0.58;
    float n2 = envNote(t, 0.16, 0.075, 2.05) * 0.92;
    float master = clamp(n1 + n2, 0.0, 1.2);

    // Living optical caustics — subtle warm-pearl to cool-silver refraction drift.
    vec2 rel = px - u_boxCenter;
    float angle = atan(rel.y, rel.x);
    float swirl = u_reduced > 0.5 ? 0.0 : 1.0;
    float caustic = 0.5 + 0.5 * sin(angle * 2.0 - t * 2.6 * swirl + rel.x * 0.012);
    float shimmer = 0.5 + 0.5 * cos(angle * 3.0 + t * 2.1 * swirl - rel.y * 0.014);

    vec3 pureWhite = vec3(1.0, 1.0, 1.0);
    vec3 coolPearl = vec3(0.79, 0.88, 1.0);
    vec3 warmOpal  = vec3(0.95, 0.90, 0.99);
    vec3 deepMist  = vec3(0.68, 0.78, 0.96);
    vec3 glassTint = mix(coolPearl, warmOpal, caustic * 0.42 + shimmer * 0.18);

    float radiance = 0.0;
    float specMix = 0.0;
    float waveMix = 0.0;

    if (u_hidden > 0.5) {
      float dx = rel.x;
      float dy = max(px.y, 0.0);

      // Silky optical horizon pouring from y = 0 with gentle lateral breathing.
      float spreadX = 96.0 + master * 78.0 + caustic * 12.0;
      float horiz = exp(-pow(dx / spreadX, 2.0));

      // Inverse-square specular bezel core (crisp near y=0, silky exponential tail).
      float bezel = (1.0 / (1.0 + pow(dy / (2.6 + master * 2.2), 1.85)))
        * exp(-pow(dx / (74.0 + master * 58.0), 2.0));

      // Deep velvety light wash cascading downward.
      float wash = exp(-dy / (24.0 + master * 38.0)) * horiz;

      // Single decelerating acoustic wave packet through the mist.
      float dist = length(vec2(dx * 0.44, dy * 1.15));
      float wave = u_reduced > 0.5 ? 0.0
        : appleWave(dist, t, 0.14, 138.0, 3.2, 10.0, 2.25)
          * exp(-dist / 120.0) * smoothstep(0.0, 7.0, dy);

      radiance = bezel * master * 0.98 + wash * master * 0.46 + wave * 0.48;
      specMix = clamp(bezel * 1.15 + wave * 0.35, 0.0, 1.0);
      waveMix = clamp(wave * 1.3, 0.0, 1.0);
    } else {
      float sd = sdRoundedBox(rel, u_boxHalf, u_boxRadius);
      float outD = max(sd, 0.0);

      // Inverse-square glass rim light + velvety atmospheric bloom + decelerating contour wave.
      float topWaveFade = smoothstep(0.0, 14.0, px.y);
      float rim = (1.0 / (1.0 + pow(outD / (4.2 + master * 3.4), 1.8))) * master;
      float bloom = exp(-outD / (18.0 + master * 17.0)) * master;
      float wave = u_reduced > 0.5 ? 0.0
        : appleWave(outD, t, 0.14, 78.0, 3.6, 7.5, 2.45)
          * exp(-outD / 66.0) * topWaveFade;

      // Subtle living caustic modulation along the glass rim.
      float rimMod = 0.88 + 0.12 * caustic;
      radiance = rim * 0.72 * rimMod + bloom * 0.32 + wave * 0.46;
      specMix = clamp(rim * 0.92 + wave * 0.42, 0.0, 1.0);
      waveMix = clamp(wave * 1.25, 0.0, 1.0);
    }

    // Smooth optical vignette before floating window edges (zero hard cuts).
    float fadeL = mix(1.0, smoothstep(0.0, 64.0, px.x), u_edgeFadeLR.x);
    float fadeR = mix(1.0, smoothstep(0.0, 64.0, cssRes.x - px.x), u_edgeFadeLR.y);
    float fadeB = smoothstep(0.0, 56.0, cssRes.y - px.y);
    float tailFade = 1.0 - smoothstep(1.52, 1.85, t);
    radiance *= fadeL * fadeR * fadeB * tailFade;

    // Soft filmic shoulder (1 - exp(-x)) for natural optical roll-off without clipping.
    float alpha = 1.0 - exp(-radiance * 1.18);
    // Micro-dither only where light is present to eliminate 8-bit dark banding.
    float dither = (hash12(gl_FragCoord.xy + fract(t) * 60.0) - 0.5) / 255.0;
    alpha = clamp(alpha + dither * step(0.002, alpha), 0.0, 1.0);

    vec3 col = mix(deepMist, glassTint, clamp(alpha * 1.15 + waveMix * 0.3, 0.0, 1.0));
    col = mix(col, pureWhite, specMix * 0.82);
    gl_FragColor = vec4(col * alpha, alpha);
  }
`;

let horizonGl = null;
let horizonFrame;
let horizonContextLostBound = false;
let horizonNeedsNewCanvas = false;
let waveStartedAt = 0;

function replaceHorizonCanvas() {
  if (!completionWave || !completionWave.parentNode) return completionWave;
  const next = document.createElement('canvas');
  next.className = completionWave.className;
  next.id = completionWave.id;
  next.setAttribute('aria-hidden', 'true');
  next.width = 1;
  next.height = 1;
  completionWave.replaceWith(next);
  completionWave = next;
  horizonContextLostBound = false;
  horizonNeedsNewCanvas = false;
  return next;
}

function releaseHorizonBuffer() {
  if (!completionWave) return;
  if (horizonGl) {
    const { gl } = horizonGl;
    if (!gl.isContextLost()) {
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.getExtension('WEBGL_lose_context')?.loseContext();
    }
    horizonGl = null;
    horizonNeedsNewCanvas = true;
  }
  if (completionWave.width !== 1 || completionWave.height !== 1) {
    completionWave.width = 1;
    completionWave.height = 1;
  }
  completionWave.removeAttribute('data-active');
}

function ensureHorizonGl() {
  if (!completionWave) return null;
  if (horizonGl && !horizonGl.gl.isContextLost()) return horizonGl;
  if (horizonGl || horizonNeedsNewCanvas) {
    horizonGl = null;
    replaceHorizonCanvas();
  }
  if (!horizonContextLostBound) {
    horizonContextLostBound = true;
    const canvas = completionWave;
    canvas.addEventListener('webglcontextlost', (event) => {
      event.preventDefault();
      if (completionWave === canvas) {
        horizonGl = null;
        horizonNeedsNewCanvas = true;
      }
    });
  }
  const gl = completionWave.getContext('webgl', {
    alpha: true,
    premultipliedAlpha: true,
    antialias: false,
    depth: false,
    stencil: false,
    preserveDrawingBuffer: false,
    powerPreference: 'low-power',
  });
  if (!gl) return null;
  const compile = (type, src) => {
    const sh = gl.createShader(type);
    gl.shaderSource(sh, src);
    gl.compileShader(sh);
    if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) return null;
    return sh;
  };
  const vs = compile(gl.VERTEX_SHADER, HORIZON_VS);
  const fs = compile(gl.FRAGMENT_SHADER, HORIZON_FS);
  if (!vs || !fs) return null;
  const prog = gl.createProgram();
  gl.attachShader(prog, vs);
  gl.attachShader(prog, fs);
  gl.linkProgram(prog);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) return null;
  gl.useProgram(prog);
  const buf = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, buf);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, -1, 1, 1, -1, 1, 1]), gl.STATIC_DRAW);
  const loc = gl.getAttribLocation(prog, 'a_pos');
  gl.enableVertexAttribArray(loc);
  gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
  horizonGl = {
    gl,
    u: {
      res: gl.getUniformLocation(prog, 'u_res'),
      dpr: gl.getUniformLocation(prog, 'u_dpr'),
      time: gl.getUniformLocation(prog, 'u_time'),
      hidden: gl.getUniformLocation(prog, 'u_hidden'),
      reduced: gl.getUniformLocation(prog, 'u_reduced'),
      edgeFadeLR: gl.getUniformLocation(prog, 'u_edgeFadeLR'),
      boxCenter: gl.getUniformLocation(prog, 'u_boxCenter'),
      boxHalf: gl.getUniformLocation(prog, 'u_boxHalf'),
      boxRadius: gl.getUniformLocation(prog, 'u_boxRadius'),
    },
  };
  return horizonGl;
}

function playCompletionWave(fromHidden = false) {
  if (!completionWave) return;
  const now = Date.now();
  if (completionWave.hasAttribute('data-active') && now - waveStartedAt < 250) return;
  waveStartedAt = now;
  if (horizonFrame !== undefined) {
    cancelAnimationFrame(horizonFrame);
    horizonFrame = undefined;
  }

  const ctx = ensureHorizonGl();
  if (!ctx) {
    releaseHorizonBuffer();
    return;
  }

  const hiddenMode = fromHidden || !islandVisible;
  let measuredAlign = document.body.dataset.align || 'center';
  let measuredExpanded = wantsExpanded;
  const offsetX = parseFloat(hoverZone.style.getPropertyValue('--custom-offset-x')) || 0;
  const dpr = 1;
  const width = Math.max(1, Math.round(window.innerWidth * dpr));
  const height = Math.max(1, Math.round(window.innerHeight * dpr));
  if (completionWave.width !== width || completionWave.height !== height) {
    completionWave.width = width;
    completionWave.height = height;
  }
  ctx.gl.viewport(0, 0, width, height);

  let cx = window.innerWidth / 2 + offsetX;
  let cy = 0;
  let halfW = Math.max(46, (compactWidth || 92) / 2);
  let halfH = 16;
  let radius = 16;

  const measureBox = () => {
    if (hiddenMode) {
      cx = window.innerWidth / 2 + offsetX;
      if (measuredAlign === 'left') cx = 12 + halfW;
      else if (measuredAlign === 'right') cx = window.innerWidth - 12 - halfW;
      cy = 0;
      return;
    }
    const rect = island.getBoundingClientRect();
    if (rect.width > 0 && rect.height > 0) {
      cx = rect.left + rect.width / 2;
      cy = rect.top + rect.height / 2;
      halfW = rect.width / 2;
      halfH = rect.height / 2;
      radius = wantsExpanded ? 23 : Math.min(19, halfH);
    }
  };
  measureBox();

  completionWave.dataset.hidden = String(hiddenMode);
  completionWave.setAttribute('data-active', '');

  let fadeL = measuredAlign === 'left' ? 0.0 : 1.0;
  let fadeR = measuredAlign === 'right' ? 0.0 : 1.0;
  const startMs = performance.now();
  const durationSec = 1.85;
  const draw = (ts) => {
    const { gl, u } = ctx;
    if (gl.isContextLost()) {
      horizonFrame = undefined;
      horizonGl = null;
      releaseHorizonBuffer();
      return;
    }
    const elapsed = (ts - startMs) / 1000;
    if (elapsed >= durationSec) {
      horizonFrame = undefined;
      releaseHorizonBuffer();
      return;
    }
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    const currentAlign = document.body.dataset.align || 'center';
    if (!hiddenMode && (wantsExpanded !== measuredExpanded || currentAlign !== measuredAlign)) {
      measuredExpanded = wantsExpanded;
      measuredAlign = currentAlign;
      fadeL = measuredAlign === 'left' ? 0.0 : 1.0;
      fadeR = measuredAlign === 'right' ? 0.0 : 1.0;
      measureBox();
    }
    gl.uniform2f(u.res, width, height);
    gl.uniform1f(u.dpr, dpr);
    gl.uniform1f(u.time, elapsed);
    gl.uniform1f(u.hidden, hiddenMode ? 1.0 : 0.0);
    gl.uniform1f(u.reduced, reducedMotion.matches ? 1.0 : 0.0);
    gl.uniform2f(u.edgeFadeLR, fadeL, fadeR);
    gl.uniform2f(u.boxCenter, cx, cy);
    gl.uniform2f(u.boxHalf, halfW, halfH);
    gl.uniform1f(u.boxRadius, radius);
    gl.drawArrays(gl.TRIANGLES, 0, 6);
    horizonFrame = requestAnimationFrame(draw);
  };
  horizonFrame = requestAnimationFrame(draw);
}

function pulseIslandBorder() {
  if (!islandVisible || reducedMotion.matches) return;
  const baseBorder = getComputedStyle(island).borderColor || (wantsExpanded ? '#303031' : '#282828');
  const timing = { duration: 1050, easing: EASE_OUT };
  island.animate([
    { scale: 1, borderColor: baseBorder },
    { scale: 1.012, borderColor: '#9fb4d0', offset: 0.14 },
    { scale: 1.02, borderColor: '#dce8f8', offset: 0.28 },
    { scale: 0.998, borderColor: '#4c5664', offset: 0.62 },
    { scale: 1, borderColor: baseBorder },
  ], timing);
  const scaleFrames = [
    { scale: 1 },
    { scale: 1.012, offset: 0.14 },
    { scale: 1.02, offset: 0.28 },
    { scale: 0.998, offset: 0.62 },
    { scale: 1 },
  ];
  if (!wantsExpanded && pillTimerState !== 'idle') {
    pillTimer.animate(scaleFrames, timing);
  }
  if (!wantsExpanded && compactBrowser.dataset.visible === 'true') {
    compactBrowser.animate(scaleFrames, timing);
  }
}

function settleTimer(skipBell = false) {
  const remainingMs = remainingTime();
  if (timer.endsAt !== null && remainingMs === 0) {
    const isStale = Date.now() - timer.endsAt > STALE_TIMER_GRACE_MS;
    clearTimeout(timerTimeout);
    timerTimeout = undefined;
    timer = { ...timer, remainingMs: 0, endsAt: null };
    if (timer.mode === 'focus' && completedSessions < sessionTarget) completedSessions++;
    saveTimer();
    if (isStale) {
      syncTimerBell(false);
    } else {
      if (!skipBell) playTimerBell();
      syncTimerBell(!skipBell);
      playCompletionWave(!islandVisible);
      pulseIslandBorder();
    }
  }
  return remainingMs;
}

function isFocusPanelVisible() {
  return islandVisible && wantsExpanded && island.dataset.panel === 'panel-focus';
}

let lastSessionPipsSig = '';

function renderSessionPips(running) {
  const current = running && timer.mode === 'focus' ? completedSessions : -1;
  const target = sessionTarget;
  const sig = `${completedSessions}|${current}|${target}`;
  if (lastSessionPipsSig === sig) return;
  lastSessionPipsSig = sig;
  const summary = `Edit session target. ${completedSessions} completed, target ${target}`;
  sessionPipsEl.title = summary;
  sessionPipsEl.setAttribute('aria-label', summary);
  sessionPipsEl.style.setProperty('--session-columns', target <= 6 ? target : Math.ceil(target / 2));
  sessionClear.disabled = completedSessions === 0;
  sessionPips.forEach((pip, index) => {
    pip.hidden = index >= target;
    pip.toggleAttribute('data-filled', index < completedSessions);
    pip.toggleAttribute('data-current', index === current);
  });
}

function scheduleTimerTick(remainingMs) {
  clearTimeout(timerTimeout);
  timerTimeout = undefined;
  if (timer.endsAt === null) return;
  const countdownVisible = isFocusPanelVisible() || (islandVisible && !wantsExpanded);
  const delay = !islandVisible && desktopWindow?.scheduleTimer
    ? remainingMs + 1200
    : (countdownVisible ? (remainingMs % 1000 || 1000) : remainingMs) + 8;
  timerTimeout = setTimeout(updateTimer, delay);
}

function syncFocusSubline() {
  const hasStatus = Boolean(focusStatus.textContent);
  const hasTask = Boolean(focusTask?.querySelector('span')?.textContent);
  focusStatus.dataset.visible = String(hasStatus);
  if (focusTask) focusTask.dataset.visible = String(!hasStatus && hasTask);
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
  const countdown = durationText(Math.ceil(remainingMs / 1000)).padStart(5, '0');
  const frac = duration > 0 ? remainingMs / duration : 0;

  focusPanel.dataset.running = String(running);
  focusPanel.dataset.idle = String(isIdle);
  const editLabel = `Edit ${timer.mode} duration`;
  if (focusTime.textContent !== countdown || editDuration.title !== editLabel) {
    focusTime.textContent = countdown;
    editDuration.title = editLabel;
    editDuration.setAttribute('aria-label', `${editLabel}, ${countdown} remaining`);
  }
  if (focusToggle.getAttribute('aria-label') !== label) {
    focusToggle.setAttribute('aria-label', label);
  }
  focusReset.dataset.hidden = String(isIdle);
  focusReset.disabled = isIdle;

  const elapsedMs = Math.max(0, Math.min(duration, duration - remainingMs));
  if (running && duration > 0 && isFocusPanelVisible() && !reducedMotion.matches) {
    if (focusProgressMotion?.effect.getTiming().duration !== duration) {
      focusProgressMotion?.cancel();
      focusProgressMotion = focusProgressFill.animate([
        { transform: 'scaleX(1)' },
        { transform: 'scaleX(0)' },
      ], { duration, fill: 'forwards' });
      focusProgressMotion.currentTime = elapsedMs;
    } else if (Math.abs(focusProgressMotion.currentTime - elapsedMs) > 60) {
      focusProgressMotion.currentTime = elapsedMs;
    }
  } else {
    stopFocusProgressMotion(false);
    focusProgressFill.style.transform = `scaleX(${Math.max(0, Math.min(1, frac)).toFixed(4)})`;
  }

  renderSessionPips(running);

  const status = complete ? `${timer.mode === 'focus' ? 'Focus' : 'Break'} complete` : '';
  if (focusStatus.textContent !== status) focusStatus.textContent = status;
  syncFocusSubline();

  const prevState = pillTimerState;
  const nextState = isIdle ? 'idle' : complete ? 'complete' : running ? 'running' : 'paused';
  const stateChanged = nextState !== prevState;
  pillTimerState = nextState;
  if (pillTimer.dataset.state !== nextState) pillTimer.dataset.state = nextState;
  if (pillTimer.dataset.mode !== timer.mode) pillTimer.dataset.mode = timer.mode;
  if (focusPanel.dataset.state !== nextState) focusPanel.dataset.state = nextState;
  if (focusPanel.dataset.mode !== timer.mode) focusPanel.dataset.mode = timer.mode;

  if (nextState !== 'idle') {
    clearTimeout(pillRingIdleResetTimeout);
    pillRingIdleResetTimeout = undefined;
    if (stateChanged || !lastPillRingW) syncPillTimerGeometry();
    updatePillRingFlow(running, complete, isIdle, duration, remainingMs, frac);
  } else {
    stopPillTimerMotion();
    if (stateChanged) {
      // Freeze the arc at its last position while .pill-timer fades out, then clear silently.
      clearTimeout(pillRingIdleResetTimeout);
      if (reducedMotion.matches || !islandVisible || wantsExpanded) {
        setPillTimerProgress(0);
      } else {
        pillRingIdleResetTimeout = setTimeout(() => {
          pillRingIdleResetTimeout = undefined;
          if (pillTimerState === 'idle') setPillTimerProgress(0);
        }, 135);
      }
    }
  }

  const targetClockTab = isIdle ? 'calendar' : 'focus';
  if (compactTime.dataset.tab !== targetClockTab) compactTime.dataset.tab = targetClockTab;

  const nextTimerLabel = isIdle
    ? ''
    : nextState === 'paused'
      ? `Paused, ${countdown}`
      : complete
        ? `${status}, ${completedSessions} of ${sessionTarget} sessions`
        : `${timer.mode === 'break' ? 'Break' : 'Focus'}, ${countdown}`;
  if (nextTimerLabel !== compactTimerLabel) {
    const layoutChanged = Boolean(compactTimerLabel) !== Boolean(nextTimerLabel);
    compactTimerLabel = nextTimerLabel;
    if (layoutChanged) updateCompactDetails();
    else updateCompactAriaLabel();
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

function parseTimeInput(raw, mode) {
  const text = raw.trim();
  if (!text) return null;
  let seconds;
  if (text.includes(':')) {
    const [mPart, sPart, ...rest] = text.split(':');
    if (rest.length > 0) return null;
    if (mPart !== '' && !/^\d+$/.test(mPart)) return null;
    if (sPart !== '' && !/^\d+$/.test(sPart)) return null;
    if (mPart === '' && sPart === '') return null;
    const mins = mPart ? Number.parseInt(mPart, 10) : 0;
    const secs = sPart ? Number.parseInt(sPart, 10) : 0;
    seconds = mins * 60 + secs;
  } else if (/^\d+$/.test(text)) {
    seconds = Number.parseInt(text, 10) * 60;
  } else {
    return null;
  }
  if (!Number.isFinite(seconds) || seconds <= 0) return null;
  return Math.min(durationLimitSeconds[mode], seconds);
}

function saveDurations() {
  writeSaved(durationKey, JSON.stringify({
    focus: Math.max(1, Math.round(durationSeconds.focus / 60)),
    break: Math.max(1, Math.round(durationSeconds.break / 60)),
    focusSeconds: durationSeconds.focus,
    breakSeconds: durationSeconds.break,
  }));
}

function openTimeEditor() {
  if (timeEditing) return;
  closeFocusEditor();
  timeEditing = true;
  focusTimeInput.value = durationText(durationSeconds[timer.mode]).padStart(5, '0');
  focusTimeInput.setAttribute('aria-label', `${timer.mode} duration`);
  editDuration.dataset.visible = 'false';
  editDuration.inert = true;
  focusTimeInput.dataset.visible = 'true';
  focusTimeInput.inert = false;
  focusTimeInput.focus({ preventScroll: true });
  focusTimeInput.select();
}

function closeTimeEditor({ commit = false, restoreFocus = false } = {}) {
  if (!timeEditing) return;
  timeEditing = false;
  const raw = focusTimeInput.value;
  focusTimeInput.dataset.visible = 'false';
  focusTimeInput.inert = true;
  editDuration.dataset.visible = 'true';
  editDuration.inert = false;
  if (commit) {
    const seconds = parseTimeInput(raw, timer.mode);
    if (seconds !== null && seconds !== durationSeconds[timer.mode]) {
      durationSeconds[timer.mode] = seconds;
      saveDurations();
      resetTimer();
    }
  }
  if (restoreFocus) editDuration.focus({ preventScroll: true });
}

editDuration.addEventListener('click', openTimeEditor);
focusTimeInput.addEventListener('input', () => {
  const cleaned = focusTimeInput.value.replace(/[^\d:]/g, '');
  const parts = cleaned.split(':');
  const normalized = parts.length > 1
    ? `${parts[0].slice(0, 3)}:${parts.slice(1).join('').slice(0, 2)}`
    : parts[0].slice(0, 3);
  if (focusTimeInput.value !== normalized) focusTimeInput.value = normalized;
});
focusTimeInput.addEventListener('keydown', (event) => {
  if (event.isComposing) return;
  if (event.key === 'Enter') {
    event.preventDefault();
    event.stopPropagation();
    closeTimeEditor({ commit: true, restoreFocus: true });
  } else if (event.key === 'Escape') {
    event.preventDefault();
    event.stopPropagation();
    closeTimeEditor({ commit: false, restoreFocus: true });
  }
});
focusTimeInput.addEventListener('blur', () => closeTimeEditor({ commit: true }));

function cancelStepperMorph() {
  for (const anim of stepperMorphAnims) anim.cancel();
  stepperMorphAnims = [];
}

function animateSessionStepper(opening) {
  if (reducedMotion.matches || !isFocusPanelVisible()) return;
  const pipsRect = sessionPipsEl.getBoundingClientRect();
  const stepperRect = sessionStepper.getBoundingClientRect();
  if (!pipsRect.width || !stepperRect.width) return;

  const dx = (pipsRect.left + pipsRect.width / 2) - (stepperRect.left + stepperRect.width / 2);
  const dy = (pipsRect.top + pipsRect.height / 2) - (stepperRect.top + stepperRect.height / 2);
  const scaleX = Math.max(0.35, Math.min(1.6, pipsRect.width / stepperRect.width));
  const scaleY = Math.max(0.5, Math.min(1.4, pipsRect.height / stepperRect.height));
  const invScaleX = Math.max(0.6, Math.min(1.8, stepperRect.width / pipsRect.width));
  const invScaleY = Math.max(0.7, Math.min(1.3, stepperRect.height / pipsRect.height));
  const clearOpacity = sessionClear.disabled ? 0.55 : 1;

  if (opening) {
    const stepperAnim = sessionStepper.animate([
      { opacity: 0, transform: `translate3d(${dx}px, ${dy}px, 0) scale(${scaleX}, ${scaleY})` },
      { opacity: 1, offset: 0.45 },
      { opacity: 1, transform: 'translate3d(0, 0, 0) scale(1, 1)' },
    ], { duration: 200, easing: EASE_MORPH });

    const pipsAnim = sessionPipsEl.animate([
      { visibility: 'visible', opacity: 1, transform: 'translate3d(0, 0, 0) scale(1, 1)' },
      { visibility: 'visible', opacity: 0, offset: 0.55 },
      { visibility: 'visible', opacity: 0, transform: `translate3d(${-dx * 0.65}px, ${-dy * 0.65}px, 0) scale(${invScaleX}, ${invScaleY})` },
    ], { duration: 165, easing: EASE_MORPH });

    const clearAnim = sessionClear.animate([
      { visibility: 'visible', opacity: clearOpacity, transform: 'scale(1)' },
      { visibility: 'visible', opacity: 0, transform: 'scale(0.86)' },
    ], { duration: 120, easing: EASE_EXIT });

    stepperMorphAnims = [stepperAnim, pipsAnim, clearAnim];
    stepperAnim.onfinish = () => {
      if (stepperMorphAnims[0] === stepperAnim) stepperMorphAnims = [];
    };
  } else {
    const stepperAnim = sessionStepper.animate([
      { visibility: 'visible', opacity: 1, transform: 'translate3d(0, 0, 0) scale(1, 1)' },
      { visibility: 'visible', opacity: 0, offset: 0.65 },
      { visibility: 'visible', opacity: 0, transform: `translate3d(${dx}px, ${dy}px, 0) scale(${scaleX}, ${scaleY})` },
    ], { duration: 165, easing: EASE_MORPH });

    const pipsAnim = sessionPipsEl.animate([
      { opacity: 0, transform: `translate3d(${-dx * 0.65}px, ${-dy * 0.65}px, 0) scale(${invScaleX}, ${invScaleY})` },
      { opacity: 1, offset: 0.5 },
      { opacity: 1, transform: 'translate3d(0, 0, 0) scale(1, 1)' },
    ], { duration: 185, easing: EASE_MORPH });

    const clearAnim = sessionClear.animate([
      { opacity: 0, transform: 'scale(0.88)' },
      { opacity: clearOpacity, transform: 'scale(1)' },
    ], { duration: 155, delay: 25, easing: EASE_OUT, fill: 'backwards' });

    stepperMorphAnims = [stepperAnim, pipsAnim, clearAnim];
    pipsAnim.onfinish = () => {
      if (stepperMorphAnims[1] === pipsAnim) stepperMorphAnims = [];
    };
  }
}

function syncSessionStepper() {
  const value = draftSessionTarget;
  sessionStepperValue.textContent = String(value);
  const atMin = value <= 1;
  const atMax = value >= maxSessions;
  if (atMin && document.activeElement === sessionDec) {
    sessionStepper.focus({ preventScroll: true });
  } else if (atMax && document.activeElement === sessionInc) {
    sessionStepper.focus({ preventScroll: true });
  }
  sessionDec.disabled = atMin;
  sessionInc.disabled = atMax;
}

function onStepperOutsidePointerDown(event) {
  if (!stepperOpen) return;
  if (sessionStepper.contains(event.target)) return;
  closeFocusEditor({ commit: true });
}

function closeFocusEditor({ commit = true, restoreFocus = false } = {}) {
  if (!stepperOpen) return;
  cancelStepperMorph();
  stepperOpen = false;
  document.removeEventListener('pointerdown', onStepperOutsidePointerDown, true);
  if (commit && sessionTarget !== draftSessionTarget) {
    sessionTarget = draftSessionTarget;
    saveTimer();
    updateTimer();
  } else {
    draftSessionTarget = sessionTarget;
    renderSessionPips(timer.endsAt !== null);
  }
  focusHeaderRight.dataset.editing = 'false';
  sessionSummary.inert = false;
  sessionPipsEl.setAttribute('aria-expanded', 'false');
  sessionStepper.dataset.visible = 'false';
  sessionStepper.inert = true;
  animateSessionStepper(false);
  if (restoreFocus) sessionPipsEl.focus({ preventScroll: true });
}

function openFocusEditor() {
  closeTimeEditor();
  if (stepperOpen) return;
  cancelStepperMorph();
  stepperOpen = true;
  draftSessionTarget = sessionTarget;
  syncSessionStepper();
  focusHeaderRight.dataset.editing = 'true';
  sessionSummary.inert = true;
  sessionPipsEl.setAttribute('aria-expanded', 'true');
  sessionStepper.dataset.visible = 'true';
  sessionStepper.inert = false;
  document.addEventListener('pointerdown', onStepperOutsidePointerDown, true);
  animateSessionStepper(true);
  sessionStepper.focus({ preventScroll: true });
}

function setDraftSessionTarget(value) {
  const next = Math.min(maxSessions, Math.max(1, value));
  if (draftSessionTarget === next) return;
  draftSessionTarget = next;
  syncSessionStepper();
}

sessionPipsEl.addEventListener('click', openFocusEditor);
sessionDec.addEventListener('click', () => setDraftSessionTarget(draftSessionTarget - 1));
sessionInc.addEventListener('click', () => setDraftSessionTarget(draftSessionTarget + 1));
sessionStepper.addEventListener('keydown', (event) => {
  if (event.isComposing) return;
  if (event.key === 'Enter') {
    if (event.target !== sessionStepper) return;
    event.preventDefault();
    event.stopPropagation();
    closeFocusEditor({ commit: true, restoreFocus: true });
    return;
  }
  if (event.key === 'Escape') {
    event.preventDefault();
    event.stopPropagation();
    closeFocusEditor({ commit: false, restoreFocus: true });
    return;
  }
  let next;
  if (event.key === 'ArrowRight' || event.key === 'ArrowUp') next = draftSessionTarget + 1;
  else if (event.key === 'ArrowLeft' || event.key === 'ArrowDown') next = draftSessionTarget - 1;
  else if (event.key === 'Home') next = 1;
  else if (event.key === 'End') next = maxSessions;
  else return;
  event.preventDefault();
  setDraftSessionTarget(next);
});
sessionStepper.addEventListener('wheel', (event) => {
  event.preventDefault();
  setDraftSessionTarget(draftSessionTarget - Math.sign(event.deltaY));
}, { passive: false });
sessionStepper.addEventListener('focusout', (event) => {
  if (!stepperOpen) return;
  const next = event.relatedTarget;
  if (!next) return;
  if (sessionStepper.contains(next) || sessionPipsEl.contains(next)) return;
  closeFocusEditor({ commit: true });
});

sessionClear.addEventListener('click', (event) => {
  closeFocusEditor({ commit: true });
  settleTimer();
  if (completedSessions !== 0) {
    completedSessions = 0;
    saveTimer();
    updateTimer();
  }
  if (event.detail > 0) sessionClear.blur();
});

for (const button of modeButtons) {
  button.addEventListener('click', (event) => {
    closeTimeEditor();
    closeFocusEditor();
    if (timer.mode !== button.dataset.mode) {
      const direction = button.dataset.mode === 'break' ? 1 : -1;
      resetTimer(button.dataset.mode);
      if (isFocusPanelVisible() && !reducedMotion.matches) {
        focusModeMotion?.cancel();
        focusModeMotion = focusTime.animate([
          { opacity: 0.4, transform: `translate3d(0, ${direction * 4}px, 0)` },
          { opacity: 1, transform: 'translate3d(0, 0, 0)' },
        ], { duration: 150, easing: EASE_OUT });
      }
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

const todoKey = 'island.todos';
const savedTasks = readSaved(todoKey);
let foundActiveTask = false;
const tasks = Array.isArray(savedTasks) ? savedTasks.filter((task) => (
  task && typeof task.text === 'string' && typeof task.done === 'boolean'
)).map((task) => {
  const active = !task.done && Boolean(task.active) && !foundActiveTask;
  if (active) foundActiveTask = true;
  return { text: task.text, done: task.done, active };
}) : [];
const todoCount = byId('todo-count');
const undoButton = byId('todo-undo');
const focusTask = byId('focus-task');
let deletedTask;
let undoTimeout;
const compactTasks = byId('compact-tasks');
const compactTasksText = byId('compact-tasks-text');
const todoPanel = byId('panel-todo');
const todoHeading = todoPanel.querySelector('.todo-heading');
const todoTabs = [byId('todo-open-tab'), byId('todo-done-tab')];
const todoFormWrap = byId('todo-form-wrap');
const todoForm = byId('todo-form');
const todoScroll = byId('todo-entries');
const todoList = byId('todo-list');
const todoEmpty = byId('todo-empty');
const todoInput = byId('todo-input');
let showDoneTasks = false;
let todoListNudgeMotion;

function updateTodoCount() {
  const open = tasks.filter((task) => !task.done).length;
  const activeTask = tasks.find((task) => !task.done && task.active);
  const count = showDoneTasks ? tasks.length - open : open;
  todoCount.textContent = count ? `${count} ${showDoneTasks ? 'done' : 'open'}` : '';
  const showUndo = deletedTask?.task.done === showDoneTasks;
  undoButton.dataset.visible = String(showUndo);
  undoButton.inert = !showUndo;
  todoCount.dataset.visible = String(!showUndo && Boolean(todoCount.textContent));
  focusTask.querySelector('span').textContent = activeTask?.text ?? '';
  syncFocusSubline();
  todoEmpty.textContent = showDoneTasks ? 'No completed tasks' : 'No tasks in progress';
  const hasVisibleRows = Boolean(todoList.querySelector('li'));
  todoEmpty.dataset.visible = String(count === 0 && !hasVisibleRows);
  setCompactSegmentVisible(compactTasks, Boolean(activeTask));
  compactTasksText.textContent = activeTask?.text ?? '';
  compactTasks.dataset.label = activeTask ? `Pinned task: ${activeTask.text}` : '';
  updateCompactDetails();
}

function syncActiveTaskRows() {
  const openTasks = tasks.filter((task) => !task.done);
  if (showDoneTasks) return;
  todoList.querySelectorAll('li:not([data-leaving])').forEach((row, index) => {
    const task = openTasks[index];
    const isActive = Boolean(task?.active);
    row.toggleAttribute('data-active', isActive);
    const pin = row.querySelector('.todo-pin');
    if (pin && task) {
      pin.setAttribute('aria-pressed', String(isActive));
      pin.setAttribute('aria-label', isActive ? `Unpin ${task.text} from Island` : `Show ${task.text} on Island`);
    }
  });
}

function toggleActiveTask(targetTask) {
  const next = !targetTask.active;
  for (const task of tasks) task.active = false;
  if (next && !targetTask.done) targetTask.active = true;
  syncActiveTaskRows();
  saveTasks();
  updateTodoHeight();
  updateTodoOverflow();
}

function updateTodoOverflow() {
  updateOverflow(todoScroll);
}

const maxExpandedTasks = 3;

function visibleTodoContentHeight() {
  const items = todoList.querySelectorAll('li:not([data-leaving])');
  const count = Math.min(items.length, maxExpandedTasks);
  let height = 0;
  for (let i = 0; i < count; i++) {
    height += Number(items[i].dataset.targetHeight) || items[i].offsetHeight;
  }
  return height;
}

function updateTodoHeight() {
  if (todoPanel.hidden) return;
  const headingHeight = todoHeading.offsetHeight || 32;
  const chromeHeight = 14 + headingHeight + (showDoneTasks ? 10 : 55) + 10;
  const required = chromeHeight + visibleTodoContentHeight() + footerHeight + 2;
  const target = Math.min(maxTodoHeight, Math.max(baseIslandHeight, required));
  if (target === todoHeight) return;
  todoHeight = target;
  island.style.setProperty('--todo-height', `${target}px`);
  sendPointerRegion();
}

function animateTaskRowEnter(row) {
  if (reducedMotion.matches || !wantsExpanded || !islandVisible) return;
  const targetHeight = row.offsetHeight;
  row.dataset.targetHeight = String(targetHeight);
  row.classList.add('task-arrival');
  row.setAttribute('data-entering', '');
  const enter = row.animate([
    { height: '0px', opacity: 0, transform: 'translate3d(0, -4px, 0)' },
    { height: `${targetHeight}px`, opacity: 1, transform: 'translate3d(0, 0, 0)' },
  ], { duration: 190, easing: EASE_MORPH });
  const finish = () => {
    row.removeAttribute('data-entering');
    delete row.dataset.targetHeight;
  };
  enter.onfinish = finish;
  enter.oncancel = finish;
  row.addEventListener('animationend', () => row.classList.remove('task-arrival'), { once: true });
}

function setTodoStatus(done, focus = false, animate = false) {
  const direction = done ? 1 : -1;
  showDoneTasks = done;
  for (const [index, tab] of todoTabs.entries()) {
    const selected = Boolean(index) === done;
    tab.setAttribute('aria-selected', selected);
    tab.tabIndex = selected ? 0 : -1;
  }
  const activeTab = todoTabs[Number(done)];
  todoScroll.setAttribute('aria-labelledby', activeTab.id);
  todoFormWrap.dataset.visible = String(!done);
  todoFormWrap.inert = done;
  todoList.replaceChildren(...tasks.filter((task) => task.done === done).map(taskItem));
  todoScroll.scrollTop = 0;
  updateTodoCount();
  updateTodoHeight();
  updateTodoOverflow();
  if (animate && wantsExpanded && islandVisible && !reducedMotion.matches && todoList.children.length) {
    todoListNudgeMotion?.cancel();
    todoListNudgeMotion = todoList.animate([
      { opacity: 0.25, transform: `translate3d(${direction * 6}px, 0, 0)` },
      { opacity: 1, transform: 'translate3d(0, 0, 0)' },
    ], { duration: 150, easing: EASE_OUT });
  }
  if (focus) activeTab.focus({ preventScroll: true });
}

function saveTasks() {
  writeSaved(todoKey, JSON.stringify(tasks));
  updateTodoCount();
}

function clearUndo() {
  clearTimeout(undoTimeout);
  deletedTask = undefined;
  undoButton.dataset.visible = 'false';
  undoButton.inert = true;
  todoCount.dataset.visible = String(Boolean(todoCount.textContent));
}

undoButton.addEventListener('click', () => {
  if (!deletedTask) return;
  const { task, next } = deletedTask;
  if (tasks.some((item) => item.active)) task.active = false;
  const index = tasks.indexOf(next);
  tasks.splice(index < 0 ? tasks.length : index, 0, task);
  clearUndo();
  saveTasks();
  setTodoStatus(task.done);
  const restoredRow = todoList.children[tasks.filter((item) => item.done === task.done).indexOf(task)];
  if (restoredRow) {
    animateTaskRowEnter(restoredRow);
    restoredRow.scrollIntoView({ block: 'nearest' });
  }
});

function removeVisibleTask(item, focusSelector, moveFocus = false, kind = 'delete') {
  if (item.hasAttribute('data-leaving')) return;
  let nextItem = item.nextElementSibling;
  while (nextItem?.inert) nextItem = nextItem.nextElementSibling;
  if (!nextItem) {
    nextItem = item.previousElementSibling;
    while (nextItem?.inert) nextItem = nextItem.previousElementSibling;
  }
  if (!reducedMotion.matches && wantsExpanded && islandVisible) {
    item.inert = true;
    item.setAttribute('data-leaving', kind);
    const height = item.offsetHeight;
    const exit = kind === 'complete'
      ? item.animate([
        { height: `${height}px`, opacity: 1 },
        { height: `${height}px`, opacity: 0.7, offset: 0.44 },
        { height: '0px', opacity: 0 },
      ], { duration: 220, easing: EASE_MORPH })
      : item.animate([
        { height: `${height}px`, opacity: 1, transform: 'translate3d(0, 0, 0)' },
        { height: '0px', opacity: 0, transform: 'translate3d(-6px, 0, 0)' },
      ], { duration: 175, easing: EASE_EXIT });
    let cleaned = false;
    const cleanup = () => {
      if (cleaned) return;
      cleaned = true;
      item.remove();
      if (!todoList.children.length) todoEmpty.dataset.visible = 'true';
      updateTodoOverflow();
    };
    exit.onfinish = cleanup;
    exit.oncancel = cleanup;
  } else {
    item.remove();
  }
  saveTasks();
  if (item.isConnected) todoEmpty.dataset.visible = 'false';
  updateTodoHeight();
  updateTodoOverflow();
  if (moveFocus) {
    const fallback = todoTabs[Number(showDoneTasks)];
    (nextItem?.querySelector(focusSelector) || fallback).focus();
  } else if (document.activeElement && item.contains(document.activeElement)) {
    document.activeElement.blur();
  }
}

function taskItem(task) {
  const item = document.createElement('li');
  if (!task.done && task.active) item.setAttribute('data-active', '');
  const body = document.createElement('div');
  body.className = 'task-body';
  const checkbox = document.createElement('input');
  checkbox.type = 'checkbox';
  checkbox.setAttribute('aria-label', task.text);
  checkbox.checked = task.done;
  checkbox.addEventListener('change', () => {
    const keyboard = checkbox.matches(':focus-visible');
    task.done = checkbox.checked;
    if (task.done) task.active = false;
    removeVisibleTask(item, 'input', keyboard, task.done ? 'complete' : 'delete');
  });

  const text = document.createElement('span');
  const title = document.createElement('span');
  title.textContent = task.text;
  text.append(title);
  makeEditable(text, task.text, 'Edit task', (value) => {
    task.text = value;
    title.textContent = value;
    checkbox.setAttribute('aria-label', value);
    remove.setAttribute('aria-label', `Remove ${value}`);
    syncActiveTaskRows();
    saveTasks();
    updateTodoHeight();
    updateTodoOverflow();
  });
  body.append(checkbox, text);

  const actions = document.createElement('div');
  actions.className = 'todo-item-actions';

  if (!task.done) {
    const pin = document.createElement('button');
    pin.type = 'button';
    pin.className = 'icon-button todo-pin';
    const isActive = Boolean(task.active);
    pin.setAttribute('aria-pressed', String(isActive));
    pin.setAttribute('aria-label', isActive ? `Unpin ${task.text} from Island` : `Show ${task.text} on Island`);
    const pinIcon = createIcon('pin');
    pin.append(pinIcon);
    pin.addEventListener('click', (event) => {
      toggleActiveTask(task);
      if (event.detail > 0) pin.blur();
    });
    actions.append(pin);
  }

  const remove = document.createElement('button');
  remove.type = 'button';
  remove.className = 'icon-button';
  remove.setAttribute('aria-label', `Remove ${task.text}`);
  const icon = createIcon('x');
  remove.append(icon);
  remove.addEventListener('click', (event) => {
    const index = tasks.indexOf(task);
    deletedTask = { task, next: tasks[index + 1] };
    tasks.splice(index, 1);
    clearTimeout(undoTimeout);
    undoTimeout = setTimeout(clearUndo, 3000);
    removeVisibleTask(item, 'button:last-child', event.detail === 0, 'delete');
  });

  actions.append(remove);
  item.append(body, actions);
  return item;
}

todoTabs.forEach((tab, index) => {
  tab.addEventListener('click', () => {
    if (showDoneTasks !== Boolean(index)) setTodoStatus(Boolean(index), false, true);
  });
});
byId('todo-tabs').addEventListener('keydown', (event) => {
  const targetByKey = { ArrowLeft: !showDoneTasks, ArrowRight: !showDoneTasks, Home: false, End: true };
  if (!Object.hasOwn(targetByKey, event.key)) return;
  event.preventDefault();
  setTodoStatus(targetByKey[event.key], true, true);
});

const addTaskButton = todoForm.querySelector('button');
let addTaskMotion;
todoInput.addEventListener('input', () => {
  addTaskButton.disabled = !todoInput.value.trim();
});
todoForm.addEventListener('submit', (event) => {
  event.preventDefault();
  const text = todoInput.value.trim();
  if (!text) return;
  const task = { text, done: false, active: false };
  tasks.unshift(task);
  const row = taskItem(task);
  todoList.prepend(row);
  animateTaskRowEnter(row);
  todoScroll.scrollTop = 0;
  saveTasks();
  updateTodoHeight();
  updateTodoOverflow();
  todoInput.value = '';
  addTaskButton.disabled = true;
  todoInput.focus();
  if (!reducedMotion.matches) {
    addTaskMotion?.cancel();
    addTaskMotion = addTaskButton.animate([
      { scale: 0.92 },
      { scale: 1.03, offset: 0.6 },
      { scale: 1 },
    ], { duration: 150, easing: EASE_OUT });
  }
});

setTodoStatus(false);
todoScroll.addEventListener('scroll', updateTodoOverflow);
new ResizeObserver(updateTodoOverflow).observe(todoScroll);
document.fonts.ready.then(() => {
  updateTodoHeight();
});
updateClock();
updateTimer();
desktopWindow.setReducedMotion?.(reducedMotion.matches);
if (timer.endsAt !== null) {
  desktopWindow.scheduleTimer?.(timer.endsAt);
  syncTimerBell();
}
desktopWindow.onTimerFire?.((info) => updateTimer(Boolean(info?.alarmPlayed)));
desktopWindow.onSystemResume?.(() => {
  updateClock();
  updateTimer();
  syncTimerBell();
});
desktopWindow.onCompletionWave?.((info) => {
  const hiddenMode = Boolean(info?.hidden);
  if (info?.playSound) playTimerBell();
  if ((info?.playSound || info?.animateBorder) && !hiddenMode) pulseIslandBorder();
  playCompletionWave(hiddenMode);
});
reducedMotion.addEventListener('change', () => {
  desktopWindow.setReducedMotion?.(reducedMotion.matches);
  updateTimer();
  updateBrowserProgress();
});
measureCompactWidth();
// Commit changes in compact content width outside ResizeObserver delivery.
new ResizeObserver(() => requestAnimationFrame(() => measureCompactWidth())).observe(compact);
new ResizeObserver((entries) => {
  if (pillTimerState === 'idle') return;
  const box = entries[0]?.borderBoxSize?.[0];
  const w = box ? box.inlineSize : pillTimer.offsetWidth;
  const h = box ? box.blockSize : pillTimer.offsetHeight;
  syncPillTimerGeometry(w, h);
}).observe(pillTimer);
const onPillTimerTransitionStop = (event) => {
  if (event.target !== pillTimer) return;
  if (event.propertyName === 'width' || event.propertyName === 'height') {
    if (pillTimerState !== 'idle') syncPillTimerGeometry();
  } else if (event.propertyName === 'opacity' && pillTimerState === 'idle') {
    clearTimeout(pillRingIdleResetTimeout);
    pillRingIdleResetTimeout = undefined;
    setPillTimerProgress(0);
  }
};
pillTimer.addEventListener('transitionend', onPillTimerTransitionStop);
pillTimer.addEventListener('transitioncancel', onPillTimerTransitionStop);

// Keep the caret in the input's positioning context, including inside scrolled rows.
(() => {
  const caret = document.createElement('span');
  caret.className = 'smooth-caret';
  caret.setAttribute('aria-hidden', 'true');
  const mirror = document.createElement('span');
  mirror.style.cssText = 'position:fixed;top:-9999px;left:-9999px;visibility:hidden;white-space:pre;pointer-events:none;';
  mirror.setAttribute('aria-hidden', 'true');
  const mirrorText = document.createTextNode('');
  const prefix = document.createRange();
  mirror.append(mirrorText);
  document.body.append(mirror);

  let activeInput = null;
  let cachedMetrics = null;
  let lastResizeW = null;
  let lastResizeH = null;
  let typingTimer;
  let glideFrame;
  let measureFrame;
  let snapOnMeasure = false;
  let lastTick = 0;
  let curX = 0;
  let curY = 0;
  let targetX = 0;
  let targetY = 0;
  let snapped = false;

  const caretResizeObserver = new ResizeObserver((entries) => {
    if (!activeInput) return;
    const entry = entries.find((e) => e.target === activeInput);
    if (!entry) return;
    const { width, height } = entry.contentRect;
    if (cachedMetrics && lastResizeW !== null && lastResizeW === width && lastResizeH === height) return;
    const isInitial = lastResizeW === null;
    lastResizeW = width;
    lastResizeH = height;
    if (isInitial) return;
    refreshCaretMetrics(activeInput);
    scheduleCaret(true, false);
  });

  function isWritableTextInput(el) {
    return (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement)
      && !el.readOnly && !el.disabled
      && typeof el.selectionStart === 'number';
  }

  function stopGlide() {
    if (glideFrame !== undefined) {
      cancelAnimationFrame(glideFrame);
      glideFrame = undefined;
    }
  }

  function hideCaret() {
    stopGlide();
    if (measureFrame !== undefined) cancelAnimationFrame(measureFrame);
    measureFrame = undefined;
    snapOnMeasure = false;
    clearTimeout(typingTimer);
    caret.removeAttribute('data-visible');
    caret.removeAttribute('data-typing');
    if (activeInput) {
      caretResizeObserver.unobserve(activeInput);
      activeInput.removeAttribute('data-smooth-caret');
      activeInput = null;
    }
    cachedMetrics = null;
    lastResizeW = null;
    lastResizeH = null;
    snapped = false;
  }

  function refreshCaretMetrics(input) {
    const cs = getComputedStyle(input);
    const wrap = input instanceof HTMLTextAreaElement;
    mirror.style.whiteSpace = wrap ? 'pre-wrap' : 'pre';
    mirror.style.overflowWrap = cs.overflowWrap;
    mirror.style.width = wrap ? cs.width : 'auto';
    mirror.style.lineHeight = cs.lineHeight;
    // Chromium can return an empty font shorthand when tabular numerals are enabled.
    mirror.style.fontFamily = cs.fontFamily;
    mirror.style.fontSize = cs.fontSize;
    mirror.style.fontWeight = cs.fontWeight;
    mirror.style.fontStyle = cs.fontStyle;
    mirror.style.letterSpacing = cs.letterSpacing;
    mirror.style.fontVariantNumeric = cs.fontVariantNumeric;
    mirror.style.textTransform = cs.textTransform;
    cachedMetrics = {
      wrap,
      padLeft: parseFloat(cs.paddingLeft) || 0,
      padRight: parseFloat(cs.paddingRight) || 0,
      borderLeft: parseFloat(cs.borderLeftWidth) || 0,
      borderRight: parseFloat(cs.borderRightWidth) || 0,
      fontSize: parseFloat(cs.fontSize) || 14,
      textAlign: cs.textAlign,
    };
    return cachedMetrics;
  }

  function stepGlide(now) {
    glideFrame = undefined;
    if (!activeInput || !caret.hasAttribute('data-visible')) return;
    const dt = lastTick ? Math.min(0.05, (now - lastTick) / 1000) : 0.008;
    lastTick = now;
    const alpha = 1 - Math.exp(-dt * 28);
    curX += (targetX - curX) * alpha;
    curY += (targetY - curY) * alpha;
    if (Math.abs(targetX - curX) < 0.08 && Math.abs(targetY - curY) < 0.08) {
      curX = targetX;
      curY = targetY;
      caret.style.transform = `translate3d(${curX.toFixed(2)}px, ${curY.toFixed(2)}px, 0)`;
      return;
    }
    caret.style.transform = `translate3d(${curX.toFixed(2)}px, ${curY.toFixed(2)}px, 0)`;
    glideFrame = requestAnimationFrame(stepGlide);
  }

  function updateTarget(instant = false) {
    if (reducedMotion.matches || !activeInput || document.activeElement !== activeInput || !document.hasFocus()) {
      hideCaret();
      return;
    }
    const start = activeInput.selectionStart;
    const end = activeInput.selectionEnd;
    if (start === null || start !== end) {
      stopGlide();
      caret.removeAttribute('data-visible');
      return;
    }
    const host = activeInput.offsetParent;
    if (!host || activeInput.offsetWidth <= 0 || activeInput.offsetHeight <= 0) {
      stopGlide();
      caret.removeAttribute('data-visible');
      return;
    }
    if (caret.parentElement !== host) host.append(caret);

    const { wrap, padLeft, padRight, borderLeft, borderRight, fontSize, textAlign } = cachedMetrics || refreshCaretMetrics(activeInput);
    const width = activeInput.offsetWidth;
    const height = activeInput.offsetHeight;
    const contentWidth = width - padLeft - padRight - borderLeft - borderRight;
    const value = activeInput.value;
    if (mirrorText.data !== value) mirrorText.data = value;
    prefix.setStart(mirrorText, wrap ? start : 0);
    prefix.setEnd(mirrorText, wrap ? Math.min(start + 1, value.length) : start);
    const bounds = prefix.getBoundingClientRect();
    const box = mirror.getBoundingClientRect();
    const beforeWidth = wrap && value ? bounds.left - box.left : bounds.width;
    let originX = borderLeft + padLeft;
    if (textAlign === 'center' || textAlign === 'right') {
      const space = Math.max(0, contentWidth - box.width);
      originX += textAlign === 'center' ? space / 2 : space;
    }
    const rawX = activeInput.offsetLeft + originX + beforeWidth - activeInput.scrollLeft;
    const minX = activeInput.offsetLeft + borderLeft + padLeft;
    const maxX = activeInput.offsetLeft + width - borderRight - padRight - 1.5;
    targetX = Math.max(minX, Math.min(maxX, rawX));
    const h = Math.min(height - 4, Math.round(fontSize + 3));
    targetY = activeInput.offsetTop + (height - h) / 2;
    if (wrap && value) {
      targetY = activeInput.offsetTop + bounds.top - box.top + (bounds.height - h) / 2 - activeInput.scrollTop;
    }
    caret.style.height = `${h}px`;

    if (instant || !snapped) {
      stopGlide();
      curX = targetX;
      curY = targetY;
      snapped = true;
      caret.style.transform = `translate3d(${curX.toFixed(2)}px, ${curY.toFixed(2)}px, 0)`;
    } else if (glideFrame === undefined && (curX !== targetX || curY !== targetY)) {
      lastTick = performance.now();
      glideFrame = requestAnimationFrame(stepGlide);
    }
    caret.setAttribute('data-visible', '');
  }

  function scheduleCaret(instant = false, typing = false) {
    if (!activeInput) return;
    if (typing) {
      caret.setAttribute('data-typing', '');
      clearTimeout(typingTimer);
      typingTimer = setTimeout(() => caret.removeAttribute('data-typing'), 380);
    }
    // A single key can dispatch keydown, input, scroll and selectionchange together.
    snapOnMeasure ||= instant;
    if (measureFrame !== undefined) return;
    measureFrame = requestAnimationFrame(() => {
      measureFrame = undefined;
      updateTarget(snapOnMeasure);
      snapOnMeasure = false;
    });
  }

  function focusCaret(input) {
    if (reducedMotion.matches || !isWritableTextInput(input)) {
      hideCaret();
      return;
    }
    if (activeInput !== input) hideCaret();
    activeInput = input;
    activeInput.setAttribute('data-smooth-caret', '');
    lastResizeW = null;
    lastResizeH = null;
    refreshCaretMetrics(input);
    caretResizeObserver.observe(input);
    snapped = false;
    scheduleCaret(true, false);
  }

  document.addEventListener('focusin', (event) => focusCaret(event.target));
  document.addEventListener('focusout', hideCaret);
  window.addEventListener('focus', () => focusCaret(document.activeElement));
  reducedMotion.addEventListener('change', () => focusCaret(document.activeElement));

  document.addEventListener('input', (event) => {
    if (event.target === activeInput) scheduleCaret(false, true);
  });
  document.addEventListener('keydown', (event) => {
    if (event.target === activeInput) scheduleCaret(false, true);
  });
  document.addEventListener('pointerdown', (event) => {
    if (event.target === activeInput) scheduleCaret(false, true);
  });
  document.addEventListener('selectionchange', () => {
    if (activeInput && document.activeElement === activeInput) scheduleCaret(false, false);
  });
  document.addEventListener('scroll', (event) => {
    if (event.target === activeInput) scheduleCaret(true, false);
  }, true);
  window.addEventListener('blur', hideCaret);
})();
