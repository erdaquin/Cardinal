
'use strict';
// DOM, storage, and application state
const $ = id => document.getElementById(id);
const STORAGE_KEY = 'transactionVisualizer.months.v1';
const RULES_KEY = 'transactionVisualizer.merchantRules.v1';
const CATEGORIES_KEY = 'transactionVisualizer.categories.v1';
const BUDGETS_KEY = 'transactionVisualizer.budgets.v1';
const BUG_REPORTS_KEY = 'transactionVisualizer.bugReports.v1';
const EXPECTED_INCOME_KEY = 'transactionVisualizer.expectedIncome.v1';
const MAGIC_INCOME = 'Income';
const state = { rows: [], allRows: [], groups: [], slices: [], selected: null, hovered: null, month: null, headers: [], columns: null };
const dataCache = { store:null, rules:null, categories:null, budgets:null, bugReports:null, expectedIncome:null };
function cloneData(value){ return globalThis.structuredClone ? structuredClone(value) : JSON.parse(JSON.stringify(value)); }
function readCachedJSON(key,cacheName,fallback,validator){
  if(dataCache[cacheName]!==null)return cloneData(dataCache[cacheName]);
  try{const value=JSON.parse(localStorage.getItem(key));dataCache[cacheName]=validator(value)?value:fallback;}catch{dataCache[cacheName]=fallback;}
  return cloneData(dataCache[cacheName]);
}
function writeCachedJSON(key,cacheName,value){dataCache[cacheName]=cloneData(value);localStorage.setItem(key,JSON.stringify(value));}
function invalidateCategoryCache(){dataCache.categories=null;}
const colors = ['#1689d8','#f05a9d','#24b85a','#f0bc18','#8a67d5','#ef5b4c','#34b9ad','#547aa5','#f28b35','#777b88','#11a8ce','#b46b2d','#517fca','#c04478','#65a84a','#ff704d'];
const monthlyChartState={bars:[],segments:[],data:[],hoveredCategory:null};
let homeRangeMode='last12';

// CSV parsing and value normalization
function parseCSV(text) {
  const rows = []; let row = [], field = '', quoted = false;
  text = String(text || '').replace(/^\uFEFF/, '');
  for (let i=0; i<text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"' && text[i+1] === '"') { field += '"'; i++; }
      else if (ch === '"') quoted = false;
      else field += ch;
    } else {
      if (ch === '"') quoted = true;
      else if (ch === ',') { row.push(field); field = ''; }
      else if (ch === '\n') { row.push(field); if (row.some(v => v.trim() !== '')) rows.push(row); row=[]; field=''; }
      else if (ch !== '\r') field += ch;
    }
  }
  row.push(field); if (row.some(v => v.trim() !== '')) rows.push(row);
  if (quoted) throw new Error('The CSV contains an unclosed quotation mark.');
  return rows;
}
function normalize(s) { return String(s || '').trim().toLowerCase().replace(/[^a-z0-9]/g,''); }
function findColumn(headers, choices) { const n=headers.map(normalize); for(const c of choices){ const i=n.indexOf(normalize(c)); if(i>=0)return i; } return -1; }
function money(n) { return new Intl.NumberFormat(undefined,{style:'currency',currency:'USD'}).format(n); }
function cleanAmount(v) { const s=String(v||'').trim(); const neg=/^\(.*\)$/.test(s); const n=Number(s.replace(/[$,()\s]/g,'')); return Number.isFinite(n) ? (neg?-Math.abs(n):n) : NaN; }
function esc(v) { return String(v??'').replace(/[&<>"']/g, c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c])); }

function normalizeRuleText(s) { return String(s || '').toUpperCase().replace(/[^A-Z0-9]+/g,' ').trim(); }
// Merchant rule persistence and matching
function readRules(){return readCachedJSON(RULES_KEY,'rules',[],Array.isArray);}
function writeRules(rules){writeCachedJSON(RULES_KEY,'rules',rules);invalidateCategoryCache();}
// Global category definitions, colors, and chart patterns
function defaultCategoryColor(name,index=0) {
  if(normalize(name)==='income') return '#202020';
  if(normalize(name)==='uncategorized') return '#777b88';
  let hash=0; for(const ch of String(name)) hash=((hash<<5)-hash)+ch.charCodeAt(0);
  return colors[Math.abs(hash+index)%colors.length];
}
function readCategories() {
  if(dataCache.categories!==null)return cloneData(dataCache.categories);
  let list=[];
  try { const value=JSON.parse(localStorage.getItem(CATEGORIES_KEY)); if(Array.isArray(value)) list=value; } catch {}
  const names=new Set(list.map(item=>String(item?.name||'').trim()).filter(Boolean));
  const store=readStore();
  for(const record of Object.values(store)){
    const ci=findColumn(record.headers||[],['Category','Categories']);
    if(ci>=0) for(const row of record.rows||[]) { const name=String(row[ci]||'').trim(); if(name) names.add(name); }
  }
  for(const rule of readRules()) if(rule.category) names.add(String(rule.category).trim());
  names.add('Uncategorized'); names.add(MAGIC_INCOME);
  const byName=new Map(list.filter(item=>item&&item.name).map(item=>[normalize(item.name),item]));
  const result=[...names].map((name,index)=>{
    const old=byName.get(normalize(name))||{};
    return {name,color:/^#[0-9a-f]{6}$/i.test(old.color||'')?old.color:defaultCategoryColor(name,index),pattern:['solid','stripes','dots'].includes(old.pattern)?old.pattern:'solid'};
  }).sort((a,b)=>a.name.localeCompare(b.name));
  dataCache.categories=cloneData(result);
  return result;
}
function writeCategories(categories) {
  const clean=[]; const seen=new Set();
  for(const item of categories||[]){
    const name=String(item?.name||'').trim(),key=normalize(name); if(!name||seen.has(key))continue; seen.add(key);
    clean.push({name,color:/^#[0-9a-f]{6}$/i.test(item.color||'')?item.color:defaultCategoryColor(name,clean.length),pattern:['solid','stripes','dots'].includes(item.pattern)?item.pattern:'solid'});
  }
  if(!seen.has(normalize('Uncategorized'))) clean.push({name:'Uncategorized',color:defaultCategoryColor('Uncategorized'),pattern:'solid'});
  if(!seen.has(normalize(MAGIC_INCOME))) clean.push({name:MAGIC_INCOME,color:defaultCategoryColor(MAGIC_INCOME),pattern:'solid'});
  writeCachedJSON(CATEGORIES_KEY,'categories',clean);
}
function ensureCategory(name) {
  name=String(name||'').trim(); if(!name)return;
  const categories=readCategories();
  if(!categories.some(item=>normalize(item.name)===normalize(name))){categories.push({name,color:defaultCategoryColor(name,categories.length),pattern:'solid'});writeCategories(categories);}
}
function categoryDefinition(name) { return readCategories().find(item=>normalize(item.name)===normalize(name))||{name,color:defaultCategoryColor(name),pattern:'solid'}; }
function swatchStyle(def) {
  const color=def.color||'#777b88';
  // Thin, evenly spaced white lines at the same angle as the reference image.
  if(def.pattern==='stripes') return `--swatch-color:${color};--swatch-image:repeating-linear-gradient(135deg,transparent 0 5px,rgba(255,255,255,.98) 5px 6.5px,transparent 6.5px 9px);--swatch-size:auto`;
  // Small, dense white dots with a regular grid.
  if(def.pattern==='dots') return `--swatch-color:${color};--swatch-image:radial-gradient(circle,rgba(255,255,255,.98) 0 0.85px,transparent 1px);--swatch-size:6px 6px`;
  return `--swatch-color:${color}`;
}
function canvasCategoryStyle(ctx,name) {
  const def=categoryDefinition(name),color=def.color||'#777b88';
  if(def.pattern==='solid')return color;

  const tile=document.createElement('canvas');
  const p=tile.getContext('2d');

  if(def.pattern==='stripes'){
    // A small tile keeps the lines narrow, straight, and closely spaced.
    tile.width=9;tile.height=9;
    p.fillStyle=color;p.fillRect(0,0,9,9);
    p.strokeStyle='rgba(255,255,255,.98)';p.lineWidth=1.5;
    p.beginPath();
    p.moveTo(-4.5,9);p.lineTo(9,-4.5);
    p.moveTo(4.5,13.5);p.lineTo(13.5,4.5);
    p.stroke();
  }

  if(def.pattern==='dots'){
    // One small dot per tile produces the dense, regular dot field in the reference.
    tile.width=6;tile.height=6;
    p.fillStyle=color;p.fillRect(0,0,6,6);
    p.fillStyle='rgba(255,255,255,.98)';
    p.beginPath();p.arc(3,3,.85,0,Math.PI*2);p.fill();
  }

  return ctx.createPattern(tile,'repeat')||color;
}

function compileRules(rules=readRules()){
  return rules.map(rule=>({...rule,normalizedKeyword:normalizeRuleText(rule.keyword)}))
    .filter(rule=>rule.normalizedKeyword)
    .sort((a,b)=>b.normalizedKeyword.length-a.normalizedKeyword.length);
}
function ruleFor(description,compiledRules=compileRules()) {
  const text=normalizeRuleText(description);
  return compiledRules.find(rule=>text.includes(rule.normalizedKeyword))||null;
}
function categoryList() { return readCategories().map(item=>item.name); }
// Merchant rule user interface
function renderRuleFilter() {
  const current=$('ruleCategoryFilter').value;
  const categories=[...new Set(readRules().map(r=>r.category))].sort((a,b)=>a.localeCompare(b));
  $('ruleCategoryFilter').innerHTML='<option value="">All categories</option>'+categories.map(c=>`<option value="${esc(c)}">${esc(c)}</option>`).join('');
  if(categories.includes(current)) $('ruleCategoryFilter').value=current;
}
function renderRules() {
  renderRuleFilter();
  const filter=$('ruleCategoryFilter').value;
  const rules=readRules().map((r,index)=>({...r,index})).filter(r=>!filter||r.category===filter).sort((a,b)=>a.keyword.localeCompare(b.keyword));
  const cats=[...new Set([...readRules().map(r=>r.category),...categoryList()])].sort((a,b)=>a.localeCompare(b));
  $('ruleList').innerHTML=rules.length?rules.map(r=>`<div class="rule-row" data-rule-row="${r.index}"><input aria-label="Merchant keyword" value="${esc(r.keyword)}"><select aria-label="Rule category">${[r.category,...cats.filter(c=>c!==r.category)].map(c=>`<option>${esc(c)}</option>`).join('')}</select><span><button type="button" data-save-rule="${r.index}">Save</button> <button type="button" data-delete-rule="${r.index}">Delete</button></span></div>`).join(''):'<div class="empty">No merchant rules match this filter.</div>';
  $('ruleList').querySelectorAll('[data-save-rule]').forEach(b=>b.addEventListener('click',()=>{
    const row=b.closest('[data-rule-row]'), rules=readRules(), i=Number(b.dataset.saveRule);
    const keyword=normalizeRuleText(row.querySelector('input').value), category=row.querySelector('select').value.trim();
    if(!keyword||!category){alert('Enter a merchant keyword and category.');return;}
    if(rules.some((r,j)=>j!==i&&normalizeRuleText(r.keyword)===keyword)){alert('A rule with this keyword already exists.');return;}
    rules[i]={keyword,category}; writeRules(rules); renderRules(); if(state.month)reloadMonthPreservingView();
  }));
  $('ruleList').querySelectorAll('[data-delete-rule]').forEach(b=>b.addEventListener('click',()=>{
    const rules=readRules(); rules.splice(Number(b.dataset.deleteRule),1); writeRules(rules); renderRules(); if(state.month)reloadMonthPreservingView();
  }));
}
function addRule(keyword,category) {
  keyword=normalizeRuleText(keyword); category=String(category||'').trim();
  if(!keyword||!category) throw new Error('Enter a merchant keyword and a category.');
  const rules=readRules(); const existing=rules.find(r=>normalizeRuleText(r.keyword)===keyword);
  if(existing) existing.category=category; else rules.push({keyword,category});
  ensureCategory(category); writeRules(rules); renderRules();
}

// Category changes and selected-view preservation
function currentViewName() { return state.selected===null?null:state.groups[state.selected]?.name||null; }
function reloadMonthPreservingView(preferredCategory=currentViewName(), scrollTop=$('tableWrap').scrollTop) {
  loadMonth(state.month);
  if(preferredCategory){
    const i=state.groups.findIndex(g=>g.name===preferredCategory);
    if(i>=0){state.selected=i;showTransactions(state.groups[i]);updateLegendState();draw();}
  }
  requestAnimationFrame(()=>$('tableWrap').scrollTop=scrollTop);
}
function allCategoryNames() { return categoryList(); }
function replaceCategoryEverywhere(from,to) {
  if(!from||!to||from===to)return;
  const store=readStore();
  for(const record of Object.values(store)){
    const ci=findColumn(record.headers||[],['Category','Categories']);
    if(ci>=0) for(const row of record.rows||[]) if(String(row[ci]||'').trim()===from) row[ci]=to;
  }
  writeStore(store);
  const rules=readRules(); for(const rule of rules) if(rule.category===from) rule.category=to; writeRules(rules);
  const categories=readCategories(),fromDef=categories.find(item=>item.name===from),toDef=categories.find(item=>item.name===to);
  const next=categories.filter(item=>item.name!==from); if(!toDef)next.push({...fromDef,name:to}); writeCategories(next);
}
function renderCategories() {
  const categories=allCategoryNames();
  const definitions=readCategories();
  $('categoryList').innerHTML=categories.map(c=>{const def=definitions.find(item=>item.name===c)||categoryDefinition(c),locked=['uncategorized','income'].includes(normalize(c));return `<div class="category-row"><strong>${esc(c)}${normalize(c)==='income'?'<span class="auto-badge">MAGIC</span>':''}</strong><input class="category-color" type="color" aria-label="Color for ${esc(c)}" value="${esc(def.color)}" data-category-color="${esc(c)}"><select class="category-pattern" aria-label="Pattern for ${esc(c)}" data-category-pattern="${esc(c)}"><option value="solid" ${def.pattern==='solid'?'selected':''}>Solid</option><option value="stripes" ${def.pattern==='stripes'?'selected':''}>Stripes</option><option value="dots" ${def.pattern==='dots'?'selected':''}>Polka dots</option></select><button type="button" data-rename="${esc(c)}" ${locked?'disabled':''}>Rename</button><button type="button" data-merge="${esc(c)}" ${locked?'disabled':''}>Merge</button><button type="button" data-delete-category="${esc(c)}" ${locked?'disabled':''}>Delete</button></div>`;}).join('');
  $('categoryList').querySelectorAll('[data-category-color],[data-category-pattern]').forEach(control=>control.addEventListener('change',()=>{
    const name=control.dataset.categoryColor||control.dataset.categoryPattern,definitions=readCategories(),def=definitions.find(item=>item.name===name);if(!def)return;
    if(control.dataset.categoryColor)def.color=control.value;else def.pattern=control.value;writeCategories(definitions);if(state.month)reloadMonthPreservingView();renderMonthlyChart();renderCategories();
  }));
  $('categoryList').querySelectorAll('[data-rename]').forEach(b=>b.addEventListener('click',()=>{
    const from=b.dataset.rename, to=(prompt('New category name:',from)||'').trim(); if(!to||to===from)return;
    if(allCategoryNames().includes(to)){alert('That category already exists. Use Merge instead.');return;}
    replaceCategoryEverywhere(from,to); renderCategories(); if(state.month)reloadMonthPreservingView(to);
  }));
  $('categoryList').querySelectorAll('[data-merge]').forEach(b=>b.addEventListener('click',()=>{
    const from=b.dataset.merge, targets=categories.filter(c=>c!==from); if(!targets.length){alert('There is no other category to merge into.');return;}
    const to=prompt(`Merge "${from}" into one of these categories:\n\n${targets.join('\n')}`,'Uncategorized');
    if(!targets.includes(to)){if(to!==null)alert('Enter an existing category exactly as shown.');return;}
    replaceCategoryEverywhere(from,to); renderCategories(); if(state.month)reloadMonthPreservingView(to);
  }));
  $('categoryList').querySelectorAll('[data-delete-category]').forEach(b=>b.addEventListener('click',()=>{
    const from=b.dataset.deleteCategory, targets=categories.filter(c=>c!==from), fallback=targets.includes('Uncategorized')?'Uncategorized':targets[0];
    const to=prompt(`Move transactions and rules from "${from}" to which category?\n\n${targets.join('\n')}`,fallback);
    if(!targets.includes(to)){if(to!==null)alert('Enter an existing category exactly as shown.');return;}
    replaceCategoryEverywhere(from,to); renderCategories(); if(state.month)reloadMonthPreservingView(to);
  }));
}
function setRowCategory(row, category, remember) {
  const store=readStore(), record=store[state.month]; if(!record)return;
  const raw=record.rows[row.storeIndex]; if(!raw)return;
  category=String(category||'').trim()||'Uncategorized'; ensureCategory(category);
  raw[state.columns.category]=category; writeStore(store);
  const view=currentViewName(), scrollTop=$('tableWrap').scrollTop;
  if(remember && row.description) addRule(row.description,category);
  reloadMonthPreservingView(view, scrollTop);
}
// Stored month persistence and import merging
function readStore(){return readCachedJSON(STORAGE_KEY,'store',{},value=>value&&typeof value==='object'&&!Array.isArray(value));}
function writeStore(store){writeCachedJSON(STORAGE_KEY,'store',store);invalidateCategoryCache();}
function monthLabel(key) { const [y,m]=key.split('-').map(Number); return new Intl.DateTimeFormat(undefined,{month:'long',year:'numeric'}).format(new Date(y,m-1,1)); }
function parseTransactionDate(value) {
  const s=String(value||'').trim();
  if(!s)return null;
  const valid=(year,month,day)=>{
    year=Number(year);month=Number(month);day=Number(day);
    if(year<100)year+=year>=70?1900:2000;
    const d=new Date(year,month-1,day);
    if(d.getFullYear()!==year||d.getMonth()!==month-1||d.getDate()!==day)return null;
    return {year,month,day,key:`${year}-${String(month).padStart(2,'0')}-${String(day).padStart(2,'0')}`};
  };
  let m=s.match(/^(\d{4})[-\/](\d{1,2})[-\/](\d{1,2})(?:[ T].*)?$/);
  if(m)return valid(m[1],m[2],m[3]);
  m=s.match(/^(\d{1,2})[-\/](\d{1,2})[-\/](\d{2}|\d{4})(?:[ T].*)?$/);
  if(m)return valid(m[3],m[1],m[2]);
  return null;
}
function parseMonth(value) {
  const date=parseTransactionDate(value);
  return date?`${date.year}-${String(date.month).padStart(2,'0')}`:null;
}
function refreshMonthMenu(preferred) {
  const store=readStore(), keys=Object.keys(store).sort().reverse();
  $('monthSelect').innerHTML=keys.length?keys.map(k=>`<option value="${k}">${esc(monthLabel(k))}</option>`).join(''):'<option value="">No stored months</option>';
  if(preferred && store[preferred]) $('monthSelect').value=preferred;
  $('deleteMonthButton').disabled=!keys.length;
}
function transactionFingerprint(headers,row) {
  const categoryCol=findColumn(headers,['Category','Categories']);
  return headers.map((header,index)=>index===categoryCol?null:`${normalize(header)}=${String(row[index]??'').trim().replace(/\s+/g,' ').toLowerCase()}`).filter(Boolean).sort().join('|');
}
function mergeMonthRecord(record,incomingHeaders,incomingRows) {
  if(!record || !Array.isArray(record.headers) || !Array.isArray(record.rows)) {
    const seen=new Set(),rows=[];
    for(const source of incomingRows){const row=incomingHeaders.map((_,i)=>source[i]??''),key=transactionFingerprint(incomingHeaders,row);if(!seen.has(key)){seen.add(key);rows.push(row);}}
    return {headers:[...incomingHeaders],rows,added:rows.length,duplicates:incomingRows.length-rows.length};
  }
  const headers=[...record.headers];
  for(const header of incomingHeaders)if(findColumn(headers,[header])<0)headers.push(header);
  const align=(sourceHeaders,row)=>headers.map(header=>{const i=findColumn(sourceHeaders,[header]);return i>=0?(row[i]??''):'';});
  const rows=record.rows.map(row=>align(record.headers,row)),seen=new Set(rows.map(row=>transactionFingerprint(headers,row)));
  let added=0,duplicates=0;
  for(const source of incomingRows){const row=align(incomingHeaders,source),key=transactionFingerprint(headers,row);if(seen.has(key)){duplicates++;continue;}seen.add(key);rows.push(row);added++;}
  return {headers,rows,added,duplicates};
}
function buildImportBatch(text) {
  const matrix=parseCSV(text);
  if(matrix.length<2) throw new Error('Add a header row and at least one transaction row.');
  const headers=matrix[0].map(x=>x.trim());
  const dateCol=findColumn(headers,['Processed Date','Date','Transaction Date','Posted Date']);
  if(dateCol<0) throw new Error('A date column is required so transactions can be stored by month.');
  const byMonth=new Map(); let invalidDates=0;
  for(const original of matrix.slice(1)){
    const row=[...original]; while(row.length<headers.length)row.push('');
    const parsedDate=parseTransactionDate(row[dateCol]); if(!parsedDate){invalidDates++;continue;}
    row[dateCol]=parsedDate.key;
    const month=`${parsedDate.year}-${String(parsedDate.month).padStart(2,'0')}`;
    if(!byMonth.has(month))byMonth.set(month,[]); byMonth.get(month).push(row);
  }
  if(!byMonth.size) throw new Error('No valid transaction dates were found.');
  return {headers,byMonth,invalidDates};
}
function renderManualTransactionCategories(preferred){const select=$('manualTransactionCategory');if(!select)return;const categories=categoryList();select.innerHTML=categories.map(category=>`<option value="${esc(category)}">${esc(category)}</option>`).join('');const choice=categories.includes(preferred)?preferred:(categories.includes('Uncategorized')?'Uncategorized':categories[0]);if(choice)select.value=choice;}
function addManualTransaction(){const date=$('manualTransactionDate').value,description=$('manualTransactionDescription').value.trim(),type=$('manualTransactionType').value,amount=Number($('manualTransactionAmount').value),category=$('manualTransactionCategory').value.trim()||'Uncategorized',status=$('manualTransactionStatus'),parsedDate=parseTransactionDate(date);if(!parsedDate||!description||!Number.isFinite(amount)||amount<=0||!['Debit','Credit'].includes(type)){status.className='manage-status error';status.textContent='Enter a valid date, description, type, amount, and category.';return;}const month=`${parsedDate.year}-${String(parsedDate.month).padStart(2,'0')}`,headers=['Date','Description','Type','Amount','Category'],signedAmount=type==='Debit'?-Math.abs(amount):Math.abs(amount),row=[parsedDate.key,description,type,signedAmount.toFixed(2),category],store=readStore(),merged=mergeMonthRecord(store[month],headers,[row]);if(!merged.added){status.className='manage-status error';status.textContent='This transaction is identical to a stored transaction. No row was added.';return;}store[month]={headers:merged.headers,rows:merged.rows,updated:new Date().toISOString()};writeStore(store);ensureCategory(category);refreshMonthMenu(month);$('monthSelect').value=month;loadMonth(month);renderMonthlyChart();renderBudgetPage();renderIncomePage();renderCopyBudgetMonths();$('manualTransactionForm').reset();$('manualTransactionDate').value=parsedDate.key;$('manualTransactionType').value='Debit';renderManualTransactionCategories(category);status.className='manage-status';status.textContent=`Added the transaction to ${monthLabel(month)}.`;}
let splitExpenseRows=[];
function splitCents(value){return Math.round(Number(value)*100);}
function updateSplitBalance(){const source=splitExpenseRows.find(row=>row.storeIndex===Number($('splitSourceTransaction').value)),box=$('splitBalance');if(!source){box.className='split-balance error';box.textContent='Select an expense.';return false;}const one=splitCents($('splitAmountOne').value),two=splitCents($('splitAmountTwo').value),total=splitCents(source.amount),difference=total-one-two;box.className='split-balance'+(difference===0&&one>0&&two>0?'':' error');box.textContent=difference===0&&one>0&&two>0?'The split amounts equal the original expense.':`${money(Math.abs(difference)/100)} ${difference>0?'remains to assign':difference<0?'is over the original amount':'must be divided into two positive amounts'}.`;return difference===0&&one>0&&two>0;}
function updateSplitSourceSummary(){const source=splitExpenseRows.find(row=>row.storeIndex===Number($('splitSourceTransaction').value));if(!source){$('splitSourceSummary').textContent='Select an expense.';return;}$('splitSourceSummary').textContent=`${source.date} | ${source.description} | ${money(source.amount)} | ${source.category}`;const half=Math.floor(splitCents(source.amount)/2),other=splitCents(source.amount)-half;$('splitAmountOne').value=(half/100).toFixed(2);$('splitAmountTwo').value=(other/100).toFixed(2);$('splitCategoryOne').value=categoryList().includes(source.category)?source.category:'Uncategorized';const alternatives=categoryList().filter(category=>category!==$('splitCategoryOne').value);$('splitCategoryTwo').value=alternatives[0]||$('splitCategoryOne').value;updateSplitBalance();}
function openSplitExpenseDialog(){if(!state.month){alert('Select a stored month before you split an expense.');return;}const record=readStore()[state.month];splitExpenseRows=transactionModelsForRecord(state.month,record,compileRules()).filter(row=>row.isExpense);if(!splitExpenseRows.length){alert('The selected month does not contain an expense that can be split.');return;}$('splitSourceTransaction').innerHTML=splitExpenseRows.map(row=>`<option value="${row.storeIndex}">${esc(row.date)} | ${esc(row.description)} | ${esc(money(row.amount))}</option>`).join('');const options=categoryList().filter(category=>!['income','donotcount','donotuse'].includes(normalize(category))).map(category=>`<option value="${esc(category)}">${esc(category)}</option>`).join('');$('splitCategoryOne').innerHTML=options;$('splitCategoryTwo').innerHTML=options;updateSplitSourceSummary();$('splitExpenseDialog').showModal();}
function commitSplitExpense(){const source=splitExpenseRows.find(row=>row.storeIndex===Number($('splitSourceTransaction').value));if(!source||!updateSplitBalance())return;const categoryOne=$('splitCategoryOne').value,categoryTwo=$('splitCategoryTwo').value;if(!categoryOne||!categoryTwo||categoryOne===categoryTwo){$('splitBalance').className='split-balance error';$('splitBalance').textContent='Select two different categories.';return;}const store=readStore(),record=store[state.month];if(!record||!record.rows[source.storeIndex])return;let categoryCol=findColumn(record.headers,['Category','Categories']);if(categoryCol<0){record.headers.push('Category');categoryCol=record.headers.length-1;for(const row of record.rows)while(row.length<record.headers.length)row.push('');}const amountCol=findColumn(record.headers,['Amount','Transaction Amount']),descriptionCol=findColumn(record.headers,['Description','Memo','Name','Transaction']),typeCol=findColumn(record.headers,['Credit or Debit','Type','Transaction Type']);if(amountCol<0||descriptionCol<0){$('splitBalance').className='split-balance error';$('splitBalance').textContent='The stored transaction does not contain the fields needed for a split.';return;}const original=record.rows[source.storeIndex],makeRow=(amount,category)=>{const row=[...original];row[descriptionCol]='SPLIT* '+String(source.description||'').replace(/^SPLIT\*\s*/i,'');row[amountCol]=(source.signedAmount<0?-Math.abs(amount):Math.abs(amount)).toFixed(2);row[categoryCol]=category;if(typeCol>=0)row[typeCol]='Debit';return row;};const first=makeRow(Number($('splitAmountOne').value),categoryOne),second=makeRow(Number($('splitAmountTwo').value),categoryTwo);record.rows.splice(source.storeIndex,1,first,second);record.updated=new Date().toISOString();writeStore(store);ensureCategory(categoryOne);ensureCategory(categoryTwo);$('splitExpenseDialog').close();loadMonth(state.month);renderMonthlyChart();renderBudgetPage();renderIncomePage();renderCopyBudgetMonths();$('manualTransactionStatus').className='manage-status';$('manualTransactionStatus').textContent=`Split ${money(source.amount)} into ${categoryOne} and ${categoryTwo}.`;}
function commitImportBatch(batch) {
  const store=readStore(); let added=0,duplicates=0;
  for(const [month,newRows] of batch.byMonth){
    const merged=mergeMonthRecord(store[month],batch.headers,newRows);
    store[month]={headers:merged.headers,rows:merged.rows,updated:new Date().toISOString()};
    added+=merged.added; duplicates+=merged.duplicates;
  }
  writeStore(store); return {added,duplicates};
}
const transactionImporters={csv:{parse:buildImportBatch,commit:commitImportBatch}};
function importCSV(text, sourceName='pasted CSV') {
  try {
    const batch=transactionImporters.csv.parse(text);
    const result=transactionImporters.csv.commit(batch);
    const newest=[...batch.byMonth.keys()].sort().reverse()[0];
    refreshMonthMenu(newest); loadMonth(newest);
    $('status').className='status';
    $('status').textContent=`Added ${result.added} new row(s) from ${sourceName} into ${batch.byMonth.size} month(s).${result.duplicates?` Skipped ${result.duplicates} duplicate row(s).`:''}${batch.invalidDates?` Skipped ${batch.invalidDates} row(s) with invalid dates.`:''}`;
    localStorage.setItem('cardinal.lastTransactionImportDate',new Date().toISOString().slice(0,10));updateDailyImportReminder(); renderMonthlyChart(); renderBudgetPage(); renderIncomePage();
  } catch(e) {$('status').className='status error';$('status').textContent=e.message;}
}

let pendingMappedImport=null;
function mappingChoices(headers,selected,optional=false){return (optional?'<option value="">Not used</option>':'')+headers.map((h,i)=>`<option value="${i}" ${i===selected?'selected':''}>${esc(h||`Column ${i+1}`)}</option>`).join('');}
function openMappingDialog(text,sourceName){const matrix=parseCSV(text);if(matrix.length<2)throw new Error('Add a header row and at least one transaction row.');const headers=matrix[0].map(x=>x.trim());const fields=[['date','Date',findColumn(headers,['Processed Date','Date','Transaction Date','Posted Date']),false],['amount','Amount',findColumn(headers,['Amount','Transaction Amount']),false],['description','Description',findColumn(headers,['Description','Memo','Name','Transaction']),true],['type','Type',findColumn(headers,['Credit or Debit','Type','Transaction Type']),true],['category','Category',findColumn(headers,['Category','Categories']),true]];pendingMappedImport={text,sourceName,headers};$('mappingGrid').innerHTML=fields.map(([key,label,index,optional])=>`<label>${label}<select data-map-field="${key}" ${optional?'':'required'}>${mappingChoices(headers,index,optional)}</select></label>`).join('');$('mappingDialog').showModal();}
function applyColumnMappings(text,mapping){const matrix=parseCSV(text),headers=matrix[0].map(x=>x.trim()),names={date:'Date',amount:'Amount',description:'Description',type:'Type',category:'Category'};for(const [field,index] of Object.entries(mapping)){if(index!=='')headers[Number(index)]=names[field];}matrix[0]=headers;return matrix.map(row=>row.map(value=>{const v=String(value??'');return /[",\n\r]/.test(v)?'"'+v.replace(/"/g,'""')+'"':v;}).join(',')).join('\n');}
$('mappingForm').addEventListener('submit',event=>{event.preventDefault();if(!pendingMappedImport)return;const mapping={};$('mappingGrid').querySelectorAll('[data-map-field]').forEach(select=>mapping[select.dataset.mapField]=select.value);if(mapping.date===''||mapping.amount===''){alert('Select Date and Amount columns.');return;}const used=Object.values(mapping).filter(Boolean);if(new Set(used).size!==used.length){alert('Each source column can map to only one field.');return;}const item=pendingMappedImport;pendingMappedImport=null;$('mappingDialog').close();importCSV(applyColumnMappings(item.text,mapping),item.sourceName);});
$('cancelMappingButton').addEventListener('click',()=>{$('mappingDialog').close();pendingMappedImport=null;});
$('editMappingsButton').addEventListener('click',()=>$('fileInput').click());
function updateDailyImportReminder(){const today=new Date().toISOString().slice(0,10),needed=localStorage.getItem('cardinal.lastTransactionImportDate')!==today;$('dailyImportReminder').classList.toggle('hidden',!needed);$('navImport').classList.toggle('import-reminder',needed);}

// Selected-month data model and expense filtering
// Canonical transaction schema and classification. All financial views use this model.
function getRecordSchema(headers){
  return {date:findColumn(headers,['Processed Date','Date','Transaction Date','Posted Date']),desc:findColumn(headers,['Description','Memo','Name','Transaction']),type:findColumn(headers,['Credit or Debit','Type','Transaction Type']),amount:findColumn(headers,['Amount','Transaction Amount']),category:findColumn(headers,['Category','Categories'])};
}
function createTransactionModel(month,record,row,storeIndex,compiledRules,schema=getRecordSchema(record.headers||[])){
  const parsed=cleanAmount(row[schema.amount]);if(!Number.isFinite(parsed))return null;
  const entered=schema.category>=0?String(row[schema.category]||'').trim():'';
  const matched=(!entered||normalize(entered)==='uncategorized')?ruleFor(schema.desc>=0?row[schema.desc]:'',compiledRules):null;
  const category=matched?matched.category:(entered||'Uncategorized'),categoryKey=normalize(category),normalizedType=schema.type>=0?normalize(row[schema.type]):'';
  const isExcluded=categoryKey==='donotcount'||categoryKey==='donotuse';
  const isIncome=!isExcluded&&(categoryKey===normalize(MAGIC_INCOME)||(schema.type>=0?normalizedType.includes('credit'):parsed>0));
  const isExpense=!isExcluded&&categoryKey!==normalize(MAGIC_INCOME)&&(schema.type>=0?normalizedType.includes('debit'):parsed<0);
  return {month,index:storeIndex+2,storeIndex,date:schema.date>=0?row[schema.date]:'',description:schema.desc>=0?row[schema.desc]:'',type:schema.type>=0?row[schema.type]:'',signedAmount:parsed,amount:Math.abs(parsed),enteredCategory:entered,effectiveCategory:category,category,matchedRule:matched,autoCategorized:!!matched,isIncome,isExpense,isExcluded,raw:row};
}
function transactionModelsForRecord(month,record,compiledRules=compileRules()){
  const schema=getRecordSchema(record.headers||[]);if(schema.amount<0)return [];
  return (record.rows||[]).map((row,index)=>createTransactionModel(month,record,row,index,compiledRules,schema)).filter(Boolean);
}
function loadMonth(month) {
  const record=readStore()[month];
  if(!record){state.month=null;$('dashboard').classList.add('hidden');$('status').textContent='No stored transactions are loaded.';return;}
  state.month=month; build(record.headers, record.rows);
}
function build(h, matrixRows) {
  try {
    const col=getRecordSchema(h);
    if(col.amount<0)throw new Error('Required column not found: Amount.');
    if(col.category<0){h.push('Category');col.category=h.length-1;for(const row of matrixRows)while(row.length<h.length)row.push('');const store=readStore();if(store[state.month]){store[state.month].headers=h;store[state.month].rows=matrixRows;writeStore(store);}}
    state.headers=h;state.columns=col;
    const compiledRules=compileRules();
    const validRows=transactionModelsForRecord(state.month,{headers:h,rows:matrixRows},compiledRules);
    const invalid=matrixRows.length-validRows.length;
    const incomeRows=validRows.filter(row=>row.isIncome);
    const rows=validRows.filter(row=>row.isExpense);
    if(!rows.length)throw new Error('No rows remain after the current filters are applied.');
    const map=new Map();for(const row of rows){if(!map.has(row.category))map.set(row.category,[]);map.get(row.category).push(row);}
    state.allRows=validRows;state.rows=rows;state.groups=[...map].map(([name,items])=>({name,items,amount:items.reduce((sum,row)=>sum+row.amount,0),value:items.reduce((sum,row)=>sum+row.amount,0)})).sort((a,b)=>b.value-a.value);state.selected=null;state.hovered=null;
    $('dashboard').classList.remove('hidden');$('totalAmount').textContent=money(rows.reduce((sum,row)=>sum+row.amount,0));$('totalIncome').textContent=money(incomeRows.reduce((sum,row)=>sum+row.amount,0));$('totalRows').textContent=rows.length.toLocaleString();$('totalCategories').textContent=state.groups.length.toLocaleString();
    $('status').className='status';$('status').textContent=`Loaded ${monthLabel(state.month)}. Included ${rows.length} of ${matrixRows.length} stored row(s).${invalid?` Skipped ${invalid} row(s) with invalid amounts.`:''}`;
    renderLegend();draw();showTransactions(null);renderReferenceTransactions();renderDailyExpenseChart();
  } catch(error) {$('status').className='status error';$('status').textContent=error.message;$('dashboard').classList.add('hidden');}
}
// Expense pie chart, legend, and transaction table
function renderLegend(){
  const total=state.groups.reduce((s,g)=>s+g.value,0);
  $('legend').innerHTML=state.groups.map((g,i)=>`<button type="button" data-index="${i}" title="Show ${esc(g.name)} transactions"><span class="swatch pattern-swatch" style="${swatchStyle(categoryDefinition(g.name))}"></span><span>${esc(g.name)}</span><strong>${money(g.amount)} (${(g.value/total*100).toFixed(1)}%)</strong></button>`).join('');
  $('legend').querySelectorAll('button').forEach(b=>{
    const i=Number(b.dataset.index);
    b.addEventListener('click',()=>selectGroup(i));
    b.addEventListener('mouseenter',()=>previewGroup(i));
    b.addEventListener('mouseleave',clearPreview);
  });
}
function draw(){
  const canvas=$('chart'),box=canvas.getBoundingClientRect(),dpr=window.devicePixelRatio||1;
  canvas.width=Math.max(1,Math.round(box.width*dpr)); canvas.height=Math.max(1,Math.round(box.height*dpr));
  const ctx=canvas.getContext('2d');ctx.scale(dpr,dpr);
  const w=box.width,h=box.height,cx=w/2,cy=h/2,r=Math.min(w,h)*.43,inner=r*.53,total=state.groups.reduce((s,g)=>s+g.value,0);
  let start=-Math.PI/2;state.slices=[];
  state.groups.forEach((g,i)=>{
    const end=start+(g.value/total)*Math.PI*2;
    state.slices.push({start,end,index:i,cx,cy,r,inner});
    ctx.beginPath();ctx.arc(cx,cy,r,start,end);ctx.arc(cx,cy,inner,end,start,true);ctx.closePath();ctx.fillStyle=canvasCategoryStyle(ctx,g.name);ctx.fill();
    if(state.selected===i||state.hovered===i){ctx.save();ctx.strokeStyle=getComputedStyle(document.body).color;ctx.lineWidth=4;ctx.stroke();ctx.restore();}
    start=end;
  });
}
function previewGroup(i){
  if(state.hovered===i)return;
  state.hovered=i;draw();showTransactions(state.groups[i]);updateLegendState();
}
function clearPreview(){
  if(state.hovered===null)return;
  state.hovered=null;draw();showTransactions(state.selected===null?null:state.groups[state.selected]);updateLegendState();
}
function updateLegendState(){
  $('legend').querySelectorAll('button').forEach((b,j)=>b.classList.toggle('active',j===(state.hovered??state.selected)));
}
function selectGroup(i){
  if(state.selected===i){
    state.selected=null;state.hovered=null;draw();showTransactions(null);updateLegendState();return;
  }
  state.selected=i;state.hovered=null;draw();showTransactions(state.groups[i]);updateLegendState();
}
function showTransactions(group){
  const rows=group?group.items:state.rows;
  $('detailsTitle').textContent=group?group.name:'All transactions';
  $('detailsSummary').textContent=`${rows.length} transaction${rows.length===1?'':'s'} · ${money(rows.reduce((s,r)=>s+r.amount,0))}`;
  $('centerValue').textContent=money(group?group.amount:state.rows.reduce((s,r)=>s+r.amount,0));
  $('centerName').textContent=group?group.name:'All categories'; $('showAll').classList.toggle('hidden',!group);
  const sorted=[...rows].sort((a,b)=>String(b.date).localeCompare(String(a.date))), cats=categoryList();
  $('tableWrap').innerHTML=sorted.length?`<table><thead><tr><th>Date</th><th>Description</th><th>Type</th><th>Category</th><th>Amount</th></tr></thead><tbody>${sorted.map(r=>`<tr><td>${esc(r.date)}</td><td class="desc">${esc(r.description)}${r.autoCategorized?'<span class="auto-badge">RULE</span>':''}</td><td>${esc(r.type)}</td><td><select class="category-select" data-row="${r.storeIndex}">${[r.category,...cats.filter(c=>c!==r.category)].map(c=>`<option>${esc(c)}</option>`).join('')}<option value="__new__">New category...</option></select></td><td class="amount">${money(r.amount)}</td></tr>`).join('')}</tbody></table>`:'<div class="empty">No transactions are available.</div>';
  $('tableWrap').querySelectorAll('.category-select').forEach(sel=>sel.addEventListener('change',()=>{
    const row=state.rows.find(r=>r.storeIndex===Number(sel.dataset.row)); if(!row)return;
    let category=sel.value; if(category==='__new__')category=prompt('Category name:',row.category)||row.category;
    const remember=confirm('Save this full description as a merchant rule for future transactions?'); setRowCategory(row,category,remember);
  }));
}
function sliceAtEvent(e){
  const rect=e.currentTarget.getBoundingClientRect(),x=e.clientX-rect.left,y=e.clientY-rect.top;
  for(const s of state.slices){const dx=x-s.cx,dy=y-s.cy,dist=Math.hypot(dx,dy);let a=Math.atan2(dy,dx);if(a<-Math.PI/2)a+=Math.PI*2;if(dist>=s.inner&&dist<=s.r&&a>=s.start&&a<s.end)return s.index;}
  return null;
}
$('chart').addEventListener('mousemove',e=>{const i=sliceAtEvent(e);if(i===null)clearPreview();else previewGroup(i);});
$('chart').addEventListener('mouseleave',clearPreview);
$('chart').addEventListener('click',e=>{const i=sliceAtEvent(e);if(i!==null)selectGroup(i);});
$('pasteButton').addEventListener('click',async()=>{try{const text=await navigator.clipboard.readText();if(text.trim()){importCSV(text,'clipboard');return;}}catch{}$('pasteText').value='';$('pasteDialog').showModal();setTimeout(()=>$('pasteText').focus(),0);});
$('importPasteButton').addEventListener('click',e=>{e.preventDefault();const text=$('pasteText').value;if(text.trim()){importCSV(text,'pasted CSV');$('pasteDialog').close();}});
$('fileInput').addEventListener('change',async e=>{const f=e.target.files[0];if(!f)return;try{openMappingDialog(await f.text(),f.name);}catch{$('status').className='status error';$('status').textContent='The selected file could not be read.';}e.target.value='';});
$('monthSelect').addEventListener('change',e=>{if(e.target.value){loadMonth(e.target.value);renderMonthlyChart();renderBudgetPage();renderIncomePage();renderCopyBudgetMonths();if(currentPageName==='manage')renderReferenceTransactions();}});
$('deleteMonthButton').addEventListener('click',()=>{const month=$('monthSelect').value;if(!month)return;const store=readStore();delete store[month];writeStore(store);refreshMonthMenu();const next=$('monthSelect').value;if(next)loadMonth(next);else{$('dashboard').classList.add('hidden');$('status').className='status';$('status').textContent='No stored transactions are loaded.';}renderMonthlyChart();});

$('showAll').addEventListener('click',()=>{state.selected=null;state.hovered=null;draw();showTransactions(null);updateLegendState();});
let resizePending=false;window.addEventListener('resize',()=>{if(resizePending)return;resizePending=true;requestAnimationFrame(()=>{resizePending=false;if(!$('dashboard').classList.contains('hidden'))draw();if(!$('homePage').classList.contains('hidden'))renderMonthlyChart();if(!$('incomePage').classList.contains('hidden'))renderIncomePage();if(!$('expensesPage').classList.contains('hidden'))renderDailyExpenseChart();});});


// Full transaction reference for category work
function renderReferenceTransactions(){
  const wrap=$('referenceTableWrap');
  if(!wrap)return;
  if(!state.month || !state.allRows.length){
    $('referenceSummary').textContent='Select a stored month to review transactions.';
    wrap.innerHTML='<div class="empty">No stored transactions are loaded.</div>';
    return;
  }
  const query=normalizeRuleText($('referenceSearch').value);
  const rows=[...state.allRows].filter(row=>!query || normalizeRuleText(`${row.date} ${row.description} ${row.type} ${row.category} ${row.amount}`).includes(query)).sort((a,b)=>String(b.date).localeCompare(String(a.date)));
  const cats=categoryList();
  $('referenceSummary').textContent=`${rows.length} of ${state.allRows.length} transactions shown for ${monthLabel(state.month)}. Includes Do not count items.`;
  wrap.innerHTML=rows.length?`<table><thead><tr><th>Date</th><th>Description</th><th>Type</th><th>Category</th><th>Amount</th></tr></thead><tbody>${rows.map(r=>`<tr><td>${esc(r.date)}</td><td class="desc">${esc(r.description)}${r.autoCategorized?'<span class="auto-badge">RULE</span>':''}</td><td>${esc(r.type)}</td><td><select class="category-select" data-reference-row="${r.storeIndex}">${[r.category,...cats.filter(c=>c!==r.category)].map(c=>`<option>${esc(c)}</option>`).join('')}<option value="__new__">New category...</option></select></td><td class="amount">${money(r.amount)}</td></tr>`).join('')}</tbody></table>`:'<div class="empty">No transactions match the filter.</div>';
  wrap.querySelectorAll('[data-reference-row]').forEach(sel=>sel.addEventListener('change',()=>{
    const row=state.allRows.find(item=>item.storeIndex===Number(sel.dataset.referenceRow));
    if(!row)return;
    let category=sel.value;
    if(category==='__new__')category=(prompt('Category name:',row.category)||row.category).trim();
    const remember=confirm('Save this full description as a merchant rule for future transactions?');
    setRowCategory(row,category,remember);
    renderCategories(); renderRules(); renderReferenceTransactions();
  }));
}
$('referenceSearch').addEventListener('input',renderReferenceTransactions);
$('manualTransactionForm').addEventListener('submit',event=>{event.preventDefault();addManualTransaction();});
$('openSplitExpenseButton').addEventListener('click',openSplitExpenseDialog);
$('cancelSplitExpenseButton').addEventListener('click',()=>$('splitExpenseDialog').close());
$('splitExpenseForm').addEventListener('submit',event=>{event.preventDefault();commitSplitExpense();});
$('splitSourceTransaction').addEventListener('change',updateSplitSourceSummary);
$('splitAmountOne').addEventListener('input',updateSplitBalance);
$('splitAmountTwo').addEventListener('input',updateSplitBalance);
$('splitCategoryOne').addEventListener('change',updateSplitBalance);
$('splitCategoryTwo').addEventListener('change',updateSplitBalance);
$('manualTransactionType').addEventListener('change',()=>{if($('manualTransactionType').value==='Credit'&&categoryList().includes(MAGIC_INCOME))$('manualTransactionCategory').value=MAGIC_INCOME;else if($('manualTransactionType').value==='Debit'&&normalize($('manualTransactionCategory').value)==='income'&&categoryList().includes('Uncategorized'))$('manualTransactionCategory').value='Uncategorized';});


// Expected income and Do not count rule settings
function readExpectedIncome(){if(dataCache.expectedIncome!==null)return dataCache.expectedIncome;const value=Number(localStorage.getItem(EXPECTED_INCOME_KEY));dataCache.expectedIncome=Number.isFinite(value)&&value>=0?value:0;return dataCache.expectedIncome;}
function renderExpectedIncomeSetting(){const value=readExpectedIncome();$('expectedIncomeInput').value=value||'';$('expectedIncomeStatus').textContent=value?`Expected monthly income: ${money(value)}.`:'No expected income is set.';}
function doNotCountRules(){return readRules().map((rule,index)=>({...rule,index})).filter(rule=>normalize(rule.category)==='donotcount');}
function renderDoNotCountRules(){const rules=doNotCountRules();$('excludeRuleList').innerHTML=rules.length?rules.map(rule=>`<div class="rule-row"><code>${esc(rule.keyword)}</code><span><button type="button" data-delete-exclude="${rule.index}">Delete</button></span></div>`).join(''):'<div class="empty">No Do not count rules.</div>';$('excludeRuleList').querySelectorAll('[data-delete-exclude]').forEach(button=>button.addEventListener('click',()=>{const rules=readRules();rules.splice(Number(button.dataset.deleteExclude),1);writeRules(rules);renderDoNotCountRules();renderRules();if(state.month)loadMonth(state.month);}));}
$('saveExpectedIncomeButton').addEventListener('click',()=>{const value=Number($('expectedIncomeInput').value);if(!Number.isFinite(value)||value<0){alert('Enter a valid expected monthly income.');return;}dataCache.expectedIncome=value;localStorage.setItem(EXPECTED_INCOME_KEY,String(value));renderExpectedIncomeSetting();renderMonthlyChart();renderIncomePage();renderBudgetPage();});
$('addExcludeRuleButton').addEventListener('click',()=>{const keyword=$('excludeRuleKeyword').value.trim();if(!keyword){alert('Enter a merchant keyword.');return;}addRule(keyword,'Do not count');$('excludeRuleKeyword').value='';renderDoNotCountRules();if(state.month)loadMonth(state.month);});
// Budget persistence and analysis
function readBudgets(){return readCachedJSON(BUDGETS_KEY,'budgets',{},value=>value&&typeof value==='object'&&!Array.isArray(value));}
function writeBudgets(value){writeCachedJSON(BUDGETS_KEY,'budgets',value);}
function isMonthlyBudgetStore(value){return value&&Object.keys(value).some(key=>/^\d{4}-\d{2}$/.test(key));}
function migrateBudgetsIfNeeded(){const value=readBudgets();if(isMonthlyBudgetStore(value)||!Object.keys(value).length)return value;const months=Object.keys(readStore()).sort(),next={};for(const month of months)next[month]=cloneData(value);writeBudgets(next);return next;}
function budgetForMonth(month=state.month){const all=migrateBudgetsIfNeeded();if(!month)return {};if(all[month])return cloneData(all[month]);const prior=Object.keys(all).filter(key=>/^\d{4}-\d{2}$/.test(key)&&key<=month).sort().pop();return prior?cloneData(all[prior]):{};}
function saveBudgetFromMonth(month,category,amount){const all=migrateBudgetsIfNeeded(),months=Object.keys(readStore()).filter(key=>key>=month);if(!months.includes(month))months.push(month);for(const key of months){const current=all[key]?cloneData(all[key]):budgetForMonth(key);current[category]=amount;all[key]=current;}writeBudgets(all);}
function clearBudgetFromMonth(month,category){const all=migrateBudgetsIfNeeded(),months=Object.keys(readStore()).filter(key=>key>=month);for(const key of months){const current=all[key]?cloneData(all[key]):budgetForMonth(key);delete current[category];all[key]=current;}writeBudgets(all);}
function renderCopyBudgetMonths(){const box=$('copyBudgetMonthList');if(!box)return;const source=state.month;const months=Object.keys(readStore()).sort().filter(month=>month!==source);box.innerHTML=months.length?months.map(month=>`<label style="display:block;padding:3px"><input type="checkbox" value="${month}"> ${esc(monthLabel(month))}</label>`).join(''):'<div class="empty">No other stored months.</div>';}
function selectedMonthExpenseMap(){const entry=monthlyExpenseData().find(item=>item.month===state.month);return entry?entry.categories:new Map();}
function renderBudgetPage(){
  const cats=categoryList().filter(c=>!['income','donotcount','donotuse'].includes(normalize(c))); const budgets=budgetForMonth(); const expenses=selectedMonthExpenseMap();
  $('budgetCategory').innerHTML=cats.map(c=>`<option>${esc(c)}</option>`).join('');
  const rows=[...new Set([...cats,...Object.keys(budgets)])].sort((a,b)=>a.localeCompare(b)); let total=0,spent=0,over=0;
  $('budgetTable').innerHTML=rows.length?`<table><thead><tr><th>Category</th><th>Budget</th><th>Spent</th><th>Remaining</th><th>Use</th><th></th></tr></thead><tbody>${rows.map(c=>{const b=Number(budgets[c])||0,v=expenses.get(c)||0,r=b-v;total+=b;spent+=v;if(b>0&&v>b)over++;const pct=b>0?Math.min(100,v/b*100):0,progressClass=b===0?'zero':(r<0?'over':'');return `<tr><td>${esc(c)}</td><td class="amount">${money(b)}</td><td class="amount">${money(v)}</td><td class="amount ${r<0?'negative':'positive'}">${money(r)}</td><td><div class="budget-progress"><span class="${progressClass}" style="width:${b===0?100:pct}%"></span></div></td><td><button type="button" data-delete-budget="${esc(c)}">Clear</button></td></tr>`;}).join('')}</tbody></table>`:'<div class="empty">Add categories before you create a budget.</div>';
  const expected=readExpectedIncome(),remaining=expected-spent;$('budgetTotal').textContent=money(expected);$('budgetSpent').textContent=money(spent);$('budgetRemaining').textContent=money(remaining);$('budgetRemaining').className=remaining<0?'negative':'positive';$('budgetOver').textContent=money(total);
  $('budgetTable').querySelectorAll('[data-delete-budget]').forEach(b=>b.addEventListener('click',()=>{clearBudgetFromMonth(state.month,b.dataset.deleteBudget);renderBudgetPage();}));
}
$('saveBudgetButton').addEventListener('click',()=>{const category=$('budgetCategory').value,amount=Number($('budgetAmount').value);if(!category||!Number.isFinite(amount)||amount<0){alert('Enter a valid budget amount.');return;}if(!state.month){alert('Select a stored month.');return;}saveBudgetFromMonth(state.month,category,amount);$('budgetAmount').value='';renderBudgetPage();});

$('copyBudgetButton').addEventListener('click',()=>{const source=state.month;if(!source){alert('Select a source month.');return;}const targets=[...$('copyBudgetMonthList').querySelectorAll('input:checked')].map(input=>input.value);if(!targets.length){alert('Select at least one destination month.');return;}const all=migrateBudgetsIfNeeded(),sourceBudget=budgetForMonth(source);for(const month of targets)all[month]=cloneData(sourceBudget);writeBudgets(all);renderBudgetPage();renderCopyBudgetMonths();$('status').className='status';$('status').textContent=`Copied the ${monthLabel(source)} budget to ${targets.length} month(s).`;});
$('budgetCategory').addEventListener('change',()=>{$('budgetAmount').value=budgetForMonth()[$('budgetCategory').value]??'';});

// MX10 printer support for the Budget page. Protocol matches the standalone MX10 utility.
const MX10_SERVICE=0xAE30,MX10_WRITE=0xAE01,MX10_WIDTH=384;
let mx10Device=null,mx10Characteristic=null,mx10Busy=false;
function setBudgetPrinterState(on,message){
  $('budgetPrinterStatus').textContent=message;
  $('connectBudgetPrinterButton').disabled=on||mx10Busy;
  $('printBudgetRemainingButton').disabled=!on||mx10Busy;
  $('disconnectBudgetPrinterButton').disabled=!on||mx10Busy;
}
const mx10Sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
function mx10Crc8(data){let crc=0;for(const value of data){crc^=value;for(let i=0;i<8;i++)crc=(crc&0x80)?((crc<<1)^0x07)&255:(crc<<1)&255;}return crc;}
function mx10Packet(command,data=[]){return new Uint8Array([0x51,0x78,command,0,data.length&255,(data.length>>8)&255,...data,mx10Crc8(data),0xff]);}
async function mx10Write(bytes,pause=10){if(!mx10Characteristic)throw new Error('The printer is not connected.');const method=mx10Characteristic.writeValueWithoutResponse?'writeValueWithoutResponse':'writeValue';await mx10Characteristic[method](bytes);if(pause)await mx10Sleep(pause);}
async function mx10Command(command,data,pause=20){await mx10Write(mx10Packet(command,data),pause);}
async function connectBudgetPrinter(){
  if(!navigator.bluetooth){setBudgetPrinterState(false,'Web Bluetooth is not available. Use Chrome or Edge through HTTPS or localhost.');return;}
  try{
    setBudgetPrinterState(false,'Opening the Bluetooth device selector...');
    mx10Device=await navigator.bluetooth.requestDevice({filters:[{name:'MX10'}],optionalServices:[MX10_SERVICE]});
    mx10Device.addEventListener('gattserverdisconnected',()=>{mx10Characteristic=null;setBudgetPrinterState(false,'MX10 printer is disconnected.');});
    const server=await mx10Device.gatt.connect(),service=await server.getPrimaryService(MX10_SERVICE);
    mx10Characteristic=await service.getCharacteristic(MX10_WRITE);
    setBudgetPrinterState(true,`Connected to ${mx10Device.name||'MX10 printer'}.`);
  }catch(error){mx10Characteristic=null;setBudgetPrinterState(false,`Connection failed: ${error.message}`);}
}
function budgetReceiptCanvas(){
  // The MX10 prints at approximately 203 dpi (about 8 dots per mm).
  // Limit the raster to 1240 rows, which is approximately 155 mm of paper.
  const MAX_RECEIPT_HEIGHT=1240;
  const canvas=document.createElement('canvas'),ctx=canvas.getContext('2d',{willReadFrequently:true});
  const printedAt=new Intl.DateTimeFormat(undefined,{dateStyle:'medium',timeStyle:'short'}).format(new Date());
  const budgets=budgetForMonth(),expenses=selectedMonthExpenseMap();
  const items=[...new Set([...Object.keys(budgets),...expenses.keys()])]
    .map(category=>{
      const budget=Number(budgets[category])||0,spent=expenses.get(category)||0;
      return {category,budget,spent,remaining:budget-spent,pct:budget>0?spent/budget:0};
    })
    .sort((a,b)=>b.pct-a.pct||a.category.localeCompare(b.category));
  const headerHeight=238,footerHeight=34;
  const available=Math.max(0,MAX_RECEIPT_HEIGHT-headerHeight-footerHeight);
  const rowHeight=items.length?Math.min(54,Math.max(34,Math.floor(available/items.length))):42;
  const visibleCount=Math.min(items.length,Math.floor(available/rowHeight));
  const visible=items.slice(0,visibleCount),omitted=items.length-visible.length;
  const height=Math.min(MAX_RECEIPT_HEIGHT,headerHeight+visible.length*rowHeight+footerHeight);
  canvas.width=MX10_WIDTH;canvas.height=Math.max(280,height);
  ctx.fillStyle='#fff';ctx.fillRect(0,0,canvas.width,canvas.height);
  ctx.fillStyle='#000';ctx.textBaseline='top';ctx.textAlign='center';
  ctx.font='700 27px Arial, sans-serif';ctx.fillText('CARDINAL BUDGET',192,10);
  ctx.font='400 17px Arial, sans-serif';ctx.fillText('Printed '+printedAt,192,46);
  ctx.fillRect(14,73,356,2);
  ctx.font='700 21px Arial, sans-serif';ctx.fillText('BUDGET REMAINING',192,88);
  ctx.font='700 39px Arial, sans-serif';ctx.fillText($('budgetRemaining').textContent||'$0.00',192,118);
  ctx.font='400 16px Arial, sans-serif';ctx.fillText(`Budget ${$('budgetTotal').textContent}   Spent ${$('budgetSpent').textContent}`,192,169);
  
  ctx.fillRect(14,218,356,2);
  let y=230;
  const amountText=value=>money(value);
  for(const item of visible){
    const compact=rowHeight<44,nameFont=compact?12:14,valueFont=compact?11:12;
    const maxNameWidth=190;
    let name=item.category;
    ctx.font=`700 ${nameFont}px Arial, sans-serif`;
    while(name.length>3&&ctx.measureText(name).width>maxNameWidth)name=name.slice(0,-2)+'...';
    ctx.textAlign='left';ctx.fillStyle='#000';ctx.fillText(name,14,y);
    ctx.textAlign='right';ctx.font=`400 ${valueFont}px Arial, sans-serif`;
    ctx.fillText(`${amountText(item.spent)} / ${amountText(item.budget)}`,370,y);
    const barY=y+(compact?16:19),barH=compact?10:13,barX=14,barW=270;
    ctx.strokeStyle='#000';ctx.lineWidth=1;ctx.strokeRect(barX+.5,barY+.5,barW-1,barH-1);
    const fill=Math.max(0,Math.min(barW-2,(barW-2)*item.pct));
    if(fill>0)ctx.fillRect(barX+1,barY+1,fill,barH-2);
    if(item.pct>1){
      ctx.save();ctx.strokeStyle='#000';ctx.lineWidth=1;
      for(let x=barX+3;x<barX+barW-2;x+=7){ctx.beginPath();ctx.moveTo(x,barY+barH-2);ctx.lineTo(Math.min(x+6,barX+barW-2),barY+2);ctx.stroke();}
      ctx.restore();
    }
    ctx.textAlign='right';ctx.font=`700 ${valueFont}px Arial, sans-serif`;
    ctx.fillText(`${Math.round(item.pct*100)}%`,370,barY-2);
    if(!compact){ctx.textAlign='left';ctx.font='400 11px Arial, sans-serif';ctx.fillText(`Remaining ${amountText(item.remaining)}`,14,barY+barH+3);}
    y+=rowHeight;
  }
  ctx.textAlign='center';ctx.font='400 11px Arial, sans-serif';
  if(omitted)ctx.fillText(`${omitted} additional categor${omitted===1?'y':'ies'} omitted to keep the receipt near 155 mm.`,192,canvas.height-25);
  
  return canvas;
}
function mx10RasterLines(canvas){const ctx=canvas.getContext('2d',{willReadFrequently:true}),d=ctx.getImageData(0,0,384,canvas.height).data,rows=[];for(let y=0;y<canvas.height;y++){const row=new Uint8Array(48);for(let x=0;x<384;x++){const i=(y*384+x)*4,gray=.299*d[i]+.587*d[i+1]+.114*d[i+2];if(gray<145)row[x>>3]|=1<<(x&7);}rows.push(row);}return rows;}
async function printBudgetRemaining(){
  if(mx10Busy||!mx10Characteristic)return;mx10Busy=true;setBudgetPrinterState(true,'Printing the budget chart. Maximum target length: 155 mm.');
  try{
    const rows=mx10RasterLines(budgetReceiptCanvas()),energy=12000;
    await mx10Command(0xAF,[energy&255,(energy>>8)&255]);await mx10Command(0xA4,[0x33]);await mx10Command(0xBE,[0]);
    await mx10Write(new Uint8Array([0x51,0x78,0xA6,0,0x0B,0,0xAA,0x55,0x17,0x38,0x44,0x5F,0x5F,0x5F,0x44,0x38,0x2C,0xA1,0xFF]),30);
    for(let i=0;i<rows.length;i++){await mx10Command(0xA2,[...rows[i]],6);if(i%50===0)await mx10Sleep(25);}
    await mx10Write(new Uint8Array([0x51,0x78,0xA6,0,0x0B,0,0xAA,0x55,0x17,0,0,0,0,0,0,0,0x17,0x11,0xFF]),30);
    setBudgetPrinterState(true,'The budget summary and category chart were sent to the MX10 printer.');
  }catch(error){setBudgetPrinterState(!!mx10Characteristic,`Print failed: ${error.message}`);}finally{mx10Busy=false;setBudgetPrinterState(!!mx10Characteristic,$('budgetPrinterStatus').textContent);}
}
$('connectBudgetPrinterButton').addEventListener('click',connectBudgetPrinter);
$('printBudgetRemainingButton').addEventListener('click',printBudgetRemaining);
$('disconnectBudgetPrinterButton').addEventListener('click',()=>mx10Device?.gatt?.disconnect());

// Income analysis and income classification
function incomeRowsForRecord(month,record){return transactionModelsForRecord(month,record,compileRules()).filter(row=>row.isIncome);}
function renderIncomePage(){
  const store=readStore(),monthly=Object.keys(store).sort().map(month=>({month,rows:incomeRowsForRecord(month,store[month])}));monthly.forEach(x=>x.total=x.rows.reduce((s,r)=>s+r.amount,0));
  const all=monthly.reduce((s,x)=>s+x.total,0),selected=monthly.find(x=>x.month===state.month),rows=selected?selected.rows:[];
  $('incomeExpectedTotal').textContent=money(readExpectedIncome());$('incomeSelectedTotal').textContent=money(selected?selected.total:0);$('incomeAllTotal').textContent=money(all);$('incomeAverage').textContent=money(monthly.length?all/monthly.length:0);$('incomeTableSummary').textContent=state.month?`${rows.length} income transaction(s) for ${monthLabel(state.month)}.`:'Select a stored month.';
  $('incomeTable').innerHTML=rows.length?`<table><thead><tr><th>Date</th><th>Description</th><th>Type</th><th>Category</th><th>Amount</th><th></th></tr></thead><tbody>${rows.map(r=>`<tr><td>${esc(r.date)}</td><td class="desc">${esc(r.description)}</td><td>${esc(r.type)}</td><td>${esc(r.category)}</td><td class="amount">${money(r.amount)}</td><td><button type="button" data-not-income="${r.storeIndex}">Do not count as income</button></td></tr>`).join('')}</tbody></table>`:'<div class="empty">No income transactions are available for the selected month.</div>';
  $('incomeTable').querySelectorAll('[data-not-income]').forEach(b=>b.addEventListener('click',()=>{const store=readStore(),record=store[state.month],ci=findColumn(record.headers,['Category','Categories']);if(ci<0)return;record.rows[Number(b.dataset.notIncome)][ci]='Do not count';ensureCategory('Do not count');writeStore(store);loadMonth(state.month);renderIncomePage();renderMonthlyChart();renderBudgetPage();}));
  drawIncomeChart(monthly);
}
function drawIncomeChart(data){const canvas=$('incomeChart'),box=canvas.getBoundingClientRect(),dpr=window.devicePixelRatio||1;canvas.width=Math.max(1,Math.round(box.width*dpr));canvas.height=Math.max(1,Math.round(box.height*dpr));const ctx=canvas.getContext('2d');ctx.scale(dpr,dpr);ctx.clearRect(0,0,box.width,box.height);const pad={left:55,right:15,top:20,bottom:42},w=box.width-pad.left-pad.right,h=box.height-pad.top-pad.bottom,max=Math.max(1,readExpectedIncome(),...data.map(x=>x.total)),slot=w/Math.max(1,data.length),bar=Math.min(55,slot*.6);ctx.strokeStyle='#ccc';ctx.fillStyle='#333';ctx.font='10px Tahoma';for(let i=0;i<=4;i++){const y=pad.top+h-h*i/4;ctx.beginPath();ctx.moveTo(pad.left,y);ctx.lineTo(box.width-pad.right,y);ctx.stroke();ctx.textAlign='right';ctx.fillText(compactMoney(max*i/4),pad.left-6,y+3);}const expected=readExpectedIncome();if(expected>0){const ey=pad.top+h-expected/max*h;ctx.save();ctx.strokeStyle='#a62b38';ctx.setLineDash([5,3]);ctx.beginPath();ctx.moveTo(pad.left,ey);ctx.lineTo(box.width-pad.right,ey);ctx.stroke();ctx.fillStyle='#7e1823';ctx.textAlign='left';ctx.fillText('Expected '+compactMoney(expected),pad.left+4,ey-6);ctx.restore();}data.forEach((x,i)=>{const bh=x.total/max*h,left=pad.left+i*slot+(slot-bar)/2;ctx.fillStyle='#555';ctx.fillRect(left,pad.top+h-bh,bar,bh);ctx.fillStyle='#333';ctx.textAlign='center';ctx.fillText(x.month.slice(5)+'/'+x.month.slice(2,4),left+bar/2,pad.top+h+18);});}

// Home-page monthly expense and income chart
function monthlyExpenseData(){
  const store=readStore(),compiledRules=compileRules();
  return Object.keys(store).sort().map(month=>{
    const categories=new Map();let income=0;
    for(const row of transactionModelsForRecord(month,store[month],compiledRules)){
      if(row.isIncome){income+=row.amount;continue;}
      if(row.isExpense)categories.set(row.category,(categories.get(row.category)||0)+row.amount);
    }
    return {month,categories,total:[...categories.values()].reduce((sum,value)=>sum+value,0),income};
  });
}
function compactMoney(value){
  const abs=Math.abs(value);
  if(abs>=1000000)return '$'+(value/1000000).toFixed(abs>=10000000?0:1)+'M';
  if(abs>=1000)return '$'+(value/1000).toFixed(abs>=10000?0:1)+'K';
  return '$'+Math.round(value);
}
function renderMonthlyChart(){
  const canvas=$('monthlyChart');if(!canvas)return;
  const allData=monthlyExpenseData();const currentYear=String(new Date().getFullYear());const data=homeRangeMode==='ytd'?allData.filter(item=>item.month.startsWith(currentYear+'-')):allData.slice(-12);monthlyChartState.data=data;
  const empty=$('monthlyChartEmpty'),legend=$('monthlyLegend');
  if(!data.length){empty.classList.remove('hidden');legend.innerHTML='';monthlyChartState.bars=[];return;}
  empty.classList.add('hidden');
  const categoryTotals=new Map();
  for(const item of data)for(const [category,value] of item.categories)categoryTotals.set(category,(categoryTotals.get(category)||0)+value);
  const categories=[...categoryTotals].sort((a,b)=>b[1]-a[1]).map(item=>item[0]);
  legend.innerHTML=`<span class="monthly-legend-item"><span class="monthly-income-key"></span>Actual income</span><span class="monthly-legend-item"><span style="display:inline-block;width:18px;border-top:2px dashed #a62b38"></span>Expected income</span>`+categories.map(category=>`<span class="monthly-legend-item"><span class="swatch pattern-swatch" style="${swatchStyle(categoryDefinition(category))}"></span>${esc(category)}</span>`).join('');
  const total=data.reduce((sum,item)=>sum+item.total,0),average=total/data.length;
  const box=canvas.getBoundingClientRect(),dpr=window.devicePixelRatio||1;
  canvas.width=Math.max(1,Math.round(box.width*dpr));canvas.height=Math.max(1,Math.round(box.height*dpr));
  const ctx=canvas.getContext('2d');ctx.scale(dpr,dpr);ctx.clearRect(0,0,box.width,box.height);
  const width=box.width,height=box.height,pad={left:64,right:20,top:24,bottom:54},plotW=Math.max(1,width-pad.left-pad.right),plotH=Math.max(1,height-pad.top-pad.bottom);
  const maxTotal=Math.max(...data.flatMap(item=>[item.total,item.income]),readExpectedIncome(),1),step=Math.pow(10,Math.floor(Math.log10(maxTotal))),rough=maxTotal/4;
  const candidates=[1,2,2.5,5,10].map(n=>n*step/10),tickStep=candidates.find(n=>n>=rough)||step;
  const axisMax=Math.ceil(maxTotal/tickStep)*tickStep;
  ctx.font='11px Tahoma, Arial, sans-serif';ctx.textBaseline='middle';ctx.strokeStyle='#d2d2d2';ctx.fillStyle='#333';ctx.lineWidth=1;
  for(let i=0;i<=4;i++){const value=axisMax*i/4,y=pad.top+plotH-(plotH*i/4);ctx.beginPath();ctx.moveTo(pad.left,y+.5);ctx.lineTo(width-pad.right,y+.5);ctx.stroke();ctx.textAlign='right';ctx.fillText(compactMoney(value),pad.left-8,y);}
  const expected=readExpectedIncome();if(expected>0){const ey=pad.top+plotH-expected/axisMax*plotH;ctx.save();ctx.strokeStyle='#a62b38';ctx.setLineDash([6,4]);ctx.beginPath();ctx.moveTo(pad.left,ey);ctx.lineTo(width-pad.right,ey);ctx.stroke();ctx.fillStyle='#7e1823';ctx.textAlign='left';ctx.textBaseline='bottom';ctx.fillText('Expected income '+compactMoney(expected),pad.left+5,ey-3);ctx.restore();}
  const slot=plotW/data.length,barW=Math.min(72,Math.max(16,slot*.58));monthlyChartState.bars=[];monthlyChartState.segments=[];
  data.forEach((item,index)=>{const x=pad.left+slot*index+(slot-barW)/2;let y=pad.top+plotH;
    categories.forEach((category,colorIndex)=>{const value=item.categories.get(category)||0;if(!value)return;const h=value/axisMax*plotH;y-=h;ctx.fillStyle=canvasCategoryStyle(ctx,category);ctx.fillRect(x,y,barW,h);monthlyChartState.segments.push({category,month:item.month,x,y,width:barW,height:h,cx:x+barW/2,cy:y+h/2});});
    ctx.strokeStyle='#666';ctx.strokeRect(x+.5,pad.top+plotH-item.total/axisMax*plotH+.5,barW-1,item.total/axisMax*plotH-1);
    const incomeY=pad.top+plotH-item.income/axisMax*plotH,incomeX=Math.min(width-pad.right-1,x+barW+5);
    ctx.save();ctx.strokeStyle='#202020';ctx.lineWidth=3;ctx.beginPath();ctx.moveTo(incomeX,pad.top+plotH);ctx.lineTo(incomeX,incomeY);ctx.stroke();ctx.lineWidth=1;ctx.beginPath();ctx.moveTo(incomeX-3,incomeY+.5);ctx.lineTo(incomeX+4,incomeY+.5);ctx.stroke();ctx.restore();
    monthlyChartState.bars.push({x,y:pad.top,width:barW+10,height:plotH,month:item.month});
    const [year,month]=item.month.split('-').map(Number);const label=new Intl.DateTimeFormat(undefined,{month:'short',year:'2-digit'}).format(new Date(year,month-1,1));
    ctx.fillStyle='#333';ctx.textAlign='center';ctx.textBaseline='top';ctx.fillText(label,x+barW/2,pad.top+plotH+12);
    ctx.font='bold 10px Tahoma, Arial, sans-serif';ctx.fillText(compactMoney(item.total),x+barW/2,Math.max(3,pad.top+plotH-item.total/axisMax*plotH-15));ctx.font='11px Tahoma, Arial, sans-serif';
  });
  if(monthlyChartState.hoveredCategory){const points=monthlyChartState.segments.filter(s=>s.category===monthlyChartState.hoveredCategory);if(points.length){ctx.save();ctx.setLineDash([3,4]);ctx.strokeStyle='#111';ctx.lineWidth=2;ctx.beginPath();points.forEach((p,i)=>i?ctx.lineTo(p.cx,p.cy):ctx.moveTo(p.cx,p.cy));ctx.stroke();ctx.restore();}}
}
$('monthlyChart').addEventListener('mousemove',event=>{const rect=event.currentTarget.getBoundingClientRect(),x=event.clientX-rect.left,y=event.clientY-rect.top;const segment=monthlyChartState.segments.find(s=>x>=s.x&&x<=s.x+s.width&&y>=s.y&&y<=s.y+s.height);const next=segment?segment.category:null;if(next!==monthlyChartState.hoveredCategory){monthlyChartState.hoveredCategory=next;renderMonthlyChart();}const tip=$('monthlyTooltip');if(segment){const item=monthlyChartState.data.find(d=>d.month===segment.month);tip.textContent=`${segment.category}: ${money(item.categories.get(segment.category)||0)}`;tip.style.display='block';tip.style.left=Math.min(rect.width-150,x+12)+'px';tip.style.top=Math.max(4,y-28)+'px';}else tip.style.display='none';});
$('monthlyChart').addEventListener('mouseleave',()=>{monthlyChartState.hoveredCategory=null;$('monthlyTooltip').style.display='none';renderMonthlyChart();});
$('monthlyChart').addEventListener('click',event=>{
  const rect=event.currentTarget.getBoundingClientRect(),x=event.clientX-rect.left;
  const bar=monthlyChartState.bars.find(item=>x>=item.x&&x<=item.x+item.width);
  if(!bar)return;$('monthSelect').value=bar.month;loadMonth(bar.month);showPage('expenses');
});


// Daily expense line chart for the selected month
function renderDailyExpenseChart(){const canvas=$('dailyExpenseChart');if(!canvas)return;const rows=state.rows||[];const totals=new Map();for(const row of rows){const date=parseTransactionDate(row.date);if(!date)continue;const day=date.day;totals.set(day,(totals.get(day)||0)+row.amount);}const days=[...totals.keys()].sort((a,b)=>a-b);$('dailyExpenseSummary').textContent=state.month?(days.length?`${days.length} day(s) with counted expenses in ${monthLabel(state.month)}.`:`No dated expenses are available for ${monthLabel(state.month)}.`):'Select a stored month.';const box=canvas.getBoundingClientRect(),dpr=window.devicePixelRatio||1;canvas.width=Math.max(1,Math.round(box.width*dpr));canvas.height=Math.max(1,Math.round(box.height*dpr));const ctx=canvas.getContext('2d');ctx.scale(dpr,dpr);ctx.clearRect(0,0,box.width,box.height);if(!days.length)return;const pad={left:58,right:18,top:18,bottom:34},w=box.width-pad.left-pad.right,h=box.height-pad.top-pad.bottom,max=Math.max(1,...totals.values());ctx.font='10px Tahoma';ctx.strokeStyle='#ddd';ctx.fillStyle='#333';for(let i=0;i<=4;i++){const y=pad.top+h-h*i/4;ctx.beginPath();ctx.moveTo(pad.left,y);ctx.lineTo(box.width-pad.right,y);ctx.stroke();ctx.textAlign='right';ctx.fillText(compactMoney(max*i/4),pad.left-6,y+3);}const monthDays=new Date(Number(state.month.slice(0,4)),Number(state.month.slice(5,7)),0).getDate();const point=day=>({x:pad.left+(day-1)/Math.max(1,monthDays-1)*w,y:pad.top+h-(totals.get(day)||0)/max*h});ctx.strokeStyle='#7e1823';ctx.lineWidth=2;ctx.beginPath();days.forEach((day,index)=>{const p=point(day);index?ctx.lineTo(p.x,p.y):ctx.moveTo(p.x,p.y);});ctx.stroke();ctx.fillStyle='#a62b38';for(const day of days){const p=point(day);ctx.beginPath();ctx.arc(p.x,p.y,3,0,Math.PI*2);ctx.fill();}ctx.fillStyle='#333';ctx.textAlign='center';for(let day=1;day<=monthDays;day+=Math.max(1,Math.ceil(monthDays/8)))ctx.fillText(String(day),point(day).x,pad.top+h+18);}
// Local bug report log
const pageNames={home:'Home',expenses:'Expenses',budget:'Budget',income:'Income analysis',import:'Manage data',manage:'Categories and rules',help:'Help'};
let currentPageName='home';
let bugReportSourcePage='Home';
let editingBugReportId=null;
function readBugReports(){return readCachedJSON(BUG_REPORTS_KEY,'bugReports',[],Array.isArray);}
function writeBugReports(reports){writeCachedJSON(BUG_REPORTS_KEY,'bugReports',reports);}
function renderBugReportLog(){
  const reports=readBugReports().sort((a,b)=>String(b.createdAt).localeCompare(String(a.createdAt)));
  $('bugLogSummary').textContent=reports.length?`${reports.length} stored feedback item${reports.length===1?'':'s'}. Reports are stored in this browser.`:'No feedback items are stored in this browser.';
  $('bugLogList').innerHTML=reports.length?reports.map(report=>`<div class="bug-log-row"><div><strong>${esc(report.category)}</strong><small>${esc(report.page)}</small></div><div>${esc(new Intl.DateTimeFormat(undefined,{dateStyle:'medium',timeStyle:'short'}).format(new Date(report.createdAt)))}</div><div><strong>${esc(report.subject)}</strong><small>${esc(report.body)}</small></div><span class="bug-row-actions"><button type="button" data-edit-bug="${esc(report.id)}">Edit</button><button type="button" data-delete-bug="${esc(report.id)}">Delete</button></span></div>`).join(''):'<div class="empty">No feedback items have been created.</div>';
  $('bugLogList').querySelectorAll('[data-edit-bug]').forEach(button=>button.addEventListener('click',()=>{const report=readBugReports().find(item=>item.id===button.dataset.editBug);if(!report)return;editingBugReportId=report.id;bugReportSourcePage=report.page;$('bugReportFormTitle').textContent='Edit feedback';$('bugReportPage').textContent=report.page;$('bugReportCategory').value=report.category;$('bugReportSubject').value=report.subject;$('bugReportBody').value=report.body;$('bugLogDialog').close();$('bugReportDialog').showModal();}));
  $('bugLogList').querySelectorAll('[data-delete-bug]').forEach(button=>button.addEventListener('click',()=>{if(!confirm('Delete this bug report?'))return;writeBugReports(readBugReports().filter(report=>report.id!==button.dataset.deleteBug));renderBugReportLog();}));
}
function openNewBugReport(){
  editingBugReportId=null;$('bugReportFormTitle').textContent='Create feedback';
  bugReportSourcePage=pageNames[currentPageName]||'Unknown';
  $('bugReportPage').textContent=bugReportSourcePage;
  $('bugReportCategory').value='Logic';
  $('bugReportSubject').value='';
  $('bugReportBody').value='';
  $('bugLogDialog').close();
  $('bugReportDialog').showModal();
  setTimeout(()=>$('bugReportSubject').focus(),0);
}
$('bugReportButton').addEventListener('click',()=>{renderBugReportLog();$('bugLogDialog').showModal();});
$('newBugReportButton').addEventListener('click',openNewBugReport);
$('exportBugReportsButton').addEventListener('click',()=>{
  const reports=readBugReports();
  if(!reports.length){alert('There are no feedback items to export.');return;}
  const exported={application:'Cardinal',dataType:'bugReports',formatVersion:1,exportedAt:new Date().toISOString(),reports};
  const blob=new Blob([JSON.stringify(exported,null,2)],{type:'application/json'});
  const link=document.createElement('a');
  link.href=URL.createObjectURL(blob);
  link.download=`Cardinal-bug-reports-${new Date().toISOString().slice(0,10)}.json`;
  link.click();
  setTimeout(()=>URL.revokeObjectURL(link.href),0);
  $('status').className='status';$('status').textContent=`Exported ${reports.length} feedback item${reports.length===1?'':'s'}.`;
  if(confirm('The feedback file was downloaded. Clear all stored feedback now?')){writeBugReports([]);renderBugReportLog();$('status').textContent='Exported and cleared all feedback.';}
});
$('closeBugLogButton').addEventListener('click',()=>$('bugLogDialog').close());
$('cancelBugReportButton').addEventListener('click',()=>{$('bugReportDialog').close();renderBugReportLog();$('bugLogDialog').showModal();});
$('bugReportForm').addEventListener('submit',event=>{
  event.preventDefault();
  const subject=$('bugReportSubject').value.trim(),body=$('bugReportBody').value.trim();
  if(!subject||!body)return;
  const reports=readBugReports();
  if(editingBugReportId){const report=reports.find(item=>item.id===editingBugReportId);if(report){report.page=bugReportSourcePage;report.category=$('bugReportCategory').value;report.subject=subject;report.body=body;report.updatedAt=new Date().toISOString();}}else{reports.push({id:globalThis.crypto?.randomUUID?.()||`${Date.now()}-${Math.random().toString(16).slice(2)}`,createdAt:new Date().toISOString(),page:bugReportSourcePage,category:$('bugReportCategory').value,subject,body});}
  writeBugReports(reports);editingBugReportId=null;
  $('bugReportDialog').close();renderBugReportLog();$('bugLogDialog').showModal();
  $('status').className='status';$('status').textContent=`Saved bug report for ${bugReportSourcePage}.`;
});

// Read-only Cardinal OTG export through a hosted URL and QR code.
function utf8Base64Url(value){const bytes=new TextEncoder().encode(value);let binary='';for(const byte of bytes)binary+=String.fromCharCode(byte);return btoa(binary).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'');}
const CARDINAL_OTG_URL='https://erdaquin.github.io/Cardinal/OTG/';
const isMobileDevice=navigator.userAgentData?.mobile||/Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent)||(navigator.maxTouchPoints>1&&/Macintosh/i.test(navigator.userAgent));
if(isMobileDevice){
  const redirectBanner=$('mobileRedirect'),redirectMessage=$('mobileRedirectMessage'),cancelButton=$('cancelMobileRedirect');
  redirectBanner.classList.remove('hidden');
  const redirectTimer=setTimeout(()=>window.location.assign(CARDINAL_OTG_URL),1000);
  cancelButton.addEventListener('click',()=>{
    clearTimeout(redirectTimer);
    redirectMessage.textContent='Redirect cancelled.';
    cancelButton.remove();
  });
}
function cardinalOtgPayload(transactionLimit){
  if(!state.month)throw new Error('Select a stored month before you create the QR code.');
  const record=readStore()[state.month];if(!record)throw new Error('The selected month is not available.');
  const models=transactionModelsForRecord(state.month,record,compileRules()),expenses=models.filter(row=>row.isExpense),incomes=models.filter(row=>row.isIncome),categories=new Map();
  for(const row of expenses)categories.set(row.category,(categories.get(row.category)||0)+row.amount);
  const categoryRows=[...categories].sort((a,b)=>b[1]-a[1]),categoryIndex=new Map(categoryRows.map((item,index)=>[item[0],index])),budgets=budgetForMonth(state.month),spent=expenses.reduce((sum,row)=>sum+row.amount,0),income=incomes.reduce((sum,row)=>sum+row.amount,0),budgeted=Object.values(budgets).reduce((sum,value)=>sum+(Number(value)||0),0),expected=readExpectedIncome();
  const recent=[...expenses].sort((a,b)=>String(b.date).localeCompare(String(a.date))||b.storeIndex-a.storeIndex).slice(0,transactionLimit);
  return {v:1,m:state.month,s:[Math.round(spent*100),Math.round(income*100),expenses.length,categoryRows.length,Math.round(expected*100),Math.round(budgeted*100),Math.round((expected-spent)*100)],c:categoryRows.map(([name,amount])=>[name,Math.round(amount*100),categoryDefinition(name).color]),b:Object.entries(budgets).filter(([,value])=>Number(value)>0).map(([name,value])=>[name,Math.round(Number(value)*100),Math.round((categories.get(name)||0)*100)]),t:recent.map(row=>[String(row.date).replace(/-/g,''),row.description,categoryIndex.get(row.category)??-1,Math.round(row.amount*100)])};
}
function cardinalOtgLinkFor(payload){return `${CARDINAL_OTG_URL}?data=${utf8Base64Url(JSON.stringify(payload))}`;}
function buildCardinalOtg(){
  const status=$('cardinalOtgStatus'),box=$('cardinalOtgQr'),max=Math.max(500,Math.min(2400,Number($('cardinalOtgMaxLength').value)||1400));
  if(typeof QRCode==='undefined'){status.className='manage-status error';status.textContent='The QR encoder did not load. Connect to the internet, reopen Cardinal, and try again.';return;}
  try{let low=0,high=200,bestPayload=cardinalOtgPayload(0),bestLink=cardinalOtgLinkFor(bestPayload);while(low<=high){const mid=Math.floor((low+high)/2),payload=cardinalOtgPayload(mid),link=cardinalOtgLinkFor(payload);if(link.length<=max){bestPayload=payload;bestLink=link;low=mid+1;}else high=mid-1;}box.innerHTML='';new QRCode(box,{text:bestLink,width:300,height:300,colorDark:'#000000',colorLight:'#ffffff',correctLevel:QRCode.CorrectLevel.M});$('cardinalOtgLink').value=bestLink;status.className='manage-status';status.textContent=`${monthLabel(state.month)}: ${bestPayload.t.length} recent transaction(s), ${bestPayload.c.length} categories, ${bestLink.length} link characters.`;}catch(error){box.innerHTML='';$('cardinalOtgLink').value='';status.className='manage-status error';status.textContent=error.message;}
}
$('cardinalOtgButton').addEventListener('click',()=>{$('cardinalOtgDialog').showModal();buildCardinalOtg();});
$('cardinalOtgMaxLength').addEventListener('change',buildCardinalOtg);
$('closeCardinalOtgDialog').addEventListener('click',()=>$('cardinalOtgDialog').close());
$('copyCardinalOtgLink').addEventListener('click',async()=>{const link=$('cardinalOtgLink').value;if(!link)return;try{await navigator.clipboard.writeText(link);$('cardinalOtgStatus').textContent='Copied the Cardinal OTG link.';}catch{$('cardinalOtgLink').select();document.execCommand('copy');$('cardinalOtgStatus').textContent='Copied the Cardinal OTG link.';}});

// Page navigation and page-specific rendering
function showPage(name){
  currentPageName=name;
  const pages={home:$('homePage'),expenses:$('expensesPage'),budget:$('budgetPage'),income:$('incomePage'),import:$('manageDataPage'),manage:$('managePage'),help:$('helpPage')};
  Object.entries(pages).forEach(([key,page])=>page.classList.toggle('hidden',key!==name));
  const buttons={home:$('navHome'),expenses:$('navExpenses'),budget:$('navBudget'),income:$('navIncome'),import:$('navImport'),manage:$('navManage'),help:$('navHelp')};
  Object.entries(buttons).forEach(([key,button])=>button.classList.toggle('active',key===name));
  if(name==='manage'){renderCategories();renderRules();renderReferenceTransactions();}
  if(name==='budget')requestAnimationFrame(renderBudgetPage);
  if(name==='income')requestAnimationFrame(renderIncomePage);
  if(name==='home')requestAnimationFrame(renderMonthlyChart);
  if(name==='import'){renderExpectedIncomeSetting();renderDoNotCountRules();renderCopyBudgetMonths();renderManualTransactionCategories($('manualTransactionCategory')?.value);if(!$('manualTransactionDate').value)$('manualTransactionDate').value=new Date().toISOString().slice(0,10);}
  if(name==='expenses')requestAnimationFrame(()=>{if(!$('dashboard').classList.contains('hidden'))draw();renderDailyExpenseChart();});
}

$('homeLast12Button').addEventListener('click',()=>{homeRangeMode='last12';$('homeLast12Button').classList.add('active');$('homeYtdButton').classList.remove('active');renderMonthlyChart();});
$('homeYtdButton').addEventListener('click',()=>{homeRangeMode='ytd';$('homeYtdButton').classList.add('active');$('homeLast12Button').classList.remove('active');renderMonthlyChart();});
$('thisMonthButton').addEventListener('click',()=>{const now=new Date(),key=`${now.getFullYear()}-${String(now.getMonth()+1).padStart(2,'0')}`,store=readStore();if(store[key]){$('monthSelect').value=key;loadMonth(key);renderMonthlyChart();renderBudgetPage();renderIncomePage();}else{alert(`No transactions are stored for ${monthLabel(key)}.`);}});
$('navHome').addEventListener('click',()=>showPage('home'));
$('navExpenses').addEventListener('click',()=>showPage('expenses'));
$('navBudget').addEventListener('click',()=>showPage('budget'));
$('navIncome').addEventListener('click',()=>showPage('income'));
$('navImport').addEventListener('click',()=>showPage('import'));
$('navManage').addEventListener('click',()=>showPage('manage'));
$('navHelp').addEventListener('click',()=>showPage('help'));
$('ruleCategoryFilter').addEventListener('change',renderRules);

$('addRuleButton').addEventListener('click',()=>{try{addRule($('ruleKeyword').value,$('ruleCategory').value);$('ruleKeyword').value='';$('ruleCategory').value='';if(state.month)loadMonth(state.month);}catch(e){alert(e.message);}});
$('exportRulesButton').addEventListener('click',()=>{const blob=new Blob([JSON.stringify(readRules(),null,2)],{type:'application/json'});const a=document.createElement('a');a.href=URL.createObjectURL(blob);a.download='Cardinal-merchant-rules.json';a.click();setTimeout(()=>URL.revokeObjectURL(a.href),0);});
$('importRulesInput').addEventListener('change',async e=>{const f=e.target.files[0];if(!f)return;try{const rules=JSON.parse(await f.text());if(!Array.isArray(rules)||rules.some(r=>!r.keyword||!r.category))throw new Error();writeRules(rules.map(r=>({keyword:normalizeRuleText(r.keyword),category:String(r.category).trim()})));renderRules();if(state.month)loadMonth(state.month);}catch{alert('The rule file is not valid.');}e.target.value='';});

// Complete backup export, validation, and restore
function exportCompleteState(){
  const backup={
    application:'Cardinal',
    formatVersion:5,
    exportedAt:new Date().toISOString(),
    months:readStore(),
    merchantRules:readRules(),
    categories:readCategories(),
    budgets:readBudgets(),
    bugReports:readBugReports()
  };
  const blob=new Blob([JSON.stringify(backup,null,2)],{type:'application/json'});
  const a=document.createElement('a');
  const date=new Date().toISOString().slice(0,10);
  a.href=URL.createObjectURL(blob);
  a.download=`Cardinal-complete-backup-${date}.json`;
  a.click();
  setTimeout(()=>URL.revokeObjectURL(a.href),0);
  $('status').className='status';
  $('status').textContent='Exported a complete Cardinal backup.';
}
function validateCompleteStateBackup(value){
  if(!value || typeof value!=='object' || Array.isArray(value)) throw new Error('The backup file is not valid.');
  if(value.application!=='Cardinal' || ![1,2,3,4,5].includes(value.formatVersion)) throw new Error('This is not a supported Cardinal backup file.');
  if(!value.months || typeof value.months!=='object' || Array.isArray(value.months)) throw new Error('The backup does not contain valid stored months.');
  if(!Array.isArray(value.merchantRules)) throw new Error('The backup does not contain valid merchant rules.');
  for(const [month,record] of Object.entries(value.months)){
    if(!/^\d{4}-\d{2}$/.test(month) || !record || !Array.isArray(record.headers) || !Array.isArray(record.rows)) throw new Error('The backup contains invalid transaction data.');
    if(record.rows.some(row=>!Array.isArray(row))) throw new Error('The backup contains an invalid transaction row.');
  }
  if(value.merchantRules.some(rule=>!rule || typeof rule.keyword!=='string' || !rule.keyword.trim() || typeof rule.category!=='string' || !rule.category.trim())) throw new Error('The backup contains invalid merchant rules.');
  return {
    months:value.months,
    merchantRules:value.merchantRules.map(rule=>({keyword:normalizeRuleText(rule.keyword),category:rule.category.trim()})),
    categories:Array.isArray(value.categories)?value.categories:[],
    budgets:value.budgets&&typeof value.budgets==='object'&&!Array.isArray(value.budgets)?value.budgets:{},
    bugReports:Array.isArray(value.bugReports)?value.bugReports:[]
  };
}
$('exportStateButton').addEventListener('click',event=>{event.preventDefault();event.stopPropagation();exportCompleteState();});
$('importStateInput').addEventListener('change',async e=>{
  const file=e.target.files[0];
  if(!file)return;
  try{
    const restored=validateCompleteStateBackup(JSON.parse(await file.text()));
    if(!confirm('Replace all current Cardinal transactions, categories, and merchant rules with this backup?')){e.target.value='';return;}
    writeStore(restored.months);
    writeRules(restored.merchantRules);
    writeCategories(restored.categories);
    writeBudgets(restored.budgets);
    writeBugReports(restored.bugReports);
    state.month=null; state.rows=[]; state.allRows=[]; state.groups=[]; state.slices=[]; state.selected=null; state.hovered=null;
    refreshMonthMenu();
    const month=$('monthSelect').value;
    if(month)loadMonth(month); else {$('dashboard').classList.add('hidden');$('status').className='status';$('status').textContent='The backup was imported. No stored months are available.';}
    renderCategories(); renderRules();
    $('status').className='status';
    $('status').textContent=`Imported complete backup from ${file.name}.`;
  }catch(error){
    $('status').className='status error';
    $('status').textContent=error.message || 'The backup file could not be imported.';
  }
  e.target.value='';
});

$('railDate').textContent=new Intl.DateTimeFormat(undefined,{month:'long',day:'numeric',year:'numeric'}).format(new Date());
writeCategories(readCategories());$('homeLast12Button').classList.add('active');renderExpectedIncomeSetting();renderDoNotCountRules();updateDailyImportReminder(); refreshMonthMenu(); if($('monthSelect').value)loadMonth($('monthSelect').value); showPage('home');
