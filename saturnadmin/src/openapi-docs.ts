/**
 * Ручные описания для OpenAPI: то, что нельзя вывести из регистрации маршрутов — типы полей, схемы ответов, ошибки.
 * Ключ — `'METHOD /путь/:с/параметрами'` ровно так, как маршрут зарегистрирован. Маршруты без записи остаются
 * в схеме с автоматическим описанием (путь, метод, имена полей тела).
 */
type Schema = Record<string, unknown>;
export interface OpDoc {
    summary: string;
    description?: string;
    tag?: string;
    /** Публичный метод: токен не нужен. */
    public?: boolean;
    body?: Schema;
    query?: { name: string; description: string; required?: boolean; schema?: Schema }[];
    response?: Schema;
    /** Тип содержимого ответа, если не application/json. */
    mime?: string;
    /** Статус успеха, если не 200. */
    status?: number;
    /** Дополнительные ошибки: код → пояснение. */
    errors?: Record<number, string>;
}

const str = (description?: string, extra: Schema = {}): Schema => ({ type: 'string', ...(description ? { description } : {}), ...extra });
const int = (description?: string): Schema => ({ type: 'integer', description });
const bool = (description?: string): Schema => ({ type: 'boolean', description });
const arr = (items: Schema, description?: string): Schema => ({ type: 'array', items, ...(description ? { description } : {}) });
const obj = (properties: Record<string, Schema>, required: string[] = [], description?: string): Schema =>
    ({ type: 'object', properties, ...(required.length ? { required } : {}), ...(description ? { description } : {}) });
const ref = (name: string): Schema => ({ $ref: `#/components/schemas/${name}` });
const ok = obj({ ok: bool() }, ['ok']);

export const SCHEMAS: Record<string, Schema> = {
    Error: obj({ error: str('Текст ошибки для пользователя'), code: str('Машинный код, если у ошибки он есть: invite_missing, invite_revoked, invite_expired, edit_conflict, merge_required, blocked') }, ['error']),
    Ok: ok,
    User: obj({ id: str(), email: str(), name: str(), nickname: str(), onboarded: bool() }, ['id', 'email']),
    Me: obj({
        user: ref('User'),
        beta: obj({}, [], 'Статус доступа к бете'),
        plan: obj({ plan: str('free или платный план'), until: { type: ['integer', 'null'], description: 'Окончание плана, мс' } }),
        license: str('Подписанный токен лицензии (Ed25519), проверяется ключом из /v1/license/public-key'),
    }),
    PageMeta: obj({
        id: str(), spaceId: str(), folderId: { type: ['string', 'null'] }, title: str(), icon: str(), cover: str(),
        sort: { type: 'number' }, created: int('мс'), updated: int('мс: версия содержимого, используется для слияния'), changed: int('мс: последняя правка, по ней идёт /changes'),
    }, ['id', 'spaceId', 'title']),
    Page: {
        allOf: [ref('PageMeta'), obj({ content: str('Документ редактора (JSON-строка блоков)'), readOnly: bool('Есть только у страниц, открытых на чтение') })],
    },
    PageInput: obj({
        spaceId: str('Пространство. Для новой страницы обязательно'), folderId: { type: ['string', 'null'], description: 'Папка или проект' },
        title: str(), icon: str(), cover: str(), content: str('JSON-строка блоков редактора'), sort: { type: 'number' }, created: int('мс'),
    }),
    Role: obj({ id: str('a-z, 0-9, _ и -, до 40 символов'), name: str('Например «Тестировщик»'), color: str('#rrggbb'), members: arr(str(), 'id участников пространства') }, ['id', 'name']),
    Workflow: obj({
        id: str(), name: str(), initial: str('Начальный статус'), statuses: arr(str()),
        transitions: { type: 'object', additionalProperties: arr(str()), description: 'из статуса → список допустимых статусов' },
        stageRoles: { type: 'object', additionalProperties: arr(str()), description: 'статус → id ролей, которые работают на этапе (берут задачу и становятся исполнителями)' },
        transitionRoles: { type: 'object', additionalProperties: { type: 'object', additionalProperties: arr(str()) }, description: 'из → в → id ролей, которым разрешён переход. Пустой список — без ограничения' },
        rules: arr(obj({}), 'Условия таскфлоу «Если…» с действиями'),
    }, ['id', 'name']),
    ProjectConfig: obj({
        roles: arr(ref('Role'), 'Роли проекта, до 40'),
        workflows: arr(ref('Workflow'), 'Таскфлоу проекта'),
        customTypes: arr(obj({ id: str(), name: str(), icon: str(), color: str('#rrggbb'), workflow: str('id таскфлоу') }), 'Собственные типы задач'),
        types: arr(str(), 'Включённые типы'),
        typeConfig: { type: 'object', additionalProperties: obj({ required: arr(str()), workflow: str() }), description: 'Настройки по типам: обязательные поля и назначенный таскфлоу' },
        fields: arr(obj({ id: str(), name: str(), kind: str(), options: arr(str()), types: arr(str()), required: bool() }), 'Собственные поля'),
        statuses: arr(obj({ id: str(), name: str(), color: str(), cat: { enum: ['queue', 'active', 'done', 'closed'] } }), 'Собственные статусы'),
        versions: arr(obj({ id: str(), name: str(), date: { type: ['integer', 'null'] }, status: str() })),
        categories: arr(obj({ id: str(), name: str() })),
        templates: arr(obj({ id: str(), name: str(), type: str(), title: str(), notes: str(), priority: str(), tags: arr(str()) })),
        webhooks: arr(obj({ id: str(), url: str(), secret: str(), events: arr(str()), active: bool() })),
        rules: obj({ statusOwnerOnly: bool(), approveModerators: bool(), restrictedTypes: arr(str()), editCreatorOnly: bool() }),
    }, [], 'Настройки проекта. Лежат в данных записи folder с type = project. Меняют только Архитектор и Модераторы'),
    WorkItem: obj({
        title: str(), type: str('Встроенные: epic, story, task, bug, subtask, requirement, clarification, testrun, release — или id собственного типа проекта'),
        status: str('Статус из таскфлоу типа'), notes: str(), priority: { enum: ['none', 'low', 'medium', 'high'] },
        assignee: str('id пользователя'), start: int('мс'), due: int('мс'), tags: arr(str()),
        parentId: { type: ['string', 'null'], description: 'Родитель: сборник (epic) → история (story) → задача/ошибка/требование → подзадача (subtask). Родитель в том же пространстве' },
        relations: arr(obj({ type: { enum: ['relates', 'blocks', 'follows', 'duplicates'] }, to: str('id связанного элемента') }), 'Связи с другими элементами того же пространства, в том числе из других проектов. Обратная сторона видна у второго элемента (`/links`). Новую связь можно поставить только на элемент из доступного вам проекта'),
        versionId: str(), categoryId: str(), templateId: str(), projectId: str(), spaceId: str(),
        pageLinks: arr(str(), 'Страницы того же пространства, на которые ссылается элемент (документация)'),
        fields: obj({}, [], 'Значения собственных полей проекта: id поля → значение (внешний идентификатор, критерии приёмки, вариант исполнения…)'),
        id: str('Только в ответе'), key: { type: ['string', 'null'], description: 'Только в ответе: ключ вида MTR-12 (код проекта и номер)' },
        number: { type: ['integer', 'null'], description: 'Только в ответе: номер в проекте, назначает сервер' },
        project: { type: ['string', 'null'], description: 'Только в ответе: id проекта' }, projectCode: { type: ['string', 'null'] },
        author: { type: ['object', 'null'], description: 'Только в ответе: кто создал', properties: { id: { type: 'string' }, name: { type: 'string' } } },
        createdAt: { type: ['integer', 'null'], description: 'Только в ответе: создан, мс' }, updatedAt: { type: 'integer', description: 'Только в ответе: изменён, мс' },
        commentsCount: { type: 'integer', description: 'Только в ответе' }, files: arr(obj({ id: str(), name: str(), mime: str(), size: int(), url: str('Ссылка /v1/f/{id}'), at: int('мс') }), 'Только в ответе: вложения'),
    }, ['title'], 'Рабочий элемент проекта. Хранится как запись kind = task. Переходы статуса проверяются по таскфлоу и ролям'),
    Invitation: obj({ id: str(), spaceId: str(), spaceName: str(), spaceIcon: str('Значок пространства (эмодзи)'), senderName: str(), senderEmail: str(), created: int('мс') }),
    Member: obj({ id: str(), name: str(), email: str(), role: { enum: ['architect', 'moderator', 'member'] }, permission: { enum: ['none', 'read', 'write'] } }),
};

const RECORD_KINDS = ['space', 'folder', 'widget', 'setting', 'event', 'model', 'mailAccount', 'mailFolder', 'calAccount', 'meeting', 'mcpLog', 'task'];
const spaceIdParam = [{ name: 'spaceId', description: 'id пространства', required: true }];
const sinceQuery = [{ name: 'since', description: 'Время в мс, с которого брать изменения (включительно). Первый вызов — 0', schema: int() }];

export const DOCS: Record<string, OpDoc> = {
    // ───── Вход и профиль ─────
    'POST /v1/auth/request': { tag: 'Вход и профиль', public: true, summary: 'Шаг 1 входа: отправить письмо со ссылкой и кодом',
        description: 'Лимит: 10 запросов за 10 минут с IP. В ответе `poll` — секрет, с которым клиент ждёт нажатия кнопки в письме (шаг 2а).',
        body: obj({ email: str('Почта', { format: 'email' }), device: str('Название устройства'), platform: str('macos, ios, android, web, windows') }, ['email']),
        response: obj({ ok: bool(), poll: str() }), errors: { 429: 'Слишком много запросов' } },
    'POST /v1/auth/poll': { tag: 'Вход и профиль', public: true, summary: 'Шаг 2а: проверить, нажата ли кнопка в письме',
        body: obj({ poll: str('Секрет из /v1/auth/request'), device: str(), platform: str(), appVersion: str(), osVersion: str() }, ['poll']),
        response: { oneOf: [obj({ pending: { const: true } }, ['pending']), { allOf: [obj({ token: str('Токен сеанса для заголовка Authorization: Bearer') }, ['token']), ref('Me')] }] } },
    'POST /v1/auth/verify': { tag: 'Вход и профиль', public: true, summary: 'Шаг 2б: войти по коду из письма',
        body: obj({ email: str('', { format: 'email' }), code: str('Код из письма'), device: str(), platform: str(), appVersion: str(), osVersion: str() }, ['email', 'code']),
        response: { allOf: [obj({ token: str() }, ['token']), ref('Me')] }, errors: { 429: 'Слишком много попыток' } },
    'POST /v1/auth/logout': { tag: 'Вход и профиль', summary: 'Завершить текущий сеанс', response: ok },
    'GET /v1/me': { tag: 'Вход и профиль', summary: 'Профиль, статус беты, план и свежая лицензия', description: 'Клиенты вызывают раз в день и при старте.', response: ref('Me') },
    'POST /v1/me/profile': { tag: 'Вход и профиль', summary: 'Сохранить имя и никнейм (онбординг)', body: obj({ name: str('до 100 символов'), nickname: str('до 40 символов') }), response: ref('Me') },
    'GET /v1/me/sessions': { tag: 'Вход и профиль', summary: 'Сеансы аккаунта по устройствам', description: 'Устройство, платформа, время входа и последней активности; current — сеанс этого запроса.' },
    'POST /v1/me/sessions/revoke': { tag: 'Вход и профиль', summary: 'Завершить сеанс на другом устройстве', body: obj({ id: str('id из списка сеансов'), others: { type: 'boolean', description: 'true — завершить все, кроме текущего' } }) },
    'GET /v1/license/public-key': { tag: 'Вход и профиль', public: true, summary: 'Публичный ключ для проверки лицензии', response: obj({ alg: { const: 'Ed25519' }, key: str() }) },
    'POST /v1/beta/apply': { tag: 'Вход и профиль', public: true, summary: 'Заявка на участие в бете',
        description: 'С токеном — из приложения. Без токена — анкета с сайта (нужно `consent`). Лимит: 5 в час с IP. Поле `website` — ловушка для ботов, его оставлять пустым.',
        body: obj({ email: str('', { format: 'email' }), name: str(), occupation: str(), comment: str(), contact: str(), platform: str(), consent: bool('Согласие на обработку данных'), website: str('Ловушка для ботов') }),
        response: obj({ ok: bool(), status: str('Только при вызове с токеном') }) },

    // ───── Синхронизация и записи ─────
    'GET /v1/w/bootstrap': { tag: 'Синхронизация', summary: 'Все данные пользователя для первой загрузки',
        description: 'Приглашения, командные пространства, список страниц, ключи секретов, записи всех видов (space, folder, task, widget…), общие пространства с учётом прав на проекты, участники.',
        response: obj({ invitations: arr(ref('Invitation')), team: arr(obj({})), pages: arr(ref('PageMeta')), secrets: arr(str()), space: arr(obj({})), folder: arr(obj({})), task: arr(ref('WorkItem')), members: obj({}) }) },
    'GET /v1/w/changes': { tag: 'Синхронизация', summary: 'Изменения и удаления с момента `since`',
        query: sinceQuery, response: obj({ now: int('Использовать как следующий since'), pages: arr(ref('Page')), records: arr(obj({ kind: str() })), deleted: arr(obj({ kind: str(), id: str() })), team: arr(obj({})), members: obj({}) }, ['now']) },
    'POST /v1/w/sync': { tag: 'Синхронизация', summary: 'Отправить пачку изменений с устройства (до 1000)',
        description: 'Страница, которая на сервере новее, не перезаписывается — её id возвращается в `skipped`. Записи дополняются, а не заменяются.',
        body: obj({ ops: arr(obj({ kind: str('page или вид записи'), id: str(), data: obj({}), sort: { type: 'number' }, deleted: bool() }, ['kind', 'id'])) }, ['ops']),
        response: obj({ skipped: arr(str()) }), errors: { 409: 'Идентификатор уже занят' } },
    'POST /v1/w/records': { tag: 'Записи, проекты и задачи', summary: 'Создать или обновить запись (пространство, папка, проект, задача, виджет…)',
        description: 'Универсальная запись. Проект — `kind: folder`, `data.type: project`; настройки проекта (роли, таскфлоу, типы, поля) лежат в `data` (см. схему ProjectConfig). Рабочий элемент — `kind: task` (схема WorkItem). Переход статуса проверяется по таскфлоу типа и ролям проекта; иерархия — сборник → история → задача → подзадача.',
        body: obj({ kind: { enum: RECORD_KINDS }, id: str('id записи; для новой — клиентский идентификатор'), data: { oneOf: [ref('WorkItem'), ref('ProjectConfig'), obj({})], description: 'Данные записи; состав зависит от kind' }, sort: { type: 'number' } }, ['kind', 'id']),
        response: obj({}, [], 'Сохранённая запись'),
        errors: { 400: 'Нарушены правила иерархии, связей, обязательных полей или таскфлоу', 403: 'Нет прав: переход статуса не для вашей роли, настройки проекта меняют Архитектор и Модераторы', 409: 'Идентификатор уже занят' } },
    'POST /v1/w/records/delete': { tag: 'Записи, проекты и задачи', summary: 'Удалить запись', body: obj({ kind: { enum: RECORD_KINDS }, id: str() }, ['kind', 'id']), response: ok,
        errors: { 403: 'Пространство удаляет создатель, проект — владелец пространства' } },
    'POST /v1/w/batch': { tag: 'Синхронизация', summary: 'Несколько записей и страниц разом (до 500)',
        body: obj({ ops: arr(obj({ id: str(), page: ref('PageInput'), kind: { enum: RECORD_KINDS }, data: obj({}), sort: { type: 'number' } }, ['id'])) }, ['ops']), response: ok },
    'GET /v1/w/tasks': { tag: 'Страницы', summary: 'Чекбоксы-задачи из текста страниц', description: 'Это пункты списков внутри страниц, не рабочие элементы проектов (они — записи kind = task).', response: obj({ tasks: arr(obj({})) }) },
    'POST /v1/w/tasks': { tag: 'Страницы', summary: 'Отметить или переименовать пункт-задачу на странице', body: obj({ pageId: str(), block: int('Номер блока'), path: arr(int(), 'Путь к вложенному пункту'), title: str(), done: bool() }, ['pageId', 'block']), response: ok },

    // ───── Страницы ─────
    'GET /v1/w/pages/:id': { tag: 'Страницы', summary: 'Страница с содержимым', response: ref('Page'), errors: { 404: 'Страница не найдена или нет доступа' } },
    'POST /v1/w/pages/:id': { tag: 'Страницы', summary: 'Создать или полностью заменить страницу',
        description: 'Для страниц, которыми делятся с другими, замена запрещена: ответ `409 merge_required`, используйте `/merge`.', body: ref('PageInput'), response: ref('Page'),
        errors: { 400: 'Неверная папка или перенос между владельцами', 409: 'merge_required' } },
    'POST /v1/w/pages/:id/merge': { tag: 'Страницы', summary: 'Сохранить страницу трёхсторонним слиянием',
        description: 'Независимые изменения блоков и непересекающихся участков текста объединяются. Несовместимые — `409 edit_conflict`; локальную версию сохраняют через `/recover`.',
        body: obj({ base: ref('Page'), patch: obj({ content: str(), title: str(), icon: str(), cover: str(), spaceId: str(), folderId: { type: ['string', 'null'] }, sort: { type: 'number' } }, [], 'Только изменённые поля') }, ['base', 'patch']),
        response: ref('Page'), errors: { 400: 'Неполная базовая версия', 409: 'edit_conflict' } },
    'POST /v1/w/pages/:id/recover': { tag: 'Страницы', summary: 'Сохранить локальную версию копией рядом с оригиналом',
        description: 'Идемпотентно по `recoveryId`: повтор не создаёт дубликат.', body: obj({ recoveryId: str(), local: ref('PageInput') }, ['recoveryId', 'local']),
        response: obj({ copy: ref('Page'), page: ref('Page') }), errors: { 409: 'Восстановленную копию удалили' } },
    'POST /v1/w/pages/:id/delete': { tag: 'Страницы', summary: 'Удалить страницу', response: ok },
    'POST /v1/w/pages/:id/append': { tag: 'Страницы', summary: 'Дописать Markdown в конец страницы', body: obj({ markdown: str('до 200 000 символов'), heading: str('Заголовок раздела, до 200 символов') }, ['markdown']), response: obj({}) },
    'GET /v1/w/pages/:id/public': { tag: 'Публикация и доступ', summary: 'Токен публичной ссылки страницы', response: obj({ token: { type: ['string', 'null'] } }), errors: { 403: 'Публикует только владелец' } },
    'POST /v1/w/pages/:id/public': { tag: 'Публикация и доступ', summary: 'Опубликовать страницу или отозвать ссылку', body: obj({ revoke: bool('true — отозвать') }), response: obj({ token: { type: ['string', 'null'] } }) },
    'GET /v1/w/public/:token': { tag: 'Публикация и доступ', public: true, summary: 'Опубликованная страница по токену',
        description: 'Комментарии к тексту по публичной ссылке не отдаются.', response: obj({ title: str(), icon: str(), cover: str(), content: str(), wide: bool(), smallText: bool() }), errors: { 404: 'Страница недоступна' } },
    'GET /v1/w/pages/:id/shares': { tag: 'Публикация и доступ', summary: 'Кому открыт доступ к странице', response: obj({ shares: arr(obj({ userId: str(), name: str(), email: str() })) }) },
    'POST /v1/w/pages/:id/share': { tag: 'Публикация и доступ', summary: 'Открыть страницу пользователю по почте', body: obj({ email: str('', { format: 'email' }) }, ['email']), response: ok, errors: { 404: 'Пользователь не зарегистрирован в Artifact' } },
    'POST /v1/w/pages/:id/share/delete': { tag: 'Публикация и доступ', summary: 'Закрыть доступ пользователю', body: obj({ email: str('', { format: 'email' }) }, ['email']), response: ok },
    'POST /v1/w/pages/:id/grant': { tag: 'Публикация и доступ', summary: 'Открыть запись встречи участникам пространства (по упоминанию)', description: 'Участники читают запись и могут её комментировать: у записи включается флаг commentable.', body: obj({ spaceId: str() }, ['spaceId']), response: ok },
    'POST /v1/w/pages/:id/presence': { tag: 'Совместная работа', summary: 'Сообщить, в каком блоке работает пользователь', description: 'Присутствие обновляется раз в 5 секунд.' },
    'POST /v1/w/graph': { tag: 'Страницы', summary: 'Связи страниц для Graph View', body: obj({ ids: arr(str(), 'до 500 страниц') }, ['ids']), response: obj({ links: { type: 'object', additionalProperties: obj({ pages: arr(str()), tasks: arr(str()) }) } }) },
    'GET /v1/w/search': { tag: 'Страницы', summary: 'Полнотекстовый поиск по страницам', query: [{ name: 'q', description: 'Запрос, до 200 символов', required: true }], response: obj({ hits: arr(obj({ page: ref('PageMeta') })) }) },
    'GET /v1/w/stats': { tag: 'Страницы', summary: 'Статистика объёма базы', response: obj({ pages: int(), words: int(), edits: arr(int()), created: arr(int()) }) },

    // ───── Комментарии ─────
    'GET /v1/w/pages/:id/comments': { tag: 'Комментарии', summary: 'Ветки комментариев страницы', description: 'Комментарии хранятся отдельно от содержимого и не участвуют в слиянии.', response: obj({}, [], 'Ветки, реакции и признак прав') },
    'POST /v1/w/pages/:id/comments': { tag: 'Комментарии', summary: 'Добавить комментарий или ответ', body: obj({ text: str(), replyTo: str('id комментария, на который отвечаете') }, ['text']), response: obj({ id: str() }), errors: { 403: 'Запись встречи ещё не упомянута и не перенесена — комментарии к ней выключены' } },
    'POST /v1/w/comments/:id': { tag: 'Комментарии', summary: 'Изменить свой комментарий', body: obj({ text: str() }, ['text']), response: obj({}) },
    'POST /v1/w/comments/:id/delete': { tag: 'Комментарии', summary: 'Удалить комментарий (автор или владелец страницы)', response: obj({}) },
    'POST /v1/w/comments/:id/react': { tag: 'Комментарии', summary: 'Поставить или снять эмодзи-реакцию', body: obj({ emoji: str() }, ['emoji']), response: obj({}) },
    'GET /v1/w/notifications': { tag: 'Комментарии', summary: 'Уведомления: ответы на комментарии и события по задачам', response: obj({ notifications: arr(obj({})), unread: int() }) },
    'POST /v1/w/notifications/read': { tag: 'Комментарии', summary: 'Отметить уведомления прочитанными', body: obj({ ids: arr(str(), 'До 200. Не передан — прочитаны все') }), response: obj({ notifications: arr(obj({})), unread: int() }) },

    // ───── Пространства, участники, приглашения ─────
    'GET /v1/w/invites': { tag: 'Пространства и приглашения', summary: 'Ожидающие приглашения в пространства', response: obj({ invitations: arr(ref('Invitation')) }) },
    'POST /v1/w/invites': { tag: 'Пространства и приглашения', summary: 'Пригласить в пространство по почте', description: 'Приглашает создатель пространства. `projects` — ограничить доступ набором проектов; не передан — всё пространство.',
        body: obj({ spaceId: str(), email: str('', { format: 'email' }), projects: { type: ['array', 'null'], items: str(), description: 'id проектов' } }, ['spaceId', 'email']), response: ok, errors: { 409: 'Уже участвует или приглашение отправлено' } },
    'POST /v1/w/invites/:id/respond': { tag: 'Пространства и приглашения', summary: 'Принять или отклонить приглашение', body: obj({ action: { enum: ['accept', 'decline'] } }, ['action']), response: obj({ ok: bool(), spaceId: str() }) },
    'GET /v1/w/spaces/:id/access': { tag: 'Пространства и приглашения', summary: 'Участники пространства и их доступ к проектам', description: 'Видит только создатель.', response: obj({ owner: ref('User'), members: arr(obj({ id: str(), name: str(), email: str(), role: str(), projects: { type: ['array', 'null'], items: str() } })), invites: arr(obj({})), space: obj({}) }) },
    'POST /v1/w/spaces/:id/access': { tag: 'Пространства и приглашения', summary: 'Ограничить доступ участника набором проектов', body: obj({ userId: str(), projects: { type: ['array', 'null'], items: str() } }, ['userId']), response: ok },
    'POST /v1/w/spaces/:id/role': { tag: 'Пространства и приглашения', summary: 'Назначить роль в пространстве', description: 'Роли пространства: architect (создатель), moderator, member. Не путать с ролями проекта в таскфлоу.', body: obj({ userId: str(), role: { enum: ['member', 'moderator'] } }, ['userId', 'role']), response: ok },
    'POST /v1/w/spaces/:id/members/remove': { tag: 'Пространства и приглашения', summary: 'Исключить участника', body: obj({ userId: str() }, ['userId']), response: ok },
    'POST /v1/w/spaces/:id/invites/cancel': { tag: 'Пространства и приглашения', summary: 'Отменить приглашение', body: obj({ inviteId: str() }, ['inviteId']), response: ok },
    'POST /v1/w/spaces/:id/leave': { tag: 'Пространства и приглашения', summary: 'Выйти из чужого пространства', response: ok },
    'POST /v1/w/spaces/:id/transfer': { tag: 'Пространства и приглашения', summary: 'Передать пространство другому участнику', description: 'Переносит пространство целиком: страницы, записи, файлы, комментарии, история; идентификаторы сохраняются.', body: obj({ userId: str() }, ['userId']), response: ok, errors: { 409: 'У получателя уже есть запись или страница с таким id' } },
    'GET /v1/w/projects/:id/access': { tag: 'Записи, проекты и задачи', summary: 'Участники проекта и их права', response: obj({ role: str('Ваша роль в пространстве'), members: arr(ref('Member')) }) },
    'POST /v1/w/projects/:id/access': { tag: 'Записи, проекты и задачи', summary: 'Изменить права участника в проекте', description: 'Права меняет Архитектор или Модератор; доступ выдаёт и отзывает только Архитектор.',
        body: obj({ userId: str(), permission: { enum: ['none', 'read', 'write'] } }, ['userId', 'permission']), response: ok, errors: { 403: 'Недостаточно прав' } },
    'GET /v1/w/projects/:id/activity': { tag: 'Записи, проекты и задачи', summary: 'Лента активности проекта' },
    'POST /v1/w/projects/:id/home': { tag: 'Записи, проекты и задачи', summary: 'Создать главную страницу проекта, если её нет', response: obj({ id: str('id страницы home-<projectId>') }) },
    'POST /v1/w/projects/:id/webhooks/test': { tag: 'Записи, проекты и задачи', summary: 'Отправить тестовое событие на вебхук проекта' },
    'GET /v1/w/projects/:id/webhooks/log': { tag: 'Записи, проекты и задачи', summary: 'Журнал доставки вебхуков', response: obj({ log: arr(obj({})) }) },
    'POST /v1/w/invite-links': { tag: 'Пространства и приглашения', summary: 'Создать ссылку-приглашение', description: 'Создают Архитектор и Модераторы. Со `projectId` ссылка даёт доступ только к проекту.', status: 201,
        body: obj({ spaceId: str(), projectId: str(), ttl: str('Срок действия, ключ из списка сервера') }, ['spaceId', 'ttl']), response: obj({ id: str(), token: str(), expiresAt: { type: ['integer', 'null'] }, createdAt: int() }) },
    'GET /v1/w/invite-links': { tag: 'Пространства и приглашения', summary: 'Ссылки пространства или проекта с откликами', query: [{ name: 'spaceId', description: 'id пространства', required: true }, { name: 'projectId', description: 'Только ссылки проекта' }], response: obj({ links: arr(obj({ id: str(), token: str(), state: { enum: ['active', 'expired', 'revoked'] }, projectId: { type: ['string', 'null'] }, createdAt: int(), expiresAt: { type: ['integer', 'null'] }, uses: arr(obj({})) })) }) },
    'POST /v1/w/invite-links/:id/revoke': { tag: 'Пространства и приглашения', summary: 'Отозвать ссылку', response: ok },
    'GET /v1/w/join/:token': { tag: 'Пространства и приглашения', public: true, summary: 'Данные приглашения по ссылке', description: 'Доступен и без входа. Ошибки с кодом: 404 invite_missing, 410 invite_revoked, 410 invite_expired.', response: obj({ kind: { enum: ['space', 'project'] }, space: obj({}), project: { type: ['object', 'null'] }, inviter: obj({}), expiresAt: { type: ['integer', 'null'] }, me: { type: ['object', 'null'] } }), errors: { 404: 'invite_missing', 410: 'invite_revoked / invite_expired' } },
    'POST /v1/w/join/:token/register': { tag: 'Пространства и приглашения', public: true, summary: 'Зарегистрироваться по приглашению', description: 'Лимит: 10 за 10 минут с IP. Дальше вход обычным письмом с кодом.', body: obj({ email: str('', { format: 'email' }), name: str(), consent: bool() }, ['email']), response: obj({ ok: bool(), existing: bool() }) },
    'POST /v1/w/join/:token': { tag: 'Пространства и приглашения', summary: 'Принять или отклонить приглашение по ссылке', body: obj({ action: { enum: ['accept', 'decline'] } }, ['action']), response: obj({ ok: bool(), spaceId: str(), projectId: { type: ['string', 'null'] } }) },

    // ───── Аналитика и интеграции ─────
    'POST /v1/w/query': { tag: 'Аналитика', summary: 'Выполнить SQL (только чтение) по данным проекта', description: 'Изолированное выполнение в отдельном потоке. Лимит: 120 запросов в минуту.', body: obj({ sql: str('до 20 000 символов') }, ['sql']), response: obj({}, [], 'Колонки и строки результата') },
    'GET /v1/w/mcp': { tag: 'MCP', summary: 'Состояние MCP-токена и журнал вызовов', response: obj({ hasToken: bool(), created: { type: ['integer', 'null'] }, log: arr(obj({})) }) },
    'POST /v1/w/mcp/token': { tag: 'MCP', summary: 'Выпустить новый MCP-токен', description: 'Прежний токен перестаёт работать. Показывается один раз.', response: obj({ token: str('Начинается с smcp_') }) },
    'GET /v1/w/events': { tag: 'Совместная работа', summary: 'Поток живых уведомлений (Server-Sent Events)', description: 'Один поток на вкладку вместо опроса. Отвечает `text/event-stream`.', query: [{ name: 'session', description: 'id вкладки; также принимается заголовок X-Saturn-Session' }] },
    // ───── Служебные: почта, календари, ИИ, файлы, секреты, MCP ─────
    'POST /v1/w/pages/:id/grant/delete': { tag: 'Публикация и доступ', summary: 'Закрыть доступ по упоминанию записи встречи', response: ok },
    'POST /v1/w/pages/:id/saved': { tag: 'Совместная работа', summary: 'Участник закончил правку («Сохранить»)', description: 'Соавторами сеанса считаются все, кто правил после прошлого сохранения.' },
    'POST /v1/w/spaces/:id/presence': { tag: 'Совместная работа', summary: 'Отметить присутствие в пространстве', description: 'Отвечает участниками, отметившимися за последние 60 секунд: аватары «онлайн» на доске задач.' },
    'POST /v1/w/files': { tag: 'Файлы', summary: 'Загрузить файл', description: 'Тело — сам файл, не JSON. Выдача по длинной случайной ссылке `/v1/f/{id}`.', body: { type: 'string', format: 'binary' }, response: obj({}, [], 'Идентификатор и ссылка на файл') },
    'GET /v1/f/:id': { tag: 'Файлы', public: true, summary: 'Скачать файл по ссылке', description: 'По умолчанию ссылка длинная и случайная; она и есть ключ доступа (её вставляют в `<img>`). При `FILES_SIGNED=1` нужен Bearer-токен с доступом к файлу или подпись `exp`/`sig` из `/v1/w/files/{id}/link`.', response: { type: 'string', format: 'binary' } },
    'POST /v1/w/secrets': { tag: 'Секреты', summary: 'Записать секрет (пароль ящика, ключ модели)', description: 'Браузер секреты только пишет; пользуется ими сервер.', response: ok },
    'POST /v1/w/secrets/reveal': { tag: 'Секреты', summary: 'Получить секрет (только приложения Artifact)', description: 'Доступно клиентам macos, ios, android, windows.', response: obj({}) },
    'POST /v1/w/ai/validate': { tag: 'ИИ', summary: 'Проверить подключение модели', response: ok },
    'POST /v1/w/ai/complete': { tag: 'ИИ', summary: 'Запрос к языковой модели' },
    'GET /v1/w/mira': { tag: 'ИИ', summary: 'Характер агента Миры', description: 'Общий для всех клиентов текст soul.md: как Мира общается и чему следует. Клиент добавляет к нему инструменты и данные экрана.', response: obj({ soul: str('Markdown') }, ['soul']) },
    'POST /v1/w/web/search': { tag: 'ИИ', summary: 'Поиск в интернете для агента', description: 'До 6 результатов: Brave Search API (если на сервере задан BRAVE_SEARCH_KEY), иначе DuckDuckGo, а если он не ответил — Википедия. В `engine` — кто нашёл.', body: obj({ query: str('Запрос, до 300 символов') }, ['query']), response: obj({ results: arr(obj({ title: str(), url: str(), snippet: str() })), engine: str() }, ['results']) },
    'POST /v1/w/web/read': { tag: 'ИИ', summary: 'Текст веб-страницы для агента', description: 'Только публичные http(s)-адреса; текст без разметки, до 15 000 символов.', body: obj({ url: str() }, ['url']), response: obj({ url: str(), title: str(), text: str() }, ['url', 'title', 'text']) },
    'POST /v1/w/mail/search': { tag: 'Почта', summary: 'Поиск писем по отправителю, датам и словам', description: 'Ищет в базе Artifact и на почтовом сервере (IMAP SEARCH); найденные на сервере старые письма сохраняются, чтобы их можно было открыть. Если по всем условиям ничего нет, условия по очереди ослабляются — какое снято, сказано в `relaxed`.', body: obj({ from: str('Имя, фамилия или адрес отправителя'), text: str('Слова из темы или текста'), dateFrom: str('ГГГГ-ММ-ДД, включительно'), dateTo: str('ГГГГ-ММ-ДД, включительно'), account: str('id ящика; по умолчанию все'), limit: { type: 'integer', description: 'до 20, по умолчанию 8' } }), response: obj({ messages: arr(obj({})), relaxed: str(), errors: arr(str()) }, ['messages']) },
    'POST /v1/w/ai/models': { tag: 'ИИ', summary: 'Модели провайдера, совместимого с OpenAI', description: 'Сервер запрашивает GET {baseURL}/models с ключом пользователя. Адрес — только https и только публичный хост.' },
    'POST /v1/w/ai/transcribe': { tag: 'ИИ', summary: 'Поставить запись встречи на транскрибацию (облако RouterAI или Whisper на сервере)', response: obj({ job: str('id задачи') }) },
    'GET /v1/w/ai/transcribe/:id': { tag: 'ИИ', summary: 'Статус и результат транскрибации' },
    'GET /v1/w/unfurl': { tag: 'Интеграции', summary: 'Предпросмотр ссылки (заголовок, описание, картинка)', query: [{ name: 'url', description: 'Адрес, до 2000 символов', required: true }] },
    'GET /v1/w/proxy': { tag: 'Интеграции', summary: 'Курсы и котировки с открытых источников', description: 'Не произвольный прокси: только https и четыре хоста (cbr-xml-daily.ru, api.coinbase.com, iss.moex.com, query1.finance.yahoo.com); редиректы на другие хосты и во внутреннюю сеть запрещены. Нужен вход, ответ кэшируется на 5 минут.', errors: { 400: 'Источник не разрешён' } },
    'POST /v1/w/caldav': { tag: 'Интеграции', summary: 'Прокси к CalDAV-серверу календаря', description: 'Без `account` (подключение нового календаря) логин и пароль приходят в запросе.' },
    'POST /v1/w/ics': { tag: 'Интеграции', summary: 'Календарь по секретной ссылке iCal (только чтение)' },
    'POST /v1/w/mail/test': { tag: 'Почта', summary: 'Проверить настройки почтового ящика (IMAP)' },
    'POST /v1/w/mail/sync': { tag: 'Почта', summary: 'Забрать новые письма' },
    'GET /v1/w/mail/messages': { tag: 'Почта', summary: 'Список писем', description: 'Во «Входящих» — последние 500, разложенное по папкам — всё.' },
    'GET /v1/w/mail/messages/:id': { tag: 'Почта', summary: 'Письмо целиком: HTML, текст и список вложений' },
    'GET /v1/w/mail/messages/:id/attachments/:n': { tag: 'Почта', summary: 'Скачать вложение письма', response: { type: 'string', format: 'binary' } },
    'POST /v1/w/mail/seen': { tag: 'Почта', summary: 'Отметить письма прочитанными' },
    'POST /v1/w/mail/move': { tag: 'Почта', summary: 'Переложить письма в локальную папку', description: 'null вместо папки — обратно во «Входящие».' },
    'POST /v1/w/mail/reset': { tag: 'Почта', summary: 'Сбросить ящик', description: 'Другой сервер или логин — другой ящик: письма прежнего забываются, последние забираются заново.' },
    'POST /v1/mcp': { tag: 'MCP', summary: 'Artifact MCP (JSON-RPC по HTTP)', description: 'Тот же набор инструментов, что у `Artifact --mcp` в macOS: list_spaces, list_pages, search, read_page, create_page, append_to_page. Авторизация — личный токен `smcp_…`, выпускается через /v1/w/mcp/token.' },
    'GET /v1/mcp': { tag: 'MCP', summary: 'Не поддерживается', description: 'Всегда 405, `Allow: POST`.' },

    // ───── Интеграции: сервисные токены и рабочие элементы ─────
    'POST /v1/w/service-tokens': { tag: 'Интеграции', summary: 'Выпустить сервисный токен',
        description: 'Токен для сервера сборки и синхронизации: не привязан к сеансу сотрудника, действует от имени выпустившего с его правами в пространствах и проектах. Передаётся как `Authorization: Bearer sat_…`. Показывается один раз, хранится только хэш. `read` — только GET; `write` — чтение и запись. Доступны методы рабочих элементов, страниц, файлов, записей и синхронизации; почта, секреты, MCP, ИИ и выпуск токенов закрыты (403 `service_forbidden`). Выпускается только из сеанса пользователя; до 20 действующих токенов.',
        body: obj({ name: str('Например «Сервер сборки»'), scope: { enum: ['read', 'write'], default: 'read' }, days: int('Срок действия, 1–365, по умолчанию 90') }, ['name']),
        response: obj({ id: str(), token: str('Показывается один раз'), name: str(), scope: str(), createdAt: int('мс'), expiresAt: int('мс') }, ['id', 'token']) },
    'GET /v1/w/service-tokens': { tag: 'Интеграции', summary: 'Свои сервисные токены (без значений)',
        response: obj({ tokens: arr(obj({ id: str(), name: str(), scope: str(), createdAt: int('мс'), expiresAt: int('мс'), lastUsedAt: { type: ['integer', 'null'] }, revokedAt: { type: ['integer', 'null'] } })) }) },
    'POST /v1/w/service-tokens/:id/revoke': { tag: 'Интеграции', summary: 'Отозвать сервисный токен', description: 'Действует сразу.', response: ok, errors: { 404: 'Токен не найден или уже отозван' } },
    'GET /v1/w/items': { tag: 'Задачи', summary: 'Выборка рабочих элементов: фильтр, сортировка, страницы',
        description: 'Элементы видны в пределах пространств и проектов, доступных пользователю токена. Значения собственных полей — в `fields`, ключ — `key` (например MTR-12), автор и даты — `author`, `createdAt`, `updatedAt`. Для инкрементальной синхронизации — `updatedSince`; удалённые элементы приходят в `/v1/w/changes` (`deleted`).',
        query: [
            { name: 'project', description: 'id или код проекта; несколько — через запятую' },
            { name: 'type', description: 'Тип элемента; несколько — через запятую' },
            { name: 'status', description: 'Статус; несколько — через запятую' },
            { name: 'assignee', description: 'id исполнителя; `none` — без исполнителя' },
            { name: 'q', description: 'Подстрока в названии, описании или ключе' },
            { name: 'updatedSince', description: 'Изменены не раньше, мс', schema: { type: 'integer' } },
            { name: 'field.<id>', description: 'Точное значение собственного поля, например `field.ext=REQ-001` (внешний идентификатор)' },
            { name: 'version', description: 'id версии; несколько — через запятую' },
            { name: 'hasLink', description: 'Есть связь: `связь[:тип элемента]`, через запятую (все условия). Связи: any, relates, blocks, blocked-by, follows, followed-by, duplicates, duplicated-by. Учитываются только доступные элементы, в том числе из других проектов' },
            { name: 'noLink', description: 'Нет такой связи (формат как у `hasLink`), например `noLink=any:testrun` — требования без тест-прогонов' },
            { name: 'blocksVersion', description: 'Элемент блокирует (`blocks`) другой элемент с этой версией, например дефекты, блокирующие версию X' },
            { name: 'sort', description: 'updated, created, number или title; «-» — по убыванию. По умолчанию -updated' },
            { name: 'limit', description: 'Размер страницы, 1–200, по умолчанию 50', schema: { type: 'integer' } },
            { name: 'offset', description: 'Смещение', schema: { type: 'integer' } },
        ],
        response: obj({ total: int('Всего подходящих'), limit: int(), offset: int(), items: arr(ref('WorkItem')) }, ['total', 'items']), errors: { 400: 'Неизвестная сортировка' } },
    'POST /v1/w/items': { tag: 'Задачи', summary: 'Создать рабочий элемент',
        description: 'Те же проверки, что у записи из приложения: обязательные поля, роли, правила проекта. Ключ и номер назначает сервер. `project` — id или код проекта. Повтор с тем же `id` — 409.',
        body: obj({ project: str('id или код проекта'), id: str('Необязательно: внешний идентификатор записи'), title: str(), type: str(), notes: str(), status: str(), priority: str(), assignee: str(), due: { type: ['integer', 'null'] }, versionId: str(), fields: obj({}, [], 'Значения собственных полей: id поля → значение') }, ['project', 'title']),
        response: ref('WorkItem'), errors: { 409: 'Идентификатор уже занят' } },
    'GET /v1/w/items/:key': { tag: 'Задачи', summary: 'Элемент по id или ключу (MTR-12)', response: ref('WorkItem'), errors: { 404: 'Элемент не найден или нет доступа' } },
    'POST /v1/w/items/:key': { tag: 'Задачи', summary: 'Изменить элемент (передаются только изменяемые поля)',
        description: '`fields` дополняет значения собственных полей, остальные не затрагиваются. Статус — только по переходам таскфлоу и ролям; проект и номер не меняются.',
        body: obj({ title: str(), notes: str(), status: str(), priority: str(), assignee: str(), due: { type: ['integer', 'null'] }, fields: obj({}, [], 'id поля → значение') }),
        response: ref('WorkItem'), errors: { 403: 'Переход или правка не разрешены ролью или правилами проекта' } },
    'GET /v1/w/items/:key/history': { tag: 'Задачи', summary: 'История изменений элемента',
        description: 'События создания, смены статуса, исполнителя, срока, значений полей (`type: field`, `field: fields.<id>`, `from`, `to`), комментариев и вложений — с автором (`by`) и временем (`at`). Хранятся последние 500.',
        query: [{ name: 'since', description: 'Только события не раньше, мс', schema: { type: 'integer' } }],
        response: obj({ id: str(), history: arr(obj({ id: str(), type: str('created, status, assignee, project, due, field, comment, file, file.removed, automation, link, link.removed (у них `item` — связанный элемент или null, если проект недоступен, и `rel`)'), at: int('мс'), by: obj({ id: str(), name: str() }), from: {}, to: {}, field: str() }, ['type', 'at'])) }) },
    'GET /v1/w/items/:key/comments': { tag: 'Задачи', summary: 'Комментарии к элементу', response: obj({ id: str(), comments: arr(obj({ id: str(), text: str(), at: int('мс'), by: obj({ id: str(), name: str() }) })) }) },
    'POST /v1/w/items/:key/comments': { tag: 'Задачи', summary: 'Добавить комментарий к элементу', body: obj({ text: str('до 5000 символов') }, ['text']), response: obj({ comments: arr(obj({})) }) },
    'GET /v1/w/items/:key/links': { tag: 'Задачи', summary: 'Связи элемента в обе стороны',
        description: 'Связи между проектами одного пространства видны с обеих сторон: `direction: out` — связь идёт от этого элемента, `in` — к нему. Для каждого элемента указан его проект. Если у пользователя нет доступа к проекту на другом конце, приходит только `type`, `direction` и `accessible: false` — без названия, ключа и статуса. Создание и снятие связи пишутся в историю обоих элементов (`link`, `link.removed`).',
        response: obj({ id: str(), links: arr(obj({ type: { enum: ['relates', 'blocks', 'follows', 'duplicates'] }, direction: { enum: ['out', 'in'] }, accessible: { type: 'boolean' }, id: str(), key: { type: ['string', 'null'] }, title: str(), itemType: str(), status: { type: ['string', 'null'] }, project: { type: ['string', 'null'] }, projectName: { type: ['string', 'null'] }, projectCode: { type: ['string', 'null'] }, versionId: { type: ['string', 'null'] } }, ['type', 'direction', 'accessible'])) }) },
    'GET /v1/w/trace': { tag: 'Задачи', summary: 'Матрица трассировки между проектами',
        description: 'Строка — элемент из проектов `from` (и типов `fromType`); в `links` — связанные с ним элементы из проектов `to` (и типов `toType`) по связи `rel`. Элементы без связей тоже возвращаются, так видны пробелы покрытия. `closed` — сколько связей ведёт в недоступные проекты (без подробностей). `format=csv` отдаёт файл: строка на каждую пару, у элемента без связи конец пустой.',
        query: [
            { name: 'from', description: 'Проекты строк: id или код, через запятую; без параметра — все доступные' },
            { name: 'to', description: 'Проекты связанных элементов; без параметра — все доступные' },
            { name: 'fromType', description: 'Типы элементов в строках, например `requirement`' },
            { name: 'toType', description: 'Типы связанных элементов, например `testrun`' },
            { name: 'rel', description: 'any (по умолчанию), relates, blocks, blocked-by, follows, followed-by, duplicates, duplicated-by' },
            { name: 'format', description: '`json` (по умолчанию) или `csv`' },
        ],
        response: obj({ total: int(), rows: arr(obj({ item: obj({ id: str(), key: { type: ['string', 'null'] }, title: str(), type: str(), status: { type: ['string', 'null'] }, project: { type: ['string', 'null'] }, projectCode: { type: ['string', 'null'] }, version: { type: ['string', 'null'] } }), links: arr(obj({ link: str(), direction: { enum: ['out', 'in'] }, id: str(), key: { type: ['string', 'null'] }, title: str(), type: str(), status: { type: ['string', 'null'] }, project: { type: ['string', 'null'] }, projectCode: { type: ['string', 'null'] } })), closed: int('Связей с недоступными проектами') })) }) },
    'GET /v1/w/files/:id': { tag: 'Файлы', summary: 'Скачать файл с проверкой прав',
        description: 'Доступ у загрузившего, у тех, кто видит элемент с этим вложением, и у участников пространств автора. 403 — нет доступа.', response: { type: 'string', format: 'binary' }, errors: { 403: 'Нет доступа к файлу' } },
    'GET /v1/w/files/:id/link': { tag: 'Файлы', summary: 'Подписанная ссылка на файл на 10 минут',
        description: 'Для браузера и `<img>`, где нельзя передать заголовок авторизации. Нужна, когда на сервере включено `FILES_SIGNED=1`.', response: obj({ url: str('Относительная ссылка /v1/f/{id}?exp=…&sig=…'), expiresAt: int('мс') }) },

    // ───── Корзина и документация ─────
    'GET /v1/w/trash': { tag: 'Задачи', summary: 'Корзина: удалённые задачи и страницы',
        description: 'Удалённая задача хранится целиком (с историей и комментариями), страница — с содержимым, названием, значком и обложкой, 30 дней. Страница вне проектов в корзину проекта не попадает с фильтром `project`. Видны записи своих пространств и общих — в пределах доступных проектов. Из обычных списков и синхронизации элемент исчезает сразу.',
        query: [{ name: 'project', description: 'id или код проекта: корзина у каждого проекта своя' }, { name: 'kind', description: 'task или page; без параметра — оба вида' }],
        response: obj({ retentionDays: int(), items: arr(obj({ id: str('id записи корзины'), kind: { enum: ['task', 'page'] }, itemId: str('id задачи или страницы'), taskId: str('Только у задач'), key: { type: ['string', 'null'] }, title: str(), project: { type: ['string', 'null'] }, space: { type: ['string', 'null'] }, deletedBy: obj({ id: str(), name: str() }), deletedAt: int('мс'), expiresAt: int('мс') })) }) },
    'POST /v1/w/trash/:id/restore': { tag: 'Задачи', summary: 'Вернуть задачу или страницу из корзины',
        description: 'Возвращает тот же id, ключ, историю и комментарии; в истории появляется событие `restored`. Нужна запись в проект. Если номер успели занять — выдаётся следующий свободный. Страница возвращается в свою папку, а если папки уже нет — в корень проекта; ответ для страницы: объект с полями `kind: page` и `page`. 409 — проекта уже нет или id занят.',
        response: ref('WorkItem'), errors: { 404: 'В корзине такого элемента нет', 409: 'Проект удалён или идентификатор занят' } },
    'POST /v1/w/trash/:id/purge': { tag: 'Задачи', summary: 'Удалить из корзины окончательно', description: 'Необратимо. Удаливший, владелец пространства и Модераторы.', response: ok },
    'GET /v1/w/items/:key/pages': { tag: 'Задачи', summary: 'Документация элемента',
        description: 'Страницы, связанные с элементом: `via: link` — ссылка в `pageLinks`, `mention` — упоминание `#task:КЛЮЧ` в тексте страницы, `both` — оба. Страницы вне доступных проектов скрыты. Ссылки задаются полем `pageLinks` (список id страниц того же пространства) при создании и изменении элемента; изменения попадают в историю.',
        response: obj({ id: str(), pages: arr(obj({ id: str(), title: str(), icon: str(), via: { enum: ['link', 'mention', 'both'] } })) }) },
    'GET /v1/w/pages/:id/tasks': { tag: 'Страницы', summary: 'Задачи, связанные со страницей',
        description: 'Обратная сторона связи: элементы, которые ссылаются на страницу (`pageLinks`), и элементы, упомянутые на ней как `#task:КЛЮЧ`.',
        response: obj({ id: str(), tasks: arr(obj({ id: str(), key: { type: ['string', 'null'] }, title: str(), type: str(), status: str(), via: { enum: ['link', 'mention', 'both'] } })) }) },
};

// ───── OAuth2 ─────
DOCS['POST /v1/oauth/token'] = { tag: 'Интеграции', public: true, summary: 'OAuth2: обменять client_id и client_secret на access_token',
    description: 'Поток client credentials (RFC 6749, §4.4). Клиента создаёт пользователь: `POST /v1/w/oauth-clients`. Учётные данные — в теле формы или в заголовке `Authorization: Basic base64(client_id:client_secret)`. Полученный `access_token` передаётся как `Authorization: Bearer …`, живёт 1 час и действует от имени создателя клиента с его правами. `scope`: `read` сужает право клиента до чтения. Ошибки — в формате OAuth: `error` и `error_description`. Лимит: 60 запросов за 10 минут с IP.',
    body: obj({ grant_type: { const: 'client_credentials' }, client_id: str(), client_secret: str(), scope: { enum: ['read', 'write'], description: 'Необязательно: не шире права клиента' } }, ['grant_type']),
    response: obj({ access_token: str(), token_type: { const: 'Bearer' }, expires_in: int('Секунд до окончания'), scope: { enum: ['read', 'write'] } }, ['access_token', 'token_type', 'expires_in']),
    errors: { 400: 'unsupported_grant_type', 401: 'invalid_client: клиент не найден, отозван, истёк или секрет неверен', 429: 'Слишком много запросов' } };
DOCS['POST /v1/w/oauth-clients'] = { tag: 'Интеграции', summary: 'Создать OAuth2-клиента для интеграции',
    description: 'Выпускается только из сеанса пользователя. `client_secret` показывается один раз, хранится хэш. До 10 действующих клиентов. Отзыв клиента сразу гасит все выданные ему токены.',
    body: obj({ name: str('Например «Сервер сборки»'), scope: { enum: ['read', 'write'], default: 'read' }, days: int('Срок действия клиента, 1–365, по умолчанию 365') }, ['name']),
    response: obj({ clientId: str(), clientSecret: str('Показывается один раз'), name: str(), scope: str(), createdAt: int('мс'), expiresAt: int('мс') }, ['clientId', 'clientSecret']) };
DOCS['GET /v1/w/oauth-clients'] = { tag: 'Интеграции', summary: 'Свои OAuth2-клиенты (без секретов)',
    response: obj({ clients: arr(obj({ clientId: str(), name: str(), scope: str(), createdAt: int('мс'), expiresAt: int('мс'), lastUsedAt: { type: ['integer', 'null'] }, revokedAt: { type: ['integer', 'null'] } })) }) };
DOCS['POST /v1/w/oauth-clients/:id/revoke'] = { tag: 'Интеграции', summary: 'Отозвать OAuth2-клиента и его токены', response: ok, errors: { 404: 'Клиент не найден или уже отозван' } };

// ───── Типизированные ответы методов, у которых раньше была только строка в схеме ─────
const person = obj({ userId: str(), name: str() });
const typed = (key: string, extra: Partial<OpDoc>) => { if (!DOCS[key]) throw new Error('Нет описания ' + key); Object.assign(DOCS[key], extra); };
const mailMessage = obj({ id: int(), accountId: str(), uid: int(), fromName: str(), fromAddr: str(), subject: str(), date: int('мс'), snippet: str(), seen: bool(), folderId: { type: ['string', 'null'] } });
typed('POST /v1/mcp', { response: obj({ jsonrpc: { const: '2.0' }, id: {}, result: obj({}), error: obj({ code: int(), message: str() }) }, ['jsonrpc'], 'Ответ JSON-RPC 2.0'),
    description: 'Artifact MCP по HTTP (Streamable HTTP, ответы обычным JSON). Токен — со страницы «Artifact MCP» (`smcp_…`), не сервисный. Инструменты: страницы — list_spaces, list_pages, search, read_page, create_page, append_to_page; рабочие элементы — list_projects, list_items, get_item, item_history, list_comments, item_pages, create_item, update_item, add_comment, link_page; корзина — list_trash, restore_from_trash. Запись (create_*, update_item, add_comment, link_page, append_to_page, restore_from_trash) — только если пользователь её разрешил; пространства и проекты, закрытые для MCP, скрыты; правила проекта (роли, переходы, обязательные поля) действуют и для агента.' });
typed('GET /v1/mcp', { response: obj({}), errors: { 405: 'Метод не поддерживается; заголовок Allow: POST' } });
typed('POST /v1/w/ai/complete', { body: obj({ system: str('Системная подсказка, до 20 000 символов'), prompt: str('Запрос, до 400 000 символов') }, ['prompt']), response: obj({ text: str('Ответ модели') }, ['text']), errors: { 400: 'Модель не подключена' } });
typed('GET /v1/w/ai/transcribe/:id', { response: obj({ state: { enum: ['queued', 'preparing', 'running', 'voices', 'done', 'error'] }, progress: { type: 'number' }, ahead: int('Сколько тяжёлых задач впереди в очереди сервера'), engine: { enum: ['cloud', 'local'], description: 'Чем расшифровано: облако (RouterAI) или Whisper на сервере' }, note: str('Что пошло не так, но расшифровка всё равно есть (например, облако не ответило)'), error: str(), phrases: arr(obj({ start: { type: 'number' }, end: { type: 'number' }, speaker: { enum: ['me', 'others'] }, voice: int('Голос собеседника, 0…'), text: str() }), 'Реплики обеих дорожек по времени; только при state = done и запросе с tracks'), segments: arr(obj({ start: { type: 'number' }, end: { type: 'number' }, voice: int(), text: str() }), 'Старый формат: только при state = done и запросе с file') }, ['state']) });
typed('POST /v1/w/caldav', { response: obj({ status: int('HTTP-статус сервера календаря'), url: str(), body: str('Тело ответа (XML)'), location: { type: ['string', 'null'] } }, ['status', 'body']) });
typed('GET /v1/w/events', { mime: 'text/event-stream', response: { type: 'string', description: 'Поток Server-Sent Events: события workspace, page, notification' },
    query: [{ name: 'session', description: 'Идентификатор вкладки: её собственные правки ей не пересылаются' }] });
typed('POST /v1/w/ics', { response: obj({ body: str('Текст календаря iCal') }, ['body']) });
typed('GET /v1/w/mail/messages', { response: obj({ messages: arr(mailMessage) }, ['messages']) });
typed('GET /v1/w/mail/messages/:id', { response: obj({ html: str(), text: str(), gone: bool('Письма нет на сервере — остался только текст'), to: arr(obj({ name: str(), email: str() })), cc: arr(obj({ name: str(), email: str() })),
    attachments: arr(obj({ index: int(), name: str(), type: str(), size: int() })), inline: obj({}, [], 'cid → data-URL встроенных картинок') }) });
typed('POST /v1/w/mail/move', { response: ok });
typed('POST /v1/w/mail/reset', { response: ok });
typed('POST /v1/w/mail/seen', { response: ok });
typed('POST /v1/w/mail/sync', { response: obj({ fetched: int('Сколько писем забрано'), errors: int('Сколько ящиков не ответило') }, ['fetched', 'errors']) });
typed('POST /v1/w/mail/test', { response: obj({ ok: bool(), count: int('Писем в ящике') }, ['ok']) });
const history = { lastEdit: { oneOf: [obj({ userId: str(), name: str(), at: int('мс') }), { type: 'null' }] }, lastSave: { oneOf: [obj({ userId: str(), name: str(), at: int('мс'), editors: arr(person) }), { type: 'null' }] } };
typed('POST /v1/w/pages/:id/presence', { response: obj({ participants: arr(obj({ userId: str(), name: str(), block: str('Блок, в котором работает участник'), editing: bool(), color: int('Номер цвета курсора') })), ...history }) });
typed('POST /v1/w/pages/:id/saved', { response: obj(history) });
const activityEvent = obj({ id: int(), project: str(), type: { enum: ['page.created', 'page.edited', 'page.deleted', 'comment', 'task.created', 'task.moved', 'task.closed'] }, title: str(), actor: str(), actorProfile: obj({ id: str(), name: str(), photo: str() }), at: int('мс'), page: str('id страницы, если событие про страницу'), task: str('Ключ задачи, если событие про задачу'), commentId: str(), preview: str() });
typed('GET /v1/w/projects/:id/activity', { query: [{ name: 'types', description: 'Типы событий через запятую; пустое значение — ничего' }, { name: 'limit', description: 'До 100, по умолчанию 50', schema: { type: 'integer' } }],
    response: obj({ project: str(), events: arr(activityEvent) }, ['events']), errors: { 400: 'Неизвестный тип события' } });
typed('POST /v1/w/projects/:id/webhooks/test', { response: obj({ status: { type: ['integer', 'string'], description: 'HTTP-статус получателя или текст ошибки' } }, ['status']) });
typed('GET /v1/w/proxy', { description: 'Не произвольный прокси: только https и четыре хоста (cbr-xml-daily.ru, api.coinbase.com, iss.moex.com, query1.finance.yahoo.com); редиректы на другие хосты и во внутреннюю сеть запрещены. Нужен вход, ответ кэшируется на 5 минут. Тело и тип ответа — как у источника.',
    query: [{ name: 'url', description: 'Адрес на одном из разрешённых хостов', required: true }], response: { description: 'Ответ источника как есть', type: 'string' } });
typed('POST /v1/w/spaces/:id/presence', { response: obj({ online: arr(obj({ userId: str(), name: str(), email: str(), task: str('id задачи, над которой работает участник') })) }, ['online']) });
typed('GET /v1/w/unfurl', { query: [{ name: 'url', description: 'Адрес страницы', required: true }], response: obj({ title: str(), description: str(), image: str(), site: str(), icon: str() }, [], 'Поля, которые удалось найти; пустой объект — ничего') });

// ───── Типизированные тела запросов ─────
typed('POST /v1/w/ai/transcribe', { body: obj({ tracks: arr(obj({ file: str('id загруженной дорожки (/v1/w/files)'), speaker: { enum: ['me', 'others'], description: 'me — микрофон, others — звук встречи (делится по голосам)' }, diarize: bool('Делить по голосам и микрофон — встреча в одной комнате') }, ['file', 'speaker']), 'Дорожки встречи, до 4'), file: str('Старый формат: одна дорожка'), lang: str('Язык, по умолчанию ru'), prompt: str('Подсказка: участники и термины, до 600 символов'), diarize: bool('Старый формат: разделить по говорящим') }) });
typed('POST /v1/w/ai/validate', { body: obj({ provider: str('Провайдер модели: anthropic, openai или custom'), key: str('Ключ API'), baseURL: str('Для custom — адрес API, совместимого с OpenAI, например https://routerai.ru/api/v1'), model: str('Для custom — модель для пробного запроса на один токен') }, ['provider', 'key']), response: ok });
typed('POST /v1/w/ai/models', { body: obj({ baseURL: str('Адрес API, совместимого с OpenAI'), key: str('Ключ API') }, ['baseURL', 'key']), response: obj({ models: arr(str(), 'Идентификаторы моделей') }, ['models']), errors: { 400: 'Адрес недоступен', 502: 'Провайдер не ответил или ключ не подошёл' } });
typed('POST /v1/w/caldav', { body: obj({ method: { enum: ['PROPFIND', 'REPORT', 'PUT', 'DELETE', 'GET'] }, url: str('Адрес на сервере календаря'), account: str('id подключённого календаря; без него — username и password из запроса'),
    username: str(), password: str(), depth: str('Заголовок Depth'), body: str('XML-тело запроса'), contentType: str() }, ['method', 'url']) });
typed('POST /v1/w/ics', { body: obj({ account: str('id подключённого календаря'), url: str('Секретная ссылка iCal (https или webcal) — при подключении нового календаря') }) });
typed('POST /v1/w/mail/move', { body: obj({ ids: arr(int(), 'id писем'), folder: { type: ['string', 'null'], description: 'Локальная папка; null — обратно во «Входящие»' } }, ['ids']) });
typed('POST /v1/w/mail/reset', { body: obj({ account: str('id ящика') }, ['account']) });
typed('POST /v1/w/mail/seen', { body: obj({ id: int('id письма'), seen: bool('false — снять отметку; по умолчанию true') }, ['id']) });
typed('POST /v1/w/mail/sync', { body: obj({ account: str('id ящика; без него — все') }) });
typed('POST /v1/w/mail/test', { body: obj({ account: str('id подключённого ящика: пароль берётся из секретов'), host: str('IMAP-сервер'), port: int('По умолчанию 993'), username: str(), password: str() }) });
typed('POST /v1/w/pages/:id/presence', { body: obj({ session: str('16–100 символов a-z, A-Z, 0-9, «-» — идентификатор вкладки'), block: str('Блок, в котором работает пользователь'), editing: bool('В режиме правки'), edited: bool('С прошлого раза что-то изменил'), leave: bool('Покинул страницу') }, ['session']) });
typed('POST /v1/w/pages/:id/saved', { body: obj({ edited: bool('Участник правил страницу') }) });
typed('POST /v1/w/projects/:id/webhooks/test', { body: obj({ hookId: str('id вебхука из настроек проекта') }, ['hookId']) });
typed('POST /v1/w/secrets', { body: obj({ key: str('mailAccount/<id>, calAccount/<id> или model/<id>'), value: str('Секрет; пустое значение удаляет') }, ['key']), response: obj({ ok: bool(), secretAt: int('мс') }, ['ok']) });
typed('POST /v1/w/secrets/reveal', { body: obj({ key: str('mailAccount/<id>, calAccount/<id> или model/<id>') }, ['key']), response: obj({ value: str() }, ['value']) });
typed('POST /v1/w/spaces/:id/presence', { body: obj({ session: str('Идентификатор вкладки'), task: str('id задачи, над которой работает пользователь'), leave: bool('Покинул пространство') }) });
