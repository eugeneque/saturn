import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
process.env.DATA_DIR = mkdtempSync(join(tmpdir(), 'saturn-native-e2e-'));
const { createApp } = await import('../../src/app.ts');
const { run } = await import('../../src/db.ts');
const { createSession } = await import('../../src/auth.ts');
const { savePage } = await import('../../src/workspace.ts');
const users = ['native-a', 'native-b'];
const tokens = users.map(id => {
    run('INSERT INTO users(id, email, created_at, onboarded_at) VALUES(?, ?, ?, ?)', id, `${id}@test.local`, Date.now(), Date.now());
    run("INSERT INTO beta_requests(user_id, status, created_at) VALUES(?, 'approved', ?)", id, Date.now());
    return createSession('app', id, '', 'macos');
});
run("INSERT INTO w_records(user_id, kind, id, data, sort, updated_at) VALUES(?, 'space', 'native-team', ?, 0, ?)", users[0], JSON.stringify({name:'Native team'}), Date.now());
run('INSERT INTO w_space_members(owner_id, space_id, user_id) VALUES(?, ?, ?)', users[0], 'native-team', users[1]);
savePage(users[0], 'native-shared', { spaceId:'native-team', title:'Shared', content:JSON.stringify({blocks:[
    {id:'a',type:'paragraph',data:{text:'Alpha'}},{id:'b',type:'paragraph',data:{text:'Beta'}}
]}) });
const server = createApp();
server.listen(0, '127.0.0.1', () => process.stdout.write(JSON.stringify({url:`http://127.0.0.1:${(server.address() as any).port}/`, tokens}) + '\n'));
process.on('SIGTERM', () => server.close(() => process.exit(0)));
