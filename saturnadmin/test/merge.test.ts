import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mergeContent, mergePage } from '../src/merge.ts';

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
    assert.throws(() => merged({items: ['a', 'b']}, {items: ['A', 'b']}, {items: ['B', 'b']}), {status: 409});
});
