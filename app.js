'use strict';
/*
 * Poche — ton argent du mois, rangé simplement.
 * Tout est enregistré sur le téléphone (localStorage). Aucun serveur, aucun compte.
 *
 * Données (version 2) : un objet par mois.
 *   months["2026-12"] = { start, incomes[], bills[], budgets[], expenses[] }
 * Un mois créé recopie les revenus, charges et budgets du mois précédent (mêmes id),
 * sans les coches ni les dépenses. Chaque mois reste modifiable à part.
 */

const STORAGE_KEY = 'poche.v1'; // clé historique : ne pas renommer (les données déjà saisies y sont)
const COLORS = ['#3B5BDB', '#0F8FA8', '#1F9D6B', '#E8A317', '#7A5AF8', '#D6336C', '#F76707', '#5C6B8A'];
const EMOJIS = ['🛒', '🍽️', '☕', '🎉', '🎮', '🚌', '🏠', '💡', '👕', '🎁', '✈️', '💊', '🐶', '📚', '🏦', '💰'];

const $ = (sel, root = document) => root.querySelector(sel);
const money = new Intl.NumberFormat('fr-FR', { style: 'currency', currency: 'EUR' });
const round2 = n => Math.round(n * 100) / 100;
const eur = n => money.format(round2(n)).replace('-', '−');
const uid = () => Math.random().toString(36).slice(2, 9) + Date.now().toString(36).slice(-4);
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const sum = (list, f = x => x.montant) => list.reduce((t, x) => t + f(x), 0);
const pad = n => String(n).padStart(2, '0');
const cap = s => s.charAt(0).toUpperCase() + s.slice(1);
const monthKey = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}`;
const nowKey = () => monthKey(new Date());
const isKey = k => /^\d{4}-(0[1-9]|1[0-2])$/.test(k || '');
const shiftKey = (k, delta) => { const [y, m] = k.split('-').map(Number); return monthKey(new Date(y, m - 1 + delta, 1)); };
const dimOf = k => { const [y, m] = k.split('-').map(Number); return new Date(y, m, 0).getDate(); };
const labelOf = k => { const [y, m] = k.split('-').map(Number); return cap(new Date(y, m - 1, 1).toLocaleDateString('fr-FR', { month: 'long', year: 'numeric' })); };
const monthName = k => { const [y, m] = k.split('-').map(Number); return cap(new Date(y, m - 1, 1).toLocaleDateString('fr-FR', { month: 'long' })); };
const monthShort = k => { const [y, m] = k.split('-').map(Number); return new Date(y, m - 1, 1).toLocaleDateString('fr-FR', { month: 'short' }).replace('.', ''); };
const todayISO = () => { const d = new Date(); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
const shortDate = iso => new Date(iso + 'T12:00:00').toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' });
const buzz = () => { try { navigator.vibrate && navigator.vibrate(12); } catch (_) { /* rien */ } };

/* Date par défaut dans un mois : aujourd'hui si c'est le mois en cours, sinon le dernier (passé) ou le premier (futur) jour. */
function defaultDate(key, day) {
  const now = nowKey();
  if (key === now) return todayISO();
  if (day) return `${key}-${pad(Math.min(day, dimOf(key)))}`;
  return key < now ? `${key}-${pad(dimOf(key))}` : `${key}-01`;
}

function parseAmount(value, { allowNegative = false } = {}) {
  const clean = String(value || '').replace(/\s|€/g, '').replace(',', '.').replace('−', '-');
  if (clean === '' || !/^-?\d*\.?\d{0,2}$/.test(clean)) return null;
  const n = Number(clean);
  if (!Number.isFinite(n) || (!allowNegative && n < 0)) return null;
  return n;
}

/* Champ du solde : le clavier chiffré d'Android n'a pas de touche « moins », d'où le bouton « À découvert ». */
const isNeg = v => /^\s*[-−]/.test(v || '');
function balanceField(label, value) {
  const neg = isNeg(value);
  return `
      <div class="field">
        <span>${label}</span>
        <div class="amount-row">
          <input name="balance" inputmode="decimal" autocomplete="off" aria-label="${esc(label)}" value="${esc(value)}" placeholder="0,00">
          <button type="button" class="neg-toggle" data-action="sign" aria-pressed="${neg}">À découvert</button>
        </div>
      </div>`;
}
const num2str = n => String(round2(n)).replace('.', ',');

/* ---------- Données ---------- */

let migrated = false;

function emptyState() {
  return { version: 2, setupDone: false, months: {} };
}

function newMonth(start = 0) {
  return { start, incomes: [], bills: [], budgets: [], expenses: [] };
}

function normalize(s) {
  Object.keys(s.months).forEach(k => {
    if (!isKey(k)) { delete s.months[k]; return; }
    const m = Object.assign(newMonth(), s.months[k]);
    m.start = Number(m.start) || 0;
    ['incomes', 'bills', 'budgets', 'expenses'].forEach(f => { if (!Array.isArray(m[f])) m[f] = []; });
    m.budgets = m.budgets.map(b => Object.assign({ emoji: '', mode: 'eur', montant: 0, pct: 0, carry: false, report: 0 }, b));
    s.months[k] = m;
  });
  return s;
}

/* Version 1 (un seul mois à plat) → version 2. L'original est gardé à côté, au cas où. */
function migrate(d) {
  if (!d || typeof d !== 'object') return emptyState();
  if (d.version === 2 && d.months && typeof d.months === 'object') return normalize(Object.assign(emptyState(), d));
  if (d.version === 1) {
    migrated = true;
    const key = isKey(d.month) ? d.month : nowKey();
    const doneI = (d.done && d.done.incomes) || {};
    const doneB = (d.done && d.done.bills) || {};
    const tag = (list, done) => (list || []).map(x => {
      const o = { id: x.id, name: x.name, montant: x.montant, day: x.day };
      if (done[x.id]) o.done = done[x.id];
      return o;
    });
    const s = emptyState();
    s.setupDone = !!d.setupDone;
    s.months[key] = {
      start: Number(d.startBalance) || 0,
      incomes: tag(d.incomes, doneI),
      bills: tag(d.bills, doneB),
      budgets: (d.budgets || []).map(b => Object.assign({}, b)),
      expenses: (d.expenses || []).map(e => Object.assign({}, e))
    };
    return normalize(s);
  }
  return emptyState();
}

function load() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return emptyState();
    const data = JSON.parse(raw);
    if (data && data.version === 1 && !localStorage.getItem(STORAGE_KEY + '.avant-v2')) {
      localStorage.setItem(STORAGE_KEY + '.avant-v2', raw);
    }
    return migrate(data);
  } catch (_) {
    return emptyState();
  }
}

let S = load();
let tab = sessionStorage.getItem('poche.tab') || 'home';
let view = sessionStorage.getItem('poche.view');
if (!isKey(view)) view = nowKey();

function save() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(S));
  } catch (_) {
    toast('Impossible d’enregistrer : la mémoire du navigateur est pleine.');
  }
}

const sortedKeys = () => Object.keys(S.months).sort();
const laterKeys = () => sortedKeys().filter(k => k > view);
const spentIn = (m, budgetId) => sum(m.expenses.filter(e => e.budgetId === budgetId));
const baseAmount = (b, free) => (b.mode === 'pct' ? round2(Math.max(0, free) * (b.pct || 0) / 100) : b.montant);
const fullAmount = (b, free) => baseAmount(b, free) + (b.report || 0);

/* Calculs d'un mois. */
function calc(key) {
  const m = S.months[key];
  const now = nowKey();
  const rel = key === now ? 'now' : (key < now ? 'past' : 'future');
  const dim = dimOf(key);
  const incomeTotal = sum(m.incomes);
  const billTotal = sum(m.bills);
  const incomeIn = sum(m.incomes.filter(i => i.done));
  const billsOut = sum(m.bills.filter(b => b.done));
  const spent = sum(m.expenses);
  const balance = m.start + incomeIn - billsOut - spent;
  const endBalance = balance + (incomeTotal - incomeIn) - (billTotal - billsOut);
  const free = incomeTotal - billTotal;
  const allocated = sum(m.budgets, b => baseAmount(b, free));
  const budgetLeft = sum(m.budgets, b => Math.max(0, fullAmount(b, free) - spentIn(m, b.id)));
  const today = rel === 'now' ? new Date().getDate() : (rel === 'past' ? dim : 0);
  const daysLeft = rel === 'now' ? dim - today + 1 : 0;
  return {
    m, rel, dim, today, daysLeft, start: m.start,
    incomeTotal, billTotal, incomeIn, billsOut, spent, balance, endBalance,
    free, allocated, unallocated: free - allocated, budgetLeft
  };
}

/* Crée un mois : revenus, charges et budgets recopiés (sans les « ce mois seulement »), sans coches ni dépenses.
   Début du mois = fin prévue du mois précédent, modifiable ensuite. */
function createMonth(key, { empty = false } = {}) {
  const keys = sortedKeys();
  const before = keys.filter(k => k < key).pop();
  const after = keys.find(k => k > key);
  const src = before || after;
  const m = newMonth(0);
  if (src && !empty) {
    const sm = S.months[src];
    const sc = calc(src);
    const copy = list => list.filter(x => !x.once).map(x => ({ id: x.id, name: x.name, montant: x.montant, day: x.day }));
    m.incomes = copy(sm.incomes);
    m.bills = copy(sm.bills);
    m.budgets = sm.budgets.map(b => Object.assign({}, b, {
      report: b.carry && before ? Math.max(0, round2(fullAmount(b, sc.free) - spentIn(sm, b.id))) : 0
    }));
  }
  if (before) m.start = round2(calc(before).endBalance);
  S.months[key] = m;
  save();
  return { month: m, needsStart: !before };
}

/* Au lancement et au retour dans l'app : les mois manquants jusqu'à aujourd'hui sont créés. */
function ensureMonths() {
  if (!S.setupDone) return [];
  const now = nowKey();
  const keys = sortedKeys();
  const created = [];
  if (!keys.length) { S.months[now] = newMonth(0); save(); return [now]; }
  const last = keys.filter(k => k <= now).pop();
  if (!last) { createMonth(now); return [now]; }
  let k = shiftKey(last, 1);
  for (let i = 0; i < 60 && k <= now; i++, k = shiftKey(k, 1)) {
    if (!S.months[k]) { createMonth(k); created.push(k); }
  }
  return created;
}

const listOf = kind => S.months[view][kind];

/* ---------- Affichage ---------- */

const ICONS = {
  gear: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/></svg>',
  plus: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>',
  check: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>',
  left: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M14.5 5.5 8 12l6.5 6.5"/></svg>',
  right: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9.5 5.5 16 12l-6.5 6.5"/></svg>'
};

const TAB_OF = { accueil: 'home', revenus: 'incomes', charges: 'bills', budgets: 'budgets' };

function render() {
  const app = $('#app');
  const nav = $('#nav');
  if (!S.setupDone) {
    nav.hidden = true;
    app.innerHTML = viewWelcome();
    return;
  }
  nav.hidden = false;
  if (!S.months[view]) {
    app.innerHTML = viewMissing();
  } else {
    const views = { home: viewHome, incomes: () => viewList('incomes'), bills: () => viewList('bills'), budgets: viewBudgets };
    if (!views[tab]) tab = 'home';
    app.innerHTML = views[tab]();
  }
  nav.querySelectorAll('button').forEach(b => {
    if (TAB_OF[b.dataset.tab] === tab) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current');
  });
}

function setView(key) {
  view = key;
  sessionStorage.setItem('poche.view', key);
  render();
  window.scrollTo(0, 0);
}

function monthNav(big) {
  const back = view !== nowKey() ? '<button class="link month-back" data-action="today">Revenir à ce mois-ci</button>' : '';
  const title = `<button class="month-title" data-action="months" aria-label="${labelOf(view)}, voir tous les mois">${labelOf(view)}</button>`;
  return `<div class="month-block">
    <div class="monthnav${big ? ' big' : ''}">
      <button class="round sm" data-action="month" data-dir="-1" aria-label="Mois précédent">${ICONS.left}</button>
      ${big ? `<h1>${title}</h1>` : `<p class="mt">${title}</p>`}
      <button class="round sm" data-action="month" data-dir="1" aria-label="Mois suivant">${ICONS.right}</button>
    </div>${back}</div>`;
}

function viewWelcome() {
  return `
  <section class="welcome">
    <img class="logo" src="icons/icon-192.png" alt="">
    <h1>Poche</h1>
    <p class="lead">Ton argent du mois, rangé simplement.</p>
    <form data-form="setup" novalidate>
      ${balanceField('Combien as-tu sur ton compte aujourd’hui ?', '')}
      <p class="err" hidden></p>
      <button class="btn block" type="submit">Commencer</button>
    </form>
    <p class="foot">Tes données restent sur ce téléphone.</p>
  </section>`;
}

function viewMissing() {
  return `
  <header class="top">${monthNav(true)}<button class="round" data-action="settings" aria-label="Réglages">${ICONS.gear}</button></header>
  <div class="empty">
    <p><strong>${labelOf(view)}</strong> n’existe pas encore.</p>
    <button class="btn" data-action="create-month">Créer ce mois</button>
    <p class="small">Tes revenus, tes charges et tes budgets sont recopiés, sans les coches ni les dépenses. Tu pourras tout modifier.</p>
    <button class="link" data-action="create-month-empty">Le créer vide</button>
  </div>`;
}

function track(c) {
  const m = c.m;
  const pos = d => ((Math.min(d, c.dim) - 1) / (c.dim - 1) * 100).toFixed(2);
  const seen = {};
  const marks = [];
  const mark = (kind, item) => {
    const k = kind + Math.min(item.day, c.dim);
    const stack = (seen[k] = (seen[k] || 0) + 1) - 1;
    const cls = kind === 'incomes' ? 'in' : 'out';
    marks.push(`<span class="mk ${cls}${item.done ? ' done' : ''}" style="left:${pos(item.day)}%;--stack:${stack * 7}px"></span>`);
  };
  m.incomes.forEach(i => mark('incomes', i));
  m.bills.forEach(b => mark('bills', b));
  const fill = c.rel === 'future' ? 0 : pos(c.today);
  return `
    <div class="track" aria-hidden="true">
      <div class="track-line"></div>
      <div class="track-fill" style="width:${fill}%"></div>
      ${marks.join('')}
      ${c.rel === 'now' ? `<div class="track-now" style="left:${pos(c.today)}%"></div>` : ''}
      <div class="track-days"><span>1</span><span>${c.dim}</span></div>
    </div>`;
}

function allocationBar(c) {
  if (c.free <= 0) return '';
  return `<div class="bar">${c.m.budgets.map(b => `<span style="width:${Math.min(100, baseAmount(b, c.free) / c.free * 100)}%;background:${b.color}"></span>`).join('')}</div>`;
}

function viewHome() {
  const c = calc(view);
  const m = c.m;
  const pending = [
    ...m.incomes.filter(i => !i.done).map(i => ({ kind: 'incomes', item: i })),
    ...m.bills.filter(b => !b.done).map(b => ({ kind: 'bills', item: b }))
  ].sort((a, b) => a.item.day - b.item.day);

  const firstSteps = !m.incomes.length || !m.bills.length || !m.budgets.length;
  const steps = firstSteps ? `
    <section class="section">
      <h2>Pour bien démarrer</h2>
      <div class="panel-box">
        <ol class="steps">
          <li class="${m.incomes.length ? 'ok' : ''}"><span>Ajoute tes revenus</span>${m.incomes.length ? '' : '<button class="link" data-action="add" data-kind="incomes">Ajouter</button>'}</li>
          <li class="${m.bills.length ? 'ok' : ''}"><span>Ajoute tes charges fixes</span>${m.bills.length ? '' : '<button class="link" data-action="add" data-kind="bills">Ajouter</button>'}</li>
          <li class="${m.budgets.length ? 'ok' : ''}"><span>Range le reste dans des budgets</span>${m.budgets.length ? '' : '<button class="link" data-action="add-budget">Créer</button>'}</li>
        </ol>
      </div>
    </section>` : '';

  let status;
  if (c.free <= 0 && !m.incomes.length) status = '';
  else if (c.unallocated > 0.004) status = `<p class="reste-status">${eur(c.unallocated)} à ranger dans tes budgets.</p>`;
  else if (c.unallocated < -0.004) status = `<p class="reste-status over">Tes budgets dépassent ce qui reste de ${eur(-c.unallocated)}.</p>`;
  else status = '<p class="reste-status">Tout ton reste est rangé dans des budgets.</p>';

  const shown = c.rel === 'future' ? c.start : c.balance;
  const label = c.rel === 'now'
    ? (shown < 0 ? 'À découvert aujourd’hui' : 'Sur ton compte aujourd’hui')
    : c.rel === 'past'
      ? (shown < 0 ? 'À découvert en fin de mois' : 'Sur ton compte en fin de mois')
      : 'Sur ton compte au début du mois';
  const perDay = c.rel === 'now' && c.daysLeft > 0 && c.budgetLeft > 0 ? `, soit environ ${eur(c.budgetLeft / c.daysLeft)} par jour` : '';
  const upcomingTitle = c.rel === 'past' ? 'Pas encore passé' : 'À venir ce mois-ci';

  return `
  <header class="top">${monthNav(true)}<button class="round" data-action="settings" aria-label="Réglages">${ICONS.gear}</button></header>

  <section class="hero">
    <p class="hero-label">${label}</p>
    <p class="hero-amount num${shown < 0 ? ' neg' : ''}">${eur(shown)}</p>
    ${track(c)}
    <div class="track-legend"><span class="l-in"><i></i>Revenus</span><span class="l-out"><i></i>Charges</span></div>
    <div class="hero-end">
      <span>Prévu en fin de mois</span>
      <strong class="num">${eur(c.endBalance)}</strong>
    </div>
    ${c.budgetLeft > 0 ? `<p class="hero-note">Dont ${eur(c.budgetLeft)} encore dans tes budgets${perDay}.</p>` : ''}
    <button class="hero-link" data-action="start">Début du mois : ${eur(c.start)}, modifier</button>
  </section>

  <div class="pair">
    <button class="tile" data-action="goto" data-tab="incomes">
      <span class="t-name"><span class="t-dot" style="background:var(--in)"></span>Revenus</span>
      <span class="t-val num" style="display:block">${eur(c.incomeTotal)}</span>
      <span class="t-sub">${eur(c.incomeIn)} déjà reçus</span>
      <div class="bar thin"><span style="width:${c.incomeTotal ? c.incomeIn / c.incomeTotal * 100 : 0}%;background:var(--in)"></span></div>
    </button>
    <button class="tile" data-action="goto" data-tab="bills">
      <span class="t-name"><span class="t-dot" style="background:var(--out)"></span>Charges</span>
      <span class="t-val num" style="display:block">${eur(c.billTotal)}</span>
      <span class="t-sub">${eur(c.billsOut)} déjà prélevés</span>
      <div class="bar thin"><span style="width:${c.billTotal ? c.billsOut / c.billTotal * 100 : 0}%;background:var(--out)"></span></div>
    </button>
  </div>

  ${m.budgets.length ? `<button class="btn block soft quick" data-action="add-expense">${ICONS.plus}Ajouter une dépense</button>` : ''}

  ${steps}

  ${m.incomes.length ? `
  <section class="section">
    <h2>Ce qu’il te reste</h2>
    <button class="panel-box tile" style="width:100%" data-action="goto" data-tab="budgets">
      <p class="reste-big num">${eur(c.free)}</p>
      <p class="reste-text">par mois, une fois tes charges payées.</p>
      ${allocationBar(c)}
      ${status}
    </button>
  </section>` : ''}

  ${m.incomes.length || m.bills.length ? `
  <section class="section">
    <h2>${upcomingTitle}</h2>
    ${pending.length
      ? `<ul class="list">${pending.map(p => rowHTML(p.kind, p.item, true)).join('')}</ul>`
      : `<div class="empty"><p style="margin:0">Tout est passé pour ${c.rel === 'now' ? 'ce mois' : monthName(view).toLowerCase()}.</p></div>`}
  </section>` : ''}
  `;
}

function rowHTML(kind, item, showMonth = false) {
  const isIn = kind === 'incomes';
  const when = item.done;
  const sub = when
    ? `${isIn ? 'Reçu' : 'Prélevé'} le ${shortDate(when)}`
    : `${isIn ? 'Prévu' : 'Tombe'} le ${item.day}${item.once ? ', ce mois seulement' : ''}`;
  return `
  <li class="row${when ? ' is-done' : ''}">
    <button class="row-main" data-action="edit" data-kind="${kind}" data-id="${item.id}">
      <span class="day"><span><b>${item.day}</b><small>${showMonth ? monthShort(view) : 'du mois'}</small></span></span>
      <span class="row-text"><span class="name">${esc(item.name)}</span><span class="sub">${sub}</span></span>
      <span class="amt num ${isIn ? 'in' : 'out'}">${isIn ? '+' : '−'}${eur(item.montant)}</span>
    </button>
    <button class="tick ${isIn ? 'in' : 'out'}" data-action="toggle" data-kind="${kind}" data-id="${item.id}"
      aria-pressed="${when ? 'true' : 'false'}" aria-label="${esc(item.name)} : ${isIn ? 'reçu' : 'prélevé'}"><span>${ICONS.check}</span></button>
  </li>`;
}

function viewList(kind) {
  const isIn = kind === 'incomes';
  const list = [...listOf(kind)].sort((a, b) => a.day - b.day || a.name.localeCompare(b.name));
  const total = sum(list);
  const doneSum = sum(list.filter(x => x.done));
  const title = isIn ? 'Revenus' : 'Charges';
  const intro = isIn ? 'Ce qui arrive sur ton compte.' : 'Ce qui part de ton compte.';
  const pending = list.filter(x => !x.done);
  const passed = list.filter(x => x.done);

  return `
  <div class="monthbar">${monthNav(false)}</div>
  <header class="top">
    <div><h1>${title}</h1><p>${intro}</p></div>
    <button class="round primary" data-action="add" data-kind="${kind}" aria-label="${isIn ? 'Ajouter un revenu' : 'Ajouter une charge'}">${ICONS.plus}</button>
  </header>
  ${list.length ? `
    <div class="summary">
      <div><span>En ${monthName(view).toLowerCase()}</span><strong class="num">${eur(total)}</strong></div>
      <div><span>${isIn ? 'Déjà reçu' : 'Déjà prélevé'}</span><strong class="num">${eur(doneSum)}</strong></div>
    </div>
    ${pending.length ? `<p class="list-title">${isIn ? 'Pas encore reçus' : 'Pas encore prélevées'}</p><ul class="list">${pending.map(x => rowHTML(kind, x)).join('')}</ul>` : ''}
    ${passed.length ? `<p class="list-title">${isIn ? 'Reçus' : 'Prélevées'}</p><ul class="list">${passed.map(x => rowHTML(kind, x)).join('')}</ul>` : ''}
    <p class="foot">Touche le rond quand c’est passé sur ton compte.</p>
  ` : `
    <div class="empty">
      <p>${isIn ? 'Ajoute ton salaire, une aide ou tout ce qui arrive sur ton compte.' : 'Ajoute ton loyer, ton forfait, tes abonnements…'}</p>
      <button class="btn" data-action="add" data-kind="${kind}">${isIn ? 'Ajouter un revenu' : 'Ajouter une charge'}</button>
    </div>`}
  `;
}

function viewBudgets() {
  const c = calc(view);
  const m = c.m;
  let status;
  if (c.unallocated > 0.004) status = `${eur(c.unallocated)} à ranger`;
  else if (c.unallocated < -0.004) status = `${eur(-c.unallocated)} de trop dans tes budgets`;
  else status = 'Tout est rangé';
  const orphan = sum(m.expenses.filter(e => !m.budgets.some(b => b.id === e.budgetId)));
  const perDay = c.rel === 'now' && c.daysLeft > 0 && c.budgetLeft > 0
    ? `<p class="reste-text" style="margin-top:8px">Il te reste ${eur(c.budgetLeft)} à dépenser, soit environ ${eur(c.budgetLeft / c.daysLeft)} par jour.</p>` : '';
  const name = b => `${b.emoji ? b.emoji + ' ' : ''}${esc(b.name)}`;

  return `
  <div class="monthbar">${monthNav(false)}</div>
  <header class="top">
    <div><h1>Budgets</h1><p>Range ce qui reste après tes charges.</p></div>
    <button class="round primary" data-action="add-budget" aria-label="Nouveau budget">${ICONS.plus}</button>
  </header>

  <div class="panel-box">
    <p class="reste-text" style="margin:0">Reste après les charges</p>
    <p class="reste-big num">${eur(c.free)}</p>
    ${allocationBar(c)}
    <p class="reste-status${c.unallocated < -0.004 ? ' over' : ''}">${status}</p>
    ${perDay}
    ${m.budgets.length ? `<div class="legend">${m.budgets.map(b => `<span style="--c:${b.color}"><i></i>${name(b)}</span>`).join('')}</div>` : ''}
  </div>

  <section class="section">
    ${m.budgets.length ? m.budgets.map(b => {
      const spent = spentIn(m, b.id);
      const full = fullAmount(b, c.free);
      const left = full - spent;
      const pct = full > 0 ? Math.min(100, spent / full * 100) : (spent ? 100 : 0);
      const extra = [
        b.mode === 'pct' ? `${String(b.pct).replace('.', ',')} % du reste` : '',
        b.report ? `dont ${eur(b.report)} reportés` : ''
      ].filter(Boolean).join(', ');
      return `
      <button class="budget${left < 0 ? ' over' : ''}" style="--c:${b.color}" data-action="open-budget" data-id="${b.id}">
        <div class="budget-head"><span class="name">${name(b)}</span><span class="left num">${left < 0 ? 'Dépassé de ' + eur(-left) : eur(left)}</span></div>
        <div class="budget-sub">${eur(spent)} dépensés sur ${eur(full)}${extra ? ' (' + extra + ')' : ''}</div>
        <div class="bar thin"><span style="width:${pct}%"></span></div>
      </button>`;
    }).join('') : `
    <div class="empty">
      <p>Crée des budgets pour ranger ton reste : courses, sorties, épargne, cadeaux… C’est toi qui choisis.</p>
      <button class="btn" data-action="add-budget">Créer un budget</button>
    </div>`}
    ${orphan ? `<p class="foot">Et ${eur(orphan)} de dépenses d’un budget supprimé, toujours comptées dans ton solde.</p>` : ''}
  </section>`;
}

/* ---------- Feuilles (formulaires du bas) ---------- */

let sheetOpen = false;
let sheetSubmit = null;

/* Fermer une feuille = revenir d'une entrée d'historique (pour le bouton retour d'Android).
   Ce retour est asynchrone : une feuille demandée entre-temps attend qu'il soit terminé. */
let closing = false;
let queuedSheet = null;
let closingTimer;
function endClosing() {
  clearTimeout(closingTimer);
  closing = false;
  if (queuedSheet) { const [h, f] = queuedSheet; queuedSheet = null; openSheet(h, f); }
}

function openSheet(html, onSubmit) {
  if (closing) { queuedSheet = [html, onSubmit]; return; }
  const wrap = $('#sheet');
  const swap = sheetOpen;
  wrap.innerHTML = `<div class="scrim" data-action="close-sheet"></div>
    <div class="panel" role="dialog" aria-modal="true"><div class="grab"></div>${html}</div>`;
  sheetSubmit = onSubmit || null;
  if (!swap) {
    wrap.hidden = false;
    history.pushState({ sheet: true }, '');
    sheetOpen = true;
    setTimeout(() => { if (sheetOpen) wrap.classList.add('open'); }, 30);
  }
  const first = wrap.querySelector('input:not([type=radio]):not([type=checkbox]):not([type=hidden])');
  if (first && !first.value) setTimeout(() => first.focus(), 280);
}

function closeSheet(fromHistory = false) {
  if (!sheetOpen) return;
  sheetOpen = false;
  const wrap = $('#sheet');
  wrap.classList.remove('open');
  setTimeout(() => { if (!sheetOpen) { wrap.hidden = true; wrap.innerHTML = ''; } }, 260);
  if (!fromHistory) {
    closing = true;
    closingTimer = setTimeout(endClosing, 500);
    history.back();
  }
}

window.addEventListener('popstate', () => {
  if (closing) { endClosing(); return; } // c'est notre propre fermeture
  if (sheetOpen) closeSheet(true);        // bouton retour d'Android
});

function showError(form, message) {
  const p = form.querySelector('.err');
  p.textContent = message;
  p.hidden = false;
}

const checkbox = (name, text, hint, checked) =>
  `<label class="check"><input type="checkbox" name="${name}"${checked ? ' checked' : ''}><span>${text}${hint ? `<small>${hint}</small>` : ''}</span></label>`;

function itemSheet(kind, item) {
  const isIn = kind === 'incomes';
  const m = S.months[view];
  const when = item && item.done;
  const later = laterKeys();
  const title = item ? (isIn ? 'Modifier le revenu' : 'Modifier la charge') : (isIn ? 'Nouveau revenu' : 'Nouvelle charge');
  openSheet(`
    <h2>${title}</h2>
    <form data-form="sheet" novalidate>
      <label class="field"><span>Nom</span>
        <input name="name" maxlength="40" autocomplete="off" value="${item ? esc(item.name) : ''}" placeholder="${isIn ? 'Salaire' : 'Loyer'}"></label>
      <div class="field-row">
        <label class="field"><span>Montant</span>
          <input name="montant" inputmode="decimal" autocomplete="off" value="${item ? num2str(item.montant) : ''}" placeholder="0,00"></label>
        <label class="field"><span>Le combien ?</span>
          <input name="day" type="number" inputmode="numeric" min="1" max="31" value="${item ? item.day : ''}" placeholder="5"></label>
      </div>
      ${when ? `<label class="field"><span>${isIn ? 'Reçu le' : 'Prélevé le'}</span><input name="when" type="date" value="${when}"></label>` : ''}
      ${checkbox('once', 'Seulement ce mois-ci', 'Ne sera pas recopié dans les prochains mois.', item && item.once)}
      ${later.length ? checkbox('later', 'Aussi dans les mois suivants déjà créés', '', !item) : ''}
      <p class="err" hidden></p>
      <button class="btn block" type="submit">${item ? 'Enregistrer' : 'Ajouter'}</button>
      ${item ? `<button class="btn block danger" type="button" data-action="delete-item" data-kind="${kind}" data-id="${item.id}">Supprimer</button>` : ''}
    </form>`,
  (data, form) => {
    const name = data.get('name').trim();
    const montant = parseAmount(data.get('montant'));
    const day = Number(data.get('day'));
    if (!name) return showError(form, 'Donne-lui un nom.');
    if (montant === null || montant === 0) return showError(form, 'Écris un montant, par exemple 650 ou 12,99.');
    if (!Number.isInteger(day) || day < 1 || day > 31) return showError(form, 'Choisis un jour entre 1 et 31.');
    const once = data.get('once') === 'on';
    const toLater = !once && data.get('later') === 'on';
    if (item) {
      Object.assign(item, { name, montant, day });
      if (once) item.once = true; else delete item.once;
      const w = data.get('when');
      if (when && w) item.done = w;
      if (toLater) later.forEach(k => {
        const other = S.months[k][kind].find(x => x.id === item.id);
        if (other) Object.assign(other, { name, montant, day });
      });
    } else {
      const created = { id: uid(), name, montant, day };
      if (once) created.once = true;
      m[kind].push(created);
      if (toLater) later.forEach(k => S.months[k][kind].push({ id: created.id, name, montant, day }));
    }
    save(); render();
    toast(item ? 'Modifié' : (isIn ? 'Revenu ajouté' : 'Charge ajoutée'));
    return true;
  });
}

function budgetEditSheet(budget) {
  const m = S.months[view];
  const c = calc(view);
  const later = laterKeys();
  const color = budget ? budget.color : (COLORS.find(col => !m.budgets.some(b => b.color === col)) || COLORS[m.budgets.length % COLORS.length]);
  const mode = budget ? budget.mode : 'eur';
  const emoji = budget ? budget.emoji : '';
  openSheet(`
    <h2>${budget ? 'Modifier le budget' : 'Nouveau budget'}</h2>
    ${!budget && c.unallocated > 0.004 ? `<p class="muted">Il te reste ${eur(c.unallocated)} à ranger.</p>` : ''}
    <form data-form="sheet" novalidate>
      <label class="field"><span>Nom</span>
        <input name="name" maxlength="30" autocomplete="off" value="${budget ? esc(budget.name) : ''}" placeholder="Courses"></label>
      <div class="field"><span>Emoji</span></div>
      <div class="emojis" role="radiogroup" aria-label="Emoji">
        <label><input type="radio" name="emoji" value=""${emoji === '' ? ' checked' : ''} aria-label="Aucun"><span class="none">Aucun</span></label>
        ${EMOJIS.map(e => `<label><input type="radio" name="emoji" value="${e}"${emoji === e ? ' checked' : ''} aria-label="${e}"><span>${e}</span></label>`).join('')}
      </div>
      <div class="seg" role="radiogroup" aria-label="Type de montant">
        <label><input type="radio" name="mode" value="eur"${mode === 'eur' ? ' checked' : ''}><span>En euros</span></label>
        <label><input type="radio" name="mode" value="pct"${mode === 'pct' ? ' checked' : ''}><span>En % du reste</span></label>
      </div>
      <label class="field" data-for="eur"${mode === 'eur' ? '' : ' hidden'}><span>Montant par mois</span>
        <input name="montant" inputmode="decimal" autocomplete="off" value="${budget && budget.montant ? num2str(budget.montant) : ''}" placeholder="0,00"></label>
      <label class="field" data-for="pct"${mode === 'pct' ? '' : ' hidden'}><span>Part de ce qui reste après les charges (sur ${eur(Math.max(0, c.free))})</span>
        <input name="pct" inputmode="decimal" autocomplete="off" value="${budget && budget.pct ? String(budget.pct).replace('.', ',') : ''}" placeholder="20"></label>
      <div class="field"><span>Couleur</span></div>
      <div class="swatches" role="radiogroup" aria-label="Couleur">
        ${COLORS.map((col, i) => `<label><input type="radio" name="color" value="${col}" ${col === color ? 'checked' : ''} aria-label="Couleur ${i + 1}"><span style="--c:${col}"></span></label>`).join('')}
      </div>
      ${checkbox('carry', 'Reporter ce qui reste au mois suivant', 'Pratique pour l’épargne ou un budget cadeaux.', budget && budget.carry)}
      ${later.length ? checkbox('later', 'Aussi dans les mois suivants déjà créés', '', !budget) : ''}
      <p class="err" hidden></p>
      <button class="btn block" type="submit">${budget ? 'Enregistrer' : 'Créer le budget'}</button>
      ${budget ? `<button class="btn block danger" type="button" data-action="delete-budget" data-id="${budget.id}">Supprimer le budget</button>` : ''}
    </form>`,
  (data, form) => {
    const name = data.get('name').trim();
    const chosen = data.get('mode') === 'pct' ? 'pct' : 'eur';
    let montant = budget ? budget.montant : 0;
    let pct = budget ? budget.pct : 0;
    if (!name) return showError(form, 'Donne-lui un nom.');
    if (chosen === 'eur') {
      montant = parseAmount(data.get('montant'));
      if (montant === null) return showError(form, 'Écris un montant, par exemple 200.');
    } else {
      pct = parseAmount(data.get('pct'));
      if (pct === null || pct > 100) return showError(form, 'Écris un pourcentage entre 0 et 100, par exemple 20.');
    }
    const fields = { name, emoji: data.get('emoji') || '', mode: chosen, montant, pct, color: data.get('color') || color, carry: data.get('carry') === 'on' };
    const toLater = data.get('later') === 'on';
    if (budget) {
      Object.assign(budget, fields);
      if (toLater) later.forEach(k => {
        const other = S.months[k].budgets.find(x => x.id === budget.id);
        if (other) Object.assign(other, fields);
      });
    } else {
      const created = Object.assign({ id: uid(), report: 0 }, fields);
      m.budgets.push(created);
      if (toLater) later.forEach(k => S.months[k].budgets.push(Object.assign({}, created)));
    }
    save(); render();
    toast(budget ? 'Budget modifié' : 'Budget créé');
    return true;
  });
}

function budgetSheet(budget) {
  const m = S.months[view];
  const c = calc(view);
  const spent = spentIn(m, budget.id);
  const full = fullAmount(budget, c.free);
  const left = full - spent;
  const dim = dimOf(view);
  const items = m.expenses.filter(e => e.budgetId === budget.id).sort((a, b) => b.date.localeCompare(a.date));
  openSheet(`
    <h2 style="display:flex;align-items:center;gap:10px"><span style="width:14px;height:14px;border-radius:50%;background:${budget.color};flex:none"></span>${budget.emoji ? budget.emoji + ' ' : ''}${esc(budget.name)}</h2>
    <div class="stats">
      <div><span>Prévu</span><strong class="num">${eur(full)}</strong></div>
      <div><span>Dépensé</span><strong class="num">${eur(spent)}</strong></div>
      <div><span>Reste</span><strong class="num" style="${left < 0 ? 'color:var(--danger)' : ''}">${eur(left)}</strong></div>
    </div>
    ${budget.report ? `<p class="muted" style="margin-top:-6px">Dont ${eur(budget.report)} reportés du mois dernier.</p>` : ''}
    <form data-form="sheet" novalidate>
      <div class="field-row">
        <label class="field"><span>Dépense</span><input name="montant" inputmode="decimal" autocomplete="off" placeholder="0,00"></label>
        <label class="field"><span>Date</span><input name="date" type="date" value="${defaultDate(view)}" min="${view}-01" max="${view}-${pad(dim)}"></label>
      </div>
      <label class="field"><span>Pour quoi ?</span><input name="note" maxlength="40" autocomplete="off" placeholder="Facultatif"></label>
      <p class="err" hidden></p>
      <button class="btn block" type="submit">Ajouter la dépense</button>
    </form>
    ${items.length ? `<h3>Dépenses du mois</h3><ul class="mini-list">${items.map(e => `
      <li><button class="grow" data-action="edit-expense" data-id="${e.id}"><strong class="num">${eur(e.montant)}</strong><small>${e.note ? esc(e.note) + ', ' : ''}${shortDate(e.date)}</small></button>
      <button class="x" data-action="delete-expense" data-id="${e.id}" data-budget="${budget.id}" aria-label="Supprimer cette dépense">×</button></li>`).join('')}</ul>` : ''}
    <button class="btn block soft" style="margin-top:18px" data-action="edit-budget" data-id="${budget.id}">Modifier le budget</button>`,
  (data, form) => {
    const montant = parseAmount(data.get('montant'));
    const date = data.get('date');
    if (montant === null || montant === 0) return showError(form, 'Écris un montant, par exemple 23,50.');
    if (!date || date < `${view}-01` || date > `${view}-${pad(dim)}`) return showError(form, `Choisis une date en ${monthName(view).toLowerCase()}.`);
    m.expenses.push({ id: uid(), budgetId: budget.id, montant, note: data.get('note').trim(), date });
    save(); render();
    buzz();
    budgetSheet(budget); // reste ouvert pour en ajouter d'autres
    toast('Dépense ajoutée');
    return 'keep';
  });
}

/* Ajouter ou modifier une dépense (depuis l'accueil, ou en touchant une dépense d'un budget). */
function expenseSheet(expense, presetBudgetId) {
  const m = S.months[view];
  const dim = dimOf(view);
  const chosen = expense ? expense.budgetId : (presetBudgetId || (m.budgets[0] && m.budgets[0].id));
  openSheet(`
    <h2>${expense ? 'Modifier la dépense' : 'Nouvelle dépense'}</h2>
    <form data-form="sheet" novalidate>
      <div class="field-row">
        <label class="field"><span>Montant</span><input name="montant" inputmode="decimal" autocomplete="off" value="${expense ? num2str(expense.montant) : ''}" placeholder="0,00"></label>
        <label class="field"><span>Date</span><input name="date" type="date" value="${expense ? expense.date : defaultDate(view)}" min="${view}-01" max="${view}-${pad(dim)}"></label>
      </div>
      <label class="field"><span>Budget</span>
        <select name="budget">${m.budgets.map(b => `<option value="${b.id}"${b.id === chosen ? ' selected' : ''}>${b.emoji ? b.emoji + ' ' : ''}${esc(b.name)}</option>`).join('')}</select></label>
      <label class="field"><span>Pour quoi ?</span><input name="note" maxlength="40" autocomplete="off" value="${expense ? esc(expense.note || '') : ''}" placeholder="Facultatif"></label>
      <p class="err" hidden></p>
      <button class="btn block" type="submit">${expense ? 'Enregistrer' : 'Ajouter la dépense'}</button>
      ${expense ? `<button class="btn block danger" type="button" data-action="delete-expense" data-id="${expense.id}" data-budget="${expense.budgetId}" data-confirm="1">Supprimer</button>` : ''}
    </form>`,
  (data, form) => {
    const montant = parseAmount(data.get('montant'));
    const date = data.get('date');
    const budgetId = data.get('budget');
    if (montant === null || montant === 0) return showError(form, 'Écris un montant, par exemple 23,50.');
    if (!m.budgets.some(b => b.id === budgetId)) return showError(form, 'Choisis un budget.');
    if (!date || date < `${view}-01` || date > `${view}-${pad(dim)}`) return showError(form, `Choisis une date en ${monthName(view).toLowerCase()}.`);
    const note = data.get('note').trim();
    if (expense) Object.assign(expense, { montant, date, budgetId, note });
    else m.expenses.push({ id: uid(), budgetId, montant, note, date });
    save(); render();
    buzz();
    toast(expense ? 'Dépense modifiée' : 'Dépense ajoutée');
    if (expense) { budgetSheet(m.budgets.find(b => b.id === budgetId)); return 'keep'; }
    return true;
  });
}

function startSheet(intro) {
  const m = S.months[view];
  openSheet(`
    <h2>Début du mois</h2>
    <p class="muted">${intro || `Combien avais-tu sur ton compte au tout début de ${labelOf(view).toLowerCase()} ?`}</p>
    <form data-form="sheet" novalidate>
      ${balanceField('Solde au début du mois', num2str(m.start))}
      <p class="err" hidden></p>
      <button class="btn block" type="submit">Enregistrer</button>
    </form>`,
  (data, form) => {
    const n = parseAmount(data.get('balance'), { allowNegative: true });
    if (n === null) return showError(form, 'Écris un montant, par exemple 850 ou 1250,40.');
    m.start = n;
    save(); render();
    toast('Début du mois enregistré');
    return true;
  });
}

function monthsSheet() {
  const keys = sortedKeys().reverse();
  const nextKey = shiftKey(keys[0], 1);
  const canNext = nextKey <= shiftKey(nowKey(), 24);
  openSheet(`
    <h2>Mes mois</h2>
    <ul class="mlist">${keys.map(k => {
      const c = calc(k);
      return `<li><button class="mrow${k === view ? ' current' : ''}" data-action="open-month" data-key="${k}">
        <span><strong>${labelOf(k)}</strong><small>${k === nowKey() ? 'Ce mois-ci' : (k < nowKey() ? 'Terminé' : 'À venir')}</small></span>
        <span class="num mamt">${eur(c.start)} <i aria-hidden="true">→</i> ${eur(c.endBalance)}</span></button></li>`;
    }).join('')}</ul>
    <p class="foot" style="margin-top:6px">Début du mois, puis fin prévue.</p>
    ${canNext ? `<button class="btn block soft" data-action="create-next" data-key="${nextKey}">Créer ${labelOf(nextKey)}</button>` : ''}
    <button class="btn block soft" data-action="open-month" data-key="${shiftKey(keys[keys.length - 1], -1)}">Ajouter un mois plus ancien</button>`);
}

function settingsSheet() {
  const c = calc(view);
  const isNow = c.rel === 'now';
  const monthsCount = sortedKeys().length;
  openSheet(`
    <h2>Réglages</h2>
    <form data-form="sheet" novalidate>
      ${isNow
        ? balanceField('Solde de ton compte aujourd’hui', num2str(c.balance))
        : balanceField(`Solde au début de ${labelOf(view).toLowerCase()}`, num2str(c.start))}
      <p class="err" hidden></p>
      <button class="btn block" type="submit">${isNow ? 'Corriger le solde' : 'Enregistrer'}</button>
    </form>
    ${isNow ? '<button class="btn block soft" data-action="start">Changer le solde du début du mois</button>' : ''}
    <h3>Mois</h3>
    <button class="btn block soft" data-action="months">Voir tous mes mois</button>
    ${monthsCount > 1 && view !== nowKey() ? '<button class="btn block danger" data-action="delete-month">Supprimer ce mois</button>' : ''}
    <h3>Sauvegarde</h3>
    <p class="muted" style="margin:0 0 12px">Tes données sont gardées sur ce téléphone. Exporte-les de temps en temps pour les garder en lieu sûr.</p>
    <button class="btn block soft" data-action="export">Exporter mes données</button>
    <button class="btn block soft" data-action="import">Importer une sauvegarde</button>
    <h3>Tout recommencer</h3>
    <button class="btn block danger" data-action="reset">Effacer toutes mes données</button>
    <p class="foot">Poche, version 2.0</p>`,
  (data, form) => {
    const n = parseAmount(data.get('balance'), { allowNegative: true });
    if (n === null) return showError(form, 'Écris un montant, par exemple 1250,40 ou 850.');
    const m = S.months[view];
    m.start = isNow ? round2(m.start + n - c.balance) : n;
    save(); render();
    toast(isNow ? 'Solde corrigé' : 'Début du mois enregistré');
    return true;
  });
}

/* ---------- Actions ---------- */

const ACTIONS = {
  tab(el) {
    tab = TAB_OF[el.dataset.tab];
    sessionStorage.setItem('poche.tab', tab);
    render();
    window.scrollTo(0, 0);
  },
  goto(el) {
    tab = el.dataset.tab;
    sessionStorage.setItem('poche.tab', tab);
    render();
    window.scrollTo(0, 0);
  },
  month(el) {
    const next = shiftKey(view, Number(el.dataset.dir));
    if (next > shiftKey(nowKey(), 24) || next < shiftKey(nowKey(), -36)) return toast('C’est le plus loin possible.');
    setView(next);
  },
  today: () => setView(nowKey()),
  months: () => monthsSheet(),
  'open-month'(el) {
    const key = el.dataset.key;
    if (key < shiftKey(nowKey(), -36)) return toast('C’est le plus loin possible.');
    closeSheet();
    setView(key);
  },
  'create-next'(el) {
    const key = el.dataset.key;
    createMonth(key);
    closeSheet();
    setView(key);
    toast(`${labelOf(key)} créé`);
  },
  'create-month'() {
    const r = createMonth(view);
    render();
    toast(`${labelOf(view)} créé avec tes revenus et tes charges`);
    if (r.needsStart) startSheet(`Combien avais-tu sur ton compte au tout début de ${labelOf(view).toLowerCase()} ?`);
  },
  'create-month-empty'() {
    const r = createMonth(view, { empty: true });
    render();
    toast(`${labelOf(view)} créé, vide`);
    if (r.needsStart) startSheet();
  },
  'delete-month'(el) {
    if (!armed(el, 'Confirmer la suppression du mois')) return;
    const gone = view;
    delete S.months[gone];
    save();
    closeSheet();
    const keys = sortedKeys();
    setView(keys.filter(k => k < gone).pop() || keys[0] || nowKey());
    toast(`${labelOf(gone)} supprimé`);
  },
  start: () => startSheet(),
  settings: () => settingsSheet(),
  sign(el) {
    const input = el.parentElement.querySelector('input');
    const v = input.value.trim();
    if (isNeg(v)) input.value = v.replace(/^[-−]\s*/, '');
    else input.value = '-' + v;
    el.setAttribute('aria-pressed', String(isNeg(input.value)));
    input.focus();
  },
  add: el => itemSheet(el.dataset.kind),
  edit: el => itemSheet(el.dataset.kind, listOf(el.dataset.kind).find(x => x.id === el.dataset.id)),
  toggle(el) {
    const { kind, id } = el.dataset;
    const item = listOf(kind).find(x => x.id === id);
    if (!item) return;
    const wasDone = !!item.done;
    if (wasDone) delete item.done; else item.done = defaultDate(view, item.day);
    save();
    buzz();
    render();
    const again = document.querySelector(`.tick[data-kind="${kind}"][data-id="${id}"]`);
    if (again) { again.classList.add('pop'); if (document.activeElement === document.body) again.focus({ preventScroll: true }); }
    const verb = kind === 'incomes' ? (wasDone ? 'n’est plus marqué reçu' : 'reçu') : (wasDone ? 'n’est plus marqué prélevé' : 'prélevé');
    toast(`${item.name} ${verb}`);
  },
  'delete-item'(el) {
    if (!armed(el, 'Confirmer la suppression')) return;
    const { kind, id } = el.dataset;
    const form = el.closest('form');
    const toLater = form && form.elements.later && form.elements.later.checked;
    S.months[view][kind] = S.months[view][kind].filter(x => x.id !== id);
    if (toLater) laterKeys().forEach(k => { S.months[k][kind] = S.months[k][kind].filter(x => x.id !== id); });
    save(); closeSheet(); render();
    toast('Supprimé');
  },
  'add-budget': () => budgetEditSheet(),
  'open-budget': el => budgetSheet(S.months[view].budgets.find(b => b.id === el.dataset.id)),
  'edit-budget': el => budgetEditSheet(S.months[view].budgets.find(b => b.id === el.dataset.id)),
  'delete-budget'(el) {
    if (!armed(el, 'Confirmer la suppression')) return;
    const id = el.dataset.id;
    const form = el.closest('form');
    const toLater = form && form.elements.later && form.elements.later.checked;
    // Les dépenses déjà faites restent comptées dans le solde.
    S.months[view].budgets = S.months[view].budgets.filter(b => b.id !== id);
    if (toLater) laterKeys().forEach(k => { S.months[k].budgets = S.months[k].budgets.filter(b => b.id !== id); });
    save(); closeSheet(); render();
    toast('Budget supprimé');
  },
  'add-expense': () => expenseSheet(null),
  'edit-expense': el => expenseSheet(S.months[view].expenses.find(e => e.id === el.dataset.id)),
  'delete-expense'(el) {
    if (el.dataset.confirm && !armed(el, 'Confirmer la suppression')) return;
    const m = S.months[view];
    m.expenses = m.expenses.filter(e => e.id !== el.dataset.id);
    save(); render();
    const b = m.budgets.find(x => x.id === el.dataset.budget);
    if (b) budgetSheet(b); else closeSheet();
    toast('Dépense supprimée');
  },
  'close-sheet': () => closeSheet(),
  export() {
    const blob = new Blob([JSON.stringify(S, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `poche-sauvegarde-${todayISO()}.json`;
    document.body.appendChild(a);
    a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
    toast('Sauvegarde exportée dans tes téléchargements');
  },
  import: () => $('#import-file').click(),
  reset(el) {
    if (!armed(el, 'Oui, tout effacer')) return;
    S = emptyState();
    save(); closeSheet(); tab = 'home'; view = nowKey(); render();
  }
};

/* Un bouton qui supprime demande un second appui. */
function armed(el, label) {
  if (el.classList.contains('armed')) return true;
  el.classList.add('armed');
  el.dataset.label = el.textContent;
  el.textContent = label;
  setTimeout(() => {
    if (el.isConnected && el.classList.contains('armed')) { el.classList.remove('armed'); el.textContent = el.dataset.label; }
  }, 4000);
  return false;
}

document.addEventListener('click', e => {
  const el = e.target.closest('[data-action]');
  if (!el) return;
  const fn = ACTIONS[el.dataset.action];
  if (fn) { e.preventDefault(); fn(el, e); }
});

document.addEventListener('input', e => {
  const t = e.target.closest('.amount-row');
  if (t) t.querySelector('.neg-toggle').setAttribute('aria-pressed', String(isNeg(e.target.value)));
});

/* Budget : « en euros » ou « en % du reste » n'affichent pas le même champ. */
document.addEventListener('change', e => {
  if (e.target.name !== 'mode') return;
  const form = e.target.closest('form');
  form.querySelectorAll('[data-for]').forEach(f => { f.hidden = f.dataset.for !== e.target.value; });
});

document.addEventListener('submit', e => {
  const form = e.target;
  e.preventDefault();
  if (form.dataset.form === 'setup') {
    const n = parseAmount(new FormData(form).get('balance'), { allowNegative: true });
    if (n === null) return showError(form, 'Écris un montant, par exemple 850 ou 1250,40.');
    S.setupDone = true;
    S.months = { [nowKey()]: newMonth(n) };
    view = nowKey();
    sessionStorage.setItem('poche.view', view);
    save();
    if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
    tab = 'home';
    render();
    return;
  }
  if (form.dataset.form === 'sheet' && sheetSubmit) {
    const result = sheetSubmit(new FormData(form), form);
    if (result === true) closeSheet();
  }
});

$('#import-file').addEventListener('change', async e => {
  const file = e.target.files[0];
  e.target.value = '';
  if (!file) return;
  try {
    const data = JSON.parse(await file.text());
    const v1 = data && data.version === 1 && Array.isArray(data.incomes) && Array.isArray(data.bills) && Array.isArray(data.budgets);
    const v2 = data && data.version === 2 && data.months && typeof data.months === 'object';
    if (!v1 && !v2) throw new Error('format');
    S = migrate(data);
    save();
    ensureMonths();
    if (!S.months[view]) view = nowKey();
    closeSheet();
    render();
    toast('Sauvegarde importée');
  } catch (_) {
    toast('Ce fichier n’est pas une sauvegarde de Poche.');
  }
});

let toastTimer;
function toast(text) {
  const t = $('#toast');
  t.textContent = text;
  t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('show'), 2600);
}

function announceNewMonths(created) {
  if (!created.length) return;
  const now = nowKey();
  if (created.includes(now) && view === shiftKey(now, -1)) { view = now; sessionStorage.setItem('poche.view', view); }
  const m = S.months[created[created.length - 1]];
  toast(created.length === 1
    ? `${labelOf(created[0])} est créé avec tes revenus et tes charges. Début du mois : ${eur(m.start)}, modifiable.`
    : `${created.length} nouveaux mois créés.`);
}

/* Au retour dans l'app (le lendemain, le mois suivant), tout se remet à jour. */
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') {
    announceNewMonths(ensureMonths());
    if (!sheetOpen) render();
  }
});

if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost' || location.hostname === '127.0.0.1')) {
  navigator.serviceWorker.register('sw.js').catch(() => {});
}

const createdAtStart = ensureMonths();
if (migrated || createdAtStart.length) save();
announceNewMonths(createdAtStart);
render();
