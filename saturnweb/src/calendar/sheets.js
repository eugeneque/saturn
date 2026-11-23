// Окна календаря: «Новое событие» (UI/AddEventSheet.swift) и подключение CalDAV (UI/CalendarSheets.swift).
import { useEffect, useState } from '../../vendor/preact-htm.js';
import { complete, hasModel } from '../ai.js';
import * as S from '../store.js';
import { ConnectorLogo, html, Icon, modal, Mono, Serif, Spinner } from '../ui.js';
import { calendars, PROVIDERS } from './center.js';

const pad = (n) => String(n).padStart(2, '0');
const dateInput = (t) => { const d = new Date(t); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
const timeInput = (t) => { const d = new Date(t); return `${pad(d.getHours())}:${pad(d.getMinutes())}`; };
const duration = (m) => (m < 60 ? `${m} мин` : m % 60 === 0 ? `${m / 60} ч` : `${Math.floor(m / 60)},5 ч`);

/** Название события и задачи из абзаца с датой — подключённой моделью (в macOS — локальной Qwen). */
async function draftWithModel(d, pageTitle) {
  const s = new Date(d.start);
  const when = s.toLocaleDateString('ru', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }) + (d.hasTime ? ' в ' + timeInput(d.start) : '');
  const text = await complete(
    `Ты помогаешь вести календарь и задачи на русском. Тебе дан фрагмент заметки «${pageTitle}» и дата, которая в нём названа: ${when}. ` +
    'Ответь только JSON вида {"title": "...", "todos": ["..."]}. title — короткое название события на эту дату, 2–6 слов, без даты и времени. ' +
    'todos — что нужно сделать к этому событию или в этот срок: только то, что прямо сказано в абзаце с датой (соседние абзацы — лишь фон), ' +
    '0–5 пунктов, каждый с глагола, 3–10 слов. Если делать нечего — пустой список. Ничего не выдумывай.', d.context);
  const j = JSON.parse(text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1));
  const todos = (j.todos || []).map((t) => String(t).trim()).filter(Boolean).map((t) => t[0].toUpperCase() + t.slice(1)).slice(0, 6);
  return { title: String(j.title || '').trim(), todos };
}

/** draft: {title, start, end, hasTime, context, page, blockId, todos}. onDone({insertTodos, todos}). */
export function addEventSheet(draft, { canInsert = false, onDone } = {}) {
  modal((close) => html`<${EventSheet} draft=${draft} canInsert=${canInsert} onDone=${onDone} close=${close} />`);
}

function EventSheet({ draft, canInsert, onDone, close }) {
  const [title, setTitle] = useState(draft.title || '');
  const [edited, setEdited] = useState(false);
  const [day, setDay] = useState(dateInput(draft.start));
  const [hasTime, setHasTime] = useState(!!draft.hasTime);
  const [time, setTime] = useState(draft.hasTime ? timeInput(draft.start) : '10:00');
  const [minutes, setMinutes] = useState(draft.end ? Math.max(15, Math.round((draft.end - draft.start) / 60000)) : 60);
  const [todos, setTodos] = useState((draft.todos || []).map((t) => ({ text: t, on: true })));
  const [insert, setInsert] = useState(true);
  const push = S.setting('cal.push') || 'ask';
  const [target, setTarget] = useState(push === 'auto' ? calendars.target(S.setting('cal.target'))?.id || '' : '');
  const [thinking, setThinking] = useState(false);
  const [note, setNote] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);
  const page = draft.page && S.page(draft.page);

  useEffect(() => {
    if ((draft.todos || []).length || !draft.context) return;
    if (S.setting('ai.todos') === '0') { setNote('Сбор задач моделью выключен в Настройках → «Автоматизация и ИИ».'); return; }
    if (!hasModel()) { setNote('Задачи из контекста собирает подключённая модель — подключите её в «Приложениях».'); return; }
    setThinking(true);
    draftWithModel(draft, page ? S.title(page) : '')
      .then((s) => { if (!edited && s.title) setTitle(s.title); setTodos((t) => [...t, ...s.todos.map((x) => ({ text: x, on: true }))]); })
      .catch((e) => setNote(`Модель не ответила: ${e.message}`))
      .finally(() => setThinking(false));
  }, []);

  async function save() {
    if (saved) return close();
    const [y, mo, d] = day.split('-').map(Number);
    let start, end;
    if (hasTime) { const [h, mi] = time.split(':').map(Number); start = new Date(y, mo - 1, d, h, mi).getTime(); end = start + minutes * 60000; }
    else { start = new Date(y, mo - 1, d).getTime(); end = new Date(y, mo - 1, d + 1).getTime(); }
    const list = todos.filter((t) => t.on).map((t) => t.text.trim()).filter(Boolean);
    const result = { title: title.trim(), start, end, allDay: !hasTime, todos: list, insertTodos: canInsert && insert, target: calendars.targets.find((t) => t.id === target) || null };
    setBusy(true); setError('');
    try {
      await calendars.commit(result, draft.page || '');
      onDone?.(result);
      close();
    } catch (e) {
      // Событие в Artifact уже есть — не получилось только отправить в интеграцию.
      setError(`Событие добавлено в Artifact, но не отправлено: ${e.message}`);
      setSaved(true);
      onDone?.({ ...result, target: null });
    }
    setBusy(false);
  }

  return html`
    <div class="modal-head"><${Mono}>Календарь Artifact<//><${Serif} lead="Новое" italic="событие" size=${28} style=${{ marginTop: '6px' }} /></div>
    <div class="modal-body col" style="gap:16px">
      <input class="input" style="height:40px;font-size:15px" placeholder="Название" value=${title} onInput=${(e) => { setTitle(e.target.value); setEdited(true); }} autofocus />
      <div class="row" style="flex-wrap:wrap">
        <input class="input" type="date" style="width:auto" value=${day} onInput=${(e) => setDay(e.target.value)} />
        <label class="row" style="gap:6px"><input type="checkbox" checked=${hasTime} onChange=${(e) => setHasTime(e.target.checked)} /> Время</label>
        ${hasTime ? html`<input class="input" type="time" style="width:auto" value=${time} onInput=${(e) => setTime(e.target.value)} />
          <select class="select" style="width:auto" value=${minutes} onChange=${(e) => setMinutes(+e.target.value)}>
            ${[15, 30, 45, 60, 90, 120, 180].map((m) => html`<option value=${m}>${duration(m)}</option>`)}</select>`
          : html`<span class="muted">весь день</span>`}
      </div>
      <div class="col">
        <div class="row"><b style="font-size:13px">Задачи</b>${thinking ? html`<${Spinner} /><span class="muted small">Модель читает контекст…</span>` : null}</div>
        ${todos.map((t, i) => html`<div class="row">
          <input type="checkbox" checked=${t.on} onChange=${(e) => setTodos(todos.map((x, j) => (j === i ? { ...x, on: e.target.checked } : x)))} />
          <input class="input" value=${t.text} onInput=${(e) => setTodos(todos.map((x, j) => (j === i ? { ...x, text: e.target.value } : x)))} /></div>`)}
        <div><button class="btn small" onClick=${() => setTodos([...todos, { text: '', on: true }])}><${Icon} name="plus" /> Задача</button></div>
        ${canInsert && todos.length ? html`<label class="row" style="gap:6px"><input type="checkbox" checked=${insert} onChange=${(e) => setInsert(e.target.checked)} /> Вставить задачи чек-листом после абзаца с датой</label>` : null}
        ${note ? html`<div class="hint">${note}</div>` : null}
      </div>
      ${calendars.targets.length && push !== 'off' ? html`<div class="row"><span class="muted">Также в</span>
        <select class="select" style="width:auto;flex:1" value=${target} onChange=${(e) => setTarget(e.target.value)}>
          <option value="">Только Artifact</option>${calendars.targets.map((t) => html`<option value=${t.id}>${t.title}</option>`)}</select></div>` : null}
      ${page ? html`<div class="muted small row"><${Icon} name="link" /> В событии будет ссылка на «${S.title(page)}»</div>` : null}
      ${error ? html`<div class="error-text">${error}</div>` : null}
    </div>
    <div class="modal-foot"><button class="btn" onClick=${close}>Отмена</button>
      <button class="btn primary" disabled=${busy || !title.trim()} onClick=${save}>${saved ? 'Закрыть' : busy ? 'Сохраняю…' : 'Добавить'}</button></div>`;
}

/** «Подключите календарь к Artifact» — выбор сервиса, как окно календаря в Notion. Затем — форма выбранного сервиса. */
export function connectCalendar() {
  modal((close) => html`<${ConnectCalendar} close=${close} />`, { size: 'connect' });
}

const CHOICES = [['google', 'googlecalendar', 'Google'], ['icloud', 'icloud', 'iCloud'], ['outlook', 'outlook', 'Outlook'], ['yandex', 'yandex', 'Яндекс']];

function ConnectCalendar({ close }) {
  const pick = (provider) => { close(); addCalendarSheet(provider); };
  return html`<div class="cal-connect">
    <button class="icon-btn cal-connect-x" onClick=${close} title="Закрыть"><${Icon} name="x" /></button>
    <div class="cal-connect-art" aria-hidden="true">
      <span class="cal-connect-tile"><span class="side-logo"></span></span>
      <${Icon} name="arrow-left-right" />
      <span class="cal-connect-tile cal-connect-day"><span>${new Date().getDate()}</span></span>
    </div>
    <h2>Подключите календарь к Artifact</h2>
    <p>Встречи появятся в сайдбаре и на Главной, записи разговоров подпишутся названием события, а даты из заметок можно будет сверять с расписанием.</p>
    <div class="cal-connect-list">${CHOICES.map(([id, logo, title]) => html`
      <button class="cal-connect-btn" onClick=${() => pick(id)}><${ConnectorLogo} name=${logo} size=${20} /><span>Продолжить с ${title}</span></button>`)}</div>
    <button class="link-btn cal-connect-more" onClick=${() => pick('custom')}>Другой сервер CalDAV</button>
  </div>`;
}

export function addCalendarSheet(provider = 'yandex') {
  modal((close) => html`<${CalendarSheet} provider=${provider} close=${close} />`);
}

function CalendarSheet({ provider, close }) {
  const p = PROVIDERS[provider];
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [server, setServer] = useState(p.server || '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function connect(e) {
    e.preventDefault();
    setBusy(true); setError('');
    // Пароли приложений Яндекс и Apple показывают группами — пробелы и дефисы-разделители в них не значимы.
    const secret = p.ics ? password.trim() : password.replace(/\s/g, '');
    try { await calendars.add(email.trim(), provider, server.trim(), secret); close(); } catch (err) { setError(err.message); }
    setBusy(false);
  }
  return html`<form onSubmit=${connect}>
    <div class="modal-head"><${Mono}>Календарь<//><${Serif} lead="Подключить" italic=${p.title} size=${28} style=${{ marginTop: '6px' }} /></div>
    <div class="modal-body col" style="gap:14px">
      <div><label class="label">Почта</label><input class="input" type="email" placeholder=${p.placeholder} value=${email} onInput=${(e) => setEmail(e.target.value)} autofocus /></div>
      ${provider === 'custom' ? html`<div><label class="label">Сервер CalDAV</label><input class="input" placeholder="https://caldav.example.com/" value=${server} onInput=${(e) => setServer(e.target.value)} /></div>` : null}
      ${p.ics ? html`<div><label class="label">Секретный адрес в формате iCal</label><input class="input" type="password" placeholder="https://…/basic.ics" value=${password} onInput=${(e) => setPassword(e.target.value)} />
        <div class="hint">${p.hint} ${p.helpURL ? html`<a href=${p.helpURL} target="_blank">Открыть</a>` : null}</div></div>`
      : html`<div><label class="label">Пароль приложения</label><input class="input" type="password" placeholder="••••••••" value=${password} onInput=${(e) => setPassword(e.target.value)} />
        <div class="hint">${p.hint} ${p.helpURL ? html`<a href=${p.helpURL} target="_blank">Открыть</a>` : null}</div></div>`}
      <div class="hint">${p.ics ? 'Ссылка' : 'Пароль'} хранится на сервере Artifact в зашифрованном виде и не возвращается в браузер.</div>
      ${error ? html`<div class="error-text">${error}</div>` : null}
    </div>
    <div class="modal-foot"><button type="button" class="btn" onClick=${close}>Отмена</button>
      <button class="btn primary" disabled=${busy || !email.includes('@') || !password || (!p.ics && !server)}>${busy ? 'Проверяю…' : 'Подключить'}</button></div>
  </form>`;
}
