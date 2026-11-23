'use strict';
// Следит за журналами Claude Code и Codex только ради настроения Artifact: ничего не сохраняет,
// дочитывает новые строки с места, где файл был при запуске (аналог Agents/AgentWatcher.swift).
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { claudeEvent, codexEvent } = require('./activity.js');

const sep = path.sep;

/** Только полные строки, начиная с offset; возвращает разобранные объекты и новое смещение. */
function readLines(file, offset) {
  let fd;
  try {
    fd = fs.openSync(file, 'r');
    const size = fs.fstatSync(fd).size;
    if (size <= offset) return { objects: [], end: size };
    const buf = Buffer.alloc(size - offset);
    fs.readSync(fd, buf, 0, buf.length, offset);
    const lastNl = buf.lastIndexOf(0x0a);
    if (lastNl < 0) return { objects: [], end: offset };
    const objects = [];
    for (const line of buf.subarray(0, lastNl).toString('utf8').split('\n')) {
      if (!line.trim()) continue;
      try { objects.push(JSON.parse(line)); } catch { /* оборванная или чужая строка */ }
    }
    return { objects, end: offset + lastNl + 1 };
  } catch { return { objects: [], end: offset }; }
  finally { if (fd !== undefined) try { fs.closeSync(fd); } catch { /* уже закрыт */ } }
}

class AgentWatcher {
  constructor(onEvents, { home = os.homedir(), env = process.env } = {}) {
    this.onEvents = onEvents;
    this.claudeRoot = path.join(home, '.claude', 'projects');
    this.codexRoot = env.CODEX_HOME ? path.join(env.CODEX_HOME, 'sessions') : path.join(home, '.codex', 'sessions');
    this.offsets = new Map();
    this.watchers = new Map();
    this.timer = null;
    this.pending = new Set();
    this.flushTimer = null;
  }

  start() {
    // Старая история не «проигрывается»: запоминаем текущие концы файлов.
    for (const root of [this.claudeRoot, this.codexRoot]) this.#snapshot(root);
    this.#attach();
    // Папка агента может появиться позже (первый запуск Codex) — раз в 15 секунд проверяем, не пора ли начать слежение.
    this.timer = setInterval(() => this.#attach(), 15000);
    this.timer.unref?.();
  }

  stop() {
    clearInterval(this.timer); clearTimeout(this.flushTimer);
    for (const w of this.watchers.values()) w.close();
    this.watchers.clear();
  }

  #snapshot(dir) {
    let entries;
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) this.#snapshot(p);
      else if (e.name.endsWith('.jsonl')) { try { this.offsets.set(p, fs.statSync(p).size); } catch { /* исчез */ } }
    }
  }

  #attach() {
    for (const root of [this.claudeRoot, this.codexRoot]) {
      if (this.watchers.has(root) || !fs.existsSync(root)) continue;
      try {
        const w = fs.watch(root, { recursive: true }, (_ev, name) => {
          if (!name || !String(name).endsWith('.jsonl')) return;
          this.pending.add(path.join(root, String(name)));
          clearTimeout(this.flushTimer);
          this.flushTimer = setTimeout(() => this.#flush(), 300);
        });
        w.on('error', () => { w.close(); this.watchers.delete(root); });
        this.watchers.set(root, w);
      } catch { /* нет доступа — попробуем в следующий раз */ }
    }
  }

  #flush() {
    const events = [];
    for (const file of this.pending) {
      const inClaude = file.startsWith(this.claudeRoot + sep) && path.dirname(path.dirname(file)) === this.claudeRoot;
      const inCodex = file.startsWith(this.codexRoot + sep) && path.basename(file).startsWith('rollout-');
      if (!inClaude && !inCodex) continue;
      let offset = this.offsets.get(file) ?? 0;
      try { if (fs.statSync(file).size < offset) offset = 0; } catch { continue; }
      const { objects, end } = readLines(file, offset);
      this.offsets.set(file, end);
      for (const o of objects) { const e = inClaude ? claudeEvent(o) : codexEvent(o); if (e) events.push(e); }
    }
    this.pending.clear();
    const fresh = events.filter((e) => e.ts > Date.now() - 120000);
    if (fresh.length) this.onEvents(fresh);
  }
}

module.exports = { AgentWatcher, readLines };
