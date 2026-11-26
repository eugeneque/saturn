function confirmAction(text) {
    return new Promise((resolve) => {
        const dialog = document.createElement('dialog');
        dialog.className = 'confirm-dialog';
        const title = document.createElement('h2');
        title.textContent = 'Подтвердите действие';
        const message = document.createElement('p');
        message.textContent = text;
        const actions = document.createElement('div');
        actions.className = 'confirm-actions';
        const cancel = document.createElement('button');
        cancel.type = 'button';
        cancel.textContent = 'Отмена';
        const accept = document.createElement('button');
        accept.type = 'button';
        accept.className = 'primary danger-solid';
        accept.textContent = 'Продолжить';
        actions.append(cancel, accept);
        dialog.append(title, message, actions);
        document.body.appendChild(dialog);
        const done = (value) => {
            dialog.close();
            dialog.remove();
            resolve(value);
        };
        cancel.addEventListener('click', () => done(false));
        accept.addEventListener('click', () => done(true));
        dialog.addEventListener('cancel', (event) => { event.preventDefault(); done(false); });
        dialog.addEventListener('click', (event) => { if (event.target === dialog) done(false); });
        dialog.showModal();
        accept.focus();
    });
}

document.addEventListener('submit', async (event) => {
    const button = event.submitter;
    const text = button?.dataset.confirm;
    if (!text || button.dataset.confirmed === 'true') return;
    event.preventDefault();
    button.disabled = true;
    const confirmed = await confirmAction(text);
    button.disabled = false;
    if (!confirmed) return;
    button.dataset.confirmed = 'true';
    event.target.requestSubmit(button);
    delete button.dataset.confirmed;
});
