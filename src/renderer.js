'use strict';

const byId = (id) => document.getElementById(id);
const island = document.querySelector('.island');
const hoverZone = document.querySelector('.hover-zone');
const rimLight = byId('rim-light');
const completionWave = byId('completion-wave');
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
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
let openTimeout;
let leaveTimeout;
let wantsExpanded = false;
let pointerInside = false;
let pinned = false;
let suppressHover = false;
let browserMedia = null;
let compactWidth;
let compactHeight;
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
let suppressClickUntil = 0;
let dragCandidate = null;

function measureCompactWidth() {
  const width = compact.offsetWidth + 2;
  const height = compact.offsetHeight + 2;
  if (width === compactWidth && height === compactHeight) return;
  compactWidth = width;
  compactHeight = height;
  hoverZone.style.setProperty('--compact-width', `${width}px`);
  hoverZone.style.setProperty('--compact-height', `${height}px`);
  if (!desktopWindow.fixedBounds && !wantsExpanded) fitCompactWindow();
  sendPointerRegion();
}

async function fitCompactWindow() {
  const width = compactWidth;
  await Promise.allSettled(island.getAnimations().map((transition) => transition.finished));
  if (!wantsExpanded && width === compactWidth) desktopWindow.setExpanded(false, width + 16);
}

function selectTab(selectedTab, focus = false) {
  const changed = selectedTab.getAttribute('aria-selected') !== 'true';
  for (const tab of tabs) {
    const selected = tab === selectedTab;
    tab.setAttribute('aria-selected', selected);
    tab.tabIndex = selected ? 0 : -1;
    byId(tab.getAttribute('aria-controls')).hidden = !selected;
  }
  island.dataset.panel = selectedTab.getAttribute('aria-controls');
  selectedTab.parentElement.style.setProperty('--selected', tabs.indexOf(selectedTab));
  if (changed && island.dataset.panel === 'panel-todo') updateTodoHeight();
  if (changed) {
    closeFocusEditor();
    if (monthPickerOpen) setMonthPickerOpen(false);
    updateBrowserProgress();
    updateTimer();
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
  island.dataset.expanded = String(expanded);
  compact.inert = expanded;
  compactBrowser.inert = expanded;
  expandedView.inert = !expanded;
  expandButton.setAttribute('aria-expanded', expanded);
  updateBrowserProgress();
  syncMediaPanelOpen();
  if (!expanded) {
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
  if (!compactBrowser.hidden) {
    const orbRect = compactBrowser.getBoundingClientRect();
    if (x >= orbRect.left - 3.5 && x <= orbRect.right + 3.5) return byId('tab-media');
  }
  const segments = [...expandButton.children].filter((item) => !item.hidden);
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
  return draggingIsland || !calendarOverlay.hidden || (document.hasFocus()
    && document.activeElement.matches('#todo-input, #event-input, .inline-edit, #focus-editor *'));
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

function surfaceBounds(element, radius) {
  let x = 0;
  let y = 0;
  for (let node = element; node; node = node.offsetParent) {
    x += node.offsetLeft;
    y += node.offsetTop;
  }
  return { x, y, width: element.offsetWidth, height: element.offsetHeight, radius };
}

function flushPointerRegion() {
  pointerRegionFrame = undefined;
  if (!desktopWindow.fixedBounds || !desktopWindow.setPointerRegion) return;
  const main = surfaceBounds(island, wantsExpanded ? 23 : 17);
  const companion = wantsExpanded
    ? (monthlyWindow.hasAttribute('data-visible') ? surfaceBounds(monthlyWindow, 23) : undefined)
    : (!compactBrowser.hidden ? surfaceBounds(compactBrowser, 17) : undefined);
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
  if (event.target === hoverZone && event.propertyName === 'transform' && islandVisible) {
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
    requestAnimationFrame(reveal);
    // Guarantee reveal even if Chromium delays rAF right after showInactive().
    showFallbackTimeout = setTimeout(reveal, 50);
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
      hideAckTimeout = setTimeout(finish, 165);
    }
  }
}

if (desktopWindow.onVisibilityChange) {
  desktopWindow.onVisibilityChange(setIslandVisibility);
} else {
  hoverZone.dataset.visibility = 'visible';
}

desktopWindow.onLayoutChange?.((layout) => {
  if (!layout) return;
  document.body.dataset.align = layout.align || 'center';
  document.body.dataset.companion = layout.companion || 'right';
  if (Number.isFinite(layout.topOffset)) {
    document.body.style.setProperty('--top-offset', `${layout.topOffset}px`);
  }
  hoverZone.style.setProperty('--custom-offset-x', `${layout.offsetX || 0}px`);
  lastPointerSignature = '';
  sendPointerRegion();
});

let snapMotion;

desktopWindow.onSnapped?.((edge) => {
  if (edge === 'center-engage') {
    island.setAttribute('data-center-magnet', '');
    if (reducedMotion.matches) return;
    snapMotion?.cancel();
    snapMotion = island.animate([
      { scale: 1, translate: '0 0', borderColor: '#282828', boxShadow: '0 4px 9px #0008' },
      { scale: 1.05, translate: '0 1.5px', borderColor: '#e5e5e5', boxShadow: '0 6px 24px #ffffff38, 0 0 0 1.5px #ffffff60', offset: 0.3 },
      { scale: 0.985, translate: '0 -0.5px', borderColor: '#b0b0b0', boxShadow: '0 4px 18px #ffffff26, 0 0 0 1px #ffffff40', offset: 0.65 },
      { scale: 1, translate: '0 0', borderColor: '#9a9a9a', boxShadow: '0 4px 18px #ffffff24, 0 0 0 1px #ffffff38' },
    ], { duration: 320, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' });
  } else if (edge === 'center-release-left' || edge === 'center-release-right') {
    island.removeAttribute('data-center-magnet');
    if (reducedMotion.matches) return;
    const kick = edge === 'center-release-right' ? 3 : -3;
    snapMotion?.cancel();
    snapMotion = island.animate([
      { transform: 'translate3d(0, 0, 0) scale(1, 1)' },
      { transform: `translate3d(${kick}px, 0, 0) scale(1.022, 0.988)`, offset: 0.35 },
      { transform: 'translate3d(0, 0, 0) scale(1, 1)' },
    ], { duration: 200, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' });
  }
});

island.addEventListener('pointerdown', (event) => {
  if (event.button !== 0 || !desktopWindow.startDrag) return;
  const onCompact = Boolean(event.target.closest('.compact-open'));
  const onInteractive = Boolean(event.target.closest(
    'button, input, textarea, [tabindex="0"], a, label, .media-scrub, .editable, .monthly-title, .ring-stage',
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
  desktopWindow.moveDrag?.();
});

function finishIslandDrag(event) {
  if (!dragCandidate || (event && event.pointerId !== dragCandidate.pointerId)) return;
  const wasDragging = dragCandidate.started;
  const { pointerId } = dragCandidate;
  dragCandidate = null;
  if (!wasDragging) return;
  suppressClickUntil = Date.now() + 180;
  draggingIsland = false;
  snapMotion?.cancel();
  island.removeAttribute('data-dragging');
  island.removeAttribute('data-center-magnet');
  try { island.releasePointerCapture(pointerId); } catch {}
  desktopWindow.endDrag?.();
  lastPointerSignature = '';
  sendPointerRegion();
}

window.addEventListener('pointerup', finishIslandDrag);
window.addEventListener('pointercancel', finishIslandDrag);

function updateRimLight(point) {
  if (point) rimLight.style.setProperty('--rim-position', `${point.x}px ${point.y}px`);
  rimLight.toggleAttribute('data-active', Boolean(point));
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
  const regionObserver = new ResizeObserver(sendPointerRegion);
  regionObserver.observe(island);
  regionObserver.observe(monthlyWindow);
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
  if (!calendarOverlay.hidden) {
    event.preventDefault();
    closeEventPopup();
  } else if (monthPickerOpen) {
    event.preventDefault();
    setMonthPickerOpen(false);
    calendarMonthButton.focus({ preventScroll: true });
  } else if (!focusEditor.hidden) {
    event.preventDefault();
    closeFocusEditor(true);
  } else collapseIsland(true);
});

const clockFormat = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' });
const compactTime = byId('compact-time');
const compactTimeText = byId('compact-time-text');
const compactTimeDot = byId('compact-time-dot');

function updateClock() {
  clearTimeout(clockTimeout);
  const now = new Date();
  const time = clockFormat.format(now);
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
const mediaTimeline = byId('media-timeline');
const mediaElapsed = byId('media-elapsed');
const mediaDuration = byId('media-duration');
const mediaProgress = byId('media-progress');
const mediaSeek = byId('media-seek');
const browserPlayer = byId('browser-player');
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
const compactBrowserTitleWrap = byId('compact-browser-title-wrap');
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
let iconMotion;
let waveReset = [];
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

function updateCompactDetails() {
  const hasMedia = Boolean(browserMedia);
  const orbChanged = compactBrowser.hidden !== !hasMedia;
  compactBrowser.hidden = !hasMedia;
  const hasOtherDetail = !compactTasks.hidden || !compactEvent.hidden;
  compactBrowserTitleWrap.hidden = !hasMedia || hasOtherDetail;
  expandButton.dataset.idle = String(!hasOtherDetail && compactBrowserTitleWrap.hidden);
  const visibleStatus = [...expandButton.children, compactBrowser].filter((item) => item && !item.hidden)
    .map((item) => (item.dataset.label || item.textContent).trim()).filter(Boolean);
  if (compactTimerLabel) visibleStatus.push(compactTimerLabel);
  const label = ['Expand Island', ...visibleStatus].join('. ');
  if (label !== lastCompactLabel) {
    lastCompactLabel = label;
    expandButton.setAttribute('aria-label', label);
  }
  if (orbChanged) sendPointerRegion();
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
    mediaTimeline.hidden = true;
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
  mediaTimeline.hidden = false;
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

function renderPlayback(animateIcon = false) {
  const playing = pendingPlayback?.playing ?? Boolean(browserMedia?.playing);
  const wasPlaying = browserPlayer.dataset.playing === 'true';
  if (wasPlaying !== playing) {
    for (const animation of waveReset) animation.cancel();
    const visibleBars = wantsExpanded ? (browserPlayer.closest('[hidden], [inert]') ? [] : waveBars)
      : (compactBrowser.hidden ? [] : miniBars);
    const frames = islandVisible && wasPlaying && !reducedMotion.matches
      ? visibleBars.map((bar) => {
        const frame = getComputedStyle(bar);
        return { transform: frame.transform, opacity: frame.opacity };
      })
      : [];
    browserPlayer.dataset.playing = String(playing);
    compactBrowser.dataset.playing = String(playing);
    // The orb's bars have different resting styles to form the pause symbol.
    const rest = visibleBars === miniBars ? {} : { transform: 'scaleY(.20)', opacity: 0.55 };
    waveReset = frames.map((frame, index) => visibleBars[index].animate([frame, rest], {
      duration: 300, easing: 'cubic-bezier(.15,.72,.24,1)',
    }));
  }

  browserPlay.disabled = !browserMedia?.canToggle;
  const label = playing ? 'Pause media' : 'Play media';
  if (browserPlay.getAttribute('aria-label') !== label) {
    browserPlay.setAttribute('aria-label', label);
    const icon = browserPlay.firstElementChild;
    icon.className = `icon icon-${playing ? 'pause' : 'play'}`;
    if (animateIcon && !reducedMotion.matches) {
      iconMotion?.cancel();
      iconMotion = icon.animate([
        { transform: 'scale(.72)', opacity: 0.5 },
        { transform: 'scale(1)', opacity: 1 },
      ], { duration: 150, easing: 'ease-out' });
    }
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
  renderPlayback(true);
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
browserArtwork.addEventListener('error', () => { browserArtwork.hidden = true; });

window.islandWindow.onBrowserMedia((session) => {
  const sessionChanged = browserMedia?.sessionKey !== session?.sessionKey;
  const hasArtworkField = Boolean(session && Object.hasOwn(session, 'artwork'));
  const artwork = hasArtworkField ? session.artwork : (sessionChanged ? null : browserMedia?.artwork ?? null);
  const artworkChanged = artwork !== (browserMedia?.artwork ?? null);
  if (session && browserMedia && islandVisible && wantsExpanded && !reducedMotion.matches
    && island.dataset.panel === 'panel-media'
    && (sessionChanged || session.title !== browserMedia.title || artworkChanged)) {
    trackMeta.parentNode.querySelector('.previous-track')?.remove();
    const previous = trackMeta.cloneNode(true);
    previous.querySelectorAll('[id]').forEach((node) => node.removeAttribute('id'));
    previous.classList.add('previous-track');
    previous.setAttribute('aria-hidden', 'true');
    trackMeta.after(previous);
    previous.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 160 }).onfinish = () => previous.remove();
    trackMeta.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 180 });
  }
  browserMedia = session && { ...session, artwork };
  browserPrevious.disabled = !session?.canPrevious;
  browserNext.disabled = !session?.canNext;
  if (pendingPlayback && (pendingPlayback.sessionKey !== session?.sessionKey
    || pendingPlayback.playing === session?.playing)) clearPlaybackIntent();
  mediaIdle.hidden = Boolean(session);
  browserPlayer.hidden = !session;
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
    const artIconClass = session.kind === 'video' ? 'icon icon-video' : 'icon icon-music-2';
    if (browserArtIcon && browserArtIcon.className !== artIconClass) {
      browserArtIcon.className = artIconClass;
    }
    const sources = Array.isArray(session.sources) ? session.sources : [];
    const hasMultiple = sources.length > 1;
    mediaSourceSwitch.hidden = !hasMultiple;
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
    mediaSourceSwitch.hidden = true;
    browserPlayer.style.setProperty('--wave-gain', '1');
  }

  if (artworkChanged) {
    browserArtwork.hidden = !artwork;
    if (artwork) browserArtwork.src = artwork;
    else browserArtwork.removeAttribute('src');
  }
  syncMediaTimeline(sessionChanged);
  updateBrowserProgress();
  updateCompactDetails();
});

function readSaved(key) {
  try {
    return JSON.parse(localStorage.getItem(key));
  } catch {
    return null;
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
const eventScroll = byId('event-scroll');
const eventList = byId('event-list');
const addEventButton = byId('add-event');
const monthlyCount = byId('monthly-count');
const monthlyScroll = byId('monthly-scroll');
const monthlyList = byId('monthly-list');
const monthlyArchive = byId('monthly-archive');
const monthlyArchiveToggle = byId('monthly-archive-toggle');
const monthlyArchiveCount = byId('monthly-archive-count');
const monthlyArchivedList = byId('monthly-archived-list');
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
      compactEvent.hidden = true;
      updateCompactDetails();
    }
    return;
  }
  if (compactEvent.hidden && lastReminderMinute === date + time) return;
  compactEvent.dataset.date = date;
  const suffix = due.length > 1 ? ` +${due.length - 1}` : '';
  compactEventTime.textContent = time;
  compactEventTitle.textContent = `${next.title}${suffix}`;
  compactEvent.dataset.label = `${time} ${next.title}${suffix}`;
  if (!compactEvent.hidden) return;
  lastReminderMinute = date + time;
  compactEvent.hidden = false;
  updateCompactDetails();
  clearTimeout(reminderTimeout);
  reminderTimeout = setTimeout(() => {
    compactEvent.hidden = true;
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

function renderCalendar() {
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
  monthlyWindow.inert = !visible || !calendarOverlay.hidden;
  sendPointerRegion();
}

function createMonthlyRow({ date, index, time, title, done }, added) {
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
  label.addEventListener('dblclick', () => openEventPopup(date, index));
  label.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter' && event.key !== 'F2') return;
    event.preventDefault();
    openEventPopup(date, index);
  });
  body.append(meta, label);

  const actions = document.createElement('div');
  actions.className = 'monthly-item-actions';

  const toggleDone = document.createElement('button');
  toggleDone.className = 'monthly-action';
  toggleDone.type = 'button';
  toggleDone.setAttribute('aria-label', done ? `Restore ${title}` : `Mark ${title} done`);
  const doneIcon = document.createElement('i');
  doneIcon.className = `icon ${done ? 'icon-rotate-ccw' : 'icon-check'}`;
  doneIcon.setAttribute('aria-hidden', 'true');
  toggleDone.append(doneIcon);
  toggleDone.addEventListener('click', (event) => updateEntry(event, false));

  const remove = document.createElement('button');
  remove.className = 'monthly-action';
  remove.type = 'button';
  remove.setAttribute('aria-label', `Delete ${title}`);
  const removeIcon = document.createElement('i');
  removeIcon.className = 'icon icon-trash-2';
  removeIcon.setAttribute('aria-hidden', 'true');
  remove.append(removeIcon);
  remove.addEventListener('click', (event) => updateEntry(event, true));

  function updateEntry(event, deleting) {
    const dayEvents = calendarEvents[date];
    if (!dayEvents?.[index]) return;
    const list = row.parentElement;
    const position = Array.prototype.indexOf.call(list.children, row);
    if (deleting) {
      dayEvents.splice(index, 1);
      if (!dayEvents.length) delete calendarEvents[date];
    } else {
      dayEvents[index].done = !done;
    }
    saveCalendar();
    if (event.detail !== 0) return;
    const neighbor = list.children[position] ?? list.lastElementChild;
    const fallback = monthlyArchive.hidden ? calendarMonthButton : monthlyArchiveToggle;
    (neighbor?.querySelector('.monthly-title') ?? fallback).focus();
  }

  actions.append(toggleDone, remove);
  row.append(body, actions);
  if (date === added?.date && index === added.index) {
    row.classList.add('event-arrival');
  }
  return row;
}

function renderMonthlyEvents(added, resetScroll = false) {
  const month = dateKey(viewMonth).slice(0, 7);
  const changed = renderedMonth !== month;
  if (changed) archivedExpanded = false;
  renderedMonth = month;
  const events = Object.keys(calendarEvents).filter((date) => date.startsWith(`${month}-`)).sort()
    .flatMap(dayEntries);

  const previousScroll = changed || resetScroll ? 0 : monthlyScroll.scrollTop;
  archivedEvents = events.filter((item) => item.done);
  monthlyArchivedList.replaceChildren();
  monthHasEvents = events.length > 0;
  if (!monthHasEvents) {
    monthlyList.replaceChildren();
    monthlyArchive.hidden = true;
    updateMonthlyVisibility();
    return;
  }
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
  monthlyArchivedList.hidden = !archivedExpanded;
}

monthlyArchiveToggle.addEventListener('click', (event) => {
  archivedExpanded = !archivedExpanded;
  updateMonthlyArchive();
  updateOverflow(monthlyScroll);
  if (event.detail > 0) monthlyArchiveToggle.blur();
});

function saveCalendar(added) {
  localStorage.setItem(calendarKey, JSON.stringify(calendarEvents));
  updateReminder(new Date());
  markCalendarDates(added?.first ? added.date : undefined);
  renderEvents(added?.index);
  renderMonthlyEvents(added);
}

function renderEvents(addedIndex, editIndex) {
  if (!selectedDay) return;
  const events = calendarEvents[selectedDay] ?? [];
  selectedDate.textContent = dayFormat.format(keyDate(selectedDay));
  let startEdit;
  const rows = dayEntries(selectedDay).map(({ entry, index, time, title }, position) => {
    const item = document.createElement('li');
    if (index === addedIndex) item.classList.add('event-arrival');
    const label = document.createElement('span');
    const remove = document.createElement('button');
    const icon = document.createElement('i');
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
      return eventList.querySelector(`[data-index="${index}"] .editable`);
    });
    item.dataset.index = index;
    if (index === editIndex) startEdit = edit;
    if (entry.done) label.classList.add('muted');
    remove.className = 'icon-button event-remove';
    remove.type = 'button';
    remove.setAttribute('aria-label', `Remove event ${entry.text}`);
    icon.className = 'icon icon-x';
    icon.setAttribute('aria-hidden', 'true');
    remove.append(icon);
    remove.addEventListener('click', () => {
      events.splice(index, 1);
      if (!events.length) delete calendarEvents[selectedDay];
      saveCalendar();
      (eventList.children[Math.min(position, events.length - 1)]?.querySelector('button') ?? eventInput)
        .focus({ preventScroll: true });
    });
    item.append(label, remove);
    return item;
  });
  eventList.replaceChildren(...rows);
  eventScroll.hidden = !rows.length;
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

function openEventPopup(key, editIndex) {
  clearTimeout(leaveTimeout);
  selectedDay = key;
  monthlyOpener = editIndex === undefined ? null : calendarEvents[key][editIndex];
  eventInput.value = '';
  setEventTime(null);
  markCalendarDates();
  calendarOverlay.hidden = false;
  calendarPanels.inert = true;
  calendarNav.inert = true;
  updateMonthlyVisibility();
  eventScroll.scrollTop = 0;
  renderEvents(undefined, editIndex);
  if (editIndex === undefined) eventInput.focus({ preventScroll: true });
}

function closeEventPopup() {
  const opener = calendarDays.querySelector(`[data-date="${selectedDay}"]`);
  const index = monthlyOpener ? calendarEvents[selectedDay]?.indexOf(monthlyOpener) : -1;
  const monthlyLabel = index >= 0 && monthlyWindow.querySelector(
    `[data-date="${selectedDay}"][data-index="${index}"] .monthly-title`);
  monthlyOpener = null;
  calendarOverlay.hidden = true;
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
    .filter((control) => !control.disabled && !control.closest('[hidden]'));
  const first = controls[0];
  const last = controls.at(-1);
  if ((!event.shiftKey && event.target === last) || (event.shiftKey && event.target === first)) {
    event.preventDefault();
    (event.shiftKey ? last : first).focus();
  }
});

function renderMonthPicker() {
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
}

function setMonthPickerOpen(open) {
  if (monthPickerOpen === open) return;
  monthPickerOpen = open;
  calendarMonthButton.setAttribute('aria-expanded', String(open));
  calendarWeekdays.hidden = open;
  calendarDays.hidden = open;
  calendarPicker.hidden = !open;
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

function showMonth(date) {
  viewMonth = monthStart(date);
  selectedDay = null;
  if (monthPickerOpen) setMonthPickerOpen(false);
  renderCalendar();
}

for (let index = 0; index < 7; index++) {
  const weekday = document.createElement('span');
  weekday.textContent = weekdayFormat.format(localDate(2024, 0, 7 + (firstWeekday + index) % 7));
  calendarWeekdays.append(weekday);
}
previousMonthButton.addEventListener('click', () => {
  if (monthPickerOpen) {
    pickerYear = Math.max(1970, pickerYear - 1);
    renderMonthPicker();
  } else {
    showMonth(monthStart(viewMonth, -1));
  }
});
nextMonthButton.addEventListener('click', () => {
  if (monthPickerOpen) {
    pickerYear = Math.min(2100, pickerYear + 1);
    renderMonthPicker();
  } else {
    showMonth(monthStart(viewMonth, 1));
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
      { scale: 0.9 },
      { scale: 1.035, offset: 0.65 },
      { scale: 1 },
    ], { duration: 180, easing: 'ease-out' });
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
const defaultMinutes = { focus: 25, break: 5 };
const durationLimit = { focus: 120, break: 30 };
const savedDurations = readSaved(durationKey);
const durationMinutes = {
  focus: validMinutes(savedDurations?.focus, 'focus') ?? defaultMinutes.focus,
  break: validMinutes(savedDurations?.break, 'break') ?? defaultMinutes.break,
};
const focusPanel = byId('panel-focus');
const focusMain = byId('focus-main');
const editDuration = byId('edit-duration');
const focusEditor = byId('focus-editor');
const focusValue = byId('focus-value');
const focusUnit = byId('focus-unit');
const focusDec = byId('focus-dec');
const focusInc = byId('focus-inc');
const focusSave = byId('focus-save');
const focusHint = byId('focus-hint');
let editorOpener;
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
const pillTimerBreakMask = byId('pill-timer-break-mask');
const pillTimerMaskArc = byId('pill-timer-mask-arc');
const pillTimerTrack = byId('pill-timer-track');
const pillTimerProgress = byId('pill-timer-progress');
const pillTimerBreakProgress = byId('pill-timer-break-progress');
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
let lastPillRingW = 0;
let lastPillRingH = 0;
let lastPillRingMode = '';
let lastPillRingProgress = -1;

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

  const d = capsulePath(rw, rh);
  pillTimerSvg.setAttribute('viewBox', `0 0 ${rw} ${rh}`);
  pillTimerBreakMask.setAttribute('x', '-4');
  pillTimerBreakMask.setAttribute('y', '-4');
  pillTimerBreakMask.setAttribute('width', String(rw + 8));
  pillTimerBreakMask.setAttribute('height', String(rh + 8));
  pillTimerTrack.setAttribute('d', d);
  pillTimerProgress.setAttribute('d', d);
  pillTimerBreakProgress.setAttribute('d', d);
  pillTimerMaskArc.setAttribute('d', d);

  // Even dash count keeps 12/3/6/9 o'clock symmetric with zero seam at top center.
  const perimeter = capsulePerimeter(rw, rh);
  const dashCount = Math.max(12, 2 * Math.round(perimeter / 16));
  const period = perimeter / dashCount;
  const dashLen = Math.max(1.2, period * 0.34);
  const dashGap = period - dashLen;
  pillTimer.style.setProperty('--break-dash', `${dashLen.toFixed(2)} ${dashGap.toFixed(2)}`);
  pillTimer.style.setProperty('--break-offset', `${(-dashGap / 2).toFixed(2)}`);
}

function setPillTimerProgress(progress, instant = false) {
  const clamped = Math.max(0, Math.min(1, progress));
  const offset = (PILL_RING_PATH_LEN * (1 - clamped)).toFixed(1);
  if (pillTimerProgress.style.strokeDashoffset === offset) return;
  if (instant) {
    pillTimerProgress.style.transition = 'none';
    pillTimerMaskArc.style.transition = 'none';
  }
  pillTimerProgress.style.strokeDashoffset = offset;
  pillTimerMaskArc.style.strokeDashoffset = offset;
  if (instant) {
    pillTimerProgress.getBoundingClientRect();
    pillTimerProgress.style.transition = '';
    pillTimerMaskArc.style.transition = '';
  }
}

function validMinutes(value, mode) {
  return Number.isInteger(value) && value >= 1 && value <= durationLimit[mode] ? value : null;
}

function newTimer(mode) {
  const durationMs = durationMinutes[mode] * 60000;
  return { mode, durationMs, remainingMs: durationMs, endsAt: null };
}

function readTimer() {
  const saved = savedTimer;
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

let timer = readTimer();

function remainingTime() {
  if (timer.endsAt === null) return timer.remainingMs;
  return Math.min(timer.durationMs, Math.max(0, timer.endsAt - Date.now()));
}

function saveTimer() {
  localStorage.setItem(timerKey, JSON.stringify({ ...timer, completedSessions, sessionTarget }));
  desktopWindow.scheduleTimer?.(timer.endsAt);
}

function prepareTimerBell() {
  if (timer.endsAt === null || !remainingTime()) return;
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

  for (const { freq, offset, decay, attack, harmonics } of voices) {
    const at = start + offset;
    for (const { ratio, peak, decayScale } of harmonics) {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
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
  // Use Chromium Web Audio (direct WASAPI) for both visible and hidden states so sound is
  // instant (zero process-spawn/compile lag) and 100% identical, falling back to native WAV only on failure.
  try {
    toneContext ??= new AudioContext();
    const ctx = toneContext;
    if (ctx.state === 'running') {
      scheduleBellChime(ctx);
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
      if (settled) return;
      settled = true;
      clearTimeout(fallback);
      if (ctx.state === 'running') {
        scheduleBellChime(ctx);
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
    float caustic = 0.5 + 0.5 * sin(angle * 2.0 - t * 2.6 + rel.x * 0.012);
    float shimmer = 0.5 + 0.5 * cos(angle * 3.0 + t * 2.1 - rel.y * 0.014);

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
    radiance *= fadeL * fadeR * fadeB;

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
let waveStartedAt = 0;

function ensureHorizonGl() {
  if (horizonGl || !completionWave) return horizonGl;
  const gl = completionWave.getContext('webgl', {
    alpha: true,
    premultipliedAlpha: true,
    antialias: true,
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
  if (!ctx) return;

  const hiddenMode = fromHidden || !islandVisible;
  const align = document.body.dataset.align || 'center';
  const offsetX = parseFloat(hoverZone.style.getPropertyValue('--custom-offset-x')) || 0;
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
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

  if (hiddenMode) {
    if (align === 'left') cx = 12 + halfW;
    else if (align === 'right') cx = window.innerWidth - 12 - halfW;
    cy = 0;
  } else {
    const rect = island.getBoundingClientRect();
    if (rect.width > 0 && rect.height > 0) {
      cx = rect.left + rect.width / 2;
      cy = rect.top + rect.height / 2;
      halfW = rect.width / 2;
      halfH = rect.height / 2;
      radius = wantsExpanded ? 23 : Math.min(19, halfH);
    }
  }

  completionWave.dataset.hidden = String(hiddenMode);
  completionWave.setAttribute('data-active', '');

  const fadeL = align === 'left' ? 0.0 : 1.0;
  const fadeR = align === 'right' ? 0.0 : 1.0;
  const startMs = performance.now();
  const durationSec = 1.85;
  const draw = (ts) => {
    const elapsed = (ts - startMs) / 1000;
    const { gl, u } = ctx;
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    if (elapsed >= durationSec) {
      horizonFrame = undefined;
      completionWave.removeAttribute('data-active');
      return;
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
  const timing = { duration: 1150, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' };
  island.animate([
    { scale: 1, borderColor: 'rgba(255, 255, 255, 0.11)', boxShadow: '0 4px 10px #0008' },
    { scale: 1.012, borderColor: '#9fb4d0', boxShadow: '0 5px 18px #d8e8ff20, 0 0 0 1px #ffffff24', offset: 0.14 },
    { scale: 1.02, borderColor: '#dce8f8', boxShadow: '0 6px 26px #dcecff32, 0 0 0 1px #ffffff42', offset: 0.28 },
    { scale: 0.998, borderColor: '#4c5664', boxShadow: '0 4px 12px #0009', offset: 0.62 },
    { scale: 1, borderColor: 'rgba(255, 255, 255, 0.11)', boxShadow: '0 4px 10px #0008' },
  ], timing);
  if (!wantsExpanded && pillTimerState !== 'idle') {
    pillTimer.animate([
      { scale: 1 },
      { scale: 1.012, offset: 0.14 },
      { scale: 1.02, offset: 0.28 },
      { scale: 0.998, offset: 0.62 },
      { scale: 1 },
    ], timing);
  }
}

function settleTimer(skipBell = false) {
  const remainingMs = remainingTime();
  if (timer.endsAt !== null && remainingMs === 0) {
    clearTimeout(timerTimeout);
    timerTimeout = undefined;
    timer = { ...timer, remainingMs: 0, endsAt: null };
    if (timer.mode === 'focus' && completedSessions < sessionTarget) completedSessions++;
    saveTimer();
    if (!skipBell) playTimerBell();
    syncTimerBell(true);
    playCompletionWave(!islandVisible);
    pulseIslandBorder();
  }
  return remainingMs;
}

function isFocusPanelVisible() {
  return islandVisible && wantsExpanded && island.dataset.panel === 'panel-focus';
}

let lastSessionPipsSig = '';

function renderSessionPips(running) {
  const current = running && timer.mode === 'focus' ? completedSessions : -1;
  const target = editorOpener === sessionPipsEl && focusValue.validity.valid
    ? focusValue.valueAsNumber : sessionTarget;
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
  focusProgressFill.style.transform = `scaleX(${Math.max(0, Math.min(1, frac)).toFixed(4)})`;

  renderSessionPips(running);

  const status = complete ? `${timer.mode === 'focus' ? 'Focus' : 'Break'} complete` : '';
  if (focusStatus.textContent !== status) focusStatus.textContent = status;
  focusStatus.hidden = !status;

  const prevState = pillTimerState;
  const nextState = isIdle ? 'idle' : complete ? 'complete' : running ? 'running' : 'paused';
  const stateChanged = nextState !== prevState;
  const modeChanged = timer.mode !== lastPillRingMode;
  pillTimerState = nextState;
  lastPillRingMode = timer.mode;
  if (pillTimer.dataset.state !== nextState) pillTimer.dataset.state = nextState;
  if (pillTimer.dataset.mode !== timer.mode) pillTimer.dataset.mode = timer.mode;

  const elapsedProgress = complete ? 1 : isIdle ? 0 : Math.max(0, Math.min(1, 1 - frac));
  const visualProgress = complete
    ? 1
    : isIdle
      ? 0
      : (timer.mode === 'focus' ? Math.max(0.002, elapsedProgress) : elapsedProgress);

  if (nextState !== 'idle') {
    syncPillTimerGeometry();
    const snap = stateChanged || modeChanged || prevState === 'idle' || prevState === 'complete'
      || visualProgress < lastPillRingProgress;
    setPillTimerProgress(visualProgress, snap);
  } else if (stateChanged) {
    setPillTimerProgress(0, true);
  }
  lastPillRingProgress = visualProgress;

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
    compactTimerLabel = nextTimerLabel;
    updateCompactDetails();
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

function syncFocusEditor() {
  const sessions = editorOpener === sessionPipsEl;
  const value = focusValue.valueAsNumber;
  const max = Number(focusValue.max);
  const valid = focusValue.validity.valid;
  focusDec.disabled = value <= 1;
  focusInc.disabled = value >= max;
  focusSave.disabled = !valid;
  focusValue.setAttribute('aria-invalid', String(!valid));
  focusUnit.textContent = sessions ? (value === 1 ? 'session' : 'sessions') : 'min';
  if (!valid) {
    focusHint.textContent = `Enter a whole number from 1 to ${max}`;
  } else if (sessions) {
    focusHint.textContent = `Session target · 1 to ${max}`;
  } else {
    const willReset = value !== durationMinutes[timer.mode] && focusPanel.dataset.idle === 'false';
    focusHint.textContent = willReset ? 'Saving resets the current timer' : `1 to ${max} minutes`;
  }
  if (sessions) renderSessionPips(timer.endsAt !== null);
}

function closeFocusEditor(restoreFocus = false) {
  if (!editorOpener) return;
  const opener = editorOpener;
  editorOpener = undefined;
  focusEditor.hidden = true;
  focusMain.hidden = false;
  if (opener === sessionPipsEl) {
    sessionPipsEl.setAttribute('aria-expanded', 'false');
    renderSessionPips(timer.endsAt !== null);
  }
  if (restoreFocus) opener.focus({ preventScroll: true });
}

function openFocusEditor(opener) {
  if (editorOpener === opener) {
    closeFocusEditor(true);
    return;
  }
  editorOpener = opener;
  const sessions = opener === sessionPipsEl;
  const label = sessions ? 'session target' : `${timer.mode} duration`;
  sessionPipsEl.setAttribute('aria-expanded', String(sessions));
  focusValue.max = sessions ? maxSessions : durationLimit[timer.mode];
  focusValue.value = sessions ? sessionTarget : durationMinutes[timer.mode];
  focusValue.setAttribute('aria-label', sessions ? 'Session target' : `${timer.mode} minutes`);
  focusDec.setAttribute('aria-label', `Decrease ${label}`);
  focusInc.setAttribute('aria-label', `Increase ${label}`);
  focusSave.setAttribute('aria-label', `Save ${label}`);
  syncFocusEditor();
  focusMain.hidden = true;
  focusEditor.hidden = false;
  focusValue.focus({ preventScroll: true });
  focusValue.select();
}

editDuration.addEventListener('click', () => openFocusEditor(editDuration));
sessionPipsEl.addEventListener('click', () => openFocusEditor(sessionPipsEl));
focusValue.addEventListener('input', syncFocusEditor);
focusEditor.addEventListener('submit', (event) => {
  event.preventDefault();
  if (!editorOpener || !focusValue.validity.valid) return;
  const value = focusValue.valueAsNumber;
  if (editorOpener === sessionPipsEl) {
    if (sessionTarget !== value) {
      sessionTarget = value;
      saveTimer();
      updateTimer();
    }
  } else if (value !== durationMinutes[timer.mode]) {
    durationMinutes[timer.mode] = value;
    localStorage.setItem(durationKey, JSON.stringify(durationMinutes));
    resetTimer();
  }
  closeFocusEditor(true);
});

byId('focus-cancel').addEventListener('click', () => closeFocusEditor(true));

function stepFocusValue(direction, fine) {
  const sessions = editorOpener === sessionPipsEl;
  const step = !sessions && timer.mode === 'focus' && !fine ? 5 : 1;
  const saved = sessions ? sessionTarget : durationMinutes[timer.mode];
  const value = focusValue.validity.valid ? focusValue.valueAsNumber : saved;
  focusValue.value = Math.min(Number(focusValue.max), Math.max(1, value + direction * step));
  syncFocusEditor();
}

focusDec.addEventListener('click', (event) => stepFocusValue(-1, event.shiftKey));
focusInc.addEventListener('click', (event) => stepFocusValue(1, event.shiftKey));
focusEditor.querySelector('.focus-stepper').addEventListener('wheel', (event) => {
  event.preventDefault();
  stepFocusValue(-Math.sign(event.deltaY), event.shiftKey);
}, { passive: false });

sessionClear.addEventListener('click', (event) => {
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
    closeFocusEditor();
    if (timer.mode !== button.dataset.mode) resetTimer(button.dataset.mode);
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
const todoTabs = [byId('todo-open-tab'), byId('todo-done-tab')];
const todoForm = byId('todo-form');
const todoScroll = byId('todo-entries');
const todoList = byId('todo-list');
const todoEmpty = byId('todo-empty');
const todoInput = byId('todo-input');
const islandStyles = getComputedStyle(document.documentElement);
const baseIslandHeight = parseFloat(islandStyles.getPropertyValue('--expanded-height'));
const maxTodoHeight = parseFloat(islandStyles.getPropertyValue('--todo-max-height'));
const footerHeight = parseFloat(islandStyles.getPropertyValue('--footer-height'));
let showDoneTasks = false;
let todoHeight = baseIslandHeight;
let todoShrinkTimeout;

function updateTodoCount() {
  const open = tasks.filter((task) => !task.done).length;
  const activeTask = tasks.find((task) => !task.done && task.active);
  const count = showDoneTasks ? tasks.length - open : open;
  todoCount.textContent = count ? `${count} ${showDoneTasks ? 'done' : 'open'}` : '';
  undoButton.hidden = deletedTask?.task.done !== showDoneTasks;
  todoCount.hidden = !undoButton.hidden;
  focusTask.hidden = !activeTask;
  focusTask.querySelector('span').textContent = activeTask?.text ?? '';
  todoEmpty.textContent = showDoneTasks ? 'No completed tasks' : 'No tasks in progress';
  todoEmpty.hidden = count > 0;
  compactTasks.hidden = !activeTask;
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
  for (let i = 0; i < count; i++) height += items[i].offsetHeight;
  return height;
}

function updateTodoHeight(delayShrink = false) {
  if (todoPanel.hidden) return;
  const chromeHeight = todoScroll.offsetTop - todoPanel.offsetTop + 10;
  const required = chromeHeight + visibleTodoContentHeight() + footerHeight + 2;
  const target = Math.min(maxTodoHeight, Math.max(baseIslandHeight, required));
  clearTimeout(todoShrinkTimeout);
  todoShrinkTimeout = undefined;
  if (target === todoHeight) return;
  const resize = () => {
    todoShrinkTimeout = undefined;
    todoHeight = target;
    island.style.setProperty('--todo-height', `${target}px`);
  };
  if (target < todoHeight && delayShrink) todoShrinkTimeout = setTimeout(resize, 700);
  else resize();
}

function setTodoStatus(done, focus = false) {
  showDoneTasks = done;
  for (const [index, tab] of todoTabs.entries()) {
    const selected = Boolean(index) === done;
    tab.setAttribute('aria-selected', selected);
    tab.tabIndex = selected ? 0 : -1;
  }
  const activeTab = todoTabs[Number(done)];
  todoScroll.setAttribute('aria-labelledby', activeTab.id);
  todoForm.hidden = done;
  todoList.replaceChildren(...tasks.filter((task) => task.done === done).map(taskItem));
  todoScroll.scrollTop = 0;
  updateTodoCount();
  updateTodoHeight();
  updateTodoOverflow();
  if (focus) activeTab.focus({ preventScroll: true });
}

function saveTasks() {
  localStorage.setItem(todoKey, JSON.stringify(tasks));
  updateTodoCount();
}

function clearUndo() {
  clearTimeout(undoTimeout);
  deletedTask = undefined;
  undoButton.hidden = true;
  todoCount.hidden = false;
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
  todoList.children[tasks.filter((item) => item.done === task.done).indexOf(task)]?.scrollIntoView({ block: 'nearest' });
});

function removeVisibleTask(item, focusSelector, moveFocus = false) {
  let nextItem = item.nextElementSibling;
  while (nextItem?.inert) nextItem = nextItem.nextElementSibling;
  if (!nextItem) {
    nextItem = item.previousElementSibling;
    while (nextItem?.inert) nextItem = nextItem.previousElementSibling;
  }
  if (item.querySelector('input:checked') && !reducedMotion.matches && !showDoneTasks) {
    item.inert = true;
    item.setAttribute('data-leaving', '');
    const height = item.offsetHeight;
    const exit = item.animate([
      { height: `${height}px`, opacity: 1 },
      { height: `${height}px`, opacity: 0.7, offset: 0.48 },
      { height: '0px', opacity: 0 },
    ], { duration: 280, easing: 'ease-in-out' });
    exit.onfinish = () => {
      item.remove();
      if (!todoList.children.length) todoEmpty.hidden = false;
      updateTodoOverflow();
    };
  } else item.remove();
  saveTasks();
  if (item.isConnected) todoEmpty.hidden = true;
  updateTodoHeight(true);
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
    removeVisibleTask(item, 'input', keyboard);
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
    const pinIcon = document.createElement('i');
    pinIcon.className = 'icon icon-pin';
    pinIcon.setAttribute('aria-hidden', 'true');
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
  const icon = document.createElement('i');
  icon.className = 'icon icon-x';
  icon.setAttribute('aria-hidden', 'true');
  remove.append(icon);
  remove.addEventListener('click', (event) => {
    const index = tasks.indexOf(task);
    deletedTask = { task, next: tasks[index + 1] };
    tasks.splice(index, 1);
    clearTimeout(undoTimeout);
    undoTimeout = setTimeout(clearUndo, 3000);
    removeVisibleTask(item, 'button:last-child', event.detail === 0);
  });

  actions.append(remove);
  item.append(body, actions);
  return item;
}

todoTabs.forEach((tab, index) => {
  tab.addEventListener('click', () => {
    if (showDoneTasks !== Boolean(index)) setTodoStatus(Boolean(index));
  });
});
byId('todo-tabs').addEventListener('keydown', (event) => {
  const targetByKey = { ArrowLeft: !showDoneTasks, ArrowRight: !showDoneTasks, Home: false, End: true };
  if (!Object.hasOwn(targetByKey, event.key)) return;
  event.preventDefault();
  setTodoStatus(targetByKey[event.key], true);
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
  if (!reducedMotion.matches) {
    row.classList.add('task-arrival');
    row.addEventListener('animationend', () => row.classList.remove('task-arrival'), { once: true });
  }
  todoList.prepend(row);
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
      { scale: 0.9 },
      { scale: 1.035, offset: 0.65 },
      { scale: 1 },
    ], { duration: 180, easing: 'ease-out' });
  }
});

setTodoStatus(false);
todoScroll.addEventListener('scroll', updateTodoOverflow);
new ResizeObserver(updateTodoOverflow).observe(todoScroll);
document.fonts.ready.then(() => {
  if (todoShrinkTimeout === undefined) updateTodoHeight();
});
updateClock();
updateTimer();
if (timer.endsAt !== null) {
  desktopWindow.scheduleTimer?.(timer.endsAt);
  syncTimerBell();
}
desktopWindow.onTimerFire?.((info) => updateTimer(Boolean(info?.alarmPlayed)));
desktopWindow.onCompletionWave?.((info) => {
  const hiddenMode = Boolean(info?.hidden);
  if (info?.playSound) playTimerBell();
  if ((info?.playSound || info?.animateBorder) && !hiddenMode) pulseIslandBorder();
  playCompletionWave(hiddenMode);
});
reducedMotion.addEventListener('change', () => {
  updateTimer();
  updateBrowserProgress();
});
measureCompactWidth();
// The observed contents size their parent, which has its own pointer-region observer.
// Commit the new pill size outside the current ResizeObserver delivery.
new ResizeObserver(() => requestAnimationFrame(measureCompactWidth)).observe(compact);
new ResizeObserver((entries) => {
  if (pillTimerState === 'idle') return;
  const box = entries[0]?.borderBoxSize?.[0];
  const w = box ? box.inlineSize : pillTimer.offsetWidth;
  const h = box ? box.blockSize : pillTimer.offsetHeight;
  syncPillTimerGeometry(w, h);
}).observe(pillTimer);
pillTimer.addEventListener('transitionend', (event) => {
  if (pillTimerState !== 'idle' && (event.propertyName === 'width' || event.propertyName === 'height')) {
    syncPillTimerGeometry();
  }
});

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
      activeInput.removeAttribute('data-smooth-caret');
      activeInput = null;
    }
    snapped = false;
  }

  function syncMirrorStyle(input) {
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
    return cs;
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

    const cs = syncMirrorStyle(activeInput);
    const padLeft = parseFloat(cs.paddingLeft) || 0;
    const padRight = parseFloat(cs.paddingRight) || 0;
    const borderLeft = parseFloat(cs.borderLeftWidth) || 0;
    const borderRight = parseFloat(cs.borderRightWidth) || 0;
    const fontSize = parseFloat(cs.fontSize) || 14;
    const width = activeInput.offsetWidth;
    const height = activeInput.offsetHeight;
    const contentWidth = width - padLeft - padRight - borderLeft - borderRight;
    const value = activeInput.value;
    if (mirrorText.data !== value) mirrorText.data = value;
    const wrap = activeInput instanceof HTMLTextAreaElement;
    prefix.setStart(mirrorText, wrap ? start : 0);
    prefix.setEnd(mirrorText, wrap ? Math.min(start + 1, value.length) : start);
    const bounds = prefix.getBoundingClientRect();
    const box = mirror.getBoundingClientRect();
    const beforeWidth = wrap && value ? bounds.left - box.left : bounds.width;
    let originX = borderLeft + padLeft;
    if (cs.textAlign === 'center' || cs.textAlign === 'right') {
      const space = Math.max(0, contentWidth - box.width);
      originX += cs.textAlign === 'center' ? space / 2 : space;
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
