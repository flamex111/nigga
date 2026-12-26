const { app, BrowserWindow, ipcMain, globalShortcut, Tray, nativeImage, Menu, shell } = require('electron');
const path = require('path');
const fs = require('fs');
const https = require('https');
const http = require('http');

let mainWindow = null;
let tray = null;
let isWallpaperMode = false;
let isMiniIsland = false;
let currentStyle = 'cinema';
let config = {
  trialHours: 48,
  licenseKey: null,
  licenseActivated: false,
  offset: 0,
  region: 'GLOBAL',
  plan: 'free',
  opacity: 95,
  alwaysOnTop: true,
  showAlbum: true,
  nudgeStep: 50,
  offlineGraceDays: 7,
  players: ['spotify', 'applemusic', 'youtubemusic', 'vlc', 'chrome', 'edge', 'brave', 'firefox']
};

const CONFIG_PATH = path.join(app.getPath('userData'), 'config.json');
const LYRIC_CACHE = path.join(app.getPath('userData'), 'lyrics');

function loadConfig() {
  try {
    if (fs.existsSync(CONFIG_PATH)) {
      config = { ...config, ...JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf8')) };
    }
  } catch (e) { /* ignore */ }
  try { fs.mkdirSync(LYRIC_CACHE, { recursive: true }); } catch (e) {}
}
function saveConfig() {
  try { fs.writeFileSync(CONFIG_PATH, JSON.stringify(config, null, 2)); } catch (e) {}
}

function createWindow() {
  const { width, height } = require('electron').screen.getPrimaryDisplay().workAreaSize;
  mainWindow = new BrowserWindow({
    width: Math.min(900, width),
    height: Math.min(700, height),
    minWidth: 520,
    minHeight: 360,
    frame: false,
    transparent: true,
    alwaysOnTop: config.alwaysOnTop,
    opacity: config.opacity / 100,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      devTools: !app.isPackaged
    },
    icon: path.join(__dirname, 'assets', 'icon.png'),
    show: false,
    title: 'Nova — synced lyrics',
    hasShadow: true,
    vibrancy: 'under-window',
    visualEffectState: 'active'
  });

  mainWindow.loadFile(path.join(__dirname, 'renderer', 'index.html'));

  mainWindow.once('ready-to-show', () => mainWindow.show());

  mainWindow.on('closed', () => { mainWindow = null; });
}

function createTray() {
  const iconPath = path.join(__dirname, 'assets', 'tray.png');
  const image = nativeImage.createFromPath(iconPath);
  tray = new Tray(image);
  const contextMenu = Menu.buildFromTemplate([
    { label: 'Show Nova', click: () => { if (mainWindow) mainWindow.show(); } },
    { label: 'Mini-Island', type: 'checkbox', checked: isMiniIsland, click: (mi) => toggleMiniIsland(mi.checked) },
    { label: 'Wallpaper Mode', type: 'checkbox', checked: isWallpaperMode, click: (mi) => toggleWallpaper(mi.checked) },
    { type: 'separator' },
    { label: 'Open in Store', click: () => shell.openExternal('https://apps.microsoft.com/detail/9MSS2L5BJP5L') },
    { type: 'separator' },
    { label: 'Quit', click: () => app.quit() }
  ]);
  tray.setToolTip('Nova — synced lyrics');
  tray.setContextMenu(contextMenu);
  tray.on('double-click', () => { if (mainWindow) mainWindow.show(); });
}

function toggleMiniIsland(enabled) {
  isMiniIsland = enabled;
  if (mainWindow) mainWindow.webContents.send('ui:mini-island', enabled);
  if (enabled && mainWindow) {
    mainWindow.setSize(420, 160);
    mainWindow.setAlwaysOnTop(true);
    mainWindow.setSkipTaskbar(true);
  } else if (mainWindow) {
    mainWindow.setSize(900, 700);
    mainWindow.setSkipTaskbar(false);
  }
}

function toggleWallpaper(enabled) {
  isWallpaperMode = enabled;
  if (mainWindow) mainWindow.webContents.send('ui:wallpaper', enabled);
  if (enabled) {
    mainWindow.setIgnoreMouseEvents(true);
    mainWindow.setAlwaysOnTop(false);
    mainWindow.setSkipTaskbar(true);
  } else {
    mainWindow.setIgnoreMouseEvents(false);
    mainWindow.setSkipTaskbar(false);
  }
}

async function detectMediaViaPowerShell() {
  // Query Windows Media Session for current playback info
  const psCommand = [
    'Add-Type -AssemblyName System.Windows.Forms',
    '$session = [System.Windows.Forms.System.Media.SoundPlayer]::new()',
    '$media = Get-Process | Where-Object { $_.MainWindowTitle -match "Spotify|Apple Music|YouTube Music|VLC|MusicBee|foobar|TIDAL|Amazon Music|SoundCloud|Deezer" }',
    '$title = $media | Select-Object -First 1 -ExpandProperty MainWindowTitle'
  ].join(';');

  try {
    const { execSync } = require('child_process');
    const title = execSync(`powershell -NoProfile -Command "${psCommand}"`, { encoding: 'utf8', timeout: 3000 }).trim();
    if (title) return { rawTitle: title };
  } catch (e) { /* fallback */ }

  // Fallback: enumerate visible player windows
  try {
    const { execSync } = require('child_process');
    const out = execSync('powershell -NoProfile -Command "Get-Process | Where-Object { $_.MainWindowTitle } | Select-Object -First 10 -ExpandProperty MainWindowTitle"', { encoding: 'utf8', timeout: 3000 });
    const lines = out.split('\n').map(l => l.trim()).filter(Boolean);
    for (const line of lines) {
      const player = detectPlayer(line);
      if (player) return { rawTitle: line, player };
    }
  } catch (e) {}

  return null;
}

function detectPlayer(title) {
  const t = title.toLowerCase();
  if (t.includes('spotify')) return 'spotify';
  if (t.includes('apple music') || t.includes('itunes')) return 'applemusic';
  if (t.includes('youtube music')) return 'youtubemusic';
  if (t.includes('vlc')) return 'vlc';
  if (t.includes('musicbee')) return 'musicbee';
  if (t.includes('foobar')) return 'foobar';
  if (t.includes('tidal')) return 'tidal';
  if (t.includes('amazon music')) return 'amazontmusic';
  if (t.includes('soundcloud')) return 'soundcloud';
  if (t.includes('deezer')) return 'deezer';
  if (t.includes('chrome') || t.includes('edge') || t.includes('brave') || t.includes('firefox')) return 'browser';
  return null;
}

function parseArtistTrack(title) {
  // Titles often look like "Song Title - Artist" or "Artist - Song Title"
  const parts = title.split(/[-–—|]/).map(s => s.trim()).filter(Boolean);
  if (parts.length >= 2) {
    return { artist: parts[0], track: parts[1], raw: title };
  }
  return { artist: '', track: title, raw: title };
}

function getJson(url, timeoutMs = 8000) {
  return new Promise((resolve, reject) => {
    const u = new URL(url);
    const lib = u.protocol === 'https:' ? https : http;
    const req = lib.get(u, { timeout: timeoutMs }, (res) => {
      let data = '';
      res.on('data', c => data += c);
      res.on('end', () => {
        try { resolve(JSON.parse(data)); } catch (e) { resolve(data); }
      });
    });
    req.on('timeout', () => req.destroy(new Error('timeout')));
    req.on('error', reject);
  });
}

async function fetchLyrics(artist, track) {
  // Try LRCLIB first (public, no key required)
  try {
    const q = 'https://lrclib.net/api/search' +
      '?artist_name=' + encodeURIComponent(artist) +
      '&track_name=' + encodeURIComponent(track);
    const res = await getJson(q, 8000);
    if (res && Array.isArray(res) && res.length > 0) {
      const best = res[0];
      return {
        source: 'lrclib',
        trackName: best.track_name,
        artistName: best.artist_name,
        albumName: best.album_name,
        syncedLyrics: best.synced_lyrics || '',
        plainLyrics: best.plain_lyrics || '',
        duration: best.duration,
        coverArt: best.cover_art || null
      };
    }
  } catch (e) { /* try fallback */ }

  return {
    source: 'local',
    trackName: track,
    artistName: artist,
    albumName: '',
    syncedLyrics: '',
    plainLyrics: 'No synced lyrics found for "' + track + '" by "' + artist + '". Drop a .lrc or .ttml file onto Nova to time it yourself.',
    duration: null,
    coverArt: null
  };
}

function parseLRC(lrc) {
  const lines = [];
  const regex = /\[(\d{1,2}):(\d{2})(?:\.(\d{1,3}))?\](.*)/g;
  lrc.split('\n').forEach(line => {
    let m;
    while ((m = regex.exec(line))) {
      const min = parseInt(m[1], 10);
      const sec = parseInt(m[2], 10);
      const ms = m[3] ? parseInt(m[3].padEnd(3, '0'), 10) : 0;
      const time = min * 60 + sec + ms / 1000;
      lines.push({ time, text: m[4] });
    }
  });
  lines.sort((a, b) => a.time - b.time);
  return lines;
}

ipcMain.handle('config:get', async () => config);
ipcMain.handle('config:set', async (_, key, value) => {
  config[key] = value;
  saveConfig();
  if (mainWindow) mainWindow.webContents.send('config:updated', key, value);
  return true;
});

ipcMain.handle('media:detect', async () => {
  const info = await detectMediaViaPowerShell();
  if (!info) return null;
  const parsed = info.player ? parseArtistTrack(info.rawTitle) : { artist: '', track: info.rawTitle, raw: info.rawTitle };
  return { ...parsed, player: info.player, rawTitle: info.rawTitle };
});

ipcMain.handle('lyrics:fetch', async (_, artist, track) => {
  return await fetchLyrics(artist, track);
});

ipcMain.handle('lyrics:parse-lrc', async (_, lrc) => parseLRC(lrc));

ipcMain.handle('window:wallpaper', async (_, enabled) => toggleWallpaper(enabled));
ipcMain.handle('window:mini', async (_, enabled) => toggleMiniIsland(enabled));

ipcMain.on('window:minimize', () => { if (mainWindow) mainWindow.minimize(); });
ipcMain.on('window:maximize', () => {
  if (mainWindow) mainWindow.isMaximized() ? mainWindow.unmaximize() : mainWindow.maximize();
});
ipcMain.on('window:close', () => { if (mainWindow) mainWindow.close(); });
ipcMain.handle('shell:openExternal', async (_, url) => {
  return shell.openExternal(url);
});

ipcMain.on('window:drag', (event) => {
  const win = BrowserWindow.fromWebContents(event.sender);
  if (win) win.startDragging();
});

app.whenReady().then(() => {
  loadConfig();
  createWindow();
  createTray();

  globalShortcut.register('MediaPlayPause', () => {
    if (mainWindow) mainWindow.webContents.send('media:play-pause');
  });
  globalShortcut.register('MediaNextTrack', () => {
    if (mainWindow) mainWindow.webContents.send('media:next');
  });
  globalShortcut.register('MediaPreviousTrack', () => {
    if (mainWindow) mainWindow.webContents.send('media:prev');
  });
  globalShortcut.register('Ctrl+Alt+W', () => {
    toggleWallpaper(!isWallpaperMode);
    if (mainWindow) mainWindow.webContents.send('ui:wallpaper', isWallpaperMode);
  });
  globalShortcut.register('Control+M', () => {
    toggleMiniIsland(!isMiniIsland);
    if (mainWindow) mainWindow.webContents.send('ui:mini-island', isMiniIsland);
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

app.on('will-quit', () => {
  globalShortcut.unregisterAll();
});
