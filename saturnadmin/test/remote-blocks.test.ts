import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { test } from 'node:test';

// Объединение в открытом редакторе (saturnweb/editor/remote.js) — тот же код, что работает в браузере.
const { mergeBlocks, shift } = createRequire(import.meta.url)('../../saturnweb/editor/remote.js');
const p = (id: string, text: string) => ({ id, type: 'paragraph', data: { text } });
const texts = (blocks: any[]) => blocks.map(b => `${b.id}:${b.data.text}`);

test('чужие блоки приходят, свой изменённый блок не трогается', () => {
    const base = [p('a', 'A'), p('b', 'B'), p('c', 'C')];
    const local = [p('a', 'A'), p('b', 'B — печатаю'), p('c', 'C')];
    const remote = [p('a', 'A от соавтора'), p('b', 'B'), p('x', 'новый'), p('c', 'C')];
    assert.deepEqual(texts(mergeBlocks(base, local, remote)), ['a:A от соавтора', 'b:B — печатаю', 'x:новый', 'c:C']);
});

test('удаления и новые блоки с обеих сторон', () => {
    const base = [p('a', 'A'), p('b', 'B'), p('c', 'C')];
    const local = [p('a', 'A'), p('n', 'мой'), p('c', 'C — правлю')];
    const remote = [p('b', 'B'), p('c', 'C')];
    // a удалил соавтор (здесь не правили) — исчезает; b удалён здесь; c правлю я; мой новый блок — после своего соседа.
    assert.deepEqual(texts(mergeBlocks(base, local, remote)), ['n:мой', 'c:C — правлю']);
    // Соавтор удалил блок, который здесь правят, — он остаётся.
    assert.deepEqual(texts(mergeBlocks(base, [p('a', 'A!'), p('b', 'B'), p('c', 'C')], [p('b', 'B'), p('c', 'C')])), ['a:A!', 'b:B', 'c:C']);
});

test('перестановка: своя сохраняется, если соавтор порядок не менял', () => {
    const base = [p('a', 'A'), p('b', 'B'), p('c', 'C')];
    assert.deepEqual(texts(mergeBlocks(base, [p('c', 'C'), p('a', 'A'), p('b', 'B')], [p('a', 'A'), p('b', 'B2'), p('c', 'C')])), ['c:C', 'a:A', 'b:B2']);
    assert.deepEqual(texts(mergeBlocks(base, [p('a', 'A1'), p('b', 'B'), p('c', 'C')], [p('b', 'B'), p('a', 'A'), p('c', 'C')])), ['b:B', 'a:A1', 'c:C']);
});

test('нормализация редактора не считается своей правкой', () => {
    const base = [p('a', 'A&nbsp;')], local = [p('a', 'A ')], remote = [p('a', 'A — соавтор')];
    assert.deepEqual(texts(mergeBlocks(base, local, remote)), ['a:A ']);
    assert.deepEqual(texts(mergeBlocks(base, local, remote, () => true)), ['a:A — соавтор']);
});

test('курсор остаётся у своего текста, когда соавтор пишет рядом', () => {
    assert.equal(shift('Привет мир', 'Ой, Привет мир', 7), 11);   // вставка перед курсором — курсор сдвигается
    assert.equal(shift('Привет мир', 'Привет мир!', 6), 6);       // вставка после — не двигается
    assert.equal(shift('Привет', 'Привет всем', 6), 6);           // дописали в точку курсора — курсор перед чужим текстом
    assert.equal(shift('один два три', 'один три', 7), 5);        // слово под курсором удалили
});
