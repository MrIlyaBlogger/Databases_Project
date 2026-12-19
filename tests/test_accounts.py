from datetime import datetime, timedelta, timezone

from fastapi.testclient import TestClient

from app.main import app


def register(client, phone):
    data = {"phone": phone, "name": "Алёна", "password": "Тестовый пароль"}
    result = client.post("/api/account/register", json=data)
    assert result.status_code == 201
    assert set(result.json()) == {"phone", "name"}
    assert "httponly" in result.headers["set-cookie"].lower()
    return {"phone": phone, "password": data["password"]}


def preorder(phone):
    start = datetime.now(timezone.utc) + timedelta(days=1)
    return {
        "channel": "web", "fulfillment": "delivery", "partner_id": 1,
        "customer": {"name": "Алёна", "phone": phone},
        "scheduled_at": start.isoformat(),
        "delivery": {
            "recipient": "Ирина", "phone": "+79990001122", "address": "Москва, Арбат, 1",
            "until_at": (start + timedelta(hours=2)).isoformat(),
        },
        "items": [{"bouquet_id": 1, "quantity": 1}],
    }


def history(client):
    response = client.get("/api/account/orders")
    assert response.status_code == 200 and response.headers["cache-control"] == "no-store"
    return response.json()["items"]


def test_private_history_and_sessions(client, staff_headers):
    assert client.get("/api/account/orders").status_code == 401
    phone = "8 (999) 555-00-01"  # У этого телефона уже есть демонстрационные заказы.
    credentials = register(client, phone)
    assert history(client) == []
    assert client.get("/api/account/me").json()["phone"] == "+79995550001"
    assert client.post("/api/account/register", json={**credentials, "name": "А"}).status_code == 409
    order = client.post("/api/orders", json=preorder(phone)).json()
    assert "claim_code" not in order
    with TestClient(app) as other:
        register(other, "+70000000661")
        assert history(other) == []
        assert other.get(f"/api/orders/{order['id']}").status_code == 401
        assert other.get(f"/api/account/orders?q={order['id']}").json()["total"] == 0
        assert other.post(f"/api/orders/{order['id']}/code").status_code == 401
    entry, = history(client)
    assert entry["id"] == order["id"] and entry["total"] == 4690
    assert entry["items"][0]["name"] == "Пудра"
    assert entry["address"] == "Москва, Арбат, 1"
    assert "commission" not in entry and "employee_id" not in entry
    assert client.post(f"/api/orders/{entry['id']}/code", headers=staff_headers).status_code == 409
    status = client.patch(f"/api/orders/{entry['id']}/status", headers=staff_headers,
                          json={"employee_id": 1, "status": "cancelled"})
    assert status.status_code == 200
    assert history(client)[0]["payment_status"] == "refunded"
    token = client.cookies["buyer_session"]
    assert client.post("/api/account/logout").is_success
    assert client.get("/api/account/me").json() is None
    assert client.get("/api/account/orders", headers={"cookie": f"buyer_session={token}"}).status_code == 401
    wrong = {**credentials, "password": "неправильный"}
    assert client.post("/api/account/login", json=wrong).status_code == 401
    assert client.post("/api/account/login", json=credentials).is_success
    assert history(client)[0]["status"] == "cancelled"


def test_marketplace_receipt_requires_claim_even_with_matching_session(client, staff_headers):
    phone = "+70000000663"
    register(client, phone)
    payload = {**preorder(phone), "channel": "marketplace", "external_id": "MP-TEST-1"}
    response = client.post("/api/marketplace/orders", json=payload, headers=staff_headers)
    assert response.status_code == 201
    assert history(client) == []
    assert client.post("/api/account/claim", json={"code": response.json()["claim_code"]}).is_success
    assert history(client)[0]["external_id"] == payload["external_id"]


def test_guest_store_and_existing_receipts(client, staff_headers):
    phone = "+70000000662"
    guest = client.post("/api/orders", json=preorder(phone)).json()
    register(client, phone)
    pos = client.post("/api/orders", headers=staff_headers, json={
        "channel": "store", "fulfillment": "store", "method": "cash",
        "items": [{"flower_id": 1, "quantity": 1}],
    }).json()
    assert history(client) == []
    code_url = f"/api/orders/{guest['id']}/code"
    replacement = client.post(code_url, headers=staff_headers).json()["claim_code"]
    assert client.post("/api/account/claim", json={"code": guest["claim_code"]}).status_code == 404
    previous = client.post("/api/orders/1/code", headers=staff_headers).json()["claim_code"]
    for code in (replacement, pos["claim_code"], previous):
        assert client.post("/api/account/claim", json={"code": code}).is_success
        assert client.post("/api/account/claim", json={"code": code}).status_code == 404
    assert {order["id"] for order in history(client)} == {guest["id"], pos["id"], 1}
    paged = client.get("/api/account/orders?limit=1&offset=2").json()
    assert paged["total"] == 3 and paged["items"][0]["id"] == 1
