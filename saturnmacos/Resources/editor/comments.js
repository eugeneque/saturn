// Комментарии к фрагментам текста, как в Confluence: выделите текст → «Комментировать» на панели форматирования (⌘⌥M).
// Фрагмент помечается в тексте блока `<ins class="saturn-comment" data-comment="id">`, а сами обсуждения лежат
// рядом с блоками в JSON страницы: `comments: [{ id, author, text, at, resolved, replies: [...] }]`.
// Так они синхронизируются тем же путём, что и текст (сервер объединяет их по id — saturnadmin/src/merge.ts).
(function () {
  const UI = window.SaturnUI;
  const esc = UI.esc;
  const MARK = 'ins.saturn-comment';
  const icon = {
    comment: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M20 12a8 8 0 0 1-11.6 7.1L4 20l1-4A8 8 0 1 1 20 12Z"/><path d="M8.5 10.5h7M8.5 14h4.5"/></svg>',
    up: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m6 15 6-6 6 6"/></svg>',
    down: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m6 9 6 6 6-6"/></svg>',
    close: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M6 6l12 12M18 6 6 18"/></svg>',
  };

  let comments = [];                 // все обсуждения страницы, включая решённые
  let me = { id: '', name: '' };
  let enabled = false, readOnly = false;
  let onChange = () => {};
  let card = null;                   // открытая карточка: { pop, id, root }
  let draft = null;                  // новый комментарий: { range, pop }

  const find = (id) => comments.find((c) => c.id === id);
  const marks = (id) => [...document.querySelectorAll(`#editor ${MARK}`)].filter((m) => m.dataset.comment === id);
  /** Открытые обсуждения в порядке появления в тексте; без метки (текст удалён) — не показываются. */
  function ordered() {
    const seen = new Set(), out = [];
    for (const m of document.querySelectorAll(`#editor ${MARK}`)) {
      const c = find(m.dataset.comment);
      if (c && !c.resolved && !seen.has(c.id)) { seen.add(c.id); out.push(c); }
    }
    return out;
  }

  const mine = (a) => (a?.id || '') === (me.id || '');
  const name = (a) => a?.name || (mine(a) ? me.name || 'Вы' : 'Участник');
  function initials(a) {
    const parts = name(a).trim().split(/\s+/);
    return ((parts[0]?.[0] || '') + (parts[1]?.[0] || '')).toUpperCase() || '?';
  }
  function hue(a) { let h = 0; for (const ch of (a?.id || a?.name || '')) h = (h * 31 + ch.charCodeAt(0)) % 360; return h; }
  function when(at) {
    const s = (Date.now() - at) / 1000;
    if (s < 60) return 'только что';
    if (s < 3600) return `${Math.floor(s / 60)} мин назад`;
    const d = new Date(at), now = new Date();
    const time = d.toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' });
    if (d.toDateString() === now.toDateString()) return `сегодня в ${time}`;
    if (d.toDateString() === new Date(now - 864e5).toDateString()) return `вчера в ${time}`;
    return d.toLocaleDateString('ru-RU', { day: 'numeric', month: 'short', year: d.getFullYear() === now.getFullYear() ? undefined : 'numeric' });
  }
  const author = () => ({ id: me.id || '', name: me.name || '' });

  function changed() { refreshMarks(); onChange(); }

  /** Подсвечиваются только открытые обсуждения, активное — ярче. Через стили, а не классы: классы попали бы в текст страницы. */
  const sheet = document.createElement('style');
  document.head.appendChild(sheet);
  function refreshMarks() {
    const sel = (id) => `#editor ${MARK}[data-comment="${CSS.escape(id)}"]`;
    const open = enabled ? comments.filter((c) => !c.resolved).map((c) => sel(c.id)) : [];
    sheet.textContent = (open.length ? `${open.join(',')} { background: var(--scm-mark); border-bottom-color: var(--scm-line); cursor: pointer; }\n` : '')
      + (enabled && card ? `${sel(card.id)} { background: var(--scm-active); }` : '');
  }

  function unwrap(id) {
    const editables = new Set();
    for (const m of marks(id)) {
      const editable = textRoot(m);
      if (editable) editables.add(editable);
      m.replaceWith(...m.childNodes);
    }
    editables.forEach((el) => { el.normalize(); el.dispatchEvent(new Event('input', { bubbles: true })); });
  }

  // MARK: - Подсветка выделения, пока пишется новый комментарий

  function paintDraft(range) {
    if (!window.CSS?.highlights || typeof Highlight === 'undefined') return;
    if (range) CSS.highlights.set('saturn-comment-draft', new Highlight(range)); else CSS.highlights.delete('saturn-comment-draft');
  }

  /** Карточка — справа от текста, на уровне фрагмента (если есть место), иначе — под ним. */
  function anchorFor(getRect) {
    return {
      get _r() { return getRect(); },
      get side() { const text = (document.querySelector('#editor .ce-block__content') || document.querySelector('main.page'))?.getBoundingClientRect(); return text && window.innerWidth - text.right >= 336 ? text.right + 24 : null; },
      get left() { return this.side ?? this._r.left; },
      get right() { return this.side ?? this._r.right; },
      get width() { return this.side != null ? 0 : this._r.width; },
      get top() { return this._r.top; },
      get bottom() { return this.side != null ? this._r.top - 6 : this._r.bottom; },
    };
  }
  const markRect = (id) => () => (marks(id)[0] || document.body).getBoundingClientRect();

  // MARK: - Новый комментарий

  // В режиме просмотра те же текстовые поля имеют contenteditable=false.
  const textRoot = (node) => {
    const root = (node.nodeType === 1 ? node : node.parentElement)?.closest('[contenteditable]');
    // Контейнеры виджетов и баз тоже contenteditable=false, но не хранят HTML выделения.
    if (!root || root.dataset.commentable === 'false') return null;
    return root.matches('[contenteditable="true"], .ce-paragraph, .ce-header, .cdx-list__item-content, .cdx-quote__text, .cdx-quote__caption, .cdx-warning__title, .cdx-warning__message, .tc-cell, .tg-title, figcaption') ? root : null;
  };
  function canComment(range) {
    if (!enabled || readOnly || !range || range.collapsed || !range.toString().trim()) return false;
    if (!range.startContainer.isConnected || !range.endContainer.isConnected) return false;
    const start = textRoot(range.startContainer), end = textRoot(range.endContainer);
    return !!start && start === end && !!start.closest('#editor') && !start.closest('.sc-code');
  }

  function start(range) {
    if (!canComment(range)) return false;
    hideSelection();
    closeCard(); closeDraft();
    range = range.cloneRange();
    const root = document.createElement('form');
    root.className = 'scm-card scm-new';
    root.innerHTML = `
      <div class="scm-head"><span class="scm-avatar" style="--h:${hue(author())}">${esc(initials(author()))}</span><b>${esc(name(author()))}</b></div>
      <textarea rows="3" placeholder="Комментарий" spellcheck="true"></textarea>
      <div class="scm-actions"><button type="button" class="scm-btn" data-act="cancel">Отмена</button><button type="submit" class="scm-btn primary" disabled>Комментировать</button></div>`;
    const input = root.querySelector('textarea'), submit = root.querySelector('[type=submit]');
    const rect = () => (range.startContainer.isConnected ? range.getBoundingClientRect() : document.body.getBoundingClientRect());
    const pop = new UI.Pop(anchorFor(rect), root, { width: 300, className: 'scm-pop', onClose: () => { if (draft?.pop === pop) { draft = null; paintDraft(null); } } });
    draft = { range, pop };
    paintDraft(range);
    autosize(input);
    input.addEventListener('input', () => { submit.disabled = !input.value.trim(); autosize(input); });
    pop.onKey = submitOnCmdEnter;
    root.querySelector('[data-act=cancel]').addEventListener('click', () => pop.close());
    root.addEventListener('submit', (e) => {
      e.preventDefault();
      const text = input.value.trim();
      if (!text) return;
      const id = create(range, text);
      pop.close();
      if (id) open(id);
    });
    input.focus({ preventScroll: true });
    return true;
  }

  function create(range, text) {
    if (!canComment(range)) return null;
    const id = 'c' + UI.uid() + UI.uid().slice(0, 4);
    const editable = textRoot(range.startContainer);
    const frag = range.extractContents();
    const el = document.createElement('ins');
    el.className = 'saturn-comment';
    el.dataset.comment = id;
    el.appendChild(frag);
    range.insertNode(el);
    comments.push({ id, author: author(), text, at: Date.now(), replies: [] });
    editable?.dispatchEvent(new Event('input', { bubbles: true }));
    changed();
    return id;
  }

  function closeDraft() { draft?.pop.close(); draft = null; paintDraft(null); }

  // MARK: - Карточка обсуждения

  function open(id) {
    const c = find(id);
    if (!c || !marks(id).length) return;
    if (card?.id === id) { render(); return; }
    closeCard(); closeDraft();
    const root = document.createElement('div');
    root.className = 'scm-card';
    const pop = new UI.Pop(anchorFor(markRect(id)), root, {
      width: 300, className: 'scm-pop',
      onClose: () => { if (card?.pop === pop) { card = null; refreshMarks(); } },
    });
    card = { pop, id, root };
    root.addEventListener('click', onCardClick);
    root.addEventListener('submit', onReply);
    root.addEventListener('input', (e) => { if (e.target.tagName === 'TEXTAREA') { autosize(e.target); root.querySelector('.scm-reply [type=submit]')?.toggleAttribute('disabled', !e.target.value.trim()); } });
    pop.onKey = submitOnCmdEnter;
    render();
    refreshMarks();
  }

  function closeCard() { card?.pop.close(); card = null; refreshMarks(); }

  function entry(item, isRoot) {
    const actions = [];
    if (!readOnly && isRoot) actions.push('<button type="button" data-act="resolve">Решить</button>', '<button type="button" data-act="reply">Ответить</button>');
    if (!readOnly && mine(item.author)) actions.push(`<button type="button" data-act="delete" data-id="${esc(item.id)}">Удалить</button>`);
    actions.push(`<span title="${esc(new Date(item.at).toLocaleString('ru-RU'))}">${esc(when(item.at))}</span>`);
    return `<div class="scm-entry${isRoot ? '' : ' scm-sub'}">
      <div class="scm-head"><span class="scm-avatar" style="--h:${hue(item.author)}">${esc(initials(item.author))}</span><b>${esc(name(item.author))}</b></div>
      <div class="scm-text">${esc(item.text)}</div>
      <div class="scm-foot">${actions.join('<i>•</i>')}</div>
    </div>`;
  }

  function render() {
    if (!card) return;
    const c = find(card.id);
    if (!c || c.resolved) { closeCard(); return; }
    const list = ordered(), index = list.findIndex((x) => x.id === c.id);
    const draftText = card.root.querySelector('.scm-reply textarea')?.value || '';
    card.root.innerHTML = `
      <div class="scm-nav">
        <button type="button" data-act="next" data-tip="Следующий" ${list.length > 1 ? '' : 'disabled'}>${icon.down}</button>
        <button type="button" data-act="prev" data-tip="Предыдущий" ${list.length > 1 ? '' : 'disabled'}>${icon.up}</button>
        <span>${index + 1} из ${list.length}</span>
        <button type="button" class="scm-x" data-act="close" data-tip="Закрыть">${icon.close}</button>
      </div>
      ${entry(c, true)}
      ${(c.replies || []).map((r) => entry(r, false)).join('')}
      ${readOnly ? '' : `<form class="scm-reply"><textarea rows="1" placeholder="Ответить" spellcheck="true"></textarea><div class="scm-actions"><button type="submit" class="scm-btn primary" disabled>Ответить</button></div></form>`}`;
    const input = card.root.querySelector('.scm-reply textarea');
    if (input && draftText) { input.value = draftText; input.form.querySelector('[type=submit]').disabled = !draftText.trim(); autosize(input); }
  }

  function onCardClick(e) {
    const btn = e.target.closest('button[data-act]');
    if (!btn || !card) return;
    const c = find(card.id);
    const act = btn.dataset.act;
    if (act === 'close') return closeCard();
    if (act === 'next' || act === 'prev') {
      const list = ordered(), i = list.findIndex((x) => x.id === card.id);
      const next = list[(i + (act === 'next' ? 1 : -1) + list.length) % list.length];
      if (next) { const id = next.id; closeCard(); open(id); marks(id)[0]?.scrollIntoView({ block: 'center', behavior: 'smooth' }); }
      return;
    }
    if (!c || readOnly) return;
    if (act === 'reply') { card.root.querySelector('.scm-reply textarea')?.focus(); return; }
    if (act === 'resolve') {
      c.resolved = { by: author(), at: Date.now() };
      closeCard();
      unwrap(c.id);
      changed();
      return;
    }
    if (act === 'delete') {
      const target = btn.dataset.id;
      if (target === c.id) {
        if (!confirm('Удалить обсуждение вместе с ответами?')) return;
        comments = comments.filter((x) => x.id !== c.id);
        closeCard();
        unwrap(c.id);
      } else {
        c.replies = (c.replies || []).filter((r) => r.id !== target);
        render();
      }
      changed();
    }
  }

  function onReply(e) {
    e.preventDefault();
    const c = card && find(card.id);
    const input = e.target.querySelector('textarea');
    const text = input?.value.trim();
    if (!c || !text || readOnly) return;
    c.replies = c.replies || [];
    c.replies.push({ id: 'r' + UI.uid(), author: author(), text, at: Date.now() });
    input.value = '';
    render();
    changed();
    setTimeout(() => card?.root.querySelector('.scm-reply textarea')?.focus(), 0);
  }

  /** Клавиши внутри окна перехватывает UI.Pop (чтобы не дошли до Editor.js) и отдаёт сюда. */
  function submitOnCmdEnter(e) {
    if (e.key === 'Enter' && (e.metaKey || e.ctrlKey) && e.target.tagName === 'TEXTAREA') { e.preventDefault(); e.target.form?.requestSubmit(); }
  }

  function autosize(t) { t.style.height = 'auto'; t.style.height = Math.min(t.scrollHeight, 220) + 'px'; }

  // В просмотре у выделения есть своя кнопка, независимо от панели редактирования.
  const selectionButton = document.createElement('button');
  selectionButton.type = 'button';
  selectionButton.className = 'scm-selection';
  selectionButton.innerHTML = `${icon.comment}<span>Комментировать</span>`;
  selectionButton.title = 'Комментировать выделенное (⌘/Ctrl+Alt+M)';
  selectionButton.hidden = true;
  document.addEventListener('DOMContentLoaded', () => document.body.appendChild(selectionButton));
  let selectionRange = null;
  function hideSelection() { selectionButton.hidden = true; selectionRange = null; }
  function showSelection() {
    const sel = document.getSelection();
    const range = sel?.rangeCount ? sel.getRangeAt(0) : null;
    if (!document.body.classList.contains('read-only') || draft || !canComment(range)) return hideSelection();
    selectionRange = range.cloneRange();
    selectionButton.hidden = false;
    const rect = range.getBoundingClientRect();
    const width = selectionButton.offsetWidth, height = selectionButton.offsetHeight;
    selectionButton.style.left = `${Math.max(8, Math.min(rect.left + rect.width / 2 - width / 2, window.innerWidth - width - 8))}px`;
    selectionButton.style.top = `${Math.max(8, Math.min(rect.top >= height + 12 ? rect.top - height - 8 : rect.bottom + 8, window.innerHeight - height - 8))}px`;
  }
  selectionButton.addEventListener('mousedown', e => e.preventDefault());
  selectionButton.addEventListener('click', () => { const range = selectionRange; hideSelection(); start(range); });
  document.addEventListener('selectionchange', showSelection);
  document.addEventListener('keydown', e => { if (e.key === 'Escape') hideSelection(); });
  window.addEventListener('scroll', hideSelection, true);
  window.addEventListener('resize', hideSelection);

  // Клик по выделенному фрагменту открывает обсуждение.
  document.addEventListener('click', (e) => {
    if (!enabled) return;
    const m = e.target.closest?.(`#editor ${MARK}`);
    const c = m && find(m.dataset.comment);
    if (!c || c.resolved) return;
    const sel = document.getSelection();
    if (sel && !sel.isCollapsed) return;
    open(m.dataset.comment);
  });
  // Время «5 мин назад» обновляется, пока карточка открыта.
  setInterval(() => { if (card && !card.root.contains(document.activeElement)) render(); }, 30000);

  /** Inline-инструмент только для санитайзера Editor.js: без него метки исчезли бы при сохранении. */
  class Tool {
    static get isInline() { return true; }
    static get title() { return 'Комментарий'; }
    static get sanitize() { return { ins: { class: true, 'data-comment': true } }; }
    render() { const b = document.createElement('button'); b.type = 'button'; b.hidden = true; return b; }
    surround() {}
    checkState() { return false; }
  }

  window.SaturnComments = {
    Tool, icon: icon.comment,
    /** list — из JSON страницы; user — {id, name} текущего пользователя (без него комментарии скрыты: публичная страница). */
    configure({ list, user, readOnly: ro, onChange: cb }) {
      hideSelection();
      closeCard(); closeDraft();
      comments = Array.isArray(list) ? JSON.parse(JSON.stringify(list)) : [];
      enabled = !!user;
      me = { id: user?.id || '', name: user?.name || '' };
      readOnly = !!ro;
      onChange = cb || (() => {});
      refreshMarks();
    },
    /** Обсуждения соавтора пришли с сервера: обновляем список и метки, открытая карточка остаётся. */
    setList(list) { comments = Array.isArray(list) ? JSON.parse(JSON.stringify(list)) : []; refreshMarks(); },
    list() { return comments.length ? JSON.parse(JSON.stringify(comments)) : undefined; },
    canComment, start, open,
    /** Пока пишется комментарий или ответ, удалённая версия не должна перерисовывать страницу. */
    get busy() { return !!draft || !!card?.root.querySelector('.scm-reply textarea')?.value.trim(); },
    refresh: refreshMarks,
  };
})();
