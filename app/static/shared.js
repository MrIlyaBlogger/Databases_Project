export const $ = selector => document.querySelector(selector);
export const escape = value => String(value ?? "").replace(/[&<>"']/g, symbol => ({
  "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
})[symbol]);
export const money = amount => Number(amount).toLocaleString("ru-RU") + " ₽";
export const date = value => value ? new Date(value).toLocaleString("ru-RU", {
  timeZone: "Europe/Moscow", day: "2-digit", month: "2-digit", year: "numeric",
  hour: "2-digit", minute: "2-digit"
}) : "—";

export function localTime(hours) {
  return new Date(Date.now() + (hours + 3) * 3600000).toISOString().slice(0, 16);
}

export async function api(path, method = "GET", data, key = sessionStorage.staffKey) {
  const headers = {"Content-Type": "application/json"};
  if (key) headers["X-Staff-Key"] = key;
  const response = await fetch("/api/" + path, {method, headers, body: JSON.stringify(data)});
  if (response.status === 204) return;
  const payload = await response.json();
  if (!response.ok) {
    const message = Array.isArray(payload.detail)
      ? payload.detail.map(item => item.msg).join(". ") : payload.detail;
    throw new Error(message || "Не удалось выполнить операцию");
  }
  return payload;
}

let timer;
export function notice(text) {
  const target = $("#notice");
  target.textContent = text;
  target.hidden = false;
  clearTimeout(timer);
  timer = setTimeout(() => target.hidden = true, 3500);
}

export function popup(content) {
  $("#panel").innerHTML = content + '<p class="error" role="alert"></p>';
  const dialog = $("dialog");
  if (!dialog.open) dialog.showModal();
  dialog.scrollTop = 0;
}

$(".close").onclick = () => $("dialog").close();
$("dialog").onclick = event => {
  if (event.target === $("dialog") && event.clientX < $("dialog").getBoundingClientRect().left) {
    $("dialog").close();
  }
};

export function pager(target, page, total, size, render) {
  const count = Math.ceil(total / size);
  target.replaceChildren();
  if (count < 2) return;
  target.innerHTML = '<button aria-label="Назад">←</button><span></span><button aria-label="Вперёд">→</button>';
  target.querySelector("span").textContent = (page + 1) + " / " + count;
  target.firstChild.disabled = page === 0;
  target.lastChild.disabled = page + 1 >= count;
  target.firstChild.onclick = () => render(page - 1);
  target.lastChild.onclick = () => render(page + 1);
}

export function options(items, selected) {
  return items.map(item => `<option value="${item.id}" ${item.id === selected ? "selected" : ""}>${escape(item.name)}</option>`).join("");
}

export function handleForm(form, submit) {
  form.onsubmit = async event => {
    event.preventDefault();
    const button = form.querySelector('[type="submit"]');
    if (button.disabled) return;
    button.disabled = true;
    const alert = form.closest("#panel,main").querySelector(".error");
    alert.textContent = "";
    try {
      await submit(Object.fromEntries(new FormData(form)));
    } catch (error) {
      alert.textContent = error.message;
      alert.scrollIntoView({block: "nearest"});
    } finally {
      button.disabled = false;
    }
  };
}
