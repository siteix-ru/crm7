# AGENTS.md — CRM7

Короткая карта для агентов и новых сессий. Подробности — в `docs/` (см. ссылки в конце).

## Что это

CRM для заявок клиентов: склад с ценами и корзиной, чат, отчёты, админка.

- Фронтенд: Svelte 5 (runes) + Vite 7 + TypeScript, hash-роутинг.
- Бэкенд: PHP 8.2+ (собственный REST API v2 без фреймворка) + MySQL/MariaDB.
- Источник истины — этот репозиторий (GitHub `siteix-ru/crm7`, ветка `master`).

## Старт новой сессии

1. Где находимся: `git status -sb`, `git log --oneline -5`, а также `git log --oneline
   <версия_стенда>..HEAD` (версия — в `docs/server.md`). Чужие незакоммиченные
   правки не откатывать — сначала посмотреть `git status`. Если с момента выкатки
   появились коммиты, решите, нужен ли новый релиз, и обновите `docs/server.md`.
2. Сервер, стенды, доступы, версии — [`docs/server.md`](docs/server.md). SSH-алиасы:
   `crm7-server` (root@172.30.173.240), `crm7-dev` (fynjy@172.30.173.240),
   `www.crm7.ru` (root@178.155.15.42:21023).
3. Локальный стенд: `run-dev.cmd` — API + Vite на свободных портах (на этой
   машине обычно API `:8090`, фронт `:5180`), БД `crm_local` (MariaDB, root/root),
   учётки `admin`/`administrator`/`manager`/`manager2`/`client`; пароль берётся из
   локального менеджера секретов и **не хранится в репозитории**.
4. Секреты: `api/config/.env` (gitignored), PAT для проверок API —
   `~/.secrets/crm7/gh-token-runner.txt`.
5. Перед коммитом: `cd frontend && npm run check && npm test && npm run build`,
   PHP-файлы — `php -l`. Стиль коммитов: `CRM7: <область> — <суть>` (русский).
6. Self-hosted runner для `deploy-test.yml` живёт на сервере: проверка статуса и
   ручной запуск — в `docs/server.md`.

## Структура

- `api/public/index.php` — точка входа API и все роуты; `api/public/router.php` — для `php -S`.
- `api/src/Controllers` → `api/src/<Домен>/*Service` → `api/src/Repositories` — слои API.
- `api/src/Core`, `api/src/Http`, `api/src/Support` — инфраструктура (Config, Database, Router, Storage, Crypto…).
- `api/db/migrations/` — нумерованные SQL-миграции (только добавлять новые).
- `api/bin/` — `migrate.php`, `seed-dev.php`, `seed-demo.php`, `seed-demo-users.php`, `cron.php`.
- `frontend/src/views/` — страницы; настройки разбиты на `frontend/src/views/settings/` (шесть
  отдельных страниц), реестр разделов — `frontend/src/lib/settings/sections.ts`, общий каркас —
  `frontend/src/lib/components/settings/SettingsShell.svelte`.
- `frontend/src/lib/api/` — клиент API; `frontend/src/lib/stores/` — сторы;
  `frontend/src/lib/components/` — компоненты; `frontend/src/App.svelte` + `lib/router.svelte.ts` — роутинг.
- `deploy/` — `Dockerfile.app`, `Dockerfile.web`, `nginx.conf`, `build_images.py`, `release_crm7.py`,
  `crm7_updater.py`, `publish_update_feed.py`, `publish_update_site.py`, `publish_setup_site.py`,
  `update-feed.json`, `update-site/` (база знаний update.crm7.ru), `setup-site/`
  (инструкция по установке setup.crm7.ru), `stand-updater/` (systemd-таймеры demo/k).
- `docs/` — architecture, testing, ui, brand, deploy, images, migrations, data-import, e2e, design-review, plan (исторический).

## Локальный стенд

Нужны PHP 8.2+ (`pdo_mysql`, `mbstring`, `openssl`, `gd`), MySQL/MariaDB, Node 22+.

```powershell
# API (из корня репозитория)
php -S 127.0.0.1:8080 -d upload_max_filesize=12M -d post_max_size=12M -t api/public api/public/router.php
#   -> http://127.0.0.1:8080/api/v2

# Фронтенд
cd frontend; npm install; npm run dev
#   -> http://localhost:5173  (Vite проксирует /api -> 127.0.0.1:8080)
```

Быстрый запуск на свободных портах (Windows): `run-dev.cmd` — подберёт свободные порты,
запустит API и Vite, откроет браузер. `--dry-run` — показать команды, `--no-browser` — без браузера.

На некоторых машинах 8080/5173 заняты другими сервисами — `run-dev.cmd` это учитывает
(`tools/free-port.ps1` проверяет активных слушателей) и берёт следующие свободные порты.
Для ручного `npm run dev` адрес API задаётся в `frontend/.env.local` (`CRM_API_TARGET`).

БД: скопировать `api/config/.env.example` → `api/config/.env`, задать `DB_*` и `APP_KEY` (64 hex), затем:

```bash
php api/bin/migrate.php
php api/bin/seed-dev.php --password=<пароль>   # базовые учётные записи
php api/bin/seed-demo.php --force              # демо-данные (только для demo/dev)
```

Демо-вход для отладки: в `api/config/.env` стоит `DEMO_MODE=true`, учётные записи —
`php api/bin/seed-demo-users.php` (идемпотентно): `demo_root`/`demo_admin`/`demo_manager`/`demo_client`,
пароль общий `demo123456`. Страница входа сама показывает эти доступы и подставляет
логин/пароль по клику. То же включено на демо-стенде `demo.crm7.ru`.

## Проверки перед коммитом

```bash
cd frontend && npm run check && npm test && npm run build
php -l api/src/.../File.php     # по изменённым PHP-файлам
python -m py_compile deploy/crm7_updater.py deploy/publish_update_feed.py deploy/publish_update_site.py deploy/publish_setup_site.py
```

CI (GitHub Actions) гоняет `php -l`, `svelte-check`, `vitest`, `vite build`, Lighthouse (Fast 3G)
и мобильный e2e (`e2e-mobile`: MariaDB + API + preview, `CRM_E2E_MOBILE=1`); полный e2e — вручную.
Цель — **0 ошибок и 0 предупреждений** в `svelte-check`. Коммитить без зелёных проверок нельзя,
даже если правка «только документация» или «маленькая».

## Совместная работа агентов и приложений

Репозиторий могут править несколько агентов и несколько локальных приложений в одном дереве.
Эти правила обязательны, чтобы не повторить ситуацию с перезаписанными `RequestCard.svelte`,
`OrganizationSettings.svelte` и `StocksRepository.php`:

1. **Один агент — одна задача — одна рабочая копия.** Если в ветке уже работал другой агент,
   сначала `git status -sb` и `git log`, затем `git diff <последний_хороший_коммит>..HEAD` —
   и только после этого что-либо менять. Не коммитить чужие правки, не прочитав diff.
2. **Не заменять исходники заглушками.** `// test`, `TODO`, пустой файл вместо компонента,
   вырезание части класса «для очистки» — запрещены. Удаление больше ~100 строк или целого
   файла требует явного обоснования в сообщении коммита и проверки, что удаляемые функции
   не используются (`grep` по вызовам).
3. **Не переписывать запушенную историю.** `rebase -i`, `push --force`, `reset --hard` на общей
   ветке недопустимы без прямого согласия владельца. Поломку перекрывают новым коммитом.
4. **Внутренние каталоги агентов не попадают в git.** `.workbuddy-ai/` (память, планы, заметки)
   добавлен в `.gitignore`; локальные файлы остаются на диске, но не коммитятся.
5. **После релиза — документация в той же сессии.** Обновить таблицу версий в
   `docs/server.md` и проверить health. Иначе следующая сессия решит, что стенд уже актуален.
6. **Планы не живее кода.** Завершённый план помечается статусом и хешем коммита;
   `docs/ui.md`, `docs/architecture.md` и `AGENTS.md` приводятся к реальности в тот же коммит.
7. **Сборка образов.** `build_images.py` без `--skip-build` может упереться в sandbox-защиту
   при очистке `frontend/dist/assets`. Безопасный обход — собрать `dist` заранее и вызвать
   скрипт с `--skip-build`. Не «чинить» это переписыванием `vite.config`.

## Конвенции

- Миграции — новый файл `api/db/migrations/NNN_*.sql`; применённые не редактировать (см. `docs/migrations.md`).
- Секреты, `.env`, дампы — не коммитить. Данные клиента/демо живут в томах, в образ и репозиторий не попадают.
- `.workbuddy-ai/` — локальная память агентов, в git не попадает (см. `.gitignore`).
- Запушенную историю общей ветки не переписывать (`force push`, `rebase -i`, `reset --hard`).
- Коммиты — в стиле репозитория: `CRM7: <область> — <суть>` (русский).
- UI — Ant Design: токены в `frontend/src/app.css`, иконки через `Icon.svelte` (см. `docs/ui.md`);
  при переделке страниц сначала читать эталон [`docs/reference-requests.md`](docs/reference-requests.md).
- `k` — реальные данные клиента: сиды не запускать, изменения только адресно (см. `docs/data-import.md`).

## Грабли

- Vite по умолчанию слушает `localhost` (на Windows это `::1`) — проверяй `http://localhost:5173`, не `127.0.0.1`.
- Адрес API фронта — относительный `./api/v2`; переопределяется `window.CRM_CONFIG` или `VITE_API_V2_BASE`.
- Файлы (`storage/`) и БД — в томах и не попадают в образ; пересборка/релиз их не затрагивает.
- Сборка образов и релиз идут через SSH к серверу: `python deploy/build_images.py [--push]`,
  `python deploy/release_crm7.py --env <env|all> --tag <ver>`.
- Образы GHCR публичные. Фид `update.crm7.ru` публикуется из `deploy/update-feed.json`
  через `python deploy/publish_update_feed.py`; файлы на сервере вручную не править.
- База знаний `update.crm7.ru` лежит в `deploy/update-site/public`; публикация —
  `python deploy/publish_update_site.py` (не трогает `v1/`).
- Инструкция по установке `setup.crm7.ru` лежит в `deploy/setup-site/public`;
  публикация — `python deploy/publish_setup_site.py`. Caddy проксирует домен на
  контейнер `crm7-setup-web`.
- На demo/k работают systemd-таймеры `crm7-update-*.timer`; пауза —
  `/etc/crm7-updater/<env>.disabled`, логи — `/var/log/crm7-updater/`.
- Обновления из админки (`Настройки → Обновления`, тех-админ) идут цепочкой
  (`--all`) через `/var/lib/crm7-updater/<env>` и systemd path unit; на время
  обновления поднимается `maintenance` (503 обычным пользователям), php-сервису
  нужны `CRM7_ENV`, `CRM7_VERSION`, `CRM7_UPDATE_DIR` и этот том.

## Документация

- [`docs/architecture.md`](docs/architecture.md) — устройство системы, слои, данные, окружения.
- [`docs/testing.md`](docs/testing.md) — тесты, e2e, дизайн-ревью.
- [`docs/ui.md`](docs/ui.md) — дизайн-система (Ant), токены, компоненты.
- [`docs/list-rollout.md`](docs/list-rollout.md) — правила раскатки эталонного CLI-LIST на другие списки: инвентаризация, обязательные компоненты, чек-лист приёмки.
- [`docs/quantity-units-next-steps.md`](docs/quantity-units-next-steps.md) — оставшийся план по единицам измерения/количеству (каталог `units`, defaults, per-warehouse, комплекты, лоты, e2e) и статус шагов.
- [`docs/stk-item-edit-header-plan.md`](docs/stk-item-edit-header-plan.md) — план переделки шапки STK-ITEM-EDIT на `PageToolbar` + одно `ToolbarMenu` по образцу STK-LIST/CLI-CARD.
- [`docs/stk-item-card-header-plan.md`](docs/stk-item-card-header-plan.md) — план переделки шапки STK-ITEM-CARD на тот же каркас `PageToolbar` + одно `ToolbarMenu`.
- [`docs/wh-edit-header-plan.md`](docs/wh-edit-header-plan.md) — план переделки шапки WH-EDIT/WH-NEW на `PageToolbar` + одно `ToolbarMenu`.
- [`docs/stk-type-edit-header-plan.md`](docs/stk-type-edit-header-plan.md) — план переделки шапки STK-TYPE-EDIT/STK-TYPE-NEW на тот же каркас.
- [`docs/stk-import-header-plan.md`](docs/stk-import-header-plan.md) — план замены tablist в шапке STK-IMPORT на одно `ToolbarMenu`.
- [`docs/staff-card-header-plan.md`](docs/staff-card-header-plan.md) — план переделки шапки STAFF-CARD на `PageToolbar` + одно `ToolbarMenu`.
- [`docs/wave1-new-pages-header-plan.md`](docs/wave1-new-pages-header-plan.md) — волна 1 плана legacy-шапок: CLI-NEW, STAFF-NEW, STAFF-SUBST-NEW, REQ-NEW на `PageToolbar` + одно `ToolbarMenu`.
- [`docs/wave2-edit-pages-header-plan.md`](docs/wave2-edit-pages-header-plan.md) — волна 2 плана legacy-шапок: STK-PRICE-TYPE-NEW/EDIT, STK-GROUP-NEW/EDIT, STAFF-SUBST-EDIT на `PageToolbar` + одно `ToolbarMenu`.
- [`docs/wave3-cards-header-plan.md`](docs/wave3-cards-header-plan.md) — волна 3 плана legacy-шапок: WH-VIEW и PROFILE на `PageToolbar` + одно `ToolbarMenu`.
- [`docs/wave4-boundary-pages-header-plan.md`](docs/wave4-boundary-pages-header-plan.md) — волна 4 плана legacy-шапок: USER-PROFILE и ABOUT на `PageToolbar`; SETTINGS оставлена как рабочее пространство.
- [`docs/wave5-cleanup-plan.md`](docs/wave5-cleanup-plan.md) — волна 5: удаление legacy-стилей `.page-hero`, обновление тестов и итоги миграции шапок.
- [`docs/settings-modules-requests-header-plan.md`](docs/settings-modules-requests-header-plan.md) — план переделки страницы `/settings/modules/requests` на `PageToolbar` + одно `ToolbarMenu`, карточки параметров/доступа и чипсы ролей.
- [`docs/settings-split-pages-plan.md`](docs/settings-split-pages-plan.md) — план разделения `/settings` на шесть самостоятельных страниц (`SettingsModules`, `SettingsMail`, `SettingsMessengers`, `SettingsDocs`, `SettingsDatabase`, `SettingsUpdates`) с общим `SettingsShell` и реестром разделов (выполнено).
- [`docs/settings-updates-improvements-plan.md`](docs/settings-updates-improvements-plan.md) — план улучшения страницы «Обновления» (`SETTINGS-UPDATES`): обратная связь без молчаливых ошибок, статус в шапке, цепочка версий, модалка запуска вместо `window.confirm`, журнал обновления (подготовлен, к реализации не приступали).
- [`docs/legacy-headers-migration-plan.md`](docs/legacy-headers-migration-plan.md) — реестр legacy-шапок и волны их переделки на эталонный каркас (все 5 волн завершены).
- [`docs/reference-requests.md`](docs/reference-requests.md) — эталон раздела «Заявки» (REQ-LIST + REQ-CARD + модалки): контракты, антипаттерны и чек-лист приёмки для следующих разделов.
- [`CONTRIBUTING.md`](CONTRIBUTING.md) — процесс, ветки, PR, правила.
- [`docs/deploy.md`](docs/deploy.md), [`docs/images.md`](docs/images.md), [`docs/migrations.md`](docs/migrations.md).
- [`docs/server.md`](docs/server.md) — сервер `172.30.173.240`: доступ, карта контейнеров, домены, сборка и релиз.
- [`docs/manual-update.md`](docs/manual-update.md) — ручное обновление Git и Docker через консоль.
- [`docs/messengers.md`](docs/messengers.md) — настройка MAX/Telegram, webhook, привязка сотрудников, шифрование токенов.

## Поддержание инструкций

`AGENTS.md` — точка входа для новых сессий: он должен позволить продолжить
разработку без поиска по чатам и серверу. Обновляйте его, когда меняются доступы,
порты, домены, способы запуска/сборки/тестов/деплоя и текущее состояние стендов.

- Выяснили или изменили что-то — внесите это сюда (или в `docs/` со ссылкой
  отсюда) до конца сессии.
- Раз в месяц перечитывайте файл и сверяйте с реальностью: `git log`, состояние
  сервера, версии стендов.
- Дата последнего обновления — в конце файла.

Обновлено: 2026-12-03
