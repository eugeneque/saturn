// Artifact: доступная навигация, примеры интерфейса и заявка на закрытую бету.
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
const sectionLinks = [...document.querySelectorAll('.nav-links a')].filter((link) => link.getAttribute('href').startsWith('#'));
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

// Совместная работа: курсоры двигают задачи, дописывают заметку, создают вложенные страницы и записывают встречу.
// Пауза за экраном и в скрытой вкладке; при уменьшенном движении показывается итоговое состояние.
const collab = document.querySelector('[data-collab]');
if (collab) {
    const main = collab.querySelector('.cw-main');
    const page = collab.querySelector('.cw-page');
    const board = collab.querySelector('.cw-board');
    const tree = collab.querySelector('.cw-tree');
    const noteLive = collab.querySelector('.cw-note-live');
    const rec = collab.querySelector('.cw-rec');
    const recTime = rec.querySelector('time');
    const recLabel = rec.querySelector('.cw-rec-label');
    const recStop = rec.querySelector('.cw-rec-stop');
    const recLink = collab.querySelector('[data-rec]');
    const cursors = Object.fromEntries([...collab.querySelectorAll('.cw-cursor')].map((node) => [node.dataset.who, node]));
    const initialBoard = board.innerHTML;
    const initialTree = tree.innerHTML;
    const rest = { anya: [.78, .36], ilya: [.46, .9], maria: [.9, .64] };
    const people = { ilya: ['И', '#2fa36b'], maria: ['М', '#e8833a'], anya: ['А', '#4c8bf5'], saturn: ['S', '#6b6a67'] };
    const noteTail = ' Срок — пятница.';
    let generation = 0;
    let onScreen = !('IntersectionObserver' in window);
    let looping = false;
    let resumers = [];
    const running = () => onScreen && !document.hidden && !still;
    const wake = () => { if (running()) { const list = resumers; resumers = []; list.forEach((resume) => resume()); } };
    const sleep = async (ms) => {
        const mine = generation;
        let left = ms;
        while (left > 0) {
            if (!running()) await new Promise((resume) => resumers.push(resume));
            if (mine !== generation) throw new Error('cancelled');
            const step = Math.min(left, 50);
            await new Promise((resume) => setTimeout(resume, step));
            left -= step;
        }
        if (mine !== generation) throw new Error('cancelled');
    };
    const point = (element, dx = 0, dy = 0) => {
        const rect = element.getBoundingClientRect();
        const origin = main.getBoundingClientRect();
        return { x: rect.left - origin.left + dx, y: rect.top - origin.top + dy };
    };
    const place = (who, { x, y }, ms = 900) => {
        const cursor = cursors[who];
        cursor.style.setProperty('--ms', `${ms}ms`);
        cursor.style.transform = `translate3d(${Math.round(x)}px,${Math.round(y)}px,0)`;
    };
    const home = (ms = 900) => {
        const box = main.getBoundingClientRect();
        for (const [who, [fx, fy]] of Object.entries(rest)) place(who, { x: box.width * fx, y: box.height * fy }, ms);
    };
    const count = () => collab.querySelectorAll('.cw-col').forEach((column) => {
        column.querySelector('.cw-count').textContent = column.querySelectorAll('.cw-card').length;
    });
    const card = (id) => board.querySelector(`[data-id="${id}"]`);
    const column = (name) => board.querySelector(`[data-col="${name}"]`);
    const row = (id) => tree.querySelector(`[data-id="${id}"]`);
    const tag = (who) => {
        const [letter, color] = people[who];
        const badge = document.createElement('span');
        badge.className = 'cw-av';
        badge.style.setProperty('--c', color);
        badge.textContent = letter;
        return badge;
    };
    const caretFor = (color) => {
        const caret = document.createElement('i');
        caret.className = 'cw-caret';
        caret.style.setProperty('--c', color);
        return caret;
    };
    const makeRow = (id, level, icon, text) => {
        const node = document.createElement('span');
        node.className = 'cw-row cw-fresh';
        node.dataset.id = id; node.dataset.l = level;
        node.style.setProperty('--l', level);
        node.innerHTML = `<span class="cw-chev"></span><span class="cw-pi">${icon}</span><span class="cw-rt">${text}</span><span class="cw-plus">+</span>`;
        return node;
    };
    const addChild = (parent, child) => {
        let last = parent;
        for (let next = parent.nextElementSibling; next && +next.dataset.l > +parent.dataset.l; next = next.nextElementSibling) last = next;
        last.after(child);
        parent.classList.add('kids');
    };
    const makeCard = (text, who) => {
        const node = document.createElement('div');
        node.className = 'cw-card cw-fresh';
        node.innerHTML = `<span class="cw-chk"></span><span class="cw-t">${text}</span>`;
        if (who) node.append(tag(who));
        return node;
    };
    const commit = (element, target, before) => {
        element.classList.add('no-anim');
        target.insertBefore(element, before);
        element.classList.remove('lift');
        element.style.removeProperty('--dx'); element.style.removeProperty('--dy'); element.style.removeProperty('--rot');
        void element.offsetWidth;
        element.classList.remove('no-anim');
        count();
    };
    const drag = async (who, id, columnName) => {
        const element = card(id);
        const target = column(columnName);
        const slot = target.querySelector('.cw-add');
        await sleep(100);
        place(who, point(element, 60, 12), 800);
        await sleep(900);
        const from = element.getBoundingClientRect();
        element.classList.add('lift');
        await sleep(220);
        const to = slot.getBoundingClientRect();
        const dx = to.left - from.left, dy = to.top - from.top;
        element.style.setProperty('--dx', `${dx}px`); element.style.setProperty('--dy', `${dy}px`); element.style.setProperty('--rot', '2deg');
        const here = point(element, 60, 12);
        place(who, { x: here.x + dx, y: here.y + dy }, 900);
        await sleep(1000);
        commit(element, target, slot);
    };
    const typeInto = async (who, node, text, follow) => {
        for (const ch of text) {
            node.textContent += ch;
            place(who, follow(), 120);
            await sleep(55 + Math.random() * 40);
        }
    };
    const press = async (element, ms = 220) => {
        element.classList.add('press');
        await sleep(ms);
        element.classList.remove('press');
    };
    // Вложенная страница: курсор наводится на строку, жмёт «+» и печатает название.
    const addPage = async (who, parentId, id, level, icon, text) => {
        const parent = row(parentId);
        place(who, point(parent.querySelector('.cw-rt'), 40, 9), 1000);
        await sleep(1100);
        parent.classList.add('hot');
        place(who, point(parent.querySelector('.cw-plus'), 6, 8), 450);
        await sleep(650);
        const child = makeRow(id, level, icon, '');
        addChild(parent, child);
        parent.classList.remove('hot');
        const title = child.querySelector('.cw-rt');
        const caret = caretFor(people[who][1]);
        const slot = document.createTextNode('');
        title.append(slot, caret);
        await typeInto(who, slot, text, () => point(caret, 8, 10));
        caret.remove();
        await sleep(350);
    };
    const resetAll = () => {
        board.innerHTML = initialBoard;
        tree.innerHTML = initialTree;
        noteLive.textContent = '';
        rec.classList.remove('on', 'saved');
        recTime.textContent = '00:00';
        recLabel.textContent = 'Идёт запись';
        count();
    };
    const finalState = () => {
        resetAll();
        const end = (name) => column(name).querySelector('.cw-add');
        commit(card('proto'), column('doing'), end('doing'));
        column('todo').insertBefore(makeCard('Вопросы для интервью', 'ilya'), end('todo'));
        column('todo').insertBefore(makeCard('Согласовать макеты', 'saturn'), end('todo'));
        card('brand').querySelector('.cw-chk').classList.add('on');
        card('brand').classList.add('done');
        commit(card('brand'), column('done'), end('done'));
        noteLive.textContent = noteTail;
        addChild(row('launch'), makeRow('interview', 2, '🎙', 'Интервью'));
        addChild(row('interview'), makeRow('questions', 3, '📝', 'Вопросы'));
        addChild(row('interview'), makeRow('meeting', 3, '🎧', 'Встреча 12:48'));
        tree.querySelectorAll('.cw-fresh').forEach((node) => node.classList.remove('cw-fresh'));
        count();
        home(0);
    };
    const scenario = async () => {
        // 1. Мария дописывает цель на странице.
        const caret = caretFor('#e8833a');
        const noteEnd = () => point(caret, 6, 8);
        place('maria', point(noteLive, 0, 8), 1200);
        await sleep(1300);
        const text = document.createTextNode('');
        noteLive.append(text, caret);
        await typeInto('maria', text, noteTail, noteEnd);
        await sleep(600);
        caret.remove();
        place('maria', { x: main.clientWidth * .86, y: main.clientHeight * .5 }, 1000);
        // 2. Аня берёт задачу в работу, затем строит вложенные страницы.
        await drag('anya', 'proto', 'doing');
        await sleep(300);
        await addPage('anya', 'launch', 'interview', 2, '🎙', 'Интервью');
        await addPage('anya', 'interview', 'questions', 3, '📝', 'Вопросы');
        place('anya', { x: main.clientWidth * .74, y: main.clientHeight * .3 }, 1100);
        // 3. Илья добавляет задачу.
        const add = column('todo').querySelector('.cw-add');
        place('ilya', point(add, 30, 10), 1000);
        await sleep(1100);
        await press(add, 250);
        const fresh = makeCard('', null);
        const title = fresh.querySelector('.cw-t');
        const fcaret = caretFor('#2fa36b');
        const slot = document.createTextNode('');
        title.append(slot, fcaret);
        column('todo').insertBefore(fresh, add);
        count();
        await typeInto('ilya', slot, 'Вопросы для интервью', () => point(fcaret, 8, 10));
        fcaret.remove();
        fresh.append(tag('ilya'));
        await sleep(500);
        // 4. Илья записывает встречу: запись, расшифровка, новая страница и задача.
        place('ilya', point(recLink, 60, 9), 1200);
        await sleep(1300);
        await press(recLink, 250);
        rec.classList.add('on');
        for (let second = 1; second <= 6; second++) {
            await sleep(650);
            recTime.textContent = `00:0${second}`;
        }
        place('ilya', point(recStop, 14, 9), 900);
        await sleep(1000);
        await press(recStop, 250);
        recLabel.textContent = 'Расшифровка…';
        await sleep(1200);
        recLabel.textContent = 'Встреча сохранена';
        rec.classList.add('saved');
        const parent = row('interview');
        addChild(parent, makeRow('meeting', 3, '🎧', 'Встреча 12:48'));
        const todo = column('todo');
        todo.insertBefore(makeCard('Согласовать макеты', 'saturn'), todo.querySelector('.cw-add'));
        count();
        await sleep(1800);
        rec.classList.remove('on');
        place('ilya', { x: main.clientWidth * .5, y: main.clientHeight * .9 }, 1000);
        // 5. Мария отмечает задачу выполненной.
        const brand = card('brand');
        place('maria', point(brand.querySelector('.cw-chk'), 8, 8), 1000);
        await sleep(1200);
        brand.querySelector('.cw-chk').classList.add('on');
        await sleep(500);
        brand.classList.add('done');
        await drag('maria', 'brand', 'done');
        await sleep(2200);
    };
    const loop = async () => {
        if (looping) return;
        looping = true;
        const mine = generation;
        try {
            while (mine === generation) {
                home(0);
                await sleep(1200);
                await scenario();
                page.classList.add('fade');
                await sleep(400);
                resetAll();
                page.classList.remove('fade');
                home(900);
            }
        } catch { /* перезапуск или остановка */ }
        if (mine === generation) looping = false;
    };
    const sync = () => {
        if (still) {
            generation++;
            wake();
            finalState();
        } else if (!looping) {
            resetAll();
            home(0);
            loop();
        }
        wake();
    };
    document.addEventListener('visibilitychange', wake);
    motionPreference.addEventListener('change', () => { generation++; looping = false; sync(); });
    if ('IntersectionObserver' in window) {
        new IntersectionObserver(([entry]) => { onScreen = entry.isIntersecting; wake(); }, { threshold: .15 }).observe(collab);
    }
    sync();
}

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
