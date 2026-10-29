// Лендинг Saturn: появление текста, вкладки возможностей, Saturn в вырезе, картина из символов, звёзды
// и анкета на тест (POST /v1/beta/apply сервера saturnadmin).

// На сервере сайт и API на одном домене (Caddy). Локально сайт на своём порту, API — на 8787 (или ?api=…).
const API = location.hostname === 'localhost' && location.port !== '8787'
    ? new URLSearchParams(location.search).get('api') ?? 'http://localhost:8787'
    : '';
const still = matchMedia('(prefers-reduced-motion: reduce)').matches;

/** Вызывает fn, когда элемент виден, и (если нужно) когда пропадает. */
const watch = (el, fn, { once = true, threshold = 0.18 } = {}) => {
    const io = new IntersectionObserver(([e]) => {
        fn(e.isIntersecting);
        if (once && e.isIntersecting) io.disconnect();
    }, { threshold, rootMargin: '0px 0px -6% 0px' });
    io.observe(el);
};

// ── Появление текста ─────────────────────────────────────────────
// Заголовки разбираются на слова: каждое проявляется из размытия чуть позже предыдущего. <em> внутри сохраняются.
for (const el of document.querySelectorAll('[data-split]')) {
    let i = 0;
    const walk = (node) => {
        for (const child of [...node.childNodes]) {
            if (child.nodeType === Node.ELEMENT_NODE) { walk(child); continue; }
            if (child.nodeType !== Node.TEXT_NODE) continue;
            const frag = document.createDocumentFragment();
            for (const part of child.textContent.split(/([ \n\t]+)/)) {
                if (!part) continue;
                if (/^[ \n\t]+$/.test(part)) { frag.append(' '); continue; }
                const w = document.createElement('span');
                w.className = 'w';
                w.style.setProperty('--i', i++);
                w.textContent = part;
                frag.append(w);
            }
            child.replaceWith(frag);
        }
    };
    walk(el);
    watch(el, (v) => v && el.classList.add('in'));
}
for (const el of document.querySelectorAll('[data-reveal]')) watch(el, (v) => v && el.classList.add('in'));

// ── Навигация и параллакс первого экрана ─────────────────────────
const nav = document.querySelector('.nav');
const hero = document.querySelector('.hero');
const heroImg = hero.querySelector('.hero-art img');
let ticking = false;
const onScroll = () => {
    ticking = false;
    const y = scrollY;
    nav.classList.toggle('solid', y > hero.offsetHeight - 90);
    if (!still && y < hero.offsetHeight) heroImg.style.setProperty('--py', `${y * 0.22}px`);
};
addEventListener('scroll', () => { if (!ticking) { ticking = true; requestAnimationFrame(onScroll); } }, { passive: true });
onScroll();

// ── Вкладки возможностей ─────────────────────────────────────────
// Полоска под активной вкладкой заполняется, пока блок на экране; дошла до конца — следующая вкладка.
const canvas = document.querySelector('.canvas');
const tabs = [...canvas.querySelectorAll('.tab')];
const panes = [...canvas.querySelectorAll('.win')];
const show = (tab) => {
    for (const t of tabs) {
        const on = t === tab;
        t.classList.toggle('active', on);
        t.setAttribute('aria-selected', on);
    }
    for (const p of panes) p.classList.toggle('active', p.dataset.pane === tab.dataset.tab);
};
for (const t of tabs) {
    t.addEventListener('click', () => show(t));
    if (!still) t.querySelector('.bar i').addEventListener('animationend', () => show(tabs[(tabs.indexOf(t) + 1) % tabs.length]));
}
watch(canvas, (v) => canvas.classList.toggle('playing', v), { once: false, threshold: 0.35 });

// ── Счётчики в карточке встречи ──────────────────────────────────
for (const b of document.querySelectorAll('[data-count]')) {
    const n = +b.dataset.count;
    if (still) continue;
    b.textContent = '0';
    watch(b, (v) => {
        if (!v) return;
        const t0 = performance.now() + 500;
        const step = (t) => {
            const k = Math.min(1, Math.max(0, (t - t0) / 900));
            b.textContent = Math.round(n * (1 - (1 - k) ** 3));
            if (k < 1) requestAnimationFrame(step);
        };
        requestAnimationFrame(step);
    });
}

// ── Saturn в вырезе ──────────────────────────────────────────────
const island = document.querySelector('.island');
const states = [...document.querySelectorAll('.states li')];
let stateTimer;
const setState = (li) => {
    for (const s of states) s.classList.toggle('on', s === li);
    island.dataset.state = li.dataset.state;
};
const cycle = () => {
    clearInterval(stateTimer);
    if (still) return;
    stateTimer = setInterval(() => setState(states[(states.findIndex((s) => s.classList.contains('on')) + 1) % states.length]), 2800);
};
for (const li of states) li.addEventListener('click', () => { setState(li); cycle(); });
watch(document.querySelector('.screen'), (v) => (v ? cycle() : clearInterval(stateTimer)), { once: false, threshold: 0.3 });

// ── Звёзды ────────────────────────────────────────────────────────
for (const cv of document.querySelectorAll('canvas.stars')) {
    const ctx = cv.getContext('2d');
    let stars = [];
    let visible = false;
    const resize = () => {
        const r = cv.getBoundingClientRect();
        const dpr = Math.min(devicePixelRatio || 1, 2);
        cv.width = r.width * dpr;
        cv.height = r.height * dpr;
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        const n = Math.round((r.width * r.height) / 5200);
        stars = Array.from({ length: n }, () => ({
            x: Math.random() * r.width, y: Math.random() * r.height,
            r: Math.random() * 1.1 + 0.25, phase: Math.random() * Math.PI * 2, speed: 0.4 + Math.random() * 1.2,
        }));
    };
    const draw = (t) => {
        const r = cv.getBoundingClientRect();
        ctx.clearRect(0, 0, r.width, r.height);
        for (const s of stars) {
            const a = still ? 0.6 : 0.3 + 0.5 * (0.5 + 0.5 * Math.sin(s.phase + (t / 1000) * s.speed));
            ctx.fillStyle = `rgba(236, 234, 228, ${a})`;
            ctx.beginPath();
            ctx.arc(s.x, s.y, s.r, 0, Math.PI * 2);
            ctx.fill();
        }
        if (visible && !still) requestAnimationFrame(draw);
    };
    resize();
    addEventListener('resize', resize);
    watch(cv, (v) => { const was = visible; visible = v; if (v && !was) requestAnimationFrame(draw); }, { once: false, threshold: 0 });
}

// ── Картина из символов ──────────────────────────────────────────
// Фотография пересобирается из цветных символов: плотные — в тенях, лёгкие — в небе. Проявляется волной,
// а под курсором символы перемешиваются.
const RAMP = '@#&%$8B*+=~:-·.';
const NOISE = 'saturn·*+:=%#';
for (const cv of document.querySelectorAll('canvas.glyphs')) {
    const ctx = cv.getContext('2d');
    const img = new Image();
    img.src = cv.dataset.src;
    let cells = [], cols = 0, rows = 0, cell = 8, start = 0, visible = false, running = false;
    let mouse = null;

    const build = () => {
        const r = cv.getBoundingClientRect();
        if (!r.width || !img.complete || !img.naturalWidth) return;
        const dpr = Math.min(devicePixelRatio || 1, 2);
        cv.width = r.width * dpr;
        cv.height = r.height * dpr;
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        cell = r.width < 700 ? 7 : 10;
        cols = Math.ceil(r.width / cell);
        rows = Math.ceil(r.height / cell);
        // Кадрируем фото под пропорции холста (как object-fit: cover).
        const off = document.createElement('canvas');
        off.width = cols; off.height = rows;
        const o = off.getContext('2d');
        const k = Math.max(cols / img.naturalWidth, rows / img.naturalHeight);
        const w = img.naturalWidth * k, h = img.naturalHeight * k;
        o.drawImage(img, (cols - w) / 2, (rows - h) * 0.55, w, h);
        const data = o.getImageData(0, 0, cols, rows).data;
        cells = [];
        for (let y = 0; y < rows; y++) for (let x = 0; x < cols; x++) {
            const i = (y * cols + x) * 4;
            const [R, G, B] = [data[i], data[i + 1], data[i + 2]];
            const lum = (0.299 * R + 0.587 * G + 0.114 * B) / 255;
            cells.push({
                x, y, color: `rgb(${R},${G},${B})`,
                ch: RAMP[Math.min(RAMP.length - 1, Math.floor(lum * RAMP.length))],
                t0: (x / cols) * 900 + (1 - y / rows) * 500 + Math.random() * 350,
                scramble: 0,
            });
        }
        ctx.font = `500 ${cell * 1.18}px ${getComputedStyle(document.body).getPropertyValue('--mono') || 'monospace'}`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
    };

    const paint = (c, t) => {
        const age = still ? 9999 : t - start - c.t0;
        const px = c.x * cell, py = c.y * cell;
        ctx.clearRect(px, py, cell, cell);
        if (age < 0) return false;
        const settling = age < 380 || c.scramble > t;
        ctx.globalAlpha = Math.min(1, age / 380) * 0.42;
        ctx.fillStyle = c.color;
        ctx.fillRect(px, py, cell, cell);
        ctx.globalAlpha = Math.min(1, age / 380);
        ctx.fillText(settling ? NOISE[(Math.random() * NOISE.length) | 0] : c.ch, px + cell / 2, py + cell / 2 + 0.5);
        ctx.globalAlpha = 1;
        return settling;
    };

    const frame = (t) => {
        if (!visible) { running = false; return; }
        if (mouse) {
            const mx = mouse.x / cell, my = mouse.y / cell;
            for (const c of cells) if ((c.x - mx) ** 2 + (c.y - my) ** 2 < 36) c.scramble = t + 260;
        }
        let busy = false;
        for (const c of cells) {
            const age = t - start - c.t0;
            // Перерисовываем только то, что ещё проявляется или перемешано — остальное уже на холсте.
            if (c.done && c.scramble <= t && !c.dirty) continue;
            const settling = paint(c, t);
            c.dirty = c.scramble > t;
            c.done = age >= 380 && !settling;
            busy ||= !c.done || c.dirty;
        }
        if (busy || mouse) requestAnimationFrame(frame);
        else running = false;
    };
    const kick = () => { if (!running && visible) { running = true; requestAnimationFrame(frame); } };

    const reset = () => {
        build();
        for (const c of cells) c.done = false;
        if (still) { for (const c of cells) paint(c, 0); return; }
        start = performance.now();
        kick();
    };
    Promise.all([img.decode(), document.fonts.ready]).then(() => {
        build();
        watch(cv, (v) => {
            visible = v;
            if (v && !start) reset();
            else kick();
        }, { once: false, threshold: 0.15 });
    }).catch(() => {});
    let rt;
    // После ресайза картина собирается заново сразу, без волны.
    const rebuild = () => {
        if (!start && !still) return;
        build();
        for (const c of cells) c.t0 = -1000;
        if (still) for (const c of cells) paint(c, 0);
        else kick();
    };
    addEventListener('resize', () => { clearTimeout(rt); rt = setTimeout(rebuild, 150); });
    if (!still) {
        cv.addEventListener('pointermove', (e) => { const r = cv.getBoundingClientRect(); mouse = { x: e.clientX - r.left, y: e.clientY - r.top }; kick(); });
        cv.addEventListener('pointerleave', () => { mouse = null; });
    }
}

// ── Анкета ────────────────────────────────────────────────────────
const form = document.querySelector('.form');
const done = document.querySelector('.done');
const error = form.querySelector('.error');
const button = form.querySelector('button[type="submit"]');
const label = button.querySelector('span');

const showError = (text, field) => {
    error.textContent = text;
    error.hidden = false;
    if (field) {
        field.setAttribute('aria-invalid', 'true');
        field.focus();
    }
};

form.addEventListener('input', (e) => {
    e.target.removeAttribute?.('aria-invalid');
    error.hidden = true;
});

form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = form.elements;
    if (!f.name.value.trim()) return showError('Как к вам обращаться?', f.name);
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(f.email.value.trim())) return showError('Проверьте адрес почты', f.email);
    if (!f.consent.checked) return showError('Нужно согласие на обработку персональных данных', f.consent);

    const body = Object.fromEntries(['name', 'email', 'occupation', 'comment', 'contact', 'platform', 'website'].map((k) => [k, f[k].value.trim()]));
    body.consent = true;

    button.disabled = true;
    label.textContent = 'Отправляем…';
    try {
        const r = await fetch(API + '/v1/beta/apply', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
        const data = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(data.error || `Сервер ответил ${r.status}`);
        done.querySelector('.done-email').textContent = body.email;
        form.hidden = true;
        done.hidden = false;
        done.scrollIntoView({ behavior: 'smooth', block: 'center' });
    } catch (err) {
        showError(err instanceof TypeError ? 'Нет связи с сервером — попробуйте ещё раз' : err.message);
    } finally {
        button.disabled = false;
        label.textContent = 'Отправить заявку';
    }
});
