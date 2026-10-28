// Лендинг Saturn: звёзды на первом экране и анкета на тест (POST /v1/beta/apply сервера saturnadmin).

// На сервере сайт и API на одном домене (Caddy). Локально сайт на своём порту, API — на 8787 (или ?api=…).
const API = location.hostname === 'localhost' && location.port !== '8787'
    ? new URLSearchParams(location.search).get('api') ?? 'http://localhost:8787'
    : '';

// ── Звёзды ────────────────────────────────────────────────────────
for (const canvas of document.querySelectorAll('canvas.stars')) {
    const ctx = canvas.getContext('2d');
    const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
    let stars = [];
    const resize = () => {
        const r = canvas.getBoundingClientRect();
        const dpr = Math.min(devicePixelRatio || 1, 2);
        canvas.width = r.width * dpr;
        canvas.height = r.height * dpr;
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        const n = Math.round((r.width * r.height) / 5200);
        stars = Array.from({ length: n }, () => ({
            x: Math.random() * r.width, y: Math.random() * r.height,
            r: Math.random() * 1.1 + 0.25, phase: Math.random() * Math.PI * 2, speed: 0.4 + Math.random() * 1.2,
        }));
    };
    const draw = (t) => {
        const r = canvas.getBoundingClientRect();
        ctx.clearRect(0, 0, r.width, r.height);
        for (const s of stars) {
            const a = still ? 0.6 : 0.35 + 0.45 * (0.5 + 0.5 * Math.sin(s.phase + (t / 1000) * s.speed));
            ctx.fillStyle = `rgba(236, 234, 228, ${a})`;
            ctx.beginPath();
            ctx.arc(s.x, s.y, s.r, 0, Math.PI * 2);
            ctx.fill();
        }
        if (!still) requestAnimationFrame(draw);
    };
    resize();
    addEventListener('resize', resize);
    requestAnimationFrame(draw);
}

// ── Анкета ────────────────────────────────────────────────────────
const form = document.querySelector('.form');
const done = document.querySelector('.done');
const error = form.querySelector('.error');
const button = form.querySelector('button[type="submit"]');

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
    button.textContent = 'Отправляем…';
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
        button.textContent = 'Отправить заявку';
    }
});
