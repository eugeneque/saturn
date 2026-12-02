// Почта: ящики и папки слева, единый список писем, письмо справа — как UI/MailView.swift и Mail/MailCenter.swift.
// IMAP — на сервере (saturnadmin/src/mailbox.ts), только чтение; папки — локальные, только в Artifact.
import { useEffect, useMemo, useState } from '../vendor/preact-htm.js';
import { api, uid } from './api.js';
import { fromMarkdown, toJson } from './blocks.js';
import * as S from './store.js';
import { confirmBox, ConnectorLogo, EmptyState, html, Icon, menu, modal, Mono, Moment, promptBox, relative, SearchField, Serif, Spinner, toast } from './ui.js';
import { MiraDock } from './mira.js';
import { open } from './workspace.js';

export const MAIL_PROVIDERS = {
  mirtek: { title: 'Миртек', imap: ['mail.mirtekgroup.ru', 993], placeholder: 'i.ivanov@mirtekgroup.ru', password: 'Пароль', icon: 'building-2',
    hint: 'Корпоративная почта: логин — адрес целиком, пароль — тот же, что для входа в Roundcube.' },
  yandex: { title: 'Яндекс Почта', imap: ['imap.yandex.ru', 993], placeholder: 'you@yandex.ru', password: 'Пароль приложения', logo: 'yandex', help: 'https://id.yandex.ru/security/app-passwords',
    hint: 'Нужен пароль приложения: Яндекс ID → Безопасность → Пароли приложений → Почта. Также включите IMAP в настройках почты.' },
  gmail: { title: 'Gmail', imap: ['imap.gmail.com', 993], placeholder: 'you@gmail.com', password: 'Пароль приложения', logo: 'gmail', help: 'https://myaccount.google.com/apppasswords',
    hint: 'Нужен пароль приложения (доступен при включённой двухэтапной проверке): Google Аккаунт → Безопасность → Пароли приложений.' },
  mailru: { title: 'Mail.ru', imap: ['imap.mail.ru', 993], placeholder: 'you@mail.ru', password: 'Пароль приложения', logo: 'mailru', help: 'https://account.mail.ru/user/2-step-auth/passwords',
    hint: 'Нужен пароль для внешних приложений: Настройки → Безопасность → Пароли для внешних приложений.' },
  icloud: { title: 'iCloud', imap: ['imap.mail.me.com', 993], placeholder: 'you@icloud.com', password: 'Пароль приложения', logo: 'icloud', help: 'https://account.apple.com/account/manage',
    hint: 'Нужен пароль для приложения: appleid.apple.com → Вход и безопасность → Пароли приложений. Логин — адрес без @icloud.com.' },
  outlook: { title: 'Outlook', imap: ['outlook.office365.com', 993], placeholder: 'you@outlook.com', password: 'Пароль', logo: 'outlook', disabled: true,
    hint: 'Microsoft отключила вход по паролю для IMAP — нужен OAuth, он появится в следующих версиях.' },
  custom: { title: 'Другой IMAP', imap: ['', 993], placeholder: 'you@example.com', password: 'Пароль', icon: 'server',
    hint: 'Укажите сервер IMAP вашего провайдера. Соединение — только через TLS.' },
};

export function guessProvider(email) {
  const d = (email.split('@')[1] || '').toLowerCase();
  if (d === 'mirtekgroup.ru') return 'mirtek';
  if (['yandex.ru', 'ya.ru', 'yandex.com', 'narod.ru'].includes(d)) return 'yandex';
  if (['gmail.com', 'googlemail.com'].includes(d)) return 'gmail';
  if (['mail.ru', 'inbox.ru', 'list.ru', 'bk.ru', 'internet.ru'].includes(d)) return 'mailru';
  if (['icloud.com', 'me.com', 'mac.com'].includes(d)) return 'icloud';
  if (['outlook.com', 'hotmail.com', 'live.com'].includes(d)) return 'outlook';
  return 'custom';
}

export const TAGS = { red: ['Красный', 'var(--red)'], orange: ['Оранжевый', 'var(--orange)'], yellow: ['Жёлтый', 'var(--yellow)'], green: ['Зелёный', 'var(--green)'], blue: ['Синий', 'var(--blue)'], purple: ['Фиолетовый', 'var(--purple)'], gray: ['Серый', 'var(--gray)'] };

// MARK: - Состояние

export const mail = {
  messages: [],
  syncing: false,
  contents: {},
  timer: null,
  unread() { return this.messages.filter((m) => !m.seen).length; },
  async reload() {
    try { this.messages = (await api('/v1/w/mail/messages')).messages; emit(); } catch { /* офлайн */ }
  },
  async sync(account) {
    if (!S.db.mailAccounts.length) return;
    this.syncing = true; emit();
    try { await api('/v1/w/mail/sync', account ? { account } : {}); } catch (e) { toast(e.message, true); }
    await S.reload().catch(() => {});
    await this.reload();
    this.syncing = false; emit();
  },
  start() { this.reload(); this.sync(); this.timer = setInterval(() => this.sync(), 300_000); },
  stop() { clearInterval(this.timer); },
  markSeen(id) {
    const m = this.messages.find((x) => x.id === id);
    if (m && !m.seen) { m.seen = true; emit(); }
  },
  async move(ids, folder) {
    for (const m of this.messages) if (ids.includes(m.id)) m.folderId = folder;
    emit();
    await api('/v1/w/mail/move', { ids, folder });
  },
};
const listeners = new Set();
const emit = () => listeners.forEach((fn) => fn({}));
export function useMail() {
  const [, set] = useState(0);
  useEffect(() => { listeners.add(set); return () => listeners.delete(set); }, []);
  return mail;
}

// MARK: - Окна

export function addMailSheet(provider) {
  modal((close) => html`<${AddMail} initial=${provider} close=${close} />`);
}

function AddMail({ initial, close }) {
  const [provider, setProvider] = useState(initial || 'yandex');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [host, setHost] = useState(MAIL_PROVIDERS[initial || 'yandex'].imap[0]);
  const [port, setPort] = useState(993);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const p = MAIL_PROVIDERS[provider];
  const pick = (k) => { setProvider(k); setHost(MAIL_PROVIDERS[k].imap[0]); setPort(MAIL_PROVIDERS[k].imap[1]); };
  async function connect(e) {
    e.preventDefault();
    setBusy(true); setError('');
    const username = provider === 'icloud' ? email.split('@')[0] : email.trim();
    try {
      await api('/v1/w/mail/test', { host, port, username, password: password.replace(/\s/g, '') });
      const id = uid();
      await S.put('mailAccount', { id, email: email.trim(), name: '', icon: '', color: '', provider, imapHost: host, imapPort: port, username, lastSync: 0, lastUid: 0, error: '', created: Date.now() });
      await S.setSecret(`mailAccount/${id}`, password.replace(/\s/g, ''));
      close();
      mail.sync(id);
    } catch (err) { setError(err.message); }
    setBusy(false);
  }
  return html`<form onSubmit=${connect}>
    <div class="modal-head"><${Mono}>Почта<//><${Serif} lead="Подключить" italic="ящик" size=${28} style=${{ marginTop: '6px' }} /></div>
    <div class="modal-body col" style="gap:14px">
      <div class="row" style="flex-wrap:wrap;gap:6px">${Object.entries(MAIL_PROVIDERS).map(([k, x]) => html`
        <button type="button" class=${'pick' + (k === provider ? ' on' : '')} style="height:32px" disabled=${x.disabled} onClick=${() => pick(k)}>
          ${x.logo ? html`<${ConnectorLogo} name=${x.logo} />` : html`<${Icon} name=${x.icon} />`} ${x.title}${x.disabled ? html` <span class="faint small">скоро</span>` : ''}</button>`)}</div>
      <div><label class="label">Адрес</label><input class="input" type="email" placeholder=${p.placeholder} value=${email} autofocus
        onInput=${(e) => { setEmail(e.target.value); const g = guessProvider(e.target.value); if (g !== provider && g !== 'custom' && !MAIL_PROVIDERS[g].disabled) pick(g); }} /></div>
      ${provider === 'custom' ? html`<div class="row"><div class="grow"><label class="label">Сервер IMAP</label><input class="input" placeholder="imap.example.com" value=${host} onInput=${(e) => setHost(e.target.value.trim())} /></div>
        <div style="width:90px"><label class="label">Порт</label><input class="input" type="number" value=${port} onInput=${(e) => setPort(+e.target.value)} /></div></div>` : null}
      <div><label class="label">${p.password}</label><input class="input" type="password" placeholder="••••••••" value=${password} onInput=${(e) => setPassword(e.target.value)} />
        <div class="hint">${p.hint} ${p.help ? html`<a href=${p.help} target="_blank">Открыть</a>` : null}</div></div>
      <div class="hint">Пароль хранится на сервере Artifact зашифрованным и обратно в браузер не отдаётся. Почта только читается.</div>
      ${error ? html`<div class="error-text">${error}</div>` : null}
    </div>
    <div class="modal-foot"><button type="button" class="btn" onClick=${close}>Отмена</button>
      <button class="btn primary" disabled=${busy || !email.includes('@') || !password || !host || p.disabled}>${busy ? 'Проверяю вход…' : 'Подключить'}</button></div>
  </form>`;
}

export function editMailSheet(id, test = false) {
  modal((close) => html`<${EditMail} id=${id} test=${test} close=${close} />`);
}

function EditMail({ id, test, close }) {
  const a = S.db.mailAccounts.find((x) => x.id === id);
  const [name, setName] = useState(a.name || '');
  const [icon, setIcon] = useState(a.icon || '');
  const [tag, setTag] = useState(a.color || '');
  const [host, setHost] = useState(a.imapHost);
  const [port, setPort] = useState(a.imapPort);
  const [username, setUsername] = useState(a.username);
  const [password, setPassword] = useState('');
  const [status, setStatus] = useState(null);
  const [busy, setBusy] = useState(false);
  const check = async () => {
    setBusy(true); setStatus(null);
    try { const r = await api('/v1/w/mail/test', { account: id, host, port, username, password }); setStatus({ ok: true, count: r.count }); return true; }
    catch (e) { setStatus({ ok: false, error: e.message }); return false; } finally { setBusy(false); }
  };
  useEffect(() => { if (test) check(); }, []);
  async function save() {
    // Оформление сохраняем сразу, а новые параметры входа — только после удачной проверки.
    const changed = host !== a.imapHost || port !== a.imapPort || username !== a.username || password;
    await S.put('mailAccount', { ...a, name: name.trim(), icon, color: tag });
    if (changed) {
      if (!await check()) return;
      const moved = host !== a.imapHost || username !== a.username;
      await S.put('mailAccount', { ...S.db.mailAccounts.find((x) => x.id === id), imapHost: host, imapPort: port, username, error: '' });
      if (password) await S.setSecret(`mailAccount/${id}`, password);
      if (moved) await api('/v1/w/mail/reset', { account: id });
      mail.sync(id);
    }
    close();
  }
  return html`
    <div class="modal-head"><${Mono}>${a.email}<//><${Serif} lead="Настройка" italic="ящика" size=${28} style=${{ marginTop: '6px' }} /></div>
    <div class="modal-body col" style="gap:14px">
      <div class="row"><input class="input" style="width:60px;text-align:center;font-size:18px" maxlength="4" placeholder="✉️" value=${icon} onInput=${(e) => setIcon(e.target.value)} />
        <input class="input" placeholder=${a.email} value=${name} onInput=${(e) => setName(e.target.value)} /></div>
      <div><label class="label">Цветовая метка</label><div class="row" style="gap:8px">
        <button class=${'swatch' + (!tag ? ' on' : '')} style="background:var(--bg)" onClick=${() => setTag('')} title="Без метки"></button>
        ${Object.entries(TAGS).map(([k, [t, c]]) => html`<button class=${'swatch' + (tag === k ? ' on' : '')} style=${{ background: c }} title=${t} onClick=${() => setTag(k)}></button>`)}</div></div>
      <${Mono}>Подключение · ${MAIL_PROVIDERS[a.provider]?.title || 'IMAP'}<//>
      <div class="row"><div class="grow"><label class="label">Сервер IMAP</label><input class="input" value=${host} onInput=${(e) => setHost(e.target.value.trim())} /></div>
        <div style="width:90px"><label class="label">Порт</label><input class="input" type="number" value=${port} onInput=${(e) => setPort(+e.target.value)} /></div></div>
      <div><label class="label">Логин</label><input class="input" value=${username} onInput=${(e) => setUsername(e.target.value.trim())} /></div>
      <div><label class="label">Новый пароль</label><input class="input" type="password" placeholder="Оставьте пустым, чтобы не менять" value=${password} onInput=${(e) => setPassword(e.target.value)} /></div>
      <div class="row"><button class="btn" disabled=${busy} onClick=${check}>${busy ? html`<${Spinner} />` : null} Проверить соединение</button>
        ${status ? html`<span class=${status.ok ? '' : 'error-text'} style=${status.ok ? { color: '#2FB877' } : null}>${status.ok ? `Вход выполнен · ${status.count} во «Входящих»` : status.error}</span>` : null}</div>
      ${a.lastSync ? html`<div class="hint">Последняя синхронизация ${relative(a.lastSync)}</div>` : null}
    </div>
    <div class="modal-foot"><button class="btn" onClick=${close}>Отмена</button><button class="btn primary" disabled=${busy} onClick=${save}>Сохранить</button></div>`;
}

// MARK: - Вид

const boxLabel = (a) => a.name || a.email;

/** HTML письма на белом «листе»: без скриптов, внешние картинки — только по кнопке. */
function sheet(content, remote) {
  let body = content.html || `<pre style="white-space:pre-wrap;font:14px/1.5 -apple-system,sans-serif">${(content.text || '').replace(/&/g, '&amp;').replace(/</g, '&lt;')}</pre>`;
  for (const [cid, url] of Object.entries(content.inline || {})) body = body.split(`cid:${cid}`).join(url);
  const csp = `default-src 'none'; style-src 'unsafe-inline' ${remote ? 'https: http:' : ''}; img-src data: ${remote ? 'https: http:' : ''}; font-src ${remote ? 'https:' : "'none'"}`;
  return `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${csp}"><base target="_blank">
    <style>body{margin:0;padding:22px 24px;color:#191919;background:#fff;font:14px/1.5 -apple-system,BlinkMacSystemFont,sans-serif;word-wrap:break-word}img{max-width:100%;height:auto}</style></head><body>${body}</body></html>`;
}

function Reader({ m, onMoveMenu }) {
  const [content, setContent] = useState(mail.contents[m.id]);
  const [error, setError] = useState('');
  const [remote, setRemote] = useState(false);
  useEffect(() => {
    setRemote(false);
    if (mail.contents[m.id]) { setContent(mail.contents[m.id]); return; }
    setContent(null); setError('');
    api(`/v1/w/mail/messages/${m.id}`).then((c) => { mail.contents[m.id] = c; setContent(c); mail.markSeen(m.id); })
      .catch((e) => setError(e.message));
  }, [m.id]);
  const hasRemote = content?.html && /<img[^>]+src=["']?https?:/i.test(content.html);
  return html`<div class="mail-read">
    <div style="padding:18px 22px 12px;border-bottom:1px solid var(--line)">
      <${Mono}>${new Date(m.date).toLocaleString('ru', { day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit' })}<//>
      <div class="serif" style="font-size:24px;margin:6px 0 8px">${m.subject}</div>
      <div class="row"><div class="grow"><b>${m.fromName || m.fromAddr}</b> <span class="muted small">${m.fromName ? m.fromAddr : ''}</span>
        ${content?.to?.length ? html`<div class="muted small ellipsis">Кому: ${content.to.map((t) => t.name || t.email).join(', ')}</div>` : null}</div>
        <button class="btn small" onClick=${(e) => onMoveMenu(e, m)}><${Icon} name="folder" /> В папку</button>
        <button class="btn small" onClick=${() => saveToPage(m, content)}><${Icon} name="file-plus" /> В страницу</button></div>
      ${content?.attachments?.length ? html`<div class="row" style="flex-wrap:wrap;margin-top:10px">${content.attachments.map((a) => html`
        <button class="attach" onClick=${() => downloadAttachment(m.id, a)}><${Icon} name="paperclip" /> ${a.name} <span class="faint small">${Math.ceil(a.size / 1024)} КБ</span></button>`)}</div>` : null}
      ${hasRemote && !remote ? html`<button class="btn small" style="margin-top:10px" onClick=${() => setRemote(true)}><${Icon} name="image" /> Показать картинки</button>` : null}
    </div>
    <div style="flex:1;min-height:0;padding:14px;background:var(--bg)">
      ${error ? html`<div class="error-text">${error}</div>` : !content ? html`<div class="row muted"><${Spinner} /> Загружаю письмо…</div>`
        : html`${content.gone ? html`<div class="muted small" style="margin-bottom:8px">Письма больше нет на сервере — показан сохранённый текст.</div>` : null}
          <iframe class="mail-sheet" sandbox="allow-popups allow-popups-to-escape-sandbox" srcdoc=${sheet(content, remote)} style="height:100%"></iframe>`}
    </div>
  </div>`;
}

async function downloadAttachment(id, a) {
  try {
    const r = await api(`/v1/w/mail/messages/${id}/attachments/${a.index}`, undefined, { raw: true });
    const link = document.createElement('a');
    link.href = URL.createObjectURL(await r.blob());
    link.download = a.name;
    link.click();
  } catch (e) { toast(e.message, true); }
}

/** Письмо — страницей в первом пространстве: заголовок, отправитель и текст. */
function saveToPage(m, content) {
  const space = S.db.spaces[0];
  if (!space) return toast('Сначала создайте пространство', true);
  const text = content?.text || m.snippet || '';
  const md = `**${m.fromName || m.fromAddr}** · ${new Date(m.date).toLocaleString('ru')}\n\n` + text.split(/\n{2,}/).map((p) => p.replace(/\n/g, ' ')).join('\n\n');
  const id = S.createPage(space.id, null, m.subject, toJson(fromMarkdown(md)));
  S.savePage(id, { icon: '✉️' });
  open({ type: 'page', id });
}

export function MailView() {
  const m = useMail();
  const db = S.useData();
  const [box, setBox] = useState({ type: 'inbox', id: null });
  const [selected, setSelected] = useState(null);
  const [query, setQuery] = useState('');
  const [dropOn, setDropOn] = useState(null);

  const list = useMemo(() => {
    const q = query.trim().toLowerCase();
    return m.messages.filter((x) => (box.type === 'folder' ? x.folderId === box.id : !x.folderId && (!box.id || x.accountId === box.id)))
      .filter((x) => !q || `${x.subject} ${x.fromName} ${x.fromAddr} ${x.snippet}`.toLowerCase().includes(q));
  }, [m.messages, box, query]);
  const current = m.messages.find((x) => x.id === selected);

  if (!db.mailAccounts.length) {
    return html`<div class="scroll" style="display:grid;place-items:center"><${EmptyState} icon="mail" title="Вся почта в одном месте"
      action=${html`<button class="btn primary lg" onClick=${() => addMailSheet()}>Подключить почту</button>`}>
      Подключите несколько адресов — письма из всех ящиков соберутся в единый список.<//></div>`;
  }

  const moveMenu = (e, msg) => menu(e.currentTarget || e, [
    { header: 'Переместить в папку' },
    ...db.mailFolders.map((f) => ({ label: f.name, icon: 'folder', action: () => mail.move([msg.id], f.id) })),
    { label: 'Новая папка…', icon: 'folder-plus', action: async () => { const n = await promptBox('Новая папка', '', { ok: 'Создать' }); if (n) { const id = uid(); await S.put('mailFolder', { id, name: n, sort: db.mailFolders.length, created: Date.now() }); mail.move([msg.id], id); } } },
    msg.folderId && { label: 'Вернуть во «Входящие»', icon: 'inbox', action: () => mail.move([msg.id], null) },
  ].filter(Boolean));

  const accountMenu = (e, a) => { e.preventDefault(); menu(e, [
    { label: 'Настроить ящик…', action: () => editMailSheet(a.id) },
    { label: 'Цветовая метка', items: [...Object.entries(TAGS).map(([k, [t, c]]) => ({ label: t, icon: html`<span style="width:9px;height:9px;border-radius:50%;background:${c}"></span>`, action: () => S.put('mailAccount', { ...a, color: k }) })), { label: 'Без метки', action: () => S.put('mailAccount', { ...a, color: '' }) }] },
    { label: 'Проверить соединение', action: () => editMailSheet(a.id, true) },
    { label: 'Обновить', action: () => mail.sync(a.id) }, '-',
    { label: 'Отключить ящик', danger: true, action: async () => { if (await confirmBox(`Отключить ${a.email}?`, 'Письма этого ящика пропадут из Artifact. На сервере почты ничего не изменится.', { ok: 'Отключить' })) { await S.remove('mailAccount', a.id); mail.reload(); setBox({ type: 'inbox', id: null }); } } },
  ]); };

  const drop = (key, folder) => ({
    onDragOver: (e) => { if (e.dataTransfer.types.includes('text/saturn-mail')) { e.preventDefault(); setDropOn(key); } },
    onDragLeave: () => setDropOn(null),
    onDrop: (e) => { setDropOn(null); const id = +e.dataTransfer.getData('text/saturn-mail'); if (id) mail.move([id], folder); },
  });
  const unreadIn = (pred) => m.messages.filter((x) => !x.seen && pred(x)).length;
  const row = (on, icon, label, count, onClick, extra = {}, key) => html`<button class=${'side-row' + (on ? ' on' : '')} style=${dropOn === key ? { boxShadow: 'inset 0 0 0 1.5px var(--accent)' } : null} onClick=${onClick} ...${extra}>
    <span class="ico">${icon}</span><span class="grow ellipsis">${label}</span>${count ? html`<span class="count">${count}</span>` : null}</button>`;
  const title = box.type === 'folder' ? db.mailFolders.find((f) => f.id === box.id)?.name : box.id ? boxLabel(db.mailAccounts.find((a) => a.id === box.id) || {}) : 'Входящие';

  return html`<div class=${'mail' + (current ? ' reading' : '')}>
    <aside class="mail-side">
      ${row(box.type === 'inbox' && !box.id, html`<${Icon} name="inbox" />`, 'Все входящие', unreadIn((x) => !x.folderId), () => setBox({ type: 'inbox', id: null }), drop('inbox', null), 'inbox')}
      <${Mono} style=${{ padding: '16px 9px 6px' }}>Ящики<//>
      ${db.mailAccounts.map((a) => row(box.type === 'inbox' && box.id === a.id,
        a.icon ? html`<span>${a.icon}</span>` : MAIL_PROVIDERS[a.provider]?.logo ? html`<${ConnectorLogo} name=${MAIL_PROVIDERS[a.provider].logo} size=${14} />` : html`<${Icon} name="mail" />`,
        html`${boxLabel(a)} ${a.color ? html`<span style="display:inline-block;width:7px;height:7px;border-radius:50%;background:${TAGS[a.color]?.[1]}"></span>` : ''} ${a.error ? html`<${Icon} name="triangle-alert" style=${{ color: 'var(--orange)' }} />` : ''}`,
        unreadIn((x) => !x.folderId && x.accountId === a.id), () => setBox({ type: 'inbox', id: a.id }), { onContextMenu: (e) => accountMenu(e, a) }))}
      <div class="row" style="padding:16px 0 6px 9px"><${Mono} style=${{ flex: 1 }}>Папки<//>
        <button class="icon-btn" title="Новая папка" onClick=${async () => { const n = await promptBox('Новая папка', '', { ok: 'Создать' }); if (n) S.put('mailFolder', { id: uid(), name: n, sort: db.mailFolders.length, created: Date.now() }); }}><${Icon} name="plus" /></button></div>
      ${db.mailFolders.length ? db.mailFolders.map((f) => row(box.type === 'folder' && box.id === f.id, html`<${Icon} name="folder" />`, f.name, m.messages.filter((x) => x.folderId === f.id).length,
        () => setBox({ type: 'folder', id: f.id }), { ...drop(f.id, f.id), onContextMenu: (e) => { e.preventDefault(); menu(e, [
          { label: 'Переименовать…', action: async () => { const n = await promptBox('Переименовать папку', f.name); if (n) S.put('mailFolder', { ...f, name: n }); } },
          { label: 'Удалить папку', danger: true, action: async () => { await S.remove('mailFolder', f.id); mail.reload(); } }]); } }, f.id))
        : html`<div class="hint" style="padding:0 9px">Создайте папку и перетащите в неё письма — они уйдут из «Входящих» только в Artifact.</div>`}
      ${db.mailAccounts.filter((a) => a.error).map((a) => html`<div class="error-text" style="padding:10px 9px 0;font-size:11.5px">${a.email}: ${a.error}</div>`)}
      <div class="row" style="padding:16px 9px"><button class="btn small" onClick=${() => addMailSheet()}><${Icon} name="plus" /> Ящик</button></div>
    </aside>
    <div class="mail-list">
      <div style="padding:16px 14px 10px" class="col">
        <div class="row"><div class="serif grow ellipsis" style="font-size:28px">${title}</div>
          <button class="icon-btn" title="Обновить" onClick=${() => mail.sync()}>${m.syncing ? html`<${Spinner} />` : html`<${Icon} name="refresh-cw" />`}</button></div>
        <${SearchField} value=${query} onInput=${setQuery} placeholder="Поиск по письмам" />
      </div>
      <div class="mail-items">${list.map((x) => html`<button key=${x.id} class=${'mail-item' + (x.id === selected ? ' on' : '') + (x.seen ? '' : ' unread')}
        draggable="true" onDragStart=${(e) => e.dataTransfer.setData('text/saturn-mail', String(x.id))}
        onClick=${() => setSelected(x.id)} onContextMenu=${(e) => { e.preventDefault(); menu(e, [
          { label: 'Переместить в папку', items: [...db.mailFolders.map((f) => ({ label: f.name, action: () => mail.move([x.id], f.id) })), x.folderId && { label: 'Вернуть во «Входящие»', action: () => mail.move([x.id], null) }].filter(Boolean) },
          { label: 'Сохранить страницей', action: () => saveToPage(x, mail.contents[x.id]) }]); }}>
        <div class="row"><span class="from grow ellipsis">${x.fromName || x.fromAddr}</span><span class="faint small">${relative(x.date)}</span></div>
        <div class="subj ellipsis">${x.subject}</div><div class="snip">${x.snippet}</div></button>`)}
        ${!list.length ? html`<div class="empty-state small">${query ? 'Ничего не нашлось' : 'Писем нет'}</div>` : null}</div>
    </div>
    ${current ? html`<div style="flex:1;min-width:0;display:flex;flex-direction:column">
        <button class="btn small menu-toggle" style="margin:8px" onClick=${() => setSelected(null)}>← К списку</button>
        <${Reader} m=${current} onMoveMenu=${moveMenu} /></div>`
      : html`<div class="mail-read" style="align-items:center;justify-content:center;text-align:center">
        <${Serif} lead="Выберите" italic="письмо" size=${24} /><div class="muted" style="margin-top:6px">${m.messages.length} писем из ${db.mailAccounts.length} ящ.</div></div>`}
    <${MiraDock} ctx=${{ mail: m, list, current, title, accounts: db.mailAccounts, onOpen: (id) => { const x = m.messages.find((y) => y.id === id); if (x?.folderId && !(box.type === 'folder' && box.id === x.folderId)) setBox({ type: 'folder', id: x.folderId }); else if (x && !x.folderId && box.type === 'folder') setBox({ type: 'inbox', id: null }); setSelected(id); } }} />
  </div>`;
}
