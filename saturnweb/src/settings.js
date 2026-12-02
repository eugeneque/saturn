// Настройки — окно поверх приложения с разделами, как UI/SettingsView.swift и UI/AISettings.swift.
import { useEffect, useRef, useState } from '../vendor/preact-htm.js';
import { MOTION, motion } from './motion.js';
import { modelTitle } from './ai.js';
import { api, upload } from './api.js';
import { isPro, saveProfile, signOut, useAccount } from './account.js';
import { markdown } from './blocks.js';
import { calendars } from './calendar/center.js';
import { mail } from './mail.js';
import { squareImage } from './onboarding.js';
import * as S from './store.js';
import { Avatar, html, Icon, PAINTS, paintHex, pickFile, relative, Spinner, toast, Toggle } from './ui.js';
import { closeSettings, open } from './workspace.js';

/** Разделы настроек группами, как в навигации слева: [id, название, значок, описание, слова для поиска]. */
const GROUPS = [
  { items: [['profile', 'Профиль', 'circle-user', 'Как вас видят соавторы: фото, имя и никнейм.', 'аватар фото имя никнейм почта email цвет аккаунт']] },
  { title: 'Предпочтения', items: [
    ['general', 'Оформление', 'palette', 'Тема, цвет акцента и фон «Обзора».', 'тема светлая тёмная системная акцент цвет фон обзор уведомления горячие клавиши'],
    ['saturn', 'Artifact', 'sparkles', 'Основной цвет и записи встреч.', 'встречи запись микрофон цвет'],
    ['ai', 'Автоматизация и ИИ', 'wand-sparkles', 'Что Artifact делает сам: даты, задачи, разбор встреч.', 'даты задачи встречи модель календарь ии'],
  ] },
  { title: 'Подключения', items: [
    ['models', 'Модели', 'cpu', 'Языковые модели для автоматики и встреч.', 'claude openai ollama routerai qwen openrouter модель ключ'],
    ['mail', 'Почта', 'mail', 'Подключённые ящики и проверка почты.', 'ящик imap письма'],
    ['mcp', 'Агенты и MCP', 'waypoints', 'Доступ внешних агентов к вашим страницам.', 'mcp агенты токен запись'],
  ] },
  { title: 'Аккаунт', items: [
    ['subscription', 'Подписка', 'credit-card', 'Ваш план и выход из аккаунта.', 'pro план оплата выйти'],
    ['privacy', 'Данные и приватность', 'shield', 'Где хранятся данные, экспорт и кэш.', 'экспорт архив markdown кэш данные'],
    ['about', 'О приложении', 'info', 'Версия, сервер и приложения для компьютера.', 'версия сервер mac скачать'],
  ] },
];
const SECTIONS = GROUPS.flatMap((g) => g.items);

/** Раньше настройки были окном поверх; теперь — отдельная страница. Старые вызовы ведут на неё. */
export const openSettings = (section) => open({ type: 'settings', id: section || 'general' });

import { BgPicker } from './overview-bg.js';

const Row = ({ title, detail, children }) => html`<div class="set-row"><div class="grow"><div class="set-row-title">${title}</div>${detail ? html`<div class="set-row-detail">${detail}</div>` : null}</div>${children ? html`<div class="set-row-ctl">${children}</div>` : null}</div>`;
const Card = ({ title, detail, children }) => html`${title ? html`<div class="set-card-head"><h2>${title}</h2>${detail ? html`<p>${detail}</p>` : null}</div>` : null}<div class="set-group">${children}</div>`;
const flag = (key, def = true) => (S.setting(key) == null ? def : S.setting(key) !== '0');
const FlagRow = ({ k, title, detail, def = true }) => html`<${Row} title=${title} detail=${detail}><${Toggle} on=${flag(k, def)} onChange=${(v) => S.setSetting(k, v ? '1' : '0')} /><//>`;

/** Тема оформления: '' — как в системе. Применяется сразу (main.js слушает событие). */
export function setTheme(t) { S.setSetting('appearance.theme', t || null); dispatchEvent(new Event('saturn:theme')); }
export const THEMES = [['', 'Системная', 'monitor'], ['light', 'Светлая', 'sun'], ['dark', 'Тёмная', 'moon-star']];

export function SettingsPage({ section }) {
  S.useData();
  const a = useAccount();
  const [q, setQ] = useState('');
  const current = SECTIONS.find((x) => x[0] === section) || SECTIONS.find((x) => x[0] === 'general');
  const go = (r) => open(r);
  const pick = (id) => open({ type: 'settings', id });
  // Смена раздела: меню стоит на месте, прокрутка — к началу, содержимое проявляется пружиной Motion.
  const mainRef = useRef(null);
  const first = useRef(true);
  useEffect(() => {
    const main = mainRef.current;
    if (!main) return;
    if (first.current) { first.current = false; return; }
    main.scrollTop = 0;
    motion(main.firstElementChild, { opacity: [0, 1], transform: ['translateY(6px)', 'translateY(0px)'] },
      { opacity: { duration: MOTION.base, ease: MOTION.ease }, transform: { type: 'spring', stiffness: 380, damping: 34, mass: 0.8 } });
  }, [current[0]]);
  const onTheme = () => dispatchEvent(new Event('saturn:theme'));
  const needle = q.trim().toLowerCase();
  const fits = (it) => !needle || (it[1] + ' ' + it[3] + ' ' + it[4]).toLowerCase().includes(needle);
  const user = a.me?.user || {};
  const Swatches = ({ k, def, skip = [] }) => html`<div class="row" style="gap:6px">${Object.keys(PAINTS).filter((p) => !skip.includes(p)).map((p) => html`
    <button class=${'swatch' + ((S.setting(k) || def) === p ? ' on' : '')} title=${PAINTS[p].title} style=${{ background: p === 'agent' ? '#1F8A8A' : paintHex(p) }}
      onClick=${() => { S.setSetting(k, p); onTheme(); }}></button>`)}</div>`;

  const body = {
    general: () => html`
      <${Card} title="Тема" detail="Как выглядит Artifact на этом и других ваших устройствах.">
        <div class="set-themes">${THEMES.map(([k, t, i]) => html`<button class=${'set-theme' + ((S.setting('appearance.theme') || '') === k ? ' on' : '')} onClick=${() => setTheme(k)}>
          <span class=${'set-theme-prev t-' + (k || 'system')}><i></i><i></i><i></i></span><span class="row" style="gap:7px"><${Icon} name=${i} />${t}</span></button>`)}</div>
        <${Row} title="Цвет акцента" detail="Кнопки, ссылки и выделение"><${Swatches} k="saturn.planet" def="sky" /><//>
      <//>
      <${Card} title="Фон «Обзора»" detail="Градиент, готовый фон или своё фото за приветствием и виджетами личного пространства.">
        <div class="set-bgp"><${BgPicker} /></div>
      <//>
      <${Card} title="Система">
        <${Row} title="Уведомления" detail="Конец фокус-сессии и напоминания"><button class="btn" onClick=${() => Notification.requestPermission().then((p) => toast(p === 'granted' ? 'Уведомления включены' : 'Браузер не разрешил уведомления'))}>Разрешить</button><//>
        <${Row} title="Горячие клавиши" detail="⌘K — поиск, ⌘. — настройки, ⌘\\ — сайдбар, ⌃1…⌃9 — пространства" />
      <//>`,
    profile: () => html`<${Profile} />`,
    saturn: () => html`<div class="set-group">
      <${Row} title="Основной цвет" detail="Акцент приложения и карточек Главной"><${Swatches} k="saturn.planet" def="sky" /><//>
      <${FlagRow} k="meetings.offer" title="Записи встреч" detail="Кнопка «Записать встречу» в сайдбаре: микрофон и звук вкладки со звонком" />
    </div>`,
    ai: () => html`<div class="muted" style="margin-bottom:14px">${S.db.models.length ? `Работает подключённая модель: ${modelTitle(S.db.models.find((m) => m.id === S.setting('ai.default')) || S.db.models[0])}.` : 'Автоматика с моделью включится, когда вы подключите модель в «Приложениях».'}</div>
      <div class="set-group">
      <${FlagRow} k="ai.dates" title="Даты в заметках" detail="Подсвечивать даты в тексте и сверять с календарём (без модели)" />
      <${FlagRow} k="ai.todos" title="Задачи к событию" detail="Модель читает абзац с датой, чтобы назвать событие и собрать задачи" />
      <${FlagRow} k="ai.meetings" title="Анализ встреч" detail="Саммари, задачи и «Спросить о встрече» по расшифровке" />
      <${FlagRow} k="ai.meetingDates" title="Даты из встреч" detail="Предлагать внести в календарь договорённости со встречи" />
      ${S.db.models.length > 1 ? html`<${Row} title="Модель для встреч" detail="Чем разбирать записи встреч"><select class="select" style="width:auto;max-width:300px" value=${S.setting('ai.meetingModel') || ''} onChange=${(e) => S.setSetting('ai.meetingModel', e.target.value || null)}>
        <option value="">Модель по умолчанию</option>${S.db.models.map((m) => html`<option value=${m.id}>${modelTitle(m)}</option>`)}</select><//>` : null}
      <${Row} title="Отправлять события в календари" detail="Яндекс Календарь и CalDAV"><select class="select" style="width:auto" value=${S.setting('cal.push') || 'ask'} onChange=${(e) => S.setSetting('cal.push', e.target.value)}>
        <option value="off">Не предлагать</option><option value="ask">Предлагать</option><option value="auto">Всегда</option></select><//>
      ${calendars.targets.length ? html`<${Row} title="Календарь по умолчанию"><select class="select" style="width:auto;max-width:300px" value=${S.setting('cal.target') || ''} onChange=${(e) => S.setSetting('cal.target', e.target.value)}>
        ${calendars.targets.map((t) => html`<option value=${t.id}>${t.title}</option>`)}</select><//>` : null}
    </div>`,
    models: () => html`<div class="set-group">${S.db.models.map((m) => html`<${Row} title=${modelTitle(m)} detail=${{ anthropic: 'Claude', openai: 'OpenAI', ollama: 'Ollama', custom: m.name || 'Другой провайдер' }[m.provider]}>
      ${S.setting('ai.default') === m.id ? html`<span class="badge">по умолчанию</span>` : html`<button class="btn small" onClick=${() => S.setSetting('ai.default', m.id)}>По умолчанию</button>`}<//>`)}
      <${Row} title=${S.db.models.length ? 'Ещё модель' : 'Модели не подключены'} detail="Claude, OpenAI или локальная Ollama"><button class="btn" onClick=${() => go({ type: 'apps' })}>Открыть «Приложения»</button><//></div>`,
    mail: () => html`<div class="set-group">${S.db.mailAccounts.map((x) => html`<${Row} title=${x.email} detail=${x.error || (x.lastSync ? 'Обновлено ' + relative(x.lastSync) : '')}>
      <button class="btn small" onClick=${() => go({ type: 'mail' })}>Открыть</button><//>`)}
      <${Row} title="Проверка почты" detail="Каждые 5 минут, пока Artifact открыт"><button class="btn" onClick=${() => mail.sync()}>Проверить сейчас</button><//>
      <${Row} title="Подключить ящик"><button class="btn" onClick=${() => go({ type: 'apps' })}>Открыть «Приложения»</button><//></div>`,
    mcp: () => html`<div class="set-group">
      <${FlagRow} k="mcp.enabled" title="Доступ агентов" detail="Агенты с токеном могут искать и читать страницы" />
      <${FlagRow} k="mcp.write" def=${false} title="Разрешить запись" detail="Создание и дописывание страниц агентами" />
      <${Row} title="Подключение и журнал"><button class="btn" onClick=${() => go({ type: 'mcp' })}>Artifact MCP</button><//></div>`,
    privacy: () => html`<${Privacy} />`,
    subscription: () => html`<div class="set-group">
      <${Row} title=${isPro() ? 'Artifact Pro' : 'Бесплатный план'} detail=${a.me?.plan?.until ? 'До ' + new Date(a.me.plan.until).toLocaleDateString('ru') : ''}><button class="btn" onClick=${() => go({ type: 'pro' })}>Подробнее</button><//>
      <${Row} title="Аккаунт" detail=${a.me?.user?.email}><button class="btn danger" onClick=${() => signOut()}>Выйти</button><//></div>`,
    about: () => html`<div class="set-group">
      <${Row} title="Artifact для браузера" detail="Версия 0.1.0 · та же база, что и в приложениях" />
      <${Row} title="Сервер" detail=${location.origin} />
      <${Row} title="Приложение для Mac" detail="Сатурн в вырезе камеры, встречи и локальные модели"><a class="btn" href="/download/Saturn.dmg">Скачать</a><//></div>`,
  };
  return html`<div class="setp">
    <nav class="setp-nav" aria-label="Разделы настроек">
      <button class="setp-back" onClick=${closeSettings}><${Icon} name="chevron-left" />Назад</button>
      <label class="setp-search"><${Icon} name="search" /><input value=${q} onInput=${(e) => setQ(e.target.value)} placeholder="Поиск…" aria-label="Поиск по настройкам" /></label>
      ${GROUPS.map((g, gi) => { const items = g.items.filter(fits); return items.length ? html`<div key=${gi} class="setp-group">
        ${g.title ? html`<div class="setp-h">${g.title}</div>` : null}
        ${items.map(([k, t, i]) => html`<button key=${k} class=${'setp-item' + (k === current[0] ? ' on' : '')} onClick=${() => pick(k)}>
          ${k === 'profile' ? html`<${Avatar} name=${user.name} color=${S.setting('profile.color')} photo=${S.setting('profile.avatar')} size=${20} />` : html`<${Icon} name=${i} />`}
          <span class="ellipsis">${k === 'profile' ? user.name || t : t}</span></button>`)}</div>` : null; })}
      ${needle && !SECTIONS.some(fits) ? html`<div class="setp-empty">Ничего не нашлось</div>` : null}
    </nav>
    <main class="setp-main" ref=${mainRef}><div class="setp-inner" key=${current[0]}>
      <header class="setp-title"><h1>${current[1]}</h1><p>${current[3]}</p></header>
      ${body[current[0]]()}
    </div></main>
  </div>`;
}

function Profile() {
  const a = useAccount();
  const u = a.me?.user || {};
  const [name, setName] = useState(u.name || '');
  const [nick, setNick] = useState(u.nickname || '');
  const color = S.setting('profile.color') || 'sky';
  const photo = S.setting('profile.avatar') || '';
  const choose = async () => { const f = await pickFile('image/*'); if (f) { const r = await upload(await squareImage(f)); S.setSetting('profile.avatar', r.url); } };
  const dirty = name.trim() !== (u.name || '') || nick !== (u.nickname || '');
  return html`<${Card}>
      <${Row} title="Фото" detail="Квадратная картинка — её видят соавторы в комментариях и задачах.">
        <div class="row" style="gap:8px">${photo ? html`<button class="btn small" onClick=${() => S.setSetting('profile.avatar', null)}>Убрать</button>` : null}
          <button class="set-avatar" onClick=${choose} title="Выбрать фото"><${Avatar} name=${u.name} color=${color} photo=${photo} size=${44} /></button></div><//>
      <${Row} title="Имя" detail="Полное имя, как его видят другие."><input class="input set-input" value=${name} maxLength="100" onInput=${(e) => setName(e.target.value)} /><//>
      <${Row} title="Никнейм" detail="3–24 символа: латиница, цифры, точка и подчёркивание."><input class="input set-input" value=${nick} onInput=${(e) => setNick(e.target.value.toLowerCase().replace(/[^a-z0-9_.]/g, ''))} /><//>
      <${Row} title="Почта" detail="Адрес, с которым вы входите в Artifact."><span class="set-value">${u.email}</span><//>
      <${Row} title="Цвет аватара" detail="Фон буквы, пока фото нет."><div class="row" style="gap:6px">${Object.keys(PAINTS).filter((p) => p !== 'agent').map((p) => html`<button class=${'swatch' + (color === p ? ' on' : '')} style=${{ background: paintHex(p) }} onClick=${() => S.setSetting('profile.color', p)}></button>`)}</div><//>
    <//>
    <div class="set-actions">${a.error ? html`<span class="error-text grow">${a.error}</span>` : html`<span class="grow"></span>`}
      <button class="btn primary" disabled=${!dirty || a.busy || nick.length < 3 || !name.trim()} onClick=${async () => { if (await saveProfile(name.trim(), nick)) toast('Сохранено'); }}>Сохранить</button></div>`;
}

function Privacy() {
  const [busy, setBusy] = useState(false);
  /** Вся база — архивом Markdown-файлов по пространствам и папкам (без сторонних библиотек: .zip без сжатия). */
  async function exportAll() {
    setBusy(true);
    try {
      await S.flushPages();
      const files = [];
      for (const p of S.db.pages) {
        const doc = await S.loadPage(p.id);
        const dir = [S.space(p.spaceId)?.name || 'Без пространства', ...S.folderPath(p.folderId).map((f) => f.name)].map(safe).join('/');
        files.push([`${dir}/${safe(S.title(p))}.md`, `# ${S.title(p)}\n\n${markdown(doc.content)}\n`]);
      }
      const a = document.createElement('a');
      a.href = URL.createObjectURL(zip(files));
      a.download = `Artifact ${new Date().toISOString().slice(0, 10)}.zip`;
      a.click();
    } catch (e) { toast(e.message, true); }
    setBusy(false);
  }
  return html`<div class="set-group">
    <${Row} title="Где хранятся данные" detail=${`Страницы, настройки и кэш почты — на сервере Artifact (${location.host}); пароли и ключи — зашифрованными. В браузере — только вкладки и кэш календарей.`} />
    <${Row} title="Экспорт" detail="Все страницы — архивом Markdown по пространствам и папкам"><button class="btn" disabled=${busy} onClick=${exportAll}>${busy ? html`<${Spinner} />` : null} Экспортировать…</button><//>
    <${Row} title="Кэш этого браузера" detail="Вкладки, свёрнутые папки, события календарей"><button class="btn" onClick=${() => { Object.keys(localStorage).filter((k) => k.startsWith('saturn.') && k !== 'saturn.token' && k !== 'saturn.me').forEach((k) => localStorage.removeItem(k)); toast('Очищено'); }}>Очистить</button><//>
  </div>`;
}

const safe = (s) => String(s).replace(/[\\/:*?"<>|]/g, '_').slice(0, 120) || 'Без названия';

/** Минимальный ZIP (метод store) с CRC-32 — для экспорта без зависимостей. */
function zip(files) {
  const enc = new TextEncoder();
  const table = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
  const crc = (b) => { let c = 0xFFFFFFFF; for (const x of b) c = table[(c ^ x) & 0xFF] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; };
  const parts = [], central = [];
  let offset = 0;
  for (const [name, text] of files) {
    const n = enc.encode(name), d = enc.encode(text), c = crc(d);
    const h = new DataView(new ArrayBuffer(30));
    h.setUint32(0, 0x04034b50, true); h.setUint16(4, 20, true); h.setUint16(6, 0x0800, true); h.setUint32(14, c, true);
    h.setUint32(18, d.length, true); h.setUint32(22, d.length, true); h.setUint16(26, n.length, true);
    parts.push(h, n, d);
    const e = new DataView(new ArrayBuffer(46));
    e.setUint32(0, 0x02014b50, true); e.setUint16(4, 20, true); e.setUint16(6, 20, true); e.setUint16(8, 0x0800, true); e.setUint32(16, c, true);
    e.setUint32(20, d.length, true); e.setUint32(24, d.length, true); e.setUint16(28, n.length, true); e.setUint32(42, offset, true);
    central.push(e, n);
    offset += 30 + n.length + d.length;
  }
  const size = central.reduce((s, x) => s + x.byteLength, 0);
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true); end.setUint16(8, files.length, true); end.setUint16(10, files.length, true);
  end.setUint32(12, size, true); end.setUint32(16, offset, true);
  return new Blob([...parts, ...central, end], { type: 'application/zip' });
}
