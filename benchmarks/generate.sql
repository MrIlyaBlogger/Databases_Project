-- Воспроизводим нагрузку на журнал заказов и чековые позиции.
-- 1% строк моделирует ещё не выданные предзаказы на самовывоз.
WITH sample AS (
    SELECT n, 1 + (n * 17) % 60 AS customer_id, 1 + n % 6 AS bouquet_id,
           CASE WHEN n % 100 = 0 THEN 'new'
                WHEN n % 13 = 0 THEN 'cancelled' ELSE 'completed' END AS status,
           now() - (1 + n % 730) * interval '1 day'
                 - (n % 600) * interval '1 minute' AS created_at
    FROM generate_series(1, current_setting('benchmark.row_count')::int) AS series(n)
)
INSERT INTO orders (id, customer_id, channel, fulfillment, status, subtotal, created_at, scheduled_at)
SELECT 1000 + n, customer_id, 'web', 'pickup', status, b.price,
       CASE WHEN status = 'new' THEN now() ELSE created_at END,
       CASE WHEN status = 'new' THEN now() + (1 + n % 721) * interval '1 minute'
            ELSE created_at + interval '4 hours' END
FROM sample JOIN bouquets b ON b.id = bouquet_id;

INSERT INTO order_items (order_id, bouquet_id, quantity, unit_price)
SELECT id, 1 + (id - 1000) % 6, 1, subtotal FROM orders WHERE id > 1000;
