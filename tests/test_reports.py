"""Контрольные продажи внутри транзакции admin_conn. Каждая проверка независима."""

from decimal import Decimal


def test_weekly_net_sales_and_cancellations(admin_conn):
    # Неделя вне периода демонстрационных данных. Отмена исключается из выручки.
    admin_conn.execute(
        """
        INSERT INTO orders (customer_id, partner_id, external_id, channel, fulfillment,
                            status, subtotal, commission, created_at, scheduled_at)
        SELECT 1, 1, 'TEST-WEEK-' || n, 'marketplace', 'pickup', status, subtotal, fee,
               '2001-01-03 10:00+03', '2001-01-03 12:00+03'
        FROM (VALUES (1, 'completed', 800, 100), (2, 'completed', 1600, 200),
                     (3, 'cancelled', 3200, 400)) AS sales(n, status, subtotal, fee)
        """
    )
    admin_conn.execute("SELECT refresh_sales()")
    row = admin_conn.execute(
        """
        SELECT "Продажи", "Отмены", "Выручка, ₽", "Комиссия, ₽", "После комиссии, ₽"
        FROM report_1 WHERE "Неделя" = '2001-01-01' AND "Канал" = 'Маркетплейс'
        """
    ).fetchone()
    assert row == (2, 1, 2400, 300, 2100)


def test_delivery_sla_at_interval_boundary(admin_conn):
    admin_conn.execute(
        """
        WITH control_orders AS (
            INSERT INTO orders (customer_id, partner_id, channel, fulfillment, status,
                                subtotal, created_at, scheduled_at)
            SELECT 1, 1, 'web', 'delivery', 'completed', price,
                   '2001-03-05 08:00+03', '2001-03-05 09:00+03'
            FROM (VALUES (100), (200), (300)) AS test(price)
            RETURNING id, subtotal
        )
        INSERT INTO deliveries (order_id, recipient, phone, address, fee, until_at, delivered_at)
        SELECT id, 'Анна', '+79990000001', 'Москва', 390, '2001-03-05 10:00+03',
               '2001-03-05 10:00+03'::timestamptz + (subtotal - 200) / 10 * interval '1 minute'
        FROM control_orders
        """
    )
    row = admin_conn.execute(
        """
        SELECT "Доставлено", "Опозданий", "Опоздания, %", "Среднее опоздание, мин", "Доставка, ₽"
        FROM report_2 WHERE "Месяц" = '2001-03-01'
        """
    ).fetchone()
    assert row == (3, 1, Decimal("33.3"), 10, 1170)


def test_bouquet_sales_use_receipt_prices(admin_conn):
    admin_conn.execute(
        """
        WITH product AS (
            INSERT INTO bouquets (name, price) VALUES ('Контрольная композиция', 3500)
            RETURNING id
        ), sales AS (
            INSERT INTO orders (channel, fulfillment, status, subtotal)
            VALUES ('store', 'store', 'completed', 6000), ('store', 'store', 'completed', 3200)
            RETURNING id, subtotal
        )
        INSERT INTO order_items (order_id, bouquet_id, quantity, unit_price)
        SELECT sales.id, product.id, CASE WHEN subtotal = 6000 THEN 2 ELSE 1 END,
               CASE WHEN subtotal = 6000 THEN 3000 ELSE 3200 END
        FROM sales CROSS JOIN product
        """
    )
    row = admin_conn.execute(
        """
        SELECT "Продано, шт.", "Сумма, ₽"
        FROM report_3 WHERE "Букет" = 'Контрольная композиция'
        """
    ).fetchone()
    assert row == (3, 9200)
