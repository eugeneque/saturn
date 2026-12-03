// Страница: редактор Editor.js во фрейме (editor/, общий код с macOS) и панель над ним — как UI/PageView.swift.
import { installPolygonMetrics } from './widgets/polygon-metrics.js';
import { useEffect, useRef, useState } from '../vendor/preact-htm.js';
import { ACTIONS, actionSystem, complete, defaultModel, modelTitle, permission, snippetSystem } from './ai.js';
import { account } from './account.js';
import { api, uid } from './api.js';
import { markdown } from './blocks.js';
import { calendars, useCalendars } from './calendar/center.js';
import { addEventSheet } from './calendar/sheets.js';
import { detect, fallbackTitle, label as dateLabel } from './dates.js';
import { digestData } from './digest.js';
import { canReanalyze, commentsLocked, grantMentionedMeetings, upgradeLegacyPage, MeetingAskBar, MeetingDatesBar, meetingOf, MeetingVoicesBar, movePageChecked, reanalyze } from './meetings.js';
import * as S from './store.js';
import { openTask, taskIndex } from './tasks.js';
import { accentFor, alertBox, confirmBox, html, Icon, menu, modal, relative, Spinner, toast } from './ui.js';
import { focusComment, markRead } from './notifications.js';
import { open, prune } from './workspace.js';

/** Цвета соавторов — те же, что у флажков в редакторе (editor/bridge.js). */
const PRESENCE_COLORS = ['#7564DC', '#E5484D', '#12A594', '#F76B15', '#3E63DD', '#D6409F', '#46A758', '#AD7F58', '#0090FF', '#8E4EC6'];
const initials = (name) => String(name || '?').split(/\s+/).slice(0, 2).map(w => w[0] || '').join('').toUpperCase();

/** Названия и значки страниц для ссылок «/» и строк баз. */
const pageIndex = () => S.db.pages.map((p) => ({
  id: p.id, title: p.title, icon: p.icon,
  path: [S.space(p.spaceId)?.name || '', ...S.folderPath(p.folderId).map((f) => f.name)].filter(Boolean).join(' / '),
  project: S.projectOf(p.folderId)?.id || '', folder: p.folderId || '',
}));

/** Папки — для виджета «Папки проекта» в Widget Polygon. */
const folderIndex = () => S.db.folders.map((f) => ({
  id: f.id, name: f.name, parent: f.parentId || '', space: f.spaceId, spaceName: S.space(f.spaceId)?.name || '', project: f.type === 'project' && !f.parentId ? '1' : '', pages: String(S.pageCount(f.id)),
}));

/** Обложка для редактора: у своей картинки — ссылка на файл на сервере. */
function coverObject(json) {
  if (!json) return null;
  try {
    const c = JSON.parse(json);
    if (c.kind === 'image' && c.file) c.src = '/v1/f/' + encodeURIComponent(c.file);
    return c;
  } catch { return null; }
}

function meta(p) {
  const created = new Date(p.created).toLocaleString('ru', { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' });
  return `Создана ${created} · изменена ${relative(p.updated)}`;
}

/**
 * Встроенный вид (bare) — для «Обзора»: от страницы видна только сетка виджетов, без шапки, названия и прочих
 * блоков; страница сразу в правке (сетку можно менять), высота фрейма — по содержимому.
 */
const BARE_CSS = `:root{color-scheme:light dark}
html,body{background:transparent!important}
#toolbar,#cover,#crumbs,#head,#title,#meta,.ce-toolbar,.ce-inline-toolbar,.ce-settings,.disc-rail,.disc-btn{display:none!important}
.page{padding:0!important;margin:0!important;max-width:none!important;width:auto!important}
.ce-block:not(:has(.wp)){display:none!important}
.codex-editor__redactor{padding-bottom:0!important;margin:0!important}
.ce-block__content{max-width:none!important;margin:0!important}
.wp{margin-top:30px!important}
.wp:not(.editing) .wp-bar{top:6px!important;right:6px!important;pointer-events:none!important}
.wp:not(.editing) .wp-toggle{opacity:0!important;pointer-events:none!important}
.wp:not(.editing):hover .wp-bar{pointer-events:auto!important}
.wp:not(.editing):hover .wp-toggle{opacity:1!important;pointer-events:auto!important}`;
function bareFrame(frame) {
  const doc = frame.contentDocument;
  if (!doc || doc.getElementById('bare-css')) return;
  const st = doc.createElement('style'); st.id = 'bare-css'; st.textContent = BARE_CSS; doc.head.appendChild(st);
  // Высота — до низа сетки: остальные блоки спрятаны, а у редактора снизу свой запас под курсор.
  const fit = () => {
    const wp = doc.querySelector('.wp');
    if (!wp) return;
    let bottom = wp.getBoundingClientRect().bottom;
    for (const pop of doc.querySelectorAll('.sp-pop')) bottom = Math.max(bottom, pop.getBoundingClientRect().bottom);
    frame.style.height = Math.max(120, Math.ceil(bottom + 12)) + 'px';
  };
  new ResizeObserver(fit).observe(doc.body);
  new MutationObserver(fit).observe(doc.body, { childList: true, subtree: true });
  setTimeout(fit, 80);
}

export function PageView({ id, bare }) {
  S.useData();
  useCalendars();
  const frame = useRef();
  const ready = useRef(false);
  const sentIndex = useRef('');
  const sentTasks = useRef('');
  const sentFolders = useRef('');
  const [processing, setProcessing] = useState(null);
  const [meetingNote, setMeetingNote] = useState('');
  const [participants, setParticipants] = useState([]);
  // Правка: страница открывается «запечённой», «Редактировать» включает правку (новая пустая — сразу в правке).
  const [editing, setEditingState] = useState(!!bare);
  const editingRef = useRef(!!bare);
  const history = useRef('');
  const seenSave = useRef(null);
  const presenceSession = useRef(uid());
  const loadSeq = useRef(0);
  const currentBlock = useRef('');
  const p = S.page(id);
  // Страницы нет в загруженной базе (ссылку открыл другой человек, или база ещё не догрузилась) — спрашиваем сервер.
  const [missing, setMissing] = useState(false);
  useEffect(() => {
    if (p) return;
    let off = false;
    setMissing(false);
    api(`/v1/w/pages/${encodeURIComponent(id)}`).then(() => S.reload()).then(() => { if (!off && !S.page(id)) setMissing(true); })
      .catch(() => { if (!off) setMissing(true); });
    return () => { off = true; };
  }, [id, !!p]);
  // Широкий вид — по умолчанию; «0» — пользователь выбрал узкий текст.
  const pref = key => key === 'wide' ? S.setting(`page.${id}.${key}`) !== '0' : S.setting(`page.${id}.${key}`) === '1';
  const favorite = pref('favorite');
  const locked = pref('locked');

  const call = (fn, ...args) => frame.current?.contentWindow?.saturn?.[fn]?.(...args);
  const reply = (rid, value) => call('reply', rid, value);

  async function load(supplied = null, remote = false) {
    const seq = ++loadSeq.current;
    let doc = supplied || await S.loadPage(id).catch((e) => { toast(e.message, true); return null; });
    // Старая запись встречи («Саммари» / «Расшифровка») перестраивается в «Кратко / Подробно / Файлы».
    if (!supplied && doc && meetingOf(id)) doc = (await upgradeLegacyPage(id, doc)) || doc;
    const info = S.page(id);
    // Пока страница грузилась, её могли закрыть: редактора уже нет. Или уже пошла загрузка новее — старая её не перебивает.
    if (!doc || !info || !frame.current || seq !== loadSeq.current) return;
    if (bare) bareFrame(frame.current);
    installPolygonMetrics(frame.current.contentWindow);
    const index = pageIndex();
    sentIndex.current = JSON.stringify(index);
    await call(remote ? 'loadRemote' : 'load', {
      id, title: doc.title, icon: doc.icon, meta: meta(info) + (history.current ? ' — ' + history.current : ''), data: doc.content, editing: editingRef.current,
      accent: getComputedStyle(document.documentElement).getPropertyValue('--accent').trim() || accentFor(S.setting('saturn.planet')),
      readOnly: pref('locked') || !!info.readOnly, wide: pref('wide'), smallText: pref('smallText'),
      pages: index, tasks: taskIndex(), folders: folderIndex(), cover: coverObject(doc.cover), dates: S.setting('ai.dates') !== '0',
      user: { id: account.me?.user?.id || '', name: account.me?.user?.name || account.me?.user?.email || '', photo: S.setting('profile.avatar') || '' },
      noComments: commentsLocked(id),
    });
  }

  // Сообщения от редактора (editor/web.js → postMessage).
  useEffect(() => {
    const onMessage = async (e) => {
      if (e.source !== frame.current?.contentWindow || e.origin !== location.origin) return;
      const msg = e.data?.saturnEditor;
      if (!msg) return;
      const rid = msg.requestId;
      if (msg.editSeq) queueMicrotask(() => call('ackLocal', msg.editSeq));
      switch (msg.type) {
        case 'ready': ready.current = true; load(); break;
        case 'presence': currentBlock.current = msg.block || ''; break;
        case 'editing': editingRef.current = !!msg.on; setEditingState(!!msg.on); break;
        case 'saved': api(`/v1/w/pages/${encodeURIComponent(id)}/saved`, { edited: !!msg.edited }).then((h) => { seenSave.current = Math.max(seenSave.current || 0, h.lastSave?.at || 0); applyHistory(h); }).catch(() => {}); break;
        case 'dirty': S.markPageDirty(id); break;
        case 'change': S.savePage(id, { content: msg.data }); grantMentionedMeetings(id, msg.data); break;
        case 'openTask': {
          const task = S.taskByKey(msg.key);
          if (task) openTask(task); else toast(`Задача ${msg.key} не найдена или недоступна`, true);
          break;
        }
        case 'title': S.savePage(id, { title: msg.text }); break;
        case 'icon': S.savePage(id, { icon: msg.text }); break;
        case 'cover': S.savePage(id, { cover: msg.data }); break;
        case 'renamePage': if (msg.id) S.savePage(msg.id, { title: msg.title || '' }); break;
        case 'openPage': if (S.page(msg.id)) open({ type: 'page', id: msg.id }); break;
        case 'openFolder': if (S.folder(msg.id)) open({ type: 'folder', id: msg.id }); break;
        case 'openCalendar': open({ type: 'calendar' }); break;
        case 'openMail': open({ type: 'mail' }); break;
        case 'digest': {
          try { reply(rid, await digestData(!!msg.force)); }
          catch (err) { reply(rid, { error: err.message }); }
          break;
        }
        case 'digestAction': {
          if (msg.action === 'acceptInvite') {
            try {
              await api(`/v1/w/invites/${encodeURIComponent(msg.id)}/respond`, { action: 'accept' });
              await S.reload(); toast('Вы присоединились к пространству');
            } catch (err) { toast(err.message, true); }
          } else if (msg.action === 'markRead') {
            markRead([msg.id]);
          } else if (msg.action === 'openNotification') {
            markRead([msg.id]);
            if (msg.taskId) {
              const task = S.taskById(msg.taskId);
              if (task) openTask(task); else toast('Задача недоступна или удалена', true);
            } else if (msg.pageId) {
              focusComment(msg);
              open({ type: 'page', id: msg.pageId });
            }
          }
          break;
        }
        case 'jsError': console.warn('Artifact editor:', msg.text); break;
        case 'createPage': {
          const here = S.page(id);
          if (!here) return reply(rid, null);
          const t = msg.text || msg.title || '';
          const nid = S.createPage(here.spaceId, here.folderId, t);
          call('setPages', pageIndex());
          reply(rid, { id: nid, title: t, icon: '' });
          break;
        }
        case 'ai': {
          let text = null, error = null;
          try { text = (await complete(snippetSystem(msg.action), msg.text)).trim(); } catch (err) { error = err.message; }
          call('aiResult', rid, text, error);
          break;
        }
        case 'unfurl': {
          const m = await api('/v1/w/unfurl?url=' + encodeURIComponent(msg.url)).catch(() => ({}));
          call('unfurlResult', rid, m);
          break;
        }
        case 'dates': reply(rid, datesFor(msg.texts || [], id)); break;
        // Graph View в Widget Polygon: ссылки между страницами проекта.
        case 'graph': {
          try { reply(rid, await api('/v1/w/graph', { ids: (msg.ids || []).slice(0, 500) })); }
          catch (err) { reply(rid, { error: err.message }); }
          break;
        }
        case 'dateAdd': dateAdd(msg); break;
        // Обсуждение в конце страницы (editor/discussion.js): только его адреса API.
        case 'discussion': {
          const path = String(msg.path || '');
          if (!DISCUSSION_PATH.test(path)) return reply(rid, { error: 'Недопустимый запрос' });
          try { reply(rid, { data: await api('/v1/w/' + path, msg.method === 'POST' ? (msg.body || {}) : undefined) }); }
          catch (err) { reply(rid, { error: err.message, status: err.status }); }
          break;
        }
      }
    };
    addEventListener('message', onMessage);
    // Редактор мог загрузиться раньше подписки (фоновая вкладка откладывает эффекты) — его «ready» уже ушло.
    if (!ready.current && frame.current?.contentWindow?.saturn) { ready.current = true; load(); }
    return () => { removeEventListener('message', onMessage); S.flushPages(); };
  }, [id]);

  /** «изменена … — @кто» под заголовком и уведомление, когда страницу сохранил соавтор. */
  function applyHistory(h) {
    const s = h.lastSave, e = h.lastEdit;
    const who = s && (e?.at || 0) <= s.at + 1000 && s.editors?.length
      ? '@' + s.editors[0].name + (s.editors.length > 1 ? ` и ещё ${s.editors.length - 1}` : '')
      : e ? '@' + e.name : '';
    if (who !== history.current) { history.current = who; const info = S.page(id); if (info) call('setMeta', meta(info) + (who ? ' — ' + who : '')); }
    if (s) {
      if (seenSave.current !== null && s.at > seenSave.current && s.userId !== account.me?.user?.id) call('notify', `@${s.name} сохранил страницу`);
      seenSave.current = Math.max(seenSave.current || 0, s.at);
    } else if (seenSave.current === null) seenSave.current = 0;
  }

  // Новая страница — та, что открыли, — пустая: сразу в правке.
  useEffect(() => {
    const info = S.page(id);
    const fresh = !!bare || (!!info && !info.title && !(info.plain || '').trim());
    editingRef.current = fresh; setEditingState(fresh); history.current = ''; seenSave.current = null;
  }, [id]);

  useEffect(() => {
    let active = true;
    const session = presenceSession.current;
    const ping = async () => {
      if (document.visibilityState !== 'visible') return;
      try {
        const edited = !!call('takeEdited');
        const result = await api(`/v1/w/pages/${encodeURIComponent(id)}/presence`, { session, block: editingRef.current ? currentBlock.current : '', editing: editingRef.current, edited });
        if (active) { setParticipants(result.participants); call('setPresence', result.participants); applyHistory(result); }
      } catch { if (active) { setParticipants([]); call('setPresence', []); } }
    };
    ping();
    const timer = setInterval(ping, 3000);
    return () => { active = false; clearInterval(timer); api(`/v1/w/pages/${encodeURIComponent(id)}/presence`, { session, leave: true }).catch(() => {}); };
  }, [id]);

  /**
   * Соавтор (или другое устройство) изменил страницу — показываем его правки на месте, без перезагрузки:
   * редактор меняет только чужие блоки, курсор, прокрутка и история отмены остаются (editor/bridge.js, applyRemote).
   * Пока здесь идёт ввод, попытка откладывается на долю секунды — набранное не перебивается.
   */
  useEffect(() => {
    let timer, disposed = false, running = false, wanted = 0, done = 0, cached = false;
    const schedule = (ms) => { clearTimeout(timer); timer = setTimeout(apply, ms); };
    const apply = async () => {
      if (disposed || running || done >= wanted) return;
      if (!ready.current) return schedule(300);
      running = true;
      const target = wanted, useCached = cached;
      cached = false;
      let retry = 0;
      try {
        // Пока своя правка в пути, база ещё не подтверждена — дождёмся ответа сервера.
        if (S.pageSending(id)) { retry = 120; return; }
        const doc = (useCached && S.cachedRemotePage(id)) || await S.fetchRemotePage(id);
        if (disposed || !doc) return;
        if (S.pageSending(id)) { retry = 120; return; }
        if (S.pageEditorMatches(id, doc)) { S.rebasePage(id, doc, {}); done = target; return; }
        const base = S.pageBase(id), visible = S.pageVisible(id);
        if (!base || !visible) { done = target; return; }
        // Название, значок и обложку меняем, только если здесь их не трогали.
        const meta = {};
        for (const k of ['title', 'icon', 'cover']) {
          if ((visible[k] ?? '') === (base[k] ?? '') && (doc[k] ?? '') !== (base[k] ?? '')) meta[k] = k === 'cover' ? coverObject(doc.cover) : (doc[k] ?? '');
        }
        const result = await call('applyRemote', { base: base.content ?? '', data: doc.content ?? '', meta });
        if (disposed) return;
        if (!result) { retry = 250; return; }
        S.rebasePage(id, { ...doc, content: result.base ?? doc.content }, { content: result.data });
        done = target;
      } catch (e) { console.warn(e); retry = 2000; }
      finally {
        running = false;
        if (!disposed && done < wanted) schedule(retry || 60);
      }
    };
    const unsub = S.onRemoteEdits((ids, info) => {
      if (!ids.has(id)) return;
      wanted++; if (info?.cached) cached = true;
      if (!running) schedule(30);
    });
    return () => { disposed = true; clearTimeout(timer); unsub(); };
  }, [id]);

  // Страницу переписали из фона (саммари записи встречи) — показываем новую версию целиком.
  // Несколько правок подряд (имена голосов, «Кратко», «Подробно») — одно перечитывание.
  useEffect(() => {
    let timer;
    const off = S.onPageRewritten((pageId) => { if (pageId === id) { clearTimeout(timer); timer = setTimeout(() => { if (ready.current) load(); }, 150); } });
    return () => { clearTimeout(timer); off(); };
  }, [id]);

  function dateAdd(body) {
    const own = body.context || '', around = body.around || '';
    const context = around ? `Абзац с датой:\n${own}\n\nСоседние абзацы (только для понимания):\n${around}` : own;
    addEventSheet({
      title: fallbackTitle(own, body.text || ''), start: body.start, end: body.end ?? null, hasTime: !!body.hasTime,
      context, page: id, blockId: body.blockId || '',
    }, { canInsert: !!body.blockId, onDone: (r) => { if (r.insertTodos && r.todos.length) call('insertTodos', body.blockId, r.todos); } });
  }

  // Индекс страниц и задач обновляется, только если что-то поменялось.
  useEffect(() => {
    if (!ready.current) return;
    const index = pageIndex();
    const s = JSON.stringify(index);
    if (s !== sentIndex.current) { sentIndex.current = s; call('setPages', index); }
    const tasks = taskIndex();
    const t = JSON.stringify(tasks);
    if (t !== sentTasks.current) { sentTasks.current = t; call('setTasks', tasks); }
    const folders = folderIndex();
    const f = JSON.stringify(folders);
    if (f !== sentFolders.current) { sentFolders.current = f; call('setFolders', folders); }
  });
  // Календарь изменился — даты на странице перекрашиваются.
  useEffect(() => { if (ready.current) call('refreshDates'); }, [calendars.events]);

  if (!p) return missing ? html`<div class="empty-state"><div class="serif">Страница <em>недоступна</em></div>Попросите владельца поделиться ею.</div>`
    : html`<div class="empty-state"><${Spinner} /></div>`;

  async function restoreDraft(draft) {
    try { await call('flushLocal'); const doc = S.restorePageDraft(id, draft); await load(doc); await S.retryPage(id); }
    catch (e) { toast(e.message, true); }
  }

  async function run(action) {
    const model = defaultModel();
    if (!model) return;
    if (permission(action, model.provider) === 'ask' &&
      !await confirmBox(`${ACTIONS[action].title}?`, `${modelTitle(model)} получит текст страницы и допишет ответ в конец.`, { ok: 'Запустить', danger: false })) return;
    setProcessing(action);
    try {
      await call('flushLocal'); await S.flushPages();
      const doc = await S.loadPage(id);
      const answer = await complete(actionSystem(action), `# ${S.title(p)}\n\n${markdown(doc.content)}`, model);
      await S.appendToPage(id, answer, `${ACTIONS[action].title} · ${modelTitle(model)}`);
      load();
    } catch (e) {
      alertBox('Модель не ответила', e.message);
    }
    setProcessing(null);
  }

  /** Страница, открытая мне по приглашению («Сторонние»): делиться ей может только владелец. */
  const foreign = S.db.sharedPages.some((sp) => sp.id === id);
  const shared = foreign || S.db.team.includes(p.spaceId) || S.space(p.spaceId)?.shared;
  const copyLink = () => {
    const ShareDialog = ({ close }) => {
      const [link, setLink] = useState(null);
      const [loading, setLoading] = useState(true);
      const [busy, setBusy] = useState(false);
      const [error, setError] = useState('');
      const [shares, setShares] = useState(null);
      const [email, setEmail] = useState('');
      const endpoint = `/v1/w/pages/${encodeURIComponent(id)}/public`;
      useEffect(() => {
        S.created(id).then(() => api(endpoint)).then(r => setLink(r.token)).catch(e => setError(e.message)).finally(() => setLoading(false));
        if (!foreign) S.pageShares(id).then(setShares).catch(() => setShares([]));
      }, []);
      const invite = async () => {
        const v = email.trim();
        if (!v) return;
        setBusy(true); setError('');
        try {
          await S.created(id);
          await S.sharePage(id, v);
          setShares((await S.pageShares(id)).shares);
          setEmail('');
          toast('Страница открыта приглашённому');
        } catch (e) { setError(e.message); } finally { setBusy(false); }
      };
      const unshare = async (u) => {
        try { await S.unsharePage(id, u.email); setShares(shares.filter((x) => x.userId !== u.userId)); }
        catch (e) { setError(e.message); }
      };
      const change = async revoke => {
        setBusy(true); setError('');
        try {
          await S.created(id);
          if (!revoke) {
            await call('flushLocal'); await S.flushPages();
            if (S.hasLocalPageChanges(id)) throw new Error('Не удалось сохранить изменения страницы. Повторите попытку.');
          }
          const result = await api(endpoint, { revoke }); setLink(result.token);
        } catch (e) { setError(e.message); } finally { setBusy(false); }
      };
      const url = link ? new URL(`public.html#${link}`, document.baseURI).href : '';
      return html`<div class="modal-head"><div class="modal-title">Поделиться страницей</div>
        <div class="muted small ellipsis grow" style="max-width:340px">${S.title(p)}</div>
        <button class="icon-btn" onClick=${close} aria-label="Закрыть" title="Закрыть"><${Icon} name="x" size=${16} /></button></div>
      <div class="modal-body" style="display:flex;flex-direction:column;gap:16px">
        ${foreign ? html`<p class="muted" style="font-size:12.5px;margin:0">Страница открыта вам по приглашению — приглашать других может только её владелец.</p>` : html`
          <div class="share-card">
            <strong>Люди из Artifact</strong>
            <p class="muted">Приглашённый увидит страницу в разделе «Сторонние» своего сайдбара. Страница остаётся в вашем пространстве.</p>
            ${shares === null ? html`<${Spinner} />` : shares.length ? html`<div class="share-list">
                ${shares.map((u) => html`<div class="row" key=${u.userId} style="gap:8px">
                  <span class="ellipsis grow" style="font-size:13px">${u.name || u.email}</span>
                  <button class="btn small" onClick=${() => unshare(u)}>Убрать</button></div>`)}
              </div>` : html`<p class="muted" style="font-size:12px;margin:0">Пока никого не пригласили.</p>`}
            <div class="row" style="gap:8px;margin-top:10px">
              <input class="input grow" type="email" placeholder="email приглашённого" aria-label="Email приглашённого" value=${email}
                onInput=${(e) => setEmail(e.target.value)}
                onKeyDown=${(e) => { if (e.key === 'Enter') { e.preventDefault(); invite(); } }} />
              <button class="btn primary" disabled=${busy || !email.trim()} onClick=${invite}>Пригласить</button>
            </div>
          </div>`}
        <div class="share-card"><strong>Публичная ссылка</strong>
          <p class="muted">${link ? 'Доступна для просмотра всем, у кого есть ссылка' : 'Создайте ссылку, чтобы поделиться страницей с кем угодно'}</p>
          ${loading ? html`<${Spinner} />` : link ? html`<div class="public-share-link"><input class="winput" value=${url} readOnly aria-label="Публичная ссылка" onFocus=${e => e.target.select()} /><button class="btn primary" onClick=${async () => { try { await navigator.clipboard.writeText(url); toast('Ссылка скопирована'); } catch (e) { setError(e.message); } }}>Копировать</button></div><button class="public-share-revoke" disabled=${busy} onClick=${() => change(true)}>Закрыть доступ</button>` : html`<button class="btn primary" disabled=${busy} onClick=${() => change(false)}>${busy ? 'Создаём…' : 'Создать ссылку'}</button>`}
        </div>
        ${error ? html`<p class="public-share-error" role="alert">${error}</p>` : null}
      </div>`;
    };
    modal(close => html`<${ShareDialog} close=${close} />`);
  };
  /** «Суммаризировать» у записи встречи: разобрать её ещё раз — после подтверждения. */
  async function summarizeMeeting() {
    if (!await confirmBox('Суммаризировать запись?', 'Запись будет разобрана ещё раз. Разобрать?', { ok: 'Разобрать', danger: false })) return;
    setProcessing('meeting'); setMeetingNote('Разбираю запись…');
    try {
      await call('flushLocal');
      await reanalyze(id, (text) => setMeetingNote(text));
      toast('Запись разобрана');
    } catch (e) {
      alertBox('Запись не разобралась', e.message);
    }
    setProcessing(null); setMeetingNote('');
  }
  const shareMenu = copyLink;
  const toggle = async key => {
    await call('flushLocal');
    S.setSetting(`page.${id}.${key}`, pref(key) ? '0' : '1');
    if (key !== 'favorite') await load();
  };
  const duplicate = async () => {
    await call('flushLocal'); await S.flushPages();
    const doc = await S.loadPage(id);
    const copy = S.createPage(p.spaceId, p.folderId, S.title(p) + ' — копия', doc.content);
    await S.created(copy);
    S.savePage(copy, { icon: doc.icon, cover: doc.cover });
    await S.flushPages();
    open({ type: 'page', id: copy });
  };

  const moreMenu = (e) => menu(e.currentTarget, [
    { label: 'Скопировать ссылку', icon: 'link', action: copyLink },
    { label: 'Дублировать', icon: 'copy', action: duplicate },
    { label: favorite ? 'Убрать из избранного' : 'В избранное', icon: 'star', action: () => toggle('favorite') },
    '-',
    { label: 'Сменить значок', disabled: locked, icon: 'smile', action: () => call('pickIcon') },
    p.icon && !locked && { label: 'Убрать значок', action: () => { S.savePage(id, { icon: '' }); call('setIcon', ''); } },
    { label: 'Переместить в', icon: 'folder-input', items: S.db.spaces.flatMap((s) => [
      { label: `${s.icon || ''} ${s.name}`, action: () => movePageChecked(id, s.id, null) },
      ...S.db.folders.filter((f) => f.spaceId === s.id).map((f) => ({ label: '    ' + S.folderPath(f.id).map((x) => x.name).join(' / '), action: () => movePageChecked(id, s.id, f.id) })),
    ]) },
    { label: 'Скопировать как Markdown', icon: 'copy', action: async () => {
      await call('flushLocal'); await S.flushPages();
      const doc = await S.loadPage(id);
      await navigator.clipboard.writeText(`# ${S.title(p)}\n\n${markdown(doc.content)}`);
      toast('Скопировано');
    } },
    { label: 'Импорт XLSX', icon: 'file-plus', disabled: locked, action: () => call('importXlsx') },
    { label: 'Скачать .md', icon: 'download', action: async () => {
      await call('flushLocal'); await S.flushPages();
      const doc = await S.loadPage(id);
      const a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob([`# ${S.title(p)}\n\n${markdown(doc.content)}`], { type: 'text/markdown' }));
      a.download = (S.title(p).replace(/[\\/:*?"<>|]/g, '_') || 'page') + '.md';
      a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    } },
    '-',
    { label: 'Оформление и макет', icon: 'type', items: [
      { label: (pref('wide') ? '✓ ' : '') + 'На всю ширину', action: () => toggle('wide') },
      { label: (pref('smallText') ? '✓ ' : '') + 'Мелкий текст', action: () => toggle('smallText') },
    ] },
    meetingOf(id) && !p.readOnly && { label: 'Суммаризировать', icon: 'list-minus', disabled: locked || !!processing || !canReanalyze(id), action: summarizeMeeting },
    { label: 'Использовать ИИ', icon: 'sparkles', disabled: locked || !!processing, items: [
      ...Object.entries(ACTIONS).filter(([a]) => defaultModel() && permission(a, defaultModel().provider) !== 'off').map(([a, x]) => ({ label: x.title, action: () => run(a) })),
      { label: 'Модели…', action: () => open({ type: 'apps' }) },
    ] },
    '-',
    { label: locked ? 'Разблокировать запись' : 'Заблокировать запись', icon: 'lock-keyhole', key: locked ? 'Вкл.' : 'Выкл.', action: () => toggle('locked') },
    { label: 'Удалить страницу', danger: true, action: async () => {
      if (!await confirmBox(`Удалить страницу «${S.title(p)}»?`, 'Всё содержимое будет удалено без возможности восстановления.')) return;
      S.deletePage(id);
      prune((r) => !(r.type === 'page' && r.id === id));
    } },
  ].filter(Boolean), { align: 'end', width: 310, search: true, footer: `Последнее изменение · ${new Date(p.updated).toLocaleString('ru')}` });

  const s = S.space(p.spaceId);
  const model = defaultModel();
  const info = S.page(id);
  const editingNow = participants.filter(x => x.editing);
  // color-scheme у фрейма и документа внутри одинаковый — иначе браузер рисует под прозрачной страницей белый холст.
  if (bare) return html`<div class="page-bare"><iframe ref=${frame} class="editor-frame" src="editor/index.html" title="Виджеты" scrolling="no" style="color-scheme:light dark"></iframe></div>`;
  return html`<div class="page-wrap">
    ${editing ? null : html`<div class="page-bar">
      <div class="row grow page-editors">${editingNow.length ? html`<span class="page-editors-avatars">${editingNow.slice(0, 4).map(x => html`<i style=${{ background: PRESENCE_COLORS[(x.color || 0) % PRESENCE_COLORS.length] }} title=${x.name + ' редактирует'}>${initials(x.name)}</i>`)}</span><span class="faint small">Редактирует</span>` : null}</div>
      <button class="page-access" onClick=${shareMenu}><${Icon} name=${foreign ? 'user-plus' : shared ? 'users' : 'lock-keyhole'} />${foreign ? 'Сторонняя' : shared ? 'Общая' : 'Личная'}</button>
      <span class="faint small page-edited">Изменено ${relative(p.updated)}</span>
      <button class="btn small page-share-button" onClick=${shareMenu}><${Icon} name="lock-keyhole" /> Поделиться</button>
      <button class="icon-btn" onClick=${copyLink} title="Скопировать ссылку" aria-label="Скопировать ссылку"><${Icon} name="link" /></button>
      <button class=${'icon-btn page-favorite' + (favorite ? ' selected' : '')} onClick=${() => toggle('favorite').catch(e => toast(e.message, true))} title="Избранное" aria-label="Избранное" aria-pressed=${favorite}><${Icon} name="star" /></button>
      <button class="icon-btn" onClick=${moreMenu} title="Действия с записью" aria-label="Действия с записью" aria-haspopup="menu"><${Icon} name="ellipsis" /></button>
      ${locked || info?.readOnly ? null : html`<button class="btn small primary" onClick=${() => call('setEditing', true)}><${Icon} name="pencil" /> Редактировать</button>`}
    </div>`}
    ${S.pageDrafts(id).map(d => html`<div class="row" style="padding:8px 14px">Есть черновик другой вкладки (${new Date(d.updated).toLocaleString('ru')}). <button class="btn small" disabled=${S.hasLocalPageChanges(id)} onClick=${() => restoreDraft(d)}>Восстановить</button> <button class="btn small" onClick=${() => S.discardPageDraft(d)}>Отбросить</button></div>`)}
    ${S.pageSaveError(id) ? html`<div class="row" style="padding:8px 14px;color:var(--danger)">Не удалось объединить правки. ${S.pageDraftSafe(id) ? 'Ваша версия сохранена в этом браузере.' : 'Локальную копию сохранить не удалось — не закрывайте вкладку.'} Можно повторить отправку или сохранить свою версию отдельной страницей. <button class="btn small" onClick=${() => S.retryPage(id)}>Повторить</button><button class="btn small" onClick=${async () => { try { await call("flushLocal"); await S.recoverPage(id); await load(null, true); } catch (e) { toast(e.message, true); } }}>Сохранить отдельной страницей</button></div>` : null}
    ${meetingOf(id) ? html`<${MeetingVoicesBar} pageId=${id} onChanged=${() => load()} />` : null}
    <div style="flex:1;position:relative;min-height:0;display:flex">
      <iframe ref=${frame} class="editor-frame" src="editor/index.html" title="Редактор"></iframe>
      ${processing ? html`<div class="floating row" style="top:12px;left:50%;transform:translateX(-50%);padding:0 14px;height:34px;border-radius:17px">
        <${Spinner} /><span style="font-size:12.5px">${processing === 'meeting' ? meetingNote : `${modelTitle(model)} · ${ACTIONS[processing].title.toLowerCase()}…`}</span></div>` : null}
      ${meetingOf(id) ? html`<${MeetingAskBar} pageId=${id} onAdded=${load} /><${MeetingDatesBar} pageId=${id} />` : null}
    </div>
  </div>`;
}

/** Даты в полях страницы и что на них в календаре — ответ на запрос dates.js редактора. */
const DISCUSSION_PATH = /^(projects\/[^/?#]+\/activity(?:\?(?:types=[a-z.,]*&)?limit=(?:20|50|100))?|pages\/[^/?#]+\/comments|comments\/[^/?#]+(\/react|\/delete)?)$/;

function datesFor(texts, pageId) {
  if (S.setting('ai.dates') === '0') return [];
  const ai = S.setting('ai.todos') !== '0' && S.db.models.length > 0;
  const out = [];
  texts.forEach((text, i) => {
    if (!text) return;
    for (const m of detect(text)) {
      const st = calendars.status(m, pageId);
      if (st.state === 'past') continue;
      out.push({
        i, from: m.from, to: m.to, text: m.text, start: +m.start, end: m.end ? +m.end : null, hasTime: m.hasTime, label: dateLabel(m),
        state: st.state, ai,
        events: st.events.slice(0, 4).map((e) => ({ title: e.title, page: e.pageID, time: e.allDay ? 'весь день' : new Date(e.start).toLocaleTimeString('ru', { hour: '2-digit', minute: '2-digit' }) })),
      });
    }
  });
  return out;
}
