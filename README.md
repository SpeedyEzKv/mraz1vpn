# Mraz1VPN

Telegram-бот и mini app для VPN-подписок.

## Запуск на Windows без VPS

Нужен Node.js 22.13+ (на этом ПК установлен Node.js 24). Запустите `Start-Local.cmd`.
Скрипт установит зависимости, соберёт приложение, запустит отдельную локальную PostgreSQL,
HTTPS-туннель Cloudflare и бота в режиме polling. Docker и открытие портов роутера не нужны.

При первом запуске появится окно ввода токена @mraz1vpn_bot. Токен и случайные пароли
хранятся в `.env.local`, база — в `.local/postgres`. Эти файлы исключены из Git;
не публикуйте и не удаляйте их при обновлении. Токен можно заменить через `Set-Bot-Token.cmd`.
После замены токена остановите и заново запустите приложение.

Для остановки используйте `Stop-Local.cmd`. Остановка сохраняет базу.
Состояние и текущий адрес кабинета записаны в `.local/status.json`,
диагностические сообщения — в `.local/runtime.log` и `.local/tunnel.log`.
Секреты маскируются в журнале приложения.

Временный адрес `https://*.trycloudflare.com` меняется при перезапуске.
Бот автоматически обновляет кнопку меню и ссылки в новых ответах `/start`.
Кнопки в старых сообщениях могут вести на прежний адрес — отправьте `/start` заново.
Для постоянного адреса на своём домене понадобится настроенный именованный туннель.
Компьютер должен оставаться включённым и подключённым к интернету.
Quick Tunnel предназначен для временного запуска и разработки.

Этот запуск восстанавливает бота и кабинет. VPN-туннель, выдача VPN-ключей и оплата
в текущей версии ещё не реализованы; прежние подписки без резервной копии базы не восстановятся.

Проверки локального запуска:

```sh
npm run test:local
node scripts/check-db.mjs
```

Вторая команда поднимает отдельную тестовую PostgreSQL на порту 55433 и запускает
тесты сервера, включая вход через Telegram и изоляцию данных. Рабочая база не изменяется.

## Состав

| Часть | Что внутри |
|---|---|
| `server/` | Node.js 22 + TypeScript: Fastify (API), grammY (бот), Kysely + PostgreSQL |
| `web/` | Mini app: Preact + Vite, своя дизайн-система на CSS-токенах |
| `Caddyfile` | HTTPS (Let's Encrypt), статика mini app, прокси на API |
| `docker-compose.yml` | Postgres, миграции, сервер, Caddy |

## Безопасность данных

- Токен бота, ключи панели и платёжек есть только в `.env` на сервере. В mini app они не попадают.
- Вход: Telegram передаёт `initData`, сервер проверяет подпись токеном бота и свежесть, выдаёт сессию на час. Истекла — клиент молча входит заново.
- Изоляция в базе (Row Level Security): каждый запрос от юзера идёт ролью `mraz_app` с `app.user_id` из подписанной сессии. На каждой таблице RLS включён в режиме FORCE, а политика пропускает только строки владельца. Удалять (`DELETE`) приложению запрещено.
- Бот, вебхуки и фоновые задачи работают ролью `mraz_system`. Пароль администратора БД есть только у одноразового контейнера `migrate`.
- Админы: `ADMIN_IDS` в `.env`. Флаг `isAdmin` вычисляет сервер.
- Тесты изоляции (`server/test/isolation.test.ts`) запускаются на каждый push в GitHub Actions.

## Первый запуск на сервере

Нужно: VPS на Ubuntu 22.04/24.04 за пределами РФ, домен с A-записью на IP сервера.

```sh
# 1. Docker
curl -fsSL https://get.docker.com | sh

# 2. Код
git clone https://github.com/SpeedyEzKv/mraz1vpn.git
cd mraz1vpn

# 3. Секреты: скрипт сгенерирует пароли, вписать нужно только BOT_TOKEN
./scripts/init-env.sh
nano .env

# 4. Запуск
docker compose up -d --build

# 5. Проверка
docker compose ps
curl https://mraz1vpn.ru/api/health      # {"ok":true}
```

Затем откройте бота в Telegram, отправьте `/start` и нажмите «Открыть кабинет».

Обновление после изменений в репозитории:

```sh
git pull && docker compose up -d --build
```

## Разработка локально

```sh
# Postgres
docker run -d --name mraz-pg -e POSTGRES_PASSWORD=dev -p 5432:5432 postgres:16-alpine

cd server && npm install
ADMIN_DATABASE_URL=postgres://postgres:dev@localhost:5432/postgres \
APP_DB_PASSWORD=app SYSTEM_DB_PASSWORD=sys npm run migrate:dev
# .env для разработки: BOT_MODE=polling, APP_DATABASE_URL, SYSTEM_DATABASE_URL и т.д.
npm run dev

cd ../web && npm install && npm run dev
```

Тесты:

```sh
cd server
TEST_ADMIN_DATABASE_URL=postgres://postgres:dev@localhost:5432/postgres npm test
cd ../web && npm run lint:tokens
```

## Дизайн-система

Все цвета, шрифты, отступы и радиусы задаются в `web/src/design/tokens.css`. `npm run lint:tokens` не пропустит сборку, если цвет или шрифт где-то прописан напрямую, и запрещает градиенты, тени, стекло и капс с разрядкой.
