'use strict';
// Окно Artifact — это веб-версия сервера (/app/). Чтобы не дублировать её код, нативная часть обращается к тем же ES-модулям
// страницы (они загружены один раз и общие): настройки, создание страницы, запись встречи.
const MODULE_ROOT = '/app/src/';

function bridge(getWindow) {
  const wc = () => { const w = getWindow(); return w && !w.isDestroyed() && !w.webContents.isLoading() && w.webContents.getURL().includes(MODULE_ROOT.replace('src/', '')) ? w.webContents : null; };
  const run = async (code) => { const c = wc(); if (!c) return null; try { return await c.executeJavaScript(code, true); } catch { return null; } };
  const mod = (name) => `import(${JSON.stringify(MODULE_ROOT + name)})`;

  return {
    ready: () => !!wc(),
    /** Цвета маскота и состояние записи встречи. */
    async snapshot() {
      return run(`(async () => {
        const S = await ${mod('store.js')}; const M = await ${mod('meetings.js')};
        return { planet: S.db.settings['saturn.planet'] || 'sky', ring: S.db.settings['saturn.ring'] || 'violet',
          rec: { phase: M.recorder.phase, started: M.recorder.started, note: M.recorder.note } };
      })()`);
    },
    async newPage() {
      return run(`(async () => {
        const S = await ${mod('store.js')}; const W = await ${mod('workspace.js')};
        const space = S.db.spaces[0]?.id ?? S.createSpace('Личное', '🪐');
        W.open({ type: 'page', id: S.createPage(space) });
      })()`);
    },
    open: (route) => run(`(async () => { const W = await ${mod('workspace.js')}; W.open(${JSON.stringify(route)}); })()`),
    startRecording: () => run(`(async () => { const M = await ${mod('meetings.js')}; await M.startRecording({ withTab: true }); })()`),
    stopRecording: () => run(`(async () => { const M = await ${mod('meetings.js')}; await M.stopRecording(); })()`),
  };
}

module.exports = { bridge };
