'use strict';
// Обнаружение звонков: процесс сервиса держит микрофон. На Windows это видно в реестре
// (CapabilityAccessManager\ConsentStore\microphone: у приложения, которое слушает прямо сейчас, LastUsedTimeStop = 0).
// Для браузеров дополнительно смотрим заголовки окон. Аналог Meetings/MeetingDetector.swift.
const { execFile } = require('node:child_process');

const CATALOG = [
  { id: 'telemost', title: 'Телемост', exes: ['telemost.exe', 'yandextelemost.exe'], names: ['Телемост', 'Telemost'] },
  { id: 'zoom', title: 'Zoom', exes: ['zoom.exe'], names: ['Zoom Meeting', 'Zoom Workplace', 'zoom.us'] },
  { id: 'discord', title: 'Discord', exes: ['discord.exe'], names: ['Discord'] },
  { id: 'compass', title: 'Compass', exes: ['compass.exe', 'getcompass.exe'], names: ['Compass'] },
  { id: 'element', title: 'Element', exes: ['element.exe'], names: ['Element', 'element.io'] },
];
const BROWSER_EXES = ['chrome.exe', 'msedge.exe', 'firefox.exe', 'browser.exe', 'brave.exe', 'vivaldi.exe', 'opera.exe', 'arc.exe'];
const GENERIC = { id: 'generic', title: 'Встреча' };

/**
 * Разбор вывода `reg query ...\microphone /s`: приложения, у которых микрофон открыт прямо сейчас.
 * Ключи неупакованных приложений называются путём к exe с «#» вместо «\».
 */
function parseMicUsers(output) {
  const users = [];
  let key = null;
  for (const raw of String(output).split(/\r?\n/)) {
    const line = raw.trimEnd();
    if (/^HKEY_/i.test(line)) { key = line; continue; }
    const m = /^\s+LastUsedTimeStop\s+REG_QWORD\s+(0x[0-9a-f]+)/i.exec(line);
    if (m && key && BigInt(m[1]) === 0n) {
      const leaf = key.split('\\').pop() || '';
      const exe = leaf.includes('#') ? leaf.split('#').pop() : leaf;
      if (exe && leaf.toLowerCase() !== 'nonpackaged') users.push({ exe: exe.toLowerCase(), key: leaf });
    }
  }
  return users;
}

/** Какой сервис звонков держит микрофон. `titles` — заголовки окон браузеров ({exe, title}). */
function classify(users, titles = []) {
  for (const u of users) {
    const app = CATALOG.find((a) => a.exes.includes(u.exe) || a.exes.some((e) => u.key.toLowerCase().includes(e.replace('.exe', ''))));
    if (app) return { app, host: u.exe, browser: false };
  }
  for (const u of users) {
    if (!BROWSER_EXES.includes(u.exe)) continue;
    for (const app of CATALOG) {
      if (titles.some((t) => (t.exe === u.exe || !t.exe) && app.names.some((n) => t.title.toLowerCase().includes(n.toLowerCase())))) {
        return { app, host: u.exe, browser: true };
      }
    }
  }
  return null;
}

const run = (file, args, timeout = 6000) => new Promise((resolve) => {
  execFile(file, args, { windowsHide: true, timeout, maxBuffer: 4 * 1024 * 1024, encoding: 'utf8' }, (err, stdout) => resolve(err ? '' : stdout));
});

const MIC_KEY = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\CapabilityAccessManager\\ConsentStore\\microphone';
const TITLES_PS = '[Console]::OutputEncoding=[Text.Encoding]::UTF8;Get-Process|Where-Object{$_.MainWindowTitle}|ForEach-Object{$_.ProcessName+\'.exe|\'+$_.MainWindowTitle}';

async function windowTitles() {
  const out = await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', TITLES_PS]);
  return out.split(/\r?\n/).filter(Boolean).map((l) => { const i = l.indexOf('|'); return { exe: l.slice(0, i).toLowerCase(), title: l.slice(i + 1) }; });
}

class MeetingDetector {
  constructor(onChange) { this.onChange = onChange; this.current = null; this.timer = null; this.busy = false; }

  start() {
    if (process.platform !== 'win32') return;
    this.timer = setInterval(() => this.poll(), 3000);
    this.timer.unref?.();
    this.poll();
  }
  stop() { clearInterval(this.timer); }

  async poll() {
    if (this.busy) return;
    this.busy = true;
    try {
      const users = parseMicUsers(await run('reg.exe', ['query', MIC_KEY, '/s']));
      let found = classify(users);
      if (!found && users.some((u) => BROWSER_EXES.includes(u.exe))) found = classify(users, await windowTitles());
      const next = found ? { id: found.app.id, title: found.app.title, host: found.host } : null;
      if (JSON.stringify(next) !== JSON.stringify(this.current)) { this.current = next; this.onChange(next); }
    } finally { this.busy = false; }
  }
}

module.exports = { MeetingDetector, parseMicUsers, classify, CATALOG, GENERIC, BROWSER_EXES };
