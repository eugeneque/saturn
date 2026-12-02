// Обсуждение в конце страницы: комментарии, ответы и эмодзи-реакции.
// Хранится на сервере отдельно от текста (saturnadmin/src/discussion.ts), поэтому правки страницы и обсуждение
// не мешают друг другу. Запросы идут через приложение: редактор шлёт { type: 'discussion', method, path, body },
// в вебе их выполняет src/page.js, в macOS — PageView.swift, ответ — { data } или { error }.
// Ответившему на комментарий сервер ставит уведомление — оно появляется во «Входящих».
(function () {
  const UI = window.SaturnUI;
  const esc = UI.esc;
  const svg = (d, w = 1.8) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round">${d}</svg>`;
  const icon = {
    smile: svg('<circle cx="12" cy="12" r="8.5"/><path d="M8.5 14.5c.9 1.2 2 1.8 3.5 1.8s2.6-.6 3.5-1.8"/><circle cx="9.3" cy="10" r=".7" fill="currentColor"/><circle cx="14.7" cy="10" r=".7" fill="currentColor"/>'),
    react: svg('<path d="M20.5 11.5a8.5 8.5 0 1 1-8-8.5"/><path d="M8.5 14.5c.9 1.2 2 1.8 3.5 1.8s2.6-.6 3.5-1.8"/><circle cx="9.3" cy="10" r=".7" fill="currentColor"/><circle cx="14.7" cy="10" r=".7" fill="currentColor"/><path d="M19 2v6M16 5h6"/>'),
    reply: svg('<path d="M9 14 4 9l5-5"/><path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11"/>'),
    sort: svg('<path d="M7 4v16M3.5 16.5 7 20l3.5-3.5M17 20V4M13.5 7.5 17 4l3.5 3.5"/>'),
    down: svg('<path d="m6 9 6 6 6-6"/>', 2),
    up: svg('<path d="m6 15 6-6 6 6"/>', 2),
    dots: UI.icons.dots,
    send: svg('<path d="M5 12h13M13 6l6 6-6 6"/>', 2),
  };
  const QUICK = ['👍', '❤️', '😂', '🎉', '🔥', '👀', '😮', '🙏'];
  const SORTS = { new: 'Сначала новые', old: 'Сначала старые', top: 'Популярные' };
  const SORT_KEY = 'saturn.discussion.sort';
  const store = {
    get(k, d) { try { return localStorage.getItem(k) ?? d; } catch { return d; } },
    set(k, v) { try { localStorage.setItem(k, v); } catch { /* приватное окно */ } },
  };

  const st = {
    page: '', comments: [], me: null, canModerate: false, loaded: false, error: '', busy: false,
    sort: SORTS[store.get(SORT_KEY, 'new')] ? store.get(SORT_KEY, 'new') : 'new',
    draft: '', replyTo: null, replyDraft: '', editing: null, editDraft: '', collapsed: new Set(),
    focus: null, signature: '',
  };
  let root = null, timer = 0, generation = 0;

  // MARK: - Сервер

  async function call(method, path, body) {
    const r = await UI.Bridge.request({ type: 'discussion', method, path, body }, 20000);
    if (!r) throw new Error('Нет связи с Artifact');
    if (r.error) throw Object.assign(new Error(r.error), { status: r.status || 0 });
    if (r.base) base = r.base;
    return r.data;
  }
  let base = '';

  function apply(data) {
    if (!data || !Array.isArray(data.comments)) return;
    st.comments = data.comments;
    st.me = data.me || st.me;
    st.canModerate = !!data.canModerate;
    st.loaded = true;
    st.error = '';
  }

  async function refresh(quiet) {
    const page = st.page, gen = generation;
    if (!page) return;
    try {
      const data = await call('GET', `pages/${encodeURIComponent(page)}/comments`);
      if (gen !== generation) return;
      const sig = JSON.stringify(data);
      if (quiet && sig === st.signature) return;
      st.signature = sig;
      apply(data);
    } catch (e) {
      if (gen !== generation) return;
      if (!quiet || !st.loaded) st.error = e.message || 'Обсуждение недоступно';
      if (quiet && st.loaded) return;
    }
    render();
    showFocus();
  }

  async function mutate(method, path, body, after) {
    if (st.busy) return false;
    st.busy = true; markBusy();
    try {
      const data = await call(method, path, body);
      apply(data);
      st.signature = '';
      after?.(data);
      render();
      return data;
    } catch (e) {
      toast(e.message || 'Не получилось');
      return false;
    } finally { st.busy = false; markBusy(); }
  }

  // MARK: - Вид

  const nameOf = (a) => a?.name || 'Участник';
  function avatar(a, size) {
    if (!a) return `<span class="dsc-av dsc-av-empty" style="--s:${size}px"></span>`;
    const photo = a.photo ? (a.photo.startsWith('/') ? base + a.photo : a.photo) : '';
    if (photo) return `<span class="dsc-av" style="--s:${size}px"><img src="${esc(photo)}" alt="" loading="lazy" referrerpolicy="no-referrer"></span>`;
    const parts = nameOf(a).trim().split(/\s+/);
    const ini = ((parts[0]?.[0] || '') + (parts[1]?.[0] || '')).toUpperCase() || '?';
    let h = 0; for (const ch of a.id || a.name || '') h = (h * 31 + ch.charCodeAt(0)) % 360;
    const bg = a.color || `hsl(${h} 55% 52%)`;
    return `<span class="dsc-av" style="--s:${size}px;background:${esc(bg)}">${esc(ini)}</span>`;
  }

  function when(at) {
    const s = (Date.now() - at) / 1000;
    if (s < 60) return 'только что';
    if (s < 3600) return `${Math.floor(s / 60)} мин назад`;
    const d = new Date(at), now = new Date();
    const time = d.toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' });
    if (d.toDateString() === now.toDateString()) return s < 6 * 3600 ? `${Math.floor(s / 3600)} ч назад` : `сегодня в ${time}`;
    if (d.toDateString() === new Date(now - 864e5).toDateString()) return `вчера в ${time}`;
    return d.toLocaleDateString('ru-RU', { day: 'numeric', month: 'short', year: d.getFullYear() === now.getFullYear() ? undefined : 'numeric' }) + ` в ${time}`;
  }
  const fullDate = (at) => new Date(at).toLocaleString('ru-RU', { day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit' });

  /** Текст комментария: экранирование, ссылки и переносы строк. */
  function body(text) {
    return esc(text).replace(/\bhttps?:\/\/[^\s<>"']+[^\s<>"'.,;:!?)\]]/g, (u) => `<a href="${u}" target="_blank" rel="noopener noreferrer">${u}</a>`);
  }

  const plural = (n, one, few, many) => {
    const m10 = n % 10, m100 = n % 100;
    return m10 === 1 && m100 !== 11 ? one : m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14) ? few : many;
  };

  function threads() {
    const roots = st.comments.filter((c) => !c.parentId);
    const replies = new Map();
    for (const c of st.comments) if (c.parentId) replies.set(c.parentId, [...(replies.get(c.parentId) || []), c]);
    const score = (c) => c.reactions.reduce((s, r) => s + r.count, 0) + (replies.get(c.id)?.length || 0) * 2;
    roots.sort((a, b) => st.sort === 'old' ? a.created - b.created : st.sort === 'top' ? (score(b) - score(a)) || (b.created - a.created) : b.created - a.created);
    return roots.map((c) => ({ c, replies: replies.get(c.id) || [] }));
  }

  function composer(kind, value, placeholder, submitLabel) {
    return `<div class="dsc-box" data-kind="${kind}">
      <textarea rows="${kind === 'new' ? 2 : 1}" data-role="${kind}" placeholder="${esc(placeholder)}" maxlength="4000">${esc(value)}</textarea>
      <div class="dsc-tools">
        <button type="button" class="dsc-tool" data-act="emoji" data-for="${kind}" title="Эмодзи" aria-label="Вставить эмодзи">${icon.smile}</button>
        <span class="dsc-hint">⌘↵ — отправить</span>
        ${kind !== 'new' ? '<button type="button" class="dsc-cancel" data-act="cancel">Отмена</button>' : ''}
        <button type="button" class="dsc-post" data-act="submit" data-for="${kind}" ${value.trim() ? '' : 'disabled'}>${esc(submitLabel)}</button>
      </div>
    </div>`;
  }

  function comment(c, { reply = false, count = 0 } = {}) {
    if (c.deleted) {
      return `<div class="dsc-row dsc-deleted" data-id="${esc(c.id)}">
        <div class="dsc-col">${avatar(null, reply ? 32 : 38)}</div>
        <div class="dsc-main"><div class="dsc-text muted">Комментарий удалён</div>
        ${!reply && count ? repliesToggle(c, count) : ''}</div></div>`;
    }
    const editing = st.editing === c.id;
    const reactions = c.reactions.map((r) => `<button type="button" class="dsc-chip${r.mine ? ' mine' : ''}" data-act="toggle" data-emoji="${esc(r.emoji)}"
        title="${esc(r.names.join(', ') + (r.count > r.names.length ? ` и ещё ${r.count - r.names.length}` : ''))}" aria-pressed="${r.mine}">
        <span class="dsc-emo">${esc(r.emoji)}</span><span class="dsc-num">${r.count}</span></button>`).join('');
    return `<div class="dsc-row${st.focus === c.id ? ' flash' : ''}" data-id="${esc(c.id)}">
      <div class="dsc-col">${avatar(c.author, reply ? 32 : 38)}</div>
      <div class="dsc-main">
        <div class="dsc-meta">
          <span class="dsc-name">${esc(nameOf(c.author))}</span>
          <time title="${esc(fullDate(c.created))}">${esc(when(c.created))}</time>
          ${c.edited ? `<span class="dsc-edited" title="${esc('Изменено ' + fullDate(c.edited))}">изменено</span>` : ''}
          <button type="button" class="dsc-more" data-act="more" aria-label="Действия с комментарием">${icon.dots}</button>
        </div>
        ${editing ? composer('edit', st.editDraft, 'Текст комментария', 'Сохранить') : `<div class="dsc-text">${c.replyToName ? `<span class="dsc-to">@${esc(c.replyToName)}</span> ` : ''}${body(c.text)}</div>`}
        ${editing ? '' : `<div class="dsc-actions">
          ${reactions}
          <button type="button" class="dsc-act dsc-add" data-act="react" title="Добавить реакцию" aria-label="Добавить реакцию">${icon.react}</button>
          <button type="button" class="dsc-act" data-act="reply">${icon.reply}<span>Ответить</span></button>
          ${!reply && count ? repliesToggle(c, count) : ''}
        </div>`}
        ${st.replyTo === c.id ? `<div class="dsc-reply-box">${avatar(st.me, 28)}${composer('reply', st.replyDraft, `Ответ для ${nameOf(c.author)}…`, 'Ответить')}</div>` : ''}
      </div>
    </div>`;
  }

  function repliesToggle(c, count) {
    const open = !st.collapsed.has(c.id);
    return `<button type="button" class="dsc-act dsc-toggle" data-act="collapse" aria-expanded="${open}">
      <span>${open ? 'Скрыть ответы' : `${count} ${plural(count, 'ответ', 'ответа', 'ответов')}`}</span>${open ? icon.up : icon.down}</button>`;
  }

  function render() {
    if (!root) return;
    if (!st.page) { root.hidden = true; return; }
    root.hidden = false;
    // Перерисовка не должна сбивать ввод: запоминаем фокус и выделение в поле.
    const active = root.contains(document.activeElement) ? document.activeElement : null;
    const role = active?.dataset?.role, sel = role ? [active.selectionStart, active.selectionEnd] : null;
    const list = threads();
    const total = st.comments.filter((c) => !c.deleted).length;
    root.innerHTML = `
      <div class="dsc-new">${avatar(st.me, 38)}${composer('new', st.draft, 'Поделитесь мыслью…', 'Отправить')}</div>
      <div class="dsc-head">
        <h2>Комментарии</h2>${total ? `<span class="dsc-count">${total}</span>` : ''}
        <span class="dsc-grow"></span>
        ${list.length > 1 ? `<button type="button" class="dsc-sort" data-act="sort">${icon.sort}<span>${esc(SORTS[st.sort])}</span>${icon.down}</button>` : ''}
      </div>
      ${st.error && !st.loaded ? `<div class="dsc-empty">${esc(st.error)}</div>`
        : !st.loaded ? '<div class="dsc-empty">Загружаем обсуждение…</div>'
        : !list.length ? '<div class="dsc-empty">Пока никто не писал. Начните обсуждение — участники увидят его в конце страницы.</div>'
        : `<div class="dsc-list">${list.map(({ c, replies }) => {
          const open = replies.length && !st.collapsed.has(c.id);
          return `<article class="dsc-thread${open ? ' open' : ''}">
            ${comment(c, { count: replies.length })}
            ${open ? `<div class="dsc-replies">${replies.map((r) => `<div class="dsc-reply">${comment(r, { reply: true })}</div>`).join('')}</div>` : ''}
          </article>`;
        }).join('')}</div>`}`;
    markBusy();
    root.querySelectorAll('textarea').forEach(autosize);
    if (role) {
      const el = root.querySelector(`textarea[data-role="${role}"]`);
      if (el) { el.focus({ preventScroll: true }); try { el.setSelectionRange(sel[0], sel[1]); } catch { /* поле другое */ } }
    }
  }

  function markBusy() { root?.classList.toggle('busy', st.busy); }
  function autosize(t) { t.style.height = 'auto'; t.style.height = Math.min(t.scrollHeight, 360) + 'px'; }

  function toast(text) {
    const t = document.createElement('div');
    t.className = 'dsc-toast';
    t.textContent = text;
    document.body.appendChild(t);
    requestAnimationFrame(() => t.classList.add('on'));
    setTimeout(() => { t.classList.remove('on'); setTimeout(() => t.remove(), 250); }, 3200);
  }

  /** Переход из уведомления: прокрутить к комментарию и подсветить его. */
  function showFocus() {
    if (!st.focus || !st.loaded || !root) return;
    const c = st.comments.find((x) => x.id === st.focus);
    if (!c) { st.focus = null; return; }
    if (c.parentId && st.collapsed.delete(c.parentId)) render();
    const el = [...root.querySelectorAll('.dsc-row')].find((r) => r.dataset.id === st.focus);
    if (!el) return;
    el.classList.add('flash');
    el.scrollIntoView({ block: 'center', behavior: 'smooth' });
    const id = st.focus;
    setTimeout(() => { if (st.focus === id) st.focus = null; el.classList.remove('flash'); }, 2600);
  }

  // MARK: - Действия

  const byId = (id) => st.comments.find((c) => c.id === id);
  const draftOf = (kind) => (kind === 'new' ? 'draft' : kind === 'reply' ? 'replyDraft' : 'editDraft');

  async function submit(kind) {
    const text = st[draftOf(kind)].trim();
    if (!text || st.busy) return;
    if (kind === 'edit') {
      const id = st.editing;
      await mutate('POST', `comments/${encodeURIComponent(id)}`, { text }, () => { st.editing = null; st.editDraft = ''; });
      return;
    }
    const replyTo = kind === 'reply' ? st.replyTo : null;
    const target = replyTo && byId(replyTo);
    await mutate('POST', `pages/${encodeURIComponent(st.page)}/comments`, replyTo ? { text, replyTo } : { text }, (data) => {
      if (kind === 'new') st.draft = '';
      else { st.replyDraft = ''; st.replyTo = null; if (target?.parentId) st.collapsed.delete(target.parentId); st.collapsed.delete(replyTo); }
      st.focus = data.id;
      requestAnimationFrame(showFocus);
    });
  }

  function toggleReaction(id, emoji) {
    const c = byId(id);
    if (!c || c.deleted) return;
    // Сразу показываем результат, сервер подтвердит или вернёт как было.
    const r = c.reactions.find((x) => x.emoji === emoji);
    const name = nameOf(st.me);
    if (r?.mine) { r.mine = false; r.count--; r.names = r.names.filter((n) => n !== name); if (!r.count) c.reactions = c.reactions.filter((x) => x !== r); }
    else if (r) { r.mine = true; r.count++; r.names = [name, ...r.names]; }
    else c.reactions.push({ emoji, count: 1, mine: true, names: [name] });
    render();
    call('POST', `comments/${encodeURIComponent(id)}/react`, { emoji })
      .then((data) => { apply(data); st.signature = ''; render(); })
      .catch((e) => { toast(e.message || 'Не получилось'); refresh(false); });
  }

  function pickReaction(anchor, id) {
    const box = document.createElement('div');
    box.className = 'dsc-quick';
    box.innerHTML = QUICK.map((e) => `<button type="button" data-e="${e}" aria-label="${e}">${e}</button>`).join('') +
      `<button type="button" class="dsc-quick-more" data-more="1" title="Все эмодзи" aria-label="Все эмодзи">${icon.dots}</button>`;
    const pop = new UI.Pop(anchor, box, { className: 'dsc-quick-pop', gap: 6 });
    box.addEventListener('mousedown', (e) => e.preventDefault());
    box.addEventListener('click', (e) => {
      const b = e.target.closest('button');
      if (!b) return;
      if (b.dataset.more) {
        pop.close();
        window.SaturnIconPicker.open(anchor, { current: '', onPick: (ch) => { if (ch) toggleReaction(id, ch); } });
        return;
      }
      pop.close();
      toggleReaction(id, b.dataset.e);
    });
  }

  function insertEmoji(anchor, kind) {
    const t = root.querySelector(`textarea[data-role="${kind}"]`);
    const at = t ? [t.selectionStart, t.selectionEnd] : null;
    window.SaturnIconPicker.open(anchor, {
      current: '',
      onPick: (ch) => {
        const field = root.querySelector(`textarea[data-role="${kind}"]`);
        if (!ch || !field) return;
        const [a, b] = at || [field.value.length, field.value.length];
        field.value = field.value.slice(0, a) + ch + field.value.slice(b);
        st[draftOf(kind)] = field.value;
        field.focus();
        field.setSelectionRange(a + ch.length, a + ch.length);
        field.dispatchEvent(new Event('input', { bubbles: true }));
      },
    });
  }

  function more(anchor, id) {
    const c = byId(id);
    if (!c) return;
    const items = [
      { label: 'Скопировать текст', onClick: () => navigator.clipboard?.writeText(c.text).then(() => toast('Текст скопирован'), () => {}) },
    ];
    if (c.mine) items.push({ label: 'Изменить', onClick: () => { st.editing = id; st.editDraft = c.text; st.replyTo = null; render(); focusField('edit', true); } });
    if (c.mine || st.canModerate) {
      items.push({ sep: true }, {
        label: 'Удалить…', danger: true,
        onClick: () => UI.menu(anchor, [
          { header: c.mine ? 'Удалить комментарий?' : `Удалить комментарий ${nameOf(c.author)}?` },
          { label: 'Удалить', danger: true, onClick: () => mutate('POST', `comments/${encodeURIComponent(id)}/delete`, {}, () => { if (st.replyTo === id) st.replyTo = null; }) },
          { label: 'Отмена' },
        ], { align: 'end' }),
      });
    }
    UI.menu(anchor, items, { align: 'end' });
  }

  function sortMenu(anchor) {
    UI.menu(anchor, Object.entries(SORTS).map(([k, label]) => ({
      label, checked: st.sort === k, onClick: () => { st.sort = k; store.set(SORT_KEY, k); render(); },
    })), { align: 'end' });
  }

  function focusField(kind, end) {
    requestAnimationFrame(() => {
      const t = root.querySelector(`textarea[data-role="${kind}"]`);
      if (!t) return;
      t.focus({ preventScroll: true });
      if (end) t.setSelectionRange(t.value.length, t.value.length);
      t.closest('.dsc-box')?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    });
  }

  function mount() {
    if (root) return;
    root = document.createElement('section');
    root.className = 'dsc';
    root.id = 'discussion';
    root.setAttribute('aria-label', 'Комментарии');
    root.hidden = true;
    const editor = document.getElementById('editor');
    editor.parentNode.insertBefore(root, editor.nextSibling);

    root.addEventListener('input', (e) => {
      const t = e.target;
      if (t.tagName !== 'TEXTAREA') return;
      st[draftOf(t.dataset.role)] = t.value;
      autosize(t);
      t.closest('.dsc-box')?.querySelector('[data-act="submit"]')?.toggleAttribute('disabled', !t.value.trim() || st.busy);
    });
    root.addEventListener('keydown', (e) => {
      const t = e.target;
      if (t.tagName !== 'TEXTAREA') return;
      e.stopPropagation();
      if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); submit(t.dataset.role); }
      else if (e.key === 'Escape' && t.dataset.role !== 'new') { e.preventDefault(); cancel(); }
    });
    root.addEventListener('click', (e) => {
      const b = e.target.closest('[data-act]');
      if (!b || !root.contains(b)) return;
      const row = b.closest('.dsc-row'), id = row?.dataset.id;
      switch (b.dataset.act) {
        case 'submit': submit(b.dataset.for); break;
        case 'cancel': cancel(); break;
        case 'emoji': insertEmoji(b, b.dataset.for); break;
        case 'toggle': toggleReaction(id, b.dataset.emoji); break;
        case 'react': pickReaction(b, id); break;
        case 'reply': {
          if (st.replyTo === id) { focusField('reply'); break; }
          st.replyTo = id; st.replyDraft = ''; st.editing = null;
          render(); focusField('reply');
          break;
        }
        case 'collapse': st.collapsed.has(id) ? st.collapsed.delete(id) : st.collapsed.add(id); render(); break;
        case 'more': more(b, id); break;
        case 'sort': sortMenu(b); break;
      }
    });
  }

  function cancel() {
    st.replyTo = null; st.replyDraft = ''; st.editing = null; st.editDraft = '';
    render();
  }

  function open(pageId, focus) {
    mount();
    if (pageId === st.page) { if (focus) window.SaturnDiscussion.focus(focus); else refresh(true); return; }
    generation++;
    Object.assign(st, { page: pageId || '', comments: [], loaded: false, error: '', draft: '', replyTo: null, replyDraft: '', editing: null, editDraft: '', signature: '' });
    st.collapsed = new Set();
    try {
      const want = JSON.parse(sessionStorage.getItem('saturn.focusComment') || 'null');
      if (want && want.page === pageId) { st.focus = want.comment; sessionStorage.removeItem('saturn.focusComment'); }
    } catch { /* хранилище недоступно */ }
    if (focus) st.focus = String(focus);
    render();
    refresh(false);
  }

  // Пока страница открыта и видна — подтягиваем новые комментарии.
  function tick() {
    clearTimeout(timer);
    timer = setTimeout(() => {
      if (st.page && document.visibilityState === 'visible' && !st.busy) refresh(true);
      tick();
    }, 15000);
  }
  tick();
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && st.page) refresh(true); });
  // Относительное время («5 мин назад») не должно застывать.
  setInterval(() => { if (st.loaded && root && !root.contains(document.activeElement)) render(); }, 60000);

  // Страницу открывает мост (bridge.js): оборачиваем load, чтобы узнать её id.
  function hook() {
    const s = window.saturn;
    if (!s || s.__discussion) return false;
    const load = s.load;
    s.load = async function (doc) {
      const r = await load.apply(this, arguments);
      try { open(doc && doc.id && !doc.noComments ? String(doc.id) : '', doc && doc.focusComment); } catch (e) { console.warn(e); }
      return r;
    };
    s.__discussion = true;
    return true;
  }
  if (!hook()) document.addEventListener('DOMContentLoaded', hook);

  // Веб: уведомление открыли, когда страница уже на экране (src/notifications.js).
  try {
    const host = window.parent !== window ? window.parent : null;
    if (host) {
      const onFocus = (e) => {
        if (e.detail?.page !== st.page) return;
        try { sessionStorage.removeItem('saturn.focusComment'); } catch { /* хранилище недоступно */ }
        window.SaturnDiscussion.focus(e.detail.comment);
      };
      host.addEventListener('saturn-focus-comment', onFocus);
      window.addEventListener('pagehide', () => host.removeEventListener('saturn-focus-comment', onFocus));
    }
  } catch { /* другой источник */ }

  window.SaturnDiscussion = {
    open,
    refresh: () => refresh(true),
    focus(id) { st.focus = id; if (st.loaded) { const c = byId(id); if (c?.parentId) st.collapsed.delete(c.parentId); render(); showFocus(); } else refresh(false); },
  };
})();
