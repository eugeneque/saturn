import { createApp } from './app.ts';
import { config } from './config.ts';
import { db } from './db.ts';

if (config.adminEmails.length === 0) console.warn('ADMIN_EMAILS пуст — войти в админку никто не сможет.');
if (!config.smtpUrl) console.warn('SMTP_URL не задан — письма (и коды входа) печатаются в консоль.');

const server = createApp().listen(config.port, config.host, () => {
    console.log(`Saturn Admin: http://${config.host}:${config.port}/admin  (данные: ${config.dataDir})`);
});

for (const sig of ['SIGINT', 'SIGTERM'] as const) {
    process.on(sig, () => server.close(() => (db.close(), process.exit(0))));
}
