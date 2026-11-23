import type { Transporter } from 'nodemailer';
import { esc } from './admin/html.ts';
import { config, downloadUrl } from './config.ts';

/** html — необязательная версия с кнопкой; text уходит всегда, его читают простые клиенты и тесты. */
export interface Mail { to: string; subject: string; text: string; html?: string }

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
    subject: `${code} — код входа в ${admin ? 'админку ' : ''}Artifact`,
    text: `Ваш код: ${code}\n\nОн действует 10 минут. Если вы не входили в Artifact, просто проигнорируйте письмо.`,
});

/** Код в начале темы: так его видно в уведомлении, и macOS предлагает подставить его в поле кода. */
export const loginMail = (to: string, code: string, url: string, device: string): Mail => {
    const where = device ? ` на «${device}»` : '';
    return {
        to,
        subject: `${code} — вход в Artifact`,
        text:
            `Чтобы войти в Artifact${where}, откройте ссылку и нажмите «Войти»:\n${url}\n\n` +
            `Или введите код в приложении: ${code}\n\n` +
            'Ссылка и код действуют 10 минут. Если вы не входили в Artifact, просто проигнорируйте письмо.',
        html: `<div style="font-family:-apple-system,Segoe UI,Roboto,sans-serif;font-size:15px;line-height:1.5;color:#1a1a1a;max-width:460px">
<p>Чтобы войти в Artifact${esc(where)}, нажмите кнопку:</p>
<p style="margin:24px 0"><a href="${esc(url)}" style="display:inline-block;background:#14131a;color:#ecebe4;text-decoration:none;padding:12px 28px;border-radius:10px;font-weight:600">Войти в Artifact</a></p>
<p>Или введите код в приложении:</p>
<p style="font-size:28px;letter-spacing:6px;font-weight:600;margin:8px 0 24px">${code}</p>
<p style="color:#777;font-size:13px">Ссылка и код действуют 10 минут. Если вы не входили в Artifact, просто проигнорируйте письмо.</p>
</div>`,
    };
};

export const approvedMail = (to: string, until: number | null | undefined): Mail => ({
    to,
    subject: 'Вы в бете Artifact',
    text:
        'Здравствуйте!\n\nМы открыли вам доступ к тестированию Artifact.' +
        (until === undefined ? '' : until === null ? ' Artifact Pro подключён бессрочно.' : ` Artifact Pro подключён до ${new Date(until).toLocaleDateString('ru-RU', { timeZone: config.timeZone })}.`) +
        `\n\nВойти в веб-версию Artifact: ${config.publicUrl}/app/\nЕсли экран ожидания уже открыт, доступ появится автоматически.\n\nСкачайте Artifact для macOS: ${downloadUrl}\n` +
        'Откройте приложение и войдите по этой почте — придёт письмо с кнопкой «Войти». При первом входе Artifact предложит настроить профиль и пространства.\n\n' +
        // Сборки не нотаризованы (нет Developer ID): macOS дважды спрашивает разрешение — при запуске и при первом обновлении.
        'Artifact пока в бете, и macOS попросит два разрешения — один раз каждое:\n' +
        '• при первом запуске: Системные настройки → Конфиденциальность и безопасность → «Всё равно открыть»;\n' +
        '• при первом обновлении: там же → «Управление приложениями» → включить Artifact. Дальше Artifact обновляется сам.\n\nКоманда Artifact',
});
