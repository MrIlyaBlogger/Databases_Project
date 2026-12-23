# Лепесток

Курсовой проект по базам данных. Цветочный магазин принимает заказы на кассе, на сайте и через учебный маркетплейс. Все каналы используют общий склад. При оформлении PostgreSQL резервирует цветы с учётом срока годности и времени выдачи.

Покупатель собирает букет, выбирает самовывоз или доставку и отслеживает заказ. Сотрудник управляет каталогом, принимает поставки, проводит продажи и просматривает восемь отчётов. Оплата и обмен с партнёром моделируются локально.

[Сценарии демонстрации](docs/demo.md) · [Модель данных и транзакции](docs/model.md) · [Сравнение планов запросов](benchmarks/README.md) · [Техническое задание](docs/technical-specification.pdf)

## Запуск

Понадобятся Docker Desktop и PowerShell. Выполняйте команды из корня проекта. Для новой копии репозитория один раз создайте локальный `.env`. Команды генерируют разные значения для базы данных, приложения, доступа сотрудников и pgAdmin. При наличии `.env` проверьте, что в нём есть все переменные из [.env.example](.env.example).

```powershell
if (!(Test-Path .env)) {
    $settings = Get-Content -Raw -Encoding utf8 .env.example
    foreach ($placeholder in 'local-db-password','local-app-password','local-staff-key','local-pgadmin-password') {
        $settings = $settings.Replace("replace-with-$placeholder", [guid]::NewGuid().ToString('N'))
    }
    [IO.File]::WriteAllText((Join-Path (Get-Location) '.env'), $settings, [Text.UTF8Encoding]::new($false))
}
docker compose up -d --build --wait
```

| Сервис | Как открыть |
|---|---|
| Витрина | [127.0.0.1:8000](http://127.0.0.1:8000/) |
| Личный кабинет покупателя | [Мои заказы](http://127.0.0.1:8000/account.html) · регистрация и вход по телефону и паролю |
| Кабинет сотрудника | [Войти](http://127.0.0.1:8000/staff.html) со значением `STAFF_KEY` из `.env` |
| FastAPI и OpenAPI | [Swagger UI](http://127.0.0.1:8000/docs) · [Схема JSON](http://127.0.0.1:8000/openapi.json) |
| Проверка доступности | [GET /api/health](http://127.0.0.1:8000/api/health) |
| pgAdmin | [127.0.0.1:5051](http://127.0.0.1:5051) · `PGADMIN_DEFAULT_EMAIL` и `PGADMIN_DEFAULT_PASSWORD` |
| PostgreSQL с компьютера | `127.0.0.1:5433`, база `coursework` |

Для регистрации сервера в pgAdmin укажите хост `postgres`, внутренний порт `5432`, базу `POSTGRES_DB`, пользователя `POSTGRES_USER` и пароль `POSTGRES_PASSWORD` из `.env`. Если меняете порт хоста или реквизиты администратора, обновите и `DATABASE_URL` для локальных проверок.

Служба `initialize` применяет новые SQL-файлы по номерам и записывает их в `applied_scripts`. Выход с кодом 0 означает успешную инициализацию. Изменение пароля в `.env` не меняет пароль существующей роли PostgreSQL.

После изменения кода повторите `docker compose up -d --build --wait`. Для остановки с сохранением данных выполните `docker compose down`. Журнал запуска доступен через `docker compose logs initialize app`.

## Структура проекта

| Путь | Назначение |
|---|---|
| [app](app) | REST API на Python 3.12, FastAPI и psycopg. Приложение подключается через роль `flower_app`. |
| [app/static](app/static) | Витрина и кабинеты на HTML, CSS и JavaScript. Иллюстрации каталога созданы в ImageGen. |
| [sql](sql) | Схема PostgreSQL 16, функции, миграции, начальные данные, отчёты, права и индексы |
| [initialize.py](initialize.py) | Подготовка базы при запуске Docker Compose |
| [tests](tests) | Интеграционные тесты API, транзакций и отчётов |
| [benchmarks](benchmarks) | Генератор нагрузки и сравнение планов до и после индексации |

## Проверки

Для тестов и замеров нужен Python 3.12+ на компьютере и запущенный PostgreSQL. В PyCharm выберите `.venv/Scripts/python.exe`.

```powershell
if (!(Test-Path .venv/Scripts/python.exe)) { py -m venv .venv }
& ./.venv/Scripts/python.exe -m pip install -r requirements-dev.txt
& ./.venv/Scripts/python.exe -m pytest -q
```

Тесты создают отдельную временную базу и удаляют её после проверки. Они читают `DATABASE_URL` и `APP_DB_PASSWORD` из `.env`. У администратора должно быть право создавать базы. Для отдельного запуска укажите нужный файл после `-q`.

[Инструкция по замерам производительности](benchmarks/README.md)
