'use strict';

const SCHEMA_VERSION = 1;
const STATE_KEY = 'theke.event.v1';
const MENU_CACHE_KEY = 'theke.menu.v1';

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));
const euro = new Intl.NumberFormat('de-DE', { style: 'currency', currency: 'EUR' });

let menu = null;
let state = loadState();
// Inline field errors appear only after a field was left or an export was attempted.
const touched = new Set();
let showAllErrors = false;

/* ---------- storage ---------- */

function newId() {
  try { if (crypto.randomUUID) return crypto.randomUUID(); } catch (e) { /* ignore */ }
  return Date.now().toString(36) + Math.random().toString(36).slice(2);
}

function defaultState() {
  return {
    export_id: newId(),
    kind: 'regular',
    date: lastFriday(),
    name: '',
    responsible: '',
    open: '',
    close: '',
    guests: '',
    workers: [''],
    mode: 'live',
    counts: {},
    specials: [],
    specialsNote: '',
    notes: '',
    exported_at: null,
  };
}

function loadState() {
  try {
    const raw = localStorage.getItem(STATE_KEY);
    if (raw) return Object.assign(defaultState(), JSON.parse(raw));
  } catch (e) { /* ignore */ }
  return defaultState();
}

function saveState() {
  try { localStorage.setItem(STATE_KEY, JSON.stringify(state)); } catch (e) { /* ignore */ }
}

/* ---------- helpers ---------- */

function pad(n) { return String(n).padStart(2, '0'); }
function isoDate(d) { return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; }

// Most recent Friday; before 08:00 counts as the previous day (closing after midnight).
function lastFriday() {
  const d = new Date();
  if (d.getHours() < 8) d.setDate(d.getDate() - 1);
  d.setDate(d.getDate() - ((d.getDay() - 5 + 7) % 7));
  return isoDate(d);
}

function isFriday(str) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(str)) return false;
  return new Date(str + 'T12:00:00').getDay() === 5;
}

function toInt(v) {
  const n = parseInt(String(v).trim(), 10);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

// "1,50" / "1.5" / "" -> number | null
function parsePrice(v) {
  const s = String(v ?? '').trim().replace(',', '.');
  if (s === '') return null;
  if (!/^\d+(\.\d{1,2})?$/.test(s)) return NaN;
  return Number(s);
}

function cents(x) { return Math.round(x * 100); }

function esc(s) {
  return String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function slug(s) {
  return String(s).toLowerCase()
    .replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue').replace(/ß/g, 'ss')
    .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'event';
}

function drinkById(id) { return menu && menu.drinks.find(d => d.id === id); }

/* ---------- menu ---------- */

function validateMenu(m) {
  if (!m || typeof m !== 'object' || !Array.isArray(m.drinks)) throw new Error('Ungültige Getränkekarte');
  const drinks = m.drinks
    .filter(d => d && d.active !== false && typeof d.id === 'string' && typeof d.name === 'string' && typeof d.price === 'number')
    .map(d => ({ id: d.id, name: d.name, price: d.price, category: d.category || 'Sonstiges' }));
  if (!drinks.length) throw new Error('Getränkekarte ist leer');
  return { updated: m.updated || '', drinks };
}

async function loadMenu() {
  const status = $('#menu-status');
  try {
    const res = await fetch('menu.json', { cache: 'no-cache' });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const raw = await res.json();
    menu = validateMenu(raw);
    try { localStorage.setItem(MENU_CACHE_KEY, JSON.stringify(raw)); } catch (e) { /* ignore */ }
  } catch (err) {
    let cached = null;
    try { cached = JSON.parse(localStorage.getItem(MENU_CACHE_KEY) || 'null'); } catch (e) { /* ignore */ }
    if (cached) {
      menu = validateMenu(cached);
      status.textContent = `Keine Verbindung – gespeicherte Getränkekarte (Stand ${menu.updated || 'unbekannt'}) wird benutzt.`;
      status.className = 'banner';
      status.hidden = false;
    } else {
      status.textContent = 'Getränkekarte konnte nicht geladen werden. Bitte Internetverbindung prüfen und Seite neu laden.';
      status.className = 'banner error';
      status.hidden = false;
      $('#drinks').innerHTML = '';
      return;
    }
  }
  renderDrinks();
  renderSpecials();
  update();
}

/* ---------- rendering ---------- */

function renderStatic() {
  for (const el of $$('[data-field]')) {
    const key = el.dataset.field;
    if (el.type === 'radio') el.checked = state[key] === el.value;
    else el.value = state[key] ?? '';
  }
  applyVisibility();
  renderWorkers();
}

function applyVisibility() {
  $('#regular-fields').hidden = state.kind !== 'regular';
  $('#special-fields').hidden = state.kind !== 'special';
  document.body.dataset.mode = state.mode;
}

function renderWorkers() {
  const box = $('#workers');
  box.innerHTML = state.workers.map((w, i) => `
    <div class="worker-row">
      <input type="text" data-worker="${i}" value="${esc(w)}" placeholder="Name ${i + 1}" aria-label="Name Person ${i + 1}" autocomplete="off">
      ${state.workers.length > 1 ? `<button type="button" class="btn-remove" data-action="remove-worker" data-index="${i}" aria-label="Person ${i + 1} entfernen">✕</button>` : ''}
    </div>`).join('');
}

// Drinks grouped by category, in menu.json order.
function drinkGroups() {
  const groups = new Map();
  for (const d of menu.drinks) {
    if (!groups.has(d.category)) groups.set(d.category, []);
    groups.get(d.category).push(d);
  }
  return groups;
}

// Which groups are folded away (per device, not part of the export).
const UI_KEY = 'theke.ui.v1';
function closedGroups() {
  try { return new Set(JSON.parse(localStorage.getItem(UI_KEY) || '{}').closed || []); } catch (e) { return new Set(); }
}
function saveClosedGroups() {
  if (searchQuery) return; // groups are opened by the search, not by the user
  const closed = $$('#drinks details.cat-group:not([open])').map(el => el.dataset.cat);
  try { localStorage.setItem(UI_KEY, JSON.stringify({ closed })); } catch (e) { /* ignore */ }
}

function renderDrinks() {
  const groups = drinkGroups();
  const closed = closedGroups();
  let html = `<div class="drink-tools">
    <input type="search" class="drink-search" data-search placeholder="Getränk suchen …" aria-label="Getränk suchen"
      autocomplete="off" enterkeyhint="done" value="${esc(searchQuery)}">
    <nav class="cat-nav" aria-label="Kategorien">`;
  let g = 0;
  for (const cat of groups.keys()) {
    html += `<button type="button" data-action="goto-cat" data-target="g-${g++}">${esc(cat)} <span class="cat-sold" data-cat-sold="${esc(cat)}"></span></button>`;
  }
  html += '</nav></div><p class="hint" id="no-match" hidden>Kein Getränk gefunden.</p>';
  let i = 0;
  g = 0;
  for (const [cat, list] of groups) {
    html += `<details class="cat-group" id="g-${g++}" data-cat="${esc(cat)}"${closed.has(cat) ? '' : ' open'}>
      <summary><span class="cat-name">${esc(cat)}</span> <span class="cat-sold" data-cat-sold="${esc(cat)}"></span></summary>`;
    for (const d of list) {
      const id = `c-${i++}`;
      const n = toInt(state.counts[d.id]);
      html += `
        <div class="drink" data-search-text="${esc(fold(d.name + ' ' + d.category))}">
          <label class="drink-label" for="${id}">
            ${nameHtml(d.name)}
            <span class="price" data-price-for="${esc(d.id)}">${euro.format(d.price)}</span>
          </label>
          <div class="counter">
            <button type="button" class="btn-dec" data-action="dec" data-id="${esc(d.id)}" aria-label="${esc(d.name)}: eins weniger">−</button>
            <input id="${id}" type="number" inputmode="numeric" min="0" step="1" data-count="${esc(d.id)}" value="${n || ''}" placeholder="0">
            <button type="button" class="btn-inc" data-action="inc" data-id="${esc(d.id)}" aria-label="${esc(d.name)}: eins mehr">+</button>
          </div>
        </div>`;
    }
    html += '</details>';
  }
  $('#drinks').innerHTML = html;
  for (const el of $$('#drinks details.cat-group')) el.addEventListener('toggle', saveClosedGroups);
  if (searchQuery) applySearch();
}

// Search: lower case, without accents/umlauts ("jager" finds "Jäger").
let searchQuery = '';
function fold(s) {
  return String(s).toLowerCase().replace(/ß/g, 'ss').normalize('NFD').replace(/[̀-ͯ]/g, '');
}

// Shows only matching drinks, opens their groups and hides empty ones.
// Clearing the field restores the folded/unfolded groups as they were before.
function applySearch() {
  const words = fold(searchQuery).split(/\s+/).filter(Boolean);
  const closed = closedGroups();
  let any = false;
  for (const group of $$('#drinks details.cat-group')) {
    let hits = 0;
    for (const row of group.querySelectorAll('.drink')) {
      const hit = words.every(w => row.dataset.searchText.includes(w));
      row.hidden = !hit;
      if (hit) hits++;
    }
    group.hidden = hits === 0;
    group.open = words.length ? true : !closed.has(group.dataset.cat);
    if (hits) any = true;
  }
  $('#no-match').hidden = any;
  for (const b of $$('#drinks .cat-nav button')) b.hidden = document.getElementById(b.dataset.target).hidden;
}

// "Helles (Tegernseer)" -> bold "Helles" + small "Tegernseer" line; "/" may break the line.
function nameHtml(name) {
  const m = /^(.*?)\s*\((.+)\)$/.exec(name);
  const wbr = s => esc(s).replace(/\//g, '/<wbr>');
  return m
    ? `<span class="name">${wbr(m[1])}</span><span class="sub">${wbr(m[2])}</span>`
    : `<span class="name">${wbr(name)}</span>`;
}

// "12 verkauft" next to each group name (nav + group header).
function updateGroupCounts() {
  if (!menu) return;
  const sold = new Map();
  for (const d of menu.drinks) sold.set(d.category, (sold.get(d.category) || 0) + toInt(state.counts[d.id]));
  for (const el of $$('[data-cat-sold]')) {
    const n = sold.get(el.dataset.catSold) || 0;
    el.textContent = n ? (el.closest('nav') ? String(n) : `${n} verkauft`) : '';
  }
}

function renderSpecials() {
  const box = $('#specials');
  if (!menu) { box.innerHTML = ''; return; }
  box.innerHTML = state.specials.map((s, i) => {
    const opts = [...drinkGroups()].map(([cat, list]) => `<optgroup label="${esc(cat)}">` + list.map(d =>
      `<option value="${esc(d.id)}"${d.id === s.drink_id ? ' selected' : ''}>${esc(d.name)} (normal ${euro.format(d.price)})</option>`).join('') + '</optgroup>').join('');
    return `
      <div class="special">
        <div class="special-head">
          <span>Special ${i + 1}</span>
          <button type="button" class="btn-remove" data-action="remove-special" data-index="${i}">Entfernen</button>
        </div>
        <label class="field">
          <span class="label">Getränk</span>
          <select data-special="${i}" data-key="drink_id"><option value="">– Getränk wählen –</option>${opts}</select>
          <span class="field-error" data-error-for="special-${i}-drink"></span>
        </label>
        <label class="field">
          <span class="label">Sonderpreis in € <small>(0 = gratis)</small></span>
          <input type="text" inputmode="decimal" data-special="${i}" data-key="price" value="${esc(s.price)}" class="short">
          <span class="field-error" data-error-for="special-${i}-price"></span>
        </label>
      </div>`;
  }).join('');
  $('#specials-note-field').hidden = state.specials.length === 0 && !state.specialsNote;
}

/* ---------- validation + summary ---------- */

function validate() {
  const errs = []; // {key, msg}
  if (state.kind === 'regular') {
    if (!state.date) errs.push({ key: 'date', msg: 'Datum fehlt' });
    else if (!isFriday(state.date)) errs.push({ key: 'date', msg: 'Regular ist immer ein Freitag – bitte einen Freitag wählen' });
  } else {
    if (!state.name.trim()) errs.push({ key: 'name', msg: 'Name des Events fehlt' });
    if (!state.responsible.trim()) errs.push({ key: 'responsible', msg: 'Verantwortliche Person fehlt' });
    if (!state.open) errs.push({ key: 'open', msg: 'Öffnungszeit fehlt' });
    if (!state.close) errs.push({ key: 'close', msg: 'Schließzeit fehlt' });
    else if (state.open && state.close <= state.open) errs.push({ key: 'close', msg: 'Schließung muss nach der Öffnung liegen' });
  }
  const g = String(state.guests).trim();
  if (g === '') errs.push({ key: 'guests', msg: 'Gästezahl fehlt (Schätzung reicht)' });
  else if (!/^\d+$/.test(g)) errs.push({ key: 'guests', msg: 'Gäste: bitte eine ganze Zahl' });
  if (!state.workers.some(w => w.trim())) errs.push({ key: 'workers', msg: 'Mindestens eine Person im Team eintragen' });
  state.specials.forEach((s, i) => {
    if (!s.drink_id || !drinkById(s.drink_id)) errs.push({ key: `special-${i}-drink`, msg: `Special ${i + 1}: Getränk wählen` });
    else if (state.specials.findIndex(o => o.drink_id === s.drink_id) < i) errs.push({ key: `special-${i}-drink`, msg: `Special ${i + 1}: Getränk ist schon ein Special` });
    const p = parsePrice(s.price);
    if (p === null) errs.push({ key: `special-${i}-price`, msg: `Special ${i + 1}: Sonderpreis fehlt` });
    else if (Number.isNaN(p)) errs.push({ key: `special-${i}-price`, msg: `Special ${i + 1}: Preis wie 1,50 eingeben` });
  });
  return errs;
}

// Special price for a drink tonight, or null. First valid special for a drink wins.
function specialPrice(id) {
  const s = state.specials.find(o => o.drink_id === id);
  if (!s) return null;
  const p = parsePrice(s.price);
  return typeof p === 'number' && !Number.isNaN(p) ? p : null;
}

function updatePrices() {
  for (const el of $$('[data-price-for]')) {
    const d = drinkById(el.dataset.priceFor);
    const sp = specialPrice(d.id);
    el.innerHTML = sp === null
      ? euro.format(d.price)
      : `<s>${euro.format(d.price)}</s> <strong>${euro.format(sp)} Special</strong>`;
  }
}

function totals() {
  let n = 0, specialN = 0, c = 0;
  if (menu) {
    for (const d of menu.drinks) {
      const k = toInt(state.counts[d.id]);
      const sp = specialPrice(d.id);
      n += k;
      if (sp !== null) specialN += k;
      c += k * cents(sp ?? d.price);
    }
  }
  return { n, specialN, revenue: c / 100 };
}

function update() {
  const errs = validate();
  const byKey = new Map(errs.filter(e => showAllErrors || touched.has(e.key)).map(e => [e.key, e.msg]));

  for (const el of $$('[data-error-for]')) el.textContent = byKey.get(el.dataset.errorFor) || '';
  for (const el of $$('[data-field]')) el.classList.toggle('invalid', byKey.has(el.dataset.field) && el.type !== 'radio');

  const t = totals();
  $('#summary').innerHTML = `
    <dt>Getränke verkauft</dt><dd>${t.n}</dd>
    ${t.specialN ? `<dt>davon Specials</dt><dd>${t.specialN}</dd>` : ''}
    <dt>Erwarteter Umsatz</dt><dd>${euro.format(t.revenue)}</dd>`;
  updatePrices();
  updateGroupCounts();

  const todo = $('#todo');
  todo.hidden = errs.length === 0 || !menu;
  $('ul', todo).innerHTML = errs.map(e => `<li>${esc(e.msg)}</li>`).join('');

  const exported = $('#exported');
  exported.hidden = !state.exported_at;
  if (state.exported_at) exported.textContent = `✓ Datei erstellt um ${new Date(state.exported_at).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' })}. Bei späteren Änderungen bitte neu herunterladen.`;

  for (const b of $$('[data-action="download"], [data-action="share"]')) b.disabled = !menu;
}

/* ---------- export ---------- */

function buildExport() {
  const event = state.kind === 'regular'
    ? { kind: 'regular', date: state.date }
    : { kind: 'special', date: state.open.slice(0, 10), name: state.name.trim(), responsible: state.responsible.trim(), open: state.open, close: state.close };

  const sales = menu.drinks
    .filter(d => toInt(state.counts[d.id]) > 0)
    .map(d => {
      const row = { drink_id: d.id, name: d.name, price: d.price, count: toInt(state.counts[d.id]) };
      const sp = specialPrice(d.id);
      if (sp !== null) row.special_price = sp;
      return row;
    });

  const items = state.specials.map(s => {
    const d = drinkById(s.drink_id);
    return { drink_id: d.id, name: d.name, normal_price: d.price, special_price: parsePrice(s.price) };
  });

  return {
    schema_version: SCHEMA_VERSION,
    type: 'bar-event',
    export_id: state.export_id,
    created_at: new Date().toISOString(),
    menu_updated: menu.updated,
    event,
    guests_estimate: parseInt(state.guests, 10),
    workers: state.workers.map(w => w.trim()).filter(Boolean),
    sales_mode: state.mode,
    sales,
    specials: { items, note: state.specialsNote.trim() },
    notes: state.notes.trim(),
  };
}

function fileName(data) {
  const e = data.event;
  return `${e.date}_${e.kind === 'regular' ? 'regular' : slug(e.name)}.json`;
}

function prepareExport() {
  const errs = validate();
  if (errs.length) {
    showAllErrors = true;
    update();
    $('#todo').scrollIntoView({ behavior: 'smooth', block: 'center' });
    return null;
  }
  const data = buildExport();
  const name = fileName(data);
  const blob = new Blob([JSON.stringify(data, null, 2) + '\n'], { type: 'application/json' });
  return { name, blob };
}

function markExported() {
  state.exported_at = new Date().toISOString();
  saveState();
  update();
}

function download() {
  const out = prepareExport();
  if (!out) return;
  const url = URL.createObjectURL(out.blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = out.name;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  markExported();
}

async function share() {
  const out = prepareExport();
  if (!out) return;
  const file = new File([out.blob], out.name, { type: 'application/json' });
  try {
    await navigator.share({ files: [file], title: out.name });
    markExported();
  } catch (err) {
    if (err && err.name === 'AbortError') return;
    download(); // sharing unsupported/failed -> plain download
  }
}

function canShareFiles() {
  try {
    const f = new File(['{}'], 'x.json', { type: 'application/json' });
    return !!(navigator.canShare && navigator.canShare({ files: [f] }));
  } catch (e) { return false; }
}

/* ---------- events ---------- */

function setCount(id, n) {
  state.counts[id] = Math.max(0, n);
  const input = $$('[data-count]').find(el => el.dataset.count === id);
  if (input) input.value = state.counts[id] || '';
}

// Two-tap confirm instead of confirm(): embedded browsers may block dialogs.
let resetTimer = null;
function disarmReset(btn) {
  clearTimeout(resetTimer);
  delete btn.dataset.armed;
  btn.textContent = 'Neues Event starten';
}

function onInput(e) {
  const t = e.target;
  if (t.dataset.search !== undefined) { // only filters the list, not part of the export
    searchQuery = t.value;
    applySearch();
    return;
  }
  if (t.dataset.field) {
    if (t.type === 'radio' && !t.checked) return;
    state[t.dataset.field] = t.value;
    if (t.dataset.field === 'kind' || t.dataset.field === 'mode') applyVisibility();
  } else if (t.dataset.worker !== undefined) {
    state.workers[+t.dataset.worker] = t.value;
  } else if (t.dataset.count !== undefined) {
    state.counts[t.dataset.count] = toInt(t.value);
  } else if (t.dataset.special !== undefined) {
    const s = state.specials[+t.dataset.special];
    s[t.dataset.key] = t.value;
  } else {
    return;
  }
  state.exported_at = null; // changed after export -> must re-export
  saveState();
  update();
}

function onClick(e) {
  const btn = e.target.closest('[data-action]');
  if (!btn) return;
  const a = btn.dataset.action;
  switch (a) {
    case 'inc': setCount(btn.dataset.id, toInt(state.counts[btn.dataset.id]) + 1); if (navigator.vibrate) navigator.vibrate(15); break;
    case 'dec': setCount(btn.dataset.id, toInt(state.counts[btn.dataset.id]) - 1); break;
    case 'add-worker':
      state.workers.push('');
      renderWorkers();
      $(`[data-worker="${state.workers.length - 1}"]`).focus();
      break;
    case 'remove-worker':
      state.workers.splice(+btn.dataset.index, 1);
      renderWorkers();
      break;
    case 'add-special':
      state.specials.push({ drink_id: '', price: '' });
      renderSpecials();
      break;
    case 'remove-special':
      state.specials.splice(+btn.dataset.index, 1);
      for (const k of [...touched]) if (k.startsWith('special-')) touched.delete(k);
      renderSpecials();
      break;
    case 'goto-cat': {
      const group = document.getElementById(btn.dataset.target);
      group.open = true;
      group.scrollIntoView({ behavior: 'smooth', block: 'start' });
      return;
    }
    case 'download': download(); return;
    case 'share': share(); return;
    case 'reset': {
      if (btn.dataset.armed !== '1') {
        btn.dataset.armed = '1';
        btn.textContent = state.exported_at
          ? 'Alles löschen? Nochmal tippen'
          : 'Noch keine Datei erstellt! Trotzdem löschen? Nochmal tippen';
        clearTimeout(resetTimer);
        resetTimer = setTimeout(() => disarmReset(btn), 5000);
        return;
      }
      disarmReset(btn);
      state = defaultState();
      touched.clear();
      showAllErrors = false;
      saveState();
      renderStatic();
      if (menu) { renderDrinks(); renderSpecials(); }
      update();
      window.scrollTo({ top: 0 });
      return;
    }
    default: return;
  }
  state.exported_at = null;
  saveState();
  update();
}

function errorKey(el) {
  if (el.dataset.field) return el.dataset.field;
  if (el.dataset.worker !== undefined) return 'workers';
  if (el.dataset.special !== undefined) {
    return `special-${el.dataset.special}-${el.dataset.key === 'drink_id' ? 'drink' : 'price'}`;
  }
  return null;
}

document.addEventListener('focusout', e => {
  const key = errorKey(e.target);
  if (key && !touched.has(key)) { touched.add(key); update(); }
});
document.addEventListener('input', onInput);
document.addEventListener('change', onInput);
document.addEventListener('click', onClick);

$('[data-action="share"]').hidden = !canShareFiles();
renderStatic();
update();
loadMenu();
