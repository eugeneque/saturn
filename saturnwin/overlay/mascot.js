'use strict';
// Artifact в вырезе: «желейное» тело с переливом двух цветов, кольцо, спутники и лицо-точки, которое следит за курсором.
// Состояние агента видно по лицу и позе (слушает / думает / работает / готово / спит), музыка — наушники, видео — попкорн.
(function () {
  const NS = 'http://www.w3.org/2000/svg';
  let n = 0;

  function create(host) {
    const id = 'm' + n++;
    host.innerHTML = `<svg viewBox="-50 -50 100 100" width="100%" height="100%" style="overflow:visible">
      <defs>
        <radialGradient id="${id}b" cx="35%" cy="30%" r="85%"><stop offset="0" stop-color="var(--ring)"/><stop offset=".55" stop-color="var(--planet)"/><stop offset="1" stop-color="var(--planet)"/></radialGradient>
        <clipPath id="${id}front"><rect x="-60" y="0" width="120" height="60"/></clipPath>
      </defs>
      <g id="${id}sat"></g>
      <g transform="rotate(-22)"><ellipse id="${id}rb" rx="46" ry="13" fill="none" stroke="var(--ring)" stroke-width="3.2" opacity=".55"/></g>
      <path id="${id}body" fill="url(#${id}b)"/>
      <g transform="rotate(-22)"><ellipse id="${id}rf" rx="46" ry="13" fill="none" stroke="var(--ring)" stroke-width="3.6" stroke-linecap="round" clip-path="url(#${id}front)"/></g>
      <g id="${id}face"></g>
      <g id="${id}acc"></g>
    </svg>`;
    const q = (s) => host.querySelector('#' + id + s);
    const el = { body: q('body'), face: q('face'), acc: q('acc'), sat: q('sat'), svg: host.firstElementChild };
    const st = { mood: 'idle', look: { x: 0, y: 0 }, blink: 0, nextBlink: 2, poke: 0 };
    let accKey = '';

    function setColors(planet, ring) { host.style.setProperty('--planet', planet); host.style.setProperty('--ring', ring); }

    function accessories(mood) {
      if (mood === accKey) return;
      accKey = mood;
      if (mood === 'vibing') el.acc.innerHTML = `<path d="M-30 -4 A30 30 0 0 1 30 -4" fill="none" stroke="#2b2b35" stroke-width="5" stroke-linecap="round"/><rect x="-37" y="-10" width="11" height="22" rx="5" fill="#2b2b35"/><rect x="26" y="-10" width="11" height="22" rx="5" fill="#2b2b35"/>`;
      else if (mood === 'watching') el.acc.innerHTML = `<g transform="translate(0 24)"><path d="M-14 0 L14 0 L11 20 L-11 20 Z" fill="#fff"/><path d="M-9 0 L-9 20 M-3 0 L-3 20 M3 0 L3 20 M9 0 L9 20" stroke="#e5484d" stroke-width="3"/><circle cx="-8" cy="-3" r="5" fill="#ffe9a8"/><circle cx="0" cy="-5" r="5.5" fill="#fff3c8"/><circle cx="8" cy="-3" r="5" fill="#ffe9a8"/></g>`;
      else if (mood === 'sleeping') el.acc.innerHTML = `<text x="26" y="-26" font-size="16" fill="#cfd0ff" font-weight="700">z</text><text x="36" y="-38" font-size="11" fill="#cfd0ff" font-weight="700">z</text>`;
      else el.acc.innerHTML = '';
    }

    function frame(t) {
      const s = t / 1000;
      const busy = st.mood === 'working' || st.mood === 'thinking' || st.mood === 'listening';
      const amp = st.mood === 'sleeping' ? 0.02 : busy ? 0.06 : 0.04;
      const sp = st.mood === 'working' ? 5 : st.mood === 'vibing' ? 3.2 : 1.6;
      const pokeK = Math.max(0, st.poke - s);
      const rx = 30 * (1 + amp * Math.sin(s * sp) + pokeK * 0.08 * Math.sin(s * 30));
      const ry = 30 * (1 - amp * Math.sin(s * sp) - pokeK * 0.08 * Math.sin(s * 30));
      const bob = st.mood === 'vibing' ? Math.sin(s * 4) * 3 : 0;
      // сквиркл: суперэллипс через кубики Безье
      const k = 0.62;
      el.body.setAttribute('d', `M0 ${-ry + bob} C${rx * k} ${-ry + bob} ${rx} ${-ry * k + bob} ${rx} ${bob} C${rx} ${ry * k + bob} ${rx * k} ${ry + bob} 0 ${ry + bob} C${-rx * k} ${ry + bob} ${-rx} ${ry * k + bob} ${-rx} ${bob} C${-rx} ${-ry * k + bob} ${-rx * k} ${-ry + bob} 0 ${-ry + bob}Z`);
      const rb = el.svg.querySelectorAll('ellipse');
      rb.forEach((e) => { e.setAttribute('cy', bob); });
      accessories(st.mood);

      // моргание
      if (s > st.nextBlink) { st.blink = s; st.nextBlink = s + 2 + Math.random() * 3.5; }
      const blinking = s - st.blink < 0.14;
      const closed = st.mood === 'sleeping' || st.mood === 'vibing' || blinking;
      const lx = st.look.x * 5, ly = st.look.y * 4;
      const ex = 9, ey = -2 + bob;
      let face = '';
      if (st.mood === 'happy') {
        face = `<path d="M${-ex - 4 + lx} ${ey + 2} q4 -6 8 0 M${ex - 4 + lx} ${ey + 2} q4 -6 8 0" stroke="#10101a" stroke-width="3" fill="none" stroke-linecap="round"/><path d="M-5 ${ey + 9} q5 6 10 0" stroke="#10101a" stroke-width="2.6" fill="#10101a" stroke-linecap="round"/>`;
      } else if (closed) {
        face = `<path d="M${-ex - 4 + lx} ${ey} q4 4 8 0 M${ex - 4 + lx} ${ey} q4 4 8 0" stroke="#10101a" stroke-width="3" fill="none" stroke-linecap="round"/>`;
      } else {
        const r = st.mood === 'listening' ? 4.6 : 3.8;
        face = `<circle cx="${-ex + lx}" cy="${ey + ly}" r="${r}" fill="#10101a"/><circle cx="${ex + lx}" cy="${ey + ly}" r="${r}" fill="#10101a"/>`;
        if (st.mood === 'thinking') face += `<circle cx="${lx}" cy="${ey + 11}" r="1.8" fill="#10101a"/>`;
        if (st.mood === 'working') face += `<path d="M-5 ${ey + 10} h10" stroke="#10101a" stroke-width="2.4" stroke-linecap="round"/>`;
      }
      el.face.innerHTML = face;

      // спутники-ромбики кувыркаются, пока агент работает или играет музыка
      if (busy || st.mood === 'vibing') {
        const items = [0, 2.1, 4.2].map((o) => { const a = s * 1.6 + o; return `<rect x="-3" y="-3" width="6" height="6" transform="translate(${Math.cos(a) * 44} ${Math.sin(a) * 18 - 4}) rotate(${a * 90})" fill="var(--ring)" opacity=".9"/>`; });
        el.sat.innerHTML = items.join('');
      } else el.sat.innerHTML = '';
    }

    return {
      setColors,
      set mood(m) { st.mood = m; },
      look(x, y) { st.look.x = Math.max(-1, Math.min(1, x)); st.look.y = Math.max(-1, Math.min(1, y)); },
      poke() { st.poke = performance.now() / 1000 + 0.9; },
      frame,
    };
  }

  window.SaturnMascot = { create };
})();
