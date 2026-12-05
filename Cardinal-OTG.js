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
function encodeBase64Url(value) {
  return Data.fromString(value).toBase64String().replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "")
}
function money(cents) {
  return new Intl.NumberFormat("en-US", {style:"currency", currency:"USD"}).format((Number(cents)||0)/100)
}

const fileManager = FileManager.local()
const cachePath = fileManager.joinPath(fileManager.documentsDirectory(), "Cardinal-OTG-LastScan.json")
let payload
let scannedAt
let encoded
try {
  encoded = args.queryParameters.data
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
    encoded = encodeBase64Url(JSON.stringify(payload))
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

// When Shortcuts supplies a category name, return text instead of opening the dashboard.
const shortcutInput = args.shortcutParameter
if (shortcutInput !== null && shortcutInput !== undefined && String(shortcutInput).trim() !== "") {
  const requestedCategory = String(shortcutInput).trim()
  const normalize = value => String(value || "")
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "")
  const requestedKey = normalize(requestedCategory)
  const budgets = payload.b || []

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

const web = new WebView()
const dashboardURL = "https://erdaquin.github.io/Cardinal/OTG/"
await web.loadURL(`${dashboardURL}?data=${encodeURIComponent(encoded)}&scannedAt=${encodeURIComponent(scannedAt)}`)
await web.present(true)
Script.complete()

})()
