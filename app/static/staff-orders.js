import { $, api, escape, date, money, popup, notice, options, handleForm, localTime, statuses, channels, methods } from "./shared.js";

export async function simulateOrder(button, onCreated) {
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
      onCreated();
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
}

export function showOrder(order, employees, finish) {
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
