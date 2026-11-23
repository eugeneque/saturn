'use strict';
const path = require('node:path');
const { app, BrowserWindow, Menu, Tray, nativeImage, session, shell, desktopCapturer, ipcMain, Notification } = require('electron');
const { Config, serverURL } = require('./config.js');
const { bridge } = require('./webbridge.js');
const { Overlay } = require('./overlay.js');
const { ActivityHub } = require('./activity.js');
const { AgentWatcher } = require('./agents.js');
const { MediaWatcher } = require('./media.js');
const { MeetingDetector } = require('./meetingdetect.js');
const { createUpdater } = require('./updater.js');

// Приложение переименовано в Artifact, данные остаются в прежней папке %APPDATA%/Saturn.
app.setPath('userData', path.join(app.getPath('appData'), 'Saturn'));

const PAINTS = { agent: '#1F8A8A', white: '#F2F0FF', graphite: '#6B6E85', violet: '#8F80FF', coral: '#FF6B5C', mint: '#4DDB94', amber: '#FFCC4D', sky: '#4DA8FF', rose: '#FF6BC2' };
const ACCENTS = { agent: '#1F8A8A', white: '#F2F0FF', graphite: '#6B6E85', violet: '#8F80FF', coral: '#FF6B5C', mint: '#2FB877', amber: '#E0A21B', sky: '#3D8EF0', rose: '#F0559F' };

const SERVER = serverURL();
const APP_URL = SERVER + '/app/';
const ICON = path.join(__dirname, '..', 'assets', 'icon.png');

if (!app.requestSingleInstanceLock()) { app.quit(); process.exit(0); }
app.setAppUserModelId('ru.saturn.app');

let config, win = null, tray = null, overlay = null, quitting = false, updater = null;
let media = null, meeting = null, updateVersion = '', appearance = { planet: 'sky', ring: 'violet' }, rec = { phase: 'idle' };
let pendingLink = null;
const hub = new ActivityHub();
const web = bridge(() => win);

// MARK: - Окно

function createWindow() {
  win = new BrowserWindow({
    width: 1280, height: 820, minWidth: 900, minHeight: 600, show: false, title: 'Artifact', icon: ICON, backgroundColor: '#0b0b12', autoHideMenuBar: true,
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, sandbox: true, nodeIntegration: false, partition: 'persist:saturn', spellcheck: true },
  });
  win.removeMenu();
  win.once('ready-to-show', () => win.show());
  win.webContents.setWindowOpenHandler(({ url }) => { openExternal(url); return { action: 'deny' }; });
  win.webContents.on('will-navigate', (e, url) => { if (new URL(url).origin !== SERVER) { e.preventDefault(); openExternal(url); } });
  win.webContents.on('did-fail-load', (_e, code, _d, url, isMain) => { if (isMain && code !== -3) showOffline(url); });
  win.webContents.on('did-finish-load', () => { if (pendingLink) { handleLink(pendingLink); pendingLink = null; } });
  // Закрытие окна оставляет Artifact в трее (как в строке меню macOS), выход — из меню.
  win.on('close', (e) => { if (!quitting) { e.preventDefault(); win.hide(); } });
  win.loadURL(APP_URL);
}

function showOffline(url) {
  const html = `<meta charset="utf-8"><body style="margin:0;height:100vh;display:grid;place-items:center;background:#0b0b12;color:#f2f0ff;font:15px 'Segoe UI',sans-serif;text-align:center">
    <div><div style="font-size:22px;margin-bottom:8px">Нет связи с сервером Artifact</div><div style="opacity:.6;margin-bottom:18px">${SERVER.replace(/[<&]/g, '')}</div>
    <a href="${APP_URL}" style="color:#fff;background:#3D8EF0;padding:10px 22px;border-radius:10px;text-decoration:none">Повторить</a></div>`;
  win.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(html));
}

function openExternal(url) { try { const u = new URL(url); if (['https:', 'http:', 'mailto:'].includes(u.protocol)) shell.openExternal(u.href); } catch { /* не ссылка */ } }

function showMain() {
  if (!win) return createWindow();
  if (win.isMinimized()) win.restore();
  win.show(); win.focus();
}

// saturn://whats-new[/<версия>], saturn://pro/activate, saturn://page/<id>
function handleLink(raw) {
  let u; try { u = new URL(raw); } catch { return; }
  if (u.protocol !== 'saturn:') return;
  showMain();
  const rest = u.pathname.split('/').filter(Boolean);
  if (u.hostname === 'page' && rest[0]) web.open({ type: 'page', id: rest[0] });
  else if (u.hostname === 'whats-new') web.open(rest[0] ? { type: 'whatsNew', id: rest[0] } : { type: 'whatsNew' });
  else if (u.hostname === 'pro') web.open({ type: 'pro' });
}

async function newPage() { showMain(); if (!(await web.newPage())) win.webContents.once('did-finish-load', () => web.newPage()); }

// MARK: - Права и сеть

function setupSession() {
  const ses = session.fromPartition('persist:saturn');
  const allowed = new Set(['media', 'audioCapture', 'display-capture', 'clipboard-read', 'clipboard-sanitized-write', 'notifications', 'fullscreen']);
  ses.setPermissionRequestHandler((wc, permission, cb, details) => cb(allowed.has(permission) && new URL(details.requestingUrl || wc.getURL()).origin === SERVER));
  ses.setPermissionCheckHandler((_wc, permission, origin) => allowed.has(permission) && origin.replace(/\/$/, '') === SERVER);
  // «Записать встречу» в вебе просит звук вкладки через getDisplayMedia: в приложении отдаём звук всей системы (WASAPI loopback) —
  // это дорожка «Собеседники», как process tap в macOS.
  ses.setDisplayMediaRequestHandler(async (_req, cb) => {
    const sources = await desktopCapturer.getSources({ types: ['screen'] });
    cb(sources[0] ? { video: sources[0], audio: 'loopback' } : {});
  });
  // Ollama запущена локально и не знает адреса сервера: подставляем её собственный origin, как при OLLAMA_ORIGINS в браузере.
  const ollama = { urls: ['http://localhost:11434/*', 'http://127.0.0.1:11434/*'] };
  ses.webRequest.onBeforeSendHeaders(ollama, (d, cb) => { const h = { ...d.requestHeaders }; h.Origin = new URL(d.url).origin; cb({ requestHeaders: h }); });
  ses.webRequest.onHeadersReceived(ollama, (d, cb) => {
    const h = { ...d.responseHeaders };
    for (const k of Object.keys(h)) if (k.toLowerCase().startsWith('access-control-')) delete h[k];
    h['Access-Control-Allow-Origin'] = [SERVER]; h['Access-Control-Allow-Headers'] = ['*']; h['Access-Control-Allow-Methods'] = ['GET, POST, DELETE, OPTIONS'];
    cb({ responseHeaders: h, statusLine: d.method === 'OPTIONS' ? 'HTTP/1.1 204 No Content' : d.statusLine });
  });
}

// MARK: - Оверлей и источники

function overlayState() {
  return {
    activity: hub.snapshot(), media, meeting, rec: web.ready() ? rec : { phase: 'idle' }, update: updateVersion,
    colors: { planet: PAINTS[appearance.planet] || PAINTS.sky, ring: PAINTS[appearance.ring] || PAINTS.violet },
    accent: ACCENTS[appearance.planet] || ACCENTS.sky,
  };
}
const push = () => overlay?.send(overlayState());

async function refreshAppearance() {
  const snap = await web.snapshot();
  if (!snap) return;
  appearance = { planet: snap.planet, ring: snap.ring };
  const wasRecording = rec.phase === 'recording';
  rec = snap.rec;
  if (wasRecording && rec.phase !== 'recording') rebuildTray();
  push();
}

function onAction({ type, arg }) {
  switch (type) {
    case 'open': return showMain();
    case 'newPage': return newPage();
    case 'poke': return void (hub.poke(), push());
    case 'media': return media && mediaWatcher.command(arg);
    case 'record': meeting = meeting && { ...meeting }; return void web.startRecording().then(refreshAppearance);
    case 'stop': return void web.stopRecording().then(refreshAppearance);
    case 'update': return updater?.install();
  }
}

let mediaWatcher, meetingDetector, agentWatcher;

function startSources() {
  agentWatcher = new AgentWatcher((events) => { hub.post(events); push(); });
  agentWatcher.start();
  setInterval(() => { if (hub.tick()) push(); }, 1000).unref();
  mediaWatcher = new MediaWatcher((s) => { media = s; push(); });
  mediaWatcher.start();
  meetingDetector = new MeetingDetector((m) => {
    meeting = m; push();
    if (m && rec.phase === 'idle' && Notification.isSupported()) {
      const n = new Notification({ title: 'Artifact', body: `Идёт звонок в ${m.title}. Записать встречу?`, silent: true });
      n.on('click', () => web.startRecording().then(refreshAppearance));
      n.show();
    }
  });
  meetingDetector.start();
  setInterval(refreshAppearance, 3000).unref();
}

// MARK: - Трей

function trayImage() { return nativeImage.createFromPath(ICON).resize({ width: 16, height: 16 }); }

function rebuildTray() {
  if (!tray) return;
  const recording = rec.phase === 'recording';
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: 'Открыть Artifact', click: showMain },
    { label: 'Новая страница', click: newPage },
    { type: 'separator' },
    ...(recording ? [{ label: 'Остановить запись встречи', click: () => web.stopRecording().then(refreshAppearance) }] : [{ label: 'Записать встречу', click: () => web.startRecording().then(refreshAppearance) }]),
    { label: 'Artifact в верхнем краю экрана', type: 'checkbox', checked: config.get('overlay'), click: (i) => { config.set('overlay', i.checked); overlay.setVisible(i.checked); } },
    { type: 'separator' },
    { label: 'Настройки…', click: () => { showMain(); web.open({ type: 'settings' }); } },
    { label: 'Что нового в Artifact', click: () => { showMain(); web.open({ type: 'whatsNew' }); } },
    { label: updateVersion ? `Установить Artifact ${updateVersion}…` : 'Проверить обновления…', click: () => (updateVersion ? updater.install() : updater.check()) },
    { label: 'Запускать при входе в Windows', type: 'checkbox', checked: config.get('autostart'), click: (i) => { config.set('autostart', i.checked); app.setLoginItemSettings({ openAtLogin: i.checked }); } },
    { type: 'separator' },
    { label: 'Выход', click: () => app.quit() },
  ]));
}

// MARK: - Запуск

app.on('second-instance', (_e, argv) => {
  const link = argv.find((a) => a.startsWith('saturn://'));
  showMain();
  if (link) handleLink(link);
});
app.on('open-url', (e, url) => { e.preventDefault(); win ? handleLink(url) : (pendingLink = url); });
app.on('before-quit', () => { quitting = true; });
app.on('will-quit', () => { agentWatcher?.stop(); mediaWatcher?.stop(); meetingDetector?.stop(); overlay?.destroy(); });
app.on('window-all-closed', () => { /* остаёмся в трее */ });

app.whenReady().then(() => {
  config = new Config(app.getPath('userData'));
  if (!app.isDefaultProtocolClient('saturn')) app.setAsDefaultProtocolClient('saturn');
  setupSession();
  createWindow();

  overlay = new Overlay({ onAction });
  ipcMain.on('overlay:layout', (e, v) => { if (e.sender === overlay.win?.webContents) overlay.setLayout(v); });
  ipcMain.on('overlay:action', (e, v) => { if (e.sender === overlay.win?.webContents) onAction(v); });
  if (config.get('overlay')) overlay.setVisible(true);

  tray = new Tray(trayImage());
  tray.setToolTip('Artifact');
  tray.on('click', showMain);
  updater = createUpdater({ app, onAvailable: (v) => { updateVersion = v; rebuildTray(); push(); }, onError: () => {} });
  rebuildTray();
  startSources();

  const link = process.argv.find((a) => a.startsWith('saturn://'));
  if (link) pendingLink = link;
});
