// «Приложения»: каталог коннекторов — модели, почта, календари, импорт — как UI/AppsView.swift и Apps/Connectors.swift.
import { useEffect, useState } from '../vendor/preact-htm.js';
import { ACTIONS, modelTitle, ollamaModels, permission, PROVIDERS } from './ai.js';
import { api, uid } from './api.js';
import { fromMarkdown, toJson } from './blocks.js';
import { calendars, PROVIDERS as CAL } from './calendar/center.js';
import { addCalendarSheet } from './calendar/sheets.js';
import { addMailSheet, editMailSheet, mail, MAIL_PROVIDERS } from './mail.js';
import * as S from './store.js';
import { confirmBox, ConnectorLogo, html, Icon, modal, Mono, pickFile, relative, SearchField, SectionHead, Serif, Spinner, toast } from './ui.js';
import { open } from './workspace.js';

const C = (id, name, logo, kind, category, summary, overview, extra = {}) => ({ id, name, logo, kind, category, summary, overview, ...extra });
const CONNECTORS = [
  C('claude', 'Claude', 'claude', { model: 'anthropic' }, 'models', 'Пересказ, редактура и задачи по страницам моделями Anthropic',
    ['Кратко пересказывайте длинные страницы, сохраняя факты и цифры', 'Переписывайте черновики яснее и короче без потери структуры', 'Выписывайте задачи и договорённости из заметок встреч чек-листом', 'Готовьте вопросы для самопроверки по конспектам'],
    { developer: 'Anthropic', website: 'https://claude.com', popular: true }),
  C('openai', 'OpenAI', 'openai', { model: 'openai' }, 'models', 'Обработка страниц моделями OpenAI по вашему ключу API',
    ['Используйте любую модель из вашего аккаунта OpenAI', 'Пересказывайте, редактируйте и разбирайте страницы на задачи'], { developer: 'OpenAI', website: 'https://openai.com' }),
  C('ai-custom', 'Другой провайдер ИИ', null, { model: 'custom' }, 'models', 'Любой API, совместимый с OpenAI: RouterAI, OpenRouter, DeepSeek',
    ['Подключите агрегатор вроде RouterAI и выберите модель — Qwen, DeepSeek, Llama и другие', 'Нужны адрес API и ключ; список моделей Artifact загрузит сам', 'Запросы идут через сервер Artifact, ключ хранится там зашифрованным']),
  C('ollama', 'Ollama', 'ollama', { model: 'ollama' }, 'models', 'Локальные модели — текст не уходит в облако',
    ['Llama, Qwen, Mistral и другие модели на вашем компьютере', 'Браузер обращается к Ollama напрямую — запустите её с OLLAMA_ORIGINS, разрешающим этот сайт'], { developer: 'Ollama', website: 'https://ollama.com' }),
  ...Object.entries(MAIL_PROVIDERS).filter(([k]) => k !== 'custom').map(([k, p]) => C('mail-' + k, p.title, p.logo, { mail: k }, 'mail', `Письма ${p.title} в едином списке Artifact`,
    ['Входящие рядом с вашими страницами', 'Локальные папки и сохранение писем страницами', 'Только чтение — на сервере почты ничего не меняется'], { disabled: p.disabled, popular: k === 'yandex' || k === 'gmail' })),
  C('mail-custom', 'Другой IMAP', null, { mail: 'custom' }, 'mail', 'Любой почтовый сервер с IMAP по TLS', ['Укажите сервер и порт — Artifact проверит вход']),
  C('cal-yandex', 'Яндекс Календарь', 'yandex', { calendar: 'yandex' }, 'calendars', 'Встречи на дашборде и события из заметок',
    ['Все календари аккаунта, повторы и переносы', 'События из дат в заметках отправляются в календарь', 'Встречи дня — на виджете «Календарь»'], { popular: true }),
  C('cal-google', 'Google Календарь', 'googlecalendar', { calendar: 'google' }, 'calendars', 'Встречи Google на дашборде — по секретной ссылке iCal',
    ['Все события календаря, повторы и переносы', 'Только чтение: Google не даёт CalDAV по паролю', 'Встречи дня — на виджете «Календарь»'], { popular: true }),
  C('cal-icloud', 'iCloud', 'icloud', { calendar: 'icloud' }, 'calendars', 'Календари Apple — по паролю для приложений',
    ['Все календари аккаунта, повторы и переносы', 'События из дат в заметках отправляются в календарь', 'Встречи дня — на виджете «Календарь»']),
  C('cal-outlook', 'Outlook', 'outlook', { calendar: 'outlook' }, 'calendars', 'Календарь Outlook — по опубликованной ссылке ICS',
    ['Все события календаря, повторы и переносы', 'Только чтение: Outlook не поддерживает CalDAV', 'Встречи дня — на виджете «Календарь»']),
  C('cal-custom', 'CalDAV', null, { calendar: 'custom' }, 'calendars', 'Nextcloud, Fastmail и любой CalDAV', ['Адрес сервера и пароль приложения — календари Artifact найдёт сам']),
  C('markdown', 'Markdown / Obsidian', 'obsidian', { importing: true }, 'importing', 'Импорт папки .md или хранилища Obsidian',
    ['Структура папок сохраняется', '[[Ссылки]] Obsidian превращаются в текст, фронтматтер отбрасывается'], { popular: true }),
  ...[['notion', 'Notion'], ['googledrive', 'Google Drive'], ['github', 'GitHub'], ['telegram', 'Telegram']]
    .map(([l, n]) => C('soon-' + l, n, l, { upcoming: true }, 'upcoming', 'Скоро в Artifact', ['Интеграция в разработке'])),
];
const CATS = { models: ['Модели ИИ', 'sparkles'], mail: ['Почта', 'mail'], calendars: ['Календари', 'calendar'], importing: ['Импорт', 'download'], upcoming: ['Скоро', 'clock'] };

const Logo = ({ c, size = 40 }) => html`<span class="logo" style=${{ width: size + 'px', height: size + 'px' }}>
  ${c.logo ? html`<${ConnectorLogo} name=${c.logo} size=${size * 0.6} />` : html`<${Icon} name=${c.kind.model ? 'sparkles' : c.kind.mail ? 'server' : 'calendar'} size=${size * 0.45} />`}</span>`;

function connected(c) {
  if (c.kind.model) return S.db.models.filter((m) => m.provider === c.kind.model);
  if (c.kind.mail) return S.db.mailAccounts.filter((a) => a.provider === c.kind.mail);
  if (c.kind.calendar) return S.db.calAccounts.filter((a) => a.provider === c.kind.calendar);
  return [];
}

// MARK: - Модели

/** Готовые адреса для провайдеров, совместимых с OpenAI. */
const AI_PRESETS = {
  routerai: { name: 'RouterAI', url: 'https://routerai.ru/api/v1', model: 'qwen/qwen4-max' },
  openrouter: { name: 'OpenRouter', url: 'https://openrouter.ai/api/v1' },
  deepseek: { name: 'DeepSeek', url: 'https://api.deepseek.com/v1', model: 'deepseek-chat' },
};

function AddModel({ provider, close }) {
  const p = PROVIDERS[provider];
  const [model, setModel] = useState(p.models[0] || '');
  const [key, setKey] = useState('');
  const [baseURL, setBaseURL] = useState('');
  const [found, setFound] = useState([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [name, setName] = useState('');
  const [loading, setLoading] = useState(false);
  const custom = provider === 'custom';
  const preset = (k) => { const x = AI_PRESETS[k]; setName(x.name); setBaseURL(x.url); setFound([]); if (x.model && !model) setModel(x.model); };
  async function loadModels() {
    setLoading(true); setError('');
    try { const l = (await api('/v1/w/ai/models', { baseURL: baseURL.trim(), key: key.trim() })).models; setFound(l); if (!l.length) setError('Провайдер не вернул список моделей — впишите идентификатор вручную.'); }
    catch (err) { setError(err.message); }
    setLoading(false);
  }
  useEffect(() => { if (provider === 'ollama') ollamaModels(baseURL).then((l) => { setFound(l); if (!model && l[0]) setModel(l[0]); }); }, [baseURL]);
  async function save(e) {
    e.preventDefault();
    setBusy(true); setError('');
    try {
      if (provider === 'ollama') { if (!(await ollamaModels(baseURL)).length) throw new Error('Ollama не ответила. Запустите её с OLLAMA_ORIGINS="' + location.origin + '"'); }
      else await api('/v1/w/ai/validate', { provider, key: key.trim(), baseURL: baseURL.trim(), model: model.trim() });
      const id = uid();
      await S.put('model', { id, provider, model: model.trim(), baseURL: baseURL.trim(), ...(custom ? { name: name.trim() || new URL(baseURL.trim()).hostname } : {}), created: Date.now() });
      if (p.needsKey) await S.setSecret(`model/${id}`, key.trim());
      if (!S.setting('ai.default')) S.setSetting('ai.default', id);
      close();
    } catch (err) { setError(err.message); }
    setBusy(false);
  }
  return html`<form onSubmit=${save}>
    <div class="modal-head"><${Mono}>Модель<//><${Serif} lead="Подключить" italic=${p.title} size=${28} style=${{ marginTop: '6px' }} /><div class="muted small" style="margin-top:4px">${p.subtitle}</div></div>
    <div class="modal-body col" style="gap:14px">
      ${custom ? html`<div class="row" style="flex-wrap:wrap;gap:6px">${Object.entries(AI_PRESETS).map(([k, x]) => html`<button type="button" class=${'pick' + (baseURL === x.url ? ' on' : '')} style="height:32px" onClick=${() => preset(k)}>${x.name}</button>`)}</div>
        <div class="row"><div style="width:150px"><label class="label">Название</label><input class="input" value=${name} onInput=${(e) => setName(e.target.value)} placeholder="RouterAI" /></div>
          <div class="grow"><label class="label">Адрес API</label><input class="input" value=${baseURL} onInput=${(e) => { setBaseURL(e.target.value); setFound([]); }} placeholder="https://routerai.ru/api/v1" /></div></div>
        <div><label class="label">Ключ API</label><input class="input" type="password" value=${key} onInput=${(e) => setKey(e.target.value)} placeholder="sk-…" />
          <div class="hint">Подойдёт любой сервис с API как у OpenAI (/models и /chat/completions). При подключении Artifact сделает пробный запрос на один токен. Ключ хранится на сервере Artifact зашифрованным; в браузер он не возвращается.</div></div>` : null}
      <div><label class="label">Модель</label>
        <div class="row"><input class="input grow" list="models" value=${model} onInput=${(e) => setModel(e.target.value)} placeholder=${custom ? 'например qwen/qwen3-max' : provider === 'openai' ? 'gpt-…' : 'qwen3:4b'} />
          ${custom ? html`<button type="button" class="btn" disabled=${loading || !baseURL.trim() || !key.trim()} onClick=${loadModels}>${loading ? html`<${Spinner} />` : html`<${Icon} name="refresh-cw" />`} Загрузить список</button>` : null}</div>
        ${custom && found.length ? html`<div class="hint">Моделей: ${found.length}${found.some((m) => /qwen/i.test(m)) ? ` · Qwen: ${found.filter((m) => /qwen/i.test(m)).slice(0, 4).join(', ')}${found.filter((m) => /qwen/i.test(m)).length > 4 ? '…' : ''}` : ''} — начните вводить название, чтобы найти нужную.</div>` : null}
        <datalist id="models">${[...p.models, ...found].map((m) => html`<option value=${m}>${modelTitle({ model: m })}</option>`)}</datalist></div>
      ${custom ? null : p.needsKey ? html`<div><label class="label">Ключ API</label><input class="input" type="password" value=${key} onInput=${(e) => setKey(e.target.value)} placeholder="sk-…" />
        <div class="hint">Ключ проверяется и хранится на сервере Artifact зашифрованным; в браузер он не возвращается.</div></div>`
        : html`<div><label class="label">Адрес Ollama</label><input class="input" value=${baseURL} onInput=${(e) => setBaseURL(e.target.value)} placeholder="http://localhost:11434" />
        <div class="hint">${found.length ? `Найдено моделей: ${found.length}` : `Не отвечает. Запустите: OLLAMA_ORIGINS="${location.origin}" ollama serve`}</div></div>`}
      ${error ? html`<div class="error-text">${error}</div>` : null}
    </div>
    <div class="modal-foot"><button type="button" class="btn" onClick=${close}>Отмена</button><button class="btn primary" disabled=${busy || !model.trim() || (p.needsKey && !key.trim()) || (custom && !baseURL.trim())}>${busy ? 'Проверяю…' : 'Подключить'}</button></div>
  </form>`;
}

// MARK: - Импорт

/** Папка с Markdown (в т.ч. хранилище Obsidian) — в новое пространство с той же структурой папок. */
async function importMarkdown() {
  const files = (await pickFile('', false, true)) || [];
  const md = files.filter((f) => /\.(md|markdown|txt)$/i.test(f.name));
  if (!md.length) return toast('В папке нет файлов .md', true);
  const root = md[0].webkitRelativePath.split('/')[0];
  const space = S.createSpace(root, '📥');
  const folders = {};
  const folderFor = (path) => {
    if (!path) return null;
    if (folders[path]) return folders[path];
    const i = path.lastIndexOf('/');
    const parent = folderFor(i > 0 ? path.slice(0, i) : '');
    return (folders[path] = S.createFolder(space, parent, path.slice(i + 1)));
  };
  for (const f of md) {
    const rel = f.webkitRelativePath.split('/').slice(1);
    const name = rel.pop().replace(/\.(md|markdown|txt)$/i, '');
    let body = await f.text();
    body = body.replace(/^---\n[\s\S]*?\n---\n/, '').replace(/\[\[([^\]|]+)\|?([^\]]*)\]\]/g, '$1');
    S.createPage(space, folderFor(rel.join('/')), name, toJson(fromMarkdown(body)));
  }
  await S.flushPages();
  toast(`Импортировано страниц: ${md.length}`);
  open({ type: 'space', id: space });
}

// MARK: - Карточка коннектора

function openCard(c) { modal((close) => html`<${Card} c=${c} close=${close} />`, { size: 'wide' }); }

function Card({ c, close }) {
  S.useData();
  const list = connected(c);
  const action = () => {
    if (c.kind.model) modal((cl) => html`<${AddModel} provider=${c.kind.model} close=${cl} />`);
    else if (c.kind.mail) addMailSheet(c.kind.mail);
    else if (c.kind.calendar) addCalendarSheet(c.kind.calendar);
    else if (c.kind.importing) { close(); importMarkdown(); }
  };
  const provider = c.kind.model;
  return html`<div class="modal-head row" style="align-items:flex-start"><${Logo} c=${c} size=${56} />
      <div class="grow" style="margin-left:6px"><div class="serif" style="font-size:28px">${c.name}</div><div class="muted">${c.summary}</div>
        ${c.developer ? html`<div class="faint small">${c.developer}${c.website ? html` · <a href=${c.website} target="_blank">сайт</a>` : ''}</div>` : null}</div>
      <button class="icon-btn" onClick=${close}><${Icon} name="x" /></button></div>
    <div class="modal-body col" style="gap:18px">
      <div><button class="btn primary" disabled=${c.kind.upcoming || c.disabled} onClick=${action}>${c.kind.upcoming || c.disabled ? 'Скоро' : c.kind.importing ? 'Выбрать папку…' : list.length ? 'Подключить ещё' : 'Подключить'}</button></div>
      ${list.length ? html`<div><div class="set-title">Подключено</div><div class="set-group">${list.map((x) => html`<div class="set-row">
        <div class="grow"><div>${x.email || modelTitle(x)}${provider && (S.setting('ai.default') === x.id) ? html` <span class="badge">по умолчанию</span>` : ''}</div>
          <div>${x.error ? html`<span class="error-text">${x.error}</span>` : x.lastSync ? 'Обновлено ' + relative(x.lastSync) : provider ? (x.name || PROVIDERS[provider].title) : ''}</div></div>
        ${provider && S.setting('ai.default') !== x.id ? html`<button class="btn small" onClick=${() => S.setSetting('ai.default', x.id)}>По умолчанию</button>` : null}
        ${c.kind.mail ? html`<button class="btn small" onClick=${() => editMailSheet(x.id)}>Настроить</button><button class="btn small" onClick=${() => mail.sync(x.id)}>Обновить</button>` : null}
        ${c.kind.calendar ? html`<button class="btn small" onClick=${() => calendars.sync(x.id)}>${calendars.syncing.has(x.id) ? html`<${Spinner} />` : 'Обновить'}</button>` : null}
        <button class="btn small danger" onClick=${async () => {
          if (!await confirmBox(`Отключить «${x.email || modelTitle(x)}»?`, 'Пароль или ключ будет удалён с сервера Artifact.', { ok: 'Отключить' })) return;
          if (c.kind.calendar) calendars.remove(x.id); else await S.remove(c.kind.model ? 'model' : 'mailAccount', x.id);
          if (provider && S.setting('ai.default') === x.id) S.setSetting('ai.default', null);
          if (c.kind.mail) mail.reload();
        }}>Отключить</button></div>`)}</div></div>` : null}
      <div><div class="set-title">Что умеет</div><ul style="margin:0;padding-left:18px;line-height:1.7">${c.overview.map((o) => html`<li>${o}</li>`)}</ul></div>
      ${provider ? html`<div><div class="set-title">Разрешения</div><div class="set-group">${Object.entries(ACTIONS).map(([a, x]) => html`<div class="set-row">
        <div class="grow"><div>${x.title}</div><div>${x.detail}</div></div>
        <select class="select" style="width:auto" value=${permission(a, provider)} onChange=${(e) => S.setSetting(`connector.${provider}.tool.${a}`, e.target.value === 'allow' ? null : e.target.value)}>
          <option value="allow">Разрешить</option><option value="ask">Всегда спрашивать</option><option value="off">Отключить</option></select></div>`)}</div></div>` : null}
    </div>`;
}

export function AppsView() {
  S.useData();
  const [cat, setCat] = useState('all');
  const [q, setQ] = useState('');
  const list = CONNECTORS.filter((c) => (cat === 'all' || c.category === cat) && (!q || (c.name + c.summary).toLowerCase().includes(q.toLowerCase())));
  const popular = CONNECTORS.filter((c) => c.popular);
  return html`<div class="scroll"><div class="section">
    <${SectionHead} label="Приложения" title="Подключите" italic="своё" subtitle="Модели, почта, календари и импорт — всё собирается в Artifact." />
    <div class="row" style="flex-wrap:wrap;margin-bottom:20px"><div style="width:260px"><${SearchField} value=${q} onInput=${setQ} placeholder="Поиск по каталогу" /></div>
      <div class="seg">${[['all', 'Все'], ...Object.entries(CATS).map(([k, [t]]) => [k, t])].map(([k, t]) => html`<button class=${cat === k ? 'on' : ''} onClick=${() => setCat(k)}>${t}</button>`)}</div></div>
    ${cat === 'all' && !q ? html`<div class="set-title">Популярное</div><div class="conn-grid" style="margin-bottom:26px">${popular.map((c) => tile(c))}</div>` : null}
    ${Object.entries(CATS).filter(([k]) => cat === 'all' || cat === k).map(([k, [t, icon]]) => { const items = list.filter((c) => c.category === k); return items.length ? html`
      <div class="row set-title" style="margin-top:8px"><${Icon} name=${icon} /> ${t}</div><div class="conn-grid" style="margin-bottom:22px">${items.map((c) => tile(c))}</div>` : null; })}
  </div></div>`;
}

function tile(c) {
  const n = connected(c).length;
  return html`<button class=${'conn' + (c.kind.upcoming || c.disabled ? ' off' : '')} onClick=${() => openCard(c)}>
    <${Logo} c=${c} /><div class="grow"><div class="row"><b class="grow">${c.name}</b>${n ? html`<span class="chip" style="--c:#30D158">Подключено${n > 1 ? ' · ' + n : ''}</span>` : c.kind.upcoming || c.disabled ? html`<span class="faint small">скоро</span>` : null}</div>
      <div class="muted small" style="margin-top:3px">${c.summary}</div></div></button>`;
}
