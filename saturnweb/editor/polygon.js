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
    graph: ti('<circle cx="12" cy="11" r="2.6"/><circle cx="5" cy="5" r="1.8"/><circle cx="19.5" cy="6" r="1.8"/><circle cx="6" cy="19" r="1.8"/><circle cx="18" cy="18.5" r="1.8"/><path d="m6.4 6.4 3.6 3M17.8 7l-3.5 2.6M7.4 17.6l2.8-4.6M16.6 17.2l-2.8-4.2"/>'),
    digest: ti('<path d="M5 4h14v16H5z"/><path d="M8 8h8M8 12h8M8 16h5"/><path d="m16 2 2 2M20 2l-2 2"/>'),
    mail: ti('<rect x="3" y="5" width="18" height="14" rx="2"/><path d="m3 7 9 6 9-6"/>'),
    weather: ti('<path d="M8 17h9a4 4 0 0 0 .5-8A6 6 0 0 0 6 8a4.5 4.5 0 0 0 2 9Z"/><path d="M12 2v2M4.9 4.9l1.4 1.4M19.1 4.9l-1.4 1.4"/>'),
    edit: ti('<path d="M4 20h4L19 9l-4-4L4 16z"/><path d="m13.5 6.5 4 4"/>'),
    check: ti('<path d="m5 12.5 4.5 4.5L19 7.5"/>'),
    plus: ti('<path d="M12 5v14M5 12h14"/>'),
    close: ti('<path d="M6 6l12 12M18 6 6 18"/>'),
    more: '<svg viewBox="0 0 24 24" fill="currentColor"><circle cx="6" cy="12" r="1.7"/><circle cx="12" cy="12" r="1.7"/><circle cx="18" cy="12" r="1.7"/></svg>',
  };

  // MARK: - Данные для виджетов

  /** Папки (присылает Artifact): id, name, parent, space, project ('1' у проекта), pages — страниц внутри. */
  const Folders = {
    list: [], listeners: new Set(),
    set(list) { this.list = list || []; for (const fn of this.listeners) fn(); },
    onChange(fn) { this.listeners.add(fn); return () => this.listeners.delete(fn); },
    children(parent) { return this.list.filter((f) => f.parent === parent); },
  };

  /** Проект текущей страницы — задачи и прогресс по умолчанию берутся из него. */
  const currentProject = () => Pages.get(Pages.current)?.project || '';
  /** '*' — все проекты из всех доступных пространств; пусто — проект страницы (вне проекта — тоже все). */
  const ALL = '*';
  const projectOf = (w) => (w.project === ALL ? '' : w.project || currentProject());
  const projectTasks = (w) => {
    const p = projectOf(w);
    return Tasks.list.filter((t) => (p ? t.projectId === p : !!t.projectId));
  };
  const projectName = (w) => {
    const p = projectOf(w);
    if (!p) return 'Все проекты';
    return Folders.list.find((f) => f.id === p)?.name || Tasks.list.find((t) => t.projectId === p)?.project || '';
  };
  /** Виджеты, которые смотрят на проект: в настройках — выбор проекта из любого доступного пространства. */
  const PROJECT_KINDS = { activity: false, tasks: true, progress: true, deadlines: true, folders: false, graph: false };
  function projectChoices(w, pick) {
    const own = currentProject(), current = w.project || (PROJECT_KINDS[w.kind] && !own ? ALL : own);
    const projects = Folders.list.filter((f) => f.project === '1');
    const spaces = [...new Set(projects.map((f) => f.spaceName || ''))];
    return [
      { header: 'Проект' },
      ...(own ? [{ label: 'Проект этой страницы', checked: !w.project || w.project === own, onClick: () => pick('') }] : []),
      ...(PROJECT_KINDS[w.kind] ? [{ label: 'Все проекты', hint: 'из всех пространств', checked: current === ALL, onClick: () => pick(ALL) }] : []),
      ...spaces.flatMap((sp) => [
        ...(spaces.length > 1 || sp ? [{ header: sp || 'Пространство' }] : []),
        ...projects.filter((f) => (f.spaceName || '') === sp).sort((a, b) => a.name.localeCompare(b.name, 'ru'))
          .map((f) => ({ label: f.name, checked: current === f.id && f.id !== own, onClick: () => pick(f.id) })),
      ]),
      ...(!projects.length ? [{ label: 'Проектов пока нет', onClick: () => {} }] : []),
    ];
  }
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

  // MARK: - Smart Graph: записи проекта и связи между ними

  /** Ссылки из текста страниц (их присылает Artifact): { [pageId]: { pages: [id], tasks: [KEY] } }. */
  const graphCache = new Map();
  function graphLinks(ids) {
    const key = ids.slice().sort().join(',');
    let hit = graphCache.get(key);
    if (!hit || Date.now() - hit.at > 10000) {
      hit = { at: Date.now(), promise: Bridge.request({ type: 'graph', ids }).then((r) => (r && !r.error && r.links) || {}) };
      graphCache.set(key, hit);
    }
    return hit.promise;
  }

  const GRAPH_KIND = {
    project: { label: 'Проект', sign: '●' },
    folder: { label: 'Папка', sign: '■' },
    page: { label: 'Страница', sign: '○' },
    task: { label: 'Задача', sign: '▲' },
    external: { label: 'Из другого проекта', sign: '◌' },
  };
  const GRAPH_SECTIONS = [['folder', 'Папки'], ['page', 'Страницы'], ['task', 'Задачи'], ['external', 'Другие проекты'], ['project', 'Проект']];

  /** Узлы и рёбра: проект → папки → страницы (вложенность), страница → страница/задача (ссылки в тексте). */
  function graphModel(project, w, links) {
    const nodes = new Map(), edges = [], seen = new Set();
    const add = (id, kind, title, extra = {}) => { if (!nodes.has(id)) nodes.set(id, { id, kind, title: title || 'Без названия', ...extra }); return id; };
    const edge = (a, b, type) => {
      if (a === b || !nodes.has(a) || !nodes.has(b)) return;
      const k = a < b ? a + '|' + b : b + '|' + a;
      if (!seen.has(k)) { seen.add(k); edges.push({ a, b, type }); }
    };
    const root = Folders.list.find((f) => f.id === project);
    const rootId = add('f:' + project, 'project', root?.name || projectName(w) || 'Проект', { ref: project });
    const walk = (parent, depth) => {
      if (depth > 8) return;
      for (const f of Folders.children(parent)) {
        add('f:' + f.id, 'folder', f.name, { ref: f.id, sub: `${f.pages} ${plural(+f.pages, 'страница', 'страницы', 'страниц')}` });
        edge('f:' + parent, 'f:' + f.id, 'tree');
        walk(f.id, depth + 1);
      }
    };
    walk(project, 0);
    const pages = Pages.list.filter((p) => p.project === project).slice(0, 300);
    for (const p of pages) {
      add('p:' + p.id, 'page', Pages.title(p), { ref: p.id, icon: p.icon, sub: p.path });
      edge(nodes.has('f:' + p.folder) ? 'f:' + p.folder : rootId, 'p:' + p.id, 'tree');
    }
    const mode = w.tasks || 'linked';
    const taskNode = (t) => add('t:' + String(t.key).toUpperCase(), 'task', t.title, { ref: t.key, code: t.key, status: t.status, sub: `${t.key} · ${TASK_STATUS[t.status] || ''}` });
    if (mode === 'all') for (const t of projectTasks(w)) edge(rootId, taskNode(t), 'tree');
    for (const p of pages) {
      const out = links[p.id];
      if (!out) continue;
      for (const id of out.pages || []) {
        const target = Pages.get(id);
        if (!target || id === p.id) continue;
        if (target.project !== project) {
          if (w.external === false) continue;
          add('p:' + id, 'external', Pages.title(target), { ref: id, icon: target.icon, sub: target.path });
        }
        edge('p:' + p.id, 'p:' + id, 'ref');
      }
      if (mode === 'none') continue;
      for (const key of out.tasks || []) {
        const t = Tasks.get(key);
        if (t) edge('p:' + p.id, taskNode(t), 'ref');
      }
    }
    return { nodes, edges, rootId };
  }

  /** Силовая раскладка с фокусом: выбранная запись — в центре, дальние по связям тускнеют. */
  class GraphView {
    constructor(body, project) {
      this.body = body; this.project = project;
      this.nodes = new Map(); this.edges = []; this.alpha = 0; this.zoom = 1; this.pan = { x: 0, y: 0 };
      this.focus = ''; this.cardOpen = true; this.open = new Set(); this.expanded = new Set();
      body.innerHTML = `<div class="gv">
        <svg class="gv-svg"><g class="gv-view"><g class="gv-edges"></g><g class="gv-nodes"></g></g></svg>
        <aside class="gv-card"></aside>
        <div class="gv-tools">
          <button type="button" data-z="-1" title="Отдалить">−</button><button type="button" data-z="1" title="Приблизить">+</button>
          <button type="button" data-z="0" title="Свернуть всё и вернуться к проекту">${ICON.graph}</button>
        </div>
        <div class="gv-status" role="status"></div></div>`;
      this.el = body.firstElementChild;
      this.svg = this.el.querySelector('svg');
      this.view = this.el.querySelector('.gv-view');
      this.gEdges = this.el.querySelector('.gv-edges');
      this.gNodes = this.el.querySelector('.gv-nodes');
      this.card = this.el.querySelector('.gv-card');
      this.el.querySelector('.gv-tools').addEventListener('click', (e) => {
        const z = e.target.closest('button')?.dataset.z;
        if (z == null) return;
        if (+z) this.zoomBy(+z > 0 ? 1.25 : 0.8);
        else { this.fitted = false; this.expanded.clear(); this.focus = ''; this.setFocus(this.rootId); }
      });
      this.bindPointer();
      // Щипок и Ctrl+колесо — масштаб; обычная прокрутка остаётся странице.
      this.svg.addEventListener('wheel', (e) => { if (!e.ctrlKey) return; e.preventDefault(); this.zoomBy(Math.exp(-e.deltaY * 0.01)); }, { passive: false });
    }

    /** Размер поля; в широком виджете центр сдвинут влево на ширину карточки, чтобы выбранный узел не прятался под ней. */
    size() {
      const r = this.svg.getBoundingClientRect(), W = r.width || 600, H = r.height || 300;
      const card = this.card.offsetWidth && W >= 720 ? this.card.offsetWidth + 20 : 0;
      return { W, H, cx: (W - card) / 2 };
    }

    /** Масштаб, при котором весь граф помещается слева от карточки. */
    fit() {
      const { H, cx } = this.size();
      let mx = 1, my = 1;
      for (const p of this.nodes.values()) { mx = Math.max(mx, Math.abs(p.x) + 56); my = Math.max(my, Math.abs(p.y) + 36); }
      this.zoom = Math.max(0.35, Math.min(1.15, (cx - 8) / mx, (H / 2 - 8) / my));
      this.pan = { x: 0, y: 0 };
      this.fitted = true;
    }

    zoomBy(f) { this.zoom = Math.max(0.3, Math.min(3, this.zoom * f)); this.paint(); }

    /** Полная модель проекта; на экран попадает только раскрытая часть (applyView). */
    setModel(full, expandAll) {
      this.full = full;
      const parent = new Map(), children = new Map(), adj = new Map();
      for (const e of full.edges) {
        if (e.type === 'tree') { parent.set(e.b, e.a); (children.get(e.a) || children.set(e.a, []).get(e.a)).push(e.b); }
        (adj.get(e.a) || adj.set(e.a, []).get(e.a)).push(e.b);
        (adj.get(e.b) || adj.set(e.b, []).get(e.b)).push(e.a);
      }
      Object.assign(this, { parent, children, fullAdj: adj });
      // Сколько записей внутри — число на свёрнутой папке.
      const count = new Map(), walk = (id) => { let n = 0; for (const c of children.get(id) || []) n += 1 + walk(c); count.set(id, n); return n; };
      walk(full.rootId);
      this.count = count;
      this.expandAll = expandAll;
      if (!full.nodes.has(this.focus)) this.focus = full.rootId;
      this.applyView();
    }

    /** Раскрыть путь до записи: её папки становятся видны. */
    reveal(id) { for (let p = this.parent.get(id); p; p = this.parent.get(p)) this.expanded.add(p); }

    /**
     * Видимая часть: корень, содержимое раскрытых папок и прямые связи выбранной записи.
     * Ссылки из свёрнутых папок сводятся к самим папкам — одна линия, толще при большем числе ссылок.
     */
    applyView() {
      const { full, parent, children } = this;
      const open = (id) => id === full.rootId || this.expandAll || this.expanded.has(id);
      const visible = new Set([full.rootId]);
      const add = (id) => { for (const c of children.get(id) || []) { visible.add(c); if (open(c)) add(c); } };
      add(full.rootId);
      this.reveal(this.focus);
      for (let p = this.focus; p; p = parent.get(p)) { visible.add(p); add(p); }
      // Соседи выбранной записи по ссылкам — даже из свёрнутых папок (не больше 40).
      const near = (this.fullAdj.get(this.focus) || []).filter((id) => !visible.has(id)).slice(0, 40);
      near.forEach((id) => visible.add(id));
      const repOf = (id) => { let x = id; while (x && !visible.has(x)) x = parent.get(x); return x; };
      const nodes = new Map(), edges = [], agg = new Map();
      for (const id of visible) {
        const n = full.nodes.get(id);
        if (!n) continue;
        const kids = this.count.get(id) || 0, folded = (n.kind === 'folder') && kids > 0 && !open(id);
        nodes.set(id, { ...n, kids, folded });
      }
      for (const e of full.edges) {
        if (e.type === 'tree') { if (nodes.has(e.a) && nodes.has(e.b)) edges.push({ a: e.a, b: e.b, type: 'tree', w: 1 }); continue; }
        const a = repOf(e.a), b = repOf(e.b);
        if (!a || !b || a === b || !nodes.has(a) || !nodes.has(b)) continue;
        // Ссылка между папкой и её же содержимым ничего не добавляет к линии вложенности.
        if (parent.get(a) === b || parent.get(b) === a) { if (a === e.a && b === e.b) edges.push({ a, b, type: 'ref', w: 1 }); continue; }
        const k = a < b ? a + '|' + b : b + '|' + a;
        const x = agg.get(k);
        if (x) x.w++; else agg.set(k, { a, b, type: 'ref', w: 1, agg: a !== e.a || b !== e.b });
        if (x && (a !== e.a || b !== e.b)) x.agg = true;
      }
      edges.push(...agg.values());
      this.setData({ nodes, edges, rootId: full.rootId });
    }

    /** Новые данные с сохранением мест у уже знакомых узлов. */
    setData(model) {
      // Polygon перерисовывает виджеты при любой смене страниц и задач — одинаковый граф не трогаем.
      const sig = JSON.stringify([[...model.nodes.values()], model.edges]);
      if (sig === this.sig) return;
      this.sig = sig;
      const old = this.nodes, fresh = !old.size;
      this.rootId = model.rootId;
      this.nodes = new Map();
      const adj = new Map();
      for (const e of model.edges) {
        (adj.get(e.a) || adj.set(e.a, []).get(e.a)).push(e.b);
        (adj.get(e.b) || adj.set(e.b, []).get(e.b)).push(e.a);
      }
      this.adj = adj;
      // Порядок обхода от корня: новый узел появляется рядом с уже размещённым соседом.
      const order = [], seen = new Set([model.rootId]), queue = [model.rootId];
      while (queue.length) { const id = queue.shift(); order.push(id); for (const n of adj.get(id) || []) if (!seen.has(n)) { seen.add(n); queue.push(n); } }
      for (const id of model.nodes.keys()) if (!seen.has(id)) order.push(id);
      let changed = fresh;
      order.forEach((id, i) => {
        const data = model.nodes.get(id), prev = old.get(id);
        if (prev) { this.nodes.set(id, Object.assign(prev, data)); return; }
        changed = true;
        const near = (adj.get(id) || []).map((n) => this.nodes.get(n)).find(Boolean);
        const a = i * 2.39996, r = near ? 30 : 12 * Math.sqrt(i);
        this.nodes.set(id, { ...data, x: (near?.x || 0) + Math.cos(a) * r, y: (near?.y || 0) + Math.sin(a) * r, vx: 0, vy: 0 });
      });
      if (old.size !== this.nodes.size) changed = true;
      this.edges = model.edges.map((e) => ({ ...e, s: this.nodes.get(e.a), t: this.nodes.get(e.b) }));
      this.deg = new Map([...this.nodes.keys()].map((id) => [id, (adj.get(id) || []).length || 1]));
      if (!this.nodes.has(this.focus)) this.focus = model.rootId;
      this.build();
      if (fresh) { this.alpha = 1; for (let i = 0; i < 220; i++) this.tick(); }
      if (changed) this.heat(fresh ? 0.08 : 0.5);
      this.layoutHops();
      this.paint();
      this.renderCard();
    }

    build() {
      const shape = (n) => {
        if (n.kind === 'project') return '<circle class="gv-shape" r="7"/><circle class="gv-halo" r="11"/>';
        if (n.kind === 'folder' && n.folded) {
          const r = Math.min(13, 8 + Math.sqrt(n.kids) * 0.8);
          return `<rect class="gv-shape" x="${-r}" y="${-r}" width="${2 * r}" height="${2 * r}" rx="3"/><text class="gv-count" dy="3">${n.kids > 999 ? '999+' : n.kids}</text>`;
        }
        if (n.kind === 'folder') return '<rect class="gv-shape" x="-5.5" y="-5.5" width="11" height="11" rx="1.5"/>';
        if (n.kind === 'task') return '<path class="gv-shape" d="M0 -7 L6.4 4.6 L-6.4 4.6 Z"/>';
        return '<circle class="gv-shape" r="5.5"/>';
      };
      this.gEdges.innerHTML = this.edges.map((e, i) => `<line class="gv-edge ${e.type}${e.agg ? ' agg' : ''}" data-i="${i}"${e.w > 1 ? ` style="stroke-width:${(1 + Math.min(3.5, Math.log2(e.w))).toFixed(1)}px"` : ''}><title>${e.w > 1 ? `${e.w} ${plural(e.w, 'ссылка', 'ссылки', 'ссылок')}` : ''}</title></line>`).join('');
      this.gNodes.innerHTML = [...this.nodes.values()].map((n) => `
        <g class="gv-node k-${n.kind}${n.status === 'done' ? ' done' : ''}${n.folded ? ' folded' : ''}" data-id="${esc(n.id)}">
          <circle class="gv-hit" r="14"/>${shape(n)}
          <text class="gv-label" y="${n.kind === 'project' ? 24 : n.folded ? 26 : 19}">${esc(n.title.length > 34 ? n.title.slice(0, 33) + '…' : n.title)}</text>
          <text class="gv-sub" y="${n.kind === 'project' ? 36 : n.folded ? 38 : 31}">${esc(n.kind === 'task' ? n.code : n.folded ? 'Нажмите, чтобы раскрыть' : GRAPH_KIND[n.kind].label)}</text>
        </g>`).join('');
      this.lines = [...this.gEdges.children];
      this.groups = new Map([...this.gNodes.children].map((g) => [g.dataset.id, g]));
    }

    /** Расстояние по связям от выбранной записи — по нему затухают дальние узлы. */
    layoutHops() {
      const hops = new Map([[this.focus, 0]]), queue = [this.focus];
      while (queue.length) {
        const id = queue.shift();
        for (const n of this.adj.get(id) || []) if (!hops.has(n)) { hops.set(n, hops.get(id) + 1); queue.push(n); }
      }
      this.hops = hops;
      for (const [id, g] of this.groups) {
        const h = hops.has(id) ? hops.get(id) : 9;
        g.classList.toggle('focus', h === 0);
        g.classList.toggle('near', h === 1);
        g.classList.toggle('mid', h === 2);
        g.classList.toggle('far', h > 2);
      }
      this.edges.forEach((e, i) => {
        const h = Math.max(hops.get(e.a) ?? 9, hops.get(e.b) ?? 9);
        this.lines[i].classList.toggle('lit', e.agg ? e.a === this.focus || e.b === this.focus : h <= 1);
        this.lines[i].classList.toggle('far', h > 2);
      });
    }

    /** Клик по записи: она в центре; папка раскрывается, повторный клик по выбранной папке — сворачивает. */
    setFocus(id) {
      if (!this.full?.nodes.has(id)) return;
      const n = this.full.nodes.get(id);
      if (n.kind === 'folder' && !this.expandAll) {
        if (this.focus === id && this.expanded.has(id)) {
          const drop = (x) => { this.expanded.delete(x); for (const c of this.children.get(x) || []) drop(c); };
          drop(id);
        } else this.expanded.add(id);
      }
      if (n.kind === 'project' && this.focus === id && !this.expandAll) this.expanded.clear();
      this.focus = id;
      this.applyView();
      this.layoutHops();
      this.renderCard();
      this.heat(0.6);
    }

    heat(a) {
      this.alpha = Math.max(this.alpha, a);
      if (this.raf) return;
      const loop = () => {
        if (!this.el.isConnected) { this.raf = 0; return; }
        this.tick(); this.paint();
        const f = this.nodes.get(this.focus);
        this.raf = this.alpha > 0.004 || this.drag || (f && Math.hypot(f.x, f.y) > 0.5) ? requestAnimationFrame(loop) : 0;
      };
      this.raf = requestAnimationFrame(loop);
    }

    tick() {
      const list = [...this.nodes.values()], a = this.alpha, n = list.length;
      // Отталкивание (как manyBody в d3): до 400 узлов хватает прямого перебора пар.
      for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) {
        const p = list[i], q = list[j];
        let dx = q.x - p.x, dy = q.y - p.y, d2 = dx * dx + dy * dy;
        if (d2 > 160000) continue;
        if (d2 < 1) { dx = (Math.random() - 0.5); dy = (Math.random() - 0.5); d2 = 1; }
        const f = -260 * a / Math.max(d2, 64);
        p.vx += dx * f; p.vy += dy * f; q.vx -= dx * f; q.vy -= dy * f;
      }
      for (const e of this.edges) {
        if (e.agg) continue; // сводные связи папок раскладку не тянут — иначе всё слипается в клубок
        const { s, t } = e, ds = this.deg.get(e.a), dt = this.deg.get(e.b);
        const dx = t.x + t.vx - s.x - s.vx || 0.01, dy = t.y + t.vy - s.y - s.vy || 0.01, l = Math.sqrt(dx * dx + dy * dy);
        const k = (l - (e.type === 'ref' ? 120 : e.t.folded || e.s.folded ? 90 : 64)) / l * a / Math.min(ds, dt) * (e.type === 'ref' && e.w === 1 ? 1 : 0.6), bias = ds / (ds + dt);
        t.vx -= dx * k * bias; t.vy -= dy * k * bias; s.vx += dx * k * (1 - bias); s.vy += dy * k * (1 - bias);
      }
      // Выбранная запись плавно приезжает в центр вместе со всем графом — раскладка при этом не ломается.
      const f = this.drag ? null : this.nodes.get(this.focus), sx = f ? f.x * 0.12 : 0, sy = f ? f.y * 0.12 : 0;
      for (const p of list) {
        if (p === this.drag) { p.vx = p.vy = 0; continue; }
        p.vx -= p.x * 0.01 * a; p.vy -= p.y * 0.01 * a;
        p.vx *= 0.6; p.vy *= 0.6;
        p.x += p.vx - sx; p.y += p.vy - sy;
      }
      this.alpha += (0 - this.alpha) * 0.025;
    }

    paint() {
      if (!this.fitted && this.nodes.size && this.svg.clientWidth) this.fit();
      const { H, cx } = this.size();
      this.view.setAttribute('transform', `translate(${cx + this.pan.x} ${H / 2 + this.pan.y}) scale(${this.zoom})`);
      this.edges.forEach((e, i) => {
        const l = this.lines[i];
        l.setAttribute('x1', e.s.x.toFixed(1)); l.setAttribute('y1', e.s.y.toFixed(1));
        l.setAttribute('x2', e.t.x.toFixed(1)); l.setAttribute('y2', e.t.y.toFixed(1));
      });
      for (const [id, g] of this.groups) { const p = this.nodes.get(id); g.setAttribute('transform', `translate(${p.x.toFixed(1)} ${p.y.toFixed(1)})`); }
    }

    bindPointer() {
      let start = null;
      const point = (e) => {
        const { H, cx } = this.size(), r = this.svg.getBoundingClientRect();
        return { x: (e.clientX - r.left - cx - this.pan.x) / this.zoom, y: (e.clientY - r.top - H / 2 - this.pan.y) / this.zoom };
      };
      this.svg.addEventListener('pointerdown', (e) => {
        if (e.button !== 0) return;
        e.preventDefault();
        const g = e.target.closest('.gv-node');
        start = { x: e.clientX, y: e.clientY, pan: { ...this.pan }, node: g && this.nodes.get(g.dataset.id), moved: false };
        this.svg.setPointerCapture(e.pointerId);
      });
      this.svg.addEventListener('pointermove', (e) => {
        if (!start) {
          const g = e.target.closest('.gv-node');
          if (g?.dataset.id !== this.hover) {
            this.groups.get(this.hover)?.classList.remove('hover'); this.hover = g?.dataset.id; g?.classList.add('hover');
            this.edges.forEach((e, i) => this.lines[i].classList.toggle('hot', !!this.hover && (e.a === this.hover || e.b === this.hover)));
          }
          return;
        }
        if (!start.moved && Math.hypot(e.clientX - start.x, e.clientY - start.y) < 4) return;
        start.moved = true;
        this.el.classList.add('grabbing');
        if (start.node) {
          const p = point(e);
          this.drag = start.node; Object.assign(start.node, { x: p.x, y: p.y });
          this.heat(0.25);
        } else {
          this.pan = { x: start.pan.x + e.clientX - start.x, y: start.pan.y + e.clientY - start.y };
          this.paint();
        }
      });
      const end = () => {
        if (!start) return;
        if (!start.moved && start.node) this.setFocus(start.node.id);
        start = null; this.drag = null;
        this.el.classList.remove('grabbing');
      };
      this.svg.addEventListener('pointerup', end);
      this.svg.addEventListener('pointercancel', end);
      this.svg.addEventListener('dblclick', (e) => {
        const g = e.target.closest('.gv-node');
        if (g) this.openNode(this.nodes.get(g.dataset.id));
      });
    }

    openNode(n) {
      if (!n) return;
      if (n.kind === 'page' || n.kind === 'external') Bridge.openPage(n.ref);
      else if (n.kind === 'task') openTask(n.ref);
      else Bridge.post({ type: 'openFolder', id: n.ref });
    }

    /** Карточка выбранной записи: тип, название, соседи по группам — по ним можно идти дальше. */
    renderCard() {
      const n = this.full?.nodes.get(this.focus);
      if (!n) { this.card.innerHTML = ''; return; }
      const near = (this.fullAdj.get(n.id) || []).map((id) => this.full.nodes.get(id)).filter(Boolean);
      const groups = GRAPH_SECTIONS.map(([kind, label]) => [kind, label, near.filter((x) => x.kind === kind)]).filter((g) => g[2].length);
      const small = near.length <= 6;
      this.card.innerHTML = `
        <header><i class="gv-dot k-${n.kind}"></i><span>${esc(GRAPH_KIND[n.kind].label)}</span>
          <button type="button" class="gv-fold" title="${this.cardOpen ? 'Свернуть' : 'Развернуть'}">${this.cardOpen ? '−' : '+'}</button></header>
        ${this.cardOpen ? `
          <div class="gv-card-main"><b>${esc(n.title)}</b>${n.sub ? `<small>${esc(n.sub)}</small>` : ''}
            <button type="button" class="gv-open">${n.kind === 'task' ? 'Открыть задачу' : n.kind === 'page' || n.kind === 'external' ? 'Открыть страницу' : 'Открыть папку'}</button></div>
          ${groups.map(([kind, label, list]) => {
            const open = small || this.open.has(kind);
            return `<section class="${open ? 'open' : ''}"><button type="button" class="gv-sec" data-kind="${kind}"><i>${GRAPH_KIND[kind].sign}</i>${esc(label)}<em>${list.length}</em><span>${open ? '−' : '+'}</span></button>
              ${open ? `<ol>${list.slice(0, 40).map((x) => `<li><button type="button" data-id="${esc(x.id)}">${esc(x.title)}</button></li>`).join('')}</ol>` : ''}</section>`;
          }).join('') || '<p class="gv-none">Связей пока нет. Сошлитесь на эту запись со страницы проекта.</p>'}` : ''}`;
      this.card.querySelector('.gv-fold').onclick = () => { this.cardOpen = !this.cardOpen; this.renderCard(); };
      this.card.querySelector('.gv-open')?.addEventListener('click', () => this.openNode(n));
      this.card.querySelectorAll('.gv-sec').forEach((b) => b.addEventListener('click', () => {
        const k = b.dataset.kind; this.open.has(k) ? this.open.delete(k) : this.open.add(k); this.renderCard();
      }));
      this.card.querySelectorAll('[data-id]').forEach((b) => b.addEventListener('click', () => this.setFocus(b.dataset.id)));
    }

    status(text) { this.el.querySelector('.gv-status').textContent = text || ''; }
  }

  // MARK: - Дайджест

  // Карточки по макетам Figma: обзор дня крупным текстом с эмодзи, приглашение по центру с кнопкой,
  // почта — превью ящика и счётчик, уведомление — стопка карточек. Справа — вертикальные точки страниц.
  const DG_ICON = {
    go: ti('<path d="M9 9l5 12 1.8-5.2L21 14z"/><path d="M7.2 2.2 8 5.1M5.1 8 2.2 7.2M14 4.1 12 6.1M6.1 12l-2 2"/>'),
    mail: ti('<rect x="3" y="5" width="18" height="14" rx="3"/><path d="m4 7.5 8 5.5 8-5.5"/>'),
  };
  const NOTICE = {
    mention: ['Упоминание', 'упомянул(а) вас в'],
    reply: ['Ответ', 'ответил(а) вам в'],
    'task.assigned': ['Назначение', 'назначил(а) вам'],
    'task.status': ['Статус задачи', 'изменил(а) статус'],
  };
  const initials = (name) => String(name || '?').trim().split(/\s+/).slice(0, 2).map((x) => x[0] || '').join('').toUpperCase() || '?';
  const safePhoto = (url) => (/^(https:\/\/|data:image\/|\/v1\/f\/)/.test(String(url || '')) ? String(url) : '');
  const avatar = (name, photo, cls = '') => {
    const src = safePhoto(photo);
    return `<span class="dg-avatar ${cls}" data-initials="${esc(initials(name))}" aria-hidden="true">${src ? `<img src="${esc(src)}" alt="">` : `<i>${esc(initials(name))}</i>`}</span>`;
  };
  const DG_SLIDE_MS = 8000;
  const emoji = (e) => `<span class="dg-emoji" aria-hidden="true">${e}</span>`;

  class DigestView {
    constructor(body, ctx) {
      this.body = body;
      this.ctx = ctx;
      this.key = 'overview';
      this.data = null;
      this.serial = 0;
      this.hovered = false;
      body.innerHTML = '<div class="dg" role="group" aria-roledescription="карусель" aria-label="Дайджест"></div>';
      this.el = body.firstElementChild;
      this.el.addEventListener('mouseenter', () => { this.hovered = true; this.pause(); });
      this.el.addEventListener('mouseleave', () => { this.hovered = false; this.resume(); });
      this.el.addEventListener('keydown', (e) => {
        if (e.key === 'ArrowDown' || e.key === 'ArrowRight') { e.preventDefault(); this.show(this.index() + 1); }
        if (e.key === 'ArrowUp' || e.key === 'ArrowLeft') { e.preventDefault(); this.show(this.index() - 1); }
      });
      this.el.addEventListener('wheel', (e) => {
        // Как в стопке виджетов iOS: прокрутка листает карточки, но не чаще раза в 450 мс.
        if (Math.abs(e.deltaY) < 12 || this.cards().length < 2) return;
        e.preventDefault();
        if (Date.now() - (this.wheelAt || 0) < 450) return;
        this.wheelAt = Date.now();
        this.show(this.index() + (e.deltaY > 0 ? 1 : -1));
      }, { passive: false });
      this.loading = true;
      this.render(true);
      this.load(false);
      this.restart();
      this.refreshTimer = setInterval(() => this.load(false), 60000);
    }

    async load(force) {
      const serial = ++this.serial;
      const r = await Bridge.request({ type: 'digest', force: !!force }, 900000);
      if (serial !== this.serial || !this.el || !this.body.isConnected) return;
      this.loading = false;
      this.data = r && !r.error ? r : { mail: { kind: 'mail', status: 'error', summary: r?.error || 'Не удалось получить дайджест.', items: [] } };
      this.render(false);
    }

    /** Карточка определяется ключом, а не номером: после принятия приглашения стопка не «перескакивает». */
    cards() {
      const d = this.data || {};
      return [
        { kind: 'overview', key: 'overview' },
        ...(d.invitations || []).map((c) => ({ ...c, key: 'invitation:' + c.id })),
        // По карточке на ящик: подпись, логотип и письма — из одного и того же ящика.
        ...(d.mails || (d.mail ? [d.mail] : [])).map((c, n) => ({ ...c, key: n ? 'mail:' + (c.accountId || n) : 'mail' })),
        ...(d.notifications || []).map((c) => ({ ...c, key: 'notice:' + c.id })),
        ...(d.weather ? [{ ...d.weather, key: 'weather' }] : []),
      ];
    }

    index() { return Math.max(0, this.cards().findIndex((c) => c.key === this.key)); }

    show(i) {
      const cards = this.cards();
      const next = cards[(i + cards.length) % cards.length];
      if (next.key === this.key) return;
      this.dir = i < this.index() ? -1 : 1;
      this.key = next.key;
      this.render(true);
      this.restart();
    }

    /** Новый отсчёт показа карточки: таймер и заполнение активной точки идут вместе. */
    restart() {
      this.left = DG_SLIDE_MS;
      this.syncDot();
      this.resume();
    }

    /** Наведение останавливает отсчёт — и точка замирает на том же месте. */
    pause() {
      clearTimeout(this.slideTimer);
      if (this.startedAt) this.left = Math.max(0, this.left - (Date.now() - this.startedAt));
      this.startedAt = 0;
      this.syncDot();
    }

    resume() {
      clearTimeout(this.slideTimer);
      this.startedAt = 0;
      if (this.hovered || !this.el) { this.syncDot(); return; }
      this.startedAt = Date.now();
      this.syncDot();
      this.slideTimer = setTimeout(() => {
        if (!this.el) return;
        // Во фоне или пока внутри фокус карточка не меняется — отсчёт начинается заново.
        if (document.hidden || this.el.contains(document.activeElement) || this.cards().length < 2) this.restart();
        else this.show(this.index() + 1);
      }, this.left);
    }

    /** Заполнение активной точки: сколько уже прошло (отрицательная задержка) и идёт ли отсчёт. */
    syncDot() {
      const dot = this.el?.querySelector('.dg-dot.on');
      if (!dot) return;
      const elapsed = DG_SLIDE_MS - (this.left ?? DG_SLIDE_MS) + (this.startedAt ? Date.now() - this.startedAt : 0);
      dot.style.setProperty('--dg-elapsed', `-${Math.min(elapsed, DG_SLIDE_MS)}ms`);
      dot.style.setProperty('--dg-slide', `${DG_SLIDE_MS}ms`);
      dot.classList.toggle('paused', !this.startedAt);
      // Перезапуск анимации с нужного места.
      dot.classList.remove('run');
      void dot.offsetWidth;
      dot.classList.add('run');
    }

    /** Открытые задачи, назначенные на текущего пользователя, — а не все задачи пространства. */
    myTasks() {
      const me = window.SaturnDigestUser || {};
      const open = (t) => (typeof t.open === 'boolean' ? t.open : !['done', 'failed', 'rejected'].includes(t.status));
      const mine = (t) => (me.id && t.assigneeId ? t.assigneeId === me.id : !!me.name && t.assignee === me.name);
      return Tasks.list.filter((t) => open(t) && mine(t));
    }

    overview() {
      const h = new Date().getHours();
      const greeting = h >= 5 && h < 12 ? 'Доброе утро' : h >= 12 && h < 18 ? 'Добрый день' : h >= 18 && h < 23 ? 'Добрый вечер' : 'Доброй ночи';
      const me = window.SaturnDigestUser || {};
      const name = String(me.name || '').trim().split(/\s+/)[0];
      const tasks = this.myTasks().length;
      const mails = this.data?.mails || (this.data?.mail ? [this.data.mail] : []);
      const unread = mails.reduce((sum, m) => sum + (m.unread ?? +(m.metric || 0)), 0);
      const hasMail = mails.some((m) => m.connected !== false);
      return `<div class="dg-text dg-overview">
        <p><span class="dg-dim">${esc(greeting)}${name ? ',' : '!'}</span>${name ? ` ${avatar(name, me.photo, 'inline')} <b>${esc(name)}.</b>` : ''}</p>
        <p><span class="dg-dim">У вас</span> ${emoji('✅')} <b>${tasks} ${plural(tasks, 'задача', 'задачи', 'задач')}</b>${hasMail ? ' <span class="dg-dim">и</span>' : '<span class="dg-dim">.</span>'}</p>
        ${hasMail ? `<p>${emoji('📧')} <b>${unread} ${plural(unread, 'новое письмо', 'новых письма', 'новых писем')}</b> <span class="dg-dim">за</span> <b>сегодня.</b></p>` : ''}
        <p class="dg-dim">Хорошего дня!</p>
      </div>`;
    }

    /** Значок ящика — логотип его почтового сервиса из «Приложений»; без логотипа — нейтральный конверт. */
    mailIcon(card) {
      const logo = card.logo;
      if (!logo?.url) return `<span class="dg-inbox-icon plain" aria-hidden="true">${DG_ICON.mail}</span>`;
      const url = esc(logo.url);
      const mark = logo.tint
        ? `<i style="background:${esc(logo.tint)};-webkit-mask:url('${url}') center/contain no-repeat;mask:url('${url}') center/contain no-repeat"></i>`
        : `<img src="${url}" alt="">`;
      return `<span class="dg-inbox-icon logo" title="${esc(logo.title || '')}" aria-hidden="true">${mark}</span>`;
    }

    mail(card) {
      const items = (card.items || []).slice(0, 3);
      const unread = card.unread ?? +(card.metric || 0);
      const connected = card.connected !== false;
      const badge = unread > 99 ? '99+' : String(unread);
      const ok = card.status === 'ok' || card.status === 'empty';
      return `<div class="dg-mail-layout">
        <div class="dg-inbox ${items.length >= 3 ? 'more' : ''}">
          <div class="dg-inbox-head">${this.mailIcon(card)}
            ${card.account ? `<span class="dg-chip">${esc(card.account)}</span>` : `<span class="dg-chip">${connected ? 'Входящие' : 'Почта'}</span>`}
            ${unread ? `<em class="dg-badge" aria-label="${unread} непрочитанных">${badge}</em>` : ''}</div>
          ${items.map((m) => `<div class="dg-letter ${m.seen ? '' : 'unread'}"><div class="dg-letter-top"><b>${esc(m.from || 'Без отправителя')}</b><time>${esc(m.time || '')}</time></div>
            <strong>${esc(m.subject || 'Без темы')}</strong>${m.snippet ? `<p>${esc(m.snippet)}</p>` : ''}</div>`).join('')
            || `<div class="dg-letter-empty">${connected ? 'Сегодня писем нет' : 'Ящик не подключён'}</div>`}
        </div>
        <div class="dg-mail-main">
          ${connected
            ? `<h3 class="dg-text"><span class="dg-dim">У вас</span> <b>${unread}</b><br><b>${plural(unread, 'непрочитанное', 'непрочитанных', 'непрочитанных')}</b> ${emoji(unread ? '📬' : '📪')}</h3>`
            : `<h3 class="dg-text"><span class="dg-dim">Почта</span><br><b>не подключена</b> ${emoji('📭')}</h3>`}
          ${card.summary && (card.status === 'ok' || !ok) ? `<p class="dg-summary ${card.status === 'ok' ? '' : 'muted'}">${esc(card.summary)}</p>` : ''}
          <button type="button" class="dg-cta dg-open-mail">${connected ? 'Смотреть' : 'Подключить'}</button>
        </div>
      </div>`;
    }

    invitation(card) {
      const target = card.projects?.[0] || card.target || 'Пространство';
      return `<div class="dg-text dg-invitation">
        <p>${avatar(card.actor, '', 'inline')} <b>${esc(card.actor || 'Участник')}</b></p>
        <p class="dg-dim">приглашает в ${card.projects?.length ? 'проект' : 'пространство'}</p>
        <p><b>“${esc(target)}”</b>${card.icon ? `<span class="dg-space-icon" aria-hidden="true"><i>${esc(card.icon)}</i></span>` : ''}</p>
        <button type="button" class="dg-cta dg-accept-invite">Принять</button>
      </div>`;
    }

    noticeCard(card, cls = '') {
      const [label, action] = NOTICE[card.kind] || NOTICE.mention;
      return `<article class="dg-notice ${cls}" ${cls ? 'aria-hidden="true"' : ''}>
        <div class="dg-notice-main">${avatar(card.actor, card.photo, 'lg')}
          <div class="dg-notice-text"><small>${esc(label)}${card.at ? ` · ${esc(card.at)}` : ''}</small>
            <h3><b>${esc(card.actor || 'Участник')}</b> <span class="dg-dim">${action}</span> <b>${esc(card.taskKey || card.title || 'обсуждении')}</b></h3>
            ${card.preview && !cls ? `<p>${esc(card.preview)}</p>` : ''}</div></div>
        ${cls ? '' : `<div class="dg-notice-foot"><button type="button" class="dg-link dg-mark-read">Отметить как прочитанное</button>
          <button type="button" class="dg-go dg-open-notice">${DG_ICON.go}Перейти</button></div>`}
      </article>`;
    }

    notification(card) {
      const list = this.data?.notifications || [];
      const i = list.findIndex((n) => n.id === card.id);
      // Соседние уведомления выглядывают сверху и снизу размытыми — как стопка в Центре уведомлений.
      return `<div class="dg-notices"><div class="dg-notice-stack">
        ${i > 0 ? this.noticeCard(list[i - 1], 'peek top') : ''}
        ${this.noticeCard(card)}
        ${i >= 0 && i < list.length - 1 ? this.noticeCard(list[i + 1], 'peek bottom') : ''}
      </div></div>`;
    }

    weather(card) {
      return `<div class="dg-text dg-weather">
        <p><span class="dg-dim">Сейчас</span> <b>${esc(card.metric || '—')}</b> ${emoji('🌤️')}</p>
        ${card.meta ? `<p><span class="dg-dim">в</span> <b>${esc(card.meta)}</b></p>` : ''}
        <p class="dg-summary ${card.status === 'ok' ? '' : 'muted'}">${esc(card.summary || '')}</p>
        ${window.SaturnNativeDigest ? '<button type="button" class="dg-cta secondary dg-pick-city">Выбрать город</button>' : ''}
      </div>`;
    }

    skeleton() {
      return '<div class="dg-text dg-loading" role="status" aria-label="Собираю дайджест"><i></i><i></i><i></i></div>';
    }

    /** animate — только при смене карточки; фоновое обновление данных не дёргает слайд. */
    render(animate = false) {
      if (!this.el) return;
      const cards = this.cards();
      if (!cards.some((c) => c.key === this.key)) this.key = 'overview';
      const i = this.index(), card = cards[i];
      let content;
      if (this.loading) content = this.skeleton();
      else if (card.kind === 'overview') content = this.overview();
      else if (card.kind === 'mail') content = this.mail(card);
      else if (card.kind === 'invitation') content = this.invitation(card);
      else if (card.kind === 'weather') content = this.weather(card);
      else content = this.notification(card);
      const kind = card.key.startsWith('notice:') ? 'notice' : card.kind;
      this.el.innerHTML = `<section class="dg-slide dg-kind-${esc(kind)} ${animate ? (this.dir < 0 ? 'dg-enter-up' : 'dg-enter') : ''}" aria-live="polite">${content}</section>
        ${cards.length > 1 ? `<div class="dg-dots" role="tablist" aria-label="Карточки дайджеста">${cards.map((c, n) => `<button type="button" role="tab" class="dg-dot ${n === i ? 'on' : ''}" data-page="${n}" aria-label="${n + 1} из ${cards.length}" aria-selected="${n === i}"></button>`).join('')}</div>` : ''}`;
      this.dir = 1;
      this.syncDot();
      this.el.querySelectorAll('.dg-avatar img').forEach((img) => { img.onerror = () => { const a = img.parentElement, i = document.createElement('i'); i.textContent = a.dataset.initials || ''; img.replaceWith(i); }; });
      this.el.querySelectorAll('[data-page]').forEach((b) => b.addEventListener('click', () => this.show(+b.dataset.page)));
      this.el.querySelector('.dg-open-mail')?.addEventListener('click', () => Bridge.post({ type: 'openMail' }));
      this.el.querySelector('.dg-pick-city')?.addEventListener('click', () => Bridge.post({ type: 'pickDigestCity' }));
      this.el.querySelector('.dg-accept-invite')?.addEventListener('click', (e) => {
        e.currentTarget.disabled = true;
        e.currentTarget.textContent = 'Принимаю…';
        Bridge.post({ type: 'digestAction', action: 'acceptInvite', id: card.id });
        this.reloadSoon();
      });
      const { key, ...notice } = card;
      this.el.querySelector('.dg-open-notice')?.addEventListener('click', () => {
        Bridge.post({ type: 'digestAction', action: 'openNotification', ...notice });
        this.dismiss(card);
      });
      this.el.querySelector('.dg-mark-read')?.addEventListener('click', () => {
        Bridge.post({ type: 'digestAction', action: 'markRead', id: card.id });
        this.dismiss(card);
      });
    }

    /** Прочитанное уведомление сразу уходит из стопки, затем данные перечитываются с сервера. */
    dismiss(card) {
      if (this.data?.notifications) {
        const list = this.data.notifications, at = list.findIndex((n) => n.id === card.id);
        this.data.notifications = list.filter((n) => n.id !== card.id);
        const next = this.data.notifications[Math.min(at, this.data.notifications.length - 1)];
        this.key = next ? 'notice:' + next.id : 'overview';
        this.render(true);
      }
      this.reloadSoon();
    }

    /** После действия карточка должна исчезнуть — перечитываем данные, когда сервер ответит. */
    reloadSoon() {
      clearTimeout(this.reloadTimer);
      this.reloadTimer = setTimeout(() => this.load(false), 1500);
    }

    destroy() {
      ++this.serial;
      clearTimeout(this.slideTimer);
      clearInterval(this.refreshTimer);
      clearTimeout(this.reloadTimer);
      this.el = null;
    }
  }

  // MARK: - Виды виджетов

  /** w, h — размер по умолчанию в клетках; min — наименьший. render(body, w, ctx) рисует содержимое. */
  const KINDS = {
    digest: {
      title: 'Дайджест', desc: 'Ваш день, задачи, почта и уведомления с саммари ИИ', w: 12, h: 5, min: [7, 4],
      render(body, w, ctx) {
        if (!body.digest) body.digest = new DigestView(body, ctx);
        else { body.digest.ctx = ctx; body.digest.render(false); }
      },
      settings(w, ctx) {
        return [
          { label: 'Обновить дайджест', onClick: () => ctx.el.querySelector('.wg-body')?.digest?.load(true) },
          ...(window.SaturnNativeDigest ? [{ label: 'Выбрать город', onClick: () => Bridge.post({ type: 'pickDigestCity' }) }] : []),
        ];
      },
    },
    activity: {
      title: 'Лента активности', desc: 'События только этого проекта: страницы, комментарии и задачи', w: 12, h: 6, min: [4, 3],
      render(body, w) {
        const project = projectOf(w);
        if (!project) { body.innerHTML = '<div class="wg-empty">Выберите проект в настройках виджета (⋯)</div>'; return; }
        if (body.dataset.project !== project) { body.innerHTML = ''; body.dataset.project = project; }
        const token = body.activityToken = {};
        if (!body.childElementCount) body.innerHTML = '<div class="wg-empty" role="status">Загружаем события…</div>';
        activityFor(project, w).then(events => {
          if (body.activityToken !== token || !body.isConnected || projectOf(w) !== project) return;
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
    custom: {
      title: 'Пользовательская схема', desc: 'Свои данные, фильтры и вид — счётчик, таблица, график', w: 6, h: 4, min: [3, 2],
      render(body, w, ctx) {
        if (w.config && window.SaturnCustomWidgets) {
          window.SaturnCustomWidgets.render(body, w);
        } else {
          body.innerHTML = `<button type="button" class="wg-pick">${ctx.readOnly ? 'Виджет не настроен' : 'Настроить виджет…'}</button>`;
          if (!ctx.readOnly) body.querySelector('button').onclick = () => ctx.configure();
        }
      },
      settings: (w, ctx) => [{ label: 'Настроить виджет…', onClick: () => ctx.configure() }],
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
      title: 'Страница', desc: 'Карточка со ссылкой на страницу Artifact', w: 4, h: 2, min: [2, 2],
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
        const project = projectOf(w);
        if (!project) { body.innerHTML = '<div class="wg-empty">Выберите проект в настройках виджета (⋯)</div>'; return; }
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
    graph: {
      group: 'Smart Graph',
      title: 'Graph View', desc: 'Записи проекта и связи между ними', w: 12, h: 6, min: [4, 3],
      render(body, w, ctx) {
        const project = projectOf(w);
        if (!project) { body.gv = null; body.innerHTML = '<div class="wg-empty">Выберите проект в настройках виджета (⋯)</div>'; return; }
        if (!body.gv || body.gv.project !== project || !body.contains(body.gv.el)) body.gv = new GraphView(body, project);
        const gv = body.gv;
        ctx.observe(gv.svg, () => gv.paint());
        const ids = Pages.list.filter((p) => p.project === project).slice(0, 300).map((p) => p.id);
        const links = graphLinks(ids);
        const apply = (l) => { if (body.gv === gv) { gv.links = l; gv.setModel(graphModel(project, w, l), w.expand === true); gv.status(''); } };
        if (gv.links) apply(gv.links);
        else {
          gv.status('Загружаем связи…');
          // Связи обычно приходят сразу; если нет — сначала показываем структуру проекта.
          const wait = setTimeout(() => { if (!gv.nodes.size) gv.setModel(graphModel(project, w, {}), w.expand === true); }, 500);
          links.then((l) => { clearTimeout(wait); apply(l); });
          return;
        }
        links.then(apply);
      },
      settings(w, ctx) {
        const change = (fn) => { fn(); ctx.rerender(); ctx.changed(); };
        const mode = w.tasks || 'linked';
        return [
          { header: 'Задачи на графе' },
          ...[['linked', 'Упомянутые на страницах'], ['all', 'Все задачи проекта'], ['none', 'Без задач']].map(([m, label]) => ({
            label, checked: mode === m, onClick: () => change(() => { w.tasks = m; }),
          })),
          { sep: true },
          { label: 'Ссылки на другие проекты', checked: w.external !== false, onClick: () => change(() => { w.external = w.external === false; }) },
          { label: 'Раскрыть все папки', checked: w.expand === true, onClick: () => change(() => { w.expand = w.expand !== true; }) },
        ];
      },
    },
  };

  /** Заголовок виджета: у своей схемы — её собственное название («Задачи», «SQL»), а не название вида. */
  const titleOf = (w) => (w.kind === 'custom' && w.config && window.SaturnCustomWidgets?.title?.(w)) || KINDS[w.kind].title;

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
      // В режиме раскладки клики по содержимому не проходят, в том числе через Shadow DOM кастомных виджетов.
      for (const t of ['click', 'mousedown', 'mouseup', 'pointerdown', 'pointerup', 'keydown', 'input', 'change']) {
        el.addEventListener(t, (e) => {
          if (!this.editing) return;
          const inside = e.composedPath().some((node) => node instanceof Element && node.classList.contains('wg-body'));
          if (inside) { e.preventDefault(); e.stopImmediatePropagation(); }
        }, true);
      }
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
      if (this.editing) this.rows = Math.max(MIN_ROWS, ...this.widgets.map((w) => w.y + w.h));
      this.el.classList.toggle('editing', this.editing);
      const t = this.el.querySelector('.wp-toggle');
      if (t) t.innerHTML = this.editing ? `${ICON.check}Готово` : `${ICON.edit}Изменить`;
      this.items.querySelectorAll('.wg-body').forEach((body) => { body.inert = this.editing; });
      this.layoutGrid();
    }

    rendered() { if (this.fresh) setTimeout(() => this.el?.classList.remove('fresh'), 1400); }

    // MARK: Сетка и раскладка

    layout() {
      this.layoutGrid();
      this.observers.forEach((o) => o.disconnect());
      this.observers = [];
      this.items.querySelectorAll('.wg-k-custom .wg-body').forEach(body => window.SaturnCustomWidgets?.dispose(body));
      this.items.querySelectorAll('.wg-body').forEach((b) => b.digest?.destroy());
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
        configure: () => window.SaturnCustomWidgets?.edit(w, (config) => {
          if (this.readOnly || !this.el.isConnected || !this.widgets.includes(w)) return;
          w.config = config;
          const current = this.items.querySelector(`[data-id="${w.id}"]`);
          if (current) this.ctx(w, current).rerender();
          this.changed();
        }),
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
        rerender: () => {
          const body = node.querySelector('.wg-body');
          KINDS[w.kind].render(body, w, this.ctx(w, node));
          node.dataset.color = w.color || '';
          const title = node.querySelector('.wg-title');
          if (title) title.textContent = titleOf(w);
        },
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
      const shown = projectOf(w);
      const sub = !(w.kind in PROJECT_KINDS) ? '' : !shown ? (PROJECT_KINDS[w.kind] ? 'Все проекты' : '') : shown !== currentProject() ? projectName(w) : '';
      node.innerHTML = `
        <div class="wg-head">
          <span class="wg-ic">${ICON[w.kind] || ICON.metric}</span><span class="wg-title">${esc(titleOf(w))}</span>${sub ? `<small>${esc(sub)}</small>` : ''}
          ${this.readOnly ? '' : `<button type="button" class="wg-btn wg-more" title="Настройки">${ICON.more}</button>`}
        </div>
        <div class="wg-body"></div>
        ${this.readOnly ? '' : '<div class="wg-resize" title="Потяните, чтобы изменить размер"></div>'}`;
      kind.render(node.querySelector('.wg-body'), w, this.ctx(w, node));
      node.querySelector('.wg-body').inert = this.editing;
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

    add(kindName, want, config) {
      if (kindName === 'custom' && !config) {
        window.SaturnCustomWidgets?.edit(null, cfg => { if (this.el.isConnected && !this.readOnly) this.add(kindName, want, cfg); });
        return;
      }
      const k = KINDS[kindName];
      const s = this.spot(k.w, k.h, want) || this.spot(k.min[0], k.min[1], want);
      if (!s) return;
      const size = this.spot(k.w, k.h, want) ? [k.w, k.h] : k.min;
      const w = { id: uid(), kind: kindName, x: s.x, y: s.y, w: size[0], h: size[1] };
      if (config) w.config = config;
      this.widgets.push(w);
      this.rows = Math.min(MAX_ROWS, Math.max(this.rows, w.y + w.h));
      this.layout();
      this.items.querySelector(`[data-id="${w.id}"]`)?.classList.add('born');
      this.changed();
    }

    addMenu(anchor, want) {
      // Обычные виджеты, затем отдельные типы (Smart Graph) — каждый своей группой.
      const item = ([name, k]) => ({ label: k.title, icon: ICON[name], hint: `${k.w}×${k.h}`, onClick: () => this.add(name, want) });
      const kinds = Object.entries(KINDS).filter(([name]) => name !== 'custom' || window.SaturnCustomWidgets), groups = [...new Set(kinds.map(([, k]) => k.group).filter(Boolean))];
      menu(anchor, [
        { header: 'Добавить виджет' },
        ...kinds.filter(([, k]) => !k.group).map(item),
        ...groups.flatMap((g) => [{ sep: true }, { header: g }, ...kinds.filter(([, k]) => k.group === g).map(item)]),
      ], { width: 250 });
    }

    widgetMenu(anchor, w, node) {
      const own = KINDS[w.kind].settings?.(w, this.ctx(w, node)) || [];
      // Проект можно взять из любого пространства, к которому есть доступ: на «Обзоре» — следить за задачами всех проектов.
      const extra = w.kind in PROJECT_KINDS ? [...projectChoices(w, (id) => { if (id) w.project = id; else delete w.project; this.layout(); this.changed(); }), ...(own.length ? [{ sep: true }, ...own] : [])] : own;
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

    destroy() {
      this.items?.querySelectorAll('.wg-k-custom .wg-body').forEach(body => window.SaturnCustomWidgets?.dispose(body));
      this.items?.querySelectorAll('.wg-body').forEach((b) => b.digest?.destroy());
      clearInterval(this.activityTimer); clearTimeout(this.timer); this.unsubscribe.forEach((u) => u()); this.observers.forEach((o) => o.disconnect());
    }
  }

  window.SaturnPolygon = { Polygon, ICON, Folders };
})();
