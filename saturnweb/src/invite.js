// Приглашения по ссылке: окно создания ссылки, список ссылок с откликами (настройки пространства и проекта)
// и страница, которую видит приглашённый (#/join/<token>) — поверх случайного фона окно «Вас пригласили…».
// Сервер — saturnadmin/src/workspace.ts, раздел «Приглашения по ссылке».
import { useEffect, useState } from '../vendor/preact-htm.js';
import { api, store, token as session } from './api.js';
import { login, refresh, signOut, useAccount } from './account.js';
import * as S from './store.js';
import { ProjectTile } from './project-tile.js';
import { Avatar, confirmBox, html, Icon, modal, Spinner, toast } from './ui.js';

export const TTLS = [
  { id: '1h', label: '1 час' }, { id: '1d', label: '1 день' }, { id: '3d', label: '3 дня' },
  { id: '7d', label: 'Неделя' }, { id: '30d', label: 'Месяц' }, { id: 'never', label: 'Бессрочно' },
];
const BACKGROUNDS = ['assets/invite/bg-lake.webp', 'assets/invite/bg-rocks.webp', 'assets/invite/bg-study.webp'];

export const inviteUrl = (t) => new URL(`#/join/${t}`, location.href.split('#')[0]).href;
/** Токен приглашения из адреса (#/join/<token>) или null. */
export const joinToken = () => /^#\/join\/([A-Za-z0-9_-]{16,64})$/.exec(location.hash)?.[1] || null;

const dateTime = (ms) => new Date(ms).toLocaleString('ru', { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' });
const day = (ms) => new Date(ms).toLocaleDateString('ru', { day: 'numeric', month: 'long', year: new Date(ms).getFullYear() === new Date().getFullYear() ? undefined : 'numeric' });
const expiry = (ms) => (ms ? `до ${dateTime(ms)}` : 'бессрочно');

async function copy(text) {
  try { await navigator.clipboard.writeText(text); toast('Ссылка скопирована'); }
  catch { toast('Не удалось скопировать — выделите ссылку вручную', true); }
}

const createLink = (spaceId, projectId, ttl) => api('/v1/w/invite-links', { spaceId, projectId: projectId || null, ttl });
const listLinks = (spaceId, projectId) => api(`/v1/w/invite-links?spaceId=${encodeURIComponent(spaceId)}${projectId ? '&projectId=' + encodeURIComponent(projectId) : ''}`).then((r) => r.links);
const revokeLink = (id) => api(`/v1/w/invite-links/${encodeURIComponent(id)}/revoke`, {});

/** Может ли текущий пользователь приглашать в пространство: Архитектор или Модератор. */
export function canInvite(space) {
  if (!space) return false;
  if (S.isSpaceOwner(space)) return true;
  const me = S.me()?.id;
  return (S.db.members[space.id] || []).find((m) => m.id === me)?.role === 'moderator';
}

// MARK: - Окно создания ссылки

/** Срок ссылки — ползунок по шести отметкам: подпись сверху, заливка до выбранной отметки. */
function TtlSlider({ value, onChange }) {
  const i = Math.max(0, TTLS.findIndex((t) => t.id === value)), last = TTLS.length - 1;
  return html`<div class="ttl-slider">
    <div class="ttl-label">${TTLS[i].label}<${Icon} name="chevron-right" size=${14} /></div>
    <div class="ttl-track" style=${{ '--f': i / last }}>
      <div class="ttl-fill"></div>
      ${TTLS.map((t, n) => html`<span key=${t.id} class=${'ttl-dot' + (n <= i ? ' on' : '')} style=${{ left: `calc(14px + (100% - 28px) * ${n / last})` }}></span>`)}
      <div class="ttl-thumb"></div>
      <input type="range" min="0" max=${last} step="1" value=${i} aria-label="Срок действия ссылки" aria-valuetext=${TTLS[i].label}
        onInput=${(e) => onChange(TTLS[+e.target.value].id)} />
    </div>
  </div>`;
}

function InviteDialog({ spaceId, projectId: initialProject, close, onCreated }) {
  const space = S.space(spaceId);
  const projects = S.projects(spaceId).filter((p) => !space?.projects || space.projects.includes(p.id));
  const [projectId, setProjectId] = useState(initialProject || '');
  const [ttl, setTtl] = useState('7d');
  const [link, setLink] = useState(null);
  const [busy, setBusy] = useState(false);
  const personal = S.isSpaceOwner(space) && S.spaceType(space) !== 'team';
  const target = projectId ? S.folder(projectId) : null;

  const create = async () => {
    setBusy(true);
    try {
      const r = await createLink(spaceId, projectId, ttl);
      setLink({ ...r, url: inviteUrl(r.token) });
      onCreated?.();
      try { await navigator.clipboard.writeText(inviteUrl(r.token)); toast('Ссылка создана и скопирована'); } catch { /* без доступа к буферу */ }
    } catch (e) { toast(e.message, true); }
    setBusy(false);
  };
  const reset = (fn) => (v) => { fn(v); setLink(null); };

  return html`<div class="invite-dialog">
    <button class="icon-btn invite-close" title="Закрыть" aria-label="Закрыть" onClick=${close}><${Icon} name="x" /></button>
    <div class="invite-hero"><img src="assets/invite/people.webp" alt="" width="190" height="176" /></div>
    <div class="invite-dialog-body">
      <div class="invite-titles"><h2>Пригласить в ${target ? 'проект' : 'пространство'}</h2>
        <span class="muted">${target ? target.name : space?.name || ''}</span></div>
      ${personal ? html`<div class="invite-note"><${Icon} name="info" size=${15} /><span>Сделайте пространство общим, чтобы приглашать людей.</span></div>` : html`
        ${projects.length ? html`<select class="select" value=${projectId} onChange=${(e) => reset(setProjectId)(e.target.value)} aria-label="Куда приглашаем">
            ${S.isSpaceOwner(space) || !space?.projects ? html`<option value="">Всё пространство</option>` : null}
            ${projects.map((p) => html`<option value=${p.id}>Проект «${p.name}»</option>`)}
          </select>` : null}
        <${TtlSlider} value=${ttl} onChange=${reset(setTtl)} />
        ${link ? html`<div class="invite-link-row"><input class="input invite-url" readonly value=${link.url} aria-label="Ссылка-приглашение" onFocus=${(e) => e.target.select()} />
              <button class="btn primary" onClick=${() => copy(link.url)}><${Icon} name="copy" /> Копировать</button></div>`
        : html`<button class="btn primary invite-create" disabled=${busy || (!projectId && space?.projects && !S.isSpaceOwner(space))} onClick=${create}>
            ${busy ? html`<${Spinner} />` : html`<${Icon} name="link" />`} Создать ссылку</button>`}`}
    </div>
  </div>`;
}

export const openInviteDialog = ({ spaceId, projectId, onCreated } = {}) =>
  modal((close) => html`<${InviteDialog} spaceId=${spaceId} projectId=${projectId} close=${close} onCreated=${onCreated} />`, { size: 'invite' });

// MARK: - Ссылки и отклики (настройки)

const STATUS = {
  accepted: { label: 'Принял приглашение', cls: 'ok', icon: 'circle-check' },
  declined: { label: 'Отказался', cls: 'bad', icon: 'x' },
  opened: { label: 'Открыл, ещё не ответил', cls: '', icon: 'clock' },
};
const STATE = { active: 'Активна', expired: 'Истекла', revoked: 'Отозвана' };

function LinkCard({ l, showProject, onRevoke }) {
  const url = inviteUrl(l.token);
  const project = l.projectId ? S.folder(l.projectId) : null;
  const counts = ['accepted', 'declined', 'opened'].map((s) => l.uses.filter((u) => u.status === s).length);
  return html`<div class=${'invite-link-card ' + l.state}>
    <div class="invite-link-head">
      <span class=${'invite-state ' + l.state}>${STATE[l.state]}</span>
      <span class="grow muted small ellipsis">${showProject ? (project ? `Проект «${project.name}» · ` : 'Всё пространство · ') : ''}${l.creator.name || l.creator.email} · ${day(l.createdAt)} · ${l.state === 'active' ? expiry(l.expiresAt) : l.state === 'expired' ? `истекла ${dateTime(l.expiresAt)}` : `отозвана ${dateTime(l.revokedAt)}`}</span>
      ${l.state === 'active' ? html`<button class="btn small danger-ghost" onClick=${() => onRevoke(l)}>Отозвать</button>` : null}
    </div>
    ${l.state === 'active' ? html`<div class="invite-link-row"><input class="input invite-url" readonly value=${url} aria-label="Ссылка-приглашение" onFocus=${(e) => e.target.select()} />
      <button class="btn" onClick=${() => copy(url)}><${Icon} name="copy" /> Копировать</button></div>` : null}
    ${l.uses.length ? html`<div class="invite-uses">
      <div class="muted small">Открыли: ${l.uses.length} · приняли ${counts[0]} · отказались ${counts[1]}${counts[2] ? ` · без ответа ${counts[2]}` : ''}</div>
      ${l.uses.map((u) => html`<div class="invite-use" key=${u.id}>
        <span class="grow col" style="min-width:0"><span class="ellipsis">${u.name || u.email}</span><span class="muted small ellipsis">${u.email}</span></span>
        <span class=${'invite-status ' + STATUS[u.status].cls} title=${dateTime(u.decidedAt || u.openedAt)}><${Icon} name=${STATUS[u.status].icon} size=${13} /> ${STATUS[u.status].label}</span>
      </div>`)}
    </div>` : html`<div class="muted small">Ссылку ещё никто не открывал.</div>`}
  </div>`;
}

export function InviteLinks({ spaceId, projectId }) {
  S.useData();
  const [links, setLinks] = useState(null);
  const [error, setError] = useState('');
  const [archive, setArchive] = useState(false);
  const load = () => listLinks(spaceId, projectId).then((l) => { setLinks(l); setError(''); }).catch((e) => setError(e.message));
  useEffect(() => { load(); const t = setInterval(load, 15_000); return () => clearInterval(t); }, [spaceId, projectId]);
  const revoke = async (l) => {
    if (!await confirmBox('Отозвать ссылку?', 'Открыть приглашение по ней больше не получится. Те, кто уже принял его, останутся участниками.', { ok: 'Отозвать' })) return;
    try { await revokeLink(l.id); await load(); toast('Ссылка отозвана'); } catch (e) { toast(e.message, true); }
  };
  const active = (links || []).filter((l) => l.state === 'active'), old = (links || []).filter((l) => l.state !== 'active');
  return html`<div class="col" style="gap:14px">
    <div class="row" style="gap:12px;flex-wrap:wrap">
      <span class="grow muted small" style="min-width:220px">Срок — от часа до бессрочного; бессрочных ссылок может быть сколько угодно.</span>
      <button class="btn primary" onClick=${() => openInviteDialog({ spaceId, projectId, onCreated: load })}><${Icon} name="link" /> Создать ссылку</button>
    </div>
    ${error ? html`<div class="field-error" role="alert">${error}</div>` : null}
    ${!links ? (error ? null : html`<div class="muted">Загрузка…</div>`) : html`
      ${active.length ? active.map((l) => html`<${LinkCard} key=${l.id} l=${l} showProject=${!projectId} onRevoke=${revoke} />`)
        : html`<div class="invite-empty muted">Активных ссылок нет — создайте ссылку и отправьте её тому, кого хотите пригласить.</div>`}
      ${old.length ? html`<button class="btn small invite-archive-toggle" aria-expanded=${archive} onClick=${() => setArchive(!archive)}>
          <${Icon} name=${archive ? 'chevron-up' : 'chevron-down'} /> Истёкшие и отозванные · ${old.length}</button>
        ${archive ? old.map((l) => html`<${LinkCard} key=${l.id} l=${l} showProject=${!projectId} onRevoke=${revoke} />`) : null}` : null}`}
  </div>`;
}

// MARK: - Страница приглашения

function TargetIcon({ info, size = 72 }) {
  if (info.project) return html`<${ProjectTile} p=${info.project} size=${size} />`;
  const s = info.space, box = { width: size + 'px', height: size + 'px', fontSize: Math.round(size * 0.55) + 'px' };
  if (s.iconImage) return html`<span class="join-space-ico" style=${box}><img src=${s.iconImage} alt="" /></span>`;
  return html`<span class="join-space-ico" style=${box}>${s.icon || html`<${Icon} name="users" size=${Math.round(size * 0.45)} />`}</span>`;
}

/** Не вошли — вход прямо на странице приглашения. Аккаунт выдаёт администратор или каталог (LDAP). */
function JoinLogin() {
  const a = useAccount();
  const [name, setName] = useState(a.login || '');
  const [password, setPassword] = useState('');
  const submit = (e) => { e.preventDefault(); if (name.trim() && password && !a.busy) login(name.trim(), password); };
  return html`<form class="join-form" onSubmit=${submit}>
    <h2 class="join-title">Вход в Artifact</h2>
    <p class="join-sub">Войдите, чтобы ответить на приглашение. Нет аккаунта — обратитесь к администратору.</p>
    <input class="join-input" name="login" placeholder="Логин или почта" autocomplete="username" autocapitalize="none" spellcheck="false" aria-label="Логин или почта" value=${name} onInput=${(e) => setName(e.target.value)} required />
    <input class="join-input" name="password" type="password" placeholder="Пароль" autocomplete="current-password" aria-label="Пароль" value=${password} onInput=${(e) => setPassword(e.target.value)} required />
    <button class="join-btn primary" disabled=${a.busy || !name.trim() || !password}>${a.busy ? html`<${Spinner} />` : 'Войти'}</button>
    ${a.error ? html`<div class="join-error" role="alert">${a.error}</div>` : null}
  </form>`;
}

export function JoinPage({ token, onDone }) {
  const a = useAccount();
  const [bg] = useState(() => BACKGROUNDS[Math.floor(Math.random() * BACKGROUNDS.length)]);
  const [info, setInfo] = useState(null);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState('');
  const [declined, setDeclined] = useState(false);
  const signedIn = !!session.get() && !!a.me;
  const uid = a.me?.user?.id || '';

  useEffect(() => { if (session.get()) refresh(); }, []);
  useEffect(() => {
    let alive = true;
    setError(null);
    api(`/v1/w/join/${token}`).then((r) => { if (alive) { setInfo(r); setDeclined(r.me?.status === 'declined'); } })
      .catch((e) => { if (alive) setError(e); });
    return () => { alive = false; };
  }, [token, uid]);

  const goApp = (route) => { store.set('saturn.joined', route || null); location.hash = route?.projectId ? `/tasks/${route.projectId}` : route?.spaceId ? `/space/${route.spaceId}` : '/'; onDone?.(); };
  const respond = async (action) => {
    setBusy(action);
    try {
      const r = await api(`/v1/w/join/${token}`, { action });
      if (action === 'accept') { await refresh(); toast(info.project ? 'Вы присоединились к проекту' : 'Вы присоединились к пространству'); goApp(r); }
      else setDeclined(true);
    } catch (e) { toast(e.message, true); }
    setBusy('');
  };

  let body;
  if (error) {
    body = html`<div class="join-form center">
      <span class="join-badge bad"><${Icon} name="link" size=${26} /></span>
      <h2 class="join-title">Приглашение недействительно</h2>
      <p class="join-sub">${error.message}</p>
      <button class="join-btn" onClick=${() => goApp()}>Открыть Artifact</button>
    </div>`;
  } else if (!info) {
    body = html`<div class="join-form center"><${Spinner} /></div>`;
  } else if (!signedIn) {
    body = html`<${JoinHeader} info=${info} /><${JoinLogin} />`;
  } else {
    const me = info.me || {};
    const where = info.project ? 'проект' : 'пространство';
    body = html`<${JoinHeader} info=${info} />
      <div class="join-actions">
        ${me.self ? html`<p class="join-sub center">Это ваша ссылка-приглашение — отправьте её тому, кого хотите позвать.</p>
            <button class="join-btn primary" onClick=${() => copy(inviteUrl(token))}>Скопировать ссылку</button>
            <button class="join-btn" onClick=${() => goApp()}>Открыть Artifact</button>`
        : me.joined && me.status !== 'declined' ? html`<p class="join-sub center">Вы уже участник — ${where} доступно вам в Artifact.</p>
            <button class="join-btn primary" onClick=${() => goApp({ spaceId: info.space.id, projectId: info.project?.id })}>Открыть ${where}</button>`
        : declined ? html`<p class="join-sub center">Вы отказались от приглашения. Передумаете — его можно принять, пока ссылка действует.</p>
            <button class="join-btn primary" disabled=${!!busy} onClick=${() => respond('accept')}>${busy === 'accept' ? html`<${Spinner} />` : 'Всё-таки принять'}</button>
            <button class="join-btn" onClick=${() => goApp()}>Перейти в Artifact</button>`
        : html`<button class="join-btn primary" disabled=${!!busy} onClick=${() => respond('accept')}>${busy === 'accept' ? html`<${Spinner} />` : 'Принять приглашение'}</button>
            <button class="join-btn" disabled=${!!busy} onClick=${() => respond('decline')}>${busy === 'decline' ? html`<${Spinner} />` : 'Отклонить приглашение'}</button>`}
        <div class="join-who">Вы вошли как ${a.me.user.email} · <button class="join-link inline" onClick=${() => signOut()}>сменить аккаунт</button></div>
      </div>`;
  }

  return html`<div class="join-page">
    <div class="join-bg" style=${{ backgroundImage: `url("${bg}")` }}></div>
    <div class="join-shade"></div>
    <div class="join-brand">Artifact</div>
    <main class="join-card" aria-live="polite">${body}</main>
  </div>`;
}

function JoinHeader({ info }) {
  return html`<div class="join-head">
    <${TargetIcon} info=${info} />
    <div class="join-inviter"><${Avatar} name=${info.inviter.name} color=${info.inviter.color || 'sky'} photo=${info.inviter.avatar} size=${22} />
      <span><b>${info.inviter.name}</b> пригласил вас в ${info.project ? 'проект' : 'пространство'}</span></div>
    <h1 class="join-name">${info.project ? info.project.name : info.space.name}</h1>
    ${info.project ? html`<div class="join-meta">Пространство «${info.space.name}»</div>` : null}
    <div class="join-meta"><${Icon} name="clock" size=${13} /> ${info.expiresAt ? `Приглашение действует до ${dateTime(info.expiresAt)}` : 'Бессрочное приглашение'}</div>
  </div>`;
}

/** После принятия приглашения: сделать пространство активным в переключателе. */
export function applyJoined() {
  const r = store.get('saturn.joined');
  if (!r) return;
  store.set('saturn.joined', null);
  if (r.spaceId) S.setActiveSpace(r.spaceId);
}
