// Настройки — отдельная страница с разделами (раскладка и состав — по образцу настроек Notion, облик — наш дизайн-кит):
// слева навигация группами с поиском, справа раздел — заголовок, секции с разделителем и строки «название, пояснение — действие».
// Аккаунт: профиль, безопасность и устройства (сеансы с сервера); Пространства — таблица с фильтрами; Сайдбар — пресеты
// разделов с редактором и предпросмотром.
import { useEffect, useRef, useState } from '../vendor/preact-htm.js';
import { MOTION, motion } from './motion.js';
import { modelTitle } from './ai.js';
import { api, upload } from './api.js';
import { isPro, saveProfile, signOut, useAccount } from './account.js';
import { markdown } from './blocks.js';
import { calendars } from './calendar/center.js';
import { mail } from './mail.js';
import { squareImage } from './onboarding.js';
import { newSpaceDialog, setSidebarHidden, SIDEBAR_GROUPS, SIDEBAR_ITEMS, sidebarHidden } from './sidebar.js';
import { spaceSettings, SpaceIcon } from './spacesettings.js';
import * as S from './store.js';
import { Avatar, confirmBox, html, Icon, menu, PAINTS, paintHex, pickFile, promptBox, relative, Spinner, toast, Toggle } from './ui.js';
import { closeSettings, open } from './workspace.js';
import { BgPicker } from './overview-bg.js';

/** Разделы настроек группами, как в навигации слева: [id, название, значок, описание, слова для поиска]. */
const GROUPS = [
  { title: 'Аккаунт', items: [
    ['profile', 'Аккаунт', 'circle-user', 'Профиль, вход и устройства.', 'аватар фото имя никнейм почта email цвет аккаунт безопасность сеансы устройства выйти'],
    ['general', 'Предпочтения', 'palette', 'Тема, цвет акцента и фон «Обзора».', 'тема светлая тёмная системная акцент цвет фон обзор горячие клавиши'],
    ['notifications', 'Уведомления', 'bell', 'Что и как сообщает Artifact.', 'уведомления браузер напоминания фокус'],
    ['mail', 'Почта и календарь', 'mail', 'Подключённые ящики, проверка почты и календари.', 'ящик imap письма календарь caldav'],
  ] },
  { title: 'Рабочее пространство', items: [
    ['spaces', 'Пространства', 'layers', 'Все пространства, к которым у вас есть доступ.', 'пространства участники общее личное команда'],
    ['sidebar', 'Сайдбар', 'panel-left', 'Что показывать в сайдбаре: пресеты разделов.', 'сайдбар пресет разделы скрыть показать'],
    ['privacy', 'Данные и экспорт', 'download', 'Где хранятся данные, экспорт и кэш.', 'экспорт архив markdown кэш данные импорт'],
  ] },
  { title: 'Возможности', items: [
    ['ai', 'Автоматизация и ИИ', 'wand-sparkles', 'Что Artifact делает сам: даты, задачи, разбор встреч.', 'даты задачи встречи модель календарь ии'],
    ['models', 'Модели', 'cpu', 'Языковые модели для автоматики и встреч.', 'claude openai ollama routerai qwen openrouter модель ключ'],
    ['saturn', 'Встречи', 'mic', 'Запись встреч и основной цвет.', 'встречи запись микрофон цвет'],
    ['mcp', 'Агенты и MCP', 'waypoints', 'Доступ внешних агентов к вашим страницам.', 'mcp агенты токен запись'],
  ] },
  { title: 'Доступ и оплата', items: [
    ['subscription', 'Подписка', 'credit-card', 'Ваш план Artifact.', 'pro план оплата'],
    ['about', 'О приложении', 'info', 'Версия, сервер и приложения для компьютера.', 'версия сервер mac скачать'],
  ] },
];
const SECTIONS = GROUPS.flatMap((g) => g.items);

/** Раньше настройки были окном поверх; теперь — отдельная страница. Старые вызовы ведут на неё. */
export const openSettings = (section) => open({ type: 'settings', id: section || 'general' });

// MARK: - Каркас раздела

/** Строка: название и пояснение слева, действие справа. */
const Row = ({ title, detail, badge, children }) => html`<div class="st-row"><div class="st-row-text">
  <div class="st-row-title">${title}${badge ? html` ${badge}` : null}</div>${detail ? html`<div class="st-row-detail">${detail}</div>` : null}</div>
  ${children ? html`<div class="st-row-ctl">${children}</div>` : null}</div>`;
/** Секция: заголовок с линией под ним (и действиями справа), затем строки без рамок. */
const Section = ({ title, detail, actions, children }) => html`<section class="st-sec">
  ${title ? html`<div class="st-sec-head"><div class="grow"><h2>${title}</h2>${detail ? html`<p>${detail}</p>` : null}</div>${actions ? html`<div class="st-sec-actions">${actions}</div>` : null}</div>` : null}
  <div class="st-sec-body">${children}</div></section>`;
const flag = (key, def = true) => (S.setting(key) == null ? def : S.setting(key) !== '0');
const FlagRow = ({ k, title, detail, def = true }) => html`<${Row} title=${title} detail=${detail}><${Toggle} on=${flag(k, def)} label=${title} onChange=${(v) => S.setSetting(k, v ? '1' : '0')} /><//>`;
/** Модели расшифровки RouterAI: недорогие, с русским; голоса делит сама модель или, если не умеет, сервер. */
const STT_MODELS = [
  ['microsoft/mai-transcribe-2', 'MAI Transcribe 2 — 0,18 ₽/мин, голоса (рекомендуется)'],
  ['x-ai/grok-stt-2.0', 'Grok STT 2 — 0,18 ₽/мин, голоса по словам'],
  ['elevenlabs/scribe-v2', 'ElevenLabs Scribe v2 — 0,40 ₽/мин'],
  ['openai/whisper-large-v3-turbo', 'Whisper Large v3 Turbo — 0,02 ₽/мин, голоса делит сервер'],
];
const isRouterAI = (m) => m.provider === 'custom' && /(^|\.)routerai\.ru$/i.test((() => { try { return new URL(m.baseURL).hostname; } catch { return ''; } })());
function transcribeDetail() {
  if (S.setting('ai.transcribe') === 'local') return 'Whisper large-v3-turbo на сервере Artifact; собеседников делит sherpa-onnx.';
  const own = S.db.models.find((m) => m.provider === 'custom' && m.id === S.setting('ai.transcribeProvider')) || S.db.models.find(isRouterAI);
  return own ? `Облако через «${own.name || 'RouterAI'}». Не ответит — расшифрует сервер.` : 'Подключите RouterAI в «Приложениях» → «Другой провайдер ИИ», иначе расшифрует сервер.';
}
const Tag = ({ tone = '', children }) => html`<span class=${'st-tag ' + tone}>${children}</span>`;
const plural = (n, a, b, c) => { const m = n % 10, h = n % 100; return m === 1 && h !== 11 ? a : m >= 2 && m <= 4 && (h < 10 || h >= 20) ? b : c; };
const day = (ms) => new Date(ms).toLocaleDateString('ru', { day: 'numeric', month: 'short', year: 'numeric' });

/** Тема оформления: '' — как в системе. Применяется сразу (main.js слушает событие). */
export function setTheme(t) { S.setSetting('appearance.theme', t || null); dispatchEvent(new Event('saturn:theme')); }
export const THEMES = [['', 'Системная', 'monitor'], ['light', 'Светлая', 'sun'], ['dark', 'Тёмная', 'moon-star']];

const onTheme = () => dispatchEvent(new Event('saturn:theme'));
const Swatches = ({ k, def, skip = [] }) => html`<div class="row" style="gap:6px">${Object.keys(PAINTS).filter((p) => !skip.includes(p)).map((p) => html`
  <button class=${'swatch' + ((S.setting(k) || def) === p ? ' on' : '')} title=${PAINTS[p].title} aria-label=${PAINTS[p].title} style=${{ background: p === 'agent' ? '#1F8A8A' : paintHex(p) }}
    onClick=${() => { S.setSetting(k, p); onTheme(); }}></button>`)}</div>`;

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
  const needle = q.trim().toLowerCase();
  const fits = (it) => !needle || (it[1] + ' ' + it[3] + ' ' + it[4]).toLowerCase().includes(needle);
  const user = a.me?.user || {};

  const body = {
    general: () => html`
      <${Section} title="Тема" detail="Как выглядит Artifact на этом и других ваших устройствах.">
        <div class="set-themes">${THEMES.map(([k, t, i]) => html`<button class=${'set-theme' + ((S.setting('appearance.theme') || '') === k ? ' on' : '')} onClick=${() => setTheme(k)}>
          <span class=${'set-theme-prev t-' + (k || 'system')}><i></i><i></i><i></i></span><span class="row" style="gap:7px"><${Icon} name=${i} />${t}</span></button>`)}</div>
        <${Row} title="Цвет акцента" detail="Кнопки, ссылки и выделение"><${Swatches} k="saturn.planet" def="sky" /><//>
      <//>
      <${Section} title="Фон «Обзора»" detail="Градиент, готовый фон или своё фото за приветствием и виджетами личного пространства.">
        <div class="set-bgp"><${BgPicker} /></div>
      <//>
      <${Section} title="Клавиатура">
        <${Row} title="Горячие клавиши" detail="⌘K — поиск, ⌘. — настройки, ⌘\\ — сайдбар, ⌃1…⌃9 — пространства" />
      <//>`,
    notifications: () => html`<${Notifications} />`,
    profile: () => html`<${AccountSection} />`,
    spaces: () => html`<${Spaces} />`,
    sidebar: () => html`<${SidebarPresets} />`,
    saturn: () => html`<${Section} title="Встречи">
      <${FlagRow} k="meetings.offer" title="Записи встреч" detail="Кнопка «Записать встречу» в сайдбаре: микрофон и звук вкладки со звонком" />
      <${Row} title="Основной цвет" detail="Акцент приложения и карточек Главной"><${Swatches} k="saturn.planet" def="sky" /><//>
    <//>`,
    ai: () => html`<div class="st-callout"><${Icon} name="sparkles" /><span>${S.db.models.length ? `Работает подключённая модель: ${modelTitle(S.db.models.find((m) => m.id === S.setting('ai.default')) || S.db.models[0])}.` : 'Автоматика с моделью включится, когда вы подключите модель в «Приложениях».'}</span></div>
      <${Section} title="Автоматика">
      <${FlagRow} k="ai.dates" title="Даты в заметках" detail="Подсвечивать даты в тексте и сверять с календарём (без модели)" />
      <${FlagRow} k="ai.todos" title="Задачи к событию" detail="Модель читает абзац с датой, чтобы назвать событие и собрать задачи" />
      <${FlagRow} k="ai.meetings" title="Анализ встреч" detail="Саммари, задачи и «Спросить о встрече» по расшифровке" />
      <${FlagRow} k="ai.meetingDates" title="Даты из встреч" detail="Предлагать внести в календарь договорённости со встречи" />
      ${S.db.models.length > 1 ? html`<${Row} title="Модель для встреч" detail="Чем разбирать записи встреч"><select class="select st-select" value=${S.setting('ai.meetingModel') || ''} onChange=${(e) => S.setSetting('ai.meetingModel', e.target.value || null)}>
        <option value="">Модель по умолчанию</option>${S.db.models.map((m) => html`<option value=${m.id}>${modelTitle(m)}</option>`)}</select><//>` : null}
      <//>
      <${Section} title="Расшифровка встреч" detail=${transcribeDetail()}>
      <${Row} title="Где расшифровывать" detail="Облако быстрее и точнее делит собеседников; сервер — звук не уходит третьим лицам"><select class="select st-select" value=${S.setting('ai.transcribe') || 'auto'} onChange=${(e) => S.setSetting('ai.transcribe', e.target.value === 'auto' ? null : e.target.value)}>
        <option value="auto">Облако, если подключён RouterAI</option><option value="cloud">Только облако</option><option value="local">Сервер Artifact (Whisper)</option></select><//>
      ${S.setting('ai.transcribe') !== 'local' ? html`<${Row} title="Модель расшифровки" detail="Цена RouterAI за минуту звука; дорожек две — микрофон и собеседники"><select class="select st-select" value=${S.setting('ai.transcribeModel') || STT_MODELS[0][0]} onChange=${(e) => S.setSetting('ai.transcribeModel', e.target.value === STT_MODELS[0][0] ? null : e.target.value)}>
        ${STT_MODELS.map(([id, title]) => html`<option value=${id}>${title}</option>`)}</select><//>` : null}
      ${S.setting('ai.transcribe') !== 'local' && S.db.models.filter((m) => m.provider === 'custom').length > 1 ? html`<${Row} title="Чей ключ" detail="Провайдер, совместимый с OpenAI, с /audio/transcriptions"><select class="select st-select" value=${S.setting('ai.transcribeProvider') || ''} onChange=${(e) => S.setSetting('ai.transcribeProvider', e.target.value || null)}>
        <option value="">RouterAI</option>${S.db.models.filter((m) => m.provider === 'custom').map((m) => html`<option value=${m.id}>${modelTitle(m)}</option>`)}</select><//>` : null}
      <//>
      <${Section} title="Календари">
      <${Row} title="Отправлять события в календари" detail="Яндекс Календарь и CalDAV"><select class="select st-select" value=${S.setting('cal.push') || 'ask'} onChange=${(e) => S.setSetting('cal.push', e.target.value)}>
        <option value="off">Не предлагать</option><option value="ask">Предлагать</option><option value="auto">Всегда</option></select><//>
      ${calendars.targets.length ? html`<${Row} title="Календарь по умолчанию"><select class="select st-select" value=${S.setting('cal.target') || ''} onChange=${(e) => S.setSetting('cal.target', e.target.value)}>
        ${calendars.targets.map((t) => html`<option value=${t.id}>${t.title}</option>`)}</select><//>` : null}
      <//>`,
    models: () => html`<${Section} title="Подключённые модели" actions=${html`<button class="btn" onClick=${() => go({ type: 'apps' })}><${Icon} name="plus" />Подключить</button>`}>
      ${S.db.models.map((m) => html`<${Row} title=${modelTitle(m)} detail=${{ anthropic: 'Claude', openai: 'OpenAI', ollama: 'Ollama', custom: m.name || 'Другой провайдер' }[m.provider]}
        badge=${S.setting('ai.default') === m.id ? html`<${Tag} tone="accent">По умолчанию<//>` : null}>
        ${S.setting('ai.default') === m.id ? null : html`<button class="btn small" onClick=${() => S.setSetting('ai.default', m.id)}>Сделать основной</button>`}<//>`)}
      ${!S.db.models.length ? html`<${Row} title="Модели не подключены" detail="Claude, OpenAI, совместимый провайдер или локальная Ollama — в «Приложениях»." />` : null}
    <//>`,
    mail: () => html`<${Section} title="Почтовые ящики" actions=${html`<button class="btn" onClick=${() => go({ type: 'apps' })}><${Icon} name="plus" />Подключить ящик</button>`}>
      ${S.db.mailAccounts.map((x) => html`<${Row} title=${x.email} detail=${x.error || (x.lastSync ? 'Обновлено ' + relative(x.lastSync) : '')}
        badge=${x.error ? html`<${Tag} tone="danger">Ошибка<//>` : null}><button class="btn small" onClick=${() => go({ type: 'mail' })}>Открыть</button><//>`)}
      ${!S.db.mailAccounts.length ? html`<${Row} title="Ящики не подключены" detail="IMAP: Яндекс, Gmail, Mail.ru и другие." />` : null}
      <${Row} title="Проверка почты" detail="Каждые 5 минут, пока Artifact открыт"><button class="btn" onClick=${() => mail.sync()}>Проверить сейчас</button><//>
    <//>
    <${Section} title="Календари">
      ${calendars.targets.map((t) => html`<${Row} title=${t.title} detail="CalDAV" />`)}
      <${Row} title=${calendars.targets.length ? 'Ещё календарь' : 'Календари не подключены'} detail="Яндекс Календарь и любой CalDAV"><button class="btn" onClick=${() => go({ type: 'calendar' })}>Открыть календарь</button><//>
    <//>`,
    mcp: () => html`<${Section} title="Artifact MCP" actions=${html`<button class="btn" onClick=${() => go({ type: 'mcp' })}>Подключение и журнал</button>`}>
      <${FlagRow} k="mcp.enabled" title="Доступ агентов" detail="Агенты с токеном могут искать и читать страницы" />
      <${FlagRow} k="mcp.write" def=${false} title="Разрешить запись" detail="Создание и дописывание страниц агентами" />
    <//>`,
    privacy: () => html`<${Privacy} />`,
    subscription: () => html`<${Section} title="План">
      <${Row} title=${isPro() ? 'Artifact Pro' : 'Бесплатный план'} badge=${isPro() ? html`<${Tag} tone="accent">Pro<//>` : null}
        detail=${a.me?.plan?.until ? 'Действует до ' + new Date(a.me.plan.until).toLocaleDateString('ru') : 'Все основные возможности без ограничения по времени.'}>
        <button class=${'btn' + (isPro() ? '' : ' primary')} onClick=${() => go({ type: 'pro' })}>${isPro() ? 'Подробнее' : 'Перейти на Pro'}</button><//>
    <//>`,
    about: () => html`<${Section} title="Artifact">
      <${Row} title="Artifact для браузера" detail="Версия 0.1.0 · та же база, что и в приложениях" />
      <${Row} title="Сервер" detail=${location.origin} />
      <${Row} title="Приложение для Mac" detail="Сатурн в вырезе камеры, встречи и локальные модели"><a class="btn" href="/download/Saturn.dmg">Скачать</a><//>
    <//>`,
  };
  return html`<div class="setp">
    <nav class="setp-nav" aria-label="Разделы настроек">
      <button class="setp-back" onClick=${closeSettings}><${Icon} name="chevron-left" />Назад</button>
      <label class="setp-search"><${Icon} name="search" /><input value=${q} onInput=${(e) => setQ(e.target.value)} placeholder="Поиск по настройкам" aria-label="Поиск по настройкам" /></label>
      ${GROUPS.map((g, gi) => { const items = g.items.filter(fits); return items.length ? html`<div key=${gi} class="setp-group">
        ${g.title ? html`<div class="setp-h">${g.title}</div>` : null}
        ${items.map(([k, t, i]) => html`<button key=${k} class=${'setp-item' + (k === current[0] ? ' on' : '')} onClick=${() => pick(k)} aria-current=${k === current[0] ? 'page' : null}>
          ${k === 'profile' ? html`<${Avatar} name=${user.name} color=${S.setting('profile.color')} photo=${S.setting('profile.avatar')} size=${20} />` : html`<${Icon} name=${i} />`}
          <span class="ellipsis">${k === 'profile' ? user.name || t : t}</span></button>`)}</div>` : null; })}
      ${needle && !SECTIONS.some(fits) ? html`<div class="setp-empty">Ничего не нашлось</div>` : null}
    </nav>
    <main class="setp-main" ref=${mainRef}><div class=${'setp-inner' + (current[0] === 'sidebar' || current[0] === 'spaces' ? ' wide' : '')} key=${current[0]}>
      <header class="setp-title"><h1>${current[1]}</h1><p>${current[3]}</p></header>
      ${body[current[0]]()}
    </div></main>
  </div>`;
}

// MARK: - Уведомления

function Notifications() {
  const [perm, setPerm] = useState(typeof Notification === 'undefined' ? 'unsupported' : Notification.permission);
  const ask = () => Notification.requestPermission().then((p) => { setPerm(p); toast(p === 'granted' ? 'Уведомления включены' : 'Браузер не разрешил уведомления', p !== 'granted'); });
  const state = { granted: ['Включены', 'success'], denied: ['Запрещены в браузере', 'danger'], default: ['Не настроены', ''], unsupported: ['Браузер не поддерживает', ''] }[perm];
  return html`<${Section} title="В браузере">
      <${Row} title="Системные уведомления" badge=${html`<${Tag} tone=${state[1]}>${state[0]}<//>`}
        detail=${perm === 'denied' ? 'Разрешите уведомления для этого сайта в настройках браузера.' : 'Нужны, чтобы Artifact мог сообщить о событии, когда вкладка в фоне.'}>
        ${perm === 'default' ? html`<button class="btn primary" onClick=${ask}>Разрешить</button>` : null}<//>
    <//>
    <${Section} title="О чём сообщать">
      <${FlagRow} k="notify.focus" title="Фокус-сессии" detail="Системное уведомление, когда таймер фокуса закончился" />
    <//>`;
}

// MARK: - Аккаунт

const PLATFORM = { macos: ['macOS', 'laptop'], windows: ['Windows', 'monitor'], web: ['Браузер', 'globe'], ios: ['iPhone', 'smartphone'], android: ['Android', 'smartphone'] };
const MONTH = 30 * 24 * 3600e3;

function AccountSection() {
  const a = useAccount();
  const u = a.me?.user || {};
  const [name, setName] = useState(u.name || '');
  const [nick, setNick] = useState(u.nickname || '');
  const [sessions, setSessions] = useState(null);
  const color = S.setting('profile.color') || 'sky';
  const photo = S.setting('profile.avatar') || '';
  const choose = async () => { const f = await pickFile('image/*'); if (f) { const r = await upload(await squareImage(f)); S.setSetting('profile.avatar', r.url); } };
  const dirty = name.trim() !== (u.name || '') || nick !== (u.nickname || '');
  const load = () => api('/v1/me/sessions').then((r) => setSessions(r.sessions)).catch((e) => { setSessions([]); toast(e.message, true); });
  useEffect(() => { load(); }, []);
  const others = (sessions || []).filter((s) => !s.current);
  const stale = others.filter((s) => Date.now() - s.lastUsedAt > MONTH);
  const revoke = async (body, title, message) => {
    if (!await confirmBox(title, message, { ok: 'Выйти' })) return;
    try { const r = await api('/v1/me/sessions/revoke', body); toast(r.revoked > 1 ? `Завершено сеансов: ${r.revoked}` : 'Сеанс завершён'); } catch (e) { toast(e.message, true); }
    load();
  };
  const revokeOne = (s) => revoke({ id: s.id }, 'Выйти на этом устройстве?', `${s.device || PLATFORM[s.platform]?.[0] || 'Устройство'} потеряет доступ к аккаунту до нового входа.`);
  const revokeOthers = (list = others) => list === others
    ? revoke({ others: true }, 'Выйти на всех других устройствах?', `${others.length} ${plural(others.length, 'устройство', 'устройства', 'устройств')} потеряют доступ до нового входа. Это устройство останется в аккаунте.`)
    : Promise.all(list.map((s) => api('/v1/me/sessions/revoke', { id: s.id }))).then(() => { toast('Сеансы завершены'); load(); }).catch((e) => toast(e.message, true));

  return html`
    <${Section} title="Профиль">
      <div class="st-profile">
        <button class="st-avatar" onClick=${choose} title="Выбрать фото" aria-label="Выбрать фото"><${Avatar} name=${u.name} color=${color} photo=${photo} size=${64} /><span class="st-avatar-edit"><${Icon} name="pencil" /></span></button>
        <div class="st-profile-fields">
          <label class="st-field"><span>Имя</span><input class="input" value=${name} maxLength="100" onInput=${(e) => setName(e.target.value)} /></label>
          <label class="st-field"><span>Никнейм</span><input class="input" value=${nick} placeholder="3–24 символа" onInput=${(e) => setNick(e.target.value.toLowerCase().replace(/[^a-z0-9_.]/g, ''))} /></label>
        </div>
      </div>
      <div class="st-profile-foot">
        ${photo ? html`<button class="link-btn" onClick=${() => S.setSetting('profile.avatar', null)}>Убрать фото</button>` : html`<span class="muted">Без фото — буква на цветном фоне:</span>`}
        ${photo ? null : html`<div class="row" style="gap:6px">${Object.keys(PAINTS).filter((p) => p !== 'agent').map((p) => html`<button class=${'swatch' + (color === p ? ' on' : '')} title=${PAINTS[p].title} aria-label=${PAINTS[p].title} style=${{ background: paintHex(p) }} onClick=${() => S.setSetting('profile.color', p)}></button>`)}</div>`}
        <span class="grow"></span>
        ${a.error ? html`<span class="error-text">${a.error}</span>` : null}
        ${dirty ? html`<button class="btn" onClick=${() => { setName(u.name || ''); setNick(u.nickname || ''); }}>Отменить</button>` : null}
        <button class="btn primary" disabled=${!dirty || a.busy || nick.length < 3 || !name.trim()} onClick=${async () => { if (await saveProfile(name.trim(), nick)) toast('Профиль сохранён'); }}>Сохранить</button>
      </div>
    <//>
    ${stale.length ? html`<div class="st-callout accent"><${Icon} name="shield-check" /><span class="grow">${stale.length} ${plural(stale.length, 'устройство не заходило', 'устройства не заходили', 'устройств не заходили')} больше месяца — завершите их сеансы, если они вам больше не нужны.</span>
      <button class="btn small primary" onClick=${() => revokeOthers(stale)}>Завершить</button></div>` : null}
    <${Section} title="Безопасность аккаунта">
      <${Row} title="Почта" detail=${u.email}><${Tag} tone="success">Подтверждена<//><//>
      <${Row} title="Способ входа" badge=${html`<${Tag} tone="accent">Без пароля<//>`} detail="Ссылка или одноразовый код из письма. Пароль не хранится, поэтому его нельзя украсть или подобрать." />
      <${Row} title="Другие устройства" detail=${sessions == null ? 'Загружаем сеансы…' : others.length ? `Вход выполнен ещё на ${others.length} ${plural(others.length, 'устройстве', 'устройствах', 'устройствах')}` : 'Вы вошли только на этом устройстве'}>
        <button class="btn" disabled=${!others.length} onClick=${() => revokeOthers()}>Выйти на других устройствах</button><//>
    <//>
    <${Section} title="Управление аккаунтом">
      <${Row} title="План" detail=${isPro() ? 'Artifact Pro' : 'Бесплатный план'}><button class="btn" onClick=${() => open({ type: 'settings', id: 'subscription' })}>Подписка</button><//>
      <${Row} title="Экспорт данных" detail="Все страницы архивом Markdown — в разделе «Данные и экспорт»."><button class="btn" onClick=${() => open({ type: 'settings', id: 'privacy' })}>Открыть</button><//>
      <${Row} title="Выйти из аккаунта" detail="Только на этом устройстве. Данные останутся на сервере."><button class="btn danger" onClick=${() => signOut()}>Выйти</button><//>
    <//>
    <${Section} title="Устройства" detail="Где выполнен вход в ваш аккаунт.">
      ${sessions == null ? html`<div class="st-loading"><${Spinner} /></div>` : html`<div class="st-table" role="table" aria-label="Устройства">
        <div class="st-tr st-th st-dev" role="row"><span>Устройство</span><span>Платформа</span><span>Вход</span><span>Активность</span><span></span></div>
        ${sessions.map((s) => { const [pl, ic] = PLATFORM[s.platform] || ['—', 'monitor']; return html`<div key=${s.id} class="st-tr st-dev" role="row">
          <span class="st-cell-main"><span class="st-ico"><${Icon} name=${ic} /></span><span class="col" style="min-width:0"><span class="ellipsis">${s.device || pl}</span>
            ${s.current ? html`<span class="st-sub accent">Это устройство</span>` : null}</span></span>
          <span class="muted">${pl}</span><span class="muted">${day(s.createdAt)}</span>
          <span class="muted">${s.current ? 'Сейчас' : relative(s.lastUsedAt)}</span>
          <span class="st-cell-end">${s.current ? null : html`<button class="btn small" onClick=${() => revokeOne(s)}>Выйти</button>`}</span></div>`; })}
      </div>`}
    <//>`;
}

// MARK: - Пространства

const TYPE_LABEL = { team: 'Общее', personal: 'Личное' };
const spaceOwner = (s) => S.isSpaceOwner(s) ? (S.me() || {}) : ((S.db.members[s.id] || []).find((m) => m.role === 'architect') || {});
const spaceUpdated = (s) => S.db.pages.reduce((t, p) => (p.spaceId === s.id && p.updated > t ? p.updated : t), 0);
const membersOf = (s) => Math.max(1, (S.db.members[s.id] || []).length);

/** Кнопка-фильтр с меню вариантов, как в таблице «Teamspaces». */
function Filter({ icon, label, value, options, onChange }) {
  const cur = options.find((o) => o[0] === value);
  return html`<button class=${'st-filter' + (value ? ' on' : '')} onClick=${(e) => menu(e.currentTarget, options.map(([v, t]) => ({ label: t, icon: v === value ? 'check' : html`<span></span>`, action: () => onChange(v) })))}>
    <${Icon} name=${icon} /><span>${value ? cur[1] : label}</span><${Icon} name="chevron-down" class="st-chev" /></button>`;
}

function Spaces() {
  S.useData();
  const [type, setType] = useState('');
  const [role, setRole] = useState('');
  const [q, setQ] = useState(null);
  const [desc, setDesc] = useState(true);
  const all = S.workSpaces();
  const needle = (q || '').trim().toLowerCase();
  const rows = all
    .filter((s) => !type || S.spaceType(s) === type)
    .filter((s) => !role || (role === 'owner') === S.isSpaceOwner(s))
    .filter((s) => !needle || s.name.toLowerCase().includes(needle))
    .map((s) => ({ s, updated: spaceUpdated(s) }))
    .sort((x, y) => (desc ? y.updated - x.updated : x.updated - y.updated));
  const active = S.activeSpaceId();
  const more = (e, s) => menu(e.currentTarget, [
    { label: 'Открыть', icon: 'arrow-right', action: () => { S.setActiveSpace(s.id); open({ type: 'dashboard' }); } },
    { label: S.isSpaceOwner(s) ? 'Настройки пространства' : 'О пространстве', icon: 'settings', action: () => spaceSettings(s.id) },
    S.spaceType(s) === 'team' ? { label: 'Участники', icon: 'users', action: () => spaceSettings(s.id, 'members') } : null,
    s.id !== active ? { label: 'Сделать основным', icon: 'check', action: () => S.setActiveSpace(s.id) } : null,
    S.isSpaceOwner(s) ? { label: 'Переименовать', icon: 'pencil', action: async () => { const n = await promptBox('Название пространства', s.name); if (n?.trim()) S.updateSpace(s.id, { name: n.trim() }); } } : null,
  ].filter(Boolean), { align: 'end' });
  return html`
    <${Section} title="Основное пространство" detail="Открывается при запуске и стоит первым в переключателе.">
      <div class="st-inline">
        <select class="select st-select grow" value=${active || ''} onChange=${(e) => S.setActiveSpace(e.target.value)} aria-label="Основное пространство">
          ${all.map((s) => html`<option value=${s.id}>${s.icon ? s.icon + ' ' : ''}${s.name}</option>`)}</select>
      </div>
    <//>
    <${Section} title="Пространства" detail="Откройте пространство, чтобы настроить участников, проекты и доступ агентов.">
      <div class="st-toolbar">
        <${Filter} icon="layers" label="Тип" value=${type} onChange=${setType} options=${[['', 'Все типы'], ['team', 'Общие'], ['personal', 'Личные']]} />
        <${Filter} icon="user" label="Роль" value=${role} onChange=${setRole} options=${[['', 'Любая роль'], ['owner', 'Я владелец'], ['member', 'Я участник']]} />
        <span class="grow"></span>
        ${q == null ? html`<button class="icon-btn" title="Поиск" aria-label="Поиск" onClick=${() => setQ('')}><${Icon} name="search" /></button>`
          : html`<label class="st-search"><${Icon} name="search" /><input autoFocus value=${q} placeholder="Название" onInput=${(e) => setQ(e.target.value)} onKeyDown=${(e) => e.key === 'Escape' && setQ(null)} /><button class="icon-btn" aria-label="Закрыть поиск" onClick=${() => setQ(null)}><${Icon} name="x" /></button></label>`}
        <button class="btn primary" onClick=${() => newSpaceDialog((id) => S.setActiveSpace(id))}><${Icon} name="plus" />Новое пространство</button>
      </div>
      <div class="st-table" role="table" aria-label="Пространства">
        <div class="st-tr st-th st-spaces" role="row"><span>Пространство</span><span>Владелец</span><span>Тип</span>
          <button class="st-sort" onClick=${() => setDesc(!desc)}>Обновлено<${Icon} name=${desc ? 'arrow-down' : 'arrow-up'} /></button><span></span></div>
        ${rows.map(({ s, updated }) => { const o = spaceOwner(s); const n = membersOf(s); return html`<div key=${s.id} class="st-tr st-spaces" role="row">
          <button class="st-cell-main st-link" onClick=${() => spaceSettings(s.id)}><${SpaceIcon} s=${s} size=${30} /><span class="col" style="min-width:0">
            <span class="ellipsis st-strong">${s.name}</span><span class="st-sub">${n} ${plural(n, 'участник', 'участника', 'участников')} · ${S.isSpaceOwner(s) ? 'Владелец' : 'Участник'}${s.id === active ? ' · Основное' : ''}</span></span></button>
          <span class="st-cell-main"><${Avatar} name=${o.name || o.email} size=${20} color=${S.isSpaceOwner(s) ? S.setting('profile.color') : 'sky'} photo=${S.isSpaceOwner(s) ? S.setting('profile.avatar') : ''} /><span class="ellipsis">${o.name || o.email || '—'}</span></span>
          <span><${Tag} tone=${S.spaceType(s) === 'team' ? 'accent' : ''}>${TYPE_LABEL[S.spaceType(s)]}<//></span>
          <span class="muted">${updated ? day(updated) : '—'}</span>
          <span class="st-cell-end"><button class="icon-btn" aria-label="Действия" title="Действия" onClick=${(e) => more(e, s)}><${Icon} name="ellipsis" /></button></span></div>`; })}
        ${!rows.length ? html`<div class="st-empty">${all.length ? 'Под фильтр ничего не подходит' : 'Пространств пока нет'}</div>` : null}
      </div>
    <//>`;
}

// MARK: - Сайдбар: пресеты

/** Готовые пресеты не редактируются — их можно применить или скопировать в свой. */
// Функции, а не константы: sidebar.js и settings.js импортируют друг друга (через usermenu.js).
const allIds = () => SIDEBAR_ITEMS.map((i) => i.id);
const builtin = () => [
  { id: 'all', name: 'Всё', icon: 'layout-grid', shown: allIds(), builtin: true },
  { id: 'focus', name: 'Фокус', icon: 'kanban', shown: ['projects', 'spaces', 'wiki'], builtin: true },
  { id: 'comms', name: 'Связь', icon: 'mail', shown: ['mail', 'calendar', 'events'], builtin: true },
];
const PRESET_ICONS = ['star', 'kanban', 'mail', 'calendar', 'book-open', 'users', 'sparkles', 'layout-grid', 'mic'];
const loadPresets = () => { try { return JSON.parse(S.setting('sidebar.presets') || '[]').filter((p) => p && p.id && Array.isArray(p.shown)); } catch { return []; } };
const same = (a, b) => a.length === b.length && a.every((x) => b.includes(x));
const itemOf = (id) => SIDEBAR_ITEMS.find((i) => i.id === id);

function SidebarPresets() {
  S.useData();
  const BUILT = builtin();
  const saved = loadPresets();
  const [edits, setEdits] = useState({});
  const [sel, setSel] = useState('all');
  const [preview, setPreview] = useState(false);
  const custom = [...saved.map((p) => edits[p.id] || p), ...Object.values(edits).filter((p) => p.isNew)];
  const list = [...BUILT, ...custom];
  const cur = list.find((p) => p.id === sel) || BUILT[0];
  const visible = allIds().filter((id) => !sidebarHidden().has(id));
  const dirty = Object.keys(edits).length > 0;
  const edit = (patch) => setEdits({ ...edits, [cur.id]: { ...cur, ...patch } });
  const apply = (p) => { setSidebarHidden(allIds().filter((id) => !p.shown.includes(id))); toast(`Сайдбар: «${p.name}»`); };
  const save = () => {
    const out = custom.map(({ isNew, ...p }) => ({ ...p, name: p.name.trim() || 'Без названия' }));
    S.setSetting('sidebar.presets', JSON.stringify(out));
    // Правка пресета, который сейчас в сайдбаре, сразу видна в нём.
    const live = saved.find((p) => same(p.shown, visible));
    const next = live && out.find((p) => p.id === live.id);
    if (next && !same(next.shown, live.shown)) setSidebarHidden(allIds().filter((id) => !next.shown.includes(id)));
    setEdits({}); toast('Пресеты сохранены');
  };
  const create = (from) => {
    const p = { id: 'p' + Date.now().toString(36), name: from ? `${from.name} (копия)` : 'Новый пресет', icon: from?.icon || 'star', shown: from ? [...from.shown] : [], isNew: true };
    setEdits({ ...edits, [p.id]: p }); setSel(p.id); setPreview(false);
  };
  const remove = async (p) => {
    if (!p.isNew && !await confirmBox(`Удалить пресет «${p.name}»?`, 'Сайдбар останется как есть.')) return;
    const { [p.id]: _, ...rest } = edits;
    setEdits(rest);
    if (!p.isNew) S.setSetting('sidebar.presets', JSON.stringify(saved.filter((x) => x.id !== p.id)));
    if (sel === p.id) setSel('all');
  };
  const more = (e, p) => menu(e.currentTarget, [
    { label: 'Применить к сайдбару', icon: 'check', action: () => apply(p) },
    { label: 'Сделать копию', icon: 'copy', action: () => create(p) },
    p.builtin ? null : '-',
    p.builtin ? null : { label: 'Удалить', icon: 'trash-2', danger: true, action: () => remove(p) },
  ].filter(Boolean), { align: 'end' });
  const addSection = (e) => menu(e.currentTarget, Object.entries(SIDEBAR_GROUPS).flatMap(([g, title]) => {
    const items = SIDEBAR_ITEMS.filter((i) => i.group === g && !cur.shown.includes(i.id));
    return items.length ? [{ header: title }, ...items.map((i) => ({ label: i.title, icon: i.icon, action: () => edit({ shown: [...cur.shown, i.id] }) }))] : [];
  }).concat(cur.shown.length === allIds().length ? [{ header: 'Все разделы уже в пресете' }] : []), { search: true, width: 240 });
  const iconPick = (e) => menu(e.currentTarget, PRESET_ICONS.map((i) => ({ label: i === cur.icon ? 'Выбран' : 'Значок', icon: i, action: () => edit({ icon: i }) })), { width: 180 });

  const Preset = (p) => { const on = same(p.shown, visible); return html`<div key=${p.id} class=${'st-preset' + (p.id === cur.id ? ' sel' : '')} role="button" tabIndex="0"
      onClick=${() => { setSel(p.id); setPreview(false); }} onKeyDown=${(e) => e.key === 'Enter' && setSel(p.id)}>
    <span class="st-preset-ico"><${Icon} name=${p.icon} /></span>
    <span class="col grow" style="min-width:0"><span class="st-strong row" style="gap:6px">${p.name || 'Без названия'}${edits[p.id] ? html`<span class="st-dot" title="Не сохранено"></span>` : null}</span>
      <span class="st-sub">${p.builtin ? 'Готовый пресет Artifact' : 'Ваш пресет'} · ${p.shown.length} ${plural(p.shown.length, 'раздел', 'раздела', 'разделов')}</span></span>
    ${on ? html`<span class="st-pill on"><${Icon} name="check" />В сайдбаре</span>` : html`<button class="st-pill" onClick=${(e) => { e.stopPropagation(); apply(p); }}>Применить</button>`}
    <button class="icon-btn" aria-label="Действия" onClick=${(e) => { e.stopPropagation(); more(e, p); }}><${Icon} name="ellipsis" /></button>
  </div>`; };

  return html`
    <${Section} title="Пресеты сайдбара" detail="Наборы разделов, между которыми можно переключаться в один клик."
      actions=${html`<button class="btn primary" disabled=${!dirty} onClick=${save}>Сохранить изменения</button><button class="btn" onClick=${() => create()}><${Icon} name="plus" />Новый пресет</button>`}>
      <div class="st-presets">
        <div class="st-preset-list">
          <div class="st-list-h">Готовые</div>
          ${BUILT.map(Preset)}
          <div class="st-list-h">Ваши</div>
          ${custom.map(Preset)}
          ${!custom.length ? html`<button class="st-preset-add" onClick=${() => create()}><${Icon} name="plus" />Соберите свой набор разделов</button>` : null}
        </div>
        <aside class="st-editor" aria-label="Пресет">
          <div class="st-editor-head">
            <button class="st-preset-ico btn-ico" disabled=${cur.builtin} title="Значок" aria-label="Значок" onClick=${iconPick}><${Icon} name=${cur.icon} /></button>
            <input class="input" value=${cur.name} disabled=${cur.builtin} placeholder="Название пресета" aria-label="Название пресета" onInput=${(e) => edit({ name: e.target.value })} />
            <button class="icon-btn" title="Сделать копию" aria-label="Сделать копию" onClick=${() => create(cur)}><${Icon} name="copy" /></button>
          </div>
          ${cur.builtin ? html`<div class="st-editor-note">Готовые пресеты не редактируются — сделайте копию.</div>` : null}
          ${preview ? html`<div class="st-preview">
              <div class="st-prev-row"><${Icon} name="layout-grid" />Обзор</div>
              ${Object.entries(SIDEBAR_GROUPS).map(([g, title]) => { const items = SIDEBAR_ITEMS.filter((i) => i.group === g && cur.shown.includes(i.id)); return items.length ? html`
                <div class="st-prev-h">${title}</div>${items.map((i) => html`<div class="st-prev-row"><${Icon} name=${i.icon} />${i.title}</div>`)}` : null; })}
              <div class="st-prev-sep"></div>
              <div class="st-prev-row"><${Icon} name="settings" />Настройки</div>
            </div>` : html`<div class="st-editor-list">
              <div class="st-prev-row muted"><${Icon} name="layout-grid" />Обзор<span class="grow"></span><span class="st-sub">всегда</span></div>
              ${cur.shown.map(itemOf).filter(Boolean).map((i) => html`<div key=${i.id} class="st-editor-item"><${Icon} name=${i.icon} /><span class="grow ellipsis">${i.title}</span>
                ${cur.builtin ? null : html`<button class="icon-btn" title="Убрать" aria-label=${'Убрать «' + i.title + '»'} onClick=${() => edit({ shown: cur.shown.filter((x) => x !== i.id) })}><${Icon} name="x" /></button>`}</div>`)}
              ${cur.builtin ? null : html`<button class="st-editor-add" onClick=${addSection}><${Icon} name="plus" />Добавить раздел</button>`}
            </div>`}
          <div class="st-editor-foot">
            <button class="btn grow" onClick=${() => setPreview(!preview)}><${Icon} name=${preview ? 'pencil' : 'eye'} />${preview ? 'К разделам' : 'Предпросмотр'}</button>
            ${same(cur.shown, visible) ? null : html`<button class="btn primary" onClick=${() => apply(cur)}>Применить</button>`}
          </div>
        </aside>
      </div>
    <//>
    <${Section} title="Разделы сейчас" detail="Что видно в сайдбаре прямо сейчас. Изменения применяются сразу."
      actions=${html`<button class="btn" disabled=${visible.length === allIds().length} onClick=${() => setSidebarHidden([])}>Показать всё</button>`}>
      ${SIDEBAR_ITEMS.map((i) => html`<${Row} key=${i.id} title=${html`<span class="row" style="gap:8px"><${Icon} name=${i.icon} />${i.title}</span>`} detail=${SIDEBAR_GROUPS[i.group]}>
        <${Toggle} on=${visible.includes(i.id)} label=${i.title} onChange=${(v) => setSidebarHidden(allIds().filter((id) => (id === i.id ? !v : !visible.includes(id))))} /><//>`)}
      <${Row} title="Обзор и настройки" detail="Всегда на месте: через них всё возвращают." />
    <//>`;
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
  return html`<${Section} title="Хранение">
    <${Row} title="Где хранятся данные" detail=${`Страницы, настройки и кэш почты — на сервере Artifact (${location.host}); пароли и ключи — зашифрованными. В браузере — только вкладки и кэш календарей.`} />
    <${Row} title="Экспорт" detail="Все страницы — архивом Markdown по пространствам и папкам"><button class="btn" disabled=${busy} onClick=${exportAll}>${busy ? html`<${Spinner} />` : null} Экспортировать…</button><//>
    <${Row} title="Кэш этого браузера" detail="Вкладки, свёрнутые папки, события календарей"><button class="btn" onClick=${() => { Object.keys(localStorage).filter((k) => k.startsWith('saturn.') && k !== 'saturn.token' && k !== 'saturn.me').forEach((k) => localStorage.removeItem(k)); toast('Очищено'); }}>Очистить</button><//>
  <//>`;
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
