-- Очередь выдачи для флориста с контактами покупателей.
SELECT o.id, o.scheduled_at, o.status, c.name, c.phone
FROM orders o JOIN customers c ON c.id = o.customer_id
WHERE o.fulfillment = 'pickup' AND o.status IN ('new', 'assembling', 'ready')
ORDER BY o.scheduled_at, o.id LIMIT 15;
