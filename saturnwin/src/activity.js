'use strict';
// Настроение Artifact и текущая задача агента — порт ActivityHub.swift и разбора журналов из Agents/AgentWatcher.swift.

const NOISE_PREFIXES = ['<', 'Caveat:'];
const isNoise = (t) => NOISE_PREFIXES.some((p) => t.startsWith(p)) || t === '[Request interrupted by user]';

function title(text) {
  const line = String(text).split(/\r?\n/).find((l) => l.length) ?? String(text);
  return line.length > 90 ? line.slice(0, 90) + '…' : line;
}

/** Последний сегмент пути cwd; поддерживает и `C:\\a\\b`, и `/a/b`. */
function projectOf(cwd) {
  if (typeof cwd !== 'string' || !cwd) return '';
  const parts = cwd.split(/[\\/]+/).filter(Boolean);
  return parts[parts.length - 1] || '';
}

function blocks(content) {
  if (typeof content === 'string') return { text: content.trim(), tools: [] };
  if (!Array.isArray(content)) return { text: '', tools: [] };
  const texts = [], tools = [];
  for (const b of content) {
    if (!b || typeof b !== 'object') continue;
    if (['text', 'input_text', 'output_text'].includes(b.type)) { if (typeof b.text === 'string') texts.push(b.text); }
    else if (b.type === 'tool_use') tools.push(b.name || 'tool');
    else if (b.type === 'tool_result') tools.push('result');
  }
  return { text: texts.join('\n\n').trim(), tools };
}

function parseTs(v) {
  const t = typeof v === 'string' ? Date.parse(v) : NaN;
  return Number.isFinite(t) ? t : Date.now();
}

/** Строка журнала Claude Code → событие (или null). */
function claudeEvent(d) {
  if (!d || (d.type !== 'user' && d.type !== 'assistant') || d.isMeta === true) return null;
  const { text, tools } = blocks(d.message?.content);
  const ts = parseTs(d.timestamp), project = projectOf(d.cwd);
  if (text && !isNoise(text)) return { source: 'claude', project, role: d.type, text, ts };
  if (tools[0]) return { source: 'claude', project, role: 'tool', text: tools[0], ts };
  return null;
}

/** Строка журнала Codex → событие (новый формат оборачивает событие в payload). */
function codexEvent(d) {
  if (!d || typeof d !== 'object') return null;
  const ts = parseTs(d.timestamp);
  const p = d.payload && typeof d.payload === 'object' ? d.payload : d;
  switch (p.type) {
    case 'message': {
      if (p.role !== 'user' && p.role !== 'assistant') return null;
      const { text } = blocks(p.content);
      if (!text || isNoise(text)) return null;
      return { source: 'codex', project: '', role: p.role, text, ts };
    }
    case 'function_call': case 'local_shell_call': case 'custom_tool_call': case 'reasoning':
      return { source: 'codex', project: '', role: 'tool', text: p.name || 'shell', ts };
    default: return null;
  }
}

function toolLabel(name) {
  switch (name) {
    case 'Bash': case 'local_shell_call': case 'shell': case 'exec_command': return 'Запускает команду';
    case 'Edit': case 'Write': case 'MultiEdit': case 'NotebookEdit': case 'apply_patch': return 'Правит код';
    case 'Read': return 'Читает файл';
    case 'Grep': case 'Glob': return 'Ищет по проекту';
    case 'WebFetch': case 'WebSearch': return 'Ищет в сети';
    case 'Task': case 'Agent': return 'Зовёт помощника';
    case 'TodoWrite': case 'update_plan': return 'Планирует';
    case 'reasoning': return 'Думает';
    case 'result': return 'Смотрит результат';
    default:
      if (name.startsWith('mcp__')) return 'Инструмент · ' + (name.split('_').filter(Boolean).pop() || name);
      return name;
  }
}

const MOOD_LINES = {
  sleeping: 'Сплю. Разбуди, когда что-то начнётся', idle: 'Просто рядом', listening: 'Слушаю новую задачу…',
  thinking: 'Думаю над следующим шагом…', working: 'Работаю изо всех сил', happy: 'Готово!',
  vibing: 'Качаюсь под музыку', watching: 'Смотрю вместе с тобой',
};
const BUSY = new Set(['listening', 'thinking', 'working']);

class ActivityHub {
  constructor(now = () => Date.now()) {
    this.now = now;
    this.mood = 'idle';
    this.recent = [];
    this.activeSource = null;
    this.task = null; this.taskStarted = 0; this.step = ''; this.toolCount = 0; this.lastTool = '';
    this.lastActivity = now() - 30000; this.lastRole = ''; this.happyUntil = 0;
  }

  post(events) {
    if (!events.length) return;
    const sorted = [...events].sort((a, b) => a.ts - b.ts);
    for (const e of sorted) this.#track(e);
    const last = sorted[sorted.length - 1];
    this.lastActivity = this.now();
    this.lastRole = last.role;
    this.activeSource = last.source;
    this.recent.unshift(...sorted.filter((e) => e.role !== 'tool').reverse());
    if (this.recent.length > 30) this.recent.length = 30;
    return this.tick();
  }

  poke() { this.happyUntil = this.now() + 1600; return this.tick(); }

  #track(e) {
    if (e.role === 'user') { this.task = title(e.text); this.taskStarted = e.ts; this.toolCount = 0; this.step = 'Читает запрос'; }
    else if (e.role === 'tool') { this.lastTool = e.text; this.step = toolLabel(e.text); if (e.text !== 'result') this.toolCount += 1; }
    else if (e.role === 'assistant') this.step = title(e.text);
  }

  /** Пересчитывает настроение; возвращает true, если оно изменилось. */
  tick() {
    const now = this.now();
    const idle = (now - this.lastActivity) / 1000;
    const wasBusy = BUSY.has(this.mood);
    const toolRunning = this.lastRole === 'tool' && this.lastTool !== 'result';
    const window = this.lastRole === 'tool' ? (toolRunning ? 240 : 90) : this.lastRole === 'user' ? 90 : 12;
    let next;
    if (now < this.happyUntil) next = 'happy';
    else if (idle < 4 && this.lastRole === 'user') next = 'listening';
    else if (idle < window) next = toolRunning || this.lastRole === 'assistant' ? 'working' : 'thinking';
    else if (wasBusy && this.taskStarted && now - this.taskStarted > 5000) { this.happyUntil = now + 2800; next = 'happy'; }
    else if (idle < 600) next = 'idle';
    else next = 'sleeping';
    const changed = next !== this.mood;
    this.mood = next;
    if (idle >= window && now >= this.happyUntil && this.activeSource) this.activeSource = null;
    return changed;
  }

  snapshot() {
    return {
      mood: this.mood, line: MOOD_LINES[this.mood], busy: BUSY.has(this.mood), source: this.activeSource,
      task: this.task, taskStarted: this.taskStarted, step: this.step, toolCount: this.toolCount,
    };
  }
}

module.exports = { ActivityHub, claudeEvent, codexEvent, toolLabel, projectOf, blocks, title, isNoise, MOOD_LINES, BUSY };
