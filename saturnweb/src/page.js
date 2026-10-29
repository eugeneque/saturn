// Страница: редактор Editor.js во фрейме (editor/, общий код с macOS) и панель над ним — как UI/PageView.swift.
import { useEffect, useRef, useState } from '../vendor/preact-htm.js';
import { ACTIONS, actionSystem, complete, defaultModel, modelTitle, permission, snippetSystem } from './ai.js';
import { api, uid } from './api.js';
import { markdown } from './blocks.js';
import { calendars, useCalendars } from './calendar/center.js';
import { addEventSheet } from './calendar/sheets.js';
import { detect, fallbackTitle, label as dateLabel } from './dates.js';
import { MeetingAskBar, MeetingDatesBar, meetingOf } from './meetings.js';
import * as S from './store.js';
import { accentFor, alertBox, confirmBox, html, Icon, menu, relative, Spinner, toast } from './ui.js';
import { open, prune } from './workspace.js';

/** Названия и значки страниц для ссылок «/» и строк баз. */
const pageIndex = () => S.db.pages.map((p) => ({
  id: p.id, title: p.title, icon: p.icon,
  path: [S.space(p.spaceId)?.name || '', ...S.folderPath(p.folderId).map((f) => f.name)].filter(Boolean).join(' / '),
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

export function PageView({ id }) {
  S.useData();
  useCalendars();
  const frame = useRef();
  const ready = useRef(false);
  const sentIndex = useRef('');
  const [processing, setProcessing] = useState(null);
  const [participants, setParticipants] = useState([]);
  const presenceSession = useRef(uid());
  const currentBlock = useRef('');
  const p = S.page(id);

  const call = (fn, ...args) => frame.current?.contentWindow?.saturn?.[fn]?.(...args);
  const reply = (rid, value) => call('reply', rid, value);

  async function load(supplied = null, remote = false) {
    const doc = supplied || await S.loadPage(id).catch((e) => { toast(e.message, true); return null; });
    const info = S.page(id);
    if (!doc || !info) return;
    const index = pageIndex();
    sentIndex.current = JSON.stringify(index);
    await call(remote ? 'loadRemote' : 'load', {
      id, title: doc.title, icon: doc.icon, meta: meta(info), data: doc.content,
      accent: getComputedStyle(document.documentElement).getPropertyValue('--accent').trim() || accentFor(S.setting('saturn.planet')),
      pages: index, cover: coverObject(doc.cover), dates: S.setting('ai.dates') !== '0',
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
        case 'dirty': S.markPageDirty(id); break;
        case 'change': S.savePage(id, { content: msg.data }); break;
        case 'title': S.savePage(id, { title: msg.text }); break;
        case 'icon': S.savePage(id, { icon: msg.text }); break;
        case 'cover': S.savePage(id, { cover: msg.data }); break;
        case 'renamePage': if (msg.id) S.savePage(msg.id, { title: msg.title || '' }); break;
        case 'openPage': if (S.page(msg.id)) open({ type: 'page', id: msg.id }); break;
        case 'openCalendar': open({ type: 'calendar' }); break;
        case 'jsError': console.warn('Saturn editor:', msg.text); break;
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
        case 'dateAdd': dateAdd(msg); break;
      }
    };
    addEventListener('message', onMessage);
    return () => { removeEventListener('message', onMessage); S.flushPages(); };
  }, [id]);

  useEffect(() => {
    let active = true;
    const session = presenceSession.current;
    const ping = async () => {
      if (document.visibilityState !== 'visible') return;
      try {
        const result = await api(`/v1/w/pages/${encodeURIComponent(id)}/presence`, { session, block: currentBlock.current });
        if (active) { setParticipants(result.participants); call('setPresence', result.participants); }
      } catch { if (active) { setParticipants([]); call('setPresence', []); } }
    };
    ping();
    const timer = setInterval(ping, 5000);
    return () => { active = false; clearInterval(timer); api(`/v1/w/pages/${encodeURIComponent(id)}/presence`, { session, leave: true }).catch(() => {}); };
  }, [id]);

  // Страницу поправили на Mac — показываем новую версию.
  useEffect(() => {
    let timer, disposed = false, waiting = false;
    const apply = async () => {
      if (disposed || !waiting) return;
      try {
        if (S.hasLocalPageChanges(id)) return;
        const doc = await S.fetchRemotePage(id);
        if (disposed || !call('prepareRemote')) return;
        try {
          if (!S.adoptRemotePage(id, doc)) return;
          await load(doc, true); waiting = false;
        } finally { call('cancelRemote'); }
      } catch (e) { console.warn(e); }
      finally { if (!disposed && waiting) timer = setTimeout(apply, 1000); }
    };
    const unsub = S.onRemoteEdits(ids => { if (ids.has(id) && ready.current) { waiting = true; clearTimeout(timer); timer = setTimeout(apply, 1000); } });
    return () => { disposed = true; clearTimeout(timer); unsub(); };
  }, [id]);

  function dateAdd(body) {
    const own = body.context || '', around = body.around || '';
    const context = around ? `Абзац с датой:\n${own}\n\nСоседние абзацы (только для понимания):\n${around}` : own;
    addEventSheet({
      title: fallbackTitle(own, body.text || ''), start: body.start, end: body.end ?? null, hasTime: !!body.hasTime,
      context, page: id, blockId: body.blockId || '',
    }, { canInsert: !!body.blockId, onDone: (r) => { if (r.insertTodos && r.todos.length) call('insertTodos', body.blockId, r.todos); } });
  }

  // Индекс страниц обновляется, только если что-то поменялось.
  useEffect(() => {
    if (!ready.current) return;
    const index = pageIndex();
    const s = JSON.stringify(index);
    if (s !== sentIndex.current) { sentIndex.current = s; call('setPages', index); }
  });
  // Календарь изменился — даты на странице перекрашиваются.
  useEffect(() => { if (ready.current) call('refreshDates'); }, [calendars.events]);

  if (!p) return html`<div class="empty-state"><div class="serif">Страница <em>удалена</em></div>Её больше нет в базе.</div>`;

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
      await S.flushPages();
      const doc = await S.loadPage(id);
      const answer = await complete(actionSystem(action), `# ${S.title(p)}\n\n${markdown(doc.content)}`, model);
      await S.appendToPage(id, answer, `${ACTIONS[action].title} · ${modelTitle(model)}`);
      load();
    } catch (e) {
      alertBox('Модель не ответила', e.message);
    }
    setProcessing(null);
  }

  const aiMenu = (e) => {
    const model = defaultModel();
    menu(e.currentTarget, [
      ...(model ? [{ header: `Обработать — ${modelTitle(model)}` },
        ...Object.entries(ACTIONS).filter(([a]) => permission(a, model.provider) !== 'off').map(([a, x]) => ({ label: x.title, icon: x.icon, action: () => run(a) })), '-'] : []),
      { label: model ? 'Модели…' : 'Подключить модель…', action: () => open({ type: 'apps' }) },
    ], { align: 'end', width: 240 });
  };

  const moreMenu = (e) => menu(e.currentTarget, [
    { label: 'Сменить значок', icon: 'smile', action: () => call('pickIcon') },
    p.icon && { label: 'Убрать значок', action: () => { S.savePage(id, { icon: '' }); call('setIcon', ''); } },
    { label: 'Переместить в', icon: 'folder-input', items: S.db.spaces.flatMap((s) => [
      { label: `${s.icon || ''} ${s.name}`, action: () => S.movePage(id, s.id, null) },
      ...S.db.folders.filter((f) => f.spaceId === s.id).map((f) => ({ label: '    ' + S.folderPath(f.id).map((x) => x.name).join(' / '), action: () => S.movePage(id, s.id, f.id) })),
    ]) },
    { label: 'Скопировать как Markdown', icon: 'copy', action: async () => {
      await S.flushPages();
      const doc = await S.loadPage(id);
      await navigator.clipboard.writeText(`# ${S.title(p)}\n\n${markdown(doc.content)}`);
      toast('Скопировано');
    } },
    { label: 'Скачать .md', icon: 'download', action: async () => {
      await S.flushPages();
      const doc = await S.loadPage(id);
      const a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob([`# ${S.title(p)}\n\n${markdown(doc.content)}`], { type: 'text/markdown' }));
      a.download = (S.title(p).replace(/[\\/:*?"<>|]/g, '_') || 'page') + '.md';
      a.click();
    } },
    '-',
    { label: 'Удалить страницу', danger: true, action: async () => {
      if (!await confirmBox(`Удалить страницу «${S.title(p)}»?`, 'Всё содержимое будет удалено без возможности восстановления.')) return;
      S.deletePage(id);
      prune((r) => !(r.type === 'page' && r.id === id));
    } },
  ].filter(Boolean), { align: 'end', width: 240 });

  const s = S.space(p.spaceId);
  const model = defaultModel();
  return html`<div class="page-wrap">
    <div class="page-bar">
      <div class="row grow" style="gap:2px;font-size:12.5px">
        ${meetingOf(id) ? html`<button class="crumb" onClick=${() => open({ type: 'meetings' })}>Встречи</button>`
          : s ? html`<button class="crumb" onClick=${() => open({ type: 'space', id: s.id })}>${s.icon ? s.icon + ' ' : ''}${s.name}</button>` : null}
        ${S.folderPath(p.folderId).map((f) => html`<span class="faint">/</span><button class="crumb" onClick=${() => open({ type: 'folder', id: f.id })}>${f.name}</button>`)}
        <span class="faint">/</span><span class="ellipsis" style="padding:0 6px">${S.title(p)}</span>
      </div>
      ${participants.length ? html`<span class="faint small" title=${participants.map(x => x.name).join(', ')} style="margin-right:6px">${participants.map(x => x.name).join(', ')}</span>` : null}
      <span class="faint small" style="margin-right:6px">${relative(p.updated)}</span>
      <button class="btn small" style="border:0;background:none" disabled=${!!processing} onClick=${aiMenu}><${Icon} name="sparkles" /> Обработать</button>
      <button class="icon-btn" onClick=${moreMenu} title="Ещё"><${Icon} name="ellipsis" /></button>
    </div>
    ${S.pageDrafts(id).map(d => html`<div class="row" style="padding:8px 14px">Есть черновик другой вкладки (${new Date(d.updated).toLocaleString('ru')}). <button class="btn small" disabled=${S.hasLocalPageChanges(id)} onClick=${() => restoreDraft(d)}>Восстановить</button></div>`)}
    ${S.pageSaveError(id) ? html`<div class="row" style="padding:8px 14px;color:var(--danger)">Не удалось объединить правки. ${S.pageDraftSafe(id) ? 'Ваша версия сохранена в этом браузере.' : 'Локальную копию сохранить не удалось — не закрывайте вкладку.'} Можно повторить отправку или сохранить свою версию отдельной страницей. <button class="btn small" onClick=${() => S.retryPage(id)}>Повторить</button><button class="btn small" onClick=${async () => { try { await call("flushLocal"); await S.recoverPage(id); } catch (e) { toast(e.message, true); } }}>Сохранить отдельной страницей</button></div>` : null}
    <div style="flex:1;position:relative;min-height:0;display:flex">
      <iframe ref=${frame} class="editor-frame" src="editor/index.html" title="Редактор"></iframe>
      ${processing ? html`<div class="floating row" style="top:12px;left:50%;transform:translateX(-50%);padding:0 14px;height:34px;border-radius:17px">
        <${Spinner} /><span style="font-size:12.5px">${modelTitle(model)} · ${ACTIONS[processing].title.toLowerCase()}…</span></div>` : null}
      ${meetingOf(id) ? html`<${MeetingAskBar} pageId=${id} onAdded=${load} /><${MeetingDatesBar} pageId=${id} />` : null}
    </div>
  </div>`;
}

/** Даты в полях страницы и что на них в календаре — ответ на запрос dates.js редактора. */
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
