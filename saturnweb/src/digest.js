// Дайджест для Widget Polygon: реальные письма, приглашения и уведомления веб-приложения.
// Саммари пишет встроенная в браузер LanguageModel, а если её нет — подключённая модель.
import { complete, defaultModel } from './ai.js';
import { api } from './api.js';
import { mail, MAIL_PROVIDERS } from './mail.js';
import * as S from './store.js';

const DAY = 86400000;
const plural = (n, one, few, many) => {
  const a = n % 10, b = n % 100;
  return a === 1 && b !== 11 ? one : a >= 2 && a <= 4 && (b < 12 || b > 14) ? few : many;
};
const clip = (s, n) => String(s || '').replace(/\s+/g, ' ').trim().slice(0, n);
const time = (ms) => new Date(ms).toLocaleTimeString('ru', { hour: '2-digit', minute: '2-digit' });
const relativeDay = (ms) => {
  const days = Math.floor((new Date().setHours(0, 0, 0, 0) - new Date(ms).setHours(0, 0, 0, 0)) / DAY);
  return days === 0 ? `сегодня, ${time(ms)}` : days === 1 ? `вчера, ${time(ms)}` : new Date(ms).toLocaleDateString('ru', { day: 'numeric', month: 'long' });
};

async function browserComplete(system, prompt) {
  const LM = globalThis.LanguageModel;
  if (LM?.availability && LM?.create) {
    try {
      if (await LM.availability() === 'available') {
        const session = await LM.create({ initialPrompts: [{ role: 'system', content: system }] });
        try { return await session.prompt(prompt); } finally { session.destroy?.(); }
      }
    } catch { /* используем подключённую модель */ }
  }
  if (!defaultModel()) throw new Error('Подключите модель в «Приложениях» или включите встроенную модель браузера.');
  return complete(system, prompt);
}

function mailSummary(text) {
  const clean = String(text || '').trim().replace(/^```(?:json)?\s*|\s*```$/g, '');
  try {
    const value = JSON.parse(clean);
    return { summary: clip(value.summary, 500), points: Array.isArray(value.points) ? value.points.map(x => clip(x, 180)).filter(Boolean).slice(0, 3) : [] };
  } catch {
    const match = clean.match(/\{[\s\S]*\}/);
    if (match) {
      try {
        const value = JSON.parse(match[0]);
        return { summary: clip(value.summary, 500), points: Array.isArray(value.points) ? value.points.map(x => clip(x, 180)).filter(Boolean).slice(0, 3) : [] };
      } catch { /* ниже — обычный текст */ }
    }
    return { summary: clip(clean, 500), points: [] };
  }
}

// Логотипы почтовых сервисов — те же, что в «Приложениях»; адрес абсолютный, чтобы картинку нашёл и редактор в iframe.
const LOGO_TINTS = { yandex: '#FC3F1D', mailru: '#0077FF', icloud: '#3693F3' };
function providerLogo(account) {
  const p = MAIL_PROVIDERS[account?.provider];
  if (!p?.logo) return null;
  return { url: new URL(`connectors/${p.logo}.svg`, location.href).href, tint: LOGO_TINTS[p.logo] || '', title: p.title };
}

/** Карточка одного ящика: письма за сегодня только из него, его адрес и логотип его сервиса. */
async function mailCard(messages, force, account) {
  const accounts = S.db.mailAccounts.length;
  const unread = messages.filter(m => !m.seen).length;
  const base = {
    kind: 'mail', status: 'empty', title: 'Почта сегодня', metric: String(messages.length), unread, connected: accounts > 0,
    accountId: account?.id || '', account: account?.email || '', provider: account?.provider || '', logo: providerLogo(account),
    meta: `${messages.length} ${plural(messages.length, 'письмо', 'письма', 'писем')}`,
    summary: accounts ? 'Сегодня писем нет — можно спокойно заняться другими делами.' : 'Подключите почтовый ящик, и здесь появится краткий обзор писем за день.',
    points: [], items: messages.slice(0, 3).map(m => ({ from: m.fromName || m.fromAddr, subject: m.subject, snippet: m.snippet, time: time(m.date), seen: !!m.seen })),
  };
  if (!messages.length) return base;
  const key = (account?.id || '') + '#' + messages.map(m => `${m.id}:${m.seen ? 1 : 0}`).join('|');
  mailCard.cache ||= new Map();
  if (!force && mailCard.cache.has(key)) return { ...base, ...mailCard.cache.get(key) };
  try {
    const prompt = messages.slice(0, 20).map(m => `От: ${m.fromName || m.fromAddr}\nТема: ${m.subject}\nВремя: ${time(m.date)}\nТекст: ${clip(m.snippet, 1200)}`).join('\n\n');
    const answer = await browserComplete(
      'Ты составляешь короткий дайджест почты на русском. Верни только JSON {"summary":"…","points":["…"]}. summary — один связный абзац до 45 слов о главном за день. points — до 3 важных конкретных пунктов: что требует внимания, решения или ответа. Не выдумывай факты и сроки.',
      `Письма за сегодня, сначала новые:\n\n${prompt}`);
    const value = mailSummary(answer);
    mailCard.cache.set(key, value);
    if (mailCard.cache.size > 20) mailCard.cache.delete(mailCard.cache.keys().next().value);
    return { ...base, ...value, status: 'ok' };
  } catch (e) {
    return { ...base, status: 'model', summary: e.message, points: [] };
  }
}

export async function digestData(force = false) {
  if (!mail.messages.length && S.db.mailAccounts.length) await mail.reload().catch(() => {});
  const now = new Date();
  const messages = mail.messages.filter(m => new Date(m.date).toDateString() === now.toDateString()).sort((a, b) => b.date - a.date);
  const notifications = (await api('/v1/w/notifications').catch(() => ({ notifications: S.db.notifications || [] }))).notifications || [];
  // По карточке на каждый подключённый ящик: подпись, логотип и письма принадлежат одному и тому же ящику.
  const accounts = S.db.mailAccounts;
  const mails = accounts.length
    ? await Promise.all(accounts.map((a) => mailCard(messages.filter((m) => m.accountId === a.id), force, a)))
    : [await mailCard([], force, null)];
  return {
    mail: mails[0],
    mails,
    invitations: S.db.invitations.slice(0, 3).map(i => ({
      id: i.id, kind: 'invitation', actor: i.senderName || i.senderEmail, target: i.spaceName, icon: i.spaceIcon || '',
      projects: (i.projects || []).map(id => S.folder(id)?.name).filter(Boolean), created: i.created,
    })),
    notifications: notifications.filter(n => !n.read).slice(0, 3).map(n => ({
      id: n.id, kind: n.kind || 'reply', actor: n.actor?.name || 'Участник', photo: n.actor?.photo || '', at: relativeDay(n.created),
      taskId: n.taskId || '', taskKey: n.taskKey || '', taskTitle: n.taskTitle || '', pageId: n.pageId || '', commentId: n.commentId || '',
      title: n.pageTitle || n.taskTitle || '', preview: clip(n.preview, 160),
    })),
  };
}
