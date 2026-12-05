# Сервер проектов (siteix.ru / crm7.ru / glowcrm.crm7.ru)

Один физический хост обслуживает все проекты: Debian 13, Docker + Compose,
Caddy как reverse proxy. Публичный вход — `178.155.15.42` (SSH-порт `21023`,
80/443 → Caddy). В локальной сети — `172.30.173.240`.

Имя хоста: `L1`. Диск: 105 ГБ (занято ~12 ГБ).

## Доступ с dev-машины

Ключ: `~/.ssh/id_ed25519` (без пароля), алиасы в `~/.ssh/config`:

| Алиас | Куда | Права |
| --- | --- | --- |
| `crm7-server` | `root@172.30.173.240:22` | полный доступ, docker |
| `crm7-dev` | `fynjy@172.30.173.240:22` | группа `docker`, без sudo |
| `www.crm7.ru` | `root@178.155.15.42:21023` | то же, через публичный вход |

Пароль `fynjy` — в `~/.ssh`-независимом месте у владельца (резерв), ключ
уже установлен в `authorized_keys` для `fynjy` и `root`.

Docker CLI + Compose установлены локально, контекст `crm7` указывает на
сервер и включён по умолчанию:

```powershell
docker ps                      # контейнеры сервера
docker logs -f crm7-test-php
docker context use default     # вернуться к локальному движку
docker --context crm7 ps
```

Compose-файлы лежат на сервере, поэтому команды compose выполняются там
(иначе относительные пути `./config`, `./data` разрешатся на Windows):

```powershell
ssh crm7-server "cd /srv/projects/crm7-test && docker compose ps"
ssh crm7-server "cd /srv/projects/crm7-test && docker compose logs --tail=100 php"
```

## Карта проектов и контейнеров

| Проект | Каталог на сервере | Compose | Контейнеры | Домен |
| --- | --- | --- | --- | --- |
| siteix (лендинг) | `/srv/projects/siteix` | `siteix` | `siteix-web`, `siteix-api` | siteix.ru, www.siteix.ru |
| crm7 — лендинг | `/srv/projects/crm7-site` | `crm7-site` | `crm7-site-web` | crm7.ru, www.crm7.ru |
| crm7 — dev/прод | `/srv/projects/crm7-k` | `crm7-k` | `crm7-k-web`, `crm7-k-php`, `crm7-k-cron`, `crm7-k-db` | k.crm7.ru |
| crm7 — тест | `/srv/projects/crm7-test` | `crm7-test` | `crm7-test-web`, `crm7-test-php`, `crm7-test-cron`, `crm7-test-db` | test.crm7.ru |
| crm7 — демо | `/srv/projects/crm7-demo` | `crm7-demo` | `crm7-demo-web`, `crm7-demo-php`, `crm7-demo-cron`, `crm7-demo-db` | demo.crm7.ru |
| crm7 — база обновлений | `/srv/projects/crm7-update` | `crm7-update` | `crm7-update-web` | update.crm7.ru |
| crm7 — инструкция установки | `/srv/projects/crm7-setup` | `crm7-setup` | `crm7-setup-web` | setup.crm7.ru |
| GlowCRM | `/srv/projects/glowcrm` | `glowcrm` | `glowcrm-web`, `glowcrm-api`, `glowcrm-db` | glowcrm.crm7.ru |
| Mediator (тест) | `/srv/projects/mediator-test` | `deploy` | `mediator-test-web`, `mediator-test-api`, `mediator-test-worker`, `mediator-test-db`, `mediator-test-redis` | test-mediator.siteix.ru |
| Mediator (заглушка) | `/srv/projects/mediator` | — | — | mediator.siteix.ru |
| Лендинг (старый) | `/srv/projects/landing` | `landing` | `landing-web` | не маршрутизируется Caddy |
| Caddy | `/srv/proxy` | `proxy` | `proxy-caddy` | :80, :443 |

Локальные репозитории:

| Проект | Репозиторий | Локально |
| --- | --- | --- |
| siteix | `siteix-ru/siteix` (`main`) | `C:\AI_Proects\siteix` |
| crm7 | `siteix-ru/crm7` (`master`) | `C:\AI_Proects\crm7` |
| GlowCRM | `siteix-ru/glowcrm` | `C:\AI_Proects\GlowCRM` |

## Витрина crm7.ru

`crm7.ru` и `www.crm7.ru` — отдельный статический сайт, не входящий в
репозиторий `siteix-ru/crm7`. Контейнер `crm7-site-web` работает из образа
`ghcr.io/siteix-ru/crm7-site:${CRM7_SITE_VERSION}` (сейчас `1.0.6`), каталог
проекта — `/srv/projects/crm7-site`.

Собранная витрина и Dockerfile лежат на сервере в `/srv/build/crm7-site`
(`dist/`, `server/server.py`, `Dockerfile`). Исходников Astro на хосте нет:
`dist/` — это готовый HTML/CSS/JS. Поэтому правки делаются в `dist/`, затем
образ пересобирается и публикуется:

```powershell
# 1. обновить /srv/build/crm7-site/dist
ssh crm7-server "cd /srv/build/crm7-site && docker build -t ghcr.io/siteix-ru/crm7-site:1.0.6 ."
ssh crm7-server "docker push ghcr.io/siteix-ru/crm7-site:1.0.6"

# 2. поднять версию и перезапустить
ssh crm7-server "cd /srv/projects/crm7-site && sed -i 's/^CRM7_SITE_VERSION=.*/CRM7_SITE_VERSION=1.0.6/' .env && docker compose pull && docker compose up -d"
```

Перед правкой `.env` делается резервная копия `.env.bak-YYYYMMDD_HHMMSS`.
Версия `1.0.6` (05.12.2026) обновила витрину под CRM7 2.0: новый hero и
скриншоты интерфейса 2.0, блок «Что нового в 2.0», упоминание MAX/Telegram,
партий и единиц измерения, ссылки на релиз `v2.0.0`.

## Версии стендов crm7 (на 05 декабря 2026)

| Стенд | `CRM7_VERSION` в `.env` | Образ в контейнерах |
| --- | --- | --- |
| `crm7-k` | `2.0.0` | `crm7-app/web:2.0.0` (= `ed8a484`, тег `v2.0.0`) |
| `crm7-test` | `2.0.0` | `ghcr.io/siteix-ru/crm7-app:2.0.0`, `ghcr.io/siteix-ru/crm7-web:2.0.0` |
| `crm7-demo` | `2.0.0` | `crm7-app/web:2.0.0` (те же digest) |

Версия в таблице — это `CRM7_VERSION` в `.env` стенда, а не HEAD репозитория.
Коммиты, меняющие только `docs/` и тесты, выкатки не требуют. Решение о новом релизе
принимайте по `git diff --name-only <версия_стенда>..HEAD` — если изменения есть в `api/`
или `frontend/src/`, нужен новый тег; если только в `docs/` и `*.test.ts` — можно оставить
текущий.

Все три стенда обновлены 05 декабря 2026 до `2.0.0` (коммит `ed8a484`, тег
`v2.0.0`, ветка `release/2.0.0`). Образы `ghcr.io/siteix-ru/crm7-app|web:2.0.0`
собраны из `frontend/dist` и `api/`, запушены в GHCR. На `demo` и `k` применены
миграции `080`–`097` (на `test` они уже были); `migrate.php` — `applied 98,
pending 0`. Перед выкаткой на `k` создан дамп
`/srv/projects/crm7-k/update-crm-7/manual-pre-2.0.0.sql` (0600). Таймеры
обновления на время работ были на паузе и затем возвращены. Публичный health
всех трёх стендов: `status ok`, `database ok`.

`crm7-test` обновлён 04 декабря 2026 до `sha-5746793` (HEAD ветки
`feature/stage-3.4.5-security-access-hardening`): `npm --prefix frontend run build`,
затем `build_images.py --skip-build --push --server root@172.30.173.240:22 --tag sha-5746793`
и `release_crm7.py --env test --tag sha-5746793 --server root@172.30.173.240:22`.
По сравнению с `sha-8576b9a`: «Почта» получила адаптивную вёрстку, явные ошибки
загрузки и уведомления; мобильная навигация — новый порядок меню, нижняя панель
и бренд; добавлены фирменный знак «7», иконки PWA и правила их использования,
заставка и лоадеры до первой отрисовки. «Мессенджеры» переделаны: карточки каналов,
черновики и чип несохранённых изменений, замена `window.confirm` на модальное окно,
вкладки MAX и Telegram с выпадающим меню в шапке (по одному боту на вкладку,
`/settings/messengers/:channel`), подстановка HTTPS-адреса webhook. Исправлен
бэкенд-баг: `AdminMessengerController` и `MessengerSettingsService` создавались
с пустым `ChannelRegistry([])`, из-за чего проверка связи всегда отвечала
`unknown_channel`; теперь используется `ChannelRegistry::default()`.
Проверено перед выкаткой: `svelte-check` 0/0, 363 теста, сборка frontend, `php -l`
изменённых файлов и регрессионный тест реестра провайдеров. Миграций нет
(`applied 98, pending 0`); health `{"ok":true,"data":{"status":"ok","database":"ok"}}`.
В контейнерах `crm7-test-php/web/cron` — образы `:sha-5746793`, в бандле web —
чанки `SettingsMessengers-*`, в PHP-коде контейнера — `ChannelRegistry::default()`.
Переменные `CRM_DEFAULT_*` на стенде не заданы — действуют встроенные дефолты (`шт`, `0.001`).
Публичный вход `www.crm7.ru:21023` из локальной сети недоступен — собрать/выкатить
можно через LAN-адрес `172.30.173.240` (alias `crm7-server`).

03 декабря `sha-8576b9a` (предыдущая версия): выпадающие меню «Модулей», «Почты»
и «Документов» перенесены в правую зону шапки; на ширине ≤480px подписи триггеров
скрываются, остаётся компактная иконка. Кнопка «Обновить» в «Мессенджерах» тоже
перенесена вправо. В `LegalDocumentsEditor` добавлен вызов `loadDocs()` при
монтировании — страница «Документы» больше не висит на спиннере. «База данных»,
«Обновления», «Журнал аудита» и «О программе» уже соответствовали правилу и не
менялись. Обновлены исходные тесты `frontend/src/views/settings/settings-pages.test.ts`.

Предыдущие обновления 03 декабря: `sha-4e35e8f` — `SettingsMail` загружает данные
только активного раздела и кэширует уже открытые вкладки; невалидные под-адреса
почты и модулей нормализуются на первый доступный раздел; `sha-d275d13` —
прицельный аудит: убраны мёртвые импорты в страницах `views/settings`, пароль
локального админа удалён из документации, обновлён тест шапки настроек;
`sha-f7448fb` — разделение `/settings` на шесть страниц
(`SettingsShell`, `LegalDocumentsEditor`, реестр `sections.ts`, пункты в группе «Система»),
фикс редиректов и lazy-загрузки, восстановление перезаписанных файлов, `CRM_DEFAULT_*`
и вкладка «Единицы измерения»; `sha-6901304` — шапка `PageToolbar` и карточки
`ModuleSettings` на `/settings/modules/requests`. Ранее: `sha-961f5b0` (волны миграции
legacy-шапок, удалён `.page-hero`), `sha-d7e6fe7` (снимки количества в заявках,
`PRICE_UNIT`, `DECIMAL(30,10)`, каталог `units`, миграции `094–097`).

Миграция `093_client_type.sql` применена на тест-стенде (`applied 93, pending 1` → `applied 94, pending 0`),
health `ok`/`database ok`.

Предыдущие обновления: `sha-2947f20` (ветка
`feature/stage-3.4.5-security-access-hardening`: эталон раздела «Заявки», CLI-CARD,
пересортированное меню, усиленная шапка и модалка профиля, четыре типа клиентов
`CLIENT_TYPE`, документация `docs/reference-requests.md`/`docs/ui.md`/`docs/list-rollout.md`),
`sha-eb59326` (REQ-LIST — период, ошибка загрузки, seq-защита поиска, контраст чипа, гейты
черновиков и CTA), `sha-22b3cf2` (REQ-CARD — мета-модалки и меню, deep-link вкладок,
контрол количества, токены, контраст и ARIA). Предыдущие обновления 29 ноября:
`sha-5fb1a20` (REQ-CARD после аудита — меню разделов и действий, три модалки
мета-полей, единые пустые состояния, сортировка через общий `SortDialog`, партийные
операции в одном окне; плюс правки чата, корзины, настроек организации и фото),
`sha-5979bef` (REQ-CARD, чат, корзина, настройки организации, миграция `092_chat_edit_delete.sql`)
и `sha-2f9bc8e` (эталонная модалка «Вид» и фото в `Stocks`).
Предыдущие версии за тот же день: `sha-d6b7c97` (волна 3 — `Stocks`/`StockLots`),
`sha-8a3aa78` (волны 1–2) и `sha-8cc12e3` (навигация 2.0 и эталон CLI-LIST).
Миграций к применению не было, health `ok`/`database ok`.

Образ `1.8.17` собран `deploy/build_images.py --push` с машины разработчика
(фронтенд собирается локально, Docker — на сервере) и соответствует коммиту
`372d6b3` (`master` на момент релиза). Теги: `1.8.17` и `sha-372d6b3`.
На всех стендах применена миграция `079_status_colors_contrast.sql`
(`migrate.php`: applied 80, pending 0), health `ok`/`database ok` локально
и по публичным адресам.

Фид обновлений (`update.crm7.ru/v1/releases.json`) обновлён 2026-12-05 (последняя — `2.0.0`):
`1.4.0 → … → 1.8.17 → 2.0.0` — всего 41 запись. Образ `1.4.3` не публиковался,
поэтому записи нет — цепочка `min_from` идёт `1.4.4 ← 1.4.2`. Все теги
проверены в GHCR (`--verify-images`). Стенды уже на `2.0.0`, таймеры demo/k
при следующем запуске увидят актуальную версию и обновлений не предложат.
Детали перехода — в [RELEASE-2.0.md](RELEASE-2.0.md).

Демо-стенд обновляет себя сам: в `crm7-demo-php` смонтирован
`/var/lib/crm7-updater/demo` и задан `CRM7_UPDATE_DIR`. Таймеры:
`crm7-update-demo.timer` (каждые ~30 минут), `crm7-update-k.timer` (раз в
сутки).

Демо-стенд в режиме `DEMO_MODE=true`: страница входа показывает учётные записи
`demo_root` / `demo_admin` / `demo_manager` / `demo_client` (пароль `demo123456`,
создаются `php api/bin/seed-demo-users.php`) для быстрого входа при отладке.

## Сборка образов и релиз

Образы собираются на сервере (локальный Docker не нужен), скрипты ходят по
SSH с ключом `~/.ssh/id_ed25519`:

```powershell
cd C:\AI_Proects\crm7

# собрать образы из текущего frontend/dist и api/
python deploy\build_images.py --skip-build
# то же + запушить в GHCR
python deploy\build_images.py --skip-build --push

# выкатить тег на стенд (test | k | demo | all)
python deploy\release_crm7.py --env test --tag sha-798348b
python deploy\release_crm7.py --env demo --tag 1.5.0
```

`release_crm7.py` меняет `CRM7_VERSION` в `.env`, делает `compose pull`,
прогоняет миграции и пересоздаёт контейнеры. Данные (`./data`, `./storage`)
не трогаются.

CI на push в `master` (`.github/workflows/ci.yml`) сам собирает и пушит
`ghcr.io/siteix-ru/crm7-app:sha-<sha>` и `crm7-web:sha-<sha>`.
Раскатка — workflow `deploy-test.yml` (self-hosted runner на сервере) или
`release_crm7.py`.

### Self-hosted runner

Runner `crm7-server` живёт на сервере и обслуживает `deploy-test.yml`:

- каталог `/srv/runner-crm7`, пользователь `ghrunner` (группа `docker`),
  версия runner `2.338.2`;
- сервис `actions.runner.crm7.service` (`systemctl status|restart|stop`),
  логи — `journalctl -u actions.runner.crm7.service`;
- `KillMode=control-group` обязателен: при `KillMode=process` старый
  `Runner.Listener` остаётся жить после рестарта, и новый получает
  `Session Conflict` (в логах «A session for this runner already exists»).
  Лечится так: `systemctl stop`, `pkill -u ghrunner -f Runner.Listener`,
  затем старт (после правки юнита — просто `systemctl restart`);
- метки: `self-hosted`, `Linux`, `X64`, `crm7`;
- перерегистрация: `./register.sh` под `ghrunner` (скрипт сам выбирает
  `--pat` для `ghp_`/`github_pat_` и `--token` для registration token);
  PAT после регистрации удаляется, runner хранит только credentials;
- `ghrunner` имеет право писать `/srv/projects/crm7-test/.env` (группа
  `docker`, `664`) — workflow делает там `sed -i`. Updater сохраняет режим,
  владельца и группу этого файла при замене (`set_version()`), но ACL не
  сохраняются: после ручного `chown`/`setfacl` проверяйте доступ `ghrunner`
  отдельно. Каталог `app/api/config/` и его файлы принадлежат `www-data` (82)
  и имеют права `0750`/`0600` — см. `docs/images.md`.

Проверить, что runner на месте:

```powershell
$tok = (Get-Content "$env:USERPROFILE\.secrets\crm7\gh-token-runner.txt" -Raw).Trim()
curl.exe -s -H "Authorization: Bearer $tok" https://api.github.com/repos/siteix-ru/crm7/actions/runners
```

## Проверка

```powershell
curl.exe -s https://k.crm7.ru/api/v2/health
curl.exe -s https://test.crm7.ru/api/v2/health
curl.exe -s https://demo.crm7.ru/api/v2/health
curl.exe -s https://siteix.ru/api/health
curl.exe -s https://glowcrm.crm7.ru/api/health
```

Caddy: конфиг на хосте `/srv/proxy/Caddyfile`, после правки —

```powershell
ssh crm7-server "docker exec proxy-caddy caddy validate --config /etc/caddy/Caddyfile"
ssh crm7-server "docker exec proxy-caddy caddy reload --config /etc/caddy/Caddyfile"
```

## Особенности

- `/srv/projects/crm7-*`, `/srv/projects/siteix`, `/srv/projects/landing`,
  `/srv/projects/crm7-site` принадлежат `root`; `fynjy` управляет только
  контейнерами (группа `docker`), файлы меняет через `root`-доступ.
- `/srv/projects/glowcrm` и `/srv/projects/mediator*` принадлежат `fynjy`.
- Порты 80/443 публикует `proxy-caddy`; прикладные контейнеры сидят во
  внутренней сети и наружу не смотрят.
- `crm7-demo` и `crm7-test` используют отдельные базы MariaDB в своих
  compose-проектах; `crm7-k` — рабочий стенд с реальными данными.
