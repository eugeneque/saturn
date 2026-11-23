'use strict';
(function () {
  const api = window.saturnOverlay;
  const $ = (id) => document.getElementById(id);
  const shell = $('shell'), body = $('body'), label = $('label'), mini = $('mini');
  const mascot = window.SaturnMascot.create($('mascot'));
  const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const clock = (sec) => { sec = Math.max(0, Math.floor(sec)); const h = Math.floor(sec / 3600), m = Math.floor(sec / 60) % 60, s = sec % 60; return (h ? h + ':' + String(m).padStart(2, '0') : m) + ':' + String(s).padStart(2, '0'); };
  const SOURCES = { claude: ['Claude Code', '#fa946b'], codex: ['Codex', '#59e6bf'] };

  let S = null, hover = false, leaveTimer = 0, peekUntil = 0, dismissed = '', lastKey = '', lastLayout = '', lastHeight = 0;

  api.onState((s) => { S = s; render(); });
  api.onCursor((c) => mascot.look(c.x, c.y));
  document.addEventListener('mouseenter', () => { hover = true; clearTimeout(leaveTimer); render(); });
  document.addEventListener('mouseleave', () => { clearTimeout(leaveTimer); leaveTimer = setTimeout(() => { hover = false; render(); }, 350); });
  $('mascot').addEventListener('click', () => { mascot.poke(); api.action('poke'); });
  document.addEventListener('click', (e) => {
    const b = e.target.closest('[data-act]');
    if (!b) return;
    if (b.dataset.act === 'dismiss') { dismissed = S?.meeting?.id || ''; peekUntil = 0; render(); return; }
    api.action(b.dataset.act, b.dataset.arg);
  });

  function layoutFor() {
    if (!S) return 'pill';
    const recording = S.rec?.phase === 'recording';
    const meetingOffer = S.meeting && !recording && dismissed !== S.meeting.id;
    if (hover || Date.now() < peekUntil) return 'full';
    if (recording || S.activity?.busy || S.media?.playing || meetingOffer || S.update) return 'wide';
    return 'pill';
  }

  function moodOf() {
    const a = S?.activity;
    if (!a) return 'idle';
    if (a.busy || a.mood === 'happy' || a.mood === 'sleeping') return a.mood;
    if (S.media?.playing) return S.media.kind === 'video' ? 'watching' : 'vibing';
    return a.mood;
  }

  function fullHTML() {
    const a = S.activity, parts = [];
    const mood = moodOf();
    const line = mood === 'vibing' ? 'Качаюсь под музыку' : mood === 'watching' ? 'Смотрю вместе с тобой' : a.line;
    parts.push(`<div class="mood">${esc(line)}</div>`);
    if (a.busy && a.task) {
      const [name, color] = SOURCES[a.source] || ['Агент', '#ff85dc'];
      parts.push(`<div class="card" style="--c:${color}"><span class="comet"></span><h4>${esc(name)} · <span data-timer="${a.taskStarted}">${clock((Date.now() - a.taskStarted) / 1000)}</span></h4>
        <div class="task">${esc(a.task)}</div><div class="sub">${esc(a.step)}${a.toolCount ? ` · шагов: ${a.toolCount}` : ''}</div></div>`);
    }
    if (S.meeting && S.rec?.phase !== 'recording' && S.rec?.phase !== 'processing') {
      parts.push(`<div class="card"><h4>Встреча</h4><div class="task">Идёт звонок · ${esc(S.meeting.title)}</div><div class="sub">Записать и расшифровать? Запись появится страницей в разделе «Встречи».</div>
        <div class="actions" style="margin-top:8px"><button class="primary" data-act="record">Записать</button><button class="ghost" data-act="dismiss">Не сейчас</button></div></div>`);
    }
    if (S.rec?.phase === 'recording') {
      parts.push(`<div class="card"><h4>Запись встречи</h4><div class="row"><div class="grow task"><span class="rec"></span><span data-timer="${S.rec.started}">${clock((Date.now() - S.rec.started) / 1000)}</span></div><button class="danger" data-act="stop">Стоп</button></div></div>`);
    } else if (S.rec?.phase === 'processing') {
      parts.push(`<div class="card"><h4>Запись встречи</h4><div class="task">${esc(S.rec.note || 'Расшифровываю…')}</div></div>`);
    }
    if (S.media) {
      const m = S.media, pct = m.duration ? Math.min(100, (m.position / m.duration) * 100) : 0;
      parts.push(`<div class="card"><div class="player"><div class="cover" style="${m.cover ? `background-image:url('${esc(m.cover)}')` : ''}"></div>
        <div class="meta"><div class="t">${esc(m.title)}</div><div class="sub">${esc(m.artist || m.source)}${m.artist ? ' · ' + esc(m.source) : ''}</div>
        <div class="bar"><i style="width:${pct}%"></i></div></div>
        <div class="ctrl"><button class="icon" data-act="media" data-arg="previous">⏮</button><button class="icon" data-act="media" data-arg="toggle">${m.playing ? '⏸' : '▶'}</button><button class="icon" data-act="media" data-arg="next">⏭</button></div></div></div>`);
    }
    if (S.update) parts.push(`<div class="card"><h4>Обновление</h4><div class="row"><div class="grow">Доступна Artifact ${esc(S.update)}</div><button class="primary" data-act="update">Обновить</button></div></div>`);
    parts.push(`<div class="actions"><button data-act="open">Открыть Artifact</button><button data-act="newPage">Новая страница</button></div>`);
    return parts.join('');
  }

  function labelFor() {
    const a = S.activity;
    if (S.rec?.phase === 'recording') return `<span class="rec"></span>Запись встречи`;
    if (a?.busy && a.task) return esc(a.step || a.line);
    if (S.meeting && dismissed !== S.meeting.id) return `Звонок · ${esc(S.meeting.title)} — записать?`;
    if (S.media?.playing) return esc(S.media.title);
    if (S.update) return `Доступно обновление ${esc(S.update)}`;
    return esc(a?.line || '');
  }

  function render() {
    if (!S) return;
    const layout = layoutFor();
    const mood = moodOf();
    mascot.mood = mood;
    mascot.setColors(S.colors.planet, S.colors.ring);
    document.documentElement.style.setProperty('--accent', S.accent);
    const key = JSON.stringify([layout, mood, S.activity.step, S.activity.task, S.activity.toolCount, S.rec, S.meeting, dismissed, S.update,
      S.media && [S.media.title, S.media.artist, S.media.playing, S.media.cover && S.media.cover.length, Math.floor((S.media.position || 0) / 5)]]);
    if (key !== lastKey) {
      lastKey = key;
      shell.dataset.layout = layout;
      label.innerHTML = layout === 'wide' ? labelFor() : '';
      mini.innerHTML = layout === 'wide' && S.media?.cover && S.media.playing ? `<img src="${esc(S.media.cover)}" alt=""><span class="eq"><i></i><i></i><i></i></span>` : '';
      if (layout === 'full') body.innerHTML = fullHTML();
    }
    if (S.meeting && dismissed !== S.meeting.id && S.rec?.phase === 'idle' && !render.seen?.has(S.meeting.id)) {
      (render.seen ||= new Set()).add(S.meeting.id);
      peekUntil = Date.now() + 9000;
      setTimeout(render, 9100);
      return render();
    }
    const height = layout === 'full' ? Math.min(460, Math.max(120, body.scrollHeight + 38 + 18)) : 38;
    if (layout !== lastLayout || Math.abs(height - lastHeight) > 1) { lastLayout = layout; lastHeight = height; api.layout(layout, height); }
  }

  setInterval(() => {
    document.querySelectorAll('[data-timer]').forEach((n) => { n.textContent = clock((Date.now() - Number(n.dataset.timer)) / 1000); });
    if (S && lastLayout === 'full' && Date.now() > peekUntil && !hover) render();
  }, 1000);
  const loop = (t) => { mascot.frame(t); requestAnimationFrame(loop); };
  requestAnimationFrame(loop);
})();
