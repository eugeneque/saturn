// Widget Polygon: прямоугольная сетка посреди текста, на которой раскладываются виджеты.
// Сетка — 12 колонок во всю ширину текста, высоту меняют, потянув за нижний край. Текст на неё не попадает:
// блок не редактируется, а клавиши внутри не доходят до Editor.js. Виджеты двигают за шапку и тянут за угол,
// они прилипают к клеткам и не налезают друг на друга.
// Синяя анимированная сетка видна только в режиме правки: виджет добавляют кликом по пустой клетке, «Готово»
// оставляет от полигона тонкую скруглённую рамку. «Изменить» (при наведении) возвращает сетку.
(function () {
  const { esc, uid, icons, Pages, Tasks, TASK_STATUS, Bridge, menu, pagePicker } = window.SaturnUI;

  const COLS = 12, ROW = 64, GAP = 10, MIN_ROWS = 2, MAX_ROWS = 24;
  const ti = (body) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${body}</svg>`;

  const ICON = {
    polygon: ti('<rect x="3" y="3" width="18" height="18" rx="4"/><path d="M9 3v18M15 3v18M3 9h18M3 15h18" stroke-width="1.2"/>'),
    activity: ti('<path d="M7 3v18M11 6h10M11 12h7M11 18h10"/><circle cx="7" cy="6" r="2"/><circle cx="7" cy="18" r="2"/>'),
    tasks: ti('<rect x="3.5" y="4.5" width="17" height="15" rx="3"/><path d="m8 12 2.5 2.5L16 9"/>'),
    progress: ti('<circle cx="12" cy="12" r="8.5"/><path d="M12 3.5A8.5 8.5 0 0 1 20.5 12" stroke-width="2.6"/>'),
    deadlines: ti('<rect x="3.5" y="5" width="17" height="15" rx="3"/><path d="M3.5 10h17M8 3v4M16 3v4M8 14h3"/>'),
    metric: ti('<path d="M4 19V9M10 19V5M16 19v-7M21 19H3"/>'),
    note: ti('<path d="M5 4h14v11l-5 5H5z"/><path d="M14 20v-5h5"/>'),
    page: icons.page,
    countdown: ti('<circle cx="12" cy="13" r="7.5"/><path d="M12 9v4l2.5 2M9.5 2.5h5"/>'),
    folders: ti('<path d="M3.5 7.5a2 2 0 0 1 2-2h4l2 2h7a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2z"/>'),
    edit: ti('<path d="M4 20h4L19 9l-4-4L4 16z"/><path d="m13.5 6.5 4 4"/>'),
    check: ti('<path d="m5 12.5 4.5 4.5L19 7.5"/>'),
    plus: ti('<path d="M12 5v14M5 12h14"/>'),
    close: ti('<path d="M6 6l12 12M18 6 6 18"/>'),
    more: '<svg viewBox="0 0 24 24" fill="currentColor"><circle cx="6" cy="12" r="1.7"/><circle cx="12" cy="12" r="1.7"/><circle cx="18" cy="12" r="1.7"/></svg>',
  };

  // MARK: - Данные для виджетов

  /** Папки (присылает Saturn): id, name, parent, space, project ('1' у проекта), pages — страниц внутри. */
  const Folders = {
    list: [], listeners: new Set(),
    set(list) { this.list = list || []; for (const fn of this.listeners) fn(); },
    onChange(fn) { this.listeners.add(fn); return () => this.listeners.delete(fn); },
    children(parent) { return this.list.filter((f) => f.parent === parent); },
  };

  /** Проект текущей страницы — задачи и прогресс по умолчанию берутся из него. */
  const currentProject = () => Pages.get(Pages.current)?.project || '';
  const projectTasks = (w) => {
    const p = w.project || currentProject();
    return Tasks.list.filter((t) => !p || t.projectId === p);
  };
  const projectName = (w) => {
    const p = w.project || currentProject();
    return Tasks.list.find((t) => t.projectId === p)?.project || '';
  };
  const dayMs = 86400000;
  const startOfDay = (d) => { const x = new Date(d); x.setHours(0, 0, 0, 0); return x.getTime(); };
  const dueText = (ms) => {
    const days = Math.round((startOfDay(ms) - startOfDay(Date.now())) / dayMs);
    if (days < 0) return { text: new Date(ms).toLocaleDateString('ru', { day: 'numeric', month: 'short' }), cls: 'late' };
    if (days === 0) return { text: 'Сегодня', cls: 'today' };
    if (days === 1) return { text: 'Завтра', cls: 'soon' };
    return { text: new Date(ms).toLocaleDateString('ru', { day: 'numeric', month: 'short' }), cls: '' };
  };
  const plural = (n, one, few, many) => {
    const a = n % 10, b = n % 100;
    return a === 1 && b !== 11 ? one : a >= 2 && a <= 4 && (b < 12 || b > 14) ? few : many;
  };
  const openTask = (key) => Bridge.post({ type: 'openTask', key });

  // Lucide Icons, vendored SVGs (ISC/MIT). See lucide-LICENSE.txt; https://lucide.dev.
  const ACTIVITY_ICONS = {
    "file-plus": "<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2\" stroke-linecap=\"round\" stroke-linejoin=\"round\" > <path d=\"M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z\" /> <path d=\"M14 2v4a2 2 0 0 0 2 2h4\" /> <path d=\"M9 15h6\" /> <path d=\"M12 18v-6\" /> </svg>",
    "pencil": "<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2\" stroke-linecap=\"round\" stroke-linejoin=\"round\" > <path d=\"M21.174 6.812a1 1 0 0 0-3.986-3.987L3.842 16.174a2 2 0 0 0-.5.83l-1.321 4.352a.5.5 0 0 0 .623.622l4.353-1.32a2 2 0 0 0 .83-.497z\" /> <path d=\"m15 5 4 4\" /> </svg>",
    "trash-2": "<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2\" stroke-linecap=\"round\" stroke-linejoin=\"round\" > <path d=\"M3 6h18\" /> <path d=\"M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6\" /> <path d=\"M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2\" /> <line x1=\"10\" x2=\"10\" y1=\"11\" y2=\"17\" /> <line x1=\"14\" x2=\"14\" y1=\"11\" y2=\"17\" /> </svg>",
    "plus": "<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2\" stroke-linecap=\"round\" stroke-linejoin=\"round\" > <path d=\"M5 12h14\" /> <path d=\"M12 5v14\" /> </svg>",
    "circle-check": "<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2\" stroke-linecap=\"round\" stroke-linejoin=\"round\" > <circle cx=\"12\" cy=\"12\" r=\"10\" /> <path d=\"m9 12 2 2 4-4\" /> </svg>",
    "reply": "<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2\" stroke-linecap=\"round\" stroke-linejoin=\"round\" > <polyline points=\"9 17 4 12 9 7\" /> <path d=\"M20 18v-2a4 4 0 0 0-4-4H4\" /> </svg>",
    "message-circle": "<svg\n  xmlns=\"http://www.w3.org/2000/svg\"\n  width=\"24\"\n  height=\"24\"\n  viewBox=\"0 0 24 24\"\n  fill=\"none\"\n  stroke=\"currentColor\"\n  stroke-width=\"2\"\n  stroke-linecap=\"round\"\n  stroke-linejoin=\"round\"\n>\n  <path d=\"M2.992 16.342a2 2 0 0 1 .094 1.167l-1.065 3.29a1 1 0 0 0 1.236 1.168l3.413-.998a2 2 0 0 1 1.099.092 10 10 0 1 0-4.777-4.719\" />\n</svg>",
    "arrow-right": "<svg\n  xmlns=\"http://www.w3.org/2000/svg\"\n  width=\"24\"\n  height=\"24\"\n  viewBox=\"0 0 24 24\"\n  fill=\"none\"\n  stroke=\"currentColor\"\n  stroke-width=\"2\"\n  stroke-linecap=\"round\"\n  stroke-linejoin=\"round\"\n>\n  <path d=\"M5 12h14\" />\n  <path d=\"m12 5 7 7-7 7\" />\n</svg>"
};
  const EVENT_TYPES = {
    'page.created': ['Создание страниц', 'создал(а) страницу', 'file-plus'],
    'page.edited': ['Редактирование страниц', 'изменил(а) страницу', 'pencil'],
    'page.deleted': ['Удаление страниц', 'удалил(а) страницу', 'trash-2'],
    comment: ['Комментарии', 'оставил(а) комментарий на странице', 'message-circle'],
    'task.created': ['Создание задач', 'создал(а) задачу', 'plus'],
    'task.moved': ['Передвижение задач', 'переместил(а) задачу', 'arrow-right'],
    'task.closed': ['Закрытие задач', 'закрыл(а) задачу', 'circle-check'],
  };
  // Shared only inside this editor, never persisted with page content or exposed publicly.
  const activityCache = new Map();
  function activityFor(project, w) {
    const query = (Array.isArray(w.events) ? 'types=' + w.events.filter(t => EVENT_TYPES[t]).join(',') + '&' : '') + 'limit=' + ([20, 50, 100].includes(w.limit) ? w.limit : 50);
    const key = project + '?' + query;
    let hit = activityCache.get(key);
    if (!hit || Date.now() - hit.at > 10000) {
      hit = { at: Date.now(), promise: Bridge.request({ type: 'discussion', method: 'GET', path: `projects/${encodeURIComponent(project)}/activity?${query}` })
        .then(r => { if (!r?.data || r.error) throw new Error(r?.error || 'Нет ответа'); return (r.data.events || []).map(e => ({ ...e, actorProfile: { ...e.actorProfile, photo: e.actorProfile?.photo?.startsWith('/') ? (r.base || '') + e.actorProfile.photo : e.actorProfile?.photo || '' } })); }) };
      activityCache.set(key, hit);
    }
    return hit.promise;
  }

  // MARK: - Виды виджетов

  /** w, h — размер по умолчанию в клетках; min — наименьший. render(body, w, ctx) рисует содержимое. */
  const KINDS = {
    activity: {
      title: 'Лента активности', desc: 'События только этого проекта: страницы, комментарии и задачи', w: 12, h: 6, min: [4, 3],
      render(body, w) {
        const project = currentProject();
        if (!project) { body.innerHTML = '<div class="wg-empty">Лента доступна на страницах проекта</div>'; return; }
        if (body.dataset.project !== project) { body.innerHTML = ''; body.dataset.project = project; }
        const token = body.activityToken = {};
        if (!body.childElementCount) body.innerHTML = '<div class="wg-empty" role="status">Загружаем события…</div>';
        activityFor(project, w).then(events => {
          if (body.activityToken !== token || !body.isConnected || currentProject() !== project) return;
          const list = events.filter(e => e.project === project && EVENT_TYPES[e.type] && (!Array.isArray(w.events) || w.events.includes(e.type))).slice(0, w.limit || 50);
          let day = '';
          body.innerHTML = '<div class="wg-timeline">' + (list.length ? list.map(e => {
            const date = new Date(e.at), group = date.toLocaleDateString('ru', { day: 'numeric', month: 'long', year: 'numeric' });
            const heading = group !== day ? `<h4>${esc(group)}</h4>` : ''; day = group;
            const link = e.page || e.task;
            const initials = String(e.actor || '?').split(/\s+/).slice(0, 2).map(x => x[0] || '').join('').toUpperCase();
            const photo = /^(https:\/\/|\/v1\/f\/)/.test(e.actorProfile?.photo || '') ? e.actorProfile.photo : '';
            const avatar = `<span class="wg-event-avatar"><span>${esc(initials)}</span>${photo ? `<img src="${esc(photo)}" alt="" loading="lazy" referrerpolicy="no-referrer">` : ''}</span>`;
            const reply = e.type === 'comment' && e.replyTo;
            const context = reply ? `<div class="wg-reply-context">${ACTIVITY_ICONS.reply}<div><span>В ответ ${esc(reply.author)}</span>${w.preview !== false ? `<blockquote>${esc(reply.text)}</blockquote>` : ''}</div></div>` : '';
            return `${heading}<article class="wg-event ${e.type === 'comment' ? 'comment' : ''}"><div class="wg-event-identity">${avatar}<i class="wg-event-action" title="${esc(reply ? 'Ответ на комментарий' : EVENT_TYPES[e.type][0])}" aria-hidden="true">${ACTIVITY_ICONS[reply ? 'reply' : EVENT_TYPES[e.type][2]]}</i></div><div><div><strong>${esc(e.actor)}</strong> ${reply ? 'ответил(а) на комментарий на странице' : EVENT_TYPES[e.type][1]} ${link ? `<button type="button" data-page="${esc(e.page || '')}" data-task="${esc(e.task || '')}">${esc(e.title || 'Без названия')}</button>` : `<span>${esc(e.title || 'Без названия')}</span>`}</div><time datetime="${date.toISOString()}">${date.toLocaleTimeString('ru', { hour: '2-digit', minute: '2-digit' })}</time>${context}${e.preview && w.preview !== false ? `<details open><summary>${reply ? 'Ответ' : 'Комментарий'}</summary><blockquote>${esc(e.preview)}</blockquote></details>` : ''}</div></article>`;
          }).join('') : '<div class="wg-empty">Нет событий для выбранных фильтров</div>') + '</div>';
          body.querySelectorAll('.wg-event-avatar img').forEach(img => { img.onerror = () => img.remove(); });
          body.querySelectorAll('[data-page]').forEach(b => b.addEventListener('click', () => b.dataset.page ? Bridge.openPage(b.dataset.page) : openTask(b.dataset.task)));
        }).catch(() => {
          if (body.activityToken !== token || !body.isConnected) return;
          body.innerHTML = '<div class="wg-empty" role="status">Не удалось загрузить события. Проверьте вход в аккаунт и доступ к проекту. <button type="button">Повторить</button></div>';
          body.querySelector('button').onclick = () => { activityCache.clear(); KINDS.activity.render(body, w); };
        });
      },
      settings(w, ctx) {
        const change = fn => { fn(); ctx.rerender(); ctx.changed(); };
        return [
          { header: 'События проекта' },
          { label: 'Все', checked: !Array.isArray(w.events), onClick: () => change(() => { delete w.events; }) },
          ...Object.entries(EVENT_TYPES).map(([key, value]) => ({ label: value[0], checked: !Array.isArray(w.events) || w.events.includes(key), onClick: () => change(() => {
            // First selection from “All” shows just that event; subsequent selections combine filters.
            w.events = !Array.isArray(w.events) ? [key] : w.events.includes(key) ? w.events.filter(x => x !== key) : [...w.events, key];
          }) })),
          { sep: true },
          { label: 'Текст комментариев', checked: w.preview !== false, onClick: () => change(() => { w.preview = w.preview === false; }) },
          ...[20, 50, 100].map(n => ({ label: `${n} событий`, checked: (w.limit || 50) === n, onClick: () => change(() => { w.limit = n; }) })),
        ];
      },
    },
    tasks: {
      title: 'Задачи проекта', desc: 'Сколько открыто, в работе и готово, и ближайшие задачи', w: 6, h: 4, min: [4, 3],
      render(body, w) {
        const list = projectTasks(w);
        const by = (s) => list.filter((t) => t.status === s);
        const open = list.filter((t) => t.status !== 'done').slice(0, 8);
        body.innerHTML = `
          <div class="wg-stats">
            ${['todo', 'progress', 'done'].map((s) => `<div class="wg-stat ${s}"><b>${by(s).length}</b><span>${TASK_STATUS[s]}</span></div>`).join('')}
          </div>
          <div class="wg-list">${open.length ? open.map((t) => `
            <button type="button" class="wg-task" data-key="${esc(t.key)}">
              <i class="wg-dot ${t.status}"></i><code>${esc(t.key)}</code><span>${esc(t.title)}</span>
              ${t.assignee ? `<small>${esc(t.assignee.split(' ')[0])}</small>` : ''}
            </button>`).join('') : '<div class="wg-empty">Открытых задач нет</div>'}</div>`;
        body.querySelectorAll('.wg-task').forEach((b) => b.addEventListener('click', () => openTask(b.dataset.key)));
      },
    },
    progress: {
      title: 'Прогресс', desc: 'Доля закрытых задач проекта', w: 3, h: 3, min: [2, 2],
      render(body, w) {
        const list = projectTasks(w), done = list.filter((t) => t.status === 'done').length;
        const share = list.length ? done / list.length : 0, r = 34, c = 2 * Math.PI * r;
        body.innerHTML = `
          <div class="wg-ring">
            <svg viewBox="0 0 80 80"><circle cx="40" cy="40" r="${r}" class="wg-ring-bg"/>
              <circle cx="40" cy="40" r="${r}" class="wg-ring-fg" stroke-dasharray="${c}" stroke-dashoffset="${c * (1 - share)}"/></svg>
            <div><b>${Math.round(share * 100)}%</b><small>${done} из ${list.length}</small></div>
          </div>`;
      },
    },
    deadlines: {
      title: 'Ближайшие сроки', desc: 'Открытые задачи со сроком — сначала просроченные', w: 4, h: 3, min: [3, 2],
      render(body, w) {
        const list = projectTasks(w).filter((t) => t.status !== 'done' && Number(t.due)).sort((a, b) => Number(a.due) - Number(b.due)).slice(0, 8);
        body.innerHTML = `<div class="wg-list">${list.length ? list.map((t) => {
          const d = dueText(Number(t.due));
          return `<button type="button" class="wg-task" data-key="${esc(t.key)}"><code>${esc(t.key)}</code><span>${esc(t.title)}</span><em class="wg-due ${d.cls}">${esc(d.text)}</em></button>`;
        }).join('') : '<div class="wg-empty">Сроков пока нет</div>'}</div>`;
        body.querySelectorAll('.wg-task').forEach((b) => b.addEventListener('click', () => openTask(b.dataset.key)));
      },
    },
    metric: {
      title: 'Показатель', desc: 'Крупное число с подписью — бюджет, срок, KPI', w: 3, h: 2, min: [2, 2],
      render(body, w, ctx) {
        body.innerHTML = `<div class="wg-metric">
          <input class="wg-big" value="${esc(w.value ?? '')}" placeholder="0" ${ctx.readOnly ? 'readonly' : ''} aria-label="Значение">
          <input class="wg-sub" value="${esc(w.label ?? '')}" placeholder="Подпись" ${ctx.readOnly ? 'readonly' : ''} aria-label="Подпись"></div>`;
        const [v, l] = body.querySelectorAll('input');
        v.addEventListener('input', () => { w.value = v.value; ctx.changed(); });
        l.addEventListener('input', () => { w.label = l.value; ctx.changed(); });
      },
    },
    note: {
      title: 'Заметка', desc: 'Короткий текст на цветной карточке', w: 4, h: 3, min: [2, 2],
      render(body, w, ctx) {
        body.innerHTML = `<textarea class="wg-notetext" placeholder="Напишите заметку…" ${ctx.readOnly ? 'readonly' : ''}>${esc(w.text ?? '')}</textarea>`;
        const t = body.querySelector('textarea');
        t.addEventListener('input', () => { w.text = t.value; ctx.changed(); });
      },
      settings: (w, ctx) => ['yellow', 'blue', 'green', 'pink', 'plain'].map((c) => ({
        label: { yellow: 'Жёлтая', blue: 'Голубая', green: 'Зелёная', pink: 'Розовая', plain: 'Без цвета' }[c],
        checked: (w.color || 'yellow') === c, onClick: () => { w.color = c; ctx.rerender(); ctx.changed(); },
      })),
    },
    page: {
      title: 'Страница', desc: 'Карточка со ссылкой на страницу Saturn', w: 4, h: 2, min: [2, 2],
      render(body, w, ctx) {
        const p = w.page && Pages.get(w.page);
        if (!p) {
          body.innerHTML = `<button type="button" class="wg-pick">${icons.page}<span>${ctx.readOnly ? 'Страница не выбрана' : 'Выбрать страницу'}</span></button>`;
          if (!ctx.readOnly) body.querySelector('button').addEventListener('click', (e) => ctx.pickPage(e.currentTarget));
          return;
        }
        body.innerHTML = `<button type="button" class="wg-pagecard"><i>${p.icon ? esc(p.icon) : icons.page}</i>
          <span><b>${esc(Pages.title(p))}</b>${p.path ? `<small>${esc(p.path)}</small>` : ''}</span></button>`;
        body.querySelector('button').addEventListener('click', () => Bridge.openPage(p.id));
      },
      settings: (w, ctx) => [{ label: 'Другая страница…', onClick: () => ctx.pickPage(ctx.el) }],
    },
    countdown: {
      title: 'Отсчёт', desc: 'Сколько дней осталось до даты — релиза, сдачи, встречи', w: 3, h: 2, min: [2, 2],
      render(body, w, ctx) {
        const date = w.date ? new Date(w.date + 'T00:00') : null;
        const days = date ? Math.round((startOfDay(date) - startOfDay(Date.now())) / dayMs) : null;
        body.innerHTML = `<div class="wg-count">
          <div class="wg-count-num"><b>${days == null ? '—' : Math.abs(days)}</b>
          <small>${days == null ? 'выберите дату' : days === 0 ? 'сегодня' : days > 0 ? plural(days, 'день', 'дня', 'дней') : plural(-days, 'день назад', 'дня назад', 'дней назад')}</small></div>
          <input class="wg-sub" value="${esc(w.label ?? '')}" placeholder="До чего — релиз, сдача…" ${ctx.readOnly ? 'readonly' : ''} aria-label="Событие">
          ${ctx.readOnly ? '' : `<input class="wg-date" type="date" value="${esc(w.date || '')}" aria-label="Дата" title="Дата">`}</div>`;
        const l = body.querySelector('.wg-sub'), d = body.querySelector('.wg-date');
        l.addEventListener('input', () => { w.label = l.value; ctx.changed(); });
        d?.addEventListener('change', () => { w.date = d.value; ctx.rerender(); ctx.changed(); });
      },
    },
    folders: {
      title: 'Папки проекта', desc: 'Папки проекта плитками — сколько помещается в виджет', w: 12, h: 3, min: [3, 2],
      render(body, w, ctx) {
        const project = w.project || currentProject();
        const list = Folders.children(project);
        if (!list.length) { body.innerHTML = '<div class="wg-empty">В проекте пока нет папок</div>'; return; }
        body.innerHTML = '<div class="wg-folder-grid"></div>';
        const box = body.firstElementChild;
        // Сколько плиток помещается: колонки по ширине, ряды по высоте; лишние — плиткой «Ещё N».
        const fit = () => {
          const r = box.getBoundingClientRect();
          if (!r.width) return;
          const cols = Math.max(1, Math.floor((r.width + 8) / 168)), rows = Math.max(1, Math.floor((r.height + 8) / 62));
          const cap = cols * rows, more = list.length > cap;
          const shown = more ? list.slice(0, cap - 1) : list;
          box.style.gridTemplateColumns = `repeat(${cols}, minmax(0, 1fr))`;
          box.innerHTML = shown.map((f) => `<button type="button" class="wg-folder" data-id="${esc(f.id)}">
              <i>${ICON.folders}</i><span><b>${esc(f.name)}</b><small>${f.pages} ${plural(+f.pages, 'страница', 'страницы', 'страниц')}</small></span></button>`).join('') +
            (more ? `<button type="button" class="wg-folder wg-more-folders"><span><b>Ещё ${list.length - shown.length}</b><small>показать все</small></span></button>` : '');
          box.querySelectorAll('[data-id]').forEach((b) => b.addEventListener('click', () => Bridge.post({ type: 'openFolder', id: b.dataset.id })));
          box.querySelector('.wg-more-folders')?.addEventListener('click', (e) => menu(e.currentTarget,
            list.slice(shown.length).map((f) => ({ label: f.name, icon: ICON.folders, hint: f.pages, onClick: () => Bridge.post({ type: 'openFolder', id: f.id }) })), { width: 260 }));
        };
        ctx.observe(box, fit);
        requestAnimationFrame(fit);
        setTimeout(fit, 60); // в фоновой вкладке кадры и ResizeObserver не приходят
      },
    },
  };

  // MARK: - Блок

  class Polygon {
    static get toolbox() { return { title: 'Widget Polygon', icon: ICON.polygon.replace('<svg ', '<svg width="17" height="17" ') }; }
    static get isReadOnlySupported() { return true; }
    static get sanitize() { return { rows: false, widgets: false }; }

    constructor({ data, api, block, readOnly }) {
      this.api = api;
      this.block = block;
      this.readOnly = readOnly;
      this.rows = Math.max(MIN_ROWS, Math.min(MAX_ROWS, Number(data.rows) || 4));
      this.widgets = (Array.isArray(data.widgets) ? data.widgets : []).filter((w) => KINDS[w.kind]).map((w) => ({ ...w, id: w.id || uid() }));
      this.fresh = !data.rows;
      // Новая сетка сразу в режиме правки; сохранённая — показывается готовой.
      this.editing = this.fresh && !readOnly;
      this.observers = [];
      this.activityTimer = setInterval(() => { if (this.widgets.some(w => w.kind === 'activity')) this.refresh(); }, 15000);
      this.unsubscribe = [Tasks.onChange(() => this.refresh()), Pages.onChange(() => this.refresh()), Folders.onChange(() => this.refresh())];
    }

    render() {
      const el = this.el = document.createElement('div');
      el.className = 'wp' + (this.readOnly ? ' ro' : '') + (this.fresh ? ' fresh' : '') + (this.editing ? ' editing' : '');
      el.contentEditable = 'false';
      // Текст на сетку не попадает: клавиши и вставка внутри — только для полей самих виджетов.
      for (const t of ['keydown', 'keyup', 'paste', 'drop', 'dragover', 'input', 'beforeinput', 'cut', 'copy']) {
        el.addEventListener(t, (e) => e.stopPropagation());
      }
      el.innerHTML = `
        <div class="wp-stage">
          <div class="wp-items"></div>
          <div class="wp-layer wp-grid"></div>
          <div class="wp-layer wp-ghosts"><div class="wp-ghost"></div></div>
        </div>
        ${this.readOnly ? '' : `
          <div class="wp-bar">
            <span class="wp-label">${ICON.polygon}Widget Polygon<em>Нажмите на пустую клетку, чтобы добавить виджет</em></span>
            <button type="button" class="wp-toggle"></button>
          </div>
          <div class="wp-grow" title="Потяните, чтобы изменить высоту"><i></i></div>`}`;
      this.grid = el.querySelector('.wp-grid');
      this.items = el.querySelector('.wp-items');
      this.ghost = el.querySelector('.wp-ghost');
      if (!this.readOnly) {
        el.querySelector('.wp-toggle').addEventListener('click', () => this.setEditing(!this.editing));
        el.querySelector('.wp-grow').addEventListener('mousedown', (e) => this.grow(e));
        this.grid.addEventListener('click', (e) => {
          const cell = e.target.closest('.wp-cell');
          if (cell) this.addMenu(cell, { x: +cell.dataset.x, y: +cell.dataset.y });
        });
      }
      this.layout();
      this.setEditing(this.editing);
      return el;
    }

    /** Правка: синяя сетка, перетаскивание, добавление. «Готово» — только тонкая рамка и сами виджеты. */
    setEditing(on) {
      this.editing = !this.readOnly && on;
      this.el.classList.toggle('editing', this.editing);
      const t = this.el.querySelector('.wp-toggle');
      if (t) t.innerHTML = this.editing ? `${ICON.check}Готово` : `${ICON.edit}Изменить`;
      this.layoutGrid();
    }

    rendered() { if (this.fresh) setTimeout(() => this.el?.classList.remove('fresh'), 1400); }

    // MARK: Сетка и раскладка

    layout() {
      this.layoutGrid();
      this.observers.forEach((o) => o.disconnect());
      this.observers = [];
      this.items.innerHTML = '';
      for (const w of this.widgets) this.items.appendChild(this.widgetEl(w));
      this.el.classList.toggle('empty', !this.widgets.length);
    }

    /** Только клетки и высота — виджеты остаются на месте (во время перетаскивания). */
    layoutGrid() {
      // Вне правки сетки пустые ряды не тянем: высота — до нижнего виджета.
      const used = Math.max(1, ...this.widgets.map((w) => w.y + w.h));
      this.el.style.setProperty('--rows', this.editing ? this.rows : used);
      this.el.style.setProperty('--row', ROW + 'px');
      this.el.style.setProperty('--gap', GAP + 'px');
      this.grid.innerHTML = '';
      if (this.editing) {
        let html = '';
        for (let y = 0; y < this.rows; y++) for (let x = 0; x < COLS; x++) {
          html += `<div class="wp-cell" data-x="${x}" data-y="${y}" style="grid-column:${x + 1};grid-row:${y + 1};--d:${(x + y) * 28}ms"></div>`;
        }
        this.grid.innerHTML = html;
      }
    }

    /** Перерисовать содержимое виджетов (пришли новые задачи или страницы), не трогая раскладку. */
    refresh() {
      if (!this.el) return;
      for (const w of this.widgets) {
        const node = this.items.querySelector(`[data-id="${w.id}"]`);
        const body = node?.querySelector('.wg-body');
        // Поле, в котором сейчас печатают, не перерисовываем.
        if (body && !body.contains(document.activeElement)) KINDS[w.kind].render(body, w, this.ctx(w, node));
      }
    }

    ctx(w, node) {
      return {
        readOnly: this.readOnly,
        el: node,
        changed: () => this.changed(),
        /** Пересчитать содержимое, когда виджет меняет размер. */
        observe: (target, fn) => {
          if (node.observer) node.observer.disconnect();
          const o = new ResizeObserver(() => fn());
          o.observe(target);
          node.observer = o;
          this.observers.push(o);
        },
        rerender: () => { const body = node.querySelector('.wg-body'); KINDS[w.kind].render(body, w, this.ctx(w, node)); node.dataset.color = w.color || ''; },
        pickPage: (anchor) => pagePicker(anchor, {
          title: 'Страница в виджете',
          onPick: (p) => { w.page = p.id; this.ctx(w, node).rerender(); this.changed(); },
        }),
      };
    }

    widgetEl(w) {
      const kind = KINDS[w.kind];
      const node = document.createElement('div');
      node.className = 'wg wg-k-' + w.kind;
      node.dataset.id = w.id;
      node.dataset.color = w.color || '';
      this.place(node, w);
      // Проект подписываем, только если виджет смотрит не на проект этой страницы.
      const sub = w.project && w.project !== currentProject() ? projectName(w) : '';
      node.innerHTML = `
        <div class="wg-head">
          <span class="wg-ic">${ICON[w.kind]}</span><span class="wg-title">${esc(kind.title)}</span>${sub ? `<small>${esc(sub)}</small>` : ''}
          ${this.readOnly ? '' : `<button type="button" class="wg-btn wg-more" title="Настройки">${ICON.more}</button>`}
        </div>
        <div class="wg-body"></div>
        ${this.readOnly ? '' : '<div class="wg-resize" title="Потяните, чтобы изменить размер"></div>'}`;
      kind.render(node.querySelector('.wg-body'), w, this.ctx(w, node));
      if (!this.readOnly) {
        node.querySelector('.wg-head').addEventListener('mousedown', (e) => { if (!e.target.closest('button')) this.drag(e, w, node, 'move'); });
        node.querySelector('.wg-resize').addEventListener('mousedown', (e) => this.drag(e, w, node, 'resize'));
        node.querySelector('.wg-more').addEventListener('click', (e) => this.widgetMenu(e.currentTarget, w, node));
      }
      return node;
    }

    place(node, w) {
      node.style.gridColumn = `${w.x + 1} / span ${w.w}`;
      node.style.gridRow = `${w.y + 1} / span ${w.h}`;
    }

    overlaps(a, except) {
      return this.widgets.some((b) => b.id !== except && a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h);
    }

    /** Свободное место для виджета w×h: сначала у желаемой клетки, потом первое свободное сверху; иначе сетка подрастает. */
    spot(wd, ht, want) {
      const ok = (x, y) => x >= 0 && y >= 0 && x + wd <= COLS && !this.overlaps({ x, y, w: wd, h: ht });
      if (want) {
        const x = Math.min(want.x, COLS - wd);
        if (ok(x, want.y)) return { x, y: want.y };
      }
      for (let y = 0; y < MAX_ROWS; y++) for (let x = 0; x + wd <= COLS; x++) if (ok(x, y)) return { x, y };
      return null;
    }

    add(kindName, want) {
      const k = KINDS[kindName];
      const s = this.spot(k.w, k.h, want) || this.spot(k.min[0], k.min[1], want);
      if (!s) return;
      const size = this.spot(k.w, k.h, want) ? [k.w, k.h] : k.min;
      const w = { id: uid(), kind: kindName, x: s.x, y: s.y, w: size[0], h: size[1] };
      this.widgets.push(w);
      this.rows = Math.min(MAX_ROWS, Math.max(this.rows, w.y + w.h));
      this.layout();
      this.items.querySelector(`[data-id="${w.id}"]`)?.classList.add('born');
      this.changed();
    }

    addMenu(anchor, want) {
      menu(anchor, [
        { header: 'Добавить виджет' },
        ...Object.entries(KINDS).map(([name, k]) => ({ label: k.title, icon: ICON[name], hint: `${k.w}×${k.h}`, onClick: () => this.add(name, want) })),
      ], { width: 250 });
    }

    widgetMenu(anchor, w, node) {
      const extra = KINDS[w.kind].settings?.(w, this.ctx(w, node)) || [];
      menu(anchor, [
        ...extra, ...(extra.length ? [{ sep: true }] : []),
        { label: 'Удалить виджет', danger: true, icon: ICON.close, onClick: () => {
          node.classList.add('dying');
          setTimeout(() => { this.widgets = this.widgets.filter((x) => x.id !== w.id); this.layout(); this.changed(); }, 180);
        } },
      ], { width: 220 });
    }

    // MARK: Перетаскивание

    cell() {
      const r = this.items.getBoundingClientRect();
      return { r, cw: (r.width - GAP * (COLS - 1)) / COLS + GAP, ch: ROW + GAP };
    }

    drag(e, w, node, mode) {
      if (!this.editing) return;
      e.preventDefault();
      const { cw, ch } = this.cell();
      const x0 = e.clientX, y0 = e.clientY, start = { ...w };
      const k = KINDS[w.kind];
      let next = { ...w };
      node.classList.add('dragging');
      this.el.classList.add('active');
      document.body.classList.add(mode === 'move' ? 'wp-moving' : 'wp-resizing');
      const move = (ev) => {
        const dx = Math.round((ev.clientX - x0) / cw), dy = Math.round((ev.clientY - y0) / ch);
        if (mode === 'move') {
          next = { ...start, x: Math.max(0, Math.min(COLS - start.w, start.x + dx)), y: Math.max(0, Math.min(MAX_ROWS - start.h, start.y + dy)) };
          node.style.transform = `translate(${ev.clientX - x0}px, ${ev.clientY - y0}px)`;
        } else {
          next = { ...start, w: Math.max(k.min[0], Math.min(COLS - start.x, start.w + dx)), h: Math.max(k.min[1], Math.min(MAX_ROWS - start.y, start.h + dy)) };
          node.style.width = `${next.w * cw - GAP}px`; node.style.height = `${next.h * ch - GAP}px`;
        }
        if (next.y + next.h > this.rows) { this.rows = next.y + next.h; this.layoutGrid(); }
        const bad = this.overlaps(next, w.id);
        this.ghost.style.gridColumn = `${next.x + 1} / span ${next.w}`;
        this.ghost.style.gridRow = `${next.y + 1} / span ${next.h}`;
        this.ghost.classList.toggle('bad', bad);
        this.ghost.classList.add('on');
      };
      const up = () => {
        window.removeEventListener('mousemove', move);
        window.removeEventListener('mouseup', up);
        document.body.classList.remove('wp-moving', 'wp-resizing');
        this.ghost.classList.remove('on', 'bad');
        this.el.classList.remove('active');
        if (!this.overlaps(next, w.id)) Object.assign(w, { x: next.x, y: next.y, w: next.w, h: next.h });
        this.layout();
        this.changed();
      };
      window.addEventListener('mousemove', move);
      window.addEventListener('mouseup', up);
    }

    /** Нижний край: высота сетки в рядах, не меньше занятого виджетами. */
    grow(e) {
      if (!this.editing) return;
      e.preventDefault();
      const y0 = e.clientY, start = this.rows;
      const need = Math.max(MIN_ROWS, ...this.widgets.map((w) => w.y + w.h));
      this.el.classList.add('active');
      document.body.classList.add('wp-growing');
      const move = (ev) => {
        const rows = Math.max(need, Math.min(MAX_ROWS, start + Math.round((ev.clientY - y0) / (ROW + GAP))));
        if (rows !== this.rows) { this.rows = rows; this.layoutGrid(); }
      };
      const up = () => {
        window.removeEventListener('mousemove', move);
        window.removeEventListener('mouseup', up);
        document.body.classList.remove('wp-growing');
        this.el.classList.remove('active');
        this.changed();
      };
      window.addEventListener('mousemove', move);
      window.addEventListener('mouseup', up);
    }

    changed() {
      clearTimeout(this.timer);
      this.timer = setTimeout(() => this.block?.dispatchChange(), 150);
    }

    save() {
      return { rows: this.rows, widgets: this.widgets.map((w) => ({ ...w })) };
    }

    validate() { return true; }

    destroy() { clearInterval(this.activityTimer); clearTimeout(this.timer); this.unsubscribe.forEach((u) => u()); this.observers.forEach((o) => o.disconnect()); }
  }

  window.SaturnPolygon = { Polygon, ICON, Folders };
})();
