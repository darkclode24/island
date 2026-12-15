'use strict';

const byId = (id) => document.getElementById(id);
const island = document.querySelector('.island');
const hoverZone = document.querySelector('.hover-zone');
const compact = document.querySelector('.compact');
const expandedView = byId('expanded');
const expandButton = byId('expand');
const compactEvent = byId('compact-event');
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
let ringMotion;
let timerTimeout;
let lastCompactLabel = '';
let draggingIsland = false;
let suppressClickUntil = 0;
let dragCandidate = null;

function measureCompactWidth() {
  if (compactTasksText.style.maxWidth && compact.offsetWidth + 2 === compactWidth
    && compact.offsetHeight + 2 === compactHeight) return;
  // Balance wraps the lines but leaves the text box at its full available width.
  // Fit the pill to the longest rendered line, including during the entrance scale.
  if (compactTasksText.offsetHeight > 20) {
    compactTasksText.style.maxWidth = '';
    const lines = document.createRange();
    lines.selectNodeContents(compactTasksText);
    const scale = compactTasksText.getBoundingClientRect().width / compactTasksText.offsetWidth;
    // offsetWidth rounds to whole CSS pixels. Leave one pixel for fractional glyphs.
    compactTasksText.style.maxWidth = `${Math.ceil(lines.getBoundingClientRect().width / scale) + 1}px`;
  }
  const width = compact.offsetWidth + 2;
  const height = compact.offsetHeight + 2;
  if (width === compactWidth && height === compactHeight) return;
  compactWidth = width;
  compactHeight = height;
  island.style.setProperty('--compact-width', `${width}px`);
  island.style.setProperty('--compact-height', `${height}px`);
  if (!desktopWindow.fixedBounds && !wantsExpanded) fitCompactWindow();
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
  expandedView.inert = !expanded;
  expandButton.setAttribute('aria-expanded', expanded);
  updateBrowserProgress();
  syncMediaPanelOpen();
  if (!expanded) {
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
  const segments = [...expandButton.children].filter((item) => !item.hidden);
  const segment = segments.find((item) => x <= item.getBoundingClientRect().right + 3.5) ?? segments.at(-1);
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
    && document.activeElement.matches('#todo-input, #duration-input, #session-input, #event-input, .inline-edit'));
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
  const main = surfaceBounds(island, wantsExpanded ? 23 : 19);
  const companion = monthlyWindow.hasAttribute('data-visible') ? surfaceBounds(monthlyWindow, 23) : undefined;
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
  hoverZone.style.setProperty('--custom-offset-x', `${layout.offsetX || 0}px`);
  lastPointerSignature = '';
  sendPointerRegion();
});

island.addEventListener('pointerdown', (event) => {
  if (event.button !== 0 || !desktopWindow.startDrag) return;
  const onCompact = Boolean(event.target.closest('.compact-open'));
  const onInteractive = Boolean(event.target.closest(
    'button, input, textarea, [tabindex="0"], a, label, .media-scrub, .editable, .monthly-title',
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
  island.removeAttribute('data-dragging');
  try { island.releasePointerCapture(pointerId); } catch {}
  desktopWindow.endDrag?.();
  lastPointerSignature = '';
  sendPointerRegion();
}

window.addEventListener('pointerup', finishIslandDrag);
window.addEventListener('pointercancel', finishIslandDrag);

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
const compactBrowserTitle = byId('compact-browser-title');
const waveBars = [...browserPlayer.querySelectorAll('.media-wave span')];
const miniBars = [...compactBrowser.querySelectorAll('.mini-wave span')];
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
  compactBrowser.hidden = !browserMedia || !compactEvent.hidden;
  const visibleStatus = [...expandButton.children].filter((item) => !item.hidden)
    .map((item) => (item.dataset.label || item.textContent).trim()).filter(Boolean);
  const label = ['Expand Island', ...visibleStatus].join('. ');
  if (label !== lastCompactLabel) {
    lastCompactLabel = label;
    expandButton.setAttribute('aria-label', label);
  }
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
  const valueText = `${mediaTimeText(position)} of ${mediaTimeText(duration)}`;
  if (mediaProgress.getAttribute('aria-valuetext') !== valueText) {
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
    waveReset = frames.map((frame, index) => visibleBars[index].animate([
      frame,
      { transform: 'scaleY(.20)', opacity: 0.55 },
    ], { duration: 300, easing: 'cubic-bezier(.15,.72,.24,1)' }));
  }

  browserPlay.disabled = !browserMedia?.canToggle;
  const label = playing ? 'Pause media' : 'Play media';
  if (browserPlay.getAttribute('aria-label') !== label) {
    browserPlay.setAttribute('aria-label', label);
    browserPlay.title = label;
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
      browserTitle.title = title;
      compactBrowserTitle.textContent = title;
    }
    const status = [session.artist, session.browser].filter(Boolean).join(' · ');
    if (browserStatus.textContent !== status) {
      browserStatus.textContent = status;
      browserStatus.title = status;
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
      mediaSourceSwitch.title = switchLabel;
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
  label.title = 'Double-click or press F2 to edit';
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
  compactEvent.querySelector('span').textContent = `${time} ${next.title}${suffix}`;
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
  const calendarHeight = Math.max(236, 118 + rows * 24 + (rows - 1) * 2);
  hoverZone.style.setProperty('--calendar-height', `${calendarHeight}px`);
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
  label.title = 'Double-click or press F2 to edit event';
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
  toggleDone.title = done ? 'Restore event' : 'Mark done';
  const doneIcon = document.createElement('i');
  doneIcon.className = `icon ${done ? 'icon-rotate-ccw' : 'icon-check'}`;
  doneIcon.setAttribute('aria-hidden', 'true');
  toggleDone.append(doneIcon);
  toggleDone.addEventListener('click', (event) => updateEntry(event, false));

  const remove = document.createElement('button');
  remove.className = 'monthly-action';
  remove.type = 'button';
  remove.setAttribute('aria-label', `Delete ${title}`);
  remove.title = 'Delete event';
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

  monthlyCount.textContent = activeEvents.length
    ? `${activeEvents.length} ${activeEvents.length === 1 ? 'event' : 'events'}`
    : `${archivedEvents.length} archived`;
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
  eventInput.placeholder = value ? 'Event title...' : 'Add event...';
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
const durationLimit = { focus: 120, break: 60 };
const savedDurations = readSaved(durationKey);
const durationMinutes = {
  focus: validMinutes(savedDurations?.focus, 'focus') ?? defaultMinutes.focus,
  break: validMinutes(savedDurations?.break, 'break') ?? defaultMinutes.break,
};
const focusTimeButton = byId('focus-time-button');
const focusTime = byId('focus-time');
const durationEditor = byId('duration-editor');
const durationInput = byId('duration-input');
const durationFeedback = byId('duration-feedback');
const focusRing = byId('focus-ring');
const focusStroke = focusRing.querySelector('.focus-ring-progress');
const focusSessions = byId('focus-sessions');
const sessionInput = byId('session-input');
const sessionDec = byId('session-dec');
const sessionInc = byId('session-inc');
const sessionClear = byId('session-clear');
const focusStatus = byId('focus-status');
const focusReset = byId('focus-reset');
const compactFocus = byId('compact-focus');
const compactFocusText = compactFocus.querySelector('span');
const modeButtons = [...document.querySelectorAll('[data-mode]')];
let toneContext;
let bellSetupTimeout;
let bellSuspendTimeout;
let editingMode;
let pressMotion;
let unwindMotion;
const savedTimer = readSaved(timerKey);
let sessionTarget = Number.isInteger(savedTimer?.sessionTarget) && savedTimer.sessionTarget >= 1
  && savedTimer.sessionTarget <= 12 ? savedTimer.sessionTarget : 4;
let completedSessions = Number.isSafeInteger(savedTimer?.completedSessions) && savedTimer.completedSessions >= 0
  ? savedTimer.completedSessions : 0;
if (completedSessions > sessionTarget) completedSessions = (completedSessions - 1) % sessionTarget + 1;
let editingSessions = false;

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
    // Allow the full multi-chime bell tail to finish before releasing the audio device.
    bellSuspendTimeout = setTimeout(() => {
      if (timer.endsAt === null) toneContext?.suspend().catch(() => {});
    }, bellPlaying ? 3800 : 600);
  }
}

function scheduleBellChime(ctx) {
  const start = ctx.currentTime + 0.02;
  const compressor = ctx.createDynamicsCompressor();
  compressor.threshold.value = -12;
  compressor.knee.value = 12;
  compressor.ratio.value = 4;
  compressor.attack.value = 0.004;
  compressor.release.value = 0.12;

  const master = ctx.createGain();
  master.gain.value = 0.68;
  compressor.connect(master).connect(ctx.destination);

  // Two warm ascending bell phrases (~3.0s total) so completion is unmistakable without harshness.
  const notes = [
    { freq: 659.25, offset: 0.00, decay: 0.65 },  // E5
    { freq: 830.61, offset: 0.22, decay: 0.65 },  // G#5
    { freq: 987.77, offset: 0.44, decay: 0.92 },  // B5
    { freq: 659.25, offset: 1.32, decay: 0.65 },  // E5
    { freq: 830.61, offset: 1.54, decay: 0.65 },  // G#5
    { freq: 987.77, offset: 1.76, decay: 0.72 },  // B5
    { freq: 1318.51, offset: 1.98, decay: 1.05 }, // E6
  ];

  const harmonics = [
    { ratio: 1, peak: 0.54, decayScale: 1.0 },
    { ratio: 2, peak: 0.18, decayScale: 0.55 },
    { ratio: 3, peak: 0.06, decayScale: 0.28 },
  ];

  for (const { freq, offset, decay } of notes) {
    const at = start + offset;
    for (const { ratio, peak, decayScale } of harmonics) {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      const dur = Math.max(0.18, decay * decayScale);
      osc.type = 'sine';
      osc.frequency.value = freq * ratio;
      gain.gain.setValueAtTime(0.0008, at);
      gain.gain.exponentialRampToValueAtTime(peak, at + 0.014);
      gain.gain.exponentialRampToValueAtTime(0.0008, at + dur);
      osc.connect(gain).connect(compressor);
      osc.start(at);
      osc.stop(at + dur + 0.03);
    }
  }
}

function playTimerBell() {
  // Hidden Chromium windows on Windows can suspend Web Audio; use main-process native audio directly.
  if (!islandVisible && desktopWindow.playSystemAlarm) {
    desktopWindow.playSystemAlarm();
    return;
  }
  try {
    toneContext ??= new AudioContext();
    const ctx = toneContext;
    if (ctx.state === 'running') {
      scheduleBellChime(ctx);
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
      if (ctx.state === 'running') scheduleBellChime(ctx);
      else desktopWindow.playSystemAlarm?.();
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

function settleTimer() {
  const remainingMs = remainingTime();
  if (timer.endsAt !== null && remainingMs === 0) {
    timer = { ...timer, remainingMs: 0, endsAt: null };
    if (timer.mode === 'focus') completedSessions = completedSessions === sessionTarget ? 1 : completedSessions + 1;
    saveTimer();
    playTimerBell();
    syncTimerBell(true);
    if (islandVisible && !reducedMotion.matches) {
      island.animate([
        { scale: 1, borderColor: '#282828' },
        { scale: 1.018, borderColor: '#aaa', offset: 0.38 },
        { scale: 1, borderColor: '#282828' },
      ], { duration: 530, easing: 'ease-in-out' });
    }
  }
  return remainingMs;
}

function ringOffset(remainingMs) {
  // Reserve the extra dash unit for the solid hover and completion states.
  return (1 + 100 * remainingMs / timer.durationMs).toFixed(4);
}

function scheduleTimerTick(remainingMs) {
  clearTimeout(timerTimeout);
  const focusVisible = islandVisible && wantsExpanded && island.dataset.panel === 'panel-focus';
  const animateRing = focusVisible && timer.endsAt !== null && !reducedMotion.matches;
  if (!animateRing) {
    ringMotion?.cancel();
    ringMotion = undefined;
  } else if (!ringMotion || Math.abs(ringMotion.effect.getTiming().duration - ringMotion.currentTime - remainingMs) > 150) {
    ringMotion?.cancel();
    ringMotion = focusStroke.animate([
      { strokeDashoffset: `${ringOffset(remainingMs)}px` },
      { strokeDashoffset: `${ringOffset(0)}px` },
    ], { duration: remainingMs });
  }
  if (timer.endsAt === null) return;
  // No visible countdown needs a tick while another tab or fullscreen app is open.
  const countdownVisible = focusVisible || (islandVisible && !wantsExpanded);
  const delay = countdownVisible ? (remainingMs % 1000 || 1000) : remainingMs;
  timerTimeout = setTimeout(updateTimer, delay + 8);
}

function updateTimer() {
  const remainingMs = settleTimer();
  const running = timer.endsAt !== null;
  const complete = remainingMs === 0;
  const otherMode = timer.mode === 'focus' ? 'break' : 'focus';
  const duration = timer.durationMs;
  const action = running ? 'Pause' : !complete && remainingMs < duration ? 'Resume' : 'Start';
  const label = `${action} ${complete ? otherMode : timer.mode}`;
  const countdown = durationText(Math.ceil(remainingMs / 1000)).padStart(5, '0');
  if (focusTime.textContent !== countdown) focusTime.textContent = countdown;
  const editLabel = `Edit ${timer.mode} duration, ${countdown} remaining`;
  if (focusTimeButton.getAttribute('aria-label') !== editLabel) {
    focusTimeButton.setAttribute('aria-label', editLabel);
  }
  focusRing.style.setProperty('--ring-offset', ringOffset(remainingMs));
  focusRing.toggleAttribute('data-empty', !running && remainingMs === duration);
  focusRing.toggleAttribute('data-complete', complete);
  if (focusRing.dataset.running !== String(running)) focusRing.dataset.running = String(running);
  if (focusRing.getAttribute('aria-label') !== label) focusRing.setAttribute('aria-label', label);
  focusReset.disabled = !running && remainingMs === duration;
  const counter = `${completedSessions}/${sessionTarget}`;
  if (focusSessions.textContent !== counter) {
    focusSessions.textContent = counter;
    focusSessions.setAttribute('aria-label', `Edit focus sessions, ${completedSessions} of ${sessionTarget} completed`);
  }
  sessionDec.disabled = completedSessions <= 0;
  sessionInc.disabled = completedSessions >= sessionTarget;
  sessionClear.hidden = editingSessions || completedSessions === 0;

  const status = complete ? `${timer.mode === 'focus' ? 'Focus' : 'Break'} complete`
    : (!running && remainingMs < duration ? 'Paused' : '');
  if (focusStatus.textContent !== status) focusStatus.textContent = status;
  const hideCompact = !running && remainingMs === duration;
  const paused = !running && !complete && !hideCompact;
  const pauseChanged = compactFocus.hasAttribute('data-paused') !== paused;
  if (pauseChanged) {
    compactFocus.toggleAttribute('data-paused', paused);
    compactFocus.querySelector('i').className = paused ? 'icon icon-pause' : 'icon icon-timer';
  }
  const compactText = complete ? status : countdown;
  if (pauseChanged || compactFocus.hidden !== hideCompact || compactFocusText.textContent !== compactText) {
    compactFocus.dataset.label = paused ? `Paused, ${countdown}` : '';
    compactFocus.hidden = hideCompact;
    compactFocusText.textContent = compactText;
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
  unwindMotion?.cancel();
  timer = newTimer(mode);
  syncTimerBell();
  saveTimer();
  updateTimer();
}

function finishDurationEdit(save, restoreFocus) {
  if (!editingMode) return;
  const mode = editingMode;
  const rawMinutes = durationInput.value.trim();
  const minutes = /^\d{1,3}$/.test(rawMinutes) ? validMinutes(Number(rawMinutes), mode) : null;
  if (save && minutes === null && restoreFocus) {
    durationFeedback.textContent = `Enter 1 to ${durationLimit[mode]} minutes`;
    durationFeedback.hidden = false;
    durationInput.setAttribute('aria-invalid', 'true');
    durationInput.select();
    return;
  }

  editingMode = undefined;
  durationInput.blur();
  durationInput.removeAttribute('aria-invalid');
  durationFeedback.hidden = true;
  durationEditor.hidden = true;
  focusTimeButton.hidden = false;

  if (save && minutes !== null && minutes !== durationMinutes[mode]) {
    durationMinutes[mode] = minutes;
    localStorage.setItem(durationKey, JSON.stringify(durationMinutes));
    if (timer.mode === mode && settleTimer() > 0) {
      focusRing.toggleAttribute('data-resetting', focusRing.matches(':hover'));
      resetTimer(mode);
    }
  }
  if (restoreFocus) focusTimeButton.focus({ preventScroll: true });
}

focusTimeButton.addEventListener('click', () => {
  editingMode = timer.mode;
  durationInput.max = durationLimit[editingMode];
  durationInput.value = durationMinutes[editingMode];
  durationInput.setAttribute('aria-label',
    `${editingMode === 'focus' ? 'Focus' : 'Break'} duration in minutes`);
  focusTimeButton.hidden = true;
  durationEditor.hidden = false;
  durationInput.focus({ preventScroll: true });
  durationInput.select();
});

durationInput.addEventListener('input', () => {
  durationInput.removeAttribute('aria-invalid');
  durationFeedback.hidden = true;
});
durationInput.addEventListener('blur', () => finishDurationEdit(true, false));
durationInput.addEventListener('keydown', (event) => {
  if (event.isComposing || (event.key !== 'Enter' && event.key !== 'Escape')) return;
  event.preventDefault();
  event.stopPropagation();
  finishDurationEdit(event.key === 'Enter', true);
});

function finishSessionEdit(save, restoreFocus) {
  if (!editingSessions) return;
  const parts = sessionInput.value.match(/^\s*(\d{1,2})\s*\/\s*(\d{1,2})\s*$/);
  const completed = Number(parts?.[1]);
  const target = Number(parts?.[2]);
  const valid = target >= 1 && target <= 12 && completed >= 0 && completed <= target;
  if (save && !valid && restoreFocus) {
    sessionInput.setAttribute('aria-invalid', 'true');
    durationFeedback.textContent = 'Use completed/target, max 12';
    durationFeedback.hidden = false;
    sessionInput.select();
    return;
  }

  editingSessions = false;
  sessionInput.blur();
  sessionInput.hidden = true;
  sessionInput.removeAttribute('aria-invalid');
  focusSessions.hidden = false;
  sessionDec.hidden = false;
  sessionInc.hidden = false;
  sessionClear.hidden = completedSessions === 0;
  durationFeedback.hidden = true;
  if (save && valid) {
    settleTimer();
    completedSessions = completed;
    sessionTarget = target;
    saveTimer();
    updateTimer();
  }
  if (restoreFocus) focusSessions.focus({ preventScroll: true });
}

function adjustCompletedSessions(nextValue, button) {
  settleTimer();
  const clamped = Math.max(0, Math.min(sessionTarget, nextValue));
  if (clamped === completedSessions) return;
  completedSessions = clamped;
  saveTimer();
  updateTimer();
  if (button && button.matches(':focus-visible') === false) button.blur();
}

sessionDec.addEventListener('click', (event) => {
  adjustCompletedSessions(completedSessions - 1, event.detail > 0 ? sessionDec : null);
});
sessionInc.addEventListener('click', (event) => {
  adjustCompletedSessions(completedSessions + 1, event.detail > 0 ? sessionInc : null);
});
sessionClear.addEventListener('click', (event) => {
  adjustCompletedSessions(0, event.detail > 0 ? sessionClear : null);
});

focusSessions.addEventListener('click', () => {
  editingSessions = true;
  sessionInput.value = `${completedSessions}/${sessionTarget}`;
  focusSessions.hidden = true;
  sessionDec.hidden = true;
  sessionInc.hidden = true;
  sessionClear.hidden = true;
  sessionInput.hidden = false;
  sessionInput.focus({ preventScroll: true });
  sessionInput.select();
});
focusSessions.addEventListener('contextmenu', (event) => {
  event.preventDefault();
  adjustCompletedSessions(0, null);
});
sessionInput.addEventListener('input', () => {
  sessionInput.removeAttribute('aria-invalid');
  durationFeedback.hidden = true;
});
sessionInput.addEventListener('blur', () => finishSessionEdit(true, false));
sessionInput.addEventListener('keydown', (event) => {
  if (event.isComposing || (event.key !== 'Enter' && event.key !== 'Escape')) return;
  event.preventDefault();
  event.stopPropagation();
  finishSessionEdit(event.key === 'Enter', true);
});

for (const button of modeButtons) {
  button.addEventListener('click', () => {
    if (timer.mode !== button.dataset.mode) resetTimer(button.dataset.mode);
  });
}

focusRing.addEventListener('pointerleave', () => focusRing.removeAttribute('data-resetting'));
focusRing.addEventListener('click', () => {
  const remainingMs = settleTimer();
  const startUnwind = timer.endsAt === null && focusRing.matches(':hover') && !reducedMotion.matches
    && !focusRing.hasAttribute('data-resetting');
  const fromOffset = startUnwind ? getComputedStyle(focusStroke).strokeDashoffset : null;
  unwindMotion?.cancel();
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
  if (fromOffset !== null) {
    const left = remainingTime();
    const duration = Math.min(350, left);
    const target = ringOffset(left - duration);
    unwindMotion = focusStroke.animate([
      { strokeDashoffset: fromOffset },
      { strokeDashoffset: `${target}px` },
    ], { duration, easing: 'ease-in-out' });
  }
  if (!reducedMotion.matches) {
    pressMotion?.cancel();
    pressMotion = focusRing.animate([
      { scale: 1 },
      { scale: 0.92, offset: 0.3 },
      { scale: 1.015, offset: 0.75 },
      { scale: 1 },
    ], { duration: 210, easing: 'ease-out' });
  }
});
focusReset.addEventListener('click', () => resetTimer());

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
const compactTasksIcon = byId('compact-tasks-icon');
const compactTasksMatrix = byId('compact-tasks-matrix');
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
  focusTask.title = activeTask?.text ?? '';
  todoEmpty.textContent = showDoneTasks ? 'No completed tasks' : 'No tasks in progress';
  todoEmpty.hidden = count > 0;
  if (activeTask) {
    compactTasks.setAttribute('data-active', '');
    compactTasksIcon.hidden = true;
    compactTasksMatrix.hidden = false;
    if (compactTasksText.textContent !== activeTask.text) {
      compactTasksText.style.maxWidth = '';
      compactTasksText.textContent = activeTask.text;
    }
    compactTasks.dataset.label = `Active task: ${activeTask.text}`;
    compactTasks.hidden = false;
  } else {
    compactTasks.removeAttribute('data-active');
    compactTasksText.style.maxWidth = '';
    compactTasksIcon.hidden = false;
    compactTasksMatrix.hidden = true;
    compactTasksText.textContent = open ? String(open) : '';
    compactTasks.dataset.label = open ? `${open} ${open === 1 ? 'Task' : 'Tasks'}` : '';
    compactTasks.hidden = open === 0;
  }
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
      pin.title = isActive ? 'Stop showing on Island' : 'Show on Island';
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
    pin.title = isActive ? 'Stop showing on Island' : 'Show on Island';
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
  remove.title = 'Remove task';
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
desktopWindow.onTimerFire?.(() => updateTimer());
reducedMotion.addEventListener('change', () => {
  updateTimer();
  updateBrowserProgress();
});
measureCompactWidth();
// The observed contents size their parent, which has its own pointer-region observer.
// Commit the new pill size outside the current ResizeObserver delivery.
new ResizeObserver(() => requestAnimationFrame(measureCompactWidth)).observe(compact);
new ResizeObserver(([entry]) => {
  const { width, height } = entry.contentRect;
  const wide = width > 140 || height > 20;
  if (compactTasks.hasAttribute('data-wide') !== wide) {
    requestAnimationFrame(() => compactTasks.toggleAttribute('data-wide', wide));
  }
}).observe(compactTasksText);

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
