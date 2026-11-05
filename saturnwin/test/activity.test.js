'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { ActivityHub, claudeEvent, codexEvent, toolLabel, projectOf } = require('../src/activity.js');
const { readLines, AgentWatcher } = require('../src/agents.js');

test('claude: текст, инструмент и служебные вставки', () => {
  const ts = '2026-01-01T10:00:00.000Z';
  assert.deepEqual(claudeEvent({ type: 'user', timestamp: ts, cwd: 'C:\\work\\dreams', message: { content: 'Сделай Windows' } }),
    { source: 'claude', project: 'dreams', role: 'user', text: 'Сделай Windows', ts: Date.parse(ts) });
  assert.equal(claudeEvent({ type: 'assistant', timestamp: ts, message: { content: [{ type: 'tool_use', name: 'Edit' }] } }).text, 'Edit');
  assert.equal(claudeEvent({ type: 'user', message: { content: '<system-reminder>x' } }), null);
  assert.equal(claudeEvent({ type: 'user', isMeta: true, message: { content: 'x' } }), null);
  assert.equal(claudeEvent({ type: 'summary' }), null);
});

test('codex: новый и старый формат', () => {
  assert.equal(codexEvent({ payload: { type: 'message', role: 'user', content: [{ type: 'input_text', text: 'привет' }] } }).text, 'привет');
  assert.equal(codexEvent({ type: 'function_call', name: 'shell' }).role, 'tool');
  assert.equal(codexEvent({ type: 'message', role: 'system', content: 'x' }), null);
});

test('подписи шагов и проект из пути', () => {
  assert.equal(toolLabel('Bash'), 'Запускает команду');
  assert.equal(toolLabel('mcp__saturn__search'), 'Инструмент · search');
  assert.equal(projectOf('/Users/a/b'), 'b');
  assert.equal(projectOf('C:\\Users\\a\\proj\\'), 'proj');
});

test('настроение: слушает → работает → радуется → засыпает', () => {
  let now = 1_000_000;
  const hub = new ActivityHub(() => now);
  assert.equal(hub.mood, 'idle');
  hub.post([{ source: 'claude', project: 'p', role: 'user', text: 'Задача', ts: now }]);
  assert.equal(hub.mood, 'listening');
  now += 5000; hub.tick();
  assert.equal(hub.mood, 'thinking');
  hub.post([{ source: 'claude', project: 'p', role: 'tool', text: 'Edit', ts: now }]);
  assert.equal(hub.mood, 'working');
  assert.equal(hub.snapshot().step, 'Правит код');
  assert.equal(hub.snapshot().toolCount, 1);
  now += 300_000; hub.tick();
  assert.equal(hub.mood, 'happy');
  now += 3000; hub.tick();
  assert.equal(hub.mood, 'idle');
  now += 601_000; hub.tick();
  assert.equal(hub.mood, 'sleeping');
});

test('readLines читает только полные строки и продолжает с места', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'saturn-'));
  const f = path.join(dir, 'a.jsonl');
  fs.writeFileSync(f, '{"a":1}\n{"b":2}\n{"c"');
  const first = readLines(f, 0);
  assert.equal(first.objects.length, 2);
  fs.appendFileSync(f, ':3}\nбитая строка\n');
  const second = readLines(f, first.end);
  assert.deepEqual(second.objects, [{ c: 3 }]);
});

test('AgentWatcher видит новые строки журнала Claude и пропускает старую историю', async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'saturn-home-'));
  const dir = path.join(home, '.claude', 'projects', 'proj');
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, 's.jsonl');
  fs.writeFileSync(file, JSON.stringify({ type: 'user', timestamp: new Date().toISOString(), message: { content: 'старое' } }) + '\n');
  const got = new Promise((resolve) => {
    const w = new AgentWatcher((events) => { w.stop(); resolve(events); }, { home, env: {} });
    w.start();
    setTimeout(() => fs.appendFileSync(file, JSON.stringify({ type: 'user', timestamp: new Date().toISOString(), cwd: '/x/demo', message: { content: 'новое' } }) + '\n'), 200);
  });
  const events = await Promise.race([got, new Promise((_, rej) => setTimeout(() => rej(new Error('нет событий')), 5000))]);
  assert.deepEqual(events.map((e) => e.text), ['новое']);
});
