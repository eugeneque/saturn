'use strict';
// Автообновление: electron-updater смотрит latest.yml в /download/win/ на сервере, тихо скачивает и ставит при выходе.
// Как и в macOS (Sparkle), окнами работу не прерываем: оверлей показывает «Доступно обновление», по клику Artifact перезапускается.
function createUpdater({ app, onAvailable, onError }) {
  if (!app.isPackaged) return { check() {}, install() {}, enabled: false };
  const { autoUpdater } = require('electron-updater');
  autoUpdater.autoDownload = true;
  autoUpdater.autoInstallOnAppQuit = true;
  autoUpdater.on('update-downloaded', (info) => onAvailable(info.version));
  autoUpdater.on('error', (e) => onError?.(e));
  const check = () => autoUpdater.checkForUpdates().catch((e) => onError?.(e));
  setTimeout(check, 15000);
  setInterval(check, 60 * 60 * 1000).unref();
  return { check, install: () => autoUpdater.quitAndInstall(false, true), enabled: true };
}

module.exports = { createUpdater };
