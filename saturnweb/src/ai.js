// Модели ИИ: Claude и OpenAI — через сервер (ключ хранится там), Ollama — прямо из браузера к localhost.
// Аналог Apps/Integrations.swift: действия над страницей, разрешения и модель по умолчанию.
import { api } from './api.js';
import { db, setting } from './store.js';

export const PROVIDERS = {
  anthropic: { title: 'Claude', subtitle: 'Anthropic API · ключ из console.anthropic.com', models: ['claude-opus-5-5', 'claude-sonnet-5-5', 'claude-haiku-5-5'], needsKey: true },
  openai: { title: 'OpenAI', subtitle: 'OpenAI API · ключ из platform.openai.com', models: [], needsKey: true },
  custom: { title: 'другой провайдер', subtitle: 'Любой API, совместимый с OpenAI: RouterAI, OpenRouter, DeepSeek и другие', models: [], needsKey: true },
  ollama: { title: 'Ollama', subtitle: 'Локальные модели · данные не покидают компьютер', models: [], needsKey: false },
};

const NAMES = { 'claude-opus-5-5': 'Claude Opus 5.5', 'claude-sonnet-5-5': 'Claude Sonnet 5.5', 'claude-haiku-5-5': 'Claude Haiku 5.5' };
export const modelTitle = (m) => NAMES[m?.model] || (m?.provider === 'custom' && m.name ? `${m.model} · ${m.name}` : m?.model) || 'Модель';

export function defaultModel() {
  const id = setting('ai.default');
  return db.models.find((m) => m.id === id) || db.models[0] || null;
}

export const ACTIONS = {
  summarize: { title: 'Кратко пересказать', icon: 'list-minus', detail: 'Читает страницу и дописывает в конец краткий пересказ в 3–6 пунктах.',
    system: ' Перескажи страницу в 3–6 пунктах, сохранив факты и цифры.' },
  improve: { title: 'Улучшить текст', icon: 'wand-sparkles', detail: 'Переписывает текст яснее и короче; результат добавляется под страницей.',
    system: ' Перепиши текст страницы яснее и короче, сохранив смысл и структуру заголовков.' },
  tasks: { title: 'Выписать задачи', icon: 'list-checks', detail: 'Находит задачи и договорённости и добавляет их чек-листом.',
    system: ' Выпиши из страницы все задачи и договорённости чек-листом «- [ ] …». Если задач нет, напиши одну строку: «Задач не найдено».' },
  questions: { title: 'Вопросы для повторения', icon: 'message-circle-question', detail: 'Составляет 5 вопросов для самопроверки с краткими ответами.',
    system: ' Составь 5 вопросов для самопроверки по странице, под каждым — краткий ответ.' },
};
const BASE = 'Ты помогаешь вести личную базу знаний. Отвечай на языке страницы. Пиши Markdown без вступлений и без заключений.';
export const actionSystem = (a) => BASE + ACTIONS[a].system;

/** Разрешение действия для провайдера: off | ask | allow (по умолчанию — разрешено). */
export const permission = (action, provider) => setting(`connector.${provider}.tool.${action}`) || 'allow';

export function snippetSystem(action) {
  const base = 'Ты редактируешь фрагмент заметки. Верни только итоговый текст фрагмента — без кавычек, пояснений и Markdown.';
  return base + ({ shorter: ' Сократи фрагмент примерно вдвое, сохранив смысл.', fix: ' Исправь орфографию, пунктуацию и грамматику, ничего больше не меняя.',
    translate: ' Если фрагмент на русском — переведи на английский, иначе — на русский.' }[action] || ' Сделай фрагмент яснее и точнее, сохранив смысл, язык и примерную длину.');
}

const ollamaBase = (s) => (s || 'http://localhost:11434').replace(/[/\s]+$/, '');

export async function ollamaModels(baseURL) {
  try {
    const r = await fetch(ollamaBase(baseURL) + '/api/tags', { signal: AbortSignal.timeout(5000) });
    return ((await r.json()).models || []).map((m) => m.name);
  } catch {
    return [];
  }
}

export async function complete(system, prompt, model = defaultModel()) {
  if (!model) throw new Error('Подключите модель в «Приложениях» — и Artifact сможет обрабатывать текст.');
  if (model.provider === 'ollama') {
    let r;
    try {
      r = await fetch(ollamaBase(model.baseURL) + '/api/chat', {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ model: model.model, stream: false, messages: [{ role: 'system', content: system }, { role: 'user', content: prompt }] }),
      });
    } catch {
      throw new Error('Ollama не отвечает. Запустите её с OLLAMA_ORIGINS, разрешающим этот сайт.');
    }
    const j = await r.json().catch(() => ({}));
    if (!r.ok || !j.message?.content) throw new Error(j.error || 'Пустой ответ модели');
    return j.message.content;
  }
  return (await api('/v1/w/ai/complete', { model: model.id, system, prompt })).text;
}

/** Есть ли хоть какая-то модель — для автоматики (названия событий, саммари встреч). */
export const hasModel = () => db.models.length > 0;
