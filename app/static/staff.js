import { $, api, escape, date, money, popup, notice, pager, handleForm, statuses, channels, methods } from "./shared.js";
import { showOrder, simulateOrder } from "./staff-orders.js";
import { stock } from "./staff-stock.js";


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

$("#simulate").onclick = event => simulateOrder(event.currentTarget, () => view("orders"));

async function edit(item) {
  try {
    if (section === "orders") return showOrder(item, employees, finish);
    if (section === "inventory") return await stock(item, finish);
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
