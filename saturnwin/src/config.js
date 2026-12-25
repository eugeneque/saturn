'use strict';
const fs = require('node:fs');
const path = require('node:path');

// Адрес сервера вшивает сборка: поле saturnServer в package.json (см. README). SATURN_SERVER — для разработки.
const DEFAULT_SERVER = require('../package.json').saturnServer || 'http://localhost:8787';
const DEFAULTS = { overlay: true, autostart: false };

class Config {
  constructor(dir) { this.file = path.join(dir, 'config.json'); this.data = { ...DEFAULTS }; this.load(); }
  load() { try { this.data = { ...DEFAULTS, ...JSON.parse(fs.readFileSync(this.file, 'utf8')) }; } catch { /* первый запуск */ } }
  get(k) { return this.data[k]; }
  set(k, v) {
    this.data[k] = v;
    try { fs.mkdirSync(path.dirname(this.file), { recursive: true }); fs.writeFileSync(this.file, JSON.stringify(this.data, null, 2)); } catch { /* диск недоступен */ }
  }
}

/** Адрес сервера без хвостового «/»; принимаются только http(s). */
function serverURL(env = process.env) {
  const raw = (env.SATURN_SERVER || DEFAULT_SERVER).trim().replace(/\/+$/, '');
  const u = new URL(raw);
  if (u.protocol !== 'https:' && u.protocol !== 'http:') throw new Error('SATURN_SERVER: нужен http(s)-адрес');
  return u.origin;
}

module.exports = { Config, serverURL, DEFAULT_SERVER };
