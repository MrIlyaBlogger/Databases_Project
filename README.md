# Курсовой проект по базам данных

[Техническое задание](docs/technical-specification.pdf)

## Локальное окружение

Выполните команды из корня проекта в PowerShell. В PyCharm выберите интерпретатор `.venv/Scripts/python.exe`.

```powershell
if (!(Test-Path .venv/Scripts/python.exe)) { py -m venv .venv }
& ./.venv/Scripts/python.exe -m pip install -r requirements.txt
if (!(Test-Path .env)) { Copy-Item .env.example .env }
```

Перед первым запуском задайте локальные пароли в `.env`. Пароль в `DATABASE_URL` должен совпадать с `POSTGRES_PASSWORD`. Если пароль содержит специальные символы, закодируйте их в URL.

Запустите Docker Desktop и поднимите PostgreSQL и pgAdmin.

```powershell
docker compose up -d --wait
```

База `coursework` доступна на `127.0.0.1:5433`. Строка подключения хранится в `DATABASE_URL` в `.env`.

Откройте [pgAdmin](http://127.0.0.1:5051) и войдите с `PGADMIN_DEFAULT_EMAIL` и `PGADMIN_DEFAULT_PASSWORD` из `.env`. В **Register → Server** укажите хост `postgres`, порт `5432`, базу `coursework`, пользователя `postgres` и пароль `POSTGRES_PASSWORD`.
