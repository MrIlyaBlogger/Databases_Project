from datetime import datetime, timedelta, timezone

import pytest

from app.db import connect


def future(days):
    return (datetime.now(timezone.utc) + timedelta(days=days)).isoformat()


def preorder():
    return {
        "channel": "web",
        "fulfillment": "pickup",
        "customer": {"name": "Анна", "phone": "8 (999) 555-00-01"},
        "scheduled_at": future(1),
        "items": [{"flower_id": 1, "quantity": 3}],
    }


def test_swagger_is_only_ui(client):
    root = client.get("/", follow_redirects=False)
    assert root.is_redirect and root.headers["location"] == "/docs"
    assert "SwaggerUIBundle" in client.get("/docs").text
    for path in ("/redoc", "/index.html", "/staff.html", "/account.html", "/shop.js", "/style.css"):
        assert client.get(path).status_code == 404
    paths = client.get("/openapi.json").json()["paths"]
    assert all(path.startswith("/api/") for path in paths)
    assert {} in paths["/api/orders"]["post"]["security"]
    assert {} not in paths["/api/marketplace/orders"]["post"]["security"]


def test_swagger_demo(client, staff_headers):
    paths = client.get("/openapi.json").json()["paths"]

    def body(path, method="post"):
        return paths[path][method]["requestBody"]["content"]["application/json"]

    def submit(path, example=None, headers=None):
        data = body(path)
        payload = data["examples"][example]["value"] if example else data["example"]
        response = client.post(path, json=payload, headers=headers)
        assert response.is_success, response.text
        return response.json()

    submit("/api/supplies", headers=staff_headers)
    submit("/api/account/register")
    pickup = submit("/api/orders", "pickup")
    assert client.get("/api/account/orders").json()["items"][0]["id"] == pickup["id"]
    assert submit("/api/orders", "store", staff_headers)["status"] == "completed"
    direct = submit("/api/orders", "delivery")
    partner = submit("/api/marketplace/orders", "delivery", staff_headers)
    assert direct["total"] == partner["total"] == 4690
    route = "/api/orders/{order_id}/status"
    statuses = body(route, "patch")["examples"]
    for status in ("assembling", "ready", "in_transit", "completed"):
        result = client.patch(route.format(order_id=partner["id"]), headers=staff_headers,
                              json=statuses[status]["value"])
        assert result.json()["status"] == status
    assert result.json()["commission"] == 537.5
    cancelled = client.patch(route.format(order_id=pickup["id"]), headers=staff_headers,
                             json=statuses["cancelled"]["value"])
    assert cancelled.json()["payment_status"] == "refunded"


def test_access_and_database_role(client, staff_headers):
    assert client.get("/api/health").json() == {"status": "ok"}
    assert client.get("/api/orders").status_code == 401
    assert client.get("/api/customers", headers={"X-Staff-Key": "wrong"}).status_code == 401
    assert client.get("/api/flowers?include_inactive=true").status_code == 401
    assert client.post("/api/reports/refresh").status_code == 401
    assert client.get("/api/orders", headers=staff_headers).status_code == 200
    with connect() as db:
        row = db.execute("""
            SELECT current_user AS role,
                   has_table_privilege('orders', 'UPDATE') AS modify_orders,
                   has_table_privilege('inventory_batches', 'UPDATE') AS modify_batches,
                   has_table_privilege('audit_log', 'DELETE') AS modify_audit,
                   has_function_privilege(
                       'allocate_stock(bigint,timestamptz,boolean)', 'EXECUTE'
                   ) AS reserve,
                   has_function_privilege('create_order(jsonb)', 'EXECUTE') AS create_order
        """).fetchone()
    assert row == {
        "role": "flower_app", "modify_orders": False, "modify_batches": False,
        "modify_audit": False, "reserve": False, "create_order": True,
    }


def test_catalog_and_inventory(client, staff_headers):
    flower = {"name": "Тестовая фрезия", "price": 195}
    response = client.post("/api/flowers", json=flower, headers=staff_headers)
    assert response.status_code == 201
    flower_id = response.json()["id"]
    flower_path = f"/api/flowers/{flower_id}"
    flower["price"] = 205
    assert client.put(flower_path, json=flower, headers=staff_headers).json()["price"] == 205

    line = {"flower_id": flower_id, "quantity": 16, "unit_cost": 50, "expires_at": future(3)}
    supply = {"supplier_id": 1, "items": [line, {**line, "expires_at": future(-1)}]}
    assert client.post("/api/supplies", json=supply, headers=staff_headers).status_code == 409
    search = {"q": flower["name"]}
    inventory = "/api/inventory"
    assert client.get(inventory, params=search, headers=staff_headers).json()["total"] == 0
    supply["items"] = [line]
    assert client.post("/api/supplies", json=supply, headers=staff_headers).status_code == 201
    batch = client.get(inventory, params=search, headers=staff_headers).json()["items"][0]
    entry = {"batch_id": batch["id"], "quantity": 2, "reason": "Повреждение"}
    result = client.post("/api/write-offs", json=entry, headers=staff_headers)
    assert result.json()["quantity"] == 14

    bouquet = {
        "name": "Тестовый букет", "price": 600,
        "composition": [{"flower_id": flower_id, "quantity": 3}],
    }
    new = client.post("/api/bouquets", json=bouquet, headers=staff_headers)
    assert new.status_code == 201 and new.json()["available"] == 4
    bouquet_path = f"/api/bouquets/{new.json()['id']}"
    bouquet["composition"][0]["quantity"] = 2
    updated = client.put(bouquet_path, json=bouquet, headers=staff_headers)
    assert updated.json()["available"] == 7
    for path in (flower_path, bouquet_path):
        assert client.delete(path, headers=staff_headers).json()["active"] is False
    assert client.get("/api/flowers", params=search).json()["total"] == 0
    search["include_inactive"] = "true"
    assert client.get("/api/flowers", params=search, headers=staff_headers).json()["total"] == 1


def test_customers(client, staff_headers):
    customer = {"name": "Тестовый покупатель", "phone": "8 900 000 00 22"}
    response = client.post("/api/customers", json=customer, headers=staff_headers)
    assert response.status_code == 201 and response.json()["phone"] == "+79000000022"
    path = f"/api/customers/{response.json()['id']}"
    assert client.post("/api/customers", json=customer, headers=staff_headers).status_code == 409
    customer["name"] = "Валентина"
    assert client.put(path, json=customer, headers=staff_headers).json()["name"] == customer["name"]
    page = client.get("/api/customers?q=79000000022", headers=staff_headers).json()
    assert page["total"] == 1 and page["items"][0]["name"] == customer["name"]
    assert client.delete(path, headers=staff_headers).status_code == 200
    assert client.delete(path, headers=staff_headers).status_code == 404


def test_checkout_and_validation(client, staff_headers):
    order = {
        "channel": "store", "fulfillment": "store", "method": "cash", "employee_id": 1,
        "items": [{"bouquet_id": 1, "quantity": 1}, {"flower_id": 1, "quantity": 2}],
    }
    assert client.post("/api/orders", json=order).status_code == 401
    response = client.post("/api/orders", json=order, headers=staff_headers)
    assert response.status_code == 201
    assert response.json()["status"] == "completed" and response.json()["total"] == 5380
    order["items"][0]["unit_price"] = 1
    assert client.post("/api/orders", json=order, headers=staff_headers).status_code == 422
    order = preorder()
    order["customer"]["phone"] = "abc"
    assert client.post("/api/orders", json=order).status_code == 422


def test_stale_price_rolls_back_order(client, staff_headers):
    before = client.get("/api/orders", headers=staff_headers).json()["total"]
    payload = {**preorder(), "expected_total": "1.00"}
    assert client.post("/api/orders", json=payload).status_code == 409
    assert client.get("/api/orders", headers=staff_headers).json()["total"] == before


def test_pickup_cancellation(client, staff_headers):
    def available():
        return client.get("/api/flowers?limit=1").json()["items"][0]["available"]

    before = available()
    order = client.post("/api/orders", json=preorder()).json()
    assert order["status"] == "new" and available() == before - 3
    assert "customer_name" not in order and "customer_phone" not in order
    url = f"/api/orders/{order['id']}/status"
    change = {"status": "completed", "employee_id": 1}
    assert client.patch(url, json=change, headers=staff_headers).status_code == 409
    change["status"] = "cancelled"
    result = client.patch(url, json=change, headers=staff_headers).json()
    assert result["payment_status"] == "refunded" and available() == before
    assert client.patch(url, json=change, headers=staff_headers).status_code == 409
    assert available() == before


def test_marketplace_access_and_pickup(client, staff_headers):
    payload = {**preorder(), "channel": "marketplace", "partner_id": 1}
    assert client.post("/api/orders", json=payload).status_code == 422
    assert client.post("/api/orders", json=payload, headers=staff_headers).status_code == 422
    url = "/api/marketplace/orders"
    assert client.post(url, json=payload).status_code == 401
    assert client.post(url, json={**payload, "channel": "web"}, headers=staff_headers).status_code == 422
    del payload["channel"]
    response = client.post(url, json=payload, headers=staff_headers)
    assert response.status_code == 201
    receipt = response.json()
    assert receipt["channel"] == "marketplace" and receipt["external_id"].startswith("MP-")
    assert receipt["total"] == 1620 and receipt["fulfillment"] == "pickup"


@pytest.mark.parametrize("channel", ["marketplace", "web"])
def test_delivery_lifecycle(client, staff_headers, channel):
    payload = preorder()
    payload.update(channel=channel, fulfillment="delivery", partner_id=1)
    payload["delivery"] = {
        "recipient": "Ирина", "phone": "+79990001122", "address": "Москва, Арбат, 1",
        "until_at": future(2),
    }
    url = "/api/marketplace/orders" if channel == "marketplace" else "/api/orders"
    headers = staff_headers if channel == "marketplace" else {}
    response = client.post(url, json=payload, headers=headers)
    assert response.status_code == 201 and response.json()["total"] == 2010
    if channel == "marketplace":
        payload["external_id"] = response.json()["external_id"]
        assert payload["external_id"]
        assert client.post(url, json=payload, headers=headers).status_code == 409
    path = f"/api/orders/{response.json()['id']}"
    order = client.get(path, headers=staff_headers).json()
    assert order["commission"] == (202.5 if channel == "marketplace" else 0)
    for status in ("assembling", "ready", "in_transit", "completed"):
        update = {"status": status, "employee_id": 2}
        result = client.patch(path + "/status", json=update, headers=staff_headers)
        assert result.json()["status"] == status
    assert result.json()["delivery"]["delivered_at"]


def test_order_filters_and_reports(client, staff_headers):
    params = {"channel": "web", "fulfillment": "pickup", "sort": "-id", "limit": 2}
    data = client.get("/api/orders", params=params, headers=staff_headers).json()
    first, second = data["items"]
    assert first["id"] > second["id"] and data["total"] > 2
    assert first["channel"] == "web" and first["fulfillment"] == "pickup"
    params["offset"] = 1
    assert client.get("/api/orders", params=params, headers=staff_headers).json()["items"][0] == second
    assert client.get("/api/flowers?sort=unknown").status_code == 422
    assert client.post("/api/reports/refresh", headers=staff_headers).status_code == 200
    for number in range(1, 9):
        page = client.get(f"/api/reports/{number}?limit=2", headers=staff_headers).json()
        assert len(page["items"]) == min(page["total"], 2)
