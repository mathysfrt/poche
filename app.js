'use strict';
/*
 * Poche — ton argent du mois, rangé simplement.
 * Tout est enregistré sur le téléphone (localStorage). Aucun serveur, aucun compte.
 */

const STORAGE_KEY = 'poche.v1';
const COLORS = ['#3B5BDB', '#0F8FA8', '#1F9D6B', '#E8A317', '#7A5AF8', '#D6336C', '#F76707', '#5C6B8A'];

const $ = (sel, root = document) => root.querySelector(sel);
const money = new Intl.NumberFormat('fr-FR', { style: 'currency', currency: 'EUR' });
const eur = n => money.format(Math.round(n * 100) / 100).replace('-', '−');
const uid = () => Math.random().toString(36).slice(2, 9) + Date.now().toString(36).slice(-4);
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const sum = (list, f = x => x.montant) => list.reduce((t, x) => t + f(x), 0);
const pad = n => String(n).padStart(2, '0');
const monthKey = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}`;
const todayISO = () => { const d = new Date(); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
const shortDate = iso => new Date(iso + 'T12:00:00').toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' });
const daysInMonth = d => new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();
const buzz = () => { try { navigator.vibrate && navigator.vibrate(12); } catch (_) { /* rien */ } };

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

/* ---------- Données ---------- */

function emptyState() {
  return {
    version: 1,
    month: monthKey(new Date()),
    startBalance: 0,
    setupDone: false,
    incomes: [],   // { id, name, montant, day }
    bills: [],     // { id, name, montant, day }
    budgets: [],   // { id, name, montant, color }
    done: { incomes: {}, bills: {} }, // id -> date ISO où c'est passé, pour le mois en cours
    expenses: [],  // { id, budgetId, montant, note, date }
    history: []    // { month, endBalance }
  };
}

function load() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return emptyState();
    return Object.assign(emptyState(), JSON.parse(raw));
  } catch (_) {
    return emptyState();
  }
}

let S = load();

function save() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(S));
  } catch (_) {
    toast('Impossible d’enregistrer : la mémoire du navigateur est pleine.');
  }
}

/* Nouveau mois : on garde le solde, on remet les coches à zéro. */
function rollMonth() {
  const now = monthKey(new Date());
  if (!S.setupDone || S.month === now) return false;
  const balance = compute().balance;
  S.history.push({ month: S.month, endBalance: balance });
  S.history = S.history.slice(-24);
  S.startBalance = balance;
  S.done = { incomes: {}, bills: {} };
  S.expenses = [];
  S.month = now;
  save();
  return true;
}

function compute() {
  const now = new Date();
  const incomeTotal = sum(S.incomes);
  const billTotal = sum(S.bills);
  const incomeIn = sum(S.incomes.filter(i => S.done.incomes[i.id]));
  const billsOut = sum(S.bills.filter(b => S.done.bills[b.id]));
  const spent = sum(S.expenses);
  const balance = S.startBalance + incomeIn - billsOut - spent;
  const endBalance = balance + (incomeTotal - incomeIn) - (billTotal - billsOut);
  const free = incomeTotal - billTotal;
  const allocated = sum(S.budgets);
  const budgetLeft = sum(S.budgets, b => Math.max(0, b.montant - spentIn(b.id)));
  return {
    incomeTotal, billTotal, incomeIn, billsOut, spent, balance, endBalance,
    free, allocated, unallocated: free - allocated, budgetLeft,
    dim: daysInMonth(now), today: now.getDate()
  };
}

const spentIn = budgetId => sum(S.expenses.filter(e => e.budgetId === budgetId));
const listOf = kind => (kind === 'incomes' ? S.incomes : S.bills);
const byDay = list => [...list].sort((a, b) => a.day - b.day || a.name.localeCompare(b.name));

/* ---------- Affichage ---------- */

let tab = sessionStorage.getItem('poche.tab') || 'home';

const ICONS = {
  gear: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/></svg>',
  plus: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>',
  check: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>'
};

function monthTitle() {
  const t = new Date().toLocaleDateString('fr-FR', { month: 'long', year: 'numeric' });
  return t.charAt(0).toUpperCase() + t.slice(1);
}

function render() {
  const app = $('#app');
  const nav = $('#nav');
  if (!S.setupDone) {
    nav.hidden = true;
    app.innerHTML = viewWelcome();
    return;
  }
  nav.hidden = false;
  const views = { home: viewHome, incomes: () => viewList('incomes'), bills: () => viewList('bills'), budgets: viewBudgets };
  if (!views[tab]) tab = 'home';
  app.innerHTML = views[tab]();
  nav.querySelectorAll('button').forEach(b => {
    const t = { accueil: 'home', revenus: 'incomes', charges: 'bills', budgets: 'budgets' }[b.dataset.tab];
    if (t === tab) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current');
  });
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

function track(c) {
  const pos = d => ((Math.min(d, c.dim) - 1) / (c.dim - 1) * 100).toFixed(2);
  const seen = {};
  const marks = [];
  const mark = (kind, item) => {
    const k = kind + Math.min(item.day, c.dim);
    const stack = (seen[k] = (seen[k] || 0) + 1) - 1;
    const isDone = !!S.done[kind][item.id];
    const cls = kind === 'incomes' ? 'in' : 'out';
    marks.push(`<span class="mk ${cls}${isDone ? ' done' : ''}" style="left:${pos(item.day)}%;--stack:${stack * 7}px"></span>`);
  };
  S.incomes.forEach(i => mark('incomes', i));
  S.bills.forEach(b => mark('bills', b));
  return `
    <div class="track" aria-hidden="true">
      <div class="track-line"></div>
      <div class="track-fill" style="width:${pos(c.today)}%"></div>
      ${marks.join('')}
      <div class="track-now" style="left:${pos(c.today)}%"></div>
      <div class="track-days"><span>1</span><span>${c.dim}</span></div>
    </div>`;
}

function viewHome() {
  const c = compute();
  const pending = [
    ...S.incomes.filter(i => !S.done.incomes[i.id]).map(i => ({ kind: 'incomes', item: i })),
    ...S.bills.filter(b => !S.done.bills[b.id]).map(b => ({ kind: 'bills', item: b }))
  ].sort((a, b) => a.item.day - b.item.day);

  const firstSteps = !S.incomes.length || !S.bills.length || !S.budgets.length;
  const steps = firstSteps ? `
    <section class="section">
      <h2>Pour bien démarrer</h2>
      <div class="panel-box">
        <ol class="steps">
          <li class="${S.incomes.length ? 'ok' : ''}"><span>Ajoute tes revenus</span>${S.incomes.length ? '' : '<button class="link" data-action="add" data-kind="incomes">Ajouter</button>'}</li>
          <li class="${S.bills.length ? 'ok' : ''}"><span>Ajoute tes charges fixes</span>${S.bills.length ? '' : '<button class="link" data-action="add" data-kind="bills">Ajouter</button>'}</li>
          <li class="${S.budgets.length ? 'ok' : ''}"><span>Range le reste dans des budgets</span>${S.budgets.length ? '' : '<button class="link" data-action="add-budget">Créer</button>'}</li>
        </ol>
      </div>
    </section>` : '';

  let status;
  if (c.free <= 0 && !S.incomes.length) status = '';
  else if (c.unallocated > 0.004) status = `<p class="reste-status">${eur(c.unallocated)} à ranger dans tes budgets.</p>`;
  else if (c.unallocated < -0.004) status = `<p class="reste-status over">Tes budgets dépassent ce qui reste de ${eur(-c.unallocated)}.</p>`;
  else status = '<p class="reste-status">Tout ton reste est rangé dans des budgets.</p>';

  return `
  <header class="top">
    <div><h1>${monthTitle()}</h1></div>
    <button class="round" data-action="settings" aria-label="Réglages">${ICONS.gear}</button>
  </header>

  <section class="hero">
    <p class="hero-label">${c.balance < 0 ? 'À découvert aujourd’hui' : 'Sur ton compte aujourd’hui'}</p>
    <p class="hero-amount num${c.balance < 0 ? ' neg' : ''}">${eur(c.balance)}</p>
    ${track(c)}
    <div class="track-legend"><span class="l-in"><i></i>Revenus</span><span class="l-out"><i></i>Charges</span></div>
    <div class="hero-end">
      <span>Prévu en fin de mois</span>
      <strong class="num">${eur(c.endBalance)}</strong>
    </div>
    ${c.budgetLeft > 0 ? `<p class="hero-note">Dont ${eur(c.budgetLeft)} encore dans tes budgets.</p>` : ''}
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

  ${steps}

  ${S.incomes.length ? `
  <section class="section">
    <h2>Ce qu’il te reste</h2>
    <button class="panel-box tile" style="width:100%" data-action="goto" data-tab="budgets">
      <p class="reste-big num">${eur(c.free)}</p>
      <p class="reste-text">par mois, une fois tes charges payées.</p>
      ${allocationBar(c)}
      ${status}
    </button>
  </section>` : ''}

  ${S.incomes.length || S.bills.length ? `
  <section class="section">
    <h2>À venir ce mois-ci</h2>
    ${pending.length
      ? `<ul class="list">${pending.map(p => rowHTML(p.kind, p.item, true)).join('')}</ul>`
      : '<div class="empty"><p style="margin:0">Tout est passé pour ce mois.</p></div>'}
  </section>` : ''}
  `;
}

function allocationBar(c) {
  if (c.free <= 0) return '';
  const parts = S.budgets.map(b => `<span style="width:${Math.min(100, b.montant / c.free * 100)}%;background:${b.color}"></span>`);
  return `<div class="bar">${parts.join('')}</div>`;
}

function rowHTML(kind, item, showMonthDay = false) {
  const isIn = kind === 'incomes';
  const when = S.done[kind][item.id];
  const sub = when
    ? `${isIn ? 'Reçu' : 'Prélevé'} le ${shortDate(when)}`
    : `${isIn ? 'Prévu' : 'Tombe'} le ${item.day} du mois`;
  const mon = new Date().toLocaleDateString('fr-FR', { month: 'short' }).replace('.', '');
  return `
  <li class="row${when ? ' is-done' : ''}">
    <button class="row-main" data-action="edit" data-kind="${kind}" data-id="${item.id}">
      <span class="day"><span><b>${item.day}</b><small>${showMonthDay ? mon : 'du mois'}</small></span></span>
      <span class="row-text"><span class="name">${esc(item.name)}</span><span class="sub">${sub}</span></span>
      <span class="amt num ${isIn ? 'in' : 'out'}">${isIn ? '+' : '−'}${eur(item.montant)}</span>
    </button>
    <button class="tick ${isIn ? 'in' : 'out'}" data-action="toggle" data-kind="${kind}" data-id="${item.id}"
      aria-pressed="${when ? 'true' : 'false'}" aria-label="${esc(item.name)} : ${isIn ? 'reçu' : 'prélevé'}"><span>${ICONS.check}</span></button>
  </li>`;
}

function viewList(kind) {
  const isIn = kind === 'incomes';
  const list = byDay(listOf(kind));
  const total = sum(list);
  const doneSum = sum(list.filter(x => S.done[kind][x.id]));
  const title = isIn ? 'Revenus' : 'Charges';
  const intro = isIn ? 'Ce qui arrive sur ton compte chaque mois.' : 'Ce qui part chaque mois, toujours pareil.';
  const pending = list.filter(x => !S.done[kind][x.id]);
  const passed = list.filter(x => S.done[kind][x.id]);

  return `
  <header class="top">
    <div><h1>${title}</h1><p>${intro}</p></div>
    <button class="round primary" data-action="add" data-kind="${kind}" aria-label="${isIn ? 'Ajouter un revenu' : 'Ajouter une charge'}">${ICONS.plus}</button>
  </header>
  ${list.length ? `
    <div class="summary">
      <div><span>Par mois</span><strong class="num">${eur(total)}</strong></div>
      <div><span>${isIn ? 'Déjà reçu' : 'Déjà prélevé'}</span><strong class="num">${eur(doneSum)}</strong></div>
    </div>
    ${pending.length ? `<p class="list-title">${isIn ? 'Pas encore reçus' : 'Pas encore prélevées'}</p><ul class="list">${pending.map(x => rowHTML(kind, x)).join('')}</ul>` : ''}
    ${passed.length ? `<p class="list-title">${isIn ? 'Reçus ce mois-ci' : 'Prélevées ce mois-ci'}</p><ul class="list">${passed.map(x => rowHTML(kind, x)).join('')}</ul>` : ''}
    <p class="foot">Touche le rond quand c’est passé sur ton compte.</p>
  ` : `
    <div class="empty">
      <p>${isIn ? 'Ajoute ton salaire, une aide ou tout ce qui arrive chaque mois.' : 'Ajoute ton loyer, ton forfait, tes abonnements…'}</p>
      <button class="btn" data-action="add" data-kind="${kind}">${isIn ? 'Ajouter un revenu' : 'Ajouter une charge'}</button>
    </div>`}
  `;
}

function viewBudgets() {
  const c = compute();
  let status;
  if (c.unallocated > 0.004) status = `${eur(c.unallocated)} à ranger`;
  else if (c.unallocated < -0.004) status = `${eur(-c.unallocated)} de trop dans tes budgets`;
  else status = 'Tout est rangé';

  return `
  <header class="top">
    <div><h1>Budgets</h1><p>Range ce qui reste après tes charges.</p></div>
    <button class="round primary" data-action="add-budget" aria-label="Nouveau budget">${ICONS.plus}</button>
  </header>

  <div class="panel-box">
    <p class="reste-text" style="margin:0">Reste après les charges</p>
    <p class="reste-big num">${eur(c.free)}</p>
    ${allocationBar(c)}
    <p class="reste-status${c.unallocated < -0.004 ? ' over' : ''}">${status}</p>
    ${S.budgets.length ? `<div class="legend">${S.budgets.map(b => `<span style="--c:${b.color}"><i></i>${esc(b.name)}</span>`).join('')}</div>` : ''}
  </div>

  <section class="section">
    ${S.budgets.length ? S.budgets.map(b => {
      const spent = spentIn(b.id);
      const left = b.montant - spent;
      const pct = b.montant ? Math.min(100, spent / b.montant * 100) : (spent ? 100 : 0);
      return `
      <button class="budget${left < 0 ? ' over' : ''}" style="--c:${b.color}" data-action="open-budget" data-id="${b.id}">
        <div class="budget-head"><span class="name">${esc(b.name)}</span><span class="left num">${left < 0 ? 'Dépassé de ' + eur(-left) : eur(left)}</span></div>
        <div class="budget-sub">${eur(spent)} dépensés sur ${eur(b.montant)}</div>
        <div class="bar thin"><span style="width:${pct}%"></span></div>
      </button>`;
    }).join('') : `
    <div class="empty">
      <p>Crée des budgets pour ranger ton reste : courses, sorties, épargne, cadeaux… C’est toi qui choisis.</p>
      <button class="btn" data-action="add-budget">Créer un budget</button>
    </div>`}
  </section>`;
}

/* ---------- Feuilles (formulaires du bas) ---------- */

let sheetOpen = false;
let sheetSubmit = null;

function openSheet(html, onSubmit) {
  const wrap = $('#sheet');
  const swap = sheetOpen;
  wrap.innerHTML = `<div class="scrim" data-action="close-sheet"></div>
    <div class="panel" role="dialog" aria-modal="true"><div class="grab"></div>${html}</div>`;
  sheetSubmit = onSubmit || null;
  if (!swap) {
    wrap.hidden = false;
    history.pushState({ sheet: true }, '');
    sheetOpen = true;
    requestAnimationFrame(() => requestAnimationFrame(() => wrap.classList.add('open')));
  }
  const first = wrap.querySelector('input:not([type=radio]):not([type=hidden])');
  if (first && !first.value) setTimeout(() => first.focus(), 280);
}

function closeSheet(fromHistory = false) {
  if (!sheetOpen) return;
  sheetOpen = false;
  const wrap = $('#sheet');
  wrap.classList.remove('open');
  setTimeout(() => { if (!sheetOpen) { wrap.hidden = true; wrap.innerHTML = ''; } }, 260);
  if (!fromHistory) history.back();
}

window.addEventListener('popstate', () => { if (sheetOpen) closeSheet(true); });

function showError(form, message) {
  const p = form.querySelector('.err');
  p.textContent = message;
  p.hidden = false;
}

function itemSheet(kind, item) {
  const isIn = kind === 'incomes';
  const when = item && S.done[kind][item.id];
  const title = item ? (isIn ? 'Modifier le revenu' : 'Modifier la charge') : (isIn ? 'Nouveau revenu' : 'Nouvelle charge');
  openSheet(`
    <h2>${title}</h2>
    <form data-form="sheet" novalidate>
      <label class="field"><span>Nom</span>
        <input name="name" maxlength="40" autocomplete="off" value="${item ? esc(item.name) : ''}" placeholder="${isIn ? 'Salaire' : 'Loyer'}"></label>
      <div class="field-row">
        <label class="field"><span>Montant par mois</span>
          <input name="montant" inputmode="decimal" autocomplete="off" value="${item ? String(item.montant).replace('.', ',') : ''}" placeholder="0,00"></label>
        <label class="field"><span>Le combien ?</span>
          <input name="day" type="number" inputmode="numeric" min="1" max="31" value="${item ? item.day : ''}" placeholder="5"></label>
      </div>
      ${when ? `<label class="field"><span>${isIn ? 'Reçu le' : 'Prélevé le'}</span><input name="when" type="date" value="${when}"></label>` : ''}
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
    if (item) {
      Object.assign(item, { name, montant, day });
      const w = data.get('when');
      if (when && w) S.done[kind][item.id] = w;
    } else {
      listOf(kind).push({ id: uid(), name, montant, day });
    }
    save(); render();
    toast(item ? 'Modifié' : (isIn ? 'Revenu ajouté' : 'Charge ajoutée'));
    return true;
  });
}

function budgetEditSheet(budget) {
  const color = budget ? budget.color : COLORS[S.budgets.length % COLORS.length];
  const c = compute();
  openSheet(`
    <h2>${budget ? 'Modifier le budget' : 'Nouveau budget'}</h2>
    ${!budget && c.unallocated > 0.004 ? `<p class="muted">Il te reste ${eur(c.unallocated)} à ranger.</p>` : ''}
    <form data-form="sheet" novalidate>
      <label class="field"><span>Nom</span>
        <input name="name" maxlength="30" autocomplete="off" value="${budget ? esc(budget.name) : ''}" placeholder="Courses"></label>
      <label class="field"><span>Montant par mois</span>
        <input name="montant" inputmode="decimal" autocomplete="off" value="${budget ? String(budget.montant).replace('.', ',') : ''}" placeholder="0,00"></label>
      <div class="field"><span>Couleur</span></div>
      <div class="swatches" role="radiogroup" aria-label="Couleur">
        ${COLORS.map((col, i) => `<label><input type="radio" name="color" value="${col}" ${col === color ? 'checked' : ''} aria-label="Couleur ${i + 1}"><span style="--c:${col}"></span></label>`).join('')}
      </div>
      <p class="err" hidden></p>
      <button class="btn block" type="submit">${budget ? 'Enregistrer' : 'Créer le budget'}</button>
      ${budget ? `<button class="btn block danger" type="button" data-action="delete-budget" data-id="${budget.id}">Supprimer le budget</button>` : ''}
    </form>`,
  (data, form) => {
    const name = data.get('name').trim();
    const montant = parseAmount(data.get('montant'));
    if (!name) return showError(form, 'Donne-lui un nom.');
    if (montant === null) return showError(form, 'Écris un montant, par exemple 200.');
    const col = data.get('color') || color;
    if (budget) Object.assign(budget, { name, montant, color: col });
    else S.budgets.push({ id: uid(), name, montant, color: col });
    save(); render();
    toast(budget ? 'Budget modifié' : 'Budget créé');
    return true;
  });
}

function budgetSheet(budget) {
  const spent = spentIn(budget.id);
  const left = budget.montant - spent;
  const items = S.expenses.filter(e => e.budgetId === budget.id).sort((a, b) => b.date.localeCompare(a.date));
  openSheet(`
    <h2 style="display:flex;align-items:center;gap:10px"><span style="width:14px;height:14px;border-radius:50%;background:${budget.color};flex:none"></span>${esc(budget.name)}</h2>
    <div class="stats">
      <div><span>Prévu</span><strong class="num">${eur(budget.montant)}</strong></div>
      <div><span>Dépensé</span><strong class="num">${eur(spent)}</strong></div>
      <div><span>Reste</span><strong class="num" style="${left < 0 ? 'color:var(--danger)' : ''}">${eur(left)}</strong></div>
    </div>
    <form data-form="sheet" novalidate>
      <div class="field-row">
        <label class="field"><span>Dépense</span><input name="montant" inputmode="decimal" autocomplete="off" placeholder="0,00"></label>
        <label class="field"><span>Pour quoi ?</span><input name="note" maxlength="40" autocomplete="off" placeholder="Facultatif"></label>
      </div>
      <p class="err" hidden></p>
      <button class="btn block" type="submit">Ajouter la dépense</button>
    </form>
    ${items.length ? `<h3>Ce mois-ci</h3><ul class="mini-list">${items.map(e => `
      <li><span class="grow"><strong class="num">${eur(e.montant)}</strong><small>${e.note ? esc(e.note) + ', ' : ''}${shortDate(e.date)}</small></span>
      <button class="x" data-action="delete-expense" data-id="${e.id}" data-budget="${budget.id}" aria-label="Supprimer cette dépense">×</button></li>`).join('')}</ul>` : ''}
    <button class="btn block soft" style="margin-top:18px" data-action="edit-budget" data-id="${budget.id}">Modifier le budget</button>`,
  (data, form) => {
    const montant = parseAmount(data.get('montant'));
    if (montant === null || montant === 0) return showError(form, 'Écris un montant, par exemple 23,50.');
    S.expenses.push({ id: uid(), budgetId: budget.id, montant, note: data.get('note').trim(), date: todayISO() });
    save(); render();
    buzz();
    budgetSheet(budget); // reste ouvert pour en ajouter d'autres
    toast('Dépense ajoutée');
    return 'keep';
  });
}

function settingsSheet() {
  const c = compute();
  openSheet(`
    <h2>Réglages</h2>
    <form data-form="sheet" novalidate>
      ${balanceField('Solde de ton compte aujourd’hui', String(Math.round(c.balance * 100) / 100).replace('.', ','))}
      <p class="err" hidden></p>
      <button class="btn block" type="submit">Corriger le solde</button>
    </form>
    <h3>Sauvegarde</h3>
    <p class="muted" style="margin:0 0 12px">Tes données sont gardées sur ce téléphone. Exporte-les de temps en temps pour les garder en lieu sûr.</p>
    <button class="btn block soft" data-action="export">Exporter mes données</button>
    <button class="btn block soft" data-action="import">Importer une sauvegarde</button>
    <h3>Tout recommencer</h3>
    <button class="btn block danger" data-action="reset">Effacer toutes mes données</button>
    <p class="foot">Poche, version 1.0</p>`,
  (data, form) => {
    const n = parseAmount(data.get('balance'), { allowNegative: true });
    if (n === null) return showError(form, 'Écris un montant, par exemple 1250,40 ou -30.');
    S.startBalance += n - c.balance;
    save(); render();
    toast('Solde corrigé');
    return true;
  });
}

/* ---------- Actions ---------- */

const ACTIONS = {
  tab(el) {
    tab = { accueil: 'home', revenus: 'incomes', charges: 'bills', budgets: 'budgets' }[el.dataset.tab];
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
    const wasDone = !!S.done[kind][id];
    if (wasDone) delete S.done[kind][id]; else S.done[kind][id] = todayISO();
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
    if (kind === 'incomes') S.incomes = S.incomes.filter(x => x.id !== id);
    else S.bills = S.bills.filter(x => x.id !== id);
    delete S.done[kind][id];
    save(); closeSheet(); render();
    toast('Supprimé');
  },
  'add-budget': () => budgetEditSheet(),
  'open-budget': el => budgetSheet(S.budgets.find(b => b.id === el.dataset.id)),
  'edit-budget': el => budgetEditSheet(S.budgets.find(b => b.id === el.dataset.id)),
  'delete-budget'(el) {
    if (!armed(el, 'Confirmer la suppression')) return;
    // Les dépenses déjà faites restent comptées dans le solde.
    S.budgets = S.budgets.filter(b => b.id !== el.dataset.id);
    save(); closeSheet(); render();
    toast('Budget supprimé');
  },
  'delete-expense'(el) {
    S.expenses = S.expenses.filter(e => e.id !== el.dataset.id);
    save(); render();
    const b = S.budgets.find(x => x.id === el.dataset.budget);
    if (b) budgetSheet(b);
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
    save(); closeSheet(); tab = 'home'; render();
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

document.addEventListener('submit', e => {
  const form = e.target;
  e.preventDefault();
  if (form.dataset.form === 'setup') {
    const n = parseAmount(new FormData(form).get('balance'), { allowNegative: true });
    if (n === null) return showError(form, 'Écris un montant, par exemple 850 ou 1250,40.');
    S.startBalance = n;
    S.setupDone = true;
    S.month = monthKey(new Date());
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
    if (!data || data.version !== 1 || !Array.isArray(data.incomes) || !Array.isArray(data.bills) || !Array.isArray(data.budgets)) {
      throw new Error('format');
    }
    S = Object.assign(emptyState(), data);
    save();
    rollMonth();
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
  toastTimer = setTimeout(() => t.classList.remove('show'), 2200);
}

/* Au retour dans l'app (le lendemain, le mois suivant), tout se remet à jour. */
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') {
    if (rollMonth()) toast('Nouveau mois : les coches sont remises à zéro.');
    if (!sheetOpen) render();
  }
});

if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost' || location.hostname === '127.0.0.1')) {
  navigator.serviceWorker.register('sw.js').catch(() => {});
}

if (rollMonth()) setTimeout(() => toast('Nouveau mois : les coches sont remises à zéro.'), 400);
render();
