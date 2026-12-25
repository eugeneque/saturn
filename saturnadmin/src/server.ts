import { createApp } from './app.ts';
import { runAutomations } from './automation.ts';
import { config } from './config.ts';
import { db } from './db.ts';
import { prepareModels } from './transcribe.ts';

if (config.adminEmails.length === 0) console.warn('ADMIN_EMAILS пуст — войти в админку никто не сможет.');
if (config.ldap) {
    console.log(`Вход через LDAP: ${config.ldap.url}`);
    if (config.ldap.url.startsWith('ldap:') && !config.ldap.startTls) console.warn('LDAP без шифрования: пароли идут по сети открыто. Используйте ldaps:// или LDAP_STARTTLS=1.');
} else {
    console.log('LDAP не настроен — пользователей и пароли заводят в админке.');
    if (!config.adminPassword) console.warn('ADMIN_PASSWORD не задан — на новом сервере войти в админку будет нечем.');
}

// Модели Whisper (~575 МБ) скачиваются один раз в DATA_DIR/models, пока сервер уже работает.
void prepareModels();

const server = createApp().listen(config.port, config.host, () => {
    console.log(`Artifact Admin: http://${config.host}:${config.port}/admin  (данные: ${config.dataDir})`);
});

// Условия таскфлоу («Если задача висит в статусе больше недели…»): проверка при старте и раз в 10 минут.
const sweep = () => { try { runAutomations(); } catch (e) { console.error('Условия таскфлоу:', e); } };
setTimeout(sweep, 15_000).unref();
setInterval(sweep, 10 * 60_000).unref();

for (const sig of ['SIGINT', 'SIGTERM'] as const) {
    process.on(sig, () => server.close(() => (db.close(), process.exit(0))));
}
