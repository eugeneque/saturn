import type { Transporter } from 'nodemailer';
import { config, downloadUrl } from './config.ts';

export interface Mail { to: string; subject: string; text: string }

/** Без SMTP письма копятся здесь (и печатаются в консоль) — так их видят тесты и разработка. */
export const outbox: Mail[] = [];
let transport: Transporter | undefined;

export async function sendMail(m: Mail) {
    if (!config.smtpUrl) {
        outbox.push(m);
        if (outbox.length > 50) outbox.shift();
        console.log(`[mail] → ${m.to}: ${m.subject}\n${m.text}\n`);
        return;
    }
    transport ??= (await import('nodemailer')).createTransport(config.smtpUrl);
    await transport.sendMail({ from: config.mailFrom, ...m });
}

export const codeMail = (to: string, code: string, admin: boolean): Mail => ({
    to,
    subject: `${code} — код входа в ${admin ? 'админку ' : ''}Saturn`,
    text: `Ваш код: ${code}\n\nОн действует 10 минут. Если вы не входили в Saturn, просто проигнорируйте письмо.`,
});

export const approvedMail = (to: string, until: number | null | undefined): Mail => ({
    to,
    subject: 'Вы в бете Saturn',
    text:
        'Здравствуйте!\n\nМы открыли вам доступ к тестированию Saturn.' +
        (until === undefined ? '' : until === null ? ' Saturn Pro подключён бессрочно.' : ` Saturn Pro подключён до ${new Date(until).toLocaleDateString('ru-RU', { timeZone: config.timeZone })}.`) +
        `\n\nСкачайте Saturn для macOS: ${downloadUrl}\n` +
        'Откройте приложение и войдите по этой почте — придёт код. При первом входе Saturn предложит настроить профиль и пространства.\n\nКоманда Saturn',
});
