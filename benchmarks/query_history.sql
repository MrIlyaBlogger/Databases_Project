-- Десять последних чеков конкретного покупателя.
SELECT id, created_at, status, subtotal
FROM orders WHERE customer_id = 8
ORDER BY created_at DESC, id DESC LIMIT 10;
