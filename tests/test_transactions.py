"""Проверки операций магазина на PostgreSQL, включая две независимые кассы."""

import time
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone
from uuid import uuid4

import psycopg
import pytest
from psycopg.types.json import Jsonb


def future(days):
    return (datetime.now(timezone.utc) + timedelta(days=days)).isoformat()


def add_flower(db):
    return db.execute(
        "INSERT INTO flowers(name, price) VALUES (%s, 200) RETURNING id",
        ("Тестовая роза " + uuid4().hex,),
    ).fetchone()[0]


def supply_line(flower, quantity, days):
    return {
        "flower_id": flower,
        "quantity": quantity,
        "unit_cost": 125,
        "expires_at": future(days),
    }


def supply(db, *lines):
    return db.execute("SELECT receive_supply(1, %s)", (Jsonb(lines),)).fetchone()[0]


def batches(db, flower):
    return db.execute(
        """
        SELECT b.quantity, b.reserved FROM inventory_batches b
        JOIN supply_items i ON i.id = b.supply_item_id
        WHERE i.flower_id = %s ORDER BY b.expires_at
        """,
        (flower,),
    ).fetchall()


def pickup(flower, quantity):
    return {
        "channel": "web",
        "fulfillment": "pickup",
        "scheduled_at": future(2),
        "customer": {"name": "Анна", "phone": "+79990000123"},
        "items": [{"flower_id": flower, "quantity": quantity}],
        "method": "card",
    }


def create_order(db, payload):
    return db.execute("SELECT create_order(%s)", (Jsonb(payload),)).fetchone()[0]


def test_batch_validation_rolls_back_entire_supply(admin_conn):
    db = admin_conn
    flower = add_flower(db)
    before = db.execute("SELECT count(*) FROM supplies").fetchone()
    with pytest.raises(psycopg.errors.RaiseException, match="сроком годности"), db.transaction():
        supply(db, supply_line(flower, 20, 3), supply_line(flower, 20, -1))
    assert batches(db, flower) == []
    assert db.execute("SELECT count(*) FROM supplies").fetchone() == before


def test_shortage_rolls_back_customer_order_audit_and_first_reservation(admin_conn):
    db = admin_conn
    first, second = add_flower(db), add_flower(db)
    supply(db, supply_line(first, 9, 4), supply_line(second, 2, 4))
    order = pickup(first, 9)
    order["items"].append({"flower_id": second, "quantity": 3})
    counts = """
        SELECT (SELECT count(*) FROM orders), (SELECT count(*) FROM customers),
               (SELECT count(*) FROM order_items), (SELECT count(*) FROM reservations),
               (SELECT count(*) FROM audit_log), (SELECT count(*) FROM payments)
    """
    before = db.execute(counts).fetchone()
    with pytest.raises(psycopg.errors.RaiseException, match="Не хватает 1"), db.transaction():
        create_order(db, order)
    assert db.execute(counts).fetchone() == before
    assert batches(db, first) == [(9, 0)]
    assert batches(db, second) == [(2, 0)]


def test_fefo_uses_only_valid_batches_and_protects_reservations(admin_conn):
    db = admin_conn
    flower = add_flower(db)
    supply(db, supply_line(flower, 8, 5), supply_line(flower, 6, 3), supply_line(flower, 9, 1))
    order_id = create_order(db, pickup(flower, 10))
    assert batches(db, flower) == [(9, 0), (6, 6), (8, 4)]
    batch_id = db.execute(
        "SELECT batch_id FROM reservations WHERE order_id = %s AND quantity = 4", (order_id,)
    ).fetchone()[0]
    with pytest.raises(psycopg.errors.RaiseException, match="недостаточно"), db.transaction():
        db.execute("SELECT write_off(%s, 5, 'Брак')", (batch_id,))
    db.execute("SELECT write_off(%s, 1, 'Брак')", (batch_id,))
    assert db.execute("SELECT quantity FROM write_offs WHERE batch_id = %s", (batch_id,)).fetchone() == (1,)
    db.execute("SELECT advance_order(%s, 'assembling', 1)", (order_id,))
    assert batches(db, flower) == [(9, 0), (0, 0), (3, 0)]
    with pytest.raises(psycopg.errors.RaiseException, match="Недопустимый переход"), db.transaction():
        db.execute("SELECT advance_order(%s, 'cancelled', 1)", (order_id,))
    db.execute("SELECT advance_order(%s, 'ready', 1)", (order_id,))
    db.execute("SELECT advance_order(%s, 'completed', 1)", (order_id,))
    assert batches(db, flower) == [(9, 0), (0, 0), (3, 0)]


def test_marketplace_pickup_cancellation_refunds_and_audits(admin_conn):
    db = admin_conn
    flower = add_flower(db)
    supply(db, supply_line(flower, 7, 4))
    payload = pickup(flower, 7)
    payload.update(channel="marketplace", partner_id=1, external_id=uuid4().hex)
    oid = create_order(db, payload)
    with pytest.raises(psycopg.errors.RaiseException, match="уже оформлен"), db.transaction():
        create_order(db, payload)
    assert batches(db, flower) == [(7, 7)]
    db.execute("SELECT advance_order(%s, 'cancelled', 1)", (oid,))
    assert batches(db, flower) == [(7, 0)]
    assert db.execute(
        """
        SELECT o.commission, p.status, p.amount, r.status
        FROM orders o JOIN payments p ON p.order_id = o.id
        JOIN reservations r ON r.order_id = o.id WHERE o.id = %s
        """,
        (oid,),
    ).fetchone() == (175, "refunded", 1400, "released")
    assert db.execute(
        """
        SELECT operation, old_data->>'status', new_data->>'status'
        FROM audit_log WHERE table_name = 'orders' AND (new_data->>'id')::bigint = %s ORDER BY id
        """,
        (oid,),
    ).fetchall() == [("INSERT", None, "new"), ("UPDATE", "new", "cancelled")]


def test_delivery_checks_entire_window_and_records_handover(admin_conn):
    db = admin_conn
    flower = add_flower(db)
    supply(db, supply_line(flower, 7, 3))
    payload = pickup(flower, 7)
    payload.update(
        fulfillment="delivery",
        partner_id=1,
        delivery={
            "recipient": "Ирина",
            "address": "Москва, ул. Покровка, 10",
            "phone": "+79990000456",
            "until_at": future(4),
        },
    )
    with pytest.raises(psycopg.errors.RaiseException, match="Недостаточно цветов"), db.transaction():
        create_order(db, payload)
    supply(db, supply_line(flower, 7, 5))
    oid = create_order(db, payload)
    for status in ("assembling", "ready", "in_transit", "completed"):
        db.execute("SELECT advance_order(%s, %s, 1)", (oid, status))
    assert batches(db, flower) == [(7, 0), (0, 0)]
    assert db.execute(
        """
        SELECT operation, new_data->>'delivered_at' IS NOT NULL
        FROM audit_log
        WHERE table_name = 'deliveries' AND (new_data->>'order_id')::bigint = %s
        ORDER BY id
        """,
        (oid,),
    ).fetchall() == [("INSERT", False), ("UPDATE", True)]


def test_inventory_constraints(admin_conn):
    db = admin_conn
    flower = add_flower(db)
    supply_id = supply(db, supply_line(flower, 2, 4))
    item_id = db.execute("SELECT id FROM supply_items WHERE supply_id = %s", (supply_id,)).fetchone()[0]
    with pytest.raises(psycopg.errors.CheckViolation), db.transaction():
        db.execute("UPDATE inventory_batches SET reserved = 3 WHERE supply_item_id = %s", (item_id,))
    with pytest.raises(psycopg.errors.RaiseException, match="превышает"), db.transaction():
        db.execute("UPDATE inventory_batches SET quantity = 3 WHERE supply_item_id = %s", (item_id,))


def test_two_cashiers_contend_for_last_seven_stems(admin_dsn):
    with psycopg.connect(admin_dsn) as first, psycopg.connect(admin_dsn) as second:
        flower = add_flower(first)
        supply(first, supply_line(flower, 7, 4))
        first.commit()
        sale = {
            "channel": "store",
            "fulfillment": "store",
            "method": "cash",
            "items": [{"flower_id": flower, "quantity": 7}],
        }
        create_order(first, sale)
        with ThreadPoolExecutor(max_workers=1) as pool:
            competitor = pool.submit(create_order, second, sale)
            # Фиксируем, что вторая касса ждёт первую, прежде чем завершить продажу.
            deadline = time.monotonic() + 5
            try:
                while not first.execute(
                    "SELECT pg_backend_pid() = ANY(pg_blocking_pids(%s))",
                    (second.info.backend_pid,),
                ).fetchone()[0]:
                    if competitor.done() or time.monotonic() >= deadline:
                        pytest.fail("Вторая касса не дождалась освобождения блокировки")
                    time.sleep(0.02)
            finally:
                first.commit()
            with pytest.raises(psycopg.errors.RaiseException, match="Недостаточно цветов"):
                competitor.result(timeout=5)
        second.rollback()
        assert batches(first, flower) == [(0, 0)]
        assert first.execute(
            "SELECT count(*), sum(quantity) FROM order_items WHERE flower_id = %s", (flower,)
        ).fetchone() == (1, 7)
