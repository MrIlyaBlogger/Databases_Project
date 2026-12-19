import { $, api, escape, date, money, popup, notice, options, pager, handleForm, localTime, statuses, channels, methods } from "./shared.js?v=2";

const sections = {orders: "Заказы", inventory: "Склад", flowers: "Цветы", bouquets: "Букеты", customers: "Клиенты", reports: "Отчёты"};
const reports = ["Продажи по неделям", "Сроки доставки", "Популярные букеты", "Расход цветов",
  "Остатки и сроки годности", "Ближайшие выдачи", "Постоянные клиенты", "Цветы без продаж"];
const size = 15;
let page = 0;
let version = 0;
let section = "orders";
let employees = [];

function select(id, label, values) {
  return `<select id="${id}" aria-label="${label}">${Object.entries(values).map(([key, title]) =>
    `<option value="${key}">${title}</option>`).join("")}</select>`;
}

function view(name) {
  section = name;
  $("#sections").innerHTML = Object.entries(sections).map(([key, title]) =>
    `<button data-section="${key}" aria-pressed="${key === section}">${title}</button>`).join("");
  let filters = '<input type="search" id="find" placeholder="Поиск" aria-label="Поиск">';
  if (section === "orders") {
    filters += select("status", "Статус", {"": "Все статусы", ...statuses})
      + select("channel", "Канал", {"": "Все каналы", ...channels})
      + select("fulfillment", "Получение", {"": "Все способы", ...methods})
      + select("sort", "Порядок", {"-id": "Сначала новые", id: "Сначала старые"});
  } else if (section === "reports") {
    filters = select("report", "Отчёт", Object.fromEntries(reports.map((title, i) => [i + 1, title])))
      + '<button id="refresh" class="light">Обновить продажи</button>';
  } else if (section === "inventory") {
    filters += select("sort", "Порядок", {"-id": "Новые партии", expires_at: "По сроку годности", "-available": "По остатку"})
      + '<button class="solid" id="create">Принять поставку</button>';
  } else {
    filters += select("sort", "Порядок", {"-id": "Сначала новые", name: "По имени"})
      + '<button class="solid" id="create">Добавить</button>';
  }
  $("#filters").innerHTML = filters;
  $("#filters").oninput = () => load();
  if ($("#refresh")) $("#refresh").onclick = async () => {
    try {
      await api("reports/refresh", "POST");
      $("#report").value = "1";
      load();
      notice("Продажи обновлены");
    } catch (error) { notice(error.message); }
  };
  if ($("#create")) $("#create").onclick = () => edit();
  load();
}

function table(columns, rows, action) {
  if (!rows.length) return "<p>Нет записей по заданным условиям.</p>";
  const headings = columns.map(column => `<th>${escape(column)}</th>`).join("");
  return `<table><thead><tr>${headings}${action ? "<th>Действие</th>" : ""}</tr></thead>
    <tbody>${rows.map((row, i) => `<tr>${row.map(cell => `<td>${escape(cell ?? "—")}</td>`).join("")}
    ${action ? `<td><button data-row="${i}">${action}</button></td>` : ""}</tr>`).join("")}</tbody></table>`;
}

function renderRows(items) {
  switch (section) {
    case "orders":
      return table(["Заказ", "Клиент", "Источник", "Получение", "К сроку", "Статус", "Сумма"],
        items.map(row => [row.id, row.customer_name, channels[row.channel], methods[row.fulfillment],
          date(row.scheduled_at), statuses[row.status], money(row.total)]), "Открыть");
    case "inventory":
      return table(["Партия", "Цветок", "Годен до", "Всего", "Резерв", "Доступно"],
        items.map(row => [row.id, row.flower_name, date(row.expires_at), row.quantity, row.reserved, row.available]), "Списать");
    case "customers":
      return table(["№", "Имя", "Телефон"], items.map(row => [row.id, row.name, row.phone]), "Изменить");
    case "reports":
      return table(Object.keys(items[0] || {}), items.map(row => Object.values(row)));
    default:
      return table(["№", "Название", "Цена", "Доступно", "Статус"],
        items.map(row => [row.id, row.name, money(row.price), row.available, row.active ? "В продаже" : "Архив"]), "Изменить");
  }
}

async function load(index = 0) {
  const request = ++version;
  const params = new URLSearchParams({limit: size, offset: index * size});
  for (const id of ["find", "status", "channel", "fulfillment", "sort"]) {
    const value = $("#" + id)?.value;
    if (value) params.set(id === "find" ? "q" : id, value);
  }
  if (["flowers", "bouquets"].includes(section)) params.set("include_inactive", true);
  const path = section === "reports" ? "reports/" + $("#report").value : section;
  if (!$("#results table")) $("#results").textContent = "Загрузка…";
  $("#results").inert = $("#pages").inert = true;
  try {
    const data = await api(path + "?" + params);
    if (request !== version) return;
    if (index && !data.items.length) return load(index - 1);
    page = index;
    $("#results").innerHTML = renderRows(data.items);
    $("#results").onclick = event => {
      const row = event.target.closest("[data-row]");
      if (row) edit(data.items[row.dataset.row]);
    };
    pager($("#pages"), index, data.total, size, load, $("#sections"));
  } catch (error) {
    if (request === version) {
      $("#results").textContent = error.message;
      $("#pages").replaceChildren();
    }
  } finally {
    if (request === version) $("#results").inert = $("#pages").inert = false;
  }
}

function finish(message) {
  $("dialog").close();
  notice(message);
  load(page);
}

$("#simulate").onclick = async event => {
  const button = event.currentTarget;
  button.disabled = true;
  try {
    const [partners, catalog] = await Promise.all([api("partners"), api("bouquets?sort=-available")]);
    const bouquets = catalog.items.filter(item => item.available > 0);
    if (!partners.items.length) return notice("Нет доступных маркетплейсов");
    if (!bouquets.length) return notice("Нет букетов в наличии. Проверьте остатки на складе.");
    popup(`<h2>Заказ с маркетплейса</h2>
      <p>Создадим оплаченный заказ для тестового покупателя и зарезервируем цветы на складе. Запрос партнёру не отправляется.</p>
      <form>
        <label>Маркетплейс<select name="partner">${options(partners.items)}</select></label>
        <label>Букет<select name="bouquet">${options(bouquets)}</select></label>
        <label>Получение<select name="fulfillment">
          <option value="delivery">Доставка</option><option value="pickup">Самовывоз</option>
        </select></label>
        <small id="preview"></small>
        <button class="solid" type="submit">Создать заказ</button>
      </form>`);
    const form = $("#panel form");
    const fields = form.elements;
    const customer = {name: "Тестовый покупатель", phone: "+70000000001"};
    const externalId = crypto.randomUUID ? "MP-" + crypto.randomUUID() : undefined;
    let total;
    form.onchange = () => {
      const partner = partners.items[fields.partner.selectedIndex];
      const bouquet = bouquets[fields.bouquet.selectedIndex];
      const fee = fields.fulfillment.value === "delivery" ? Number(partner.delivery_fee) : 0;
      total = (Number(bouquet.price) + fee).toFixed(2);
      const commission = Number(partner.commission_pct).toLocaleString("ru-RU");
      $("#preview").textContent = `Букет ${money(bouquet.price)} · Доставка ${money(fee)} · Комиссия магазина ${commission}%`;
      form.querySelector("button").textContent = "Создать заказ · " + money(total);
    };
    form.onchange();
    handleForm(form, async values => {
      const payload = {
        partner_id: Number(values.partner), external_id: externalId, customer,
        scheduled_at: localTime(3) + "+03:00", fulfillment: values.fulfillment,
        items: [{bouquet_id: Number(values.bouquet), quantity: 1}], expected_total: total,
        note: "Имитация заказа с маркетплейса"
      };
      if (values.fulfillment === "delivery") {
        payload.delivery = {recipient: customer.name, phone: customer.phone,
          address: "Москва, ул. Цветочная, 12", until_at: localTime(5) + "+03:00"};
      }
      const result = await api("marketplace/orders", "POST", payload);
      view("orders");
      popup(`<h2>Заказ №${result.id} принят</h2>
        <p>Номер на маркетплейсе<br>${escape(result.external_id)}</p>
        <p>${methods[result.fulfillment]} · ${date(result.scheduled_at)} (МСК)</p>
        <strong>Оплачено · ${money(result.total)}</strong>
        <p>Код для привязки к кабинету покупателя</p>
        <code class="receipt-code">${escape(result.claim_code)}</code>
        <button class="solid wide" id="to-orders">К списку заказов</button>`);
      $("#to-orders").onclick = () => $("dialog").close();
    });
  } catch (error) {
    notice(error.message);
  } finally {
    button.disabled = false;
  }
};

function showOrder(order) {
  const delivery = order.delivery;
  const next = {new: "assembling", assembling: "ready",
    ready: delivery ? "in_transit" : "completed", in_transit: "completed"}[order.status];
  const actions = {assembling: "Начать сборку", ready: "Завершить сборку", in_transit: "Передать курьеру", completed: "Подтвердить получение"};
  popup(`<h2>Заказ №${order.id}</h2><h3>${statuses[order.status]} · ${methods[order.fulfillment]}</h3>
    <p>${date(order.created_at)} · ${channels[order.channel]}</p>
    <p>${escape(order.customer_name)} ${escape(order.customer_phone)}</p>
    ${order.scheduled_at ? `<p>К ${date(order.scheduled_at)} ${delivery ? " — " + date(delivery.until_at) : ""} (МСК)</p>` : ""}
    ${order.partner_name ? `<p>${escape(order.partner_name)} · комиссия ${money(order.commission)}<br>${escape(order.external_id)}</p>` : ""}
    ${delivery ? `<p>${escape(delivery.recipient)} · ${escape(delivery.phone)}<br>${escape(delivery.address)}</p>` : ""}
    ${order.items.map(line => `<div class="row"><span>${escape(line.name)} × ${line.quantity}</span>${money(line.unit_price * line.quantity)}</div>`).join("")}
    ${delivery ? `<div class="row"><span>Доставка</span>${money(delivery.fee)}</div>` : ""}
    <strong class="row">${order.payment_status === "paid" ? "Оплачено" : "Возврат"} · ${money(order.total)}</strong>
    <p>${escape(order.note)}</p>
    <details class="issue-code">
      <summary>Привязка к кабинету покупателя</summary>
      <p>Проверьте чек покупателя. Предыдущий код перестанет действовать.</p>
      <button class="light" id="issue">Выдать новый код</button>
    </details>
    ${next ? `<form><label>Сотрудник<select name="employee">${options(employees, order.employee_id)}</select></label>
      <button class="solid" type="submit">${actions[next]}</button>
      ${order.status === "new" ? '<button id="cancel" type="button" class="light">Отменить заказ и вернуть оплату</button>' : ""}
    </form>` : ""}`);
  $("#issue").onclick = async event => {
    const button = event.currentTarget;
    button.disabled = true;
    try {
      const result = await api(`orders/${order.id}/code`, "POST");
      button.textContent = result.claim_code;
      button.className = "receipt-code";
    } catch (error) {
      button.disabled = false;
      $("#panel .error").textContent = error.message;
    }
  };
  if (!next) return;
  const form = $("#panel form");
  let target = next;
  if ($("#cancel")) $("#cancel").onclick = () => {
    if (!confirm("Отменить заказ №" + order.id + " и освободить резерв?")) return;
    target = "cancelled";
    form.requestSubmit();
  };
  handleForm(form, async values => {
    const status = target;
    target = next;
    await api(`orders/${order.id}/status`, "PATCH", {status, employee_id: Number(values.employee)});
    finish("Заказ №" + order.id + " · " + statuses[status]);
  });
}

async function stock(item) {
  if (item) {
    popup(`<h2>Списание из партии №${item.id}</h2><p>${escape(item.flower_name)}</p>
      <form><label>Количество<input required name="quantity" type="number" min="1" max="${item.quantity - item.reserved}"></label>
      <label>Причина<input required name="reason" maxlength="250"></label>
      <button class="solid" type="submit">Списать</button></form>`);
    handleForm($("#panel form"), async values => {
      await api("write-offs", "POST", {batch_id: item.id, quantity: Number(values.quantity), reason: values.reason});
      finish("Списание выполнено");
    });
    return;
  }
  const [suppliers, flowers] = await Promise.all([api("suppliers"), api("flowers?limit=500")]);
  popup(`<h2>Приёмка цветов</h2><form>
    <label>Поставщик<select name="supplier">${options(suppliers.items)}</select></label>
    <div id="lines"></div>
    <button class="light" type="button" id="another">Добавить позицию</button>
    <button class="solid" type="submit">Принять поставку</button></form>`);
  function addLine() {
    const line = document.createElement("fieldset");
    line.innerHTML = `<label>Вид цветов<select required>${options(flowers.items)}</select></label>
      <div class="pair"><label>Количество<input type="number" min="1" required></label>
      <label>Цена за шт., ₽<input type="number" min="0.01" step="0.01" required></label></div>
      <label>Годен до (МСК)<input type="datetime-local" value="${localTime(168)}" required></label>
      <button type="button">Убрать позицию</button><hr>`;
    line.querySelector("button").onclick = () => line.remove();
    $("#lines").append(line);
  }
  addLine();
  $("#another").onclick = addLine;
  handleForm($("#panel form"), async values => {
    const items = [...document.querySelectorAll("#lines fieldset")].map(line => {
      const [flower, quantity, cost, end] = line.querySelectorAll("select, input");
      return {flower_id: Number(flower.value), quantity: Number(quantity.value), unit_cost: cost.value, expires_at: end.value + "+03:00"};
    });
    await api("supplies", "POST", {supplier_id: Number(values.supplier), items});
    finish("Поставка принята");
  });
}

async function edit(item) {
  try {
    if (section === "orders") return showOrder(item);
    if (section === "inventory") return await stock(item);
    const customer = section === "customers";
    let composition = "";
    if (section === "bouquets") {
      const flowers = await api("flowers?limit=500&include_inactive=true");
      composition = "<h3>Состав, шт.</h3>" + flowers.items.map(flower => {
        const part = item?.composition.find(line => line.flower_id === flower.id);
        return `<label>${escape(flower.name)}${flower.active ? "" : " (архив)"}<input name="flower-${flower.id}" type="number" min="0" value="${part?.quantity || 0}"></label>`;
      }).join("");
    }
    popup(`<h2>${sections[section]}</h2><form>
      <label>${customer ? "Имя" : "Название"}<input name="name" value="${escape(item?.name)}" maxlength="100" required></label>
      ${customer ? `<label>Телефон<input type="tel" name="phone" value="${escape(item?.phone)}" required></label>` :
        `<label>Цена, ₽<input name="price" type="number" min="0.01" step="0.01" value="${item?.price || ""}" required></label>
        <label class="inline"><input name="active" type="checkbox" ${item?.active === false ? "" : "checked"}>В продаже</label>`}
      ${composition}
      <button type="submit" class="solid">Сохранить</button>
      ${item ? `<button type="button" id="remove">${customer ? "Удалить" : "Убрать из продажи"}</button>` : ""}
    </form>`);
    const path = section + (item ? "/" + item.id : "");
    if (item) $("#remove").onclick = async () => {
      if (!confirm($("#remove").textContent + " «" + item.name + "»?")) return;
      try {
        await api(path, "DELETE");
        finish("Изменения сохранены");
      } catch (error) { $("#panel .error").textContent = error.message; }
    };
    handleForm($("#panel form"), async values => {
      const body = customer ? {name: values.name, phone: values.phone}
        : {name: values.name, price: values.price, active: !!values.active};
      if (section === "bouquets") {
        body.composition = Object.entries(values)
          .filter(([key, value]) => key.startsWith("flower-") && Number(value) > 0)
          .map(([key, value]) => ({flower_id: Number(key.slice(7)), quantity: Number(value)}));
      }
      await api(path, item ? "PUT" : "POST", body);
      finish("Изменения сохранены");
    });
  } catch (error) { notice(error.message); }
}

async function login(key) {
  employees = (await api("employees", "GET", undefined, key)).items;
  sessionStorage.staffKey = key;
  $("#login").hidden = true;
  $("#workspace").hidden = $("#leave").hidden = false;
  view("orders");
}
$("#sections").onclick = event => {
  if (event.target.dataset.section) view(event.target.dataset.section);
};
$("#leave").onclick = () => {
  sessionStorage.removeItem("staffKey");
  location.reload();
};
handleForm($("#login"), values => login(values.key.trim()));
if (sessionStorage.staffKey) login(sessionStorage.staffKey).catch(error => {
  sessionStorage.removeItem("staffKey");
  $("#login .error").textContent = error.message;
});
