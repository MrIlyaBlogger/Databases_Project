import { $, api, escape, popup, options, handleForm, localTime } from "./shared.js";

export async function stock(item, finish) {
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
