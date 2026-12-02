// Сторож дизайн-системы: облик задаётся токенами из editor/tokens.css, а не литералами в стилях экранов.
// Если тест упал — замените значение токеном (var(--radius-*), var(--text-*), var(--ease-out)/var(--spring), var(--dur-*)).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { resolve } from 'node:path';

const root = resolve(import.meta.dirname, '../..');
const STYLES = ['saturnadmin/public/admin.css', 'saturnweb/app.css', 'saturnweb/editor/editor.css', 'saturnweb/editor/discussion.css', 'saturnmacos/Resources/editor/editor.css', 'saturnmacos/Resources/editor/discussion.css'];
const read = (p: string) => readFileSync(resolve(root, p), 'utf8');
const lines = (css: string, re: RegExp) => css.split('\n').map((l, i) => [i + 1, l] as const).filter(([, l]) => re.test(l)).map(([n, l]) => `${n}: ${l.trim().slice(0, 140)}`);

test('токены: одинаковые копии для веба, редактора macOS и админки', () => {
  assert.equal(read('saturnweb/editor/tokens.css'), read('saturnmacos/Resources/editor/tokens.css'));
  assert.equal(read('saturnweb/editor/tokens.css'), read('saturnadmin/public/tokens.css'));
  for (const p of ['saturnweb/editor/index.html', 'saturnmacos/Resources/editor/index.html']) assert.match(read(p), /href="tokens\.css"/);
  assert.match(read('saturnweb/app.css'), /^@import url\("editor\/tokens\.css"\);/);
});

for (const p of STYLES) {
  test(`стили без литеральных радиусов, кривых и размеров шрифта: ${p}`, () => {
    const css = read(p);
    assert.deepEqual(lines(css, /border(?:-[a-z]+)*-radius\s*:[^;]*\b(?!0px)\d*\.?\d+px/), [], 'радиус — var(--radius-*)');
    assert.deepEqual(lines(css, /cubic-bezier\(/), [], 'кривая — var(--ease-out), var(--ease-in-out) или var(--spring)');
    assert.deepEqual(lines(css, /font-size\s*:\s*(?:9\.[5-9]|[1-5]\d(?:\.\d+)?|6[0-4])px/), [], 'размер шрифта — var(--text-*)');
    // Одно семейство — var(--sans), код — var(--code). Шрифты, которые пользователь выбирает для своего текста (.sc-f-*), — можно.
    assert.deepEqual(lines(css, /font-family\s*:[^;]*(?:Georgia|Times|"New York"|ui-serif|Iowan)/i).filter((l) => !l.includes('.sc-f-')), [], 'одно семейство — var(--sans)');
    assert.deepEqual(lines(css, /font-style\s*:\s*italic/).filter((l) => !/em\b|\bi\b|blockquote|cite|\.it\b|\.sc-i|\.hljs/.test(l)), [], 'курсив — только для текста пользователя');
  });
}
