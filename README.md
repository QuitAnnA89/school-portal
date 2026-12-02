# Школьный портал

Портал частной школы: электронный журнал, расписание, оценки и лента новостей для учителей, учеников и родителей.

Сейчас готов **срез 1 «Вход»**: логин, refresh-токены с ротацией, logout, роли и `/users/me`. Порядок следующих срезов — в [docs/decisions.md](docs/decisions.md#план-срезов-2026-11-30).

Стек: NestJS 12, Drizzle ORM, PostgreSQL 18, Vitest.

## Что нужно установить

- **Node.js 24.15 или новее в линейке 24** — проект требует `^24.15.0` (`engines` в `backend/package.json`): ниже 24.15 не работают инструменты Nest CLI. На другой версии `npm ci` остановится с ошибкой: так задано в `backend/.npmrc`. Проверить: `node -v`.
- **Docker** — для Postgres, Mailpit и pgAdmin, а также для интеграционных тестов.

## Запуск

1. Скопируйте `.env.example` в `.env` (в корне репозитория) и заполните:
   - `POSTGRES_USER`, `POSTGRES_PASSWORD`, `POSTGRES_DB` — те же значения подставьте в `DATABASE_URL`;
   - `PGADMIN_EMAIL`, `PGADMIN_PASSWORD` — вход в pgAdmin (`docker compose up` поднимает его вместе с базой). Email должен быть в правильном формате, например `admin@example.com`, иначе pgAdmin не запустится;
   - `JWT_SECRET` — случайная строка, например:
     ```bash
     node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
     ```
2. Поднимите базу и сервисы:
   ```bash
   docker compose up -d
   ```
3. Установите зависимости и накатите миграции:
   ```bash
   cd backend
   npm ci
   npx drizzle-kit migrate
   ```
4. Соберите проект и создайте первого администратора (скрипт запускает уже собранный код из `dist`):
   ```bash
   npm run build
   npm run admin:create
   ```
5. Запустите сервер в режиме разработки:
   ```bash
   npm run start:dev
   ```
   API: `http://localhost:3000`.

Что поднимает Docker (порты открыты только для `localhost`):

| Сервис | Адрес |
|---|---|
| PostgreSQL | `localhost:5433` |
| Mailpit (тестовая почта) | `http://localhost:8025` |
| pgAdmin | `http://localhost:5050` |

## API (срез 1)

| Маршрут | Доступ | Что делает |
|---|---|---|
| `POST /auth/login` | все | email + пароль → access-токен в теле, refresh-токен в httpOnly cookie |
| `POST /auth/refresh` | с cookie | гасит старый refresh, выдаёт новую пару (ротация) |
| `POST /auth/logout` | все | гасит refresh, стирает cookie, всегда 204 |
| `GET /users/me` | с access-токеном | профиль и роли |

Новый маршрут закрыт по умолчанию (глобальный `JwtAuthGuard`); открыть — `@Public()`, ограничить ролями — `@Roles()`.

## Тесты

Из папки `backend`:

```bash
npm test            # unit-тесты
npm run test:e2e    # интеграционные: HTTP + настоящий Postgres (нужен запущенный Docker)
npm run lint        # линтер
npx tsc --noEmit    # проверка типов
```

Интеграционные тесты сами поднимают отдельный Postgres через Testcontainers — база из `docker compose` им не нужна и не затрагивается.

## Документация

- [docs/decisions.md](docs/decisions.md) — решения по схеме и безопасности, план срезов, что отложено.
- [docs/schema.dbml](docs/schema.dbml) — схема базы (открывается в [dbdiagram.io](https://dbdiagram.io)).
- [docs/theory.md](docs/theory.md) — учебная шпаргалка по темам проекта.
