import assert from 'node:assert/strict';
import { test } from 'node:test';

const values = new Map<string, string>();
(globalThis as any).localStorage = { getItem: (k: string) => values.get(k) ?? null, setItem: (k: string, v: string) => values.set(k, v), removeItem: (k: string) => values.delete(k) };
values.set('saturn.me', JSON.stringify({ user: { id: 'web-test' } }));
(globalThis as any).window = { addEventListener() {} };
(globalThis as any).document = { createElement: () => ({ style: {}, appendChild() {}, remove() {} }), body: { appendChild() {} } };
const page = { id: 'p', spaceId: 's', folderId: null, title: 'Title', icon: '', cover: '', content: '{"blocks":[]}', sort: 1, created: 1, updated: 1 };
let rejected = false;
let sent: any;
(globalThis as any).fetch = async (url: string, options: any) => {
    if (url === '/v1/w/pages/p' && options.method === 'GET') return new Response(JSON.stringify(page), { status: 200 });
    if (url === '/v1/w/pages/p/merge') {
        sent = JSON.parse(options.body);
        if (rejected) return new Response(JSON.stringify({error:'Конфликт', code:'edit_conflict'}), {status:409});
        return new Response(JSON.stringify({ ...page, ...sent.patch, updated: 2 }), { status: 200 });
    }
    throw new Error(`Unexpected request ${url}`);
};
// @ts-expect-error Веб-клиент написан на JavaScript без деклараций.
const S = await import('../../saturnweb/src/store.js');

test('web отправляет исходную версию и сохраняет черновик при конфликте', async () => {
    S.db.pages = [{...page}];
    await S.loadPage('p');
    S.savePage('p', {content:'{"blocks":[{"id":"x"}]}'});
    await S.flushPages();
    assert.equal(sent.base.content, page.content);
    assert.equal(sent.patch.content, '{"blocks":[{"id":"x"}]}');
    assert.equal(values.has('saturn.pageDraft.web-test.p'), false);
    rejected = true;
    S.savePage('p', {content:'{"blocks":[{"id":"x","type":"paragraph"}]}'});
    await S.flushPages();
    assert.equal(S.pageSaveError('p'), true);
    const saved = JSON.parse([...values.entries()].find(([k]) => k.startsWith('saturn.pageDraft.v2.web-test.p.'))![1]);
    assert.equal(saved.base.content, '{"blocks":[{"id":"x"}]}');
    assert.equal(saved.patch.content, '{"blocks":[{"id":"x","type":"paragraph"}]}');
});
