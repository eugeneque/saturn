'use strict';
// Запускает приложение и проверяет, что окно Artifact и оверлей загрузились без ошибок: node scripts/smoke.js
const { spawn } = require('node:child_process');
const os = require('node:os');
const path = require('node:path');
const fs = require('node:fs');
const electron = require('electron');

const port = 9333;
const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'saturn-smoke-'));
const proc = spawn(electron, ['.', `--remote-debugging-port=${port}`, `--user-data-dir=${userData}`], { cwd: path.join(__dirname, '..'), stdio: ['ignore', 'pipe', 'pipe'] });
let log = '';
proc.stdout.on('data', (d) => { log += d; }); proc.stderr.on('data', (d) => { log += d; });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function targets() { try { return await (await fetch(`http://127.0.0.1:${port}/json`)).json(); } catch { return []; } }
function evaluate(ws, expr) {
  return new Promise((resolve, reject) => {
    const sock = new WebSocket(ws);
    sock.onopen = () => sock.send(JSON.stringify({ id: 1, method: 'Runtime.evaluate', params: { expression: expr, awaitPromise: true, returnByValue: true } }));
    sock.onmessage = (m) => { const d = JSON.parse(m.data); if (d.id === 1) { sock.close(); resolve(d.result?.result?.value); } };
    sock.onerror = reject;
  });
}

(async () => {
  let list = [];
  for (let i = 0; i < 40 && list.filter((t) => t.type === 'page').length < 2; i++) { await sleep(500); list = await targets(); }
  const pages = list.filter((t) => t.type === 'page');
  const overlay = pages.find((t) => t.url.includes('overlay/index.html'));
  const main = pages.find((t) => t.url.includes('/app/') || t.url.startsWith('data:'));
  const result = { pages: pages.map((t) => t.url.slice(0, 80)) };
  if (overlay) {
    result.overlayBody = await evaluate(overlay.webSocketDebuggerUrl, 'document.getElementById("mascot").innerHTML.length');
    result.overlayApi = await evaluate(overlay.webSocketDebuggerUrl, 'typeof window.saturnOverlay');
  }
  if (main) result.mainTitle = await evaluate(main.webSocketDebuggerUrl, 'document.title + " | " + typeof window.saturnDesktop');
  console.log(JSON.stringify(result, null, 2));
  console.log('--- вывод процесса ---\n' + log.split('\n').filter((l) => /error|exception|uncaught/i.test(l) && !/dbus|gpu/i.test(l)).join('\n'));
  proc.kill();
  process.exit(overlay && main ? 0 : 1);
})();
