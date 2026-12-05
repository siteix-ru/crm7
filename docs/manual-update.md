# Ручное обновление: Git и Docker

Справочник для случая, когда нет агента, оборвалась связь или нужно сделать всё
самому через консоль. Все команды — из корня репозитория, если не указано иное.
Сервер по умолчанию: `root@www.crm7.ru`, SSH-порт `21023`, ключ
`~/.ssh/id_ed25519`.

Пользовательские инструкции со скриншотами: <https://update.crm7.ru/>.

Актуальный релиз — **2.0.0** (2026-12-05, тег `v2.0.0`, коммит `ed8a484`).
Примеры команд с `1.4.0` ниже оставлены как шаблон: подставьте `2.0.0` вместо
`1.4.0`, если обновляетесь с `1.8.17`. Подробности — [RELEASE-2.0.md](RELEASE-2.0.md).

## 0. Что где происходит

| Где | Что делает |
|---|---|
| Локальный репозиторий | правки, `git add`, `git commit` |
| GitHub (`siteix-ru/crm7`) | хранит коммиты; сюда идёт `git push` |
| Dev-сервер (`/srv/build/crm7`) | сборка образов `crm7-app` и `crm7-web` |
| GHCR | реестр образов `ghcr.io/siteix-ru/crm7-app`, `.../crm7-web` |
| `/srv/projects/crm7-{test,demo,k}` | окружения: `.env`, `docker-compose.yml`, тома |
| Тома окружения | БД, `config/`, `storage/`, `var/` — релиз их не трогает |

Порядок при изменении кода:

1. закоммитить и запушить код;
2. собрать образы и опубликовать их в GHCR;
3. выпустить тег на `test`, проверить;
4. выпустить на `k`/`all`, если тест прошёл.

Локальный Docker не нужен: `build_images.py` собирает образы по SSH на
dev-сервере. Локально нужны Git, Python, Node.js (для сборки фронтенда) и SSH.

## 1. Подготовка

### 1.1. Инструменты

```powershell
git --version
python --version
node --version
npm --version
python -c "import paramiko; print(paramiko.__version__)"
ssh -V
```

Ожидаемо:

- `git version 2.x…`;
- `Python 3.12.x` (подойдёт 3.9+);
- `v22.x` или новее для Node.js;
- версия npm;
- число версии `paramiko`, например `5.0.0`;
- `OpenSSH_for_Windows_…` или другая версия OpenSSH.

Если `paramiko` не найден:

```powershell
python -m pip install paramiko
```

Если не установлены зависимости фронтенда:

```powershell
cd frontend
npm ci
cd ..
```

### 1.2. Состояние репозитория

```powershell
git status
git branch --show-current
git log --oneline -5
git remote -v
```

Ожидаемо:

- ветка `master`;
- в `git status` — `nothing to commit, working tree clean` или список ваших
  изменений;
- `git remote -v` — две строки GitHub: `fetch` и `push`;
- последние коммиты в стиле `CRM7: <область> — <суть>`.

### 1.3. Связь с сервером

```powershell
ssh -p 21023 root@www.crm7.ru "echo SSH_OK"
```

Ожидаемо: `SSH_OK`.

Если `Permission denied (publickey)` — не тот ключ. Укажите его явно:

```powershell
ssh -i $HOME\.ssh\id_ed25519 -p 21023 root@www.crm7.ru "echo SSH_OK"
```

Если `Connection timed out` или `Connection refused` — проверьте VPN, интернет и
порт `21023`.

### 1.4. Доступ к GHCR

Образы публичные: клиенты тянут их анонимно, токен не нужен. Вход с GitHub PAT
нужен только для публикации (scope `write:packages`):

```bash
echo "$GHCR_TOKEN" | docker login ghcr.io -u <github-user> --password-stdin
```

Ожидаемо: `Login Succeeded`. Токен в репозиторий и `.env` не записывать.

## 2. Git: коммит и пуш вручную

### 2.1. Посмотреть изменения

```powershell
git status --short
```

Обозначения:

| Код | Значение |
|---|---|
| `M ` | изменён и уже в индексе |
| ` M` | изменён, но ещё не в индексе |
| `A ` | новый файл в индексе |
| `??` | новый файл, Git его не отслеживает |
| `D ` | удалён и уже в индексе |
| ` D` | удалён, но ещё не в индексе |

Подробности:

```powershell
git diff            # что изменилось вне индекса
git diff --cached   # что попадёт в коммит
```

### 2.2. Индекс и коммит

```powershell
git add -A
git diff --cached --stat
git commit -m "CRM7: <область> — <суть>"
```

- `git add -A` — добавляет все изменения, включая удаления и новые файлы.
- `git diff --cached --stat` — показывает, что именно уйдёт в коммит.
- `git commit` — создаёт локальный коммит. Сообщение — в стиле репозитория,
  по-русски, одна строка.

Ожидаемо:

```text
[master 1a2b3c4] CRM7: заявки — ...
 3 files changed, 42 insertions(+), 5 deletions(-)
 create mode 100644 ...
```

Если вышло `nothing to commit, working tree clean` — изменений нет, коммит не
создан.

Если сработал pre-commit hook и коммит отклонён — исправьте замечания, снова
`git add -A` и новый `git commit`. Не используйте `--no-verify` без причины.

### 2.3. Пуш

```powershell
git push origin master
```

Ожидаемо:

```text
Enumerating objects: 12, done.
...
To https://github.com/siteix-ru/crm7.git
   f72c6c7..1a2b3c4  master -> master
```

Строка `master -> master` означает, что ветка на GitHub обновилась. Если вышло
`Everything up-to-date` — этот коммит уже был отправлен.

### 2.4. Получить изменения с GitHub

Если работаете не один или подтягиваете свежий `master`:

```powershell
git fetch origin
git status
git pull --ff-only origin master
```

- `git fetch origin` — скачивает новые коммиты, не меняя рабочие файлы; обычно
  выводит только имена обновлённых веток или ничего.
- `git status` — покажет, на сколько коммитов вы впереди/позади `origin/master`.
- `git pull --ff-only` — перематывает ветку вперёд без merge-коммита.

Ожидаемо: `Already up to date.` или `Updating abc1234..def5678`, `Fast-forward`
и список изменённых файлов. Если вышло `fatal: Not possible to fast-forward` —
локальные и удалённые изменения разошлись: закоммитьте свои правки, затем
`git pull --rebase origin master`, разрешите конфликты и только потом пушьте.
Force-push без явной необходимости не использовать.

### 2.5. Проверка

```powershell
git status
git log --oneline -1
git ls-remote origin master
git rev-parse HEAD
```

Ожидаемо:

- `git status` — `Your branch is up to date with 'origin/master'`;
- хеш из `git ls-remote origin master` совпадает с `git rev-parse HEAD`.

### 2.6. Если что-то пошло не так

| Сообщение | Что значит | Что делать |
|---|---|---|
| `not a git repository` | команда не в корне репозитория | `cd` в корень проекта |
| `nothing to commit` | изменений нет | коммит не нужен |
| `Authentication failed` / `Invalid username or token` | GitHub не принял пароль/токен | обновить PAT в Git Credential Manager (`git credential-manager github login`) или через учётные данные Windows; пароль GitHub больше не подходит |
| `could not resolve host` / `Connection timed out` | нет сети/VPN | коммит остался локально; повторить `git push`, когда связь появится |
| `Updates were rejected because the remote contains work…` | на GitHub есть чужие коммиты | `git pull --rebase origin master`, разрешить конфликты, `git push` |
| `Permission denied (publickey)` при SSH | не тот ключ | указать `-i` или добавить ключ на сервер |
| pre-commit hook failed | проверки не прошли | исправить, `git add -A`, новый коммит |

Проверить, есть ли неотправленные коммиты:

```powershell
git log --oneline origin/master..HEAD
git status
```

Отменить последний локальный коммит, оставив изменения в индексе:

```powershell
git reset --soft HEAD~1
```

`git reset --hard` удаляет изменения — применять только осознанно.

### 2.7. Скрипт

Вместо шагов 2.2–2.3 можно запустить `commit-push.cmd` (двойной клик или
`commit-push.cmd "CRM7: ..."`). Он делает `git add -A`, коммит и `git push`,
повторяет пуш при обрыве связи.

## 3. Docker: сборка, публикация, релиз

### 3.1. Тег и версия

- Версия по умолчанию — `version` из `frontend/package.json`.
- Коммит — `git rev-parse --short HEAD`.
- Образы получают два тега: `<version>` и `sha-<commit>`.

Если выпускаете новую версию, поднимите `version` в `frontend/package.json` и
закоммитьте это до сборки (или передайте `--tag` явно).

```powershell
Select-String -Path frontend\package.json -Pattern '"version"'
git rev-parse --short HEAD
```

Ожидаемо: строка версии и короткий хеш, например `1.3.0` и `a1b2c3d`. Тег должен
содержать только латиницу, цифры, точку, дефис или подчёркивание.

Перед сборкой рабочее дерево лучше закоммитить: тег `sha-<commit>` всегда указывает
на `HEAD`, даже если в образ попали незакоммиченные правки.

### 3.2. Сборка и публикация

Только собрать на dev-сервере, без публикации:

```powershell
python deploy/build_images.py --tag 1.4.0
```

Собрать и запушить в GHCR:

```powershell
python deploy/build_images.py --tag 1.4.0 --push
```

Что делает команда:

1. `npm run build` во `frontend/` (локально);
2. пакует `frontend/dist`, `api/`, `Dockerfile.*`, `nginx.conf` в архив;
3. по SSH загружает архив в `/srv/build/crm7`;
4. на сервере выполняет `docker build` для `crm7-app` и `crm7-web`;
5. с `--push` отправляет оба тега каждого образа в GHCR.

Ожидаемый вывод:

```text
== building frontend ==
...
version=1.4.0 sha=1a2b3c4
images: ghcr.io/siteix-ru/crm7-app  ghcr.io/siteix-ru/crm7-web
context: 1234567 bytes
uploaded
...
BUILD_OK
build OK (pushed)
```

Признак успеха — `BUILD_OK` и `build OK`, код возврата `0`. С `--push` в выводе
будут строки `The push refers to repository […]` и `1.4.0: digest: sha256:…`.

Полезные флаги:

| Флаг | Значение |
|---|---|
| `--tag 1.4.0` | тег версии (по умолчанию из `package.json`) |
| `--push` | опубликовать образы в GHCR |
| `--skip-build` | не собирать фронтенд, взять готовый `frontend/dist` |
| `--server root@host:port` | другой сервер |
| `--key путь` | другой SSH-ключ |

`--skip-build` опасен: можно упаковать старую сборку фронтенда. Без `--push`
образы остаются только на dev-сервере, и релиз на окружения не сможет их
скачать.

### 3.3. Релиз на окружение

```powershell
python deploy/release_crm7.py --env test --tag 1.4.0
```

Окружения: `test`, `demo`, `k`, `all` (все три). Для каждого окружения скрипт:

1. меняет `CRM7_VERSION` в `/srv/projects/crm7-<env>/.env`;
2. выполняет `docker compose pull`;
3. применяет миграции: `docker compose run --rm php php /var/www/html/api/bin/migrate.php`;
4. выполняет `docker compose up -d`;
5. проверяет health и печатает статус контейнеров.

Ожидаемый вывод:

```text
=== test ===
...
CRM7 migrations
applied: 36, pending: 1

pending:
  new  037_example.sql

applied 037_example.sql
migrations done
 Container crm7-test-app  Started
 Container crm7-test-php  Started
 Container crm7-test-web  Started
crm7-test-app    Up 5 seconds
crm7-test-php    Up 5 seconds
crm7-test-web    Up 5 seconds
{"ok":true,"data":{"status":"ok","database":"ok","time":"…","php":"8.2…"}}
RELEASE_OK_test
release OK: test @ 1.4.0
```

Если миграций нет, вместо списка будет `nothing to apply`, затем
`migrations done`. Признак успеха — `RELEASE_OK_<env>` и `release OK`.

Флаги:

| Флаг | Значение |
|---|---|
| `--env test` | одно окружение (`demo`, `k`) |
| `--env all` | все три окружения |
| `--tag sha-1a2b3c4` | откат/релиз по SHA-тегу |
| `--no-pull` | не делать `docker compose pull` (образ уже на сервере) |

`release_crm7.py` не откатывает миграции. Если релиз содержит необратимую
миграцию, сначала сделайте резервную копию БД.

### 3.4. Проверка на сервере

```powershell
ssh -p 21023 root@www.crm7.ru
```

Дальше на сервере:

```bash
cd /srv/projects/crm7-test
grep '^CRM7_VERSION=' .env
docker compose ps
docker compose logs --tail=100 php web
docker exec crm7-test-web wget -qO- http://127.0.0.1/api/v2/health
```

Ожидаемо:

- `.env` содержит `CRM7_VERSION=1.4.0`;
- `docker compose ps` — контейнеры `app`, `php`, `web` в состоянии `Up`;
- в логах нет `Fatal error`, `PHP Parse error`, `502`, `connection refused`;
- health возвращает HTTP 200 и JSON:

```json
{"ok":true,"data":{"status":"ok","database":"ok","time":"2026-10-23T12:00:00+00:00","php":"8.2.…"}}
```

Если `"database":"error"` и `"status":"degraded"` — образ тут не виноват:
проблема с БД или конфигом окружения. Смотрите `.env`, `config/` и логи `php`.

После проверки откройте сайт окружения, войдите и проверьте список заявок и
несколько ключевых страниц.

### 3.5. Откат

Откат — это релиз предыдущего тега:

```powershell
python deploy/release_crm7.py --env k --tag sha-1a2b3c4
```

Нужный SHA можно найти в `git log --oneline` или в GHCR. После отката снова
проверьте `RELEASE_OK_<env>`, health и версию в `.env`.

Помните: код откатится, а миграции БД — нет. Если миграция уже изменила схему,
может понадобиться восстановление БД из резервной копии.

Ручной откат без скрипта (на сервере):

```bash
cd /srv/projects/crm7-k
sed -i 's/^CRM7_VERSION=.*/CRM7_VERSION=sha-1a2b3c4/' .env
grep -q '^CRM7_VERSION=' .env || echo 'CRM7_VERSION=sha-1a2b3c4' >> .env
docker compose pull
docker compose run --rm php php /var/www/html/api/bin/migrate.php
docker compose up -d
docker exec crm7-k-web wget -qO- http://127.0.0.1/api/v2/health
```

### 3.6. Полный цикл одной командой

```powershell
python deploy/update_images.py --mode full --env test --tag 1.4.0
```

Или двойной клик по `docker-update.cmd` — интерактивное меню: собрать,
опубликовать, выпустить или полный цикл. Полезные варианты:

```powershell
python deploy/update_images.py --mode push --tag 1.4.0 --dry-run
python deploy/update_images.py --mode release --env k --tag sha-1a2b3c4
```

`--dry-run` показывает команды без запуска. Для `k` и `all` подтверждение по
умолчанию — «нет».

### 3.7. Частые ошибки

| Сообщение | Что значит | Что делать |
|---|---|---|
| `paramiko is required` | нет Python-модуля | `python -m pip install paramiko` |
| `frontend build not found` | нет `frontend/dist` | убрать `--skip-build` или собрать фронтенд |
| `Connection refused` / `timed out` | нет SSH/VPN | проверить VPN, порт `21023`, ключ |
| `Permission denied (publickey)` | не тот SSH-ключ | указать `--key` или добавить ключ на сервер |
| `unauthorized` / `denied` при push | GHCR не авторизован для публикации | `docker login ghcr.io` с PAT и scope `write:packages` |
| `manifest unknown` / `not found` | тега нет в GHCR | сначала `build_images.py --push` с этим тегом |
| `no space left on device` | закончилось место | `docker image prune`, `docker builder prune`; **не** удалять тома |
| `build FAILED` | сборка на сервере не прошла | смотреть вывод выше: Docker, место, ошибка в коде |
| `release FAILED (envs without OK: […])` | релиз не подтвердился | смотреть вывод и health; окружения могли обновиться частично |
| health `database: error` | нет связи с БД | проверить `.env`, `config/`, логи `php`; образ не пересобирать |
| `database backup failed` | нет `mariadb-dump`/`mysqldump` или прав | `docker compose exec db mariadb-dump --version`; проверить `MARIADB_*` |
| `database did not become ready` | БД не стартовала | `docker compose logs db`; повторить обновление |
| `health check failed` | приложение не поднялось | `docker compose logs --tail=100 php web`; дамп сохранён |
| `could not resolve host` при git push | нет сети/VPN | коммит локальный; повторить push позже |

### 3.8. Автообновление клиента

Клиентское окружение обновляется по публичному фиду
`https://update.crm7.ru/v1/releases.json`; токены не нужны.

```powershell
python deploy/crm7_updater.py --check
python deploy/crm7_updater.py --apply --project-dir /srv/projects/crm7-demo --dry-run
python deploy/crm7_updater.py --apply --project-dir /srv/projects/crm7-demo --yes
python deploy/crm7_updater.py --apply --all --project-dir /srv/projects/crm7-demo --yes
```

`--apply` делает дамп БД в `update-crm-7/` (режим 0600), меняет
`CRM7_VERSION` в `.env`, тянет образы, поднимает `db` и ждёт готовности,
применяет миграции, перезапускает контейнеры и проверяет health. При ошибке
возвращает версию в `.env` и перезапускает контейнеры; дамп остаётся.
Применённые миграции не откатываются. `--skip-backup` — только осознанно.

`--all` применяет всю цепочку до последней версии: если стенд пропустил
1.4.4 и 1.4.5, он последовательно поставит обе, с отдельным бэкапом и
проверкой health на каждом шаге. Без `--all` ставится только следующая
версия. Цепочка строится по `min_from`; публикатор требует, чтобы `min_from`
каждого релиза совпадал с предыдущей версией (без разрывов).

Перед изменением `.env` апдейтер пишет `pending.json` с целевой версией.
Если процесс прервался после смены версии, следующий запуск увидит маркер,
проверит версию контейнеров и health: завершённое обновление очистит маркер,
а незавершённое — откатит `.env` и контейнеры. Файл не редактировать вручную;
смотреть лог и `status.json`. Параллельные запуски одного стенда блокируются
`flock`.

Публикация фида после релиза, прошедшего test:

```powershell
python deploy/publish_update_feed.py --dry-run
python deploy/publish_update_feed.py --verify-images
```

Источник фида — `deploy/update-feed.json`; версии идут по возрастанию,
`min_from` — предыдущая версия. Публикатор проверяет непрерывность цепочки.
Сайт фида живёт в `/srv/build/crm7-update/public` и смонтирован в контейнер
`crm7-update-web`, поэтому публикация не требует пересборки образа.

### 3.9. Автообновление на стендах

На сервере установлены systemd-таймеры:

- `crm7-update-demo.timer` — каждые 30 минут;
- `crm7-update-k.timer` — ежедневно в 03:30 (±20 минут);
- `crm7-update-request@demo.path` / `@k.path` — запуск обновления из админки.

Оба запускают `/usr/local/bin/crm7-update <env>`, который вызывает
`/opt/crm7-updater/crm7_updater.py --apply --all --yes`. Логи —
`/var/log/crm7-updater/<env>.log` (logrotate, 8 недель), бэкапы БД —
`/srv/projects/crm7-<env>/update-crm-7/` (хранится 10 последних).

На время обновления обёртка создаёт
`/var/lib/crm7-updater/<env>/maintenance`, останавливает `cron` и снимает
флаг/запускает `cron` на выходе (в том числе при ошибке). API при этом
отвечает `503 maintenance` всем, кроме технического администратора;
исключения — `/health`, вход, публичные настройки и `/admin/update/*`.
Фронтенд показывает экран «Идут технические работы». Флаг старше часа
считается зависшим и игнорируется, а обёртка удаляет его при следующем
запуске. Если экран не исчез после обновления — проверить процесс и лог,
затем удалить флаг вручную.

Установка/обновление юнитов: скопировать `deploy/crm7_updater.py` и каталог
`deploy/stand-updater/` на сервер, затем:

```bash
sh stand-updater/install.sh
```

Пауза и возобновление:

```bash
touch /etc/crm7-updater/k.disabled   # или demo.disabled
rm /etc/crm7-updater/k.disabled
```

Проверка:

```bash
systemctl list-timers --all | grep crm7
systemctl start crm7-update@demo.service
tail -20 /var/log/crm7-updater/demo.log
```

Таймеры реагируют только на опубликованный фид. Публикуйте фид после проверки
demo: k подхватит релиз ночью. Перед ручным `release_crm7.py` на тот же стенд
поставьте таймер на паузу, чтобы не было двух одновременных обновлений.

В админке: **Настройки → Обновления** (только технический администратор).
«Проверить обновления» показывает текущую версию, цепочку и последнюю
доступную; кнопка «Обновить до <версия>» пишет запрос в
`/var/lib/crm7-updater/<env>/request.json`, systemd path unit запускает
обновление, а страница показывает статус и хвост лога. Для этого
php-контейнеру нужны `CRM7_ENV`, `CRM7_VERSION`, `CRM7_UPDATE_DIR` и том
`/var/lib/crm7-updater/<env>:/var/lib/crm7-updater`. Для теста фида можно
задать `CRM7_UPDATE_FEED` (по умолчанию — публичный
`https://update.crm7.ru/v1/releases.json`).

Если обновление зависло:

- `status.json` со `state=stalled` — истёк таймаут `queued`/`running`;
  смотреть `/var/log/crm7-updater/<env>.log` и повторить запуск;
- `pending.json` — прерванный шаг; не удалять вручную, запустить
  `crm7-update <env>` и проверить лог/`status.json`;
- `maintenance` — идёт обновление; если процесс не запущен и флагу больше
  часа, удалить файл и проверить, что `cron` поднят;
- «already running» — параллельный запуск; дождаться или проверить
  `crm7-update@<env>.service`.

## 4. Безопасность

- `k` — реальные данные клиента: `seed-demo.php` и `seed-dev.php` там не
  запускать.
- `docker compose down -v` и `docker system prune --volumes` удаляют тома с БД и
  файлами. На серверах так не делать.
- `.env`, `config/database.json`, `storage/`, дампы БД — не коммитить и не
  пересылать в образ.
- Перед релизом с миграцией — резервная копия БД.
- Секреты GHCR и SSH-ключи хранить вне репозитория.

## 5. Чек-лист

- [ ] VPN и SSH работают (`SSH_OK`).
- [ ] `git status` ожидаемый; рабочее дерево закоммичено.
- [ ] Коммит создан и отправлен: `git status` — `up to date`.
- [ ] Версия/тег выбраны; `sha` совпадает с нужным коммитом.
- [ ] Образы собраны и опубликованы: `BUILD_OK` + `build OK (pushed)`.
- [ ] Релиз на `test`: `RELEASE_OK_test` + `release OK`.
- [ ] Health: `"status":"ok"`, `"database":"ok"`.
- [ ] Сайт, вход и ключевые страницы проверены.
- [ ] Только после этого — релиз на `k` или `all`.
- [ ] При проблеме — откат на предыдущий `sha-<commit>` и проверка health.
