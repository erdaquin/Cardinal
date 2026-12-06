'use strict';

function decodeBase64Url(value) {
  const base64 = value.replace(/-/g, '+').replace(/_/g, '/')
    + '='.repeat((4 - value.length % 4) % 4);
  const binary = atob(base64);
  const bytes = Uint8Array.from(binary, character => character.charCodeAt(0));
  return new TextDecoder().decode(bytes);
}

function money(cents) {
  return new Intl.NumberFormat('en-US', {style: 'currency', currency: 'USD'})
    .format((Number(cents) || 0) / 100);
}

function dateName(compact) {
  const value = String(compact || '');
  if (!/^\d{8}$/.test(value)) return value;
  return `${value.slice(4, 6)}/${value.slice(6, 8)}/${value.slice(0, 4)}`;
}

function colorFor(value) {
  return typeof value === 'string' && /^#[\da-f]{3,8}$/i.test(value) ? value : '#777';
}

function appendText(parent, tagName, className, text) {
  const element = document.createElement(tagName);
  if (className) element.className = className;
  element.textContent = text;
  parent.append(element);
  return element;
}

function render(payload, scannedAt) {
  const [spent, income, count, categoryCount, expected, budgeted, remaining] = payload.s;
  const categories = payload.c || [];
  const transactions = payload.t || [];
  const budgets = payload.b || [];

  document.getElementById('scannedAt').textContent = new Date(scannedAt).toLocaleString('en-US', {
    year: 'numeric',
    month: 'long',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    second: '2-digit',
    timeZoneName: 'short'
  });

  for (const [id, value] of Object.entries({
    spent,
    income,
    count,
    categoryCount,
    expected,
    budgeted,
    remaining
  })) {
    document.getElementById(id).textContent = id === 'count' || id === 'categoryCount'
      ? String(value)
      : money(value);
  }
  document.getElementById('transactionCount').textContent = String(transactions.length);
  document.getElementById('pieTotal').textContent = money(spent);

  const total = Math.max(1, categories.reduce((sum, category) => sum + (Number(category[1]) || 0), 0));
  let angle = 0;
  const stops = categories.map(category => {
    const start = angle;
    angle += (Number(category[1]) || 0) / total * 360;
    return `${colorFor(category[2])} ${start.toFixed(2)}deg ${angle.toFixed(2)}deg`;
  });
  document.getElementById('expensePie').style.background = stops.length
    ? `conic-gradient(${stops.join(', ')})`
    : '#ddd';

  const legend = document.getElementById('categoryLegend');
  for (const category of categories) {
    const row = document.createElement('div');
    row.className = 'legend-row';
    const swatch = document.createElement('i');
    swatch.style.backgroundColor = colorFor(category[2]);
    row.append(swatch);
    appendText(row, 'span', '', String(category[0] ?? ''));
    appendText(row, 'b', '', money(category[1]));
    legend.append(row);
  }

  const budgetList = document.getElementById('budgetList');
  if (budgets.length === 0) {
    appendText(budgetList, 'p', 'empty', 'No category budgets were included.');
  } else {
    for (const budget of budgets) {
      const [name, budgetAmount, usedAmount] = budget;
      const percent = budgetAmount > 0 ? Math.round(usedAmount / budgetAmount * 100) : 0;
      const row = document.createElement('div');
      row.className = 'budget-row';
      const details = document.createElement('div');
      appendText(details, 'b', '', String(name ?? ''));
      appendText(details, 'span', '', `${money(usedAmount)} / ${money(budgetAmount)}`);
      row.append(details);
      const bar = document.createElement('div');
      bar.className = 'bar';
      const fill = document.createElement('i');
      fill.style.width = `${Math.min(100, percent)}%`;
      if (percent > 100) fill.className = 'over';
      bar.append(fill);
      row.append(bar);
      appendText(row, 'small', '', `${percent}%`);
      budgetList.append(row);
    }
  }

  const transactionBody = document.getElementById('transactions');
  if (transactions.length === 0) {
    const row = document.createElement('tr');
    const empty = appendText(row, 'td', 'empty', 'No transactions were included.');
    empty.colSpan = 4;
    transactionBody.append(row);
  } else {
    for (const transaction of transactions) {
      const row = document.createElement('tr');
      const categoryName = categories[transaction[2]]?.[0] || 'Uncategorized';
      for (const value of [
        dateName(transaction[0]),
        String(transaction[1] ?? ''),
        String(categoryName),
        money(transaction[3])
      ]) {
        appendText(row, 'td', '', value);
      }
      transactionBody.append(row);
    }
  }
}

const SAVED_SCAN_KEY = 'cardinalOtg.savedScan.v1';

function isSupportedPayload(payload) {
  const rowsHaveLength = (rows, length) => rows === undefined
    || (Array.isArray(rows) && rows.every(row => Array.isArray(row) && row.length >= length));
  return payload?.v === 1
    && Array.isArray(payload.s)
    && payload.s.length >= 7
    && rowsHaveLength(payload.c, 3)
    && rowsHaveLength(payload.b, 3)
    && rowsHaveLength(payload.t, 4);
}

try {
  const params = new URLSearchParams(window.location.search);
  const encoded = params.get('data');
  let payload;
  let scannedAt;
  if (encoded) {
    payload = JSON.parse(decodeBase64Url(encoded));
    if (!isSupportedPayload(payload)) {
      throw new Error('This Cardinal OTG payload is not supported.');
    }
    scannedAt = params.get('scannedAt') || new Date().toISOString();
    localStorage.setItem(SAVED_SCAN_KEY, JSON.stringify({payload, scannedAt}));
  } else {
    const savedScan = localStorage.getItem(SAVED_SCAN_KEY);
    if (!savedScan) {
      throw new Error('No saved Cardinal OTG overview is available. Scan a Cardinal QR code to save one on this device.');
    }
    const saved = JSON.parse(savedScan);
    if (!saved || !isSupportedPayload(saved.payload) || typeof saved.scannedAt !== 'string') {
      throw new Error('Saved Cardinal OTG data is invalid. Scan a new Cardinal QR code to replace it.');
    }
    payload = saved.payload;
    scannedAt = saved.scannedAt;
  }
  render(payload, scannedAt);
} catch (error) {
  const message = document.getElementById('errorMessage');
  message.textContent = error.message || 'The Cardinal OTG data could not be displayed.';
  message.classList.remove('hidden');
}
