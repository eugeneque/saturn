// История данных Editor.js: браузерная undo-очередь не знает о замене блоков.
(() => {
  class History {
    constructor(editor, changed) {
      this.editor = editor; this.changed = changed;
      this.states = []; this.index = -1; this.queue = Promise.resolve();
      this.key = e => {
        if (!(e.ctrlKey || e.metaKey) || e.altKey || e.isComposing) return;
        const key = e.key.toLowerCase();
        if (key === 'z' || (key === 'y' && e.ctrlKey)) this.handle(e, key === 'y' || e.shiftKey);
      };
      this.input = e => {
        if (e.inputType === 'historyUndo' || e.inputType === 'historyRedo') this.handle(e, e.inputType === 'historyRedo');
      };
      window.addEventListener('keydown', this.key, true);
      window.addEventListener('beforeinput', this.input, true);
    }
    handle(e, redo) {
      if (this.disposed || !(e.target.closest?.('#editor, .fbar, .sat-xlsx') || (this.restoring && e.target === document.body)) || document.body.classList.contains('read-only')) return;
      e.preventDefault(); e.stopImmediatePropagation();
      this.move(redo ? 1 : -1).catch(err => console.warn('history', err));
    }
    enqueue(fn) {
      const work = this.queue.then(() => this.disposed ? undefined : fn());
      this.queue = work.catch(() => {}); return work;
    }
    schedule() {
      if (this.restoring || this.disposed) return;
      clearTimeout(this.timer);
      this.timer = setTimeout(() => this.capture().catch(err => console.warn('history', err)), 250);
    }
    async snapshot() {
      const data = await this.editor.save();
      if (this.disposed) return;
      const state = JSON.stringify({ blocks: data.blocks });
      if (state === this.states[this.index]) return;
      this.states.splice(this.index + 1);
      this.states.push(state);
      // Ограничиваем память, сохраняя хотя бы два последних состояния.
      while (this.states.length > 100 || (this.states.length > 2 && this.states.reduce((n, s) => n + s.length, 0) > 10_000_000)) this.states.shift();
      this.index = this.states.length - 1;
    }
    capture() { clearTimeout(this.timer); return this.enqueue(() => this.snapshot()); }
    /** Пришла чужая правка: переносим её во все сохранённые состояния. */
    rebase(fn) { return this.enqueue(() => { this.states = this.states.map(fn); }); }
    move(delta) {
      clearTimeout(this.timer);
      return this.enqueue(async () => {
        await this.snapshot();
        const next = this.index + delta;
        if (this.disposed || next < 0 || next >= this.states.length) return;
        const active = document.activeElement;
        const id = active?.closest('.ce-block')?.dataset.id;
        const cell = active?.closest('.tc-cell');
        const row = cell ? [...cell.parentElement.parentElement.children].indexOf(cell.parentElement) : -1;
        const col = cell ? [...cell.parentElement.children].indexOf(cell) : -1;
        this.restoring = true;
        const root = document.getElementById('editor'); root.inert = true;
        try {
          window.SaturnUI.Pop.closeAll();
          await this.editor.render(JSON.parse(this.states[next]));
          if (this.disposed) return;
          this.index = next;
          const holder = [...document.querySelectorAll('#editor .ce-block')].find(el => el.dataset.id === id);
          const target = row >= 0 ? holder?.querySelectorAll('.tc-row')[row]?.children[col] : holder?.querySelector('[contenteditable=true], textarea');
          root.inert = false;
          (target || root.querySelector('[contenteditable=true], textarea'))?.focus();
          this.changed();
        } finally { root.inert = false; this.restoring = false; }
      });
    }
    destroy() {
      this.disposed = true; clearTimeout(this.timer);
      window.removeEventListener('keydown', this.key, true);
      window.removeEventListener('beforeinput', this.input, true);
    }
  }
  window.SaturnHistory = History;
})();
