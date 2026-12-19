"""Run integration tests on a disposable database in the local Compose cluster."""

import os
from pathlib import Path
from uuid import uuid4

import psycopg
import pytest
from dotenv import dotenv_values
from fastapi.testclient import TestClient
from psycopg import sql
from psycopg.conninfo import make_conninfo

from app.main import app
from initialize import initialize


@pytest.fixture(scope="session")
def admin_dsn():
    config = dotenv_values(Path(__file__).resolve().parents[1] / ".env")
    admin = os.getenv("ADMIN_DATABASE_URL") or config["DATABASE_URL"]
    password = os.getenv("APP_DB_PASSWORD") or config["APP_DB_PASSWORD"]
    name = "test_flowers_" + uuid4().hex
    dsn = make_conninfo(admin, dbname=name)
    with psycopg.connect(admin, autocommit=True) as server:
        server.execute(sql.SQL("CREATE DATABASE {}").format(sql.Identifier(name)))
        try:
            with psycopg.connect(dsn) as db:
                initialize(db, password)
                initialize(db, password)
            with pytest.MonkeyPatch.context() as settings:
                settings.setenv("DATABASE_URL", make_conninfo(dsn, user="flower_app", password=password))
                settings.setenv("STAFF_KEY", uuid4().hex)
                yield dsn
        finally:
            server.execute(sql.SQL("DROP DATABASE {} WITH (FORCE)").format(sql.Identifier(name)))


@pytest.fixture
def admin_conn(admin_dsn):
    with psycopg.connect(admin_dsn) as db:
        with db.transaction(force_rollback=True):
            db.execute("SET LOCAL TIME ZONE 'Europe/Moscow'")
            yield db


@pytest.fixture
def client(admin_dsn):
    with TestClient(app) as session:
        yield session


@pytest.fixture
def staff_headers(admin_dsn):
    return {"X-Staff-Key": os.environ["STAFF_KEY"]}
