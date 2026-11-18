import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

process.env.DATA_DIR = mkdtempSync(join(tmpdir(), 'saturn-rules-'));
const { run } = await import('../src/db.ts');
const { putRecord, record } = await import('../src/workspace.ts');
const { runAutomations, nextPriority } = await import('../src/automation.ts');
const { cleanProjectConfig } = await import('../src/workitems.ts');

const DAY = 86_400_000;

test('приоритет двигается по шкале и не выходит за края', () => {
    assert.equal(nextPriority('low', 'up'), 'medium');
    assert.equal(nextPriority('high', 'up'), 'high');
    assert.equal(nextPriority(undefined, 'up'), 'low');
    assert.equal(nextPriority('low', 'down'), 'none');
    assert.equal(nextPriority('medium', 'set', 'high'), 'high');
});

test('условие «в статусе больше недели» меняет приоритет и статус один раз', () => {
    run('INSERT INTO users(id, email, name, created_at, onboarded_at) VALUES(?, ?, ?, ?, ?)', 'o', 'o@test.local', 'Олег', Date.now(), Date.now());
    putRecord('o', 'space', 's', { name: 'S', type: 'team' });
    const wf = {
        id: 'w1', name: 'Поток', initial: 'todo', statuses: ['todo', 'progress', 'review'], transitions: { todo: ['progress'], progress: ['review'] },
        rules: [
            { id: 'r1', name: 'Застряла', status: 'progress', conditions: [{ kind: 'stale', days: 7 }], actions: [{ kind: 'priority', mode: 'up' }, { kind: 'status', to: 'review' }] },
            { id: 'bad', status: 'nope', conditions: [{ kind: 'stale', days: 1 }], actions: [{ kind: 'status', to: 'todo' }] },
        ],
    };
    const data: Record<string, any> = { workflows: [wf] };
    cleanProjectConfig(data);
    const rules = data.workflows[0].rules;
    assert.equal(rules.length, 1, 'правило с неизвестным статусом отброшено');
    putRecord('o', 'folder', 'p', { name: 'P', type: 'project', spaceId: 's', typeConfig: { task: { workflow: 'w1' } }, workflows: [{ ...wf, rules }] });
    putRecord('o', 'task', 't1', { title: 'Старая', projectId: 'p', status: 'progress', priority: 'low' });
    putRecord('o', 'task', 't2', { title: 'Свежая', projectId: 'p', status: 'progress', priority: 'low' });

    assert.equal(runAutomations(Date.now()), 0, 'свежие задачи не трогаем');
    assert.equal(runAutomations(Date.now() + 8 * DAY), 2);
    const t = record('o', 'task', 't1')!;
    assert.equal(t.priority, 'medium');
    assert.equal(t.status, 'review');
    assert.ok(t.history.some((e: any) => e.type === 'automation' && e.rule === 'r1'));
    assert.equal(runAutomations(Date.now() + 30 * DAY), 0, 'повторно не срабатывает');
});
