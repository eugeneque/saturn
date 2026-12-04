// Мира — ИИ-агент почты. Маскот перенесён из oracle-tender (frontend/src/components/mira/Mira.tsx):
// светящаяся капля с текучим градиентом, глаза следят за курсором, форма и палитра зависят от стадии.
// В свёрнутом виде Мира сидит в углу почты и живёт своей жизнью; по клику раскрывается блок «Агент Мира»:
// вопросы по открытому ящику и открытому письму. Облик блока — BoardUI: Agent Thinking, Composer Loader,
// Task List / Agent Progress (ход работы деревом), Web Search (найденные письма как источники).
// Модель — та же, что у остального ИИ в вебе (ai.js → /v1/w/ai/complete или Ollama).
import { useEffect, useRef, useState } from '../vendor/preact-htm.js';
import { api } from './api.js';
import { complete, defaultModel, hasModel, modelTitle } from './ai.js';
import { open } from './workspace.js';
import { html, Icon, initials, relative } from './ui.js';

const REDUCED = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;

// MARK: - Формы и палитры

const POINTS = 16;

/** Замкнутая гладкая кривая по радиусу от угла (Catmull-Rom → кубические Безье). Одинаковое число точек
 *  у всех форм — поэтому SMIL `<animate attributeName="d">` перетекает между ними. */
function blob(radius, rotate = 0) {
  const pts = Array.from({ length: POINTS }, (_, i) => {
    const a = (i / POINTS) * Math.PI * 2;
    const r = radius(a);
    return [50 + r * Math.cos(a + rotate), 50 + r * Math.sin(a + rotate)];
  });
  const f = (n) => n.toFixed(2);
  let d = `M${f(pts[0][0])} ${f(pts[0][1])}`;
  for (let i = 0; i < POINTS; i++) {
    const p0 = pts[(i - 1 + POINTS) % POINTS], p1 = pts[i], p2 = pts[(i + 1) % POINTS], p3 = pts[(i + 2) % POINTS];
    d += ` C${f(p1[0] + (p2[0] - p0[0]) / 6)} ${f(p1[1] + (p2[1] - p0[1]) / 6)} ${f(p2[0] - (p3[0] - p1[0]) / 6)} ${f(p2[1] - (p3[1] - p1[1]) / 6)} ${f(p2[0])} ${f(p2[1])}`;
  }
  return `${d} Z`;
}
const superellipse = (size, power) => (a) => size / Math.pow(Math.pow(Math.abs(Math.cos(a)), power) + Math.pow(Math.abs(Math.sin(a)), power), 1 / power);

const SHAPES = {
  circle: blob(() => 33),
  wobbleA: blob((a) => 33 + 2.2 * Math.sin(3 * a)),
  wobbleB: blob((a) => 33 + 2.2 * Math.sin(3 * a + 2)),
  wobbleC: blob((a) => 33 + 2.2 * Math.cos(2 * a + 1)),
  squircle: blob(superellipse(30, 4)),
  squircleTall: blob((a) => superellipse(30, 4)(a) * (1 + 0.07 * Math.sin(a) ** 2)),
  diamond: blob(superellipse(31, 4), Math.PI / 4),
  star: blob((a) => 19 + 19 * Math.pow(Math.abs(Math.cos(2 * a)), 3)),
  starSoft: blob((a) => 25 + 11 * Math.pow(Math.abs(Math.cos(2 * a)), 2)),
  flower: blob((a) => 31 + 4 * Math.cos(4 * a)),
  flowerB: blob((a) => 31 + 4 * Math.cos(4 * a + Math.PI / 4)),
};

/** Фон капли, два плывущих пятна и блик (он же кромка). */
const PALETTES = {
  idle: ['#6d5cff', '#c084fc', '#38bdf8', '#f5d0fe'],
  working: ['#3b4bff', '#ff3b30', '#ff9f0a', '#fff4d6'],
  happy: ['#14b8a6', '#5ef6ff', '#8cf27a', '#e0fff4'],
  error: ['#b91c1c', '#f87171', '#fb923c', '#ffe4e4'],
};

const BUSY = new Set(['reading', 'comparing', 'thinking']);

function shapeFrames(mood) {
  if (mood === 'reading') return [[SHAPES.squircle, SHAPES.squircleTall, SHAPES.squircle], 1.6];
  if (mood === 'comparing') return [[SHAPES.circle, SHAPES.diamond, SHAPES.circle], 2];
  if (mood === 'thinking') return [[SHAPES.star, SHAPES.starSoft, SHAPES.flower, SHAPES.starSoft, SHAPES.star], 3.2];
  if (mood === 'error') return [[SHAPES.flower, SHAPES.flowerB, SHAPES.flower], 0.8];
  return [[SHAPES.wobbleA, SHAPES.wobbleB, SHAPES.wobbleC, SHAPES.wobbleA], 6];
}

// Слежка за курсором: один обработчик на страницу, Миры подписываются на него.
const pointerListeners = new Set();
const onPointer = (e) => pointerListeners.forEach((fn) => fn(e.clientX, e.clientY));
function subscribePointer(fn) {
  if (!pointerListeners.size) window.addEventListener('pointermove', onPointer, { passive: true });
  pointerListeners.add(fn);
  return () => { pointerListeners.delete(fn); if (!pointerListeners.size) window.removeEventListener('pointermove', onPointer); };
}

const INK = '#0b1033';

function Eyes({ expression }) {
  const stroke = { stroke: INK, 'stroke-width': 3.6, 'stroke-linecap': 'round', fill: 'none' };
  if (expression === 'joy') return html`<g><path d="M36 51 Q40.5 46 45 51" ...${stroke} /><path d="M55 51 Q59.5 46 64 51" ...${stroke} /></g>`;
  if (expression === 'x') return html`<g><path d="M37 45 L44 52 M44 45 L37 52" ...${stroke} stroke-width="3" /><path d="M56 45 L63 52 M63 45 L56 52" ...${stroke} stroke-width="3" /></g>`;
  return html`<g class=${'mira-eyes' + (expression === 'blink' ? ' blink' : '')}>
    <ellipse cx="40.5" cy="49" rx="3.6" ry="5.2" fill=${INK} /><ellipse cx="59.5" cy="49" rx="3.6" ry="5.2" fill=${INK} /></g>`;
}

/**
 * Маскот. `mood`: idle | reading | comparing | thinking | happy | error. Стадии reading/comparing/thinking —
 * «работает»: переливается синим, красным и оранжевым, глаза бегут по своему узору вместо слежки.
 * `act` — разовое действие снаружи (hop | wiggle | joy), меняется вместе с `actKey`.
 */
export function Mira({ mood = 'idle', size = 44, act, actKey = 0, hover = false }) {
  const root = useRef(null);
  const look = useRef(null);
  const busy = BUSY.has(mood);
  const palette = PALETTES[busy ? 'working' : mood === 'happy' ? 'happy' : mood === 'error' ? 'error' : 'idle'];
  const [frames, duration] = shapeFrames(mood);
  const follows = !busy && mood !== 'error';
  const id = useRef('m' + Math.random().toString(36).slice(2, 8)).current;

  useEffect(() => {
    const el = look.current;
    if (el) el.style.transform = '';
    if (!follows || REDUCED) return;
    return subscribePointer((x, y) => {
      const rect = root.current?.getBoundingClientRect();
      if (!rect || !look.current) return;
      const dx = x - (rect.left + rect.width / 2), dy = y - (rect.top + rect.height / 2);
      const dist = Math.hypot(dx, dy) || 1;
      const reach = Math.min(1, dist / 240) * 7;
      look.current.style.transform = `translate(${((dx / dist) * reach).toFixed(2)}px, ${((dy / dist) * reach * 0.8).toFixed(2)}px)`;
    });
  }, [follows]);

  // Моргание и довольный прищур — в случайные моменты, как у живого.
  const [blink, setBlink] = useState('none');
  useEffect(() => {
    if (REDUCED || busy) return;
    let timer;
    const next = () => {
      timer = setTimeout(() => {
        const joy = (mood === 'idle' || mood === 'happy') && Math.random() < 0.3;
        setBlink(joy ? 'joy' : 'blink');
        timer = setTimeout(() => { setBlink('none'); next(); }, joy ? 1100 : 140);
      }, 2400 + Math.random() * 3200);
    };
    next();
    return () => clearTimeout(timer);
  }, [mood, busy]);

  // Клик — подпрыгивает; внешний `act` — то же через ключ.
  const [hop, setHop] = useState(0);
  const action = act && actKey ? act : null;
  useEffect(() => {
    if (action !== 'joy' || busy) return;
    setBlink('joy');
    const t = setTimeout(() => setBlink('none'), 1200);
    return () => clearTimeout(t);
  }, [actKey]);
  let expression = 'open';
  if (mood === 'error') expression = 'x';
  else if (!busy && (hover || blink === 'joy' || mood === 'happy' && blink !== 'blink')) expression = 'joy';
  else if (blink === 'blink') expression = 'blink';

  return html`<span ref=${root} class="mira" data-mood=${mood} data-busy=${busy ? 'true' : null}
      style=${{ width: size + 'px', height: size + 'px', '--mira-glow': palette[1] }} onClick=${() => setHop((n) => n + 1)} aria-hidden="true">
    <span key=${'h' + hop + (action === 'hop' ? 'a' + actKey : '')} class=${'mira-hop' + (hop || action === 'hop' ? ' go' : '')}>
      <span key=${action === 'wiggle' ? 'w' + actKey : 'w'} class=${'mira-body-wrap' + (action === 'wiggle' ? ' wiggle' : '')}>
        <svg viewBox="0 0 100 100" class="mira__body">
          <defs>
            <path id=${`${id}-s`} key=${mood} d=${frames[0]}>
              ${REDUCED ? null : html`<animate attributeName="d" values=${frames.join(';')} dur=${duration + 's'} repeatCount="indefinite"
                calcMode="spline" keySplines=${Array(frames.length - 1).fill('0.45 0 0.55 1').join(';')} />`}
            </path>
            <clipPath id=${`${id}-c`}><use href=${`#${id}-s`} /></clipPath>
            <filter id=${`${id}-f`} x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation="7" /></filter>
          </defs>
          <g clip-path=${`url(#${id}-c)`}>
            <rect x="0" y="0" width="100" height="100" fill=${palette[0]} class="mira-tint" />
            <g filter=${`url(#${id}-f)`}>
              <circle cx="34" cy="36" r="22" fill=${palette[1]} class="mira-flow mira-flow--a" />
              <circle cx="66" cy="64" r="24" fill=${palette[2]} class="mira-flow mira-flow--b" />
              <circle cx="38" cy="28" r="12" fill=${palette[3]} class="mira-flow mira-flow--c" />
            </g>
          </g>
          <use href=${`#${id}-s`} fill="none" stroke=${palette[3]} stroke-opacity="0.6" stroke-width="1.6" />
          <g ref=${look} class="mira-look"><g class="mira-pattern" data-mood=${busy ? mood : null}><${Eyes} expression=${expression} /></g></g>
        </svg>
      </span>
    </span>
  </span>`;
}

// MARK: - Состояние агента (живёт, пока открыта вкладка: переход в другой раздел не теряет разговор)

export const agent = {
  open: false,
  mood: 'idle',
  turns: [],
  busy: false,
  ctrl: null,
};
const listeners = new Set();
const emit = () => listeners.forEach((fn) => fn((n) => n + 1));
function useAgent() {
  const [, set] = useState(0);
  useEffect(() => { listeners.add(set); return () => listeners.delete(set); }, []);
  return agent;
}
/** Открыть панель агента (кнопка ИИ в сайдбаре): панель живёт в почте, поэтому вызывающий открывает и почту. */
export const openAgent = () => { agent.open = true; emit(); };
/** Открыта ли панель агента — для подсветки кнопки ИИ. */
export const useAgentOpen = () => useAgent().open;
let moodTimer;
function setMood(mood, back) {
  clearTimeout(moodTimer);
  agent.mood = mood;
  emit();
  if (back) moodTimer = setTimeout(() => { agent.mood = 'idle'; emit(); }, back);
}

// MARK: - Подготовка контекста

const fmtDate = (ms) => new Date(ms).toLocaleString('ru', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
const clip = (s, n) => (s.length > n ? s.slice(0, n) + '…' : s);
const oneLine = (s) => (s || '').replace(/\s+/g, ' ').trim();

/** Текст письма: готовый text или HTML без разметки. */
function plainText(content) {
  if (!content) return '';
  if (content.text?.trim()) return content.text.trim();
  if (!content.html) return '';
  const doc = new DOMParser().parseFromString(content.html, 'text/html');
  doc.querySelectorAll('script,style,head').forEach((n) => n.remove());
  doc.querySelectorAll('br').forEach((n) => n.replaceWith('\n'));
  doc.querySelectorAll('p,div,tr,li,h1,h2,h3,h4').forEach((n) => n.append('\n'));
  return (doc.body.textContent || '').replace(/[ \t ]+/g, ' ').replace(/\n\s*\n\s*\n+/g, '\n\n').trim();
}

async function loadContent(mail, id) {
  if (mail.contents[id]) return mail.contents[id];
  const c = await api(`/v1/w/mail/messages/${id}`);
  mail.contents[id] = c;
  return c;
}

// Характер Миры общий для всей платформы — saturnadmin/src/mira/soul.md, отдаётся сервером.
let soulCache = null;
const SOUL_FALLBACK = 'Ты — Мира, ИИ-агент Artifact. Общаешься вежливо и в официально-деловом стиле, на «вы». Опираешься только на данные, которые видишь, и ничего не выдумываешь.';
async function soul() {
  if (soulCache) return soulCache;
  try { soulCache = (await api('/v1/w/mira')).soul || SOUL_FALLBACK; } catch { return SOUL_FALLBACK; }
  return soulCache;
}

const TOOLS = `## Инструменты

Ты работаешь по шагам. На каждом шаге ответь ЛИБО итоговым ответом пользователю, ЛИБО одним вызовом инструмента — одной строкой
<tool>{"name": "…", "args": {…}}</tool>
и ничего больше. Результат придёт следующим сообщением, после чего продолжай.

- mail_search — поиск по всей почте пользователя, включая старые письма на почтовом сервере, которых нет в списке ниже.
  args: from — фамилия, имя или адрес отправителя; dateFrom, dateTo — даты ГГГГ-ММ-ДД включительно (для одного дня укажи обе одинаковыми);
  text — одно-два ключевых слова из темы или текста в начальной форме («театр», «договор»); limit — до 10. Любое поле можно опустить.
  Пользователь может писать с опечатками и разговорно — исправляй сам: «енваря» — января, «Иванова» в «от Иванова» — отправитель Иванов.
  Если сказано «где-то в начале января» — бери диапазон. Если поиск ничего не дал — попробуй ещё раз с другими словами или без одного из условий.
- mail_read — полный текст письма. args: id.
- web_search — поиск в интернете. args: query. Только если в письмах не хватает общедоступных сведений: что за компания или сервис,
  что означает термин, актуальные факты. Никогда не передавай в запрос личные данные из писем.
- web_read — текст страницы из результатов web_search. args: url.

Не больше 6 вызовов на один вопрос. Если ответ уже есть в контексте — отвечай сразу, без инструментов.

## Итоговый ответ

- Markdown: короткие абзацы, списки «- », **полужирный** для главного. Без таблиц и заголовков крупнее «###».
- Ссылаясь на письмо, ставь его метку [[id]], например [[123]] — она станет ссылкой на письмо.
- Сведения из интернета помечай ссылкой на источник: [название](https://…).
- Если просят ответить на письмо — дай готовый текст письма.`;

const MONTHS = ['января', 'февраля', 'марта', 'апреля', 'мая', 'июня', 'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря'];
const human = (iso) => { const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso || ''); return m ? `${+m[3]} ${MONTHS[+m[2] - 1]} ${m[1]}` : ''; };
const host = (url) => { try { return new URL(url).hostname.replace(/^www\./, ''); } catch { return url; } };

/** Вызов инструмента из ответа модели: <tool>{…}</tool>, допускаем ```json вокруг и лишние пробелы. */
function toolCall(text) {
  const m = /<tool>\s*([\s\S]*?)\s*<\/tool>/i.exec(text) || /^\s*```(?:json)?\s*(\{[\s\S]*"name"[\s\S]*\})\s*```\s*$/.exec(text);
  if (!m) return null;
  try {
    const call = JSON.parse(m[1].replace(/^```(?:json)?|```$/g, '').trim());
    return typeof call?.name === 'string' ? { name: call.name, args: call.args || {} } : null;
  } catch { return null; }
}

/** Исполняет инструмент: шаг в дереве хода работы, найденное — источниками под шагом, текст — модели. */
async function useTool(turn, call, ctx) {
  const { mail } = ctx;
  const a = call.args;
  if (call.name === 'mail_search') {
    const bits = [a.from && `от «${a.from}»`, a.dateFrom && (a.dateTo && a.dateTo !== a.dateFrom ? `${human(a.dateFrom)} — ${human(a.dateTo)}` : human(a.dateFrom)), a.text && `«${a.text}»`].filter(Boolean);
    const s = step(turn, `Ищу в почте${bits.length ? ': ' + bits.join(' · ') : ''}`, 'comparing');
    const r = await api('/v1/w/mail/search', { from: a.from || '', text: a.text || '', dateFrom: a.dateFrom || '', dateTo: a.dateTo || '', limit: Math.min(+a.limit || 8, 10) });
    mail.remember?.(r.messages);
    s.sources = r.messages.map((m) => ({ kind: 'mail', m }));
    s.done(r.messages.length ? `Нашла ${r.messages.length} ${plural(r.messages.length, 'письмо', 'письма', 'писем')}${r.relaxed ? ` (${r.relaxed})` : ''}` : 'Ничего не нашлось');
    if (r.errors?.length) s.detail += ` · не ответил ${r.errors.map((e) => e.split(':')[0]).join(', ')}`;
    if (!r.messages.length) return `Писем не найдено${r.errors?.length ? `. Ошибки почтовых серверов: ${r.errors.join('; ')}` : ''}.`;
    return `${r.relaxed ? `Точных совпадений нет, поиск ослаблен: ${r.relaxed}.\n` : ''}` + r.messages.map((m) => `[[${m.id}]] ${fmtDate(m.date)} · От: ${m.fromName ? `${m.fromName} <${m.fromAddr}>` : m.fromAddr} · Тема: ${oneLine(m.subject)}\n${clip(oneLine(m.excerpt || m.snippet), 900)}`).join('\n\n');
  }
  if (call.name === 'mail_read') {
    const m = mail.messages.find((x) => x.id === +a.id);
    const s = step(turn, `Читаю письмо «${clip(oneLine(m?.subject) || 'без темы', 48)}»`, 'reading');
    const c = await loadContent(mail, +a.id);
    const text = plainText(c);
    s.done(`${Math.max(1, Math.round(text.length / 1000))} тыс. знаков`);
    return `[[${a.id}]]${m ? ` Тема: ${oneLine(m.subject)}\nОт: ${m.fromName ? `${m.fromName} <${m.fromAddr}>` : m.fromAddr}\nДата: ${fmtDate(m.date)}` : ''}${c.attachments?.length ? `\nВложения: ${c.attachments.map((x) => x.name).join(', ')}` : ''}\n\n${clip(text, 12000)}`;
  }
  if (call.name === 'web_search') {
    const s = step(turn, `Ищу в интернете: «${clip(String(a.query || ''), 60)}»`, 'comparing');
    const r = await api('/v1/w/web/search', { query: String(a.query || '') });
    s.sources = r.results.map((x) => ({ kind: 'web', ...x }));
    s.done(r.results.length ? `${r.results.length} ${plural(r.results.length, 'результат', 'результата', 'результатов')}` : 'Ничего не нашлось');
    return r.results.length ? r.results.map((x, i) => `${i + 1}. ${x.title}\n${x.url}\n${x.snippet}`).join('\n\n') : 'Ничего не найдено.';
  }
  if (call.name === 'web_read') {
    const s = step(turn, `Читаю страницу ${host(a.url)}`, 'reading');
    const r = await api('/v1/w/web/read', { url: String(a.url || '') });
    s.sources = [{ kind: 'web', title: r.title || host(r.url), url: r.url, snippet: '' }];
    s.done(`${Math.max(1, Math.round(r.text.length / 1000))} тыс. знаков`);
    return `${r.title}\n${r.url}\n\n${r.text}`;
  }
  return `Неизвестный инструмент «${call.name}». Доступны: mail_search, mail_read, web_search, web_read.`;
}

// MARK: - Ход работы

function step(turn, label, mood) {
  const s = { label, state: 'run', detail: '', sources: [] };
  turn.steps.push(s);
  if (mood) setMood(mood);
  emit();
  return Object.assign(s, {
    done(detail = '') { s.state = 'done'; if (detail) s.detail = detail; emit(); },
    fail(detail = '') { s.state = 'fail'; if (detail) s.detail = detail; emit(); },
  });
}
const pause = (ms) => new Promise((r) => setTimeout(r, REDUCED ? 0 : ms));
const MAX_TOOLS = 6;

async function run(question, ctx) {
  const turn = { q: question, steps: [], answer: '', error: '', started: Date.now(), ended: 0 };
  agent.turns.push(turn);
  agent.busy = true;
  const token = (agent.ctrl = {});
  const alive = () => agent.ctrl === token;
  emit();
  try {
    const { mail, list, current, title, accounts } = ctx;
    const multi = accounts.length > 1;
    const boxOf = (m) => accounts.find((a) => a.id === m.accountId)?.email || '';
    const system = `${await soul()}\n\n${TOOLS}\n\nСегодня ${new Date().toLocaleDateString('ru', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}.`;

    let s = step(turn, `Смотрю «${title}»`, 'reading');
    const shown = list.slice(0, 150);
    const unread = list.filter((m) => !m.seen).length;
    await pause(300);
    s.done(`${list.length} ${plural(list.length, 'письмо', 'письма', 'писем')}${unread ? `, непрочитанных ${unread}` : ''}${list.length > shown.length ? ` · беру последние ${shown.length}` : ''}`);
    if (!alive()) return;

    let letter = '';
    if (current) {
      s = step(turn, `Читаю письмо «${clip(oneLine(current.subject) || 'без темы', 48)}»`, 'reading');
      try {
        const c = await loadContent(mail, current.id);
        const text = plainText(c);
        const to = c.to?.length ? `\nКому: ${c.to.map((t) => t.name ? `${t.name} <${t.email}>` : t.email).join(', ')}` : '';
        const files = c.attachments?.length ? `\nВложения: ${c.attachments.map((x) => x.name).join(', ')}` : '';
        letter = `[[${current.id}]] Тема: ${oneLine(current.subject)}\nОт: ${current.fromName ? `${current.fromName} <${current.fromAddr}>` : current.fromAddr}${to}\nДата: ${fmtDate(current.date)}${files}\n\n${clip(text, 14000)}`;
        s.done(`${Math.max(1, Math.round(text.length / 1000))} тыс. знаков${c.attachments?.length ? ` · вложений ${c.attachments.length}` : ''}`);
      } catch {
        letter = `[[${current.id}]] Тема: ${oneLine(current.subject)}\nОт: ${current.fromAddr}\n\n${current.snippet || ''}`;
        s.fail('Текст не загрузился — смотрю только начало письма');
      }
      if (!alive()) return;
    }

    const index = shown.map((m) => `[[${m.id}]] ${fmtDate(m.date)} · ${m.seen ? '' : 'НЕ ПРОЧИТАНО · '}От: ${m.fromName ? `${m.fromName} <${m.fromAddr}>` : m.fromAddr}${multi ? ` · Ящик: ${boxOf(m)}` : ''} · Тема: ${clip(oneLine(m.subject), 140)} · ${clip(oneLine(m.snippet), 160)}`).join('\n');
    const history = agent.turns.slice(0, -1).filter((t) => t.answer).slice(-4).map((t) => `Пользователь: ${t.q}\nМира: ${clip(t.answer, 2500)}`).join('\n\n');
    let prompt = [
      `## Открытый раздел почты: «${title}» — ${list.length} писем${list.length > shown.length ? ` (ниже последние ${shown.length}; остальные — через mail_search)` : ''}\n${index || '(писем нет)'}`,
      letter && `## Открытое письмо (пользователь смотрит на него сейчас)\n${letter}`,
      history && `## Предыдущий разговор\n${history}`,
      `## Вопрос пользователя\n${question}`,
    ].filter(Boolean).join('\n\n');

    for (let round = 0; ; round++) {
      s = step(turn, round ? 'Обдумываю найденное' : 'Формулирую ответ', 'thinking');
      const reply = (await complete(system, prompt)).trim();
      if (!alive()) return;
      const call = round < MAX_TOOLS ? toolCall(reply) : null;
      if (!call) {
        turn.answer = reply.replace(/<tool>[\s\S]*?<\/tool>/gi, '').trim() || 'Не удалось сформулировать ответ.';
        s.done();
        break;
      }
      // Шаг «обдумываю» не нужен в дереве, если за ним сразу инструмент: его заменяет сам вызов.
      turn.steps.splice(turn.steps.indexOf(s), 1);
      let result;
      try { result = await useTool(turn, call, ctx); }
      catch (e) {
        const failed = turn.steps[turn.steps.length - 1];
        if (failed?.state === 'run') failed.fail(e.message);
        result = `Ошибка инструмента: ${e.message}`;
      }
      if (!alive()) return;
      prompt += `\n\n## Шаг ${round + 1}: вызов инструмента\n<tool>${JSON.stringify(call)}</tool>\n## Результат\n${clip(result, 30000)}`;
    }
    setMood('happy', 3200);
  } catch (e) {
    if (!alive()) return;
    turn.error = e.message || 'Не получилось ответить';
    turn.steps.filter((x) => x.state === 'run').forEach((x) => { x.state = 'fail'; });
    setMood('error', 3600);
  } finally {
    if (alive()) { turn.ended = Date.now(); agent.busy = false; agent.ctrl = null; emit(); }
  }
}

function stop() {
  const turn = agent.turns[agent.turns.length - 1];
  agent.ctrl = null;
  agent.busy = false;
  if (turn && !turn.ended) {
    turn.ended = Date.now();
    turn.stopped = true;
    turn.steps.filter((x) => x.state === 'run').forEach((x) => { x.state = 'fail'; x.detail = 'Остановлено'; });
  }
  setMood('idle');
}

const plural = (n, one, few, many) => {
  const a = n % 10, b = n % 100;
  return a === 1 && b !== 11 ? one : a >= 2 && a <= 4 && (b < 12 || b > 14) ? few : many;
};

// MARK: - BoardUI: Agent Thinking — сетка точек с волной, мерцающая подпись и секундомер

const DOTS_SEED = [0.55, 0.3, 0.15, 0.85, 0.55, 0.3, 1, 0.85, 0.55];
function waveOpacities(phase) {
  return Array.from({ length: 9 }, (_, i) => {
    const s = (((i % 3) + Math.floor(i / 3)) / 4) * 0.75;
    const lit = Math.max(0, 1 - ((phase - s + 1) % 1) / 0.3) ** 1.5;
    return 0.12 + 0.88 * lit;
  });
}

function Thinking({ label, since }) {
  const [dots, setDots] = useState(DOTS_SEED);
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    let phase = 0;
    const a = REDUCED ? 0 : setInterval(() => { phase = (phase + 1 / 8) % 1; setDots(waveOpacities(phase)); }, 80);
    const b = setInterval(() => setNow(Date.now()), 100);
    return () => { clearInterval(a); clearInterval(b); };
  }, []);
  return html`<div class="mira-thinking" role="status">
    <span class="mira-dots" aria-hidden="true">${dots.map((o) => html`<i style=${{ opacity: o }}></i>`)}</span>
    <span class="mira-shimmer">${label}</span>
    <span class="mira-timer">${Math.max(0, (now - since) / 1000).toFixed(1)}s</span>
  </div>`;
}

// MARK: - BoardUI: Composer Loader — переливающаяся полоса света бежит по кромке поля, пока агент работает

function ComposerLoader({ active, children }) {
  const ref = useRef(null);
  const [box, setBox] = useState({ w: 340, h: 46 });
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setBox({ w: Math.max(1, el.clientWidth), h: Math.max(1, el.clientHeight) }));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const rx = Math.min(14, box.h / 2); // = var(--radius-xl)
  const per = Math.max(1, 2 * (box.w + box.h) - 8 * rx + 2 * Math.PI * rx);
  const band = (120 / 360) * 100;
  const layer = (width, blur, opacity, len, back) => html`<rect x="0" y="0" width=${box.w} height=${box.h} rx=${rx} pathLength="100" fill="none"
    stroke="url(#mira-cl-g)" stroke-width=${width} stroke-linecap="round" stroke-dasharray=${`${len} ${100 - len}`}
    filter=${blur ? `url(#mira-cl-b${blur})` : null}
    style=${{ opacity, animationDelay: `${(((len - band + (back * 100) / per) * 4.5) / 100).toFixed(3)}s` }} />`;
  return html`<div class=${'mira-composer' + (active ? ' active' : '')}>
    <span ref=${ref} class="mira-cl" aria-hidden="true">
      <svg width="100%" height="100%" viewBox=${`0 0 ${box.w} ${box.h}`} preserveAspectRatio="none">
        <defs>
          <linearGradient id="mira-cl-g" x1="0" y1="0" x2="1" y2="0">
            <stop offset="0%" stop-color="#6d5cff" /><stop offset="30%" stop-color="#38bdf8" /><stop offset="50%" stop-color="#9a8cfb" />
            <stop offset="70%" stop-color="#e633a4" /><stop offset="100%" stop-color="#ff9f0a" />
          </linearGradient>
          ${[14, 6, 1].map((b) => html`<filter id=${'mira-cl-b' + b} x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation=${b === 1 ? 0.5 : b} /></filter>`)}
        </defs>
        ${layer(32, 14, 0.3, band * 0.9, 32)}${layer(8, 6, 0.8, band * 0.95, 10)}${layer(2.5, 1, 1, band, 0)}
      </svg>
    </span>
    <div class="mira-composer-in">${children}</div>
  </div>`;
}

// MARK: - Ответ: небольшой Markdown с метками писем [[id]]

function inline(text, ctx, key = '') {
  const out = [];
  const re = /\[\[(\d+)\]\]|\*\*([^*]+)\*\*|`([^`]+)`|\*([^*\s][^*]*)\*|\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g;
  let last = 0, m, i = 0;
  while ((m = re.exec(text))) {
    if (m.index > last) out.push(text.slice(last, m.index));
    const k = key + ':' + i++;
    if (m[1]) {
      const msg = ctx.mail.messages.find((x) => x.id === +m[1]);
      out.push(msg ? html`<button key=${k} class="mira-ref" title=${`${msg.fromName || msg.fromAddr} · ${relative(msg.date)}`} onClick=${() => ctx.onOpen(msg.id)}>
        <${Icon} name="mail" />${clip(oneLine(msg.subject) || 'без темы', 42)}</button>` : '');
    } else if (m[2]) out.push(html`<b key=${k}>${m[2]}</b>`);
    else if (m[3]) out.push(html`<code key=${k}>${m[3]}</code>`);
    else if (m[5]) out.push(html`<a key=${k} class="mira-link" href=${m[6]} target="_blank" rel="noopener noreferrer" title=${m[6]}>${m[5]}</a>`);
    else out.push(html`<i key=${k}>${m[4]}</i>`);
    last = re.lastIndex;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

function Answer({ text, ctx }) {
  const blocks = [];
  let list = null;
  text.split('\n').forEach((line, n) => {
    const item = line.match(/^\s*(?:[-*•]|(\d+)[.)])\s+(.*)$/);
    if (item) {
      if (!list || list.ordered !== !!item[1]) { list = { ordered: !!item[1], items: [] }; blocks.push(list); }
      list.items.push(inline(item[2], ctx, 'l' + n));
      return;
    }
    list = null;
    const head = line.match(/^#{1,6}\s+(.*)$/);
    if (head) blocks.push(html`<h4>${inline(head[1], ctx, 'h' + n)}</h4>`);
    else if (line.trim() === '---') blocks.push(html`<hr />`);
    else if (line.trim()) blocks.push(html`<p>${inline(line, ctx, 'p' + n)}</p>`);
  });
  return html`<div class="mira-answer">${blocks.map((b) => (b.items ? (b.ordered ? html`<ol>${b.items.map((x) => html`<li>${x}</li>`)}</ol>` : html`<ul>${b.items.map((x) => html`<li>${x}</li>`)}</ul>`) : b))}</div>`;
}

// MARK: - Блок «Агент Мира»

const BRANCH = 'M0.5 0 V8 Q0.5 14 6.5 14 H11.5';

/** BoardUI Task List / Agent Progress: шаги дорисовываются деревом, каждый проявляется из размытия;
 *  под шагом поиска — найденное (BoardUI Web Search): письма открываются в почте, страницы — в новой вкладке. */
function Steps({ turn, ctx }) {
  const steps = turn.steps.filter((s) => s.state !== 'run');
  if (!steps.length) return null;
  return html`<ol class="mira-steps">${steps.map((s, i) => html`<li key=${i} class=${'mira-step ' + s.state}>
    <span class="mira-guide" aria-hidden="true"><svg width="12" height="15" viewBox="0 0 12 15" fill="none"><path d=${BRANCH} pathLength="1" /></svg>
      ${i < steps.length - 1 ? html`<i></i>` : null}</span>
    <span class="mira-step-ico">${s.state === 'done' ? html`<${Icon} name="check" />` : html`<${Icon} name="x" />`}</span>
    <span class="mira-step-text"><span>${s.label}</span>${s.detail ? html`<span class="mira-step-detail">${s.detail}</span>` : null}
      <${Sources} items=${s.sources || []} ctx=${ctx} /></span>
  </li>`)}</ol>`;
}

function Sources({ items, ctx }) {
  if (!items.length) return null;
  return html`<div class="mira-sources">${items.map((x, i) => x.kind === 'mail'
    ? html`<button key=${'m' + x.m.id} class="mira-source" style=${{ animationDelay: i * 70 + 'ms' }} onClick=${() => ctx.onOpen(x.m.id)}>
        <span class="mira-source-av">${initials(x.m.fromName || x.m.fromAddr)}</span>
        <span class="mira-source-text"><span class="ellipsis">${oneLine(x.m.subject) || 'Без темы'}</span><span class="mira-source-meta ellipsis">${x.m.fromName || x.m.fromAddr} · ${new Date(x.m.date).toLocaleDateString('ru', { day: 'numeric', month: 'short', year: 'numeric' })}</span></span>
      </button>`
    : html`<a key=${'w' + x.url} class="mira-source" href=${x.url} target="_blank" rel="noopener noreferrer" style=${{ animationDelay: i * 70 + 'ms' }} title=${x.snippet || x.url}>
        <span class="mira-source-av web">${host(x.url).slice(0, 1).toUpperCase()}</span>
        <span class="mira-source-text"><span class="ellipsis">${x.title || host(x.url)}</span><span class="mira-source-meta ellipsis">${host(x.url)}</span></span>
      </a>`)}</div>`;
}

function Turn({ turn, ctx, last }) {
  const secs = turn.ended ? ((turn.ended - turn.started) / 1000).toFixed(1) : '';
  return html`<div class="mira-turn">
    <div class="mira-q">${turn.q}</div>
    <div class="mira-a">
      <details class="mira-run" open=${!turn.answer || last ? true : undefined}>
        <summary><${Icon} name="list-checks" /> ${turn.ended ? `Ход работы · ${turn.steps.length} ${plural(turn.steps.length, 'шаг', 'шага', 'шагов')} · ${secs}s` : 'Мира работает'}</summary>
        <${Steps} turn=${turn} ctx=${ctx} />
      </details>
      ${!turn.ended ? html`<${Thinking} label=${turn.steps.find((x) => x.state === 'run')?.label || 'Думаю'} since=${turn.started} />` : null}
      ${turn.answer ? html`<${Answer} text=${turn.answer} ctx=${ctx} />` : null}
      ${turn.error ? html`<div class="mira-error"><${Icon} name="triangle-alert" /> ${turn.error}</div>` : null}
      ${turn.stopped ? html`<div class="mira-step-detail">Остановлено</div>` : null}
      ${turn.answer ? html`<div class="mira-actions"><button class="icon-btn" title="Скопировать ответ" onClick=${() => navigator.clipboard?.writeText(turn.answer)}><${Icon} name="copy" /></button></div>` : null}
    </div>
  </div>`;
}

const SUGGEST = {
  letter: [['file-text', 'Кратко перескажи письмо'], ['clock', 'Что от меня хотят и к какому сроку?'], ['reply', 'Набросай вежливый ответ'], ['search', 'Есть ли связанные письма?']],
  box: [['sparkles', 'Что важного во входящих?'], ['reply', 'Какие письма ждут моего ответа?'], ['list-filter', 'Сгруппируй письма по темам'], ['clock', 'Что пришло за последние сутки?']],
};

/** Выезжающая справа колонка «Агент Мира»: пустой разговор — Мира, вопрос и подсказки внизу, над полем ввода. */
function Panel({ ctx, onClose }) {
  const a = useAgent();
  const [text, setText] = useState('');
  const scroller = useRef(null);
  const input = useRef(null);
  const scope = ctx.current ? 'letter' : 'box';
  const last = a.turns[a.turns.length - 1];
  const model = defaultModel();
  useEffect(() => { input.current?.focus(); }, []);
  useEffect(() => { const el = scroller.current; if (el) el.scrollTop = el.scrollHeight; }, [a.turns.length, last?.steps.length, last?.steps.at(-1)?.sources.length, last?.answer, last?.error]);
  const send = (q) => {
    q = (q ?? text).trim();
    if (!q || a.busy) return;
    setText('');
    if (input.current) input.current.style.height = '';
    run(q, ctx);
  };
  const resize = (el) => { el.style.height = 'auto'; el.style.height = Math.min(160, el.scrollHeight) + 'px'; };
  const subject = ctx.current ? oneLine(ctx.current.subject) || 'Без темы' : '';

  // Ширину колонки тянут за левую кромку: письмо сжимается, ширина запоминается.
  const [width, setWidth] = useState(() => { try { return +localStorage.getItem('saturn.mira.width') || 380; } catch { return 380; } });
  const side = useRef(null);
  const drag = (e) => {
    if (e.button !== 0) return;
    e.preventDefault();
    const host = side.current?.parentElement?.getBoundingClientRect();
    const startX = e.clientX, startW = width;
    const max = () => Math.max(320, (host?.width || innerWidth) - 360 - 320);
    let w = startW;
    const move = (ev) => { w = Math.round(Math.min(max(), Math.max(320, startW + startX - ev.clientX))); setWidth(w); };
    const up = () => { removeEventListener('pointermove', move); removeEventListener('pointerup', up); document.body.classList.remove('mira-resizing'); try { localStorage.setItem('saturn.mira.width', String(w)); } catch { /* приватное окно */ } };
    document.body.classList.add('mira-resizing');
    addEventListener('pointermove', move);
    addEventListener('pointerup', up);
  };
  const nudge = (e) => {
    const d = e.key === 'ArrowLeft' ? 24 : e.key === 'ArrowRight' ? -24 : 0;
    if (!d) return;
    e.preventDefault();
    const w = Math.max(320, Math.min(1200, width + d)); setWidth(w);
    try { localStorage.setItem('saturn.mira.width', String(w)); } catch { /* приватное окно */ }
  };

  return html`<aside ref=${side} class="mira-side" style=${{ '--mira-w': width + 'px' }} aria-label="Агент Мира">
    <div class="mira-resize" role="separator" aria-orientation="vertical" aria-label="Ширина агента" tabindex="0" title="Потяните, чтобы изменить ширину"
      onPointerDown=${drag} onDblClick=${() => { setWidth(380); try { localStorage.removeItem('saturn.mira.width'); } catch { /* */ } }} onKeyDown=${nudge}></div>
    <header class="mira-head">
      <span class="mira-head-title">Агент Мира</span>
      <span class="grow"></span>
      ${a.turns.length ? html`<button class="icon-btn" title="Новый разговор" disabled=${a.busy} onClick=${() => { a.turns = []; emit(); }}><${Icon} name="plus" /></button>` : null}
      <button class="icon-btn" title="Закрыть" onClick=${onClose}><${Icon} name="x" /></button>
    </header>
    <div class="mira-scroll" ref=${scroller}>
      ${!a.turns.length ? html`<div class="mira-hello">
        <${Mira} mood=${a.mood} size=${52} />
        <div class="mira-hello-title">${ctx.current ? 'Разобрать это письмо?' : 'Чем помочь с почтой?'}</div>
        ${hasModel() ? html`<div class="mira-suggest">${SUGGEST[scope].map(([icon, s]) => html`<button class="mira-suggest-row" onClick=${() => send(s)}><${Icon} name=${icon} /><span>${s}</span></button>`)}</div>`
          : html`<div class="mira-error"><${Icon} name="triangle-alert" /> Мире нужна модель ИИ. <button class="btn small" onClick=${() => open({ type: 'apps' })}>Подключить в «Приложениях»</button></div>`}
      </div>` : html`<div class="mira-turns">${a.turns.map((t, i) => html`<${Turn} key=${i} turn=${t} ctx=${ctx} last=${i === a.turns.length - 1} />`)}</div>`}
    </div>
    <div class="mira-foot">
      <${ComposerLoader} active=${a.busy}>
        <textarea ref=${input} rows="2" class="mira-input" placeholder=${ctx.current ? 'Спросите Миру о письме…' : 'Спросите Миру о почте…'} value=${text}
          onInput=${(e) => { setText(e.target.value); resize(e.target); }}
          onKeyDown=${(e) => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); send(); } if (e.key === 'Escape') onClose(); }}></textarea>
        <div class="mira-composer-bar">
          <span class="mira-scope" title=${ctx.current ? `Мира видит письмо «${subject}»` : `Мира видит «${ctx.title}»`}>
            <${Icon} name=${ctx.current ? 'mail-open' : 'inbox'} /><span class="ellipsis">${ctx.current ? clip(subject, 28) : `${ctx.title} · ${ctx.list.length}`}</span></span>
          <span class="grow"></span>
          ${model ? html`<span class="mira-model ellipsis">${modelTitle(model)}</span>` : null}
          ${a.busy ? html`<button class="mira-send stop" title="Остановить" onClick=${stop}><span></span></button>`
            : html`<button class="mira-send" title="Спросить" disabled=${!text.trim()} onClick=${() => send()}><${Icon} name="arrow-up" /></button>`}
        </div>
      <//>
    </div>
  </aside>`;
}

// MARK: - Мира в углу почты

const IDLE_ACTS = ['hop', 'wiggle', 'joy', 'hop'];

/** Свёрнутая Мира в углу почты и раскрывающийся по клику блок «Агент Мира».
 *  `ctx`: { mail, list, current, title, accounts, onOpen(id) } — что сейчас видно в почте. */
export function MiraDock({ ctx }) {
  const a = useAgent();
  const [hover, setHover] = useState(false);
  const [act, setAct] = useState({ name: null, key: 0 });
  const unread = ctx.mail.unread();
  const seenUnread = useRef(unread);
  const seenLetter = useRef(ctx.current?.id);

  // Живёт своей жизнью: время от времени подпрыгивает, покачивается или довольно щурится.
  useEffect(() => {
    if (REDUCED || a.open) return;
    let t;
    const next = () => { t = setTimeout(() => { setAct((x) => ({ name: IDLE_ACTS[Math.floor(Math.random() * IDLE_ACTS.length)], key: x.key + 1 })); next(); }, 9000 + Math.random() * 9000); };
    next();
    return () => clearTimeout(t);
  }, [a.open]);
  // Пришли новые письма — радостно подпрыгивает; открыли письмо — пробегает его глазами.
  useEffect(() => {
    if (unread > seenUnread.current) setAct((x) => ({ name: 'hop', key: x.key + 1 }));
    seenUnread.current = unread;
  }, [unread]);
  useEffect(() => {
    const id = ctx.current?.id;
    if (id && id !== seenLetter.current && !a.busy && a.mood === 'idle') setMood('reading', 1300);
    seenLetter.current = id;
  }, [ctx.current?.id]);

  const toggle = (v) => { agent.open = v; emit(); };
  if (a.open) return html`<${Panel} ctx=${ctx} onClose=${() => toggle(false)} />`;
  return html`<button class=${'mira-dock' + (a.busy ? ' busy' : '')} title="Агент Мира" aria-label="Открыть агента Миру"
      onClick=${() => toggle(true)} onPointerEnter=${() => setHover(true)} onPointerLeave=${() => setHover(false)}>
    <span class="mira-bubble">${a.busy ? 'Работаю над ответом…' : ctx.current ? 'Разобрать письмо?' : 'Спросите о почте'}</span>
    <${Mira} mood=${a.mood} size=${60} act=${act.name} actKey=${act.key} hover=${hover} />
    <span class="mira-shadow" aria-hidden="true"></span>
  </button>`;
}
