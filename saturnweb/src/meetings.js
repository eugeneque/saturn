// Записи встреч в браузере — аналог Meetings/ в macOS. Две дорожки: микрофон («Я») и звук вкладки или окна
// со встречей («Собеседники», через «Поделиться экраном» со звуком). Расшифровка — Whisper в OpenAI по ключу
// подключённой модели; без него — живое распознавание речи браузера (Chrome) по микрофону.
// Саммари и «Спросить о встрече» пишет подключённая модель. Запись появляется в разделе «Встречи» (meetingsview.js);
// её страница живёт в служебном пространстве «Встречи», которое сайдбар не показывает.
import { useEffect, useState } from '../vendor/preact-htm.js';
import { complete, hasModel } from './ai.js';
import { api, upload, uid } from './api.js';
import { blocks as parseBlocks, toJson } from './blocks.js';
import { calendars } from './calendar/center.js';
import { addEventSheet } from './calendar/sheets.js';
import { parse as parseDate } from './dates.js';
import * as S from './store.js';
import { html, Icon, Spinner, toast } from './ui.js';
import { open } from './workspace.js';

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const stamp = (t) => { const s = Math.floor(t); return s >= 3600 ? `${Math.floor(s / 3600)}:${String(Math.floor(s / 60) % 60).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}` : `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };
const header = (text, level) => ({ type: 'header', data: { text, level } });
const para = (text) => ({ type: 'paragraph', data: { text } });
const list = (items, checklist = false) => ({ type: 'list', data: { style: checklist ? 'checklist' : 'unordered', meta: {}, items: items.map((c) => ({ content: c, meta: checklist ? { checked: false } : {}, items: [] })) } });

export const meetingOf = (pageId) => S.db.meetings.find((m) => m.pageId === pageId);
/** Страницы записей не показываются в дереве пространств — у них свой раздел. */
export const isMeetingPage = (pageId) => S.db.meetings.some((m) => m.pageId === pageId);

// MARK: - Запись

export const recorder = {
  phase: 'idle', // idle | recording | processing
  started: 0,
  note: '',
  tracks: [],
  speech: null,
  phrases: [],
};
const listeners = new Set();
const emit = () => listeners.forEach((fn) => fn({}));
export function useRecorder() {
  const [, set] = useState(0);
  useEffect(() => { listeners.add(set); return () => listeners.delete(set); }, []);
  return recorder;
}

function recordStream(stream, speaker) {
  const type = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4'].find((t) => MediaRecorder.isTypeSupported(t)) || '';
  const rec = new MediaRecorder(new MediaStream(stream.getAudioTracks()), type ? { mimeType: type, audioBitsPerSecond: 32000 } : {});
  const chunks = [];
  rec.ondataavailable = (e) => e.data.size && chunks.push(e.data);
  rec.start(1000);
  return { speaker, rec, stream, chunks, type: rec.mimeType || 'audio/webm' };
}

export async function startRecording({ withTab = true } = {}) {
  if (recorder.phase !== 'idle') return;
  let mic;
  try { mic = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } }); }
  catch { return toast('Нет доступа к микрофону — разрешите его в настройках сайта', true); }
  recorder.tracks = [recordStream(mic, 'me')];
  if (withTab) {
    try {
      const display = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: true, systemAudio: 'include' });
      display.getVideoTracks().forEach((t) => t.stop());
      if (display.getAudioTracks().length) {
        recorder.tracks.push(recordStream(display, 'others'));
        display.getAudioTracks()[0].addEventListener('ended', () => recorder.phase === 'recording' && stopRecording());
      } else toast('Звук вкладки не выбран — пишу только микрофон');
    } catch { /* человек отказался делиться — пишем только микрофон */ }
  }
  recorder.phrases = [];
  recorder.started = Date.now();
  recorder.phase = 'recording';
  // Живое распознавание — запасной путь, если расшифровать на сервере не получится.
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (SR) {
    const sr = new SR();
    sr.lang = 'ru-RU'; sr.continuous = true; sr.interimResults = false;
    sr.onresult = (e) => {
      for (let i = e.resultIndex; i < e.results.length; i++) if (e.results[i].isFinal) {
        const text = e.results[i][0].transcript.trim();
        if (text) recorder.phrases.push({ start: (Date.now() - recorder.started) / 1000, speaker: 'me', text });
      }
    };
    sr.onend = () => { if (recorder.phase === 'recording') try { sr.start(); } catch { /* уже идёт */ } };
    try { sr.start(); recorder.speech = sr; } catch { /* без живой расшифровки */ }
  }
  emit();
}

export async function stopRecording() {
  if (recorder.phase !== 'recording') return;
  recorder.phase = 'processing';
  recorder.note = 'Сохраняю запись…';
  emit();
  const ended = Date.now();
  try { recorder.speech?.stop(); } catch { /* уже */ }
  await Promise.all(recorder.tracks.map((t) => new Promise((r) => { t.rec.onstop = r; t.rec.stop(); t.stream.getTracks().forEach((x) => x.stop()); })));
  try {
    await process(recorder.tracks, recorder.started, ended, recorder.phrases);
  } catch (e) {
    toast(e.message, true);
  }
  recorder.phase = 'idle';
  recorder.note = '';
  recorder.tracks = [];
  emit();
}

async function process(tracks, started, ended, live) {
  const audio = [];
  let phrases = [];
  let note = null;
  const canServer = S.db.models.some((m) => m.provider === 'openai');
  for (const t of tracks) {
    const blob = new Blob(t.chunks, { type: t.type });
    const name = t.speaker === 'me' ? 'me.webm' : 'others.webm';
    try { const f = await upload(new File([blob], name, { type: t.type })); audio.push({ speaker: t.speaker, url: f.url, name }); } catch (e) { note = `Аудио не сохранилось: ${e.message}`; }
    if (canServer && blob.size < 25 * 1024 * 1024) {
      recorder.note = 'Расшифровываю…'; emit();
      try {
        const r = await api('/v1/w/ai/transcribe?lang=ru', blob);
        phrases.push(...r.segments.map((s) => ({ start: s.start, speaker: t.speaker, text: s.text.trim() })).filter((p) => p.text));
      } catch (e) { note = `Расшифровка на сервере не удалась: ${e.message}`; }
    }
  }
  if (!phrases.length && live.length) { phrases = live; note = note || 'Расшифровано браузером по микрофону: реплики собеседников могли не попасть.'; }
  else if (!phrases.length && !canServer) note = 'Для расшифровки подключите OpenAI в «Приложениях» (или откройте Saturn в Chrome — он распознаёт речь сам).';
  phrases.sort((a, b) => a.start - b.start);

  const now = new Date(started);
  const event = calendars.events.find((e) => !e.allDay && e.start <= started + 10 * 60_000 && e.end >= started);
  const meta = { service: event?.link ? new URL(event.link).hostname.replace(/^www\./, '') : 'Встреча', started, ended, calendarTitle: event?.title || null, attendees: event?.attendees || [] };
  const space = S.db.spaces.find((s) => s.name === 'Встречи')?.id || S.createSpace('Встречи', '🎙️');
  const when = now.toLocaleString('ru', { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' });
  const minutes = Math.max(1, Math.round((ended - started) / 60000));
  let info = `<b>${esc(meta.service)}</b> · ${when} · ${minutes} мин`;
  if (meta.attendees.length) info += `<br>Участники: ${esc(meta.attendees.join(', '))}`;
  const analyze = phrases.length && S.setting('ai.meetings') !== '0' && hasModel();
  const pending = !phrases.length ? 'Нечего пересказывать.' : analyze ? 'Пишу саммари…'
    : hasModel() ? 'Анализ встреч моделью выключен в Настройках → «Автоматизация и ИИ».' : 'Саммари пишет подключённая модель — подключите её в «Приложениях».';
  const content = [para(info), header('Саммари', 2), para(`<i>${pending}</i>`), header('Расшифровка', 2), ...transcriptBlocks(phrases, note, audio)];
  const pageId = S.createPage(space, null, meta.calendarTitle || `${meta.service} · ${when}`, toJson(content));
  S.savePage(pageId, { icon: '🎙️' });
  const id = uid();
  await S.put('meeting', { id, pageId, ...meta, phrases, audio, summary: null });
  await S.flushPages();
  open({ type: 'meetings', id: pageId });
  if (analyze) summarize(id).catch((e) => toast(`Саммари не получилось: ${e.message}`, true));
}

function transcriptBlocks(phrases, note, audio) {
  const out = [];
  if (note) out.push(para(`<i>${esc(note)}</i>`));
  const turns = [];
  for (const p of phrases) {
    const last = turns.at(-1);
    if (last && last.speaker === p.speaker) last.text += ' ' + p.text; else turns.push({ ...p });
  }
  for (const t of turns) out.push(para(`<b>${t.speaker === 'me' ? 'Я' : 'Собеседники'}</b> <code class="inline-code">${stamp(t.start)}</code> ${esc(t.text)}`));
  out.push({ type: 'delimiter', data: {} });
  for (const a of audio) out.push({ type: 'media', data: { kind: 'audio', file: a.url.split('/').pop(), name: a.speaker === 'me' ? 'Я — микрофон' : 'Собеседники — звук встречи', size: 0, url: '', caption: '' } });
  return out;
}

const lines = (phrases) => phrases.map((p) => `[${stamp(p.start)}] ${p.speaker === 'me' ? 'Я' : 'Собеседники'}: ${p.text}`);
const NOTE = 'Расшифровка сделана автоматически, возможны ошибки распознавания — исправляй их по смыслу. «Я» — автор записи, «Собеседники» — все остальные вместе.';
function people(attendees) {
  const me = 'автор записи («Я»)';
  return attendees.length ? `Участники: ${me}; ${attendees.join(', ')}.` : `Участники: ${me}; остальных называй так, как к ним обращаются в разговоре, иначе — «Собеседник».`;
}

/** Саммари: суть, решения, задачи (попадут в задачи дашборда), открытые вопросы, даты, темы. */
export async function summarize(meetingId) {
  const m = S.db.meetings.find((x) => x.id === meetingId);
  if (!m) return;
  const text = await complete(
    `Ты ведёшь протокол рабочей встречи на русском. ${NOTE} ${people(m.attendees || [])} Ответь только JSON: ` +
    '{"title": "3–6 слов", "summary": "суть в 3–4 предложениях", "decisions": ["…"], "tasks": [{"who": "…", "what": "…", "due": "…"}], ' +
    '"questions": ["…"], "dates": [{"when": "…", "what": "…"}], "topics": [{"time": "м:сс", "title": "…"}]}. ' +
    'Решения — только то, о чём явно договорились. Задачи — только явные обещания и поручения: who — «Я», имя участника или «Собеседник»; ' +
    'what — с глагола, 3–12 слов; due — срок как сказано или «без срока». Вопросы — только оставленные открытыми. Даты — только явно названные ' +
    'дни и сроки, о которых договорились: when — как сказано («в пятницу в 15:00»), what — 3–10 слов. Темы — с таймкодом начала. Ничего не выдумывай.',
    lines(m.phrases).join('\n').slice(0, 300_000));
  const s = JSON.parse(text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1));
  const day = new Date(m.started);
  s.dates = (s.dates || []).map((a) => { const d = parseDate(a.when, day); return { ...a, date: d ? +d.start : null, hasTime: !!d?.hasTime }; });
  await S.put('meeting', { ...m, summary: s });
  const blocks = [para(esc(s.summary || ''))];
  if (s.decisions?.length) blocks.push(header('Решения', 3), list(s.decisions.map(esc)));
  if (s.tasks?.length) blocks.push(header('Задачи', 3), list(s.tasks.map((t) => `<b>${esc(t.who)}</b> — ${esc(t.what)}${!t.due || /без срока/i.test(t.due) ? '' : ` · <i>${esc(t.due)}</i>`}`), true));
  const dated = s.dates.filter((a) => a.date);
  if (dated.length) blocks.push(header('Даты и сроки', 3), list(dated.map((a) => {
    const d = new Date(a.date);
    return `<b>${d.toLocaleDateString('ru', { day: 'numeric', month: 'long' })}${a.hasTime ? ' в ' + d.toLocaleTimeString('ru', { hour: '2-digit', minute: '2-digit' }) : ''}</b> — ${esc(a.what)}`;
  })));
  if (s.questions?.length) blocks.push(header('Возможно, остались открытыми', 3), list(s.questions.map(esc)));
  if (s.topics?.length) blocks.push(header('Темы', 3), list(s.topics.map((t) => `<code class="inline-code">${esc(t.time)}</code> ${esc(t.title)}`)));
  await replaceSection(m.pageId, 'Саммари', blocks);
  if (s.title && !m.calendarTitle) S.savePage(m.pageId, { title: s.title });
  await S.flushPages();
}

/** Заменяет содержимое раздела «## title» до следующего заголовка второго уровня. */
async function replaceSection(pageId, title, fresh) {
  await S.flushPages();
  const doc = await S.loadPage(pageId);
  const list = parseBlocks(doc.content);
  const isH2 = (b, t) => b.type === 'header' && b.data?.level === 2 && (t == null || b.data.text === t);
  const at = list.findIndex((b) => isH2(b, title));
  if (at < 0) return;
  let end = list.findIndex((b, i) => i > at && isH2(b));
  if (end < 0) end = list.length;
  list.splice(at + 1, end - at - 1, ...fresh);
  S.savePage(pageId, { content: toJson(list) });
  await S.flushPages();
}

/** Вопрос о встрече: модели — суть и расшифровка целиком (облачным моделям она помещается). */
export async function ask(question, pageId) {
  const m = meetingOf(pageId);
  if (!m) throw new Error('Запись встречи не найдена');
  const context = (m.summary ? `Суть встречи: ${m.summary.summary}\n\n` : '') + lines(m.phrases).join('\n').slice(0, 200_000);
  return complete(`Ты отвечаешь на вопросы о прошедшей встрече по её расшифровке, на русском, коротко и по делу. ${NOTE} ${people(m.attendees || [])} ` +
    'Отвечай только по расшифровке и указывай таймкоды; если ответа в ней нет — так и скажи.', `${context}\n\nВопрос: ${question}`);
}

/** Вопрос и ответ — в раздел «Вопросы к встрече» перед расшифровкой. */
async function keep(question, answer, pageId) {
  await S.flushPages();
  const doc = await S.loadPage(pageId);
  const list = parseBlocks(doc.content);
  const h2 = (b, t) => b.type === 'header' && b.data?.text === t;
  const fresh = !list.some((b) => h2(b, 'Вопросы к встрече'));
  let at = list.findIndex((b) => h2(b, 'Расшифровка'));
  if (at < 0) at = list.length;
  list.splice(at, 0, ...(fresh ? [header('Вопросы к встрече', 2)] : []), para(`<b>${esc(question)}</b>`), para(esc(answer)));
  S.savePage(pageId, { content: toJson(list) });
  await S.flushPages();
}

// MARK: - Виды

export function MeetingAskBar({ pageId, onAdded }) {
  const [q, setQ] = useState('');
  const [asked, setAsked] = useState('');
  const [answer, setAnswer] = useState(null);
  const [thinking, setThinking] = useState(false);
  const submit = async (e) => {
    e.preventDefault();
    const question = q.trim();
    if (!question || thinking) return;
    setAsked(question); setQ(''); setAnswer(null); setThinking(true);
    try { setAnswer(await ask(question, pageId)); } catch (err) { setAnswer(err.message); }
    setThinking(false);
  };
  return html`<form class="floating" style="left:50%;bottom:16px;transform:translateX(-50%);width:min(640px,calc(100% - 48px));padding:10px 14px" onSubmit=${submit}>
    ${thinking || answer != null ? html`<div style="margin-bottom:10px"><div style="font-weight:600;font-size:12.5px">${asked}</div>
      ${answer != null ? html`<div style="white-space:pre-wrap;margin-top:6px;max-height:240px;overflow:auto">${answer}</div>
        <div class="row" style="gap:14px;margin-top:6px"><button type="button" class="link-btn" onClick=${async () => { await keep(asked, answer, pageId); setAnswer(null); onAdded?.(); }}>Добавить на страницу</button>
        <button type="button" class="link-btn" onClick=${() => setAnswer(null)}>Закрыть</button></div>`
        : html`<div class="row muted" style="margin-top:6px"><${Spinner} /> Ищу в расшифровке…</div>`}</div>` : null}
    <div class="row"><${Icon} name="sparkles" style=${{ color: 'var(--muted)' }} />
      <input style="flex:1;border:0;outline:0;background:none;font-size:13px" placeholder="Спросить о встрече: что решили по…, кто обещал…" value=${q} onInput=${(e) => setQ(e.target.value)} disabled=${thinking} /></div>
  </form>`;
}

/** Даты, о которых договорились на встрече: каждую можно внести в календарь. */
export function MeetingDatesBar({ pageId }) {
  const [hidden, setHidden] = useState(false);
  const m = meetingOf(pageId);
  if (hidden || S.setting('ai.meetingDates') === '0' || !m?.summary) return null;
  const items = (m.summary.dates || []).filter((a) => a.date).filter((a) => {
    const st = calendars.status({ start: new Date(a.date), end: null, hasTime: !!a.hasTime }, pageId).state;
    return st !== 'linked' && st !== 'past';
  });
  if (!items.length) return null;
  const draft = (a) => {
    const d = new Date(a.date);
    const todos = (m.summary.tasks || []).filter((t) => { const due = parseDate(t.due || '', d); return due && due.start.toDateString() === d.toDateString(); }).map((t) => `${t.who} — ${t.what}`);
    return { title: a.what[0].toUpperCase() + a.what.slice(1), start: a.date, end: null, hasTime: !!a.hasTime, context: `${a.when}: ${a.what}`, page: pageId, todos };
  };
  return html`<div class="floating" style="top:12px;right:18px;width:290px;padding:12px">
    <div class="row"><${Icon} name="calendar-plus" style=${{ color: 'var(--muted)' }} /><b class="grow" style="font-size:12.5px">Даты из встречи</b>
      <button class="icon-btn" style="width:18px;height:18px" onClick=${() => setHidden(true)} title="Скрыть"><${Icon} name="x" /></button></div>
    ${items.map((a) => { const d = new Date(a.date); return html`<div class="row" style="margin-top:8px;align-items:flex-start">
      <div class="grow"><div class="muted small">${d.toLocaleDateString('ru', { weekday: 'short', day: 'numeric', month: 'short' })}${a.hasTime ? ', ' + d.toLocaleTimeString('ru', { hour: '2-digit', minute: '2-digit' }) : ''}</div>
        <div style="font-size:12.5px">${a.what}</div></div>
      <button class="btn small" onClick=${() => addEventSheet(draft(a))}>В календарь</button></div>`; })}
  </div>`;
}

/** Кнопка записи в сайдбаре: «Записать встречу» / таймер и «Стоп». */
export function MeetingControl() {
  const r = useRecorder();
  const [, tick] = useState(0);
  useEffect(() => { if (r.phase !== 'recording') return; const t = setInterval(() => tick((x) => x + 1), 1000); return () => clearInterval(t); }, [r.phase]);
  if (S.setting('meetings.offer') === '0' && r.phase === 'idle') return null;
  if (r.phase === 'recording') return html`<button class="side-row" style="color:var(--danger)" onClick=${stopRecording}>
    <span class="ico"><span style="width:9px;height:9px;border-radius:50%;background:var(--danger)" class="pulse"></span></span>
    <span class="grow">Идёт запись · ${stamp((Date.now() - r.started) / 1000)}</span><span class="badge">Стоп</span></button>`;
  if (r.phase === 'processing') return html`<div class="side-row"><span class="ico"><${Spinner} /></span>${r.note}</div>`;
  return html`<button class="side-row" onClick=${() => startRecording()} title="Микрофон и звук вкладки со встречей"><span class="ico"><${Icon} name="mic" /></span>Записать встречу</button>`;
}
