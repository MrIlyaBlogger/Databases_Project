import { $, api, escape, money, popup, notice, options, handleForm, pager, localTime, date, picture, pickup } from "./shared.js?v=2";

const pos = Boolean(sessionStorage.staffKey) && new URLSearchParams(location.search).get("mode") === "pos";
const storageKey = pos ? "registerBasket" : "basket";
const basket = JSON.parse(localStorage.getItem(storageKey) || "[]");
let type = "bouquets";
let assembly = sessionStorage.getItem(storageKey + "Assembly") === "yes";
let lastRequest = 0;
let currentPage = 0;
const pageSize = 12;
const subtotal = () => basket.reduce((sum, line) => sum + line.quantity * line.price, 0);

function save() {
  sessionStorage.setItem(storageKey + "Assembly", assembly ? "yes" : "no");
  localStorage.setItem(storageKey, JSON.stringify(basket));
  $("#count").textContent = basket.reduce((count, item) => count + item.quantity, 0);
}

function add(product) {
  let line = basket.find(item => item.id === product.id && item.type === product.type);
  if (!line) {
    line = {...product, quantity: 0};
    basket.push(line);
  }
  if (line.quantity >= product.available) return notice("В корзине уже весь доступный остаток");
  line.quantity++;
  save();
  notice(product.name + " · добавлено в корзину");
}

function details(product) {
  const composition = (product.composition || []).map(flower =>
    `<div class="row"><span>${escape(flower.name)}</span><span>${flower.quantity} шт.</span></div>`).join("");
  popup(`${picture(product)}<h2>${escape(product.name)}</h2>${composition}
    <p>Доступно сейчас · ${product.available} шт.</p>
    <button class="solid wide" id="add" ${product.available ? "" : "disabled"}>В корзину · ${money(product.price)}</button>`);
  $("#add").onclick = () => {
    $("dialog").close();
    add(product);
  };
}

async function catalog(page = 0) {
  const request = ++lastRequest;
  const params = new URLSearchParams({
    sort: $("#sort").value, q: $("#query").value, offset: page * pageSize, limit: pageSize
  });
  try {
    const data = await api(type + "?" + params);
    if (request !== lastRequest) return;
    currentPage = page;
    const products = data.items.map(item => ({...item, type}));
    $("#grid").innerHTML = products.map((item, index) => `
      <article>
        <button class="product" data-view="${index}">
          ${picture(item)}
          <span class="title">${escape(item.name)}</span>
          <span>${money(item.price)}${type === "flowers" ? " / шт." : ""}</span>
        </button>
        <button class="plus" data-add="${index}" aria-label="Добавить ${escape(item.name)}" ${item.available ? "" : "disabled"}>
          ${item.available ? "+" : "Нет в наличии"}
        </button>
      </article>`).join("") || "<p>По вашему запросу ничего не найдено.</p>";
    $("#grid").onclick = event => {
      const button = event.target.closest("button");
      if (!button) return;
      if (button.hasAttribute("data-view")) details(products[button.dataset.view]);
      else add(products[button.dataset.add]);
    };
    pager($("#pages"), page, data.total, pageSize, catalog, $("#catalog"));
  } catch (error) {
    $("#grid").textContent = error.message;
  }
}

function chooseCategory(category) {
  type = category;
  $("#query").value = "";
  document.querySelectorAll("[data-type]").forEach(button =>
    button.setAttribute("aria-pressed", String(button.dataset.type === type)));
  $("#buildHint").hidden = type !== "flowers";
  catalog();
}

async function openCart() {
  try {
    const categories = [...new Set(basket.map(line => line.type))];
    let updated = false;
    for (const category of categories) {
      const lines = basket.filter(line => line.type === category);
      const products = new Map();
      let offset = 0;
      while (true) {
        const page = await api(category + "?limit=500&offset=" + offset);
        for (const product of page.items) products.set(product.id, product);
        offset += page.items.length;
        if (!page.items.length || offset >= page.total || lines.every(line => products.has(line.id))) break;
      }
      for (const line of lines) {
        const product = products.get(line.id);
        if (product && product.price !== line.price) updated = true;
        Object.assign(line, product || {available: 0});
      }
    }
    save();
    showCart();
    if (updated) $(".error").textContent = "Цены изменились. Проверьте сумму заказа.";
  } catch (error) {
    popup("<h2>Корзина</h2><p>" + escape(error.message) + "</p>");
  }
}

function showCart() {
  if (!basket.length) {
    popup('<h2>Корзина пуста</h2><p>Выберите готовый букет или соберите свой из отдельных цветов.</p><button class="solid" id="back">К покупкам</button>');
    $("#back").onclick = () => $("dialog").close();
    return;
  }
  const lines = basket.map((item, index) => `
    <div class="cartline">
      ${picture(item)}
      <div>${escape(item.name)}<br><small>${money(item.price * item.quantity)}</small>
        ${item.quantity > item.available ? `<p class="error">Доступно · ${item.available}</p>` : ""}</div>
      <div class="stepper">
        <button data-index="${index}" data-step="-1" aria-label="Уменьшить количество">−</button>
        ${item.quantity}
        <button data-index="${index}" data-step="1" aria-label="Увеличить количество">+</button>
      </div>
    </div>`).join("");
  popup(`<h2>Корзина</h2>${lines}
    ${basket.some(item => item.type === "flowers") ? `<label class="inline"><input id="wrap" type="checkbox" ${assembly ? "checked" : ""}>Собрать поштучные цветы в один букет</label>` : ""}
    <div class="row total"><span>Сумма</span><strong>${money(subtotal())}</strong></div>
    <button id="order" class="solid wide">Оформить заказ</button>`);
  if ($("#wrap")) $("#wrap").onchange = event => {
    assembly = event.target.checked;
    save();
  };
  document.querySelectorAll("[data-step]").forEach(button => button.onclick = () => {
    const item = basket[button.dataset.index];
    const next = item.quantity + Number(button.dataset.step);
    if (next > item.available && next > item.quantity) {
      $(".error").textContent = "В корзине уже весь доступный остаток";
      return;
    }
    item.quantity = next;
    if (!next) basket.splice(Number(button.dataset.index), 1);
    save();
    showCart();
  });
  $("#order").onclick = checkout;
  $("#order").disabled = basket.some(line => line.quantity > line.available);
}

async function checkout() {
  try {
    const partners = pos ? [] : (await api("partners")).items;
    const employees = pos ? (await api("employees")).items : [];
    const buyer = pos ? null : await api("account/me");
    popup(`<h2>${pos ? "Продажа на кассе" : "Оформление"}</h2>
      <form id="checkout">
        ${pos ? `<label>Сотрудник<select name="employee">${options(employees)}</select></label>
          <label>Оплата<select name="method"><option value="card">Картой</option><option value="cash">Наличными</option></select></label>` : `
          ${buyer ? "" : '<a class="account-link" href="/account.html?checkout">Войти, чтобы сохранить заказ в кабинете →</a>'}
          <label>Получение<select name="fulfillment"><option value="pickup">Самовывоз</option><option value="delivery">Доставка</option></select></label>
          <label id="partner" hidden>Служба доставки<select name="partner" required>${options(partners)}</select></label>
          <div class="pair">
            <label>Ваше имя<input name="customer" required maxlength="100" autocomplete="name" value="${escape(buyer?.name)}"></label>
            <label>Телефон<input name="phone" type="tel" placeholder="+7 999 000-00-00" autocomplete="tel" value="${escape(buyer?.phone)}" required></label>
          </div>
          <p id="pickup">Самовывоз · ${pickup}</p>
          <label><span id="timeLabel"></span><input type="datetime-local" name="start" min="${localTime(0)}" value="${localTime(3)}" required></label>
          <fieldset id="shipping">
            <label>Доставить до (МСК)<input type="datetime-local" name="end" value="${localTime(5)}" required></label>
            <label>Адрес доставки<input name="address" maxlength="300" required></label>
            <div class="pair"><label>Получатель<input name="recipient" maxlength="100" required></label>
              <label>Телефон получателя<input type="tel" name="contact" required></label></div>
          </fieldset>`}
        <label>Пожелания флористу<textarea name="note" rows="2" maxlength="440"></textarea></label>
        <small>Учебная оплата${pos ? "" : " картой"}. Деньги не списываются.</small>
        <div class="row" id="fee"></div>
        <button type="submit" class="solid wide"></button>
        <button type="button" id="return">Вернуться в корзину</button>
      </form>`);
    const form = $("#checkout");
    const fields = form.elements;
    let expectedTotal;
    function update() {
      let fee = 0;
      if (!pos) {
        const delivery = fields.fulfillment.value === "delivery";
        $("#shipping").disabled = $("#shipping").hidden = !delivery;
        $("#pickup").hidden = delivery;
        $("#timeLabel").textContent = delivery ? "Доставить с (МСК)" : "Время самовывоза (МСК)";
        $("#partner").hidden = fields.partner.disabled = !delivery;
        if (delivery) fee = Number(partners.find(p => p.id === Number(fields.partner.value))?.delivery_fee || 0);
        $("#fee").textContent = delivery ? "Доставка · " + money(fee) : "";
      }
      expectedTotal = (subtotal() + fee).toFixed(2);
      form.querySelector('[type="submit"]').textContent = "Оплатить · " + money(expectedTotal);
    }
    if (!pos) fields.start.onchange = () => {
      if (fields.start.value) fields.end.value = new Date(Date.parse(fields.start.value + "Z") + 7200000).toISOString().slice(0, 16);
    };
    form.onchange = update;
    update();
    $("#return").onclick = openCart;
    handleForm(form, async values => {
      const custom = assembly && basket.some(item => item.type === "flowers");
      const payload = {
        channel: pos ? "store" : "web", fulfillment: pos ? "store" : values.fulfillment,
        method: values.method || "card",
        expected_total: expectedTotal,
        note: ((custom ? "Собрать поштучные цветы в один букет. " : "") + values.note).trim() || null,
        items: basket.map(line => ({
          [line.type === "flowers" ? "flower_id" : "bouquet_id"]: line.id, quantity: line.quantity
        }))
      };
      if (pos) payload.employee_id = Number(values.employee);
      else {
        payload.customer = {name: values.customer, phone: values.phone};
        payload.scheduled_at = values.start + "+03:00";
        if (values.fulfillment === "delivery") {
          payload.partner_id = Number(values.partner);
          payload.delivery = {recipient: values.recipient, phone: values.contact, address: values.address, until_at: values.end + "+03:00"};
        }
      }
      const result = await api("orders", "POST", payload);
      basket.length = 0;
      assembly = false;
      save();
      popup(`<h2>Заказ №${result.id}</h2><p>Оплачено · ${money(result.total)}</p>
        <p>${pos ? "Продажа завершена" : (payload.fulfillment === "pickup" ? "Самовывоз · " + pickup : "Начало доставки") + " · " + date(result.scheduled_at)}</p>
        ${result.claim_code ? `<p>Сохраните одноразовый код для добавления заказа в личный кабинет.</p>
          <code class="receipt-code">${escape(result.claim_code)}</code>` : ""}
        ${pos ? "" : '<a id="history" class="light wide" href="/account.html">Мои заказы</a>'}
        <button class="solid" id="done">Готово</button>`);
      if (!pos && result.claim_code) {
        $("#history").onclick = () => sessionStorage.setItem("receiptCode", result.claim_code);
      }
      $("#done").onclick = () => $("dialog").close();
      catalog(currentPage);
    });
  } catch (error) {
    $(".error").textContent = error.message;
  }
}

$("#cart").onclick = openCart;
$("#info").onclick = async () => {
  try {
    const list = (await api("partners")).items.map(partner =>
      `<div class="row"><span>${escape(partner.name)}</span>${money(partner.delivery_fee)}</div>`).join("");
    popup(`<h2>Доставка и оплата</h2><h3>Самовывоз</h3><p>${pickup}. Заберите заказ в выбранное время бесплатно.</p>
      <h3>Доставка по Москве</h3>${list}
      <p>При оформлении выберите службу доставки и удобный интервал.</p>
      <p>Онлайн принимаем карты, в магазине также наличные. Оплата учебная. Отменить заказ через сотрудника можно до начала сборки.</p>`);
  } catch (error) { notice(error.message); }
};
$("#builder").onclick = () => {
  assembly = true;
  chooseCategory("flowers");
  $("#catalog").scrollIntoView();
};
document.querySelectorAll("[data-type]").forEach(button => button.onclick = () => chooseCategory(button.dataset.type));
$("#sort").onchange = () => catalog();
$("#search").onclick = () => {
  $("#query").hidden = !$("#query").hidden;
  $("#query").value = "";
  if ($("#query").hidden) catalog();
  else $("#query").focus();
};
$("#query").oninput = () => catalog();
if (pos) {
  $(".brand").href = "/";
  $("#account").hidden = true;
  $(".hero").innerHTML = '<h1>Касса</h1><p>Добавьте товары в корзину для очной продажи.</p><a class="solid" href="/staff.html">К заказам</a>';
}
save();
const openCatalog = location.hash === "#catalog";
catalog().then(() => {
  // До загрузки товаров на странице может не хватать высоты для перехода по ссылке.
  if (openCatalog && location.hash === "#catalog") $("#catalog").scrollIntoView();
});
if (!pos && location.hash === "#basket") {
  history.replaceState(null, "", "/");
  openCart();
}
