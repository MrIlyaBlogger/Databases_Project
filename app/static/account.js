import {
  $, api, channels, date, escape, handleForm, methods, money,
  notice, pager, pickup, picture, popup, statuses
} from "./shared.js?v=2";

const returnToBasket = new URLSearchParams(location.search).has("checkout");
const pageSize = 8;
let currentPage = 0;
let version = 0;
let registering = false;

if (returnToBasket) {
  $("#back").href = "/#basket";
  $("#back").textContent = "К корзине →";
}

function setMode(create) {
  registering = create;
  $("#registerTab").setAttribute("aria-pressed", String(create));
  $("#loginTab").setAttribute("aria-pressed", String(!create));
  $("#nameField").hidden = $("#nameField input").disabled = !create;
  const password = $("#credentials input[type=password]");
  password.autocomplete = create ? "new-password" : "current-password";
  password.placeholder = create ? "От 8 до 128 символов" : "";
  $("#credentials button").textContent = create ? "Создать кабинет" : "Войти";
  $("#access .error").textContent = "";
}

function orderCard(order) {
  const lines = order.items || [];
  const preview = lines.slice(0, 3).map(line => picture({
    id: line.bouquet_id || line.flower_id, type: line.bouquet_id ? "bouquets" : "flowers"
  })).join("");
  const delivery = order.fulfillment === "delivery";
  const location = delivery ? order.address : pickup;
  const timing = order.scheduled_at ? date(order.scheduled_at) + (delivery ? " — " + date(order.until_at) : "") : "";
  return `<details class="purchase">
    <summary>
      <span class="purchase-title">Заказ №${order.id}<small>${date(order.created_at)}</small></span>
      <span class="purchase-state" data-state="${order.status}">${statuses[order.status]}</span>
      <span class="order-photos">${preview}</span>
      <span class="purchase-method">${methods[order.fulfillment]}<small>${timing || channels[order.channel]}</small></span>
      <strong>${money(order.total)}</strong>
    </summary>
    <div class="receipt">
      <div>
        <h3>Состав заказа</h3>
        ${lines.map(line => `<div class="row"><span>${escape(line.name)} × ${line.quantity}</span><span>${money(line.quantity * line.unit_price)}</span></div>`).join("")}
        ${delivery ? `<div class="row"><span>Доставка</span><span>${money(order.fee)}</span></div>` : ""}
        <div class="row"><strong>${order.payment_status === "refunded" ? "Возвращено" : "Оплачено"}</strong>
          <strong>${money(order.total)}</strong></div>
      </div>
      <div>
        <h3>${methods[order.fulfillment]}</h3>
        <p>${escape(location)}</p>
        ${delivery ? `<p>Получатель · ${escape(order.recipient)}</p>` : ""}
        ${order.delivered_at ? `<p>Доставлен · ${date(order.delivered_at)}</p>` : ""}
        <p>${channels[order.channel]}${order.partner_name ? " · " + escape(order.partner_name) : ""}</p>
        ${order.external_id ? `<small>Номер на маркетплейсе · ${escape(order.external_id)}</small>` : ""}
        ${order.note ? `<p>Комментарий · ${escape(order.note)}</p>` : ""}
      </div>
    </div>
  </details>`;
}

function showLogin() {
  version++;
  $("#cabinet").hidden = true;
  $("#history").replaceChildren();
  $("#identity").textContent = "";
  $("#pages").replaceChildren();
  $("#credentials").reset();
  $("#access").hidden = false;
  setMode(false);
}

async function loadOrders(page = 0) {
  const request = ++version;
  $("#loadError").textContent = "";
  try {
    const data = await api(`account/orders?limit=${pageSize}&offset=${page * pageSize}`);
    if (request !== version) return;
    currentPage = page;
    $("#history").innerHTML = data.items.map(orderCard).join("") || `
      <div class="no-orders">
        <h2>Пока нет заказов</h2>
        <p>Новые заказы появятся здесь после оформления. Прошлую покупку можно добавить по коду из чека.</p>
        <a class="solid" href="/#catalog">Выбрать цветы →</a>
      </div>`;
    pager($("#pages"), page, data.total, pageSize, loadOrders, $("#cabinet"));
  } catch (error) {
    if (request !== version) return;
    if (error.status === 401) showLogin();
    $("#loadError").textContent = error.message;
  }
}

function addReceipt() {
  popup(`<h2>Добавить заказ</h2>
    <p>Введите одноразовый код с экрана оплаты или из чека. Для старого заказа запросите код у сотрудника магазина.</p>
    <form>
      <label>Код заказа<input name="code" maxlength="100" autocomplete="off" required></label>
      <button type="submit" class="solid">Добавить в мои заказы</button>
    </form>`);
  $("#panel input").value = sessionStorage.receiptCode || "";
  sessionStorage.removeItem("receiptCode");
  handleForm($("#panel form"), async values => {
    const result = await api("account/claim", "POST", values);
    $("dialog").close();
    await loadOrders();
    notice("Добавлен заказ №" + result.order_id);
  });
}

function enter(profile) {
  if (returnToBasket) {
    location.replace("/#basket");
    return;
  }
  $("#credentials").reset();
  $("#access").hidden = true;
  $("#identity").textContent = profile.name + " · " + profile.phone;
  $("#cabinet").hidden = false;
  loadOrders();
  if (sessionStorage.receiptCode) addReceipt();
}

$("#loginTab").onclick = () => setMode(false);
$("#registerTab").onclick = () => setMode(true);
$("#claim").onclick = addReceipt;
$("#refresh").onclick = () => loadOrders(currentPage);
$("#logout").onclick = async () => {
  try {
    await api("account/logout", "POST");
    sessionStorage.removeItem("receiptCode");
    location.replace("/account.html");
  } catch (error) {
    $("#loadError").textContent = error.message;
  }
};
handleForm($("#credentials"), async values => {
  const path = registering ? "account/register" : "account/login";
  enter(await api(path, "POST", values));
});

window.addEventListener("pageshow", async () => {
  try {
    const profile = await api("account/me");
    if (profile) enter(profile);
    else showLogin();
  } catch (error) { $("#loadError").textContent = error.message; }
});
window.addEventListener("pagehide", () => {
  $("dialog").close();
  showLogin();
});
