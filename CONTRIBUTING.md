# Как работать над CRM7 (для разработчиков)

Быстрый вход и команды — в [`AGENTS.md`](AGENTS.md); устройство системы — в
[`docs/architecture.md`](docs/architecture.md); тесты — в [`docs/testing.md`](docs/testing.md);
дизайн-система — в [`docs/ui.md`](docs/ui.md).

## Роли и источник истины
- **Исходный код** — GitHub: `https://github.com/siteix-ru/crm7`. Ветка `master` —
  источник истины для релизов; разработка идёт в `feature/*` и `fix/*`.
  Локальные «копии-в-стороне» не ведутся.
- **Стенд для проверки** — `https://test.crm7.ru` (доступен по HTTPS).
- Окружения: `test.crm7.ru` (общий тест), `k.crm7.ru` (dev клиента «Камень»),
  `demo.crm7.ru` (демо). Актуальные версии и доступы — в [`docs/server.md`](docs/server.md).

## Первый раз
```bash
git clone https://github.com/siteix-ru/crm7.git
cd crm7
```

## Локальный запуск
Фронтенд (Svelte + Vite):
```bash
cd frontend
npm ci
npm run dev        # http://localhost:5173
```
API (PHP 8.2, БД MySQL/MariaDB):
```bash
cd api
cp config/.env.example config/.env   # укажите DB_* локально
php -S 127.0.0.1:8080 -t public public/router.php
php bin/migrate.php
php bin/seed-dev.php --password=<локальный пароль>
```

## Ветки и PR
1. Ветка от `master`: `feature/<кратко>` или `fix/<кратко>`.
2. Коммиты — осмысленные, на русском или английском, в стиле репозитория.
3. Push ветки → **Pull Request** в `master`.
4. CI (GitHub Actions) должен быть зелёным: `svelte-check`, `vitest`, `php -l`.
5. Ревью и merge — после прохождения CI. Прямой push в `master` не делаем.

## Что проверять локально перед PR и перед каждым коммитом
```bash
cd frontend && npm run check && npm test && npm run build
find api -name '*.php' -print0 | xargs -0 -n1 php -l
```

Это обязательный фильтр, а не рекомендация: `svelte-check` должен давать
**0 ошибок и 0 предупреждений**. Коммит с падающими проверками разбирается как
поломка ветки, даже если правка «только документация».

### Если над веткой работали несколько агентов

1. Перед началом: `git status -sb`, `git log --oneline -5`, `git diff <последняя_хорошая_версия>..HEAD`.
   Чужие незакоммиченные правки не откатывать; чужие коммиты не переписывать.
2. Не коммитить изменения, которые вы не читали. Крупное удаление (> ~100 строк или целый
   файл) требует обоснования в сообщении коммита и проверки вызовов через `grep`.
3. Запрещены заглушки вместо исходников: `// test`, `TODO`, пустой файл, вырезанный
   метод «для чистки». Это уже ломало `RequestCard.svelte`, `OrganizationSettings.svelte`
   и `StocksRepository.php`.
4. Запушенную историю общей ветки не переписывать: `push --force`, `rebase -i`,
   `reset --hard` — только по прямому согласию владельца. Поломку закрывают новым коммитом.
5. `.workbuddy-ai/` — локальная память агентов, в `.gitignore`; не коммитится.

## Изменения БД
Только через миграции: новый файл `api/db/migrations/NNN_*.sql`. Уже применённые
файлы не редактируются. Правила и примеры — `docs/migrations.md`. На `k`/прод
сиды не запускаются; `seed-demo.php --force` — только для `demo`.

## Сборка и выкладка
Образы и версии — `docs/images.md`. Кратко:
```bash
python deploy/build_images.py --push                 # собрать и запушить (GHCR)
python deploy/release_crm7.py --env test --tag <ver> # раскатать на стенд
```
На `test` деплой также можно запустить из GitHub Actions (workflow «Deploy test»)
через self-hosted runner на dev-сервере. После выкатки **в той же сессии** обновите
таблицу версий в [`docs/server.md`](docs/server.md) и проверьте health — иначе
следующая сессия решит, что стенд уже актуален.


## Правила
- Секреты и `.env` в репозиторий не коммитим.
- Данные клиентов/демо живут в томах сервера, в образ и репозиторий не попадают.
- Перед выкладкой на `k`/прод — бэкап БД (см. `docs/migrations.md`).
