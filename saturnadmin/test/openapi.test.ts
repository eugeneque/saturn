import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Router } from '../src/http.ts';
import { openApiSpec } from '../src/openapi.ts';

test('OpenAPI строится из маршрутов', () => {
    const r = new Router().on('POST', '/v1/w/invites/:id/respond', (c) => c.body.action);
    const spec = openApiSpec([r]) as any;
    const op = spec.paths['/v1/w/invites/{id}/respond'].post;
    assert.equal(op.parameters[0].name, 'id');
    assert.ok('action' in op.requestBody.content['application/json'].schema.properties);
});
