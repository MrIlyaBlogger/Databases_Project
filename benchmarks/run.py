"""Сравнение планов на одноразовой копии схемы PostgreSQL."""

import argparse
import os
from pathlib import Path
from uuid import uuid4

import psycopg
from psycopg import sql

HERE = Path(__file__).resolve().parent
SQL_DIR = HERE.parent / "sql"


def measure(conn, query):
    """Медианный по времени план из пяти запусков после прогрева."""
    expected = conn.execute(query).fetchall()
    if not expected:
        raise RuntimeError(f"Контрольный запрос вернул пустой результат: {query}")
    plans = []
    for _ in range(5):
        run = conn.execute("EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) " + query)
        plans.append(run.fetchone()[0][0])
    return expected, sorted(plans, key=lambda p: p["Execution Time"])[2]


def scans(plan):
    """Узлы доступа к таблицам и индексам из дерева EXPLAIN."""
    if "Scan" in plan["Node Type"]:
        name = plan.get("Index Name", plan.get("Relation Name", ""))
        yield f"{plan['Node Type']} {name}".strip()
    for child in plan.get("Plans", []):
        yield from scans(child)


def summary(plan):
    top = plan["Plan"]
    pages = top["Shared Hit Blocks"] + top["Shared Read Blocks"]
    return f"{plan['Execution Time']:.3f} | {pages} | {', '.join(scans(top))}"


def benchmark(conn, count):
    for filename in ("01_schema.sql", "02_logic.sql", "03_migration.sql", "04_seed.sql", "05_reports.sql"):
        conn.execute((SQL_DIR / filename).read_text(encoding="utf-8"))
    conn.execute("SELECT set_config('benchmark.row_count', %s, false)", (str(count),))
    conn.execute((HERE / "generate.sql").read_text(encoding="utf-8"))
    conn.execute("VACUUM ANALYZE")
    conn.execute("SET jit = off")
    queries = sorted(HERE.glob("query_*.sql"))
    statements = [path.read_text(encoding="utf-8") for path in queries]
    before = [measure(conn, query) for query in statements]
    conn.execute((SQL_DIR / "07_indexes.sql").read_text(encoding="utf-8"))
    conn.execute("ANALYZE")
    print("| Запрос | Индексы | Время, мс | Обращения к страницам | Узлы плана |")
    print("| --- | --- | ---: | ---: | --- |")
    for path, query, (rows, baseline) in zip(queries, statements, before):
        actual, optimized = measure(conn, query)
        if actual != rows:
            raise RuntimeError(f"Результат {path.name} изменился после индексации")
        print(f"| {path.name} | До | {summary(baseline)} |")
        print(f"| {path.name} | После | {summary(optimized)} |")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--rows", type=int, default=100_000, help="Число дополнительных заказов")
    args = parser.parse_args()
    if args.rows < 100_000:
        parser.error("Нужно не менее 100 000 дополнительных заказов")
    database = "benchmark_" + uuid4().hex
    name = sql.Identifier(database)
    dsn = os.environ["ADMIN_DATABASE_URL"]
    with psycopg.connect(dsn, autocommit=True) as admin:
        admin.execute(sql.SQL("CREATE DATABASE {} TEMPLATE template0").format(name))
        try:
            with psycopg.connect(dsn, dbname=database, autocommit=True) as conn:
                benchmark(conn, args.rows)
        finally:
            admin.execute(sql.SQL("DROP DATABASE {}").format(name))


if __name__ == "__main__":
    main()
