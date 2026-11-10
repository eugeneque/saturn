// Настройки — окно поверх приложения с разделами, как UI/SettingsView.swift и UI/AISettings.swift.
import { useState } from '../vendor/preact-htm.js';
import { modelTitle } from './ai.js';
import { api, upload } from './api.js';
import { isPro, saveProfile, signOut, useAccount } from './account.js';
import { markdown } from './blocks.js';
import { calendars } from './calendar/center.js';
import { mail } from './mail.js';
import { squareImage } from './onboarding.js';
import * as S from './store.js';
import { accentFor, Avatar, html, Icon, modal, PAINTS, paintHex, pickFile, relative, Spinner, toast, Toggle } from './ui.js';
import { closeSettings, open } from './workspace.js';

const SECTIONS = [
  ['general', 'Общее', 'settings'], ['profile', 'Профиль', 'circle-user'], ['saturn', 'Saturn', 'sparkles'], ['ai', 'Автоматизация и ИИ', 'wand-sparkles'],
  ['models', 'Модели', 'cpu'], ['mail', 'Почта', 'mail'], ['mcp', 'Агенты и MCP', 'waypoints'], ['privacy', 'Данные и приватность', 'shield'],
  ['subscription', 'Подписка', 'credit-card'], ['about', 'О приложении', 'info'],
];

let closer = null;
export function openSettings(section, onTheme) {
  closer?.();
  closer = modal((close) => html`<${Settings} initial=${section} close=${close} onTheme=${onTheme} />`, { size: 'xwide', onClose: () => { closer = null; closeSettings(); } });
}

const Row = ({ title, detail, children }) => html`<div class="set-row"><div class="grow"><div>${title}</div>${detail ? html`<div>${detail}</div>` : null}</div>${children}</div>`;
const flag = (key, def = true) => (S.setting(key) == null ? def : S.setting(key) !== '0');
const FlagRow = ({ k, title, detail, def = true }) => html`<${Row} title=${title} detail=${detail}><${Toggle} on=${flag(k, def)} onChange=${(v) => S.setSetting(k, v ? '1' : '0')} /><//>`;

function Settings({ initial, close, onTheme }) {
  const [section, setSection] = useState(initial || 'general');
  S.useData();
  const a = useAccount();
  const go = (r) => { close(); open(r); };
  const Swatches = ({ k, def, skip = [] }) => html`<div class="row" style="gap:6px">${Object.keys(PAINTS).filter((p) => !skip.includes(p)).map((p) => html`
    <button class=${'swatch' + ((S.setting(k) || def) === p ? ' on' : '')} title=${PAINTS[p].title} style=${{ background: p === 'agent' ? '#1F8A8A' : paintHex(p) }}
      onClick=${() => { S.setSetting(k, p); onTheme?.(); }}></button>`)}</div>`;

  const body = {
    general: () => html`<div class="set-group">
      <${Row} title="Оформление" detail="Как в системе, светлое или тёмное"><div class="seg">${[['', 'Системное'], ['light', 'Светлое'], ['dark', 'Тёмное']].map(([k, t]) => html`
        <button class=${(S.setting('appearance.theme') || '') === k ? 'on' : ''} onClick=${() => { S.setSetting('appearance.theme', k || null); onTheme?.(); }}>${t}</button>`)}</div><//>
      <${Row} title="Цвет акцента" detail="Основной цвет Saturn — кнопки, ссылки, выделение"><${Swatches} k="saturn.planet" def="sky" /><//>
      <${Row} title="Уведомления" detail="Конец фокус-сессии и напоминания"><button class="btn" onClick=${() => Notification.requestPermission().then((p) => toast(p === 'granted' ? 'Уведомления включены' : 'Браузер не разрешил уведомления'))}>Разрешить</button><//>
      <${Row} title="Горячие клавиши" detail="⌥T — новая вкладка, ⌥W — закрыть, ⌃Tab — следующая, ⌘K — поиск" />
    </div>`,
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
      <div style="padding:12px 0"><div style="font-weight:500">Словарь имён и терминов</div>
        <div class="muted" style="font-size:12.5px;margin:4px 0 8px">Одна строка — фамилия, имя или термин так, как они пишутся; после « — » можно пояснить, кто это: «Кордюкова Елена — HR». Расшифровка исправляет похожие на слух слова («Гардюкова» → «Кордюкова»), а модель подписывает задачи правильными именами. Участники из календаря добавляются сами.</div>
        <textarea class="textarea" rows="6" style="width:100%" placeholder=${'Кордюкова Елена — HR\nГолубский Андрей\nМиртек\nBitrix'} defaultValue=${S.setting('meetings.glossary') || ''}
          onBlur=${(e) => S.setSetting('meetings.glossary', e.target.value.trim() ? e.target.value : null)}></textarea></div>
      <${Row} title="Отправлять события в календари" detail="Яндекс Календарь и CalDAV"><select class="select" style="width:auto" value=${S.setting('cal.push') || 'ask'} onChange=${(e) => S.setSetting('cal.push', e.target.value)}>
        <option value="off">Не предлагать</option><option value="ask">Предлагать</option><option value="auto">Всегда</option></select><//>
      ${calendars.targets.length ? html`<${Row} title="Календарь по умолчанию"><select class="select" style="width:auto;max-width:300px" value=${S.setting('cal.target') || ''} onChange=${(e) => S.setSetting('cal.target', e.target.value)}>
        ${calendars.targets.map((t) => html`<option value=${t.id}>${t.title}</option>`)}</select><//>` : null}
    </div>`,
    models: () => html`<div class="set-group">${S.db.models.map((m) => html`<${Row} title=${modelTitle(m)} detail=${{ anthropic: 'Claude', openai: 'OpenAI', ollama: 'Ollama' }[m.provider]}>
      ${S.setting('ai.default') === m.id ? html`<span class="badge">по умолчанию</span>` : html`<button class="btn small" onClick=${() => S.setSetting('ai.default', m.id)}>По умолчанию</button>`}<//>`)}
      <${Row} title=${S.db.models.length ? 'Ещё модель' : 'Модели не подключены'} detail="Claude, OpenAI или локальная Ollama"><button class="btn" onClick=${() => go({ type: 'apps' })}>Открыть «Приложения»</button><//></div>`,
    mail: () => html`<div class="set-group">${S.db.mailAccounts.map((x) => html`<${Row} title=${x.email} detail=${x.error || (x.lastSync ? 'Обновлено ' + relative(x.lastSync) : '')}>
      <button class="btn small" onClick=${() => go({ type: 'mail' })}>Открыть</button><//>`)}
      <${Row} title="Проверка почты" detail="Каждые 5 минут, пока Saturn открыт"><button class="btn" onClick=${() => mail.sync()}>Проверить сейчас</button><//>
      <${Row} title="Подключить ящик"><button class="btn" onClick=${() => go({ type: 'apps' })}>Открыть «Приложения»</button><//></div>`,
    mcp: () => html`<div class="set-group">
      <${FlagRow} k="mcp.enabled" title="Доступ агентов" detail="Агенты с токеном могут искать и читать страницы" />
      <${FlagRow} k="mcp.write" def=${false} title="Разрешить запись" detail="Создание и дописывание страниц агентами" />
      <${Row} title="Подключение и журнал"><button class="btn" onClick=${() => go({ type: 'mcp' })}>Saturn MCP</button><//></div>`,
    privacy: () => html`<${Privacy} />`,
    subscription: () => html`<div class="set-group">
      <${Row} title=${isPro() ? 'Saturn Pro' : 'Бесплатный план'} detail=${a.me?.plan?.until ? 'До ' + new Date(a.me.plan.until).toLocaleDateString('ru') : ''}><button class="btn" onClick=${() => go({ type: 'pro' })}>Подробнее</button><//>
      <${Row} title="Аккаунт" detail=${a.me?.user?.email}><button class="btn danger" onClick=${() => { close(); signOut(); }}>Выйти</button><//></div>`,
    about: () => html`<div class="set-group">
      <${Row} title="Saturn для браузера" detail="Версия 0.1.0 · та же база, что и в приложениях" />
      <${Row} title="Сервер" detail=${location.origin} />
      <${Row} title="Приложение для Mac" detail="Сатурн в вырезе камеры, встречи и локальные модели"><a class="btn" href="/download/Saturn.dmg">Скачать</a><//></div>`,
  };
  const current = SECTIONS.find((s) => s[0] === section);
  return html`<div class="settings">
    <nav class="settings-nav">${SECTIONS.map(([k, t, i]) => html`<button class=${'side-row' + (k === section ? ' on' : '')} onClick=${() => setSection(k)}><span class="ico"><${Icon} name=${i} /></span>${t}</button>`)}</nav>
    <div class="settings-body"><div class="row" style="margin-bottom:18px"><div class="serif grow" style="font-size:28px">${current[1]}</div><button class="icon-btn" onClick=${close}><${Icon} name="x" /></button></div>
      ${body[section]()}</div>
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
  return html`<div class="set-group">
    <${Row} title=${html`<div class="row"><${Avatar} name=${u.name} color=${color} photo=${photo} size=${48} pro=${isPro()} /><div><b>${u.name}</b><div class="muted small">@${u.nickname} · ${u.email}</div></div></div>`}>
      <button class="btn" onClick=${choose}>Выбрать фото…</button>${photo ? html`<button class="btn" onClick=${() => S.setSetting('profile.avatar', null)}>Убрать</button>` : null}<//>
    <${Row} title="Цвет аватара"><div class="row" style="gap:6px">${Object.keys(PAINTS).filter((p) => p !== 'agent').map((p) => html`<button class=${'swatch' + (color === p ? ' on' : '')} style=${{ background: paintHex(p) }} onClick=${() => S.setSetting('profile.color', p)}></button>`)}</div><//>
    <${Row} title="Имя"><input class="input" style="width:240px" value=${name} onInput=${(e) => setName(e.target.value)} /><//>
    <${Row} title="Никнейм" detail="3–24 символа: латиница, цифры, точка и подчёркивание"><input class="input" style="width:240px" value=${nick} onInput=${(e) => setNick(e.target.value.toLowerCase().replace(/[^a-z0-9_.]/g, ''))} /><//>
    <${Row} title=${a.error ? html`<span class="error-text">${a.error}</span>` : ''}><button class="btn primary" disabled=${a.busy || nick.length < 3 || !name.trim()} onClick=${async () => { if (await saveProfile(name.trim(), nick)) toast('Сохранено'); }}>Сохранить</button><//>
  </div>`;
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
      a.download = `Saturn ${new Date().toISOString().slice(0, 10)}.zip`;
      a.click();
    } catch (e) { toast(e.message, true); }
    setBusy(false);
  }
  return html`<div class="set-group">
    <${Row} title="Где хранятся данные" detail=${`Страницы, настройки и кэш почты — на сервере Saturn (${location.host}); пароли и ключи — зашифрованными. В браузере — только вкладки и кэш календарей.`} />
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
