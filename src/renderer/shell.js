(() => {
  'use strict';

  const LAYOUT_CSS_PROPS = [
    ['compactHeight', '--compact-height'],
    ['compactRadius', '--compact-radius'],
    ['compactMaxWidth', '--compact-max-width'],
    ['expandedWidth', '--expanded-width'],
    ['expandedHeight', '--expanded-height'],
    ['expandedRadius', '--expanded-radius'],
    ['agendaWidth', '--agenda-width'],
    ['agendaHeight', '--agenda-height'],
    ['agendaGap', '--agenda-gap'],
    ['orbSize', '--orb-size'],
    ['orbGap', '--orb-gap'],
    ['hoverGrace', '--hover-grace'],
  ];

  const HOVER_INTENT_MS = 20;
  const LEAVE_COLLAPSE_MS = 100;

  let ctx;
  let openTimeout;
  let leaveTimeout;
  let pinned = false;
  let suppressHover = false;
  let hideAckTimeout;
  let showFallbackTimeout;
  let hideTransitionHandler;
  let pointerRegionFrame;
  let lastPointerSignature = '';
  let dragCandidate = null;
  let snapMotion;
  let undoToastTimeout;
  let activeUndoAction = null;

  async function fitCompactWindow() {
    const width = ctx.state.compactWidth;
    await Promise.allSettled(ctx.dom.island.getAnimations().map((transition) => transition.finished));
    if (!ctx.state.wantsExpanded && width === ctx.state.compactWidth) {
      ctx.desktopWindow.setExpanded(false, width + 16);
    }
  }

  function selectTab(selectedTab, focus = false) {
    const { island, tabs } = ctx.dom;
    const changed = selectedTab.getAttribute('aria-selected') !== 'true';
    for (const tab of tabs) {
      const selected = tab === selectedTab;
      tab.setAttribute('aria-selected', selected);
      tab.tabIndex = selected ? 0 : -1;
      ctx.byId(tab.getAttribute('aria-controls')).hidden = !selected;
    }
    island.dataset.panel = selectedTab.getAttribute('aria-controls');
    selectedTab.parentElement.style.setProperty('--selected', tabs.indexOf(selectedTab));
    if (changed) {
      ctx.calendar?.resetView();
      ctx.media?.resetSubView();
      ctx.focus?.resetSubView();
      ctx.media?.updateBrowserProgress();
      ctx.focus?.updateTimer();
    }
    ctx.media?.syncMediaPanelOpen();
    ctx.calendar?.updateMonthlyVisibility();
    sendPointerRegion();

    if (focus) selectedTab.focus();
  }

  function showExpandedView(expanded, restoreCompactFocus = false) {
    const { island, compact, expandedView, expandButton, monthlyWindow } = ctx.dom;
    const active = document.activeElement;
    const focusedInside = active && (expandedView.contains(active) || monthlyWindow.contains(active));
    island.dataset.expanded = String(expanded);
    compact.inert = expanded;
    expandedView.inert = !expanded;
    expandButton.setAttribute('aria-expanded', expanded);
    ctx.media?.updateBrowserProgress();
    ctx.media?.syncMediaPanelOpen();
    if (!expanded) {
      ctx.calendar?.resetView();
      ctx.media?.resetSubView();
      ctx.focus?.resetSubView();
      ctx.calendar?.updateReminder(new Date());
    }
    ctx.focus?.updateTimer();
    ctx.calendar?.updateMonthlyVisibility();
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
      suppressHover = ctx.state.pointerInside;
    }
    if (!ctx.state.wantsExpanded) return;
    ctx.state.wantsExpanded = false;
    showExpandedView(false, manual);
    if (!ctx.desktopWindow.fixedBounds) fitCompactWindow();
  }

  function segmentAtPointer(x) {
    if (!Number.isFinite(x)) return null;
    const { compactBrowser, expandButton } = ctx.dom;
    if (!compactBrowser.hidden) {
      const orbRect = compactBrowser.getBoundingClientRect();
      if (x >= orbRect.left - 3.5 && x <= orbRect.right + 3.5) return compactBrowser;
    }
    const segments = [...expandButton.children].filter((item) => !item.hidden && item.dataset.tab);
    return segments.find((item) => x <= item.getBoundingClientRect().right + 3.5) ?? segments.at(-1) ?? null;
  }

  function tabAtPointer(x) {
    const segment = segmentAtPointer(x);
    if (!segment) return;
    if (segment === ctx.dom.compactEvent) {
      ctx.calendar?.showMonthForDate(segment.dataset.date);
    }
    return ctx.byId(`tab-${segment.dataset.tab}`);
  }

  function setTabDot(tabId, visible, tone) {
    const dot = ctx.byId(tabId)?.querySelector('.tab-dot');
    if (!dot) return;
    dot.hidden = !visible;
    if (visible && tone) dot.dataset.tone = tone;
    else dot.removeAttribute('data-tone');
  }

  function syncTabDots() {
    if (!ctx) return;
    setTabDot('tab-calendar', Boolean(ctx.state.hasImminentEvent), 'reminder');
    setTabDot('tab-media', Boolean(ctx.state.mediaPlaying), 'media');
    const focusMode = ctx.state.focusDotMode;
    setTabDot('tab-focus', Boolean(focusMode), focusMode || undefined);
    setTabDot('tab-todo', false);
  }

  function hideUndoToast() {
    clearTimeout(undoToastTimeout);
    undoToastTimeout = undefined;
    activeUndoAction = null;
    const toast = ctx?.byId('undo-toast');
    if (toast) toast.hidden = true;
  }

  function showUndoToast(containerOrScope, message, onUndo, durationMs = 3500) {
    if (!ctx) return;
    const toast = ctx.byId('undo-toast');
    const msgEl = ctx.byId('undo-toast-msg');
    if (!toast || !msgEl) return;
    const container = containerOrScope instanceof Element
      ? containerOrScope
      : (typeof containerOrScope === 'string' ? ctx.byId(containerOrScope) : null)
        ?? ctx.dom.expandedView.querySelector('.panels');
    if (container && toast.parentElement !== container) container.append(toast);
    clearTimeout(undoToastTimeout);
    activeUndoAction = typeof onUndo === 'function' ? onUndo : null;
    msgEl.textContent = message;
    toast.hidden = false;
    undoToastTimeout = setTimeout(hideUndoToast, durationMs);
  }

  async function expandIsland(manual = false, destination) {
    clearTimeout(openTimeout);
    clearTimeout(leaveTimeout);
    if (manual) pinned = true;
    if (ctx.state.wantsExpanded) return;
    ctx.state.wantsExpanded = true;
    if (destination) selectTab(destination);
    if (!ctx.desktopWindow.fixedBounds) await ctx.desktopWindow.setExpanded(true);
    if (!ctx.state.wantsExpanded) return;
    showExpandedView(true);
    if (pinned) ctx.dom.tabs.find((tab) => tab.tabIndex === 0).focus({ preventScroll: true });
  }

  function isEditing() {
    return ctx.state.draggingIsland || (document.hasFocus()
      && Boolean(document.activeElement?.matches('#todo-input, #event-input, .inline-edit')));
  }

  function scheduleCollapse() {
    clearTimeout(leaveTimeout);
    if (pinned || isEditing()) return;
    leaveTimeout = setTimeout(() => {
      if (!ctx.state.pointerInside && !pinned && !isEditing()) collapseIsland();
    }, LEAVE_COLLAPSE_MS);
  }

  function cancelLeaveTimeout() {
    clearTimeout(leaveTimeout);
  }

  function updatePointerInside(inside) {
    if (ctx.state.pointerInside === inside) return;
    ctx.state.pointerInside = inside;
    if (inside) {
      clearTimeout(leaveTimeout);
      if (ctx.state.hoverToExpand !== false && !suppressHover && !ctx.state.wantsExpanded) {
        openTimeout = setTimeout(() => expandIsland(false), HOVER_INTENT_MS);
      }
    } else {
      pinned = false;
      suppressHover = false;
      clearTimeout(openTimeout);
      scheduleCollapse();
    }
  }

  function surfaceBounds(element) {
    const rect = element.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return undefined;
    const radius = Math.min(ctx.readBorderRadius(element), rect.width / 2, rect.height / 2);
    return { x: rect.left, y: rect.top, width: rect.width, height: rect.height, radius };
  }

  function flushPointerRegion() {
    pointerRegionFrame = undefined;
    const { desktopWindow, dom, state } = ctx;
    if (!desktopWindow.fixedBounds || !desktopWindow.setPointerRegion) return;
    const main = surfaceBounds(dom.island);
    if (!main) return;
    const companion = state.wantsExpanded
      ? (dom.monthlyWindow.hasAttribute('data-visible') ? surfaceBounds(dom.monthlyWindow) : undefined)
      : (!dom.compactBrowser.hidden ? surfaceBounds(dom.compactBrowser) : undefined);
    const sig = `${Math.round(main.x)},${Math.round(main.y)},${Math.round(main.width)},${Math.round(main.height)},${Math.round(main.radius)},${state.wantsExpanded ? 1 : 0}|${companion ? `${Math.round(companion.x)},${Math.round(companion.y)},${Math.round(companion.width)},${Math.round(companion.height)},${Math.round(companion.radius)}` : ''}`;
    if (sig === lastPointerSignature) return;
    lastPointerSignature = sig;
    desktopWindow.setPointerRegion({ ...main, expanded: state.wantsExpanded, companion });
  }

  function sendPointerRegion() {
    if (!ctx.desktopWindow.fixedBounds || !ctx.desktopWindow.setPointerRegion) return;
    if (pointerRegionFrame === undefined) {
      pointerRegionFrame = requestAnimationFrame(flushPointerRegion);
    }
  }

  function resetPointerRegionSignature() {
    lastPointerSignature = '';
  }

  function onVisibilitySettled(event) {
    const { hoverZone } = ctx.dom;
    if (event.target === hoverZone && event.propertyName === 'transform' && ctx.state.islandVisible) {
      hoverZone.removeEventListener('transitionend', onVisibilitySettled);
      lastPointerSignature = '';
      sendPointerRegion();
    }
  }

  function setIslandVisibility(visible) {
    const { hoverZone } = ctx.dom;
    clearTimeout(hideAckTimeout);
    hideAckTimeout = undefined;
    clearTimeout(showFallbackTimeout);
    showFallbackTimeout = undefined;
    if (hideTransitionHandler) {
      hoverZone.removeEventListener('transitionend', hideTransitionHandler);
      hideTransitionHandler = undefined;
    }
    ctx.state.islandVisible = visible;
    ctx.media?.syncMediaPanelOpen();
    if (visible) {
      ctx.compact?.updateClock();
      ctx.focus?.updateTimer();
      hoverZone.removeEventListener('transitionend', onVisibilitySettled);
      hoverZone.addEventListener('transitionend', onVisibilitySettled);
      let revealed = false;
      const reveal = () => {
        if (revealed || !ctx.state.islandVisible) return;
        revealed = true;
        clearTimeout(showFallbackTimeout);
        showFallbackTimeout = undefined;
        hoverZone.dataset.visibility = 'visible';
        lastPointerSignature = '';
        sendPointerRegion();
        ctx.media?.updateBrowserProgress();
      };
      requestAnimationFrame(reveal);
      // Guarantee reveal even if Chromium delays rAF right after showInactive().
      showFallbackTimeout = setTimeout(reveal, 50);
    } else {
      hoverZone.removeEventListener('transitionend', onVisibilitySettled);
      ctx.compact?.stopClock();
      ctx.media?.updateBrowserProgress();
      ctx.focus?.updateTimer();
      hoverZone.dataset.visibility = 'hidden';
      if (ctx.reducedMotion.matches) {
        ctx.desktopWindow.notifyHideComplete?.();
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
          if (!ctx.state.islandVisible) ctx.desktopWindow.notifyHideComplete?.();
        };
        hideTransitionHandler = (event) => {
          if (event.target === hoverZone && event.propertyName === 'transform') finish();
        };
        hoverZone.addEventListener('transitionend', hideTransitionHandler);
        hideAckTimeout = setTimeout(finish, 165);
      }
    }
  }

  function finishIslandDrag(event) {
    if (!dragCandidate || (event && event.pointerId !== dragCandidate.pointerId)) return;
    const { island } = ctx.dom;
    const wasDragging = dragCandidate.started;
    const { pointerId } = dragCandidate;
    dragCandidate = null;
    if (!wasDragging) return;
    ctx.state.suppressClickUntil = Date.now() + 180;
    ctx.state.draggingIsland = false;
    snapMotion?.cancel();
    island.removeAttribute('data-dragging');
    island.removeAttribute('data-center-magnet');
    try { island.releasePointerCapture(pointerId); } catch {}
    ctx.desktopWindow.endDrag?.();
    lastPointerSignature = '';
    sendPointerRegion();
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

  function updateOverflow(scroll) {
    const remaining = scroll.scrollHeight - scroll.clientHeight - scroll.scrollTop;
    scroll.toggleAttribute('data-scrolled', scroll.scrollTop > 1);
    scroll.toggleAttribute('data-more', remaining > 1);
  }

  function onCompactResize() {
    if (!ctx.desktopWindow.fixedBounds && !ctx.state.wantsExpanded) fitCompactWindow();
    sendPointerRegion();
  }

  function init(sharedCtx) {
    ctx = sharedCtx;
    const { byId, desktopWindow, dom } = ctx;
    const { island, hoverZone, expandButton, monthlyWindow, compactBrowser, tabs } = dom;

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

    if (desktopWindow.onVisibilityChange) {
      desktopWindow.onVisibilityChange(setIslandVisibility);
    } else {
      hoverZone.dataset.visibility = 'visible';
    }

    desktopWindow.onLayoutChange?.((layout) => {
      if (!layout) return;
      if (layout.geometry) {
        const rootStyle = document.documentElement.style;
        for (const [key, prop] of LAYOUT_CSS_PROPS) {
          const value = layout.geometry[key];
          if (Number.isFinite(value)) rootStyle.setProperty(prop, `${value}px`);
        }
      }
      document.body.dataset.align = layout.align || 'center';
      document.body.dataset.companion = layout.companion || 'right';
      if (Number.isFinite(layout.topOffset)) {
        document.body.style.setProperty('--top-offset', `${layout.topOffset}px`);
      }
      hoverZone.style.setProperty('--custom-offset-x', `${layout.offsetX || 0}px`);
      if (layout.timeFormat && layout.timeFormat !== ctx.state.timeFormat) {
        ctx.state.timeFormat = layout.timeFormat;
        ctx.compact?.updateClock();
        ctx.calendar?.refreshTimeDisplay();
      }
      if (typeof layout.hoverToExpand === 'boolean') {
        ctx.state.hoverToExpand = layout.hoverToExpand;
      }
      if (typeof layout.soundEnabled === 'boolean') {
        ctx.state.soundEnabled = layout.soundEnabled;
      }
      lastPointerSignature = '';
      sendPointerRegion();
    });

    desktopWindow.onSnapped?.((edge) => {
      if (edge === 'center-engage') {
        island.setAttribute('data-center-magnet', '');
        if (ctx.reducedMotion.matches) return;
        snapMotion?.cancel();
        const borderShell = ctx.cssToken('--border-shell');
        const shellShadow = ctx.cssToken('--shell-shadow');
        const accentPrimary = ctx.cssToken('--accent-primary');
        const focusRing = ctx.cssToken('--focus-ring');
        const magnetBorder = ctx.cssToken('--border-magnet');
        const magnetShadowPeak = ctx.cssToken('--magnet-shadow-peak');
        const magnetShadowMid = ctx.cssToken('--magnet-shadow-mid');
        const magnetShadow = ctx.cssToken('--magnet-shadow');
        snapMotion = island.animate([
          { scale: 1, translate: '0 0', borderColor: borderShell, boxShadow: shellShadow },
          { scale: 1.05, translate: '0 1.5px', borderColor: accentPrimary, boxShadow: magnetShadowPeak, offset: 0.3 },
          { scale: 0.985, translate: '0 -0.5px', borderColor: focusRing, boxShadow: magnetShadowMid, offset: 0.65 },
          { scale: 1, translate: '0 0', borderColor: magnetBorder, boxShadow: magnetShadow },
        ], { duration: 320, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' });
      } else if (edge === 'center-release-left' || edge === 'center-release-right') {
        island.removeAttribute('data-center-magnet');
        if (ctx.reducedMotion.matches) return;
        const kick = edge === 'center-release-right' ? 3 : -3;
        snapMotion?.cancel();
        snapMotion = island.animate([
          { transform: 'translate3d(0, 0, 0) scale(1, 1)' },
          { transform: `translate3d(${kick}px, 0, 0) scale(1.022, 0.988)`, offset: 0.35 },
          { transform: 'translate3d(0, 0, 0) scale(1, 1)' },
        ], { duration: 200, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' });
      }
    });

    const handleContextMenu = (event) => {
      if (event.target.closest('input, textarea, [contenteditable="true"], .inline-edit')) return;
      if (!desktopWindow.openContextMenu) return;
      event.preventDefault();
      desktopWindow.openContextMenu();
    };
    island.addEventListener('contextmenu', handleContextMenu);
    compactBrowser.addEventListener('contextmenu', handleContextMenu);
    monthlyWindow.addEventListener('contextmenu', handleContextMenu);

    island.addEventListener('pointerdown', (event) => {
      if (event.button !== 0 || !desktopWindow.startDrag) return;
      const onCompact = Boolean(event.target.closest('.compact-open'));
      const onInteractive = Boolean(event.target.closest(
        'button, input, textarea, [tabindex="0"], a, label, .media-scrub, .editable, .agenda-group',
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
        ctx.state.draggingIsland = true;
        window.getSelection?.()?.removeAllRanges();
        clearTimeout(openTimeout);
        clearTimeout(leaveTimeout);
        island.setAttribute('data-dragging', '');
        try { island.setPointerCapture(event.pointerId); } catch {}
        desktopWindow.startDrag();
      }
      desktopWindow.moveDrag?.();
    });

    window.addEventListener('pointerup', finishIslandDrag);
    window.addEventListener('pointercancel', finishIslandDrag);

    if (desktopWindow.fixedBounds && desktopWindow.onPointerZone) {
      desktopWindow.onPointerZone(updatePointerInside);
      const regionObserver = new ResizeObserver(sendPointerRegion);
      regionObserver.observe(island);
      regionObserver.observe(monthlyWindow);
      compactBrowser.addEventListener('transitionend', (event) => {
        if (event.propertyName === 'transform') sendPointerRegion();
      });
    } else {
      hoverZone.addEventListener('pointerenter', (event) => {
        if (event.pointerType !== 'touch') updatePointerInside(true, event.clientX);
      });
      hoverZone.addEventListener('pointerleave', () => updatePointerInside(false));
    }

    island.addEventListener('focusout', () => {
      if (!ctx.state.pointerInside && ctx.state.wantsExpanded) scheduleCollapse();
    });
    window.addEventListener('blur', () => {
      pinned = false;
      if (!ctx.state.pointerInside && ctx.state.wantsExpanded) scheduleCollapse();
    });

    desktopWindow.onOpen?.(() => {
      clearTimeout(openTimeout);
      if (!ctx.state.wantsExpanded) expandIsland(true);
      else if (!isEditing()) tabs.find((tab) => tab.tabIndex === 0).focus();
    });

    byId('undo-toast-btn')?.addEventListener('click', () => {
      const fn = activeUndoAction;
      hideUndoToast();
      fn?.();
    });

    expandButton.addEventListener('click', async (event) => {
      if (Date.now() < ctx.state.suppressClickUntil) return;
      const segment = event.detail ? segmentAtPointer(event.clientX) : null;
      const eventDate = segment === dom.compactEvent && !dom.compactEvent.hidden
        ? dom.compactEvent.dataset.date
        : null;
      const destination = event.detail ? tabAtPointer(event.clientX) : undefined;
      await expandIsland(event.detail === 0, destination);
      if (event.detail > 0 && document.activeElement === expandButton) expandButton.blur();
      if (eventDate && ctx.state.wantsExpanded && island.dataset.panel === 'panel-calendar') {
        ctx.calendar?.showMonthForDate(eventDate);
        ctx.calendar?.openDayView(eventDate);
      }
    });

    document.addEventListener('keydown', (event) => {
      if ((event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey
        && event.key === ',' && !event.repeat && !event.isComposing) {
        event.preventDefault();
        desktopWindow.openSettings?.();
        return;
      }
      if (ctx.state.wantsExpanded && !event.ctrlKey && !event.altKey && !event.metaKey
        && !event.repeat && !event.isComposing && ['1', '2', '3', '4'].includes(event.key)) {
        const active = document.activeElement;
        if (!active?.closest?.('input, textarea, [contenteditable="true"]')) {
          const targetTab = tabs[Number(event.key) - 1];
          if (targetTab) {
            event.preventDefault();
            const keepFocusInside = Boolean(active && (island.contains(active) || monthlyWindow.contains(active)));
            selectTab(targetTab, keepFocusInside);
            return;
          }
        }
      }
      if (event.key !== 'Escape' || event.repeat || event.isComposing) return;
      if (ctx.calendar?.isDayViewOpen() && island.dataset.panel === 'panel-calendar') {
        event.preventDefault();
        ctx.calendar.closeDayView(true);
      } else if (ctx.calendar?.isMonthPickerOpen() && island.dataset.panel === 'panel-calendar') {
        event.preventDefault();
        ctx.calendar.closeMonthPicker(true);
      } else if (ctx.media?.isSourcesOpen() && island.dataset.panel === 'panel-media') {
        event.preventDefault();
        ctx.media.closeSources(true);
      } else if (ctx.focus?.isSettingsOpen() && island.dataset.panel === 'panel-focus') {
        event.preventDefault();
        ctx.focus.closeFocusSettings(false);
      } else collapseIsland(true);
    });
  }

  window.Island = window.Island || {};
  window.Island.shell = {
    init,
    selectTab,
    syncTabDots,
    showUndoToast,
    hideUndoToast,
    expandIsland,
    collapseIsland,
    scheduleCollapse,
    cancelLeaveTimeout,
    sendPointerRegion,
    resetPointerRegionSignature,
    onCompactResize,
    makeEditable,
    updateOverflow,
    isEditing,
  };
})();
