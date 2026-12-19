-- Детализация отдельного чека по номеру заказа.
SELECT coalesce(b.name, f.name) AS product, i.quantity, i.unit_price,
       i.quantity * i.unit_price AS total
FROM order_items i
LEFT JOIN flowers f ON i.flower_id = f.id
LEFT JOIN bouquets b ON i.bouquet_id = b.id
WHERE i.order_id = 88201 ORDER BY i.id;
