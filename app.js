"use strict";

const $ = (selector) => document.querySelector(selector);
const storageKey = "medistock.classroom.v1";
const saleForm = $("#sale-form");
const receiveForm = $("#receive-form");
const currency = new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR" });
const money = (paise) => currency.format(paise / 100);
const data = (form) => Object.fromEntries(new FormData(form));
const template = (id) => $(id).content.firstElementChild.cloneNode(true);
const units = (batches) => batches.reduce((total, batch) => total + batch.quantity, 0);
const read = () => JSON.parse(localStorage.getItem(storageKey));
const save = (state) => localStorage.setItem(storageKey, JSON.stringify(state));
const names = (batches) => [...new Set(batches.map((batch) => batch.medicine))].sort();
const byExpiry = (a, b) => a.expiry.localeCompare(b.expiry) || a.id - b.id;

function dateKey(offset = 0) {
  const date = new Date();
  date.setDate(date.getDate() + offset);
  return new Intl.DateTimeFormat("sv-SE").format(date);
}

function seed() {
  const openingStock = $("#opening-stock").content.querySelectorAll("li");
  const batches = Array.from(openingStock, (item, id) => ({
    id, medicine: item.textContent.trim(), batch: item.dataset.code,
    quantity: Number(item.dataset.units), price: Number(item.dataset.price),
    expiry: dateKey(Number(item.dataset.expiresIn))
  }));
  save({ batches, sales: [] });
}

function allocateFefo(batches, medicine, quantity, today = dateKey()) {
  const eligible = batches.filter((batch) =>
    batch.medicine === medicine && batch.quantity > 0 && batch.expiry >= today
  ).sort(byExpiry);
  const available = units(eligible);
  if (available < quantity) throw Error("Only " + available + " unexpired units are available.");
  const lines = [];
  for (const batch of eligible) {
    const taken = Math.min(batch.quantity, quantity);
    lines.push({ id: batch.id, batch: batch.batch, units: taken, price: batch.price });
    quantity -= taken;
    if (!quantity) break;
  }
  return lines;
}

function calculate({ batches }, { medicine, quantity }) {
  const count = Number(quantity);
  if (!medicine || !Number.isInteger(count) || count < 1 || count > 100000) {
    throw Error("Choose a medicine and enter a valid whole quantity.");
  }
  const lines = allocateFefo(batches, medicine, count);
  const subtotal = lines.reduce((sum, line) => sum + line.units * line.price, 0);
  const tax = Math.round(subtotal * 0.05);
  return { lines, subtotal, tax, total: subtotal + tax };
}

function table(id, rows, empty) {
  const body = $(id);
  body.replaceChildren();
  for (const row of rows) {
    const tr = body.insertRow();
    for (const value of row) tr.insertCell().append(value);
  }
  if (empty) $(empty).hidden = rows.length > 0;
}

function totals(prefix, bill) {
  for (const key of ["subtotal", "tax", "total"]) {
    $("#" + prefix + "-" + key).textContent = bill ? money(bill[key]) : "—";
  }
}

function showInvoice(sale) {
  $("#invoice-title").textContent = sale.number;
  $("#invoice-details").textContent = [sale.date, "Walk-in customer", sale.payment].join(" · ");
  table("#invoice-rows", sale.lines.map((line) =>
    [sale.medicine, line.batch, line.units, money(line.price), money(line.units * line.price)]));
  totals("invoice", sale);
  $("#invoice").showModal();
}

function message(id, text = "", error = false) {
  $(id).textContent = text;
  $(id).classList.toggle("error", error);
}

function preview() {
  try {
    totals("quote", saleForm.elements.medicine.value ? calculate(read(), data(saleForm)) : null);
    message("#sale-message");
  } catch (error) {
    totals("quote", null);
    message("#sale-message", error.message, true);
  }
}

function medicines(batches = read().batches, today = dateKey()) {
  const query = $("#search").value.trim().toLowerCase();
  table("#medicine-rows", names(batches).filter((name) => name.toLowerCase().includes(query)).map((name) => {
    const all = batches.filter((batch) => batch.medicine === name);
    const available = all.filter((batch) => batch.quantity > 0 && batch.expiry >= today).sort(byExpiry);
    return [name, units(available), units(all), available[0]?.expiry ?? "—"];
  }), "#medicine-empty");
}

function render() {
  const { batches, sales } = read();
  const today = dateKey();
  const cutoff = dateKey(30);
  const stocked = batches.filter((batch) => batch.quantity > 0).sort(byExpiry);
  const available = stocked.filter((batch) => batch.expiry >= today);
  const alerts = stocked.filter((batch) => batch.expiry <= cutoff);
  $("#available-units").textContent = units(available);
  $("#expiring-batches").textContent = available.filter((batch) => batch.expiry <= cutoff).length;
  $("#today-revenue").textContent = money(sales.filter((sale) => sale.date === today)
    .reduce((total, sale) => total + sale.total, 0));
  $("#stock-alerts").replaceChildren(...(alerts.length ? alerts.map((batch) => {
    const item = template("#stock-alert");
    item.textContent = [batch.medicine, batch.batch, batch.expiry < today ? "Expired" : "Expires " + batch.expiry].join(" · ");
    return item;
  }) : [template("#no-stock-alert")]));
  medicines(batches, today);
  $("#medicine-names").replaceChildren(...names(batches).map((name) => new Option(name)));
  const select = saleForm.elements.medicine;
  const current = select.value;
  const sellable = names(available);
  select.replaceChildren(new Option("Select medicine", ""), ...sellable.map((name) => new Option(name)));
  if (sellable.includes(current)) select.value = current;
  receiveForm.elements.expiry.min = today;
  table("#expiry-rows", stocked.map((batch) => [
    batch.medicine, batch.batch, batch.quantity, batch.expiry,
    batch.expiry < today ? "Expired" : batch.expiry <= cutoff ? "Within 30 days" : "Available"
  ]), "#expiry-empty");
  table("#sale-rows", [...sales].reverse().map((sale) => {
    const button = template("#invoice-action");
    button.onclick = () => showInvoice(sale);
    return [sale.number, sale.date, sale.medicine, sale.payment, money(sale.total), button];
  }), "#sales-empty");
  preview();
}

function receive(state, values) {
  const name = values.medicine.trim();
  const batch = values.batch.trim();
  if (!name || !batch || values.expiry < dateKey()) throw Error("Enter a valid batch and expiry date.");
  const medicine = names(state.batches).find((item) => item.toLowerCase() === name.toLowerCase()) || name;
  if (state.batches.some((item) => item.medicine === medicine && item.batch.toLowerCase() === batch.toLowerCase())) {
    throw Error("This medicine already has that batch code.");
  }
  state.batches.push({ id: state.batches.length, medicine, batch, expiry: values.expiry,
    quantity: Number(values.quantity), price: Math.round(Number(values.price) * 100) });
}

function checkout(state, values) {
  const bill = calculate(state, values);
  for (const line of bill.lines) state.batches.find((batch) => batch.id === line.id).quantity -= line.units;
  const number = "INV-" + String(state.sales.length + 1).padStart(4, "0");
  const sale = { ...bill, number, date: dateKey(), medicine: values.medicine, payment: values.payment };
  state.sales.push(sale);
  return sale;
}

// Commit inventory and the invoice in one saved snapshot.
function handle(form, action, status) {
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const submit = event.submitter || form.querySelector("button");
    const values = data(form);
    submit.disabled = true;
    try {
      const commit = () => {
        if (!read()) seed();
        const state = read();
        const result = action(state, values);
        save(state);
        return result;
      };
      const sale = navigator.locks ? await navigator.locks.request(storageKey, commit) : commit();
      form.reset();
      render();
      if (sale) showInvoice(sale);
      else message(status, "Batch saved.");
    } catch (error) {
      message(status, error.message, true);
    } finally {
      submit.disabled = false;
    }
  });
}

handle(receiveForm, receive, "#receive-message");
handle(saleForm, checkout, "#sale-message");
$("#search").addEventListener("input", () => medicines());
$("#print-invoice").addEventListener("click", () => window.print());
saleForm.addEventListener("input", preview);
window.addEventListener("storage", (event) => { if (event.key === storageKey && event.newValue) render(); });
try {
  if (!read()) seed();
  render();
} catch {
  $("#storage-warning").hidden = false;
}
