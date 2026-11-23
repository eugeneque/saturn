'use strict';
// Artifact «в вырезе»: у Windows-ноутбуков выреза нет, поэтому это плавающая панель у верхнего края экрана по центру.
// Свёрнута — маленькая «таблетка» с маскотом; при наведении раскрывается: задача агента, плеер, звонок, обновление.
const path = require('node:path');
const { BrowserWindow, screen } = require('electron');

const SIZES = { pill: 132, wide: 340, full: 440 };

class Overlay {
  constructor({ onAction }) {
    this.onAction = onAction;
    this.win = null;
    this.layout = 'pill';
    this.height = 38;
    this.visible = false;
    this.cursorTimer = null;
    this.last = null;
  }

  create() {
    this.win = new BrowserWindow({
      width: SIZES.pill, height: 38, frame: false, transparent: true, resizable: false, movable: false, minimizable: false, maximizable: false,
      skipTaskbar: true, focusable: false, hasShadow: false, show: false, alwaysOnTop: true, fullscreenable: false, backgroundColor: '#00000000',
      webPreferences: { preload: path.join(__dirname, '..', 'overlay', 'preload.js'), contextIsolation: true, sandbox: true, nodeIntegration: false },
    });
    this.win.setAlwaysOnTop(true, 'screen-saver');
    this.win.setVisibleOnAllWorkspaces?.(true, { visibleOnFullScreen: true });
    this.win.loadFile(path.join(__dirname, '..', 'overlay', 'index.html'));
    this.win.webContents.on('did-finish-load', () => { if (this.last) this.send(this.last); });
    this.win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    this.win.webContents.on('will-navigate', (e) => e.preventDefault());
    const reposition = () => this.#place();
    screen.on('display-metrics-changed', reposition);
    screen.on('display-added', reposition);
    screen.on('display-removed', reposition);
    this.win.on('closed', () => { this.win = null; clearInterval(this.cursorTimer); });
    this.#place();
  }

  /** Окно раскладывается по центру верхнего края основного экрана. */
  #place() {
    if (!this.win) return;
    const b = screen.getPrimaryDisplay().bounds;
    const w = SIZES[this.layout];
    this.win.setBounds({ x: Math.round(b.x + (b.width - w) / 2), y: b.y, width: w, height: Math.round(this.height) });
  }

  setLayout({ layout, height }) {
    if (!SIZES[layout]) return;
    this.layout = layout;
    this.height = Math.max(38, Math.min(480, Number(height) || 38));
    this.#place();
  }

  setVisible(on) {
    this.visible = on;
    if (!this.win) { if (!on) return; this.create(); }
    if (on) {
      this.win.showInactive();
      // Взгляд маскота следует за курсором, пока панель на экране.
      clearInterval(this.cursorTimer);
      let prev = '';
      this.cursorTimer = setInterval(() => {
        if (!this.win || this.win.isDestroyed()) return;
        const p = screen.getCursorScreenPoint(), b = this.win.getBounds();
        const cx = b.x + 24, cy = b.y + 19;
        const c = { x: (p.x - cx) / 400, y: (p.y - cy) / 300 };
        const key = c.x.toFixed(2) + c.y.toFixed(2);
        if (key !== prev) { prev = key; this.win.webContents.send('overlay:cursor', c); }
      }, 66);
    } else { this.win.hide(); clearInterval(this.cursorTimer); }
  }

  send(state) {
    this.last = state;
    if (this.win && !this.win.isDestroyed() && !this.win.webContents.isLoading()) this.win.webContents.send('overlay:state', state);
  }

  destroy() { clearInterval(this.cursorTimer); if (this.win && !this.win.isDestroyed()) this.win.destroy(); }
}

module.exports = { Overlay, SIZES };
