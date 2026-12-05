"use strict";

const $ = (id) => document.getElementById(id);
const key = "medistock.classroom.v1";
const saleForm = $("sale-form");
const money = new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR" }).format;
const amount = (paise) => money(paise / 100);
const formatDay = new Intl.DateTimeFormat("sv-SE").format;
const read = () => JSON.parse(localStorage.getItem(key));
const save = (state) => localStorage.setItem(key, JSON.stringify(state));
const stock = (rows) => rows.reduce((sum, row) => sum + row.quantity, 0);
const byExpiry = (a, b) => a.expiry.localeCompare(b.expiry) || a.id - b.id;

function day(offset = 0) {
  const date = new Date();
  date.setDate(date.getDate() + offset);
  return formatDay(date);
}

function allocateFefo(batches, medicine, quantity) {
  const today = day();
  const eligible = batches.filter((b) => b.medicine === medicine && b.quantity > 0 && b.expiry >= today).sort(byExpiry);
  const available = stock(eligible);
  if (available < quantity) throw Error("Only " + available + " unexpired units are available.");
  const lines = [];
  for (const { id, batch, price, quantity: inBatch } of eligible) {
    const units = Math.min(inBatch, quantity);
    lines.push({ id, batch, price, units });
    quantity -= units;
    if (!quantity) break;
  }
  return lines;
}

function rows(id, data) {
  const body = $(id);
  body.replaceChildren();
  for (const values of data) {
    const row = body.insertRow();
    for (const value of values) row.insertCell().append(value);
  }
  const empty = $(id + "-empty");
  if (empty) empty.hidden = data.length > 0;
}

function invoice(sale) {
  $("invoice-title").textContent = sale.number;
  $("invoice-details").textContent = sale.date + " · Walk-in customer · " + sale.payment;
  rows("invoice-rows", sale.lines.map((line) =>
    [sale.medicine, line.batch, line.units, amount(line.price), amount(line.units * line.price)]));
  for (const part of ["subtotal", "tax", "total"]) $("invoice-" + part).textContent = amount(sale[part]);
  $("invoice").showModal();
}

function render() {
  const { batches, sales } = read();
  const today = day();
  const cutoff = day(30);
  const ordered = batches.filter((b) => b.quantity).sort(byExpiry);
  const available = ordered.filter((b) => b.expiry >= today);
  const groups = Map.groupBy(batches, (b) => b.medicine);
  const search = $("search").value.trim().toLowerCase();
  $("available-units").textContent = stock(available);
  $("expiring-batches").textContent = available.filter((b) => b.expiry <= cutoff).length;
  $("today-revenue").textContent = amount(sales.reduce((sum, sale) => sum + (sale.date === today ? sale.total : 0), 0));

  rows("medicine-rows", [...groups].filter(([name]) => name.toLowerCase().includes(search)).map(([name, all]) => {
    const valid = available.filter((b) => b.medicine === name);
    return [name, stock(valid), stock(all), valid[0]?.expiry ?? "—"];
  }));
  rows("expiry-rows", ordered.map(({ medicine, batch, quantity, expiry }) =>
    [medicine, batch, quantity, expiry, expiry < today ? "Expired" : expiry <= cutoff ? "Within 30 days" : "Available"]));
  rows("sale-rows", sales.slice().reverse().map((sale) => {
    const button = $("invoice-action").content.firstElementChild.cloneNode(true);
    button.onclick = () => invoice(sale);
    return [sale.number, sale.date, sale.medicine, sale.payment, amount(sale.total), button];
  }));
  const select = saleForm.elements.medicine;
  const chosen = select.value;
  const names = [...groups.keys()].sort();
  $("medicine-names").replaceChildren(...names.map((name) => new Option(name)));
  const sellable = names.filter((name) => available.some((b) => b.medicine === name));
  select.replaceChildren(new Option("Select medicine", ""), ...sellable.map((name) => new Option(name)));
  if (sellable.includes(chosen)) select.value = chosen;
}

function receive(state, input) {
  const name = input.medicine.trim();
  const batch = input.batch.trim();
  if (!name || !batch || input.expiry < day()) throw Error("Enter a valid batch and expiry date.");
  const medicine = state.batches.find((b) => b.medicine.toLowerCase() === name.toLowerCase())?.medicine || name;
  if (state.batches.some((b) => b.medicine === medicine && b.batch.toLowerCase() === batch.toLowerCase())) {
    throw Error("This medicine already has that batch code.");
  }
  state.batches.push({ id: state.batches.length, medicine, batch, expiry: input.expiry,
    quantity: Number(input.quantity), price: Math.round(Number(input.price) * 100) });
}

function checkout(state, { medicine, quantity, payment }) {
  const count = Number(quantity);
  if (!medicine || !Number.isInteger(count) || count < 1 || count > 100000) {
    throw Error("Choose a medicine and enter a valid whole quantity.");
  }
  const lines = allocateFefo(state.batches, medicine, count);
  const subtotal = lines.reduce((sum, line) => sum + line.units * line.price, 0);
  const tax = Math.round(subtotal * 0.05);
  for (const line of lines) state.batches.find((b) => b.id === line.id).quantity -= line.units;
  const sale = { lines, medicine, payment, subtotal, tax, total: subtotal + tax, date: day(),
    number: "INV-" + String(state.sales.length + 1).padStart(4, "0") };
  state.sales.push(sale);
  return sale;
}

function bind(id, action, status) {
  const form = $(id);
  form.onsubmit = async (event) => {
    event.preventDefault();
    const input = Object.fromEntries(new FormData(form));
    const button = form.querySelector("button");
    button.disabled = true;
    try {
      const commit = () => {
        const state = read();
        const sale = action(state, input);
        save(state);
        return sale;
      };
      const sale = navigator.locks ? await navigator.locks.request(key, commit) : commit();
      form.reset();
      render();
      $(status).textContent = sale ? "" : "Batch saved.";
      if (sale) invoice(sale);
    } catch (error) {
      $(status).textContent = error.message;
    } finally {
      button.disabled = false;
    }
  };
}

function showWorkspace(signedIn) {
  $("sign-in-screen").hidden = signedIn;
  $("workspace").hidden = !signedIn;
  if (signedIn) render();
}

$("sign-in-form").onsubmit = (event) => {
  event.preventDefault();
  const { email, password } = Object.fromEntries(new FormData(event.currentTarget));
  if (email.trim().toLowerCase() !== "admin@medistock.demo" || password !== "MediStockDemo") {
    $("sign-in-message").textContent = "Use the demo email and password shown below.";
    return;
  }
  try {
    sessionStorage.setItem("medistock.demo.signed-in", "yes");
    showWorkspace(true);
    $("workspace").querySelector("nav a").focus();
  } catch {
    showWorkspace(false);
    $("sign-in-message").textContent = "Allow browser storage to use this demo.";
  }
};

$("sign-out").onclick = () => {
  sessionStorage.removeItem("medistock.demo.signed-in");
  if ($("invoice").open) $("invoice").close();
  $("sign-in-message").textContent = "";
  showWorkspace(false);
  $("sign-in-form").elements.email.focus();
};

bind("receive-form", receive, "receive-message");
bind("sale-form", checkout, "sale-message");
$("search").oninput = render;
$("print-invoice").onclick = () => window.print();
window.addEventListener("storage", (event) => { if (event.key === key && event.newValue) render(); });
try {
  if (!read()) {
    const batches = Array.from($("opening-stock").content.querySelectorAll("li"), (row, id) => {
      const { code, units, price, expiresIn } = row.dataset;
      return { id, medicine: row.textContent.trim(), batch: code, quantity: +units, price: +price, expiry: day(+expiresIn) };
    });
    save({ batches, sales: [] });
  }
  $("receive-form").elements.expiry.min = day();
  showWorkspace(sessionStorage.getItem("medistock.demo.signed-in") === "yes");
} catch {
  $("sign-in-message").textContent = "Allow browser storage to use this demo.";
}
