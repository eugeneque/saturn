// Записи встреч в браузере — аналог Meetings/ в macOS. Две дорожки: микрофон («Я») и звук вкладки или окна
// со встречей («Собеседники», через «Поделиться экраном» со звуком). Расшифровка — на сервере тем же whisper.cpp
// (large-v3-turbo + Silero VAD), что и в macOS: saturnadmin/src/transcribe.ts.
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
import { alertBox, confirmBox, html, Icon, Spinner, toast } from './ui.js';
import { open } from './workspace.js';

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const stamp = (t) => { const s = Math.floor(t); return s >= 3600 ? `${Math.floor(s / 3600)}:${String(Math.floor(s / 60) % 60).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}` : `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };
const header = (text, level) => ({ type: 'header', data: { text, level } });
const para = (text) => ({ type: 'paragraph', data: { text } });
const list = (items, checklist = false) => ({ type: 'list', data: { style: checklist ? 'checklist' : 'unordered', meta: {}, items: items.map((c) => ({ content: c, meta: checklist ? { checked: false } : {}, items: [] })) } });

export const meetingOf = (pageId) => S.db.meetings.find((m) => m.pageId === pageId);
/** Пока запись лежит в личном пространстве записей, в дереве её нет — она в разделе «Записи». Перенесённая — обычная страница. */
export const isMeetingPage = (pageId) => {
  const p = S.page(pageId);
  if (!p || !S.db.meetings.some((m) => m.pageId === pageId)) return false;
  return p.spaceId === S.setting('meetings.space') || S.isMeetingsSpace(S.space(p.spaceId));
};
/** Запись встречи без обсуждения: комментарии включаются, когда её упомянули или перенесли. */
export const commentsLocked = (pageId) => { const m = meetingOf(pageId); return !!m && !m.commentable; };
const isTeam = (sp) => !!sp && (sp.shared || S.spaceType(sp) === 'team');

/** Перенос страницы: запись встречи в общее пространство — только после предупреждения; перенесённую можно комментировать. */
export async function movePageChecked(id, spaceId, folderId = null) {
  const m = meetingOf(id), sp = S.space(spaceId);
  if (m && spaceId !== S.page(id)?.spaceId) {
    if (isTeam(sp) && !await confirmBox(`Перенести запись в «${sp.name}»?`,
      'Запись станет общедоступной в этом пространстве: все его участники получат доступ к саммари, расшифровке и аудио и смогут её комментировать.',
      { ok: 'Перенести', danger: false })) return false;
    if (!m.commentable) await S.put('meeting', { ...m, commentable: true });
  }
  S.movePage(id, spaceId, folderId);
  return true;
}

/**
 * Свою запись встречи упомянули на странице. В общем пространстве — сначала предупреждение: запись станет
 * доступна его участникам; согласились — доступ открывается и запись можно комментировать. В личном — только
 * включаются комментарии. Отказ не убирает ссылку, но участники запись не откроют.
 */
const asked = new Set();
export async function grantMentionedMeetings(pageId, content) {
  const here = S.page(pageId);
  if (!here || here.readOnly || isMeetingPage(pageId)) return;
  for (const [, id] of String(content).matchAll(/#page:([\w-]+)/g)) {
    const m = meetingOf(id), key = id + '/' + here.spaceId;
    if (!m || id === pageId || asked.has(key)) continue;
    asked.add(key);
    const sp = S.space(here.spaceId);
    if (!isTeam(sp)) { if (!m.commentable) await S.put('meeting', { ...m, commentable: true }); continue; }
    const ok = await confirmBox(`Открыть запись «${S.title(S.page(id))}» участникам «${sp.name}»?`,
      'Запись станет общедоступной: у всех участников пространства появится доступ к ней — к саммари, расшифровке и аудио, — и они смогут её комментировать.',
      { ok: 'Открыть доступ', danger: false });
    if (!ok) { toast('Ссылка осталась, но участники пространства запись не откроют'); continue; }
    try {
      await S.grantMeeting(id, here.spaceId);
      await S.put('meeting', { ...(meetingOf(id) || m), commentable: true });
      toast('Запись встречи открыта участникам пространства');
    } catch (e) { asked.delete(key); toast(e.message, true); }
  }
}

// MARK: - Запись

export const recorder = {
  phase: 'idle', // idle | recording | processing
  started: 0,
  note: '',
  /** Доля готовности расшифровки (0…1), пока она идёт; null — неизвестно. */
  progress: null,
  tracks: [],
  /** Пауза: с какого момента и сколько всего стояли. */
  pausedAt: 0,
  pausedTotal: 0,
  /** Микрофон выключен — пишется только звук встречи. */
  muted: false,
  /** Готовая запись: страница и когда закончили — живая активность показывает «Готово». */
  done: null,
};
const listeners = new Set();
const emit = () => listeners.forEach((fn) => fn({}));
export function useRecorder() {
  const [, set] = useState(0);
  useEffect(() => { listeners.add(set); return () => listeners.delete(set); }, []);
  return recorder;
}

/** Сколько длится запись без пауз, мс. */
export const elapsed = () => !recorder.started ? 0 : (recorder.pausedAt || Date.now()) - recorder.started - recorder.pausedTotal;

// Уровень звука для волны: обе дорожки в один анализатор, звук никуда не выводится.
let audio = null, analyser = null, levelBuf = null;
function listen(streams) {
  try {
    audio = new (window.AudioContext || window.webkitAudioContext)();
    analyser = audio.createAnalyser();
    analyser.fftSize = 512;
    levelBuf = new Uint8Array(analyser.fftSize);
    for (const s of streams) if (s.getAudioTracks().length) audio.createMediaStreamSource(s).connect(analyser);
  } catch { audio = analyser = null; }
}
/** Громкость сейчас, 0…1 (RMS по обеим дорожкам). Без анализатора — 0. */
export function level() {
  if (!analyser || recorder.pausedAt) return 0;
  analyser.getByteTimeDomainData(levelBuf);
  let sum = 0;
  for (const v of levelBuf) { const x = (v - 128) / 128; sum += x * x; }
  return Math.min(1, Math.sqrt(sum / levelBuf.length) * 4);
}

function recordStream(stream, speaker) {
  const type = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4'].find((t) => MediaRecorder.isTypeSupported(t)) || '';
  const rec = new MediaRecorder(new MediaStream(stream.getAudioTracks()), type ? { mimeType: type, audioBitsPerSecond: 32000 } : {});
  const chunks = [];
  rec.ondataavailable = (e) => e.data.size && chunks.push(e.data);
  rec.start(1000);
  return { speaker, rec, stream, chunks, type: rec.mimeType || 'audio/webm' };
}

const stopStream = (stream) => stream?.getTracks().forEach((t) => t.stop());
const liveAudio = (stream) => !!stream?.getAudioTracks().some((t) => t.readyState === 'live');
let starting = false;

/**
 * Запись начинается, только когда есть всё нужное: доступ к микрофону и — для звонка — вкладка или экран со звуком.
 * Не дали микрофон, закрыли окно выбора или выбрали область без звука — запись не начинается, а человек видит почему.
 */
export async function startRecording({ withTab = true } = {}) {
  if (recorder.phase !== 'idle' || starting) return;
  starting = true;
  let mic = null, display = null;
  try {
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      return alertBox('Запись недоступна', 'Этот браузер не умеет записывать звук. Откройте Artifact в Chrome, Edge или Safari.');
    }
    try { mic = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } }); }
    catch (e) {
      return alertBox('Запись не началась', e?.name === 'NotFoundError' ? 'Микрофон не найден — подключите его и попробуйте снова.'
        : 'Нет доступа к микрофону. Разрешите его в настройках сайта (значок слева от адреса) и попробуйте снова.');
    }
    if (!liveAudio(mic)) { stopStream(mic); return alertBox('Запись не началась', 'Микрофон не отдаёт звук — проверьте, что он подключён и не занят другой программой.'); }
    if (withTab) {
      if (!navigator.mediaDevices.getDisplayMedia) {
        stopStream(mic);
        return alertBox('Запись не началась', 'Этот браузер не даёт записывать звук вкладки со встречей. Откройте Artifact в Chrome или Edge.');
      }
      try { display = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: true, systemAudio: 'include' }); }
      catch {
        stopStream(mic);
        return alertBox('Запись отменена', 'Не выбрана вкладка со встречей. Нажмите «Записать встречу» ещё раз и выберите вкладку со звонком.');
      }
      display.getVideoTracks().forEach((t) => t.stop());
      if (!liveAudio(display)) {
        stopStream(mic); stopStream(display);
        return alertBox('Запись отменена', 'В выбранной области нет звука. Выберите вкладку со звонком и включите «Поделиться звуком вкладки» внизу окна выбора.');
      }
    }
    recorder.tracks = [recordStream(mic, 'me')];
    if (display) {
      recorder.tracks.push(recordStream(display, 'others'));
      display.getAudioTracks()[0].addEventListener('ended', () => recorder.phase === 'recording' && stopRecording());
    }
    listen(recorder.tracks.map((t) => t.stream));
    Object.assign(recorder, { started: Date.now(), pausedAt: 0, pausedTotal: 0, muted: false, done: null, progress: null, phase: 'recording' });
    emit();
  } finally { starting = false; }
}

/** Отменить запись: дорожки останавливаются, записанное выбрасывается — ни страницы, ни расшифровки. */
export async function cancelRecording({ ask = true } = {}) {
  if (recorder.phase !== 'recording') return false;
  if (ask && !await confirmBox('Отменить запись?', 'Записанное будет удалено — страница записи и расшифровка не появятся.', { ok: 'Отменить запись' })) return false;
  if (recorder.phase !== 'recording') return false;
  for (const t of recorder.tracks) {
    t.rec.ondataavailable = null;
    if (t.rec.state !== 'inactive') t.rec.stop();
    stopStream(t.stream);
  }
  audio?.close().catch(() => {});
  audio = analyser = null;
  Object.assign(recorder, { phase: 'idle', note: '', progress: null, tracks: [], started: 0, pausedAt: 0, pausedTotal: 0, muted: false, done: null });
  emit();
  toast('Запись отменена');
  return true;
}

/** Пауза и продолжение: обе дорожки останавливаются вместе, время паузы в длительность не входит. */
export function togglePause() {
  if (recorder.phase !== 'recording') return;
  if (recorder.pausedAt) {
    recorder.pausedTotal += Date.now() - recorder.pausedAt;
    recorder.pausedAt = 0;
    recorder.tracks.forEach((t) => t.rec.state === 'paused' && t.rec.resume());
  } else {
    recorder.pausedAt = Date.now();
    recorder.tracks.forEach((t) => t.rec.state === 'recording' && t.rec.pause());
  }
  emit();
}

/** Выключить микрофон: в запись идёт тишина вместо вашего голоса, звук встречи пишется дальше. */
export function toggleMute() {
  if (recorder.phase !== 'recording') return;
  recorder.muted = !recorder.muted;
  recorder.tracks.filter((t) => t.speaker === 'me').forEach((t) => t.stream.getAudioTracks().forEach((x) => { x.enabled = !recorder.muted; }));
  emit();
}

/** Закрыть «Готово» в живой активности. */
export function dismissDone() { recorder.done = null; emit(); }

export async function stopRecording() {
  if (recorder.phase !== 'recording') return;
  if (recorder.pausedAt) { recorder.pausedTotal += Date.now() - recorder.pausedAt; recorder.pausedAt = 0; }
  recorder.phase = 'processing';
  recorder.note = 'Сохраняю запись…';
  emit();
  const ended = Date.now();
  await Promise.all(recorder.tracks.map((t) => new Promise((r) => { t.rec.onstop = r; t.rec.state === 'inactive' ? r() : t.rec.stop(); t.stream.getTracks().forEach((x) => x.stop()); })));
  audio?.close().catch(() => {});
  audio = analyser = null;
  let pageId = null;
  try {
    pageId = await process(recorder.tracks, recorder.started, ended);
  } catch (e) {
    toast(e.message, true);
  }
  Object.assign(recorder, { phase: 'idle', note: '', progress: null, tracks: [], muted: false, done: pageId ? { pageId, at: Date.now(), minutes: Math.max(1, Math.round((ended - recorder.started - recorder.pausedTotal) / 60000)) } : null });
  emit();
}

/** Ставит расшифровку обеих дорожек одной задачей и ждёт её, показывая прогресс в сайдбаре.
 *  Сервер сам выбирает облако (RouterAI) или свой Whisper, делит собеседников по голосам и убирает эхо. */
async function transcribe(tracks, prompt, report = (state, text) => { recorder.progress = state; recorder.note = text; emit(); }) {
  const { job } = await api('/v1/w/ai/transcribe', { tracks, lang: 'ru', prompt: prompt || undefined });
  let fails = 0;
  for (;;) {
    await new Promise((r) => setTimeout(r, 1500));
    let r;
    // Сбой связи или перезапуск прокси — не повод бросать расшифровку, которая идёт на сервере: спрашиваем снова.
    try { r = await api(`/v1/w/ai/transcribe/${job}`); fails = 0; }
    catch (e) { if ((e.status && e.status < 500) || ++fails > 20) throw e; continue; }
    if (r.state === 'done') return r;
    if (r.state === 'error') throw new Error(r.error);
    report(r.state === 'running' ? r.progress : null, r.state === 'queued' ? `Расшифровка в очереди${r.ahead ? ` (${r.ahead})` : ''}…`
      : r.state === 'preparing' ? 'Готовлю запись…' : r.state === 'voices' ? 'Различаю голоса…' : `Расшифровываю${r.engine === 'cloud' ? ' в облаке' : ''}: ${Math.round(r.progress * 100)}%`);
  }
}

/** Подсказка распознавателю: имена и термины встречи — так фамилии и названия пишутся правильно. */
function hint(event) {
  const names = [S.me?.()?.name, ...(event?.attendees || [])].filter(Boolean).map((a) => String(a).replace(/<[^>]*>|\S+@\S+/g, '').trim()).filter(Boolean);
  const parts = [];
  if (event?.title) parts.push(`Встреча: ${event.title}.`);
  if (names.length) parts.push(`Участники: ${[...new Set(names)].join(', ')}.`);
  return parts.join(' ').slice(0, 600);
}

async function process(tracks, started, ended) {
  const audio = [];
  let phrases = [];
  let note = null;
  const event = calendars.events.find((e) => !e.allDay && e.start <= started + 10 * 60_000 && e.end >= started);
  const jobs = [];
  for (const t of tracks) {
    const blob = new Blob(t.chunks, { type: t.type });
    const name = t.speaker === 'me' ? 'me.webm' : 'others.webm';
    let file;
    try { file = await upload(new File([blob], name, { type: t.type })); audio.push({ speaker: t.speaker, url: file.url, name }); } catch (e) { note = `Аудио не сохранилось: ${e.message}`; continue; }
    if (blob.size) jobs.push({ file: file.id, speaker: t.speaker });
  }
  // Только микрофон — встреча в одной комнате: делим и его по голосам.
  if (jobs.length === 1 && jobs[0].speaker === 'me') jobs[0].diarize = true;
  if (jobs.length) {
    try {
      const r = await transcribe(jobs, hint(event));
      phrases = phrasesOf(r);
      if (r.note) note = r.note;
    } catch (e) { note = `Расшифровка не удалась: ${e.message}`; }
  }

  const now = new Date(started);
  const meta = { service: event?.link ? new URL(event.link).hostname.replace(/^www\./, '') : 'Встреча', started, ended, calendarTitle: event?.title || null, attendees: event?.attendees || [] };
  // Записи живут в личном пространстве, в его разделе «Записи».
  const space = S.recordsSpaceId();
  const context = S.activeSpaceId();
  const when = now.toLocaleString('ru', { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' });
  const minutes = Math.max(1, Math.round((ended - started) / 60000));
  let info = `<b>${esc(meta.service)}</b> · ${when} · ${minutes} мин`;
  if (meta.attendees.length) info += `<br>Участники: ${esc(meta.attendees.join(', '))}`;
  const analyze = phrases.length && S.setting('ai.meetings') !== '0' && hasModel();
  const pending = !phrases.length ? 'Нечего пересказывать.' : analyze ? 'Пишу саммари…'
    : hasModel() ? 'Анализ встреч моделью выключен в Настройках → «Автоматизация и ИИ».' : 'Саммари пишет подключённая модель — подключите её в «Приложениях».';
  const title = meta.calendarTitle || `${meta.service} · ${when}`;
  const transcript = phrases.length ? await uploadTranscript({ ...meta }, title, phrases).catch(() => null) : null;
  const content = [para(info), header('Кратко', 2), para(`<i>${pending}</i>`), header('Подробно', 2), ...detailFromPhrases(phrases, note),
    header('Файлы', 2), ...fileBlocks(transcript, audio)];
  const pageId = S.createPage(space, null, title, toJson(content));
  S.savePage(pageId, { icon: '🎙️' });
  const id = uid();
  // В каком пространстве записали: по нему встречу легче найти и упомянуть на страницах его проектов.
  // Комментарии выключены, пока запись не упомянули или не перенесли.
  await S.put('meeting', { id, pageId, ...meta, spaceId: context, phrases, audio, transcript, summary: null, commentable: false });
  await S.flushPages();
  open({ type: 'page', id: pageId });
  if (analyze) summarize(id).catch((e) => {
    toast(`Саммари не получилось: ${e.message}`, true);
    // Иначе на странице навсегда остаётся «Пишу саммари…».
    replaceSection(pageId, 'Кратко', [para(`<i>Саммари не получилось: ${esc(e.message)}</i>`)]).catch(() => {});
  });
  return pageId;
}

/** Реплики из ответа расшифровки: без пустых, по времени, без зацикленных повторов. */
function phrasesOf(r) {
  const phrases = (r.phrases || []).map((p) => ({ start: p.start, end: p.end, speaker: p.speaker, text: String(p.text || '').trim(), ...(p.voice != null ? { voice: p.voice } : {}) })).filter((p) => p.text);
  phrases.sort((a, b) => a.start - b.start);
  dropLoops(phrases);
  return phrases;
}

/** Можно ли разобрать запись ещё раз: есть реплики или хотя бы аудио, которое можно расшифровать. */
/** Страница записи встречи: со своей записью в базе или со значком 🎙️ (записи из macOS бывают и без неё). */
export const isRecordPage = (pageId) => !!meetingOf(pageId) || S.page(pageId)?.icon === '🎙️';

/**
 * Реплики со страницы записи — для записей без расшифровки в базе (macOS, старые страницы): абзацы
 * «<b>Кто</b> <code>м:сс</code> текст» из разделов «Расшифровка» и «Подробно».
 */
async function phrasesFromPage(pageId) {
  await S.flushPages();
  const doc = await S.loadPage(pageId);
  const plain = (t) => String(t ?? '').replace(/<[^>]*>/g, '').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').trim();
  const seconds = (t) => String(t).split(':').reduce((a, x) => a * 60 + (Number(x) || 0), 0);
  let section = '';
  const out = [];
  for (const b of parseBlocks(doc.content)) {
    if (b.type === 'header' && b.data?.level === 2) { section = plain(b.data.text); continue; }
    if (b.type !== 'paragraph' || !['Расшифровка', 'Подробно'].includes(section)) continue;
    const mm = /^<b>(.*?)<\/b>\s*<code[^>]*>(.*?)<\/code>\s*([\s\S]*)$/.exec(b.data?.text || '');
    if (!mm || !plain(mm[3])) continue;
    const who = plain(mm[1]), start = seconds(plain(mm[2]));
    const voice = /^Собеседник (\d+)$/.exec(who);
    out.push({ start, end: start, speaker: who === 'Я' ? 'me' : 'others', text: plain(mm[3]),
      ...(voice ? { voice: Number(voice[1]) - 1 } : who !== 'Я' && who !== 'Собеседники' ? { name: who } : {}) });
  }
  return out;
}

/** Запись встречи для страницы: своя, а у страниц без неё (macOS) — заводим по тексту страницы. */
async function meetingFor(pageId) {
  const m = meetingOf(pageId);
  if (m) return m;
  const at = S.page(pageId)?.created || Date.now();
  await S.put('meeting', { id: uid(), pageId, service: 'Встреча', started: at, ended: at, attendees: [], phrases: [], audio: [], summary: null, commentable: false, source: 'macos' });
  return meetingOf(pageId);
}

/**
 * «Суммаризировать» в меню записи: разобрать её ещё раз. Реплики есть — заново пишется саммари (и имена голосов,
 * если их ещё нет). Реплик нет (расшифровка не удалась) — сначала заново расшифровывается сохранённое аудио.
 * report(text) — что происходит сейчас, для подписи на странице.
 */
export async function reanalyze(pageId, report = () => {}) {
  if (!hasModel()) throw new Error('Саммари пишет подключённая модель — подключите её в «Приложениях».');
  let m = await meetingFor(pageId);
  let phrases = m.phrases || [];
  // Ни расшифровки, ни аудио (запись из macOS) — реплики берём с самой страницы.
  if (!phrases.length && !m.audio?.length) {
    phrases = await phrasesFromPage(pageId);
    if (!phrases.length) throw new Error('В записи нет ни расшифровки, ни аудио — разбирать нечего.');
    await S.put('meeting', { ...m, phrases });
    m = meetingOf(pageId);
  }
  if (!phrases.length) {
    const jobs = (m.audio || []).map((a) => ({ file: String(a.url).split('/').pop(), speaker: a.speaker === 'others' ? 'others' : 'me' }));
    if (jobs.length === 1 && jobs[0].speaker === 'me') jobs[0].diarize = true;
    report('Расшифровываю запись…');
    await replaceSection(pageId, 'Кратко', [para('<i>Расшифровываю запись…</i>')]);
    let r;
    try { r = await transcribe(jobs, hint({ title: m.calendarTitle, attendees: m.attendees }), (_, text) => report(text)); }
    catch (e) { await replaceSection(pageId, 'Кратко', [para(`<i>Расшифровка не удалась: ${esc(e.message)}</i>`)]); throw new Error(`Расшифровка не удалась: ${e.message}`); }
    phrases = phrasesOf(r);
    if (!phrases.length) {
      await replaceSection(pageId, 'Кратко', [para('<i>Нечего пересказывать.</i>')]);
      throw new Error('Речь в записи не распознана.');
    }
    const transcript = await uploadTranscript(m, S.title(S.page(pageId)), phrases).catch(() => m.transcript || null);
    await S.put('meeting', { ...(meetingOf(pageId) || m), phrases, transcript, summary: null });
    await replaceSection(pageId, 'Подробно', detailFromPhrases(phrases, r.note || null));
    await replaceSection(pageId, 'Файлы', fileBlocks(transcript, m.audio || []));
  }
  report('Пишу саммари…');
  await replaceSection(pageId, 'Кратко', [para('<i>Пишу саммари…</i>')]);
  try { await summarize(m.id); }
  catch (e) {
    await replaceSection(pageId, 'Кратко', [para(`<i>Саммари не получилось: ${esc(e.message)}</i>`)]).catch(() => {});
    throw e;
  }
}

/** Whisper иногда зацикливается и пишет одну фразу много раз подряд — оставляем первую (как Transcriber.dropLoops в macOS). */
function dropLoops(phrases) {
  const last = {};
  for (let i = 0; i < phrases.length; i++) {
    const p = phrases[i], prev = last[p.speaker];
    if (prev && prev.text === p.text && p.start - prev.start < 10) { phrases.splice(i--, 1); continue; }
    last[p.speaker] = p;
  }
}

/** Как подписать реплику: «Я», имя, «Собеседник 2» или «Собеседники». */
export const label = (p) => p.speaker === 'me' ? 'Я' : p.name || (p.voice != null ? `Собеседник ${p.voice + 1}` : 'Собеседники');

function transcriptBlocks(phrases, note, audio) {
  const out = [];
  if (note) out.push(para(`<i>${esc(note)}</i>`));
  const turns = [];
  for (const p of phrases) {
    const last = turns.at(-1);
    if (last && label(last) === label(p)) last.text += ' ' + p.text; else turns.push({ ...p });
  }
  for (const t of turns) out.push(para(`<b>${esc(label(t))}</b> <code class="inline-code">${stamp(t.start)}</code> ${esc(t.text)}`));
  out.push({ type: 'delimiter', data: {} });
  for (const a of audio) out.push({ type: 'media', data: { kind: 'audio', file: a.url.split('/').pop(), name: a.speaker === 'me' ? 'Я — микрофон' : 'Собеседники — звук встречи', size: 0, url: '', caption: '' } });
  return out;
}

/** Реплики подряд одного говорящего — одна. */
function mergedTurns(phrases) {
  const turns = [];
  for (const p of phrases) {
    const last = turns.at(-1);
    if (last && label(last) === label(p)) last.text += ' ' + p.text; else turns.push({ ...p });
  }
  return turns;
}

/** Расшифровка дословно — текстовым файлом: шапка встречи и реплики с таймкодами. */
export function transcriptText(meta, title, phrases) {
  const d = new Date(meta.started);
  const head = [title, d.toLocaleString('ru', { day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit' }) +
    ` · ${Math.max(1, Math.round(((meta.ended || meta.started) - meta.started) / 60000))} мин`];
  const names = [...new Set(phrases.map(label))];
  if (names.length) head.push('Говорят: ' + names.join(', '));
  if (meta.attendees?.length) head.push('Участники по календарю: ' + meta.attendees.join(', '));
  return [...head, '', ...mergedTurns(phrases).map((t) => `[${stamp(t.start)}] ${label(t)}: ${t.text}`), ''].join('\n');
}

async function uploadTranscript(meta, title, phrases) {
  const name = `Расшифровка — ${title}`.replace(/[\\/:*?"<>|]+/g, ' ').slice(0, 120) + '.txt';
  const f = await upload(new File([transcriptText(meta, title, phrases)], name, { type: 'text/plain;charset=utf-8' }));
  return { id: f.id, url: f.url, name, size: f.size || 0 };
}

/** В конце страницы: файл с расшифровкой и аудио дорожек. */
function fileBlocks(transcript, audio) {
  const out = [];
  if (transcript) out.push({ type: 'media', data: { kind: 'file', file: transcript.url.split('/').pop(), name: transcript.name, size: transcript.size || 0, url: '', caption: 'Расшифровка дословно' } });
  for (const a of audio || []) out.push({ type: 'media', data: { kind: 'audio', file: a.url.split('/').pop(), name: a.speaker === 'me' ? 'Я — микрофон' : 'Собеседники — звук встречи', size: 0, url: '', caption: '' } });
  return out;
}

/** «Подробно» до саммари (или без модели): кто что сказал, с выделенными датами. */
function detailFromPhrases(phrases, note) {
  const out = [];
  if (note) out.push(para(`<i>${esc(note)}</i>`));
  if (!phrases.length) { out.push(para('<i>Речь не распознана.</i>')); return out; }
  const names = phrases.map(label);
  for (const t of mergedTurns(phrases)) out.push(para(`<b>${esc(label(t))}</b> <code class="inline-code">${stamp(t.start)}</code> ${highlight(t.text, names)}`));
  return out;
}

const MONTHS = 'январ[яь]|феврал[яь]|марта?|апрел[яь]|ма[яй]|июн[яь]|июл[яь]|август[а]?|сентябр[яь]|октябр[яь]|ноябр[яь]|декабр[яь]';
const DAYS = 'понедельник|вторник|сред[уаы]|четверг|пятниц[уаы]|суббот[уаы]|воскресенье';
const DATE_RE = new RegExp(`(?<![\\p{L}\\d])((?:до|к|в|во|с|по|на|через)\\s+)?(\\d{1,2}(?:[.\\/]\\d{1,2}(?:[.\\/]\\d{2,4})?|\\s+(?:${MONTHS}))(?:\\s+\\d{4})?|(?:${DAYS})|завтра|послезавтра|сегодня|(?:следующ|эт)(?:ей|ую|ий|ом)\\s+недел[еию]|\\d{1,2}:\\d{2})(?![\\p{L}\\d])`, 'giu');

/** Текст пункта: имена людей — жирным, даты и сроки — маркером. */
export function highlight(text, names = []) {
  let out = esc(text).replace(DATE_RE, (all) => `<mark class="sc-bg-yellow">${all}</mark>`);
  const list = [...new Set(names.filter((n) => n && n !== 'Я' && !/^Собеседник/.test(n)))].sort((a, b) => b.length - a.length);
  for (const n of list) {
    // Имя в любом падеже: основа без окончания («Елена» → «Еленой», «Игорь» → «Игорю»).
    const stem = n.length > 3 && /[аяьйоеы]$/i.test(n) ? n.slice(0, -1) : n;
    const re = new RegExp(`(?<![\\p{L}>])(${stem.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}[\\p{L}]{0,3})(?![\\p{L}])`, 'gu');
    out = out.replace(re, (w, _g, at, str) => (str.lastIndexOf('<b>', at) > str.lastIndexOf('</b>', at) ? w : `<b>${w}</b>`));
  }
  return out;
}

/** Расшифровка изменилась (имена голосов): новый .txt и, если саммари ещё нет, «Подробно». Старые страницы — раздел «Расшифровка». */
async function refreshTranscript(m, phrases) {
  const doc = await S.loadPage(m.pageId).catch(() => null);
  const blocks = doc ? parseBlocks(doc.content) : [];
  const has = (t) => blocks.some((b) => b.type === 'header' && b.data?.level === 2 && b.data.text === t);
  if (!has('Файлы')) { await replaceSection(m.pageId, 'Расшифровка', transcriptBlocks(phrases, null, m.audio || [])); return; }
  const transcript = await uploadTranscript(m, S.title(S.page(m.pageId)), phrases).catch(() => m.transcript || null);
  await S.put('meeting', { ...(meetingOf(m.pageId) || m), phrases, transcript });
  if (!m.summary) await replaceSection(m.pageId, 'Подробно', detailFromPhrases(phrases, null));
  await replaceSection(m.pageId, 'Файлы', fileBlocks(transcript, m.audio || []));
}

/**
 * Страница записи в старом формате («Саммари» / «Расшифровка» — так писали веб раньше и macOS сейчас) → новый:
 * «Кратко» — пересказ до первого подраздела саммари, «Подробно» — подразделы (без саммари — реплики),
 * «Файлы» — расшифровка .txt и аудио. Остальные разделы («Вопросы к встрече») сохраняются. Один раз на страницу.
 */
const upgrading = new Map();
export function upgradeLegacyPage(pageId, doc) {
  if (!upgrading.has(pageId)) upgrading.set(pageId, upgrade(pageId, doc).catch(() => null));
  return upgrading.get(pageId);
}
async function upgrade(pageId, doc) {
  const m = meetingOf(pageId);
  if (!m || !doc) return null;
  const blocks = parseBlocks(doc.content);
  const plain = (t) => String(t ?? '').replace(/<[^>]*>/g, '').replace(/&nbsp;/g, ' ').trim();
  const isH2 = (b) => b.type === 'header' && b.data?.level === 2;
  const titles = blocks.filter(isH2).map((b) => plain(b.data.text));
  if (titles.includes('Кратко') || !(titles.includes('Саммари') || titles.includes('Расшифровка'))) return null;
  const parts = [{ title: null, head: null, blocks: [] }];
  for (const b of blocks) if (isH2(b)) parts.push({ title: plain(b.data.text), head: b, blocks: [] }); else parts.at(-1).blocks.push(b);
  const part = (t) => parts.find((x) => x.title === t)?.blocks || [];
  const summary = part('Саммари'), transcript = part('Расшифровка');
  const firstSub = summary.findIndex((b) => b.type === 'header');
  let brief = (firstSub < 0 ? summary : summary.slice(0, firstSub)).filter((b) => !/Пишу саммари|Нечего пересказывать/.test(b.data?.text || ''));
  let detail = firstSub < 0 ? [] : summary.slice(firstSub);
  const media = transcript.filter((b) => b.type === 'media');
  const said = transcript.filter((b) => b.type === 'paragraph' && b.data?.text);
  if (!detail.length) detail = said.length ? said : [para('<i>Речь не распознана.</i>')];
  if (!brief.length) brief = [para(`<i>${m.summary ? 'Пересказа нет.' : 'Саммари появится, когда его напишет модель.'}</i>`)];
  // Дословная расшифровка: реплики записи, а у страниц из macOS — абзацы раздела «Расшифровка».
  const title = S.title(S.page(pageId));
  let text;
  if (m.phrases?.length) text = transcriptText(m, title, m.phrases);
  else {
    const rows = said.map((b) => {
      const mm = /^<b>(.*?)<\/b>\s*(?:<code[^>]*>(.*?)<\/code>)?\s*([\s\S]*)$/.exec(b.data.text);
      return mm ? `${mm[2] ? `[${plain(mm[2])}] ` : ''}${plain(mm[1])}: ${plain(mm[3])}` : plain(b.data.text);
    }).filter(Boolean);
    text = [title, '', ...rows, ''].join('\n');
  }
  const name = `Расшифровка — ${title}`.replace(/[\\/:*?"<>|]+/g, ' ').slice(0, 120) + '.txt';
  const f = await upload(new File([text], name, { type: 'text/plain;charset=utf-8' }));
  const file = { id: f.id, url: f.url, name, size: f.size || 0 };
  const rest = parts.slice(1).filter((x) => x.title !== 'Саммари' && x.title !== 'Расшифровка').flatMap((x) => [x.head, ...x.blocks]);
  const fresh = [...parts[0].blocks, header('Кратко', 2), ...brief, header('Подробно', 2), ...detail, ...rest, header('Файлы', 2), ...fileBlocks(file, []), ...media];
  const content = toJson(fresh);
  S.savePage(pageId, { content });
  await S.put('meeting', { ...(meetingOf(pageId) || m), transcript: file });
  await S.flushPages();
  return { ...doc, content };
}

const lines = (phrases) => phrases.map((p) => `[${stamp(p.start)}] ${label(p)}: ${p.text}`);
const NOTE_BASE = 'Расшифровка сделана автоматически, возможны ошибки распознавания — исправляй их по смыслу. ';
/** Подсказка о говорящих — как в macOS: с голосами «Собеседник N» — один человек на всю встречу. */
const note = (phrases) => NOTE_BASE + (phrases?.some((p) => p.voice != null)
  ? '«Я» — автор записи; «Собеседник N» — один и тот же человек по голосу на всей встрече. Кто есть кто, понимай по обращениям («Елена, расскажите…» — дальше говорит Елена) и по тому, кто о чём докладывает.'
  : '«Я» — автор записи, «Собеседники» — все остальные вместе; кто говорит, понимай по обращениям и контексту.');
function people(attendees) {
  const me = 'автор записи («Я»)';
  return attendees.length ? `Участники: ${me}; ${attendees.join(', ')}.` : `Участники: ${me}; остальных называй так, как к ним обращаются в разговоре, иначе — «Собеседник».`;
}

/** Модель для встреч: выбранная в Настройках → «Автоматизация и ИИ», иначе модель по умолчанию. */
const meetingModel = () => S.db.models.find((x) => x.id === S.setting('ai.meetingModel')) || undefined;

/** «Елена: бюджет вырос» — имя (метку) до двоеточия жирным, в остальном — даты и имена. */
function labeledHi(point, names) {
  const i = point.indexOf(': ');
  return i > 0 && point.slice(0, i).split(' ').length <= 3 ? `<b>${esc(point.slice(0, i))}:</b> ${highlight(point.slice(i + 2), names)}` : highlight(point, names);
}

/** Саммари-протокол: суть, разделы по темам с фактами и цифрами, решения, задачи (попадут в задачи дашборда), сроки, открытые вопросы. */
export async function summarize(meetingId) {
  const m = S.db.meetings.find((x) => x.id === meetingId);
  if (!m) return;
  let phrases = m.phrases;
  // Голоса → имена (если голоса разделены и человек сам их ещё не подписал).
  if (phrases.some((p) => p.voice != null) && !phrases.some((p) => p.name)) {
    const reviewed = await reviewSpeakers(phrases, m);
    if (reviewed !== phrases) {
      phrases = reviewed;
      await S.put('meeting', { ...m, phrases });
      await refreshTranscript({ ...m, phrases }, phrases);
    }
  }
  const text = await complete(
    `Ты — опытный секретарь, ведёшь протокол рабочей встречи на русском. ${note(phrases)} ${people(m.attendees || [])} Ответь только JSON без пояснений: ` +
    '{"title": "…", "summary": "…", "sections": [{"title": "…", "time": "м:сс", "points": ["…"], "outcome": "…"}], "decisions": ["…"], ' +
    '"tasks": [{"who": "…", "what": "…", "due": "…"}], "open": ["…"], "dates": [{"when": "…", "what": "…"}]}. ' +
    'title — название встречи 3–7 слов по сути; summary — краткая информация по всему созвону, 4–10 предложений: зачем собрались, что обсудили, главные итоги и договорённости; ' +
    'sections — 4–8 тематических разделов в порядке обсуждения, одна тема из разных частей встречи — один раздел: title — 2–6 слов по сути, ' +
    'time — таймкод начала темы, points — 2–8 пунктов «кто что сказал»: каждый пункт начинается с имени говорящего и двоеточия («Елена: бюджет вырос на 10%», «Я: предложил перенести релиз»), ' +
    'имя — как в расшифровке или по обращению, без имени — «Собеседник»; ' +
    'обязательно сохраняй все цифры, суммы, сроки, оценки трудозатрат, названия систем, компаний и имена; outcome — вывод раздела одной фразой, если он прозвучал, иначе пустая строка. ' +
    'decisions — до 8 решений, о которых действительно договорились (идеи и предложения — не решения, поручение — задача, а не решение). ' +
    'tasks — до 15 поручений и обещаний: who — имя ответственного, «Я» для автора записи, «Собеседник», если человек неизвестен; одно поручение нескольким людям — одна задача с именами через запятую; ' +
    'what — с глагола, 4–14 слов, конкретно; due — срок как сказано или «без срока». ' +
    'open — до 6 проблем, которые остались нерешёнными по существу, одно предложение каждая; риторические и уже отвеченные вопросы не пиши. ' +
    'dates — только явно названные дни и сроки, о которых договорились: when — как сказано («в пятницу в 15:00»), what — 3–10 слов. Ничего не выдумывай.',
    lines(phrases).join('\n').slice(0, 400_000), meetingModel());
  const r = JSON.parse(text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1));
  const sections = (r.sections || []).filter((x) => x?.title);
  let s = { title: r.title || '', summary: r.summary || '', sections, decisions: r.decisions || [], tasks: r.tasks || [], questions: r.open || r.questions || [],
    dates: r.dates || [], topics: sections.map((x) => ({ time: x.time || '', title: x.title })) };
  const day = new Date(m.started);
  s.dates = (s.dates || []).map((a) => { const d = parseDate(a.when, day); return { ...a, date: d ? +d.start : null, hasTime: !!d?.hasTime }; });
  await S.put('meeting', { ...(S.db.meetings.find((x) => x.id === meetingId) || m), summary: s });
  const names = [...phrases.map(label), ...(m.attendees || []), ...s.tasks.map((t) => String(t.who || '')).flatMap((w) => w.split(/,\s*/))];
  const brief = [para(highlight(s.summary || '', names))];
  const blocks = [];
  for (const x of s.sections) {
    blocks.push(header(esc(x.title) + (x.time ? ` <code class="inline-code">${esc(x.time)}</code>` : ''), 3));
    if (x.points?.length) blocks.push(list(x.points.map((pt) => labeledHi(pt, names))));
    if (x.outcome) blocks.push(para(`<b>Вывод:</b> ${highlight(x.outcome, names)}`));
  }
  if (s.decisions?.length) blocks.push(header('Решения', 3), list(s.decisions.map((d) => highlight(d, names))));
  if (s.tasks?.length) blocks.push(header('Задачи', 3), list(s.tasks.map((t) => `<b>${esc(t.who)}</b> — ${esc(t.what)}${!t.due || /без срока/i.test(t.due) ? '' : ` · <i>${esc(t.due)}</i>`}`), true));
  const dated = s.dates.filter((a) => a.date);
  if (dated.length) blocks.push(header('Даты и сроки', 3), list(dated.map((a) => {
    const d = new Date(a.date);
    return `<b>${d.toLocaleDateString('ru', { day: 'numeric', month: 'long' })}${a.hasTime ? ' в ' + d.toLocaleTimeString('ru', { hour: '2-digit', minute: '2-digit' }) : ''}</b> — ${esc(a.what)}`;
  })));
  if (s.questions?.length) blocks.push(header('Открытые вопросы', 3), list(s.questions.map((q) => highlight(q, names))));
  // Новые страницы: «Кратко» и «Подробно»; старые — всё в «Саммари».
  const meta = s.title && !m.calendarTitle ? { title: s.title } : {};
  if (await replaceSection(m.pageId, 'Кратко', brief)) await replaceSection(m.pageId, 'Подробно', blocks, meta);
  else await replaceSection(m.pageId, 'Саммари', [...brief, ...blocks], meta);
}

/** Реплики подряд одного говорящего — одна реплика разговора; у каждой номер для модели. */
function turnsOf(phrases) {
  const turns = [];
  phrases.forEach((p, i) => {
    const last = turns.at(-1);
    if (last && label(phrases[last.idx.at(-1)]) === label(p)) { last.idx.push(i); last.text += ' ' + p.text; } else turns.push({ idx: [i], text: p.text, start: p.start, voice: p.voice, speaker: p.speaker });
  });
  return turns;
}

/**
 * Кто есть кто — по смыслу разговора (как MeetingSummarizer.names в macOS, но шире). Голос по звуку иногда
 * ошибается: дробит одного человека на два голоса или отдаёт короткую реплику соседу. Модель видит реплики
 * с номерами и может: назвать голос по имени, склеить два голоса одного человека и переназначить короткую реплику,
 * если по смыслу ясно, что её сказал другой. Каждая правка проверяется: имя должно звучать во встрече, у одного
 * голоса одно имя, переназначать можно только короткие реплики и не больше десятой части.
 */
export async function reviewSpeakers(phrases, m) {
  const voices = new Set(phrases.filter((p) => p.voice != null).map((p) => p.voice));
  if (voices.size < 2) return phrases;
  const turns = turnsOf(phrases);
  const numbered = turns.map((t, i) => `#${i + 1} [${stamp(t.start)}] ${label(phrases[t.idx[0]])}: ${t.text}`).join('\n').slice(0, 400_000);
  let r;
  try {
    const raw = await complete(`По расшифровке рабочей встречи определи, кто есть кто. ${note(phrases)} ${people(m.attendees || [])} ` +
      'Голоса разделены автоматически по звуку и иногда ошибаются. Реплики пронумерованы (#N). Ответь только JSON: ' +
      '{"speakers": [{"voice": "Собеседник N", "name": "…"}], "same": [["Собеседник N", "Собеседник M"]], "fixes": [{"turn": 12, "voice": "Собеседник N"}]}. ' +
      'speakers — имя (фамилию или имя с отчеством — как к нему обращаются), только если это явно видно: к нему обратились по имени и ответил именно он, ' +
      'он представился или его назвали перед его докладом; нет уверенности — не пиши этого собеседника. ' +
      'same — пары голосов, которые на самом деле один человек: его называют одним именем, он продолжает свою же мысль под другим голосом, говорит о себе то же самое. ' +
      'fixes — короткие реплики, приписанные не тому голосу, когда по смыслу это очевидно: ответ на вопрос, адресованный другому по имени; ' +
      'окончание фразы, начатой другим голосом; человек сам себя называет. Не трогай реплики «Я». Если сомневаешься — не пиши. Пустые списки — нормально.',
      numbered, meetingModel());
    r = JSON.parse(raw.slice(raw.indexOf('{'), raw.lastIndexOf('}') + 1));
  } catch { return phrases; }
  const num = (v) => { const n = Number(String(v ?? '').replace(/\D/g, '')) - 1; return voices.has(n) ? n : null; };
  const stems = (t) => String(t).toLowerCase().split(/[^\p{L}]+/u).filter(Boolean).map((w) => w.slice(0, 5));
  const spoken = new Set(phrases.flatMap((p) => stems(p.text)));

  // Имена: одно имя на голос, имя звучит во встрече.
  const byVoice = {};
  for (const it of r.speakers || []) { const v = num(it?.voice); if (v != null) (byVoice[v] ||= new Set()).add(String(it.name || '').trim()); }
  const names = {};
  for (const [v, set] of Object.entries(byVoice)) {
    const name = [...set][0];
    if (set.size !== 1 || !name || name.length > 40 || /^собеседник/i.test(name) || name === 'Я' || !stems(name).some((w) => spoken.has(w))) continue;
    names[v] = name;
  }
  // Один человек под двумя голосами: модель сказала прямо или дала обоим одно имя.
  const root = {};
  const find = (v) => (root[v] != null && root[v] !== v ? find(root[v]) : v);
  const join = (a, b) => { const x = find(a), y = find(b); if (x === y) return; const [lo, hi] = x < y ? [x, y] : [y, x]; root[hi] = lo; };
  for (const pair of r.same || []) {
    const [a, b] = (Array.isArray(pair) ? pair : []).map(num);
    if (a == null || b == null || a === b) continue;
    if (names[a] && names[b] && names[a].toLowerCase() !== names[b].toLowerCase()) continue;
    join(a, b);
  }
  const ids = Object.keys(names).map(Number);
  for (const a of ids) for (const b of ids) if (a < b && names[a].toLowerCase() === names[b].toLowerCase()) join(a, b);

  // Переназначения: только реплики собеседников до 30 слов, голос — существующий, не больше десятой части реплик.
  const fixes = new Map();
  const limit = Math.max(2, Math.ceil(turns.length / 10));
  for (const f of r.fixes || []) {
    const t = turns[Number(f?.turn) - 1], v = num(f?.voice);
    if (!t || v == null || t.speaker !== 'others' || t.voice == null || find(t.voice) === find(v)) continue;
    if (t.text.split(/\s+/).length > 30 || fixes.size >= limit) continue;
    fixes.set(t, v);
  }
  if (!Object.keys(names).length && !Object.keys(root).length && !fixes.size) return phrases;

  const out = phrases.map((p) => ({ ...p }));
  for (const [t, v] of fixes) for (const i of t.idx) out[i].voice = v;
  for (const p of out) {
    if (p.voice == null) continue;
    p.voice = find(p.voice);
    const name = names[p.voice] ?? Object.entries(names).find(([v]) => find(Number(v)) === p.voice)?.[1];
    if (name) p.name = name; else delete p.name;
  }
  return out;
}

/** Голоса записи по убыванию числа реплик: имя и самые длинные реплики — чтобы узнать человека. */
export function voicesOf(pageId) {
  const m = meetingOf(pageId);
  const by = {};
  for (const p of m?.phrases || []) if (p.voice != null) (by[p.voice] ||= []).push(p);
  return Object.entries(by).map(([v, list]) => ({
    id: Number(v), count: list.length, name: list[0].name || null,
    samples: [...list].sort((a, b) => b.text.length - a.text.length).slice(0, 3).sort((a, b) => a.start - b.start).map((p) => `[${stamp(p.start)}] ${p.text}`),
  })).sort((a, b) => b.count - a.count);
}

/** Подписать голос именем (пустое — снять подпись): расшифровка на странице обновляется сразу. */
export async function nameVoice(pageId, voice, name) {
  const m = meetingOf(pageId);
  if (!m) return;
  const clean = name.trim();
  const phrases = m.phrases.map((p) => p.voice === voice ? { ...p, name: clean || undefined } : p);
  await S.put('meeting', { ...m, phrases });
  await refreshTranscript({ ...m, phrases }, phrases);
}

/** Голоса над записью встречи: по клику — примеры реплик и поле для имени; потом «Пересчитать саммари». */
export function MeetingVoicesBar({ pageId, onChanged }) {
  const [editing, setEditing] = useState(null);
  const [draft, setDraft] = useState('');
  const [changed, setChanged] = useState(false);
  const [working, setWorking] = useState(false);
  const voices = voicesOf(pageId);
  if (voices.length < 2) return null;
  const save = async (v) => { await nameVoice(pageId, v.id, draft); setEditing(null); setChanged(true); onChanged?.(); };
  const redo = async () => {
    setWorking(true);
    try { await summarize(meetingOf(pageId).id); onChanged?.(); setChanged(false); } catch (e) { toast(`Саммари не получилось: ${e.message}`, true); }
    setWorking(false);
  };
  return html`<div class="meet-voices">
    <span class="muted" style="font-size:11.5px;text-transform:uppercase;letter-spacing:.06em">Голоса</span>
    <div class="meet-voices-list">${voices.map((v) => html`
      <button class=${`btn small${v.name ? ' on' : ''}`} onClick=${() => { setDraft(v.name || ''); setEditing(editing === v.id ? null : v.id); }}>
        <${Icon} name=${v.name ? 'user' : 'audio-lines'} />${v.name || `Собеседник ${v.id + 1}`} <span class="muted">${v.count}</span></button>`)}</div>
    ${(() => { const v = voices.find((x) => x.id === editing); return v ? html`<div class="floating meet-voice-pop">
        <div style="font-weight:600;margin-bottom:6px">Собеседник ${v.id + 1} · ${v.count} реплик</div>
        ${v.samples.map((t) => html`<div class="muted" style="font-size:12px;margin-bottom:4px">${t}</div>`)}
        <form class="row" style="gap:6px;margin-top:8px" onSubmit=${(e) => { e.preventDefault(); save(v); }}>
          <input class="input" style="flex:1" placeholder="Кто это?" value=${draft} onInput=${(e) => setDraft(e.target.value)} autofocus />
          <button class="btn primary small" type="submit">Сохранить</button>
          <button class="btn small" type="button" onClick=${() => setEditing(null)}>Отмена</button></form></div>` : null; })()}
    ${changed ? html`<button class="btn small" disabled=${working} onClick=${redo}>${working ? html`<${Spinner} /> Пересчитываю…` : 'Пересчитать саммари'}</button>` : null}
  </div>`;
}

/** Заменяет содержимое раздела «## title» до следующего заголовка второго уровня; открытая страница перечитывается (пишем из фона). */
async function replaceSection(pageId, title, fresh, meta = {}) {
  await S.flushPages();
  const doc = await S.loadPage(pageId);
  const list = parseBlocks(doc.content);
  const isH2 = (b, t) => b.type === 'header' && b.data?.level === 2 && (t == null || b.data.text === t);
  const at = list.findIndex((b) => isH2(b, title));
  if (at >= 0) {
    let end = list.findIndex((b, i) => i > at && isH2(b));
    if (end < 0) end = list.length;
    list.splice(at + 1, end - at - 1, ...fresh);
  }
  if (at < 0 && !Object.keys(meta).length) return false;
  S.savePage(pageId, { ...meta, ...(at >= 0 ? { content: toJson(list) } : {}) });
  await S.flushPages();
  S.pageRewritten(pageId);
  return at >= 0;
}

/** Вопрос о встрече: модели — суть и расшифровка целиком (облачным моделям она помещается). */
export async function ask(question, pageId) {
  const m = meetingOf(pageId);
  if (!m) throw new Error('Запись встречи не найдена');
  const context = (m.summary ? `Суть встречи: ${m.summary.summary}\n\n` : '') + lines(m.phrases).join('\n').slice(0, 400_000);
  return await complete(`Ты отвечаешь на вопросы о прошедшей встрече по её расшифровке, на русском, коротко и по делу. ${note(m.phrases)} ${people(m.attendees || [])} ` +
    'Отвечай только по расшифровке и указывай таймкоды; если ответа в ней нет — так и скажи.', `${context}\n\nВопрос: ${question}`, meetingModel());
}

/** Вопрос и ответ — в раздел «Вопросы к встрече» перед расшифровкой. */
async function keep(question, answer, pageId) {
  await S.flushPages();
  const doc = await S.loadPage(pageId);
  const list = parseBlocks(doc.content);
  const h2 = (b, t) => b.type === 'header' && b.data?.text === t;
  const fresh = !list.some((b) => h2(b, 'Вопросы к встрече'));
  let at = list.findIndex((b) => h2(b, 'Файлы') || h2(b, 'Расшифровка'));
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
