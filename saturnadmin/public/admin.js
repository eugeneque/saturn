// Подтверждение опасных действий: <button data-confirm="Точно?">.
document.addEventListener('submit', (e) => {
    const button = e.submitter;
    const text = button && button.dataset.confirm;
    if (text && !confirm(text)) e.preventDefault();
});
