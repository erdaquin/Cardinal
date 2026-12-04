// Variables used by Scriptable.
// These must be at the very top of the file. Do not edit.
// icon-color: purple; icon-glyph: sf:wand.and.stars;
await (async () => {
// Cardinal-OTG
// Read-only Scriptable dashboard. Data arrives from Cardinal through args.queryParameters.data.

function decodeBase64Url(value) {
  const base64 = value.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - value.length % 4) % 4)
  return Data.fromBase64String(base64).toRawString()
}
function esc(value) {
  return String(value ?? "").replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]))
}
function money(cents) {
  return new Intl.NumberFormat("en-US", {style:"currency", currency:"USD"}).format((Number(cents)||0)/100)
}
function monthName(key) {
  const [y,m] = key.split("-").map(Number)
  return new Date(y,m-1,1).toLocaleDateString("en-US", {month:"long", year:"numeric"})
}
function dateName(compact) {
  const s=String(compact||"")
  if(!/^\d{8}$/.test(s)) return s
  return `${s.slice(4,6)}/${s.slice(6,8)}/${s.slice(0,4)}`
}

const fileManager = FileManager.local()
const cachePath = fileManager.joinPath(fileManager.documentsDirectory(), "Cardinal-OTG-LastScan.json")
let payload
let scannedAt
try {
  const encoded = args.queryParameters.data
  if (encoded) {
    payload = JSON.parse(decodeBase64Url(encoded))
    if (payload.v !== 1 || !Array.isArray(payload.s)) throw new Error("This Cardinal OTG payload is not supported.")
    scannedAt = new Date().toISOString()
    fileManager.writeString(cachePath, JSON.stringify({scannedAt, payload}, null, 2))
  } else {
    if (!fileManager.fileExists(cachePath)) throw new Error("No saved scan is available. Scan a Cardinal OTG QR code first.")
    const cached = JSON.parse(fileManager.readString(cachePath))
    payload = cached.payload || cached
    scannedAt = cached.scannedAt || fileManager.modificationDate(cachePath).toISOString()
    if (payload.v !== 1 || !Array.isArray(payload.s)) throw new Error("Cardinal-OTG-LastScan.json is not supported.")
  }
} catch (error) {
  const alert = new Alert()
  alert.title = "Cardinal OTG"
  alert.message = error.message
  alert.addAction("Close")
  await alert.present()
  Script.complete()
  return
}
const scannedLabel = new Date(scannedAt).toLocaleString("en-US", {
  year:"numeric", month:"long", day:"numeric", hour:"numeric", minute:"2-digit", second:"2-digit", timeZoneName:"short"
})

const [spent,income,count,categoryCount,expected,budgeted,remaining] = payload.s
const categories = payload.c || []
const transactions = payload.t || []
const budgets = payload.b || []

// When Shortcuts supplies a category name, return text instead of opening the dashboard.
const shortcutInput = args.shortcutParameter
if (shortcutInput !== null && shortcutInput !== undefined && String(shortcutInput).trim() !== "") {
  const requestedCategory = String(shortcutInput).trim()
  const normalize = value => String(value || "")
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "")
  const requestedKey = normalize(requestedCategory)

  const exactMatches = budgets.filter(b => normalize(b[0]) === requestedKey)
  const partialMatches = budgets.filter(b => {
    const budgetKey = normalize(b[0])
    return budgetKey.includes(requestedKey) || requestedKey.includes(budgetKey)
  })
  const matches = exactMatches.length ? exactMatches : partialMatches

  let response
  if (matches.length === 0) {
    response = `No budget category matched ${requestedCategory}.`
  } else if (matches.length > 1) {
    const names = matches.slice(0, 5).map(b => b[0]).join(", ")
    response = `More than one budget category matched ${requestedCategory}: ${names}. Please use the full category name.`
  } else {
    const [categoryName, budgetedValue, usedValue] = matches[0]
    const budgetedCents = Number(budgetedValue) || 0
    const usedCents = Number(usedValue) || 0
    const remainingCents = budgetedCents - usedCents

    response = remainingCents >= 0
      ? `${categoryName} has used ${money(usedCents)} and has ${money(remainingCents)} remaining from ${money(budgetedCents)} budgeted.`
      : `${categoryName} has used ${money(usedCents)} and is ${money(Math.abs(remainingCents))} over the ${money(budgetedCents)} budget.`
  }

  Script.setShortcutOutput(response)
  Script.complete()
  return
}
const total = Math.max(1, categories.reduce((s,c)=>s+(c[1]||0),0))
let angle=0
const stops=[]
for(const c of categories){const start=angle;angle+=c[1]/total*360;stops.push(`${c[2]||"#777"} ${start.toFixed(2)}deg ${angle.toFixed(2)}deg`)}
const pie=stops.length?`conic-gradient(${stops.join(",")})`:"#ddd"
const categoryHTML=categories.map(c=>`<div class="legend-row"><i style="background:${esc(c[2])}"></i><span>${esc(c[0])}</span><b>${money(c[1])}</b></div>`).join("")
const budgetHTML=budgets.length?budgets.map(b=>{const pct=b[1]>0?Math.round(b[2]/b[1]*100):0;return `<div class="budget-row"><div><b>${esc(b[0])}</b><span>${money(b[2])} / ${money(b[1])}</span></div><div class="bar"><i class="${pct>100?'over':''}" style="width:${Math.min(100,pct)}%"></i></div><small>${pct}%</small></div>`}).join(""):`<p class="empty">No category budgets were included.</p>`
const transactionHTML=transactions.length?transactions.map(t=>`<tr><td>${dateName(t[0])}</td><td>${esc(t[1])}</td><td>${esc(categories[t[2]]?.[0]||"Uncategorized")}</td><td>${money(t[3])}</td></tr>`).join(""):`<tr><td colspan="4" class="empty">No transactions were included.</td></tr>`
const html=`<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1,viewport-fit=cover"><style>
:root{color-scheme:light;--red:#922530;--line:#c8c8c8;--soft:#efefef}*{box-sizing:border-box}html,body{margin:0;width:100%;min-width:100%;max-width:none;overflow-x:hidden}body{background:#ddd;font:14px -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;color:#111}header{display:block;width:100%;max-width:none;margin:0;padding:calc(16px + env(safe-area-inset-top)) 16px 16px;background:linear-gradient(90deg,#7e1823,#c65d67);color:#fff}h1{margin:0;font-size:25px}header p{margin:4px 0 0}.wrap{width:100%;max-width:none;margin:0;padding:12px;display:grid;gap:12px}.cards{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px}.card,.panel{background:#fff;border:1px solid #aaa;border-radius:8px}.card{padding:12px}.card span{display:block;color:#555;font-size:11px;text-transform:uppercase}.card b{display:block;margin-top:3px;font-size:20px}.panel{padding:12px}h2{font-size:16px;margin:0 0 10px}.pie-grid{display:grid;grid-template-columns:140px minmax(0,1fr);gap:14px;align-items:center}.pie{width:140px;aspect-ratio:1;border-radius:50%;background:${pie};position:relative}.pie:after{content:"${money(spent)}";position:absolute;inset:30px;border-radius:50%;background:#fff;display:grid;place-items:center;font-weight:700;font-size:15px}.legend{display:grid;gap:6px;min-width:0}.legend-row{display:grid;grid-template-columns:12px minmax(0,1fr) auto;gap:7px;align-items:center}.legend-row i{width:12px;height:12px;border:1px solid #777}.budget-row{display:grid;grid-template-columns:minmax(0,1fr) max-content;gap:5px 10px;margin:10px 0;min-width:0}.budget-row>div:first-child{display:grid;grid-template-columns:minmax(0,1fr) auto;align-items:baseline;gap:6px 12px;grid-column:1/-1;min-width:0}.budget-row b{min-width:0;overflow-wrap:anywhere}.budget-row span{color:#555;min-width:0;text-align:right;white-space:normal;overflow-wrap:anywhere;font-variant-numeric:tabular-nums}.bar{height:13px;border:1px solid #888;background:#eee}.bar i{display:block;height:100%;background:#666}.bar i.over{background:var(--red)}small{text-align:right}table{width:100%;border-collapse:collapse;font-size:12px}th,td{padding:7px 5px;border-bottom:1px solid var(--line);text-align:left}th{background:var(--soft);position:sticky;top:0}td:last-child,th:last-child{text-align:right;white-space:nowrap}td:nth-child(2){max-width:180px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.table-wrap{overflow:auto;max-height:48vh;border:1px solid var(--line)}.empty{text-align:center;color:#666;padding:18px}/* Keep every dashboard section inside the visible WebView width. */
html{width:100%;max-width:100%;overflow-x:hidden}
body{width:100%;max-width:100%;min-width:0;overflow-x:hidden}
header,.wrap,.cards,.card,.panel,.pie-grid,.legend,.budget-row,.table-wrap{min-width:0;max-width:100%}
.wrap{width:100%;overflow:hidden}
.card,.panel{width:100%;overflow:hidden}
.card b{font-size:clamp(16px,5vw,20px);overflow-wrap:anywhere;word-break:break-word}
.pie-grid{width:100%;grid-template-columns:minmax(0,140px) minmax(0,1fr)}
.pie{width:min(140px,100%)}
.legend-row{min-width:0;width:100%;grid-template-columns:12px minmax(0,1fr) minmax(0,max-content)}
.legend-row span,.legend-row b{min-width:0;overflow-wrap:anywhere}
.legend-row b{text-align:right;max-width:100%;font-variant-numeric:tabular-nums}
.budget-row>div:first-child{display:flex;align-items:baseline;justify-content:space-between;gap:8px;min-width:0}
.budget-row b{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.budget-row span{flex:0 0 auto;max-width:none;white-space:nowrap;overflow-wrap:normal;word-break:normal;text-align:right;font-size:clamp(10px,3vw,14px);font-variant-numeric:tabular-nums}
.table-wrap{width:100%;overflow-x:auto;-webkit-overflow-scrolling:touch}
table{min-width:520px;max-width:none}
@media(max-width:430px){
  .wrap{padding:10px;gap:10px}
  .cards{gap:7px}
  .card{padding:10px}
  .pie-grid{grid-template-columns:1fr}
  .pie{margin:auto}
  .legend-row{font-size:12px}
  .budget-row>div:first-child{display:flex;align-items:baseline;justify-content:space-between;gap:6px}
  .budget-row span{white-space:nowrap;text-align:right;font-size:clamp(10px,2.9vw,13px)}
}
</style></head><body><header><h1>Cardinal OTG</h1><p>${esc(scannedLabel)}</p></header><main class="wrap"><section class="cards"><div class="card"><span>Expenses</span><b>${money(spent)}</b></div><div class="card"><span>Income</span><b>${money(income)}</b></div><div class="card"><span>Transactions</span><b>${count}</b></div><div class="card"><span>Categories</span><b>${categoryCount}</b></div><div class="card"><span>Expected income</span><b>${money(expected)}</b></div><div class="card"><span>Remaining</span><b>${money(remaining)}</b></div><div class="card"><span>Income budgeted</span><b>${money(budgeted)}</b></div><div class="card"><span>Included recent rows</span><b>${transactions.length}</b></div></section><section class="panel"><h2>Expense categories</h2><div class="pie-grid"><div class="pie"></div><div class="legend">${categoryHTML}</div></div></section><section class="panel"><h2>Category budgets</h2>${budgetHTML}</section><section class="panel"><h2>Most recent transactions</h2><div class="table-wrap"><table><thead><tr><th>Date</th><th>Description</th><th>Category</th><th>Amount</th></tr></thead><tbody>${transactionHTML}</tbody></table></div></section></main></body></html>`
const web = new WebView()
await web.loadHTML(html)
await web.present(true)
Script.complete()

})()
