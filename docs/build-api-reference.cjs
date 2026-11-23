// Сборка «Artifact API — справочник.docx» из docs/saturn-openapi.json.
// Запуск: NODE_PATH=<папка с node_modules, где есть docx> node docs/build-api-reference.cjs
// Спецификация перегенерируется командой из saturnadmin (GET /v1/openapi.json), затем собирается документ.
const fs = require('node:fs');
const path = require('node:path');
const D = require('docx');
const { Document, Packer, Paragraph, TextRun, Table, TableRow, TableCell, HeadingLevel, WidthType, ShadingType, BorderStyle, AlignmentType, Footer, PageNumber, LevelFormat } = D;

const spec = JSON.parse(fs.readFileSync(path.join(__dirname, 'saturn-openapi.json'), 'utf8'));
const out = process.argv[2] || path.join(__dirname, 'Artifact API — справочник.docx');
const schemas = spec.components.schemas;
const W = 9638; // A4 с полями 2 см

// ───── Схемы → строки таблиц ─────
const refName = (s) => (s && s.$ref ? s.$ref.split('/').pop() : null);
const deref = (s) => (s && s.$ref ? schemas[refName(s)] : s);
function typeText(s) {
  if (!s || !Object.keys(s).length) return 'любой';
  if (s.$ref) return refName(s);
  if (s.const !== undefined) return JSON.stringify(s.const);
  if (s.enum) return s.enum.map(String).join(' | ');
  if (s.oneOf || s.anyOf) return (s.oneOf || s.anyOf).map(typeText).join(' или ');
  if (s.allOf) return s.allOf.map(typeText).join(' + ');
  if (Array.isArray(s.type)) return s.type.join(' или ');
  if (s.type === 'array') return `массив [${typeText(s.items)}]`;
  if (s.type === 'string' && s.format === 'binary') return 'файл (двоичные данные)';
  if (s.type === 'string' && s.format) return `string (${s.format})`;
  return s.type || 'object';
}
function props(schema) {
  const s = deref(schema);
  if (!s) return null;
  if (s.allOf) {
    const parts = s.allOf.map(props).filter(Boolean);
    return parts.length ? { properties: Object.assign({}, ...parts.map((p) => p.properties)), required: parts.flatMap((p) => p.required) } : null;
  }
  if (s.properties) return { properties: s.properties, required: s.required || [] };
  return null;
}

// ───── Примитивы документа ─────
const FONT = 'Arial';
const run = (text, o = {}) => new TextRun({ text, font: FONT, size: o.size || 20, bold: o.bold, italics: o.italics, color: o.color });
const p = (text, o = {}) => new Paragraph({ spacing: { after: o.after ?? 100, line: 276 }, alignment: o.align, keepNext: o.keepNext, children: Array.isArray(text) ? text : [run(text, o)] });
const mono = (t) => new TextRun({ text: t, font: 'Menlo', size: 18 });
const rich = (s) => {
  // `код` внутри текста выделяется моноширинным шрифтом
  const parts = String(s).split(/(`[^`]+`)/g).filter(Boolean);
  return parts.map((x) => (x.startsWith('`') ? mono(x.slice(1, -1)) : run(x)));
};
const para = (s, o = {}) => new Paragraph({ spacing: { after: o.after ?? 100, line: 276 }, keepNext: o.keepNext, children: rich(s) });
const h1 = (t) => new Paragraph({ heading: HeadingLevel.HEADING_1, children: [run(t, { size: 32, bold: true })] });
const h2 = (t) => new Paragraph({ heading: HeadingLevel.HEADING_2, children: [run(t, { size: 26, bold: true })] });
const h3 = (t) => new Paragraph({ heading: HeadingLevel.HEADING_3, children: [run(t, { size: 22, bold: true })] });
const bullet = (s) => new Paragraph({ numbering: { reference: 'bullets', level: 0 }, spacing: { after: 60, line: 276 }, children: rich(s) });
const code = (lines) => lines.map((l, i) => new Paragraph({ spacing: { after: i === lines.length - 1 ? 120 : 0 }, shading: { type: ShadingType.CLEAR, fill: 'F3F4F6' }, indent: { left: 120, right: 120 }, children: [new TextRun({ text: l || ' ', font: 'Menlo', size: 17 })] }));

const border = { style: BorderStyle.SINGLE, size: 4, color: 'C8CCD2' };
const borders = { top: border, bottom: border, left: border, right: border };
function table(widths, header, rows) {
  const total = widths.reduce((a, b) => a + b, 0);
  const cell = (t, w, head) => new TableCell({ borders, width: { size: w, type: WidthType.DXA }, margins: { top: 60, bottom: 60, left: 100, right: 100 },
    shading: head ? { type: ShadingType.CLEAR, fill: 'ECEEF1' } : undefined,
    children: [new Paragraph({ spacing: { after: 0 }, children: head ? [run(String(t), { size: 18, bold: true })] : rich(String(t)).map((r) => r) })] });
  return new Table({ width: { size: total, type: WidthType.DXA }, columnWidths: widths,
    rows: [new TableRow({ tableHeader: true, children: header.map((h, i) => cell(h, widths[i], true)) }),
      ...rows.map((r) => new TableRow({ cantSplit: true, children: r.map((c, i) => cell(c, widths[i], false)) }))] });
}
const gap = () => new Paragraph({ spacing: { after: 120 }, children: [] });
const fieldTable = (schema) => {
  const pr = props(schema);
  if (!pr) return null;
  const rows = Object.entries(pr.properties).map(([k, v]) => [k, typeText(v), pr.required.includes(k) ? 'да' : '', v.description || '']);
  return rows.length ? table([1900, 2500, 800, 4438], ['Поле', 'Тип', 'Обяз.', 'Описание'], rows) : null;
};

// ───── Доступ сервисного токена (то же правило, что в saturnadmin/src/service-tokens.ts) ─────
const SERVICE = /^\/v1\/(w\/(items|bootstrap|changes|records|batch|pages|search|tasks|comments|files|projects\/[^/]+\/activity)(\/|$)|f\/)/;
function access(method, route, op) {
  if (op.security && op.security.length === 0) return 'без токена';
  if (route.startsWith('/v1/mcp')) return 'токен Artifact MCP (smcp_…)';
  const concrete = route.replace(/\{[^}]+\}/g, 'x');
  if (SERVICE.test(concrete)) return method === 'get' ? 'сеанс пользователя; сервисный токен и OAuth2 (read, write)' : 'сеанс пользователя; сервисный токен и OAuth2 (write)';
  return 'только сеанс пользователя';
}

// ───── Общие сведения ─────
const nPaths = Object.keys(spec.paths).length;
const nOps = Object.values(spec.paths).reduce((n, v) => n + Object.keys(v).length, 0);
const children = [];
const add = (...x) => children.push(...x.flat().filter(Boolean));

add(new Paragraph({ spacing: { after: 60 }, children: [run('Artifact API', { size: 52, bold: true })] }),
  new Paragraph({ spacing: { after: 200 }, children: [run('Справочник программного интерфейса сервера (OpenAPI 3.1)', { size: 26, color: '555B66' })] }),
  para('Документ описывает HTTP-интерфейс сервера Artifact (веб-версия, приложения и внешние интеграции). Он собран из машиночитаемой спецификации `GET /v1/openapi.json`: пути, методы, поля запросов и ответов, ошибки.'),
  para(`Версия спецификации: ${spec.info.version}. Всего путей: ${nPaths}, операций: ${nOps}. У каждой операции описаны назначение, тела запросов и ответов с типами, ошибки и способ авторизации.`));

add(h1('1. Общие сведения'), h2('Адрес и формат'),
  para('Все методы находятся под префиксом `/v1/`. Тело запросов и ответов — JSON (UTF-8). Исключения: загрузка и скачивание файлов (двоичные данные), поток событий `/v1/w/events` (Server-Sent Events) и обмен токена OAuth2 (форма `application/x-www-form-urlencoded` или JSON). Время во всех полях — миллисекунды Unix. Спецификация доступна без токена: `GET /v1/openapi.json`.'),
  h2('Авторизация'),
  para('Три способа получить токен; во всех случаях он передаётся заголовком `Authorization: Bearer <token>`.'),
  para('1) Сеанс пользователя — вход по почте без пароля, два шага:', { after: 40 }),
  bullet('`POST /v1/auth/request` — на почту уходит письмо со ссылкой и кодом; в ответе секрет `poll`.'),
  bullet('`POST /v1/auth/poll` (ожидание нажатия кнопки в письме) или `POST /v1/auth/verify` (ввод кода) — возвращает `token`.'),
  para('2) Сервисный токен (API-ключ) — для сервера сборки и синхронизации без привязки к сеансу сотрудника. Выпускается из сеанса: `POST /v1/w/service-tokens` с полями `name`, `scope` (`read` — только GET; `write` — чтение и запись) и `days` (1–365). Значение `sat_…` показывается один раз, на сервере хранится только хэш; токен отзывается методом `POST /v1/w/service-tokens/{id}/revoke` и перестаёт действовать сразу. Токен работает от имени выпустившего пользователя и с его правами в пространствах и проектах: роли, переходы статусов и обязательные поля проверяются так же, как для человека. Доступны методы рабочих элементов, страниц, файлов, записей и синхронизации; почта, секреты, ИИ, MCP и выпуск токенов закрыты (403, код `service_forbidden`).', { after: 80 }),
  para('3) OAuth2, поток client credentials (RFC 6749, §4.4) — для систем, которые не хранят долгоживущие ключи. Клиент создаётся из сеанса: `POST /v1/w/oauth-clients` возвращает `clientId` и `clientSecret` (показывается один раз). Далее система сама получает короткоживущий токен:', { after: 60 }),
  ...code(['POST /v1/oauth/token', 'Content-Type: application/x-www-form-urlencoded', '', 'grant_type=client_credentials&client_id=sc_…&client_secret=scs_…&scope=read', '', '→ {"access_token":"sat_…","token_type":"Bearer","expires_in":3600,"scope":"read"}']),
  para('Учётные данные клиента можно передать и заголовком `Authorization: Basic base64(client_id:client_secret)`. Токен живёт 1 час и несёт право клиента (`scope` в запросе может только сузить его до `read`). Отзыв клиента (`POST /v1/w/oauth-clients/{id}/revoke`) сразу гасит все выданные ему токены. Ошибки обмена — в формате OAuth: `{"error":"invalid_client","error_description":"…"}`. Лимит — 60 обменов за 10 минут с одного адреса.'),
  para('Методы, помеченные «без токена», открыты. В описании каждой операции указано, какими способами авторизации она доступна.'),
  h2('Ошибки'),
  para('Ошибка возвращается с HTTP-статусом и телом `{"error": "текст", "code": "…"}`; поле `code` есть не у всех ошибок.'),
  table([1000, 3000, 5638], ['Статус', 'Код', 'Когда'], [
    ['400', '', 'Неверные данные; нарушены правила иерархии, связей, обязательных полей или таскфлоу'],
    ['401', '', 'Нет входа, токен недействителен, отозван или истёк'],
    ['403', 'blocked, service_forbidden, service_read_only', 'Нет прав на действие; аккаунт заблокирован; метод недоступен сервисному токену; токен только для чтения'],
    ['404', 'invite_missing', 'Объект не найден или недоступен; приглашение не найдено'],
    ['409', 'edit_conflict, merge_required', 'Конфликт правок страницы; идентификатор занят; проект задачи удалён (при возврате из корзины)'],
    ['410', 'invite_revoked, invite_expired', 'Приглашение отозвано или истекло'],
    ['429', '', 'Превышен лимит запросов'],
  ]), gap(),
  h2('Выборка рабочих элементов'),
  para('Рабочий элемент (задача, требование, дефект, тест-прогон…) — запись модели `WorkItem`. Читать их удобнее всего методом `GET /v1/w/items`: он возвращает только то, что доступно пользователю токена, в пределах доступных проектов.', { after: 60 }),
  table([2300, 7338], ['Параметр', 'Что делает'], [
    ['project', 'Проект: id или код (например `MTR`); несколько — через запятую'],
    ['type, status, assignee', 'Фильтры по типу, статусу и исполнителю (`none` — без исполнителя); несколько значений — через запятую'],
    ['q', 'Подстрока в названии, описании или ключе'],
    ['field.<id>', 'Точное значение собственного поля, например `field.ext=REQ-001` — поиск по внешнему идентификатору'],
    ['updatedSince', 'Только изменённые не раньше указанного момента (мс) — для инкрементальной синхронизации; удалённые элементы приходят в `GET /v1/w/changes` (`deleted`)'],
    ['sort', '`updated`, `created`, `number`, `title`; «-» перед именем — по убыванию (по умолчанию `-updated`)'],
    ['limit, offset', 'Постраничный вывод: до 200 элементов на страницу (по умолчанию 50); в ответе `total`, `limit`, `offset`'],
  ]), gap(),
  para('В ответе у элемента есть ключ `key` (код проекта и номер, например `MTR-12`), `author`, `createdAt`, `updatedAt`, значения собственных полей `fields` (id поля → значение), связи `relations`, ссылки на страницы `pageLinks`, вложения `files` и число комментариев. Один элемент — `GET /v1/w/items/{key}` (по ключу или id), история изменений — `GET /v1/w/items/{key}/history`, комментарии — `GET` и `POST /v1/w/items/{key}/comments`. Создание — `POST /v1/w/items`, изменение — `POST /v1/w/items/{key}` (передаются только изменяемые поля; `fields` дополняет значения). Массовая запись — `POST /v1/w/batch` (до 500 операций в одной транзакции).'),
  h2('Корзина'),
  para('Удалённые задачи и страницы не исчезают сразу: сервер хранит их 30 дней, корзина у каждого проекта своя. Задача сохраняется целиком — с историей, комментариями и вложениями, страница — с содержимым, названием, значком и обложкой. Из обычных списков и ленты синхронизации удалённое пропадает сразу. `GET /v1/w/trash` (фильтры `project`, `kind` = `task` или `page`) показывает записи, `POST /v1/w/trash/{id}/restore` возвращает их с прежним ключом и историей (в истории появляется событие `restored`; страница возвращается в свою папку, а если папки нет — в корень проекта), `POST /v1/w/trash/{id}/purge` стирает окончательно (удаливший, владелец пространства, Модераторы).'),
  h2('Документация и задачи'),
  para('Элемент связывается со страницами документации двумя способами: явной ссылкой — поле `pageLinks` (id страниц того же пространства) — и упоминанием ключа в тексте страницы в виде `#task:MTR-12`. Обе стороны доступны через API: `GET /v1/w/items/{key}/pages` — страницы элемента (`via`: `link`, `mention` или `both`), `GET /v1/w/pages/{id}/tasks` — элементы страницы. Изменение ссылок попадает в историю элемента. Связи между элементами (`relations`: `relates`, `blocks`, `follows`, `duplicates`) допустимы между любыми элементами любых проектов одного пространства.'),
  h2('Вложения'),
  para('Файл загружается `POST /v1/w/files` и прикрепляется к элементу в `files`. Скачать с проверкой права доступа — `GET /v1/w/files/{id}` (доступ у загрузившего, у тех, кто видит элемент с этим вложением, и у участников пространств автора); для браузера и `<img>`, где нельзя передать заголовок, `GET /v1/w/files/{id}/link` выдаёт подписанную ссылку на 10 минут. Прямая ссылка `/v1/f/{id}` содержит длинный случайный идентификатор; на сервере включается строгий режим (`FILES_SIGNED=1`), при котором эта ссылка работает только с токеном, у которого есть доступ, или с подписью.'),
  h2('Внешние адреса'),
  para('Сервер не принимает произвольные адреса для запросов от своего имени. `GET /v1/w/proxy` отдаёт данные только четырёх открытых источников (cbr-xml-daily.ru, api.coinbase.com, iss.moex.com, query1.finance.yahoo.com) по https; редиректы на другие хосты запрещены. Остальные методы с внешними адресами (`unfurl`, `caldav`, `ics`) проверяют каждый адрес и перенаправление и отклоняют localhost и внутренние сети.'),
  h2('Синхронизация клиента'),
  para('Клиент загружает данные через `GET /v1/w/bootstrap`, затем держит их актуальными: `GET /v1/w/changes?since=<мс>` возвращает всё изменённое и удалённое с указанного момента (значение `now` из ответа — следующий `since`), `POST /v1/w/sync` отправляет пачку локальных изменений (до 1000). Живые уведомления приходят потоком `GET /v1/w/events`. Подписанные вебхуки проекта (`task.created`, `task.updated`, `task.status`, `task.deleted`, `task.comment`) заголовком `X-Saturn-Signature: sha256=<hex>` подтверждают HMAC-SHA256 тела секретом вебхука.'),
  h2('Страницы и слияние правок'),
  para('Общие страницы сохраняются через `POST /v1/w/pages/{id}/merge` с базовой версией и локальными изменениями. Независимые правки сливаются, конфликт возвращает 409 (`edit_conflict`); полная замена общей страницы запрещена (`merge_required`).'),
  h2('Проекты, роли и таскфлоу'),
  para('Проекты, рабочие элементы (задачи) и настройки хранятся как записи и пишутся через `POST /v1/w/records`:', { after: 40 }),
  bullet('Проект — запись `kind = folder` с `data.type = project`. Его настройки (роли, таскфлоу, типы, поля, версии, вебхуки) лежат в `data` (схема `ProjectConfig`). Настройки меняют Архитектор и Модераторы.'),
  bullet('Рабочий элемент — запись `kind = task` (модель `WorkItem`). Типы: epic, story, task, bug, subtask, requirement, clarification, testrun, release и собственные типы проекта.'),
  bullet('Иерархия: сборник (epic) → история (story) → задача, ошибка, требование или собственный тип → подзадача (subtask).'),
  bullet('Таскфлоу задаёт допустимые переходы статусов для типа. `stageRoles` — роли, работающие на этапе; `transitionRoles` — роли, которым разрешён переход. Нарушение даёт 400 (иерархия, связи, обязательные поля) или 403 с названием ролей, которым переход разрешён.'),
  h2('MCP для ИИ-агентов'),
  para('`POST /v1/mcp` — Artifact MCP по HTTP (JSON-RPC 2.0). Токен выпускается на странице «Artifact MCP» (`smcp_…`). 18 инструментов: страницы — `list_spaces`, `list_pages`, `search`, `read_page`, `create_page`, `append_to_page`; рабочие элементы — `list_projects`, `list_items`, `get_item`, `item_history`, `list_comments`, `item_pages`, `create_item`, `update_item`, `add_comment`, `link_page`; корзина — `list_trash`, `restore_from_trash`. Запись выполняется только если пользователь разрешил её в настройках; пространства и проекты, закрытые для MCP, агенту не видны; правила проекта (роли, переходы, обязательные поля) действуют и для агента.'));

// ───── Соответствие требованиям интеграции ─────
add(h1('2. Соответствие требованиям интеграции'),
  para('Функции, которые обычно требуются от трекера при подключении к контуру сборки и синхронизации, и способ их выполнения в Artifact. [О] — обязательная, [Ж] — желательная функция.'),
  table([500, 2400, 4238, 2500], ['№', 'Функция', 'Как выполнена', 'Методы'], [
    ['1', 'Спецификация OpenAPI [О]', 'Спецификация 3.1 без токена; у всех операций описаны тела запросов и ответов с типами, ошибки и способ авторизации', '`GET /v1/openapi.json`'],
    ['2', 'Сервисные токены [О]', 'API-ключ с правом read/write, сроком до 365 дней и отзывом; OAuth2 client credentials с токеном на 1 час', '`/v1/w/service-tokens`, `/v1/w/oauth-clients`, `/v1/oauth/token`'],
    ['3', 'Выборка с фильтром, сортировкой, страницами [О]', 'Фильтры по проекту, типу, статусу, исполнителю, тексту, дате изменения и значению поля; сортировка; limit/offset', '`GET /v1/w/items`'],
    ['4', 'Элемент по идентификатору [О]', 'По ключу (MTR-12) или id', '`GET /v1/w/items/{key}`'],
    ['5', 'Создание и изменение [О]', 'С проверкой ролей, переходов и обязательных полей; пакетная запись', '`POST /v1/w/items`, `POST /v1/w/items/{key}`, `POST /v1/w/records`'],
    ['6', 'Собственные поля [О]', 'Значения в `fields`, фильтр `field.<id>`; поля настраиваются в проекте', '`WorkItem.fields`'],
    ['7', 'Ключ, автор, даты [О]', '`key`, `author`, `createdAt`, `updatedAt`', '`GET /v1/w/items`'],
    ['8', 'История изменений [О]', 'События создания, статуса, исполнителя, срока, полей, комментариев и вложений с автором и временем', '`GET /v1/w/items/{key}/history`'],
    ['9', 'Связи между элементами [О]', 'Четыре типа связей между любыми элементами любых проектов пространства; связь со страницами документации', '`relations`, `pageLinks`'],
    ['10', 'Проверка правил переходов и ролей на сервере [О]', 'Для всех способов доступа, включая сервисные токены; до 40 ролей проекта', '`POST /v1/w/records`'],
    ['11', 'Вложения с проверкой прав [О]', 'Выдача с проверкой права и подписанные ссылки на 10 минут; строгий режим для прямых ссылок', '`GET /v1/w/files/{id}`, `/link`'],
    ['12', 'Нет запросов к произвольным адресам [О]', 'Прокси — четыре источника по https; остальные адреса проверяются, внутренние сети запрещены', '`GET /v1/w/proxy`'],
    ['13', 'Комментарии к элементу [Ж]', 'Чтение и добавление', '`/v1/w/items/{key}/comments`'],
    ['14', 'Пакетная запись [Ж]', 'До 500 операций в одной транзакции', '`POST /v1/w/batch`'],
    ['15', 'Лента изменений с удалениями [Ж]', 'Изменённое и удалённое с момента `since`', '`GET /v1/w/changes`'],
    ['16', 'Вебхуки с подписью [Ж]', 'HMAC-SHA256, журнал доставки, проверочное событие', '`/v1/w/projects/{id}/webhooks/…`'],
    ['17', 'Настройка проекта через API [Ж]', 'Роли, типы, поля, статусы и переходы — запись проекта', '`POST /v1/w/records`'],
    ['18', 'Аналитические запросы [Ж]', 'SQL только на чтение', '`POST /v1/w/query`'],
    ['19', 'Поток событий [Ж]', 'Server-Sent Events', '`GET /v1/w/events`'],
    ['20', 'Доступ ИИ-агентов к элементам [Ж]', 'Инструменты MCP для проектов, элементов, истории, комментариев, документации и корзины', '`POST /v1/mcp`'],
    ['21', 'Мягкое удаление [Ж]', 'Корзина проекта на 30 дней для задач и страниц, возврат с историей', '`/v1/w/trash`'],
  ]), gap());

// ───── Методы ─────
const ORDER = ['Вход и профиль', 'Синхронизация', 'Записи, проекты и задачи', 'Задачи', 'Страницы', 'Публикация и доступ', 'Комментарии', 'Совместная работа', 'Пространства и приглашения', 'Аналитика', 'MCP', 'Файлы', 'Секреты', 'ИИ', 'Интеграции', 'Почта'];
const byTag = new Map();
for (const [route, ops] of Object.entries(spec.paths)) for (const [method, op] of Object.entries(ops)) {
  const tag = op.tags[0];
  if (!byTag.has(tag)) byTag.set(tag, []);
  byTag.get(tag).push({ route, method, op });
}
const tags = [...ORDER.filter((t) => byTag.has(t)), ...[...byTag.keys()].filter((t) => !ORDER.includes(t))];
let n = 3;
add(h1('3. Методы'), para(`Методы сгруппированы по разделам (${tags.length}). Для каждого указаны способы авторизации, параметры, тело запроса, ответ и ошибки.`));
n = 3;
for (const tag of tags) {
  n++;
  add(h1(`${n}. ${tag}`));
  const list = byTag.get(tag).sort((a, b) => a.route.localeCompare(b.route) || a.method.localeCompare(b.method));
  for (const { route, method, op } of list) {
    add(h3(`${method.toUpperCase()}  ${route}`), p(op.summary, { bold: true, keepNext: true }));
    if (op.description) add(para(op.description));
    add(para(`Доступ: ${access(method, route, op)}.`));
    const params = op.parameters || [];
    if (params.length) add(p('Параметры', { bold: true, keepNext: true }), table([1900, 1100, 1300, 5338], ['Имя', 'Где', 'Обязателен', 'Описание'],
      params.map((q) => [q.name, q.in === 'path' ? 'путь' : 'запрос', q.required ? 'да' : '', q.description || ''])), gap());
    const body = op.requestBody?.content?.['application/json']?.schema;
    if (body) {
      add(p('Тело запроса (JSON)', { bold: true, keepNext: true }));
      const t = fieldTable(body);
      add(t || para(typeText(body) === 'файл (двоичные данные)' ? 'Файл целиком (двоичные данные).' : `Тип: ${typeText(body)}.`), gap());
    }
    const okCode = Object.keys(op.responses).find((c) => c.startsWith('2')) || '200';
    const resp = op.responses[okCode]?.content;
    const mime = resp && Object.keys(resp)[0];
    add(p(`Ответ ${okCode}`, { bold: true, keepNext: true }));
    if (mime && mime !== 'application/json') add(para(`Содержимое: ${mime}.`));
    const rs = mime && resp[mime].schema;
    const rt = rs && fieldTable(rs);
    if (rt) add(rt, gap());
    else if (rs && rs.type === 'array') add(para(`Массив: ${typeText(rs)}.`));
    else if (rs && rs.type === 'string') add(para(rs.format === 'binary' ? 'Файл (двоичные данные).' : rs.description || 'Текст.'));
    else add(para('JSON-объект.'));
    const errs = Object.entries(op.responses).filter(([c]) => !c.startsWith('2')).map(([c, r]) => [c, r.description]);
    if (errs.length) add(p('Ошибки', { bold: true, keepNext: true }), table([1000, 8638], ['Статус', 'Причина'], errs), gap());
    add(gap());
  }
}

// ───── Модели ─────
add(h1(`${n + 1}. Модели данных`));
for (const [name, s] of Object.entries(schemas)) {
  add(h2(name));
  const d = deref(s);
  if (d.description) add(para(d.description));
  add(fieldTable(s) || para(typeText(s)), gap());
}

const doc = new Document({
  creator: 'Artifact', title: 'Artifact API — справочник',
  styles: {
    default: { document: { run: { font: FONT, size: 20 } } },
    paragraphStyles: [
      { id: 'Heading1', name: 'Heading 1', basedOn: 'Normal', next: 'Normal', quickFormat: true, run: { font: FONT, size: 32, bold: true }, paragraph: { spacing: { before: 360, after: 160 }, keepNext: true, outlineLevel: 0 } },
      { id: 'Heading2', name: 'Heading 2', basedOn: 'Normal', next: 'Normal', quickFormat: true, run: { font: FONT, size: 26, bold: true }, paragraph: { spacing: { before: 260, after: 120 }, keepNext: true, outlineLevel: 1 } },
      { id: 'Heading3', name: 'Heading 3', basedOn: 'Normal', next: 'Normal', quickFormat: true, run: { font: FONT, size: 22, bold: true }, paragraph: { spacing: { before: 240, after: 80 }, keepNext: true, outlineLevel: 2 } },
    ],
  },
  numbering: { config: [{ reference: 'bullets', levels: [{ level: 0, format: LevelFormat.BULLET, text: '•', alignment: AlignmentType.LEFT, style: { paragraph: { indent: { left: 540, hanging: 270 } } } }] }] },
  sections: [{
    properties: { page: { size: { width: 11906, height: 16838 }, margin: { top: 1134, right: 1134, bottom: 1134, left: 1134 } } },
    footers: { default: new Footer({ children: [new Paragraph({ alignment: AlignmentType.CENTER, children: [run('Artifact API · стр. ', { size: 16, color: '777777' }), new TextRun({ children: [PageNumber.CURRENT], font: FONT, size: 16, color: '777777' })] })] }) },
    children,
  }],
});
Packer.toBuffer(doc).then((buf) => { fs.writeFileSync(out, buf); console.log('OK', out, Math.round(buf.length / 1024) + ' КБ'); });
