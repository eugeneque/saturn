// Страница загрузок: меню, ссылки на веб-версию и подсказка «для вашей системы».
const local = ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname) || location.protocol === 'file:';
const API = local && location.port !== '8787'
    ? new URLSearchParams(location.search).get('api') ?? 'http://localhost:8787'
    : '';
document.querySelectorAll('[data-saturn-login]').forEach((link) => { link.href = API + '/app/#/login'; });
document.querySelectorAll('[data-saturn-app]').forEach((link) => { link.href = API + '/app/'; });

const menuButton = document.querySelector('.menu-toggle');
const menu = document.querySelector('.mobile-menu');
const setMenu = (open) => {
    menuButton.setAttribute('aria-expanded', String(open));
    menuButton.setAttribute('aria-label', open ? 'Закрыть меню' : 'Открыть меню');
    menu.hidden = !open;
};
menuButton.addEventListener('click', () => setMenu(menu.hidden));
menu.addEventListener('click', (event) => { if (event.target.closest('a')) setMenu(false); });
document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && !menu.hidden) { setMenu(false); menuButton.focus(); }
});
matchMedia('(min-width: 1001px)').addEventListener('change', (event) => { if (event.matches) setMenu(false); });

const agent = `${navigator.userAgentData?.platform ?? ''} ${navigator.userAgent}`;
const mobile = /Android|iPhone|iPad|iPod/i.test(agent);
const platform = mobile ? 'web' : /Mac/i.test(agent) ? 'mac' : /Win/i.test(agent) ? 'win' : 'web';
const recommended = document.querySelector(`.dl-card[data-platform="${platform}"]`);
if (recommended) {
    recommended.classList.add('is-rec');
    recommended.querySelector('.dl-badge').hidden = false;
}
