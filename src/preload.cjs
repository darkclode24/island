const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('islandWindow', {
  fixedBounds: process.platform === 'win32' || process.platform === 'darwin',
  setExpanded: (value, compactWidth) => ipcRenderer.invoke('island:set-expanded', value, compactWidth),
  setPointerRegion: (region) => ipcRenderer.send('island:pointer-region', region),
  onPointerZone: (callback) => {
    ipcRenderer.on('island:pointer-zone', (_event, inside, x) => callback(inside, x));
  },
  onRimPosition: (callback) => {
    ipcRenderer.on('island:rim-position', (_event, point) => callback(point));
  },
  onOpen: (callback) => {
    ipcRenderer.on('island:open', () => callback());
  },
  onVisibilityChange: (callback) => {
    ipcRenderer.on('island:visibility', (_event, visible) => callback(visible));
  },
  notifyHideComplete: () => ipcRenderer.send('island:hide-complete'),
  onBrowserMedia: (callback) => {
    ipcRenderer.on('island:browser-media', (_event, session) => callback(session));
  },
  setBrowserPlayback: (playing, sessionKey) => ipcRenderer.send('island:browser-playback', playing, sessionKey),
  seekBrowserPlayback: (seconds, sessionKey) => ipcRenderer.send('island:browser-seek', seconds, sessionKey),
  skipBrowserTrack: (direction, sessionKey) => ipcRenderer.send('island:browser-skip', direction, sessionKey),
  selectMediaSource: (sourceId) => ipcRenderer.send('island:browser-select-source', sourceId),
  setMediaPanelOpen: (open) => ipcRenderer.send('island:media-panel-open', open),
  onLayoutChange: (callback) => {
    ipcRenderer.on('island:layout', (_event, layout) => callback(layout));
  },
  startDrag: () => ipcRenderer.send('island:drag-start'),
  moveDrag: () => ipcRenderer.send('island:drag-move'),
  endDrag: () => ipcRenderer.send('island:drag-end'),
  onSnapped: (callback) => {
    ipcRenderer.on('island:snapped', (_event, edge) => callback(edge));
  },
  scheduleTimer: (endsAt) => ipcRenderer.send('island:timer-schedule', endsAt),
  onTimerFire: (callback) => {
    ipcRenderer.on('island:timer-fire', (_event, info) => callback(info));
  },
  onCompletionWave: (callback) => {
    ipcRenderer.on('island:completion-wave', (_event, info) => callback(info));
  },
  playSystemAlarm: () => ipcRenderer.send('island:play-alarm'),
  ackAlarmPlayed: () => ipcRenderer.send('island:alarm-ack'),
  setReducedMotion: (reduced) => ipcRenderer.send('island:reduced-motion', reduced),
  onSystemResume: (callback) => {
    ipcRenderer.on('island:system-resume', () => callback());
  },
});
