// Saturn: доступная навигация, примеры интерфейса и заявка на закрытую бету.
const local = ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname) || location.protocol === 'file:';
const API = local && location.port !== '8787'
    ? new URLSearchParams(location.search).get('api') ?? 'http://localhost:8787'
    : '';
// В разработке лендинг и сервер могут работать на разных портах.
document.querySelectorAll('[data-saturn-login]').forEach((link) => { link.href = API + '/app/#/login'; });
const motionPreference = matchMedia('(prefers-reduced-motion: reduce)');
let still = motionPreference.matches;

const menuButton = document.querySelector('.menu-toggle');
const menu = document.querySelector('.mobile-menu');
const setMenu = (open) => {
    menuButton.setAttribute('aria-expanded', String(open));
    menuButton.setAttribute('aria-label', open ? 'Закрыть меню' : 'Открыть меню');
    menu.hidden = !open;
};
menuButton.addEventListener('click', () => setMenu(menu.hidden));
menu.addEventListener('click', (event) => {
    if (event.target.closest('a')) setMenu(false);
});
document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && !menu.hidden) {
        setMenu(false);
        menuButton.focus();
    }
});
matchMedia('(min-width: 1001px)').addEventListener('change', (event) => {
    if (event.matches) setMenu(false);
});

// Один кадр на скролл: активная навигация и параллакс.
const header = document.querySelector('.site-header');
const hero = document.querySelector('.hero');
const landscape = document.querySelector('.wisdom-art');
const sectionLinks = [...document.querySelectorAll('.nav-links a')];
const sectionTargets = sectionLinks.map((link) => link.hash === '#top'
    ? hero : document.querySelector(link.hash));
let navFrame = false;
const updateCurrentSection = () => {
    navFrame = false;
    const offset = header.offsetHeight + 120;
    let current = 0;
    sectionTargets.forEach((target, index) => {
        if (target.getBoundingClientRect().top <= offset) current = index;
    });
    const heroRect = hero.getBoundingClientRect();
    const artRect = landscape.getBoundingClientRect();
    header.classList.toggle('is-scrolled', scrollY > 24);
    sectionLinks.forEach((link, index) => {
        const active = index === current;
        link.classList.toggle('is-current', active);
        if (active) link.setAttribute('aria-current', 'location');
        else link.removeAttribute('aria-current');
    });
    if (!still && heroRect.bottom > 0) {
        const distance = Math.max(0, -heroRect.top);
        hero.style.setProperty('--hero-image-y', `${Math.min(95, distance * .14)}px`);
        hero.style.setProperty('--hero-copy-y', `${-Math.min(65, distance * .1)}px`);
    }
    if (!still && artRect.bottom > 0 && artRect.top < innerHeight) {
        const shift = Math.max(-14, Math.min(14, (innerHeight / 2 - artRect.top - artRect.height / 2) * .035));
        landscape.style.setProperty('--art-y', `${shift}px`);
    }
};
const scheduleScrollFrame = () => {
    if (!navFrame) { navFrame = true; requestAnimationFrame(updateCurrentSection); }
};
addEventListener('scroll', scheduleScrollFrame, { passive: true });
addEventListener('resize', scheduleScrollFrame);
updateCurrentSection();

// Контент остаётся видимым без JS и при запросе на уменьшенное движение.
const revealTargets = [...document.querySelectorAll('.section-head, .canvas, .feature-notes article, .meeting-content > h2, .document-demo, .privacy-grid article, .wisdom-art, .everyday-grid > article, .release-scroll, .service-card, .beta-layout > div, .steps li, .apply-copy, .form, .footer-top')];
if (!still && 'IntersectionObserver' in window) {
    const observer = new IntersectionObserver((entries) => {
        for (const entry of entries) {
            if (!entry.isIntersecting) continue;
            entry.target.classList.add('in-view');
            observer.unobserve(entry.target);
        }
    }, { threshold: .12, rootMargin: '0px 0px -30px 0px' });
    revealTargets.forEach((target) => {
        target.classList.add('reveal');
        const siblings = [...target.parentElement.children];
        target.style.setProperty('--reveal-delay', `${Math.min(siblings.indexOf(target) % 3, 2) * 80}ms`);
        observer.observe(target);
    });
    document.documentElement.classList.add('motion-ready');
}
document.addEventListener('focusin', (event) => {
    event.target.closest('.reveal')?.classList.add('in-view');
});
motionPreference.addEventListener('change', (event) => {
    still = event.matches;
    if (still) {
        document.documentElement.classList.remove('motion-ready');
        hero.style.setProperty('--hero-image-y', '0px');
        hero.style.setProperty('--hero-copy-y', '0px');
        landscape.style.setProperty('--art-y', '0px');
    }
    scheduleScrollFrame();
});

const tabs = [...document.querySelectorAll('.tab')];
const panes = [...document.querySelectorAll('.win')];
const showTab = (tab, focus = false) => {
    for (const item of tabs) {
        const active = item === tab;
        item.classList.toggle('active', active);
        item.setAttribute('aria-selected', String(active));
        item.tabIndex = active ? 0 : -1;
    }
    for (const pane of panes) {
        const active = pane.dataset.pane === tab.dataset.tab;
        pane.hidden = !active;
        pane.classList.toggle('active', active);
    }
    if (focus) {
        tab.focus({ preventScroll: true });
        tab.scrollIntoView({ behavior: still ? 'instant' : 'smooth', block: 'nearest', inline: 'nearest' });
    }
};
for (const tab of tabs) {
    tab.addEventListener('click', () => showTab(tab));
    tab.addEventListener('keydown', (event) => {
        const index = tabs.indexOf(tab);
        const target = {
            ArrowRight: (index + 1) % tabs.length,
            ArrowLeft: (index - 1 + tabs.length) % tabs.length,
            Home: 0,
            End: tabs.length - 1,
        }[event.key];
        if (target === undefined) return;
        event.preventDefault();
        showTab(tabs[target], true);
    });
}

// Демонстрация документа. Часы останавливаются за экраном, в скрытой вкладке и на паузе.
const documentDemo = document.querySelector('.document-demo');
const demoHeading = documentDemo.querySelector('.document-heading');
const demoTranscript = documentDemo.querySelector('.demo-transcript');
const demoSave = documentDemo.querySelector('.document-save');
const demoStatus = documentDemo.querySelector('.demo-status');
const demoPlay = documentDemo.querySelector('.demo-play');
const demoReplay = documentDemo.querySelector('.demo-replay');
const demoSteps = [...document.querySelectorAll('.document-demo-steps li')];
const headingText = 'Обсуждение проекта';
const transcriptText = 'Договорились проверить новую концепцию. До пятницы подготовим прототип и проведём первые интервью.';
const stageStarts = [0, 1500, 4900, 7000, 9300];
const stageLabels = ['Создаём документ', 'Записываем разговор', 'Выделяем решение', 'Собираем задачи', 'Документ сохранён'];
let demoElapsed = 0;
let demoLastTime = null;
let demoTimer;
let demoVisible = !('IntersectionObserver' in window);
let demoPaused = false;
const setDemoText = (node, text) => { if (node.textContent !== text) node.textContent = text; };
const renderDocumentDemo = (complete = false) => {
    const elapsed = complete ? 11500 : demoElapsed;
    let stage = 0;
    stageStarts.forEach((start, index) => { if (elapsed >= start) stage = index; });
    documentDemo.dataset.demoStep = String(stage);
    const titleLength = stage > 0 ? headingText.length : Math.floor(headingText.length * Math.min(1, elapsed / 1050));
    const textLength = stage > 1 ? transcriptText.length : Math.floor(transcriptText.length * Math.max(0, Math.min(1, (elapsed - 1500) / 2900)));
    setDemoText(demoHeading, headingText.slice(0, titleLength) || '\u00a0');
    setDemoText(demoTranscript, transcriptText.slice(0, textLength));
    setDemoText(demoStatus, stageLabels[stage]);
    setDemoText(demoSave, stage === 4 ? 'Сохранено ✓' : stage === 0 ? 'Новая страница' : 'Сохраняем…');
    const activeStep = stage < 2 ? 0 : stage === 2 ? 1 : 2;
    demoSteps.forEach((step, index) => {
        step.classList.toggle('is-active', activeStep === index);
        if (activeStep === index) step.setAttribute('aria-current', 'step');
        else step.removeAttribute('aria-current');
    });
};
const stopDocumentTimer = () => { clearTimeout(demoTimer); demoTimer = undefined; demoLastTime = null; };
const tickDocumentDemo = () => {
    if (demoPaused || !demoVisible || document.hidden || still) { stopDocumentTimer(); return; }
    const now = performance.now();
    if (demoLastTime !== null) demoElapsed += Math.min(160, now - demoLastTime);
    demoLastTime = now;
    if (demoElapsed >= 13000) demoElapsed = 0;
    renderDocumentDemo();
    demoTimer = setTimeout(tickDocumentDemo, 70);
};
const syncDocumentDemo = () => {
    stopDocumentTimer();
    if (still) renderDocumentDemo(true);
    else if (demoVisible && !demoPaused && !document.hidden) tickDocumentDemo();
    demoPlay.textContent = demoPaused || still ? 'Воспроизвести' : 'Пауза';
    demoPlay.setAttribute('aria-pressed', String(demoPaused || still));
    demoPlay.disabled = still;
    demoReplay.disabled = still;
};
demoPlay.addEventListener('click', () => { demoPaused = !demoPaused; syncDocumentDemo(); });
demoReplay.addEventListener('click', () => { demoElapsed = 0; demoPaused = false; syncDocumentDemo(); });
document.addEventListener('visibilitychange', syncDocumentDemo);
motionPreference.addEventListener('change', syncDocumentDemo);
if ('IntersectionObserver' in window) {
    const demoObserver = new IntersectionObserver(([entry]) => {
        demoVisible = entry.isIntersecting;
        syncDocumentDemo();
    }, { threshold: .2 });
    demoObserver.observe(documentDemo);
}
documentDemo.classList.add('demo-enhanced');
syncDocumentDemo();

const form = document.querySelector('.form');
const done = document.querySelector('.apply .done');
const error = form.querySelector('.error');
const button = form.querySelector('button[type="submit"]');
const buttonLabel = button.querySelector('span');
const idleLabel = buttonLabel.textContent;
const showError = (message, field) => {
    error.textContent = message;
    error.hidden = false;
    if (field) {
        field.setAttribute('aria-invalid', 'true');
        field.focus();
    }
};
form.addEventListener('input', (event) => {
    event.target.removeAttribute('aria-invalid');
    error.hidden = true;
});
form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (button.disabled) return;
    const fields = form.elements;
    if (!fields.name.value.trim()) return showError('Укажите имя', fields.name);
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(fields.email.value.trim())) return showError('Проверьте адрес почты', fields.email);
    if (!fields.consent.checked) return showError('Подтвердите согласие на обработку данных', fields.consent);
    const body = Object.fromEntries(['name', 'email', 'website'].map((key) => [key, fields[key].value.trim()]));
    body.consent = true;
    error.hidden = true;
    button.disabled = true;
    form.setAttribute('aria-busy', 'true');
    buttonLabel.textContent = 'Отправляем заявку…';
    try {
        const response = await fetch(API + '/v1/beta/apply', {
            method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
        });
        const data = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(data.error || `Сервер ответил ${response.status}`);
        done.querySelector('.done-email').textContent = body.email;
        // Только подсказка для поля входа: доступ даёт подтверждение почты.
        try { localStorage.setItem('saturn.email', JSON.stringify(body.email.toLowerCase())); } catch {}
        document.cookie = `saturn.beta-email=${encodeURIComponent(body.email.toLowerCase())}; Path=/; Max-Age=31536000; SameSite=Lax${location.protocol === 'https:' ? '; Secure' : ''}`;
        form.hidden = true;
        done.hidden = false;
        done.focus({ preventScroll: true });
    } catch (err) {
        showError(err instanceof TypeError ? 'Не удалось отправить заявку. Проверьте соединение и повторите.' : err.message);
    } finally {
        button.disabled = false;
        form.removeAttribute('aria-busy');
        buttonLabel.textContent = idleLabel;
    }
});
