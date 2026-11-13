import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mergeContent, mergePage } from '../src/merge.ts';

test('заголовок при одновременной правке — последний вариант', () => {
    assert.deepEqual(mergePage({title: ''}, {title: 'Second'}, {title: 'First'}), {title: 'Second'});
    assert.deepEqual(mergePage({title: 'A'}, {title: 'A'}, {title: 'First'}), {title: 'First'});
});
test('метаданные перемещения не склеиваются как текст', () => {
    assert.throws(() => mergePage({spaceId:'abc'}, {spaceId:'xbc'}, {spaceId:'aby'}), {status:409});
    assert.deepEqual(mergePage({spaceId:'abc'}, {spaceId:'abc'}, {spaceId:'aby'}), {spaceId:'aby'});
});
test('некорректная структура документа даёт конфликт вместо ошибки сервера', () => {
    assert.throws(() => mergeContent('null', '{"blocks":[]}', '{"blocks":[{"id":"x"}]}'), {status:409});
});

const block = (data: object) => JSON.stringify({blocks: [{id: 'list', type: 'list', data}]});
const merged = (base: object, local: object, remote: object) => JSON.parse(mergeContent(block(base), block(local), block(remote))).blocks[0].data;

test('списки: независимые пункты и вложенные правки объединяются', () => {
    const base = {style: 'checklist', items: [
        {content: 'Первая', meta: {checked: false}, items: []},
        {content: 'Вторая', meta: {checked: false}, items: [{content: 'Вложенная', meta: {checked: false}, items: []}]},
    ]};
    const local = structuredClone(base), remote = structuredClone(base);
    local.items[0].meta.checked = true;
    remote.items[1].items[0].content = 'Вложенная изменена';
    assert.deepEqual(merged(base, local, remote).items, [
        {content: 'Первая', meta: {checked: true}, items: []},
        {content: 'Вторая', meta: {checked: false}, items: [{content: 'Вложенная изменена', meta: {checked: false}, items: []}]},
    ]);
});

test('списки и таблицы: независимые вставки и ячейки не конфликтуют', () => {
    assert.deepEqual(merged({items: ['a', 'c']}, {items: ['a', 'b', 'c']}, {items: ['a', 'c', 'd']}).items, ['a', 'b', 'c', 'd']);
    const base = {withHeadings: true, content: [['a', 'b'], ['c', 'd']]};
    const local = structuredClone(base), remote = structuredClone(base);
    local.content[0][0] = 'A'; remote.content[1][1] = 'D';
    assert.deepEqual(merged(base, local, remote).content, [['A', 'b'], ['c', 'D']]);
});

test('массивы с id: разные элементы объединяются, параллельный порядок остаётся конфликтом', () => {
    const base = {rows: [{id: 'a', value: 1}, {id: 'b', value: 2}]};
    const local = structuredClone(base), remote = structuredClone(base);
    local.rows[0].value = 3; remote.rows[1].value = 4;
    assert.deepEqual(merged(base, local, remote).rows, [{id: 'a', value: 3}, {id: 'b', value: 4}]);
    assert.throws(() => merged(base, {...base, rows: [base.rows[1], base.rows[0]]}, remote), {status: 409});
});

test('пересекающиеся изменения массива по-прежнему требуют восстановления', () => {
    // Одну строку правили оба: сохраняются оба варианта, без остановки сохранения.
    assert.deepEqual(merged({items: ['a', 'b']}, {items: ['A', 'b']}, {items: ['B', 'b']}).items, ['BA', 'b']);
});

test('комментарии к тексту: новые обсуждения, ответы и решение с двух сторон объединяются', () => {
    const page = (comments: object[]) => JSON.stringify({ blocks: [{ id: 'b', type: 'paragraph', data: { text: 'x' } }], comments });
    const c1 = { id: 'c1', author: { id: 'a', name: 'А' }, text: 'Первый', at: 1, replies: [] as object[] };
    const base = page([c1]);
    const local = page([{ ...c1, replies: [{ id: 'r1', author: { id: 'b', name: 'Б' }, text: 'Ответ', at: 2 }] }, { id: 'c2', author: { id: 'b', name: 'Б' }, text: 'Второй', at: 3, replies: [] }]);
    const remote = page([{ ...c1, resolved: { by: { id: 'a', name: 'А' }, at: 4 } }]);
    const out = JSON.parse(mergeContent(base, local, remote)).comments;
    assert.deepEqual(out.map((c: any) => c.id), ['c1', 'c2']);
    assert.equal(out[0].replies.length, 1);
    assert.equal(out[0].resolved.at, 4);
    // Первое обсуждение на странице без комментариев у другой стороны не теряется.
    const first = JSON.parse(mergeContent(page([]).replace(',"comments":[]', ''), page([c1]), JSON.stringify({ blocks: [{ id: 'b', type: 'paragraph', data: { text: 'y' } }] })));
    assert.equal(first.comments.length, 1);
    assert.equal(first.blocks[0].data.text, 'y');
});

test('живая правка одного абзаца: обе вставки сохраняются', () => {
    const para = (text: string) => JSON.stringify({blocks: [{id: 'p', type: 'paragraph', data: {text}}]});
    const text = (doc: string) => JSON.parse(doc).blocks[0].data.text;
    // Оба дописали в конец абзаца — сначала текст, который сервер уже принял.
    assert.equal(text(mergeContent(para('Привет'), para('Привет, мир'), para('Привет всем'))), 'Привет всем, мир');
    // Разные места одного абзаца.
    assert.equal(text(mergeContent(para('один два три'), para('один ДВА три'), para('один два три четыре'))), 'один ДВА три четыре');
    // Один стёр слово, другой исправил его: остаётся исправленное слово, набранное не теряется.
    assert.equal(text(mergeContent(para('кот спит'), para('кот '), para('кот спал'))), 'кот спал');
    // Стёр слово, а соавтор дописал после него — обе правки.
    assert.equal(text(mergeContent(para('кот спит'), para('кот '), para('кот спит долго'))), 'кот  долго');
    // Заменили одно и то же по-разному — оба варианта подряд, сохранение не останавливается.
    assert.equal(text(mergeContent(para('один два'), para('ИНАЧЕ два'), para('ОДИН два'))), 'ОДИНИНАЧЕ два');
});
