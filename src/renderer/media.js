(() => {
  'use strict';

  let ctx;

  let mediaPlayerLayer;
  let mediaSourcesLayer;
  let mediaSourcesBack;
  let mediaSourcesCount;
  let mediaSourcesScroll;
  let mediaSourcesList;
  let mediaIdle;
  let mediaTimeline;
  let mediaProgress;
  let mediaSeek;
  let mediaTimeElapsed;
  let mediaTimeTotal;
  let browserPlayer;
  let trackMeta;
  let browserTitle;
  let browserStatus;
  let browserArtwork;
  let browserArtIcon;
  let mediaSourceSwitch;
  let mediaSourceLabel;
  let browserPlay;
  let browserPrevious;
  let browserNext;
  let compactBrowser;
  let compactBrowserTitle;
  let waveBars;
  let miniBars;

  let mediaView = 'player';
  let lastSourcesSig = '';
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

  function setMediaLayer(view) {
    mediaView = view;
    mediaPlayerLayer.dataset.state = view === 'player' ? 'active' : 'left';
    mediaSourcesLayer.dataset.state = view === 'sources' ? 'active' : 'right';
    mediaPlayerLayer.inert = view !== 'player';
    mediaSourcesLayer.inert = view !== 'sources';
    mediaSourceSwitch.setAttribute('aria-expanded', String(view === 'sources'));
  }

  function isSourcesOpen() {
    return mediaView === 'sources';
  }

  function openSources(focus = false) {
    const sources = ctx.state.browserMedia?.sources;
    if (!Array.isArray(sources) || sources.length < 2) return;
    renderMediaSources(sources);
    setMediaLayer('sources');
    ctx.shell.updateOverflow(mediaSourcesScroll);
    if (focus) mediaSourcesBack.focus({ preventScroll: true });
  }

  function closeSources(restoreFocus = false) {
    if (mediaView === 'player') return;
    setMediaLayer('player');
    if (restoreFocus) {
      const target = !mediaSourceSwitch.hidden ? mediaSourceSwitch : browserPlay;
      target.focus({ preventScroll: true });
    }
  }

  function resetSubView() {
    closeSources(false);
  }

  function renderMediaSources(sources) {
    const sig = sources
      .map((item) => `${item.id ?? ''}|${item.name ?? ''}|${item.title ?? ''}|${item.playing ? 1 : 0}|${item.active ? 1 : 0}`)
      .join('\n');
    if (sig === lastSourcesSig) return;
    lastSourcesSig = sig;

    const focusedSourceId = mediaSourcesList.contains(document.activeElement)
      ? document.activeElement.closest('[data-source-id]')?.dataset.sourceId
      : null;

    const items = sources.map((source) => {
      const li = document.createElement('li');
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'media-source-item';
      btn.dataset.sourceId = source.id ?? '';
      if (source.active) {
        btn.dataset.active = 'true';
        btn.setAttribute('aria-current', 'true');
      }

      const check = document.createElement('i');
      check.className = 'icon icon-check media-source-check';
      check.setAttribute('aria-hidden', 'true');

      const info = document.createElement('span');
      info.className = 'media-source-info';
      const name = document.createElement('span');
      name.className = 'media-source-name';
      name.textContent = source.name || 'Media';
      info.append(name);

      if (source.title && source.title !== source.name) {
        const track = document.createElement('span');
        track.className = 'media-source-track';
        track.textContent = source.title;
        info.append(track);
      }

      const status = document.createElement('span');
      status.className = 'media-source-state';
      status.textContent = source.playing ? 'Playing' : 'Paused';

      btn.append(check, info, status);
      btn.addEventListener('click', (event) => {
        if (source.id) ctx.desktopWindow.selectMediaSource?.(source.id);
        closeSources(event.detail === 0);
      });

      li.append(btn);
      return li;
    });

    mediaSourcesList.replaceChildren(...items);
    ctx.shell.updateOverflow(mediaSourcesScroll);

    if (focusedSourceId) {
      const match = [...mediaSourcesList.querySelectorAll('[data-source-id]')]
        .find((el) => el.dataset.sourceId === focusedSourceId);
      match?.focus({ preventScroll: true });
    }
  }

  function syncMediaPanelOpen() {
    const { state, dom, desktopWindow } = ctx;
    const open = Boolean(state.islandVisible && state.wantsExpanded && dom.island.dataset.panel === 'panel-media');
    if (open === mediaPanelOpenSent) return;
    mediaPanelOpenSent = open;
    desktopWindow.setMediaPanelOpen?.(open);
  }

  function timelinePosition(clock, now) {
    const elapsed = Math.max(0, now - clock.at);
    return clock.position + elapsed * clock.rate / 1000 + clock.correction * Math.max(0, 1 - elapsed / 600);
  }

  function syncMediaTimeline(sessionChanged) {
    const browserMedia = ctx.state.browserMedia;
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
    const elapsedText = ctx.store.formatDuration(position);
    const totalText = ctx.store.formatDuration(timeline.duration);
    if (mediaTimeElapsed.textContent !== elapsedText) mediaTimeElapsed.textContent = elapsedText;
    if (mediaTimeTotal.textContent !== totalText) mediaTimeTotal.textContent = totalText;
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
    if (advancing && !ctx.reducedMotion.matches) {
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
    const elapsedText = ctx.store.formatDuration(position);
    const totalText = ctx.store.formatDuration(duration);
    if (mediaTimeElapsed.textContent !== elapsedText) mediaTimeElapsed.textContent = elapsedText;
    if (mediaTimeTotal.textContent !== totalText) mediaTimeTotal.textContent = totalText;
    const valueText = `${elapsedText} of ${totalText}`;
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
    const { state, dom } = ctx;
    if (!state.islandVisible || !state.wantsExpanded || !mediaClock || dom.island.dataset.panel !== 'panel-media') {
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
    const { min, max } = ctx.state.browserMedia.timeline.seek;
    return Math.max(min, Math.min(max, mediaSeek.valueAsNumber));
  }

  function commitSeek() {
    const browserMedia = ctx.state.browserMedia;
    if (scrubPosition === undefined || mediaSeek.hidden || !browserMedia?.timeline?.seek) return;
    const position = readSeekPosition();
    scrubPosition = undefined;
    pendingSeek = { position, at: Date.now() };
    if (pendingPlayback?.playing === false) pendingPlayback.position = position;
    ctx.desktopWindow.seekBrowserPlayback(position, browserMedia.sessionKey);
    updateBrowserProgress();
  }

  function renderPlayback(animateIcon = false) {
    const { state, reducedMotion } = ctx;
    const browserMedia = state.browserMedia;
    const playing = pendingPlayback?.playing ?? Boolean(browserMedia?.playing);
    if (state.mediaPlaying !== playing) {
      state.mediaPlaying = playing;
      ctx.shell.syncTabDots();
    }
    const wasPlaying = browserPlayer.dataset.playing === 'true';
    if (wasPlaying !== playing) {
      for (const animation of waveReset) animation.cancel();
      const visibleBars = state.wantsExpanded ? (browserPlayer.closest('[hidden], [inert]') ? [] : waveBars)
        : (compactBrowser.hidden ? [] : miniBars);
      const frames = state.islandVisible && wasPlaying && !reducedMotion.matches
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

  function skipTrack(direction) {
    const browserMedia = ctx.state.browserMedia;
    const supported = direction === 'previous' ? browserMedia?.canPrevious : browserMedia?.canNext;
    if (!supported) return;
    const { sessionKey, timeline } = browserMedia;
    pendingSkip = { at: Date.now(), updatedAt: timeline?.updatedAt ?? 0 };
    pendingSeek = undefined;
    scrubPosition = undefined;
    clearPlaybackIntent();
    renderPlayback();
    ctx.desktopWindow.skipBrowserTrack(direction, sessionKey);
    updateBrowserProgress();
  }

  function init(sharedCtx) {
    ctx = sharedCtx;
    const { byId, desktopWindow, dom } = ctx;

    mediaPlayerLayer = byId('media-player-layer');
    mediaSourcesLayer = byId('media-sources-layer');
    mediaSourcesBack = byId('media-sources-back');
    mediaSourcesCount = byId('media-sources-count');
    mediaSourcesScroll = byId('media-sources-scroll');
    mediaSourcesList = byId('media-sources-list');
    mediaIdle = byId('media-idle');
    mediaTimeline = byId('media-timeline');
    mediaProgress = byId('media-progress');
    mediaSeek = byId('media-seek');
    mediaTimeElapsed = byId('media-time-elapsed');
    mediaTimeTotal = byId('media-time-total');
    browserPlayer = byId('browser-player');
    trackMeta = browserPlayer.querySelector('.track-meta');
    browserTitle = byId('browser-title');
    browserStatus = byId('browser-status');
    browserArtwork = byId('browser-artwork');
    browserArtIcon = byId('browser-art-icon');
    mediaSourceSwitch = byId('media-source-switch');
    mediaSourceLabel = byId('media-source-label');
    browserPlay = byId('browser-play');
    browserPrevious = byId('browser-previous');
    browserNext = byId('browser-next');
    compactBrowser = dom.compactBrowser;
    compactBrowserTitle = byId('compact-browser-title');
    waveBars = [...browserPlayer.querySelectorAll('.media-wave span')];
    miniBars = [...compactBrowser.querySelectorAll('.mini-wave span')];

    compactBrowser.addEventListener('click', (event) => {
      if (Date.now() < ctx.state.suppressClickUntil) return;
      ctx.shell.expandIsland(event.detail === 0, byId('tab-media'));
      if (event.detail > 0) compactBrowser.blur();
    });

    mediaSeek.addEventListener('input', () => {
      if (mediaSeek.hidden || !ctx.state.browserMedia?.timeline?.seek) return;
      scrubPosition = readSeekPosition();
      mediaSeek.value = scrubPosition;
      updateBrowserProgress();
    });

    mediaSeek.addEventListener('pointerenter', updateBrowserProgress);
    mediaSeek.addEventListener('focus', updateBrowserProgress);
    mediaSeek.addEventListener('change', commitSeek);
    mediaSeek.addEventListener('pointerup', commitSeek);
    mediaSeek.addEventListener('keydown', (event) => {
      if (!ctx.state.browserMedia?.timeline?.seek || !['ArrowLeft', 'ArrowRight'].includes(event.key)) return;
      event.preventDefault();
      mediaSeek.valueAsNumber += event.key === 'ArrowRight' ? 5 : -5;
      scrubPosition = readSeekPosition();
      commitSeek();
    });

    mediaSeek.addEventListener('pointercancel', () => {
      scrubPosition = undefined;
      updateBrowserProgress();
    });

    browserPlay.addEventListener('click', () => {
      const browserMedia = ctx.state.browserMedia;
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

    browserPrevious.addEventListener('click', () => skipTrack('previous'));
    browserNext.addEventListener('click', () => skipTrack('next'));
    mediaSourceSwitch.addEventListener('click', (event) => {
      const sources = ctx.state.browserMedia?.sources;
      if (!Array.isArray(sources) || sources.length < 2) return;
      openSources(event.detail === 0);
      if (event.detail > 0) mediaSourceSwitch.blur();
    });
    mediaSourcesBack.addEventListener('click', (event) => {
      closeSources(event.detail === 0);
      if (event.detail > 0) mediaSourcesBack.blur();
    });
    const syncSourcesOverflow = () => ctx.shell.updateOverflow(mediaSourcesScroll);
    mediaSourcesScroll.addEventListener('scroll', syncSourcesOverflow);
    new ResizeObserver(syncSourcesOverflow).observe(mediaSourcesScroll);
    browserArtwork.addEventListener('error', () => { browserArtwork.hidden = true; });

    desktopWindow.onBrowserMedia((session) => {
      const prev = ctx.state.browserMedia;
      const sessionChanged = prev?.sessionKey !== session?.sessionKey;
      const hasArtworkField = Boolean(session && Object.hasOwn(session, 'artwork'));
      const artwork = hasArtworkField ? session.artwork : (sessionChanged ? null : prev?.artwork ?? null);
      const artworkChanged = artwork !== (prev?.artwork ?? null);
      if (session && prev && ctx.state.islandVisible && ctx.state.wantsExpanded && !ctx.reducedMotion.matches
        && dom.island.dataset.panel === 'panel-media'
        && (sessionChanged || session.title !== prev.title || artworkChanged)) {
        trackMeta.parentNode.querySelector('.previous-track')?.remove();
        const previous = trackMeta.cloneNode(true);
        previous.querySelectorAll('[id]').forEach((node) => node.removeAttribute('id'));
        previous.classList.add('previous-track');
        previous.setAttribute('aria-hidden', 'true');
        trackMeta.after(previous);
        previous.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 160 }).onfinish = () => previous.remove();
        trackMeta.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 180 });
      }
      ctx.state.browserMedia = session && { ...session, artwork };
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
          const activeSource = sources.find((item) => item.active) ?? sources[0];
          const pillText = activeSource?.name || session.browser || `${sources.length} sources`;
          if (mediaSourceLabel.textContent !== pillText) mediaSourceLabel.textContent = pillText;
          mediaSourceSwitch.setAttribute('aria-label', `Audio sources: ${pillText} (${sources.length} available)`);
          mediaSourcesCount.textContent = `${sources.length} active`;
          renderMediaSources(sources);
        } else {
          lastSourcesSig = '';
          mediaSourcesList.replaceChildren();
          resetSubView();
        }
        if (typeof session.audioLevel === 'number' && Number.isFinite(session.audioLevel)) {
          const level = Math.max(0, Math.min(1, session.audioLevel));
          browserPlayer.style.setProperty('--wave-gain', (0.38 + level * 0.78).toFixed(2));
        } else if (sessionChanged) {
          browserPlayer.style.setProperty('--wave-gain', '1');
        }
      } else {
        mediaSourceSwitch.hidden = true;
        lastSourcesSig = '';
        mediaSourcesList.replaceChildren();
        resetSubView();
        browserPlayer.style.setProperty('--wave-gain', '1');
      }

      if (artworkChanged) {
        browserArtwork.hidden = !artwork;
        if (artwork) browserArtwork.src = artwork;
        else browserArtwork.removeAttribute('src');
      }
      syncMediaTimeline(sessionChanged);
      updateBrowserProgress();
      ctx.compact.updateCompactDetails();
    });
  }

  window.Island = window.Island || {};
  window.Island.media = {
    init,
    syncMediaPanelOpen,
    updateBrowserProgress,
    isSourcesOpen,
    closeSources,
    resetSubView,
  };
})();
