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
