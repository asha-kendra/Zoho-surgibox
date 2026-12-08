const https = require("https");
const { URLSearchParams } = require("url");

const ORG_ID = "921165551";

let cachedToken = null;
let tokenExpiry = 0;

function httpsPost(hostname, path, data, headers = {}) {
  return new Promise((resolve, reject) => {
    const body = typeof data === "string" ? data : JSON.stringify(data);
    const req = https.request(
      { hostname, path, method: "POST", headers: { "Content-Length": Buffer.byteLength(body), ...headers } },
      (res) => {
        let raw = "";
        res.on("data", (c) => (raw += c));
        res.on("end", () => { try { resolve(JSON.parse(raw)); } catch (e) { resolve(raw); } });
      }
    );
    req.on("error", reject);
    req.write(body);
    req.end();
  });
}

function httpsGet(hostname, path, headers = {}) {
  return new Promise((resolve, reject) => {
    const req = https.request({ hostname, path, method: "GET", headers }, (res) => {
      let raw = "";
      res.on("data", (c) => (raw += c));
      res.on("end", () => { try { resolve(JSON.parse(raw)); } catch (e) { resolve(raw); } });
    });
    req.on("error", reject);
    req.end();
  });
}

async function getAccessToken() {
  if (cachedToken && Date.now() < tokenExpiry) return cachedToken;
  const params = new URLSearchParams({
    refresh_token: process.env.ZOHO_REFRESH_TOKEN,
    client_id:     process.env.ZOHO_CLIENT_ID,
    client_secret: process.env.ZOHO_CLIENT_SECRET,
    grant_type:    "refresh_token",
  }).toString();
  const data = await httpsPost("accounts.zoho.com", "/oauth/v2/token", params, {
    "Content-Type": "application/x-www-form-urlencoded",
  });
  cachedToken = data.access_token;
  tokenExpiry = Date.now() + (data.expires_in - 60) * 1000;
  return cachedToken;
}

async function zohoGet(path) {
  const token = await getAccessToken();
  const fullPath = `/inventory/v1${path}${path.includes("?") ? "&" : "?"}organization_id=${ORG_ID}`;
  return httpsGet("www.zohoapis.com", fullPath, { Authorization: `Zoho-oauthtoken ${token}` });
}

async function getPackageDetails(id) {
  const data = await zohoGet(`/packages/${id}`);
  if (!data.package) throw new Error(`Package not found: ${id}`);
  return data.package;
}

async function getShipmentOrder(id) {
  const data = await zohoGet(`/shipmentorders/${id}`);
  if (!data.shipmentorder) throw new Error(`Shipment order not found: ${id}`);
  return data.shipmentorder;
}

async function getSalesOrder(id) {
  const data = await zohoGet(`/salesorders/${id}`);
  if (!data.salesorder) throw new Error(`Sales order not found: ${id}`);
  return data.salesorder;
}

async function getContact(id) {
  const data = await zohoGet(`/contacts/${id}`);
  if (!data.contact) throw new Error(`Contact not found: ${id}`);
  return data.contact;
}

// ── HTML helpers ───────────────────────────────────────────

function esc(s) {
  if (s == null) return "";
  return String(s)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function fmtDate(d) {
  if (!d) return "—";
  try {
    return new Date(d).toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" });
  } catch { return d; }
}

function fmtAddr(addr) {
  if (!addr) return "—";
  return [
    addr.attention, addr.address, addr.street2,
    [addr.city, addr.state].filter(Boolean).join(", "),
    addr.zip, addr.country,
  ].filter(Boolean).map(esc).join("<br>");
}

// ── Package Slip HTML ─────────────────────────────────────

function packageSlipHtml(pkg, so, contact) {
  const customerName = esc(contact.contact_name || so.customer_name || "—");
  const billAddr = fmtAddr(so.billing_address || contact.billing_address);
  const shipAddr = fmtAddr(so.shipping_address || contact.shipping_address || so.billing_address);

  const dim   = pkg.dimensions || {};
  const wt    = pkg.weight || {};
  const dUnit = dim.unit || "cm";
  const wUnit = wt.unit || "kg";
  const hasD  = (v) => v != null && v !== 0 && v !== "0";
  const dimStr = (hasD(dim.length) || hasD(dim.width) || hasD(dim.height))
    ? `${dim.length || 0} × ${dim.width || 0} × ${dim.height || 0} ${dUnit}` : "—";
  const netWt   = wt.net_weight   != null ? `${wt.net_weight} ${wUnit}` : "—";
  const grossWt = wt.gross_weight != null ? `${wt.gross_weight} ${wUnit}` : "—";
  const carrier = esc(pkg.carrier || pkg.delivery_method || "—");

  const soItems = {};
  (so.line_items || []).forEach(li => { soItems[li.line_item_id] = li; });

  const itemRows = (pkg.line_items || []).map((li, i) => {
    const soLi   = soItems[li.so_line_item_id] || {};
    const qty    = li.quantity != null ? li.quantity : (soLi.quantity ?? "—");
    const hs     = esc(soLi.hsn_or_sac || li.hsn_or_sac || "—");
    const origin = esc(
      soLi.custom_fields?.find(f => f.label?.toLowerCase().includes("origin"))?.value
      || li.country_of_origin || "—"
    );
    const name   = esc(li.name || soLi.name || "—");
    const desc   = esc(soLi.description || li.description || "");
    const unit   = esc(soLi.unit || li.unit || "");
    return `<tr>
      <td class="c">${i + 1}</td>
      <td><strong>${name}</strong>${desc ? `<br><span style="color:#555;font-size:0.88em;">${desc}</span>` : ""}</td>
      <td class="c">${hs}</td>
      <td class="c">${origin}</td>
      <td class="r">${qty}${unit ? `<br><span style="color:#888;font-size:10.5px;">${unit}</span>` : ""}</td>
    </tr>`;
  }).join("") || `<tr><td colspan="5" style="text-align:center;color:#999;padding:20px;">No items</td></tr>`;

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8"/>
<meta name="viewport" content="width=device-width,initial-scale=1.0"/>
<title>SurgiBox — Package Slip ${esc(pkg.package_number)}</title>
<style>
*,*::before,*::after{box-sizing:border-box;margin:0;padding:0}
:root{--red:#C8102E;--ink:#1A1A1A;--body:#333;--muted:#666;--rule:#CCC;--light:#F5F5F5;--white:#FFF}
.action-bar{position:fixed;top:0;left:0;right:0;z-index:100;background:#fff;border-bottom:1px solid #e0e0e0;display:flex;align-items:center;gap:10px;padding:10px 24px;box-shadow:0 1px 4px rgba(0,0,0,.08)}
.bar-brand{display:flex;align-items:center;gap:10px;flex:1}
.bar-pkg{font-size:13px;color:var(--muted)}
.bar-pkg strong{color:var(--ink)}
.btn{display:inline-flex;align-items:center;gap:7px;padding:8px 16px;border-radius:6px;font-size:13px;font-weight:600;cursor:pointer;border:1.5px solid var(--rule);background:#fff;color:var(--ink);font-family:inherit;white-space:nowrap}
.btn:hover{background:var(--light)}
body{background:#E8E8E8;font-family:Arial,Helvetica,sans-serif;font-size:13px;color:var(--body);padding-top:56px}
.wrap{padding:24px 16px 40px}
.page{background:#fff;width:100%;max-width:780px;margin:0 auto 24px;padding:48px 52px;box-shadow:0 2px 12px rgba(0,0,0,.15)}
.doc-header{display:flex;justify-content:space-between;align-items:center;margin-bottom:32px;gap:20px}
.logo-wrap{flex:1}
.logo-img{display:block;height:56px;width:auto}
.doc-title{flex:1;text-align:center;font-size:18px;font-weight:700;letter-spacing:0.5px;text-transform:uppercase;color:var(--ink)}
.company-address{flex:1;text-align:right;font-size:12px;line-height:1.7;color:var(--body)}
.company-address strong{font-size:13px;font-weight:700;color:var(--ink)}
.doc-meta{display:grid;grid-template-columns:1fr 1fr;gap:24px;margin-bottom:28px}
.addr-label{font-size:12px;color:var(--muted);margin-bottom:4px}
.addr-name{font-size:14px;font-weight:700;color:var(--ink);margin-bottom:4px}
.addr-text{font-size:12px;line-height:1.75;color:var(--body)}
.meta-table{width:100%;border-collapse:collapse;font-size:12px;margin-bottom:16px}
.meta-table th{background:var(--light);font-weight:700;color:var(--ink);padding:6px 10px;border:1px solid var(--rule);text-align:left;white-space:nowrap}
.meta-table td{padding:6px 10px;border:1px solid var(--rule);color:var(--body)}
.items-table{width:100%;border-collapse:collapse;font-size:12px;margin-bottom:16px}
.items-table th{background:var(--light);font-weight:700;color:var(--ink);padding:9px 10px;border:1px solid var(--rule);text-align:left;white-space:nowrap}
.items-table th.r{text-align:right}
.items-table td{padding:10px;border:1px solid var(--rule);vertical-align:top;color:var(--body);line-height:1.55}
.items-table td.r{text-align:right}
.items-table td.c{text-align:center}
.page-rule{border:none;border-top:1px solid var(--rule);margin-top:40px}
@media print{
  body{background:#fff;padding-top:0}
  .action-bar{display:none!important}
  .wrap{padding:0}
  .page{box-shadow:none;max-width:100%;margin:0;padding:32px}
}
</style>
</head>
<body>

<div class="action-bar">
  <div class="bar-brand">
    <img src="https://surgibox-package-slip-929129890.development.catalystserverless.com/app/assets/logo.jpg" alt="SurgiBox" style="height:40px;width:auto;display:block;">
    <span class="bar-pkg">Package Slip &nbsp;·&nbsp; <strong>${esc(pkg.package_number)}</strong></span>
  </div>
  <button class="btn" onclick="window.print()">
    <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M4 5V2h8v3M3 11H1V7a1 1 0 011-1h12a1 1 0 011 1v4h-2M4 9h8v5H4z"/></svg>
    Print / Save PDF
  </button>
</div>

<div class="wrap">
<div class="page">

  <div class="doc-header">
    <div class="logo-wrap">
      <img src="https://surgibox-package-slip-929129890.development.catalystserverless.com/app/assets/logo.jpg" alt="SurgiBox" class="logo-img">
    </div>
    <div class="doc-title">Package Slip</div>
    <div class="company-address">
      <strong>SurgiBox Inc</strong><br>
      1035 Cambridge Street, C/O Geek Offices<br>
      Cambridge Massachusetts<br>
      U.S.A - 02141<br>
      Email: sales@surgibox.com
    </div>
  </div>

  <div class="doc-meta">
    <div>
      <div class="addr-label">Bill To</div>
      <div class="addr-name">${customerName}</div>
      <div class="addr-text">${billAddr}</div>
    </div>
    <div>
      <div class="addr-label">Ship To</div>
      <div class="addr-name">${customerName}</div>
      <div class="addr-text">${shipAddr}</div>
    </div>
  </div>

  <table class="meta-table">
    <thead><tr>
      <th>Sales Order#</th><th>Order Date</th><th>Package Date</th><th>Ref#</th><th>Package#</th>
    </tr></thead>
    <tbody><tr>
      <td>${esc(so.salesorder_number)}</td>
      <td>${fmtDate(so.date)}</td>
      <td>${fmtDate(pkg.date)}</td>
      <td>${esc(so.reference_number || "—")}</td>
      <td>${esc(pkg.package_number)}</td>
    </tr></tbody>
  </table>

  <table class="items-table" style="margin-bottom:16px;">
    <thead><tr>
      <th>Dimensions (L × W × H)</th><th>Net Weight</th><th>Gross Weight</th><th>Carrier</th>
    </tr></thead>
    <tbody><tr>
      <td>${esc(dimStr)}</td><td>${esc(netWt)}</td><td>${esc(grossWt)}</td><td>${carrier}</td>
    </tr></tbody>
  </table>

  <table class="items-table">
    <thead><tr>
      <th style="width:28px;">#</th>
      <th>Item &amp; Description</th>
      <th style="width:72px;">HS Code</th>
      <th style="width:100px;">Country of Origin</th>
      <th style="width:52px;" class="r">Qty</th>
    </tr></thead>
    <tbody>${itemRows}</tbody>
  </table>

  <hr class="page-rule">

</div>
</div>
</body>
</html>`;
}

// ── Shipment Order HTML ───────────────────────────────────

function shipmentOrderHtml(shipment, so, contact) {
  const customerName = esc(contact.contact_name || so.customer_name || "—");
  const billAddr = fmtAddr(contact.billing_address || so.billing_address);
  const shipAddrObj = shipment.shipping_address || so.shipping_address;
  const shipAddr = fmtAddr(shipAddrObj);
  const shipName = esc((shipAddrObj && shipAddrObj.attention) || contact.contact_name || "—");

  const pkg    = (shipment.packages && shipment.packages[0]) || shipment;
  const dim    = pkg.dimensions || {};
  const wt     = pkg.weight || {};
  const dUnit  = dim.unit || "";
  const wUnit  = wt.unit || "kg";
  const dimStr = (dim.length || dim.width || dim.height)
    ? `${dim.length || "—"} × ${dim.width || "—"} × ${dim.height || "—"}${dUnit ? " " + dUnit : ""}` : "—";
  const netWt   = wt.net_weight   != null ? `${wt.net_weight} ${wUnit}`   : (shipment.net_weight   != null ? `${shipment.net_weight} ${wUnit}`   : "—");
  const grossWt = wt.gross_weight != null ? `${wt.gross_weight} ${wUnit}` : (shipment.gross_weight != null ? `${shipment.gross_weight} ${wUnit}` : "—");

  const items = shipment.line_items || so.line_items || [];
  const itemRows = items.map((it, i) => {
    const qtyOrdered = it.quantity_ordered != null ? it.quantity_ordered : (it.quantity ?? "—");
    const qtyShipped = it.quantity_shipped != null ? it.quantity_shipped : (it.quantity ?? "—");
    const hs     = esc(it.hsn_or_sac || "—");
    const origin = esc(it.country_of_origin || "—");
    const name   = esc(it.name || it.item_name || "—");
    const desc   = esc(it.description || "");
    return `<tr>
      <td class="c">${i + 1}</td>
      <td><strong>${name}</strong>${desc ? `<br><span style="color:#555;font-size:0.88em;">${desc}</span>` : ""}</td>
      <td class="c">${hs}</td>
      <td class="c">${origin}</td>
      <td class="r">${qtyOrdered}</td>
      <td class="r">${qtyShipped}</td>
    </tr>`;
  }).join("") || `<tr><td colspan="6" style="text-align:center;color:#999;padding:20px;">No items</td></tr>`;

  const notes = esc(shipment.notes || so.notes || "");

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8"/>
<meta name="viewport" content="width=device-width,initial-scale=1.0"/>
<title>SurgiBox — Shipment Order ${esc(shipment.shipment_number)}</title>
<style>
*,*::before,*::after{box-sizing:border-box;margin:0;padding:0}
:root{--red:#C8102E;--ink:#1A1A1A;--body:#333;--muted:#666;--rule:#CCC;--light:#F5F5F5;--white:#FFF}
.action-bar{position:fixed;top:0;left:0;right:0;z-index:100;background:#fff;border-bottom:1px solid #e0e0e0;display:flex;align-items:center;gap:10px;padding:10px 24px;box-shadow:0 1px 4px rgba(0,0,0,.08)}
.bar-brand{display:flex;align-items:center;gap:10px;flex:1}
.bar-label{font-size:13px;color:var(--muted)}
.bar-label strong{color:var(--ink)}
.btn{display:inline-flex;align-items:center;gap:7px;padding:8px 16px;border-radius:6px;font-size:13px;font-weight:600;cursor:pointer;border:1.5px solid var(--rule);background:#fff;color:var(--ink);font-family:inherit;white-space:nowrap}
.btn:hover{background:var(--light)}
body{background:#E8E8E8;font-family:Arial,Helvetica,sans-serif;font-size:13px;color:var(--body);padding-top:56px}
.wrap{padding:24px 16px 40px}
.page{background:#fff;width:100%;max-width:780px;margin:0 auto 24px;padding:48px 52px;box-shadow:0 2px 12px rgba(0,0,0,.15)}
.doc-header{display:flex;justify-content:space-between;align-items:center;margin-bottom:32px;gap:20px}
.logo-wrap{flex:1}
.logo-img{display:block;height:56px;width:auto}
.doc-title{flex:1;text-align:center;font-size:18px;font-weight:700;letter-spacing:0.5px;text-transform:uppercase;color:var(--ink)}
.company-address{flex:1;text-align:right;font-size:12px;line-height:1.7;color:var(--body)}
.company-address strong{font-size:13px;font-weight:700;color:var(--ink)}
.doc-meta{display:grid;grid-template-columns:1fr 1fr;gap:24px;margin-bottom:28px}
.addr-label{font-size:12px;color:var(--muted);margin-bottom:4px}
.addr-name{font-size:14px;font-weight:700;color:var(--ink);margin-bottom:4px}
.addr-text{font-size:12px;line-height:1.75;color:var(--body)}
.slip-table{width:100%;border-collapse:collapse;font-size:12px;margin-bottom:16px}
.slip-table th{background:var(--light);font-weight:700;color:var(--ink);padding:8px 10px;border:1px solid var(--rule);text-align:left;white-space:nowrap}
.slip-table th.r{text-align:right}
.slip-table td{padding:8px 10px;border:1px solid var(--rule);color:var(--body);vertical-align:top;line-height:1.55}
.slip-table td.r{text-align:right}
.slip-table td.c{text-align:center}
.tracking-box{border:1px solid var(--rule);border-radius:4px;padding:14px 16px;margin-bottom:16px;background:var(--light);display:grid;grid-template-columns:repeat(3,1fr);gap:12px}
.tracking-field label{display:block;font-size:11px;text-transform:uppercase;letter-spacing:0.3px;color:var(--muted);margin-bottom:3px}
.tracking-field span{font-size:13px;font-weight:700;color:var(--ink)}
@media print{
  body{background:#fff;padding-top:0}
  .action-bar{display:none!important}
  .wrap{padding:0}
  .page{box-shadow:none;max-width:100%;margin:0;padding:32px}
}
</style>
</head>
<body>

<div class="action-bar">
  <div class="bar-brand">
    <img src="https://surgibox-package-slip-929129890.development.catalystserverless.com/app/assets/logo.jpg" alt="SurgiBox" style="height:40px;width:auto;display:block;">
    <span class="bar-label">Shipment Order &nbsp;·&nbsp; <strong>${esc(shipment.shipment_number)}</strong></span>
  </div>
  <button class="btn" onclick="window.print()">
    <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M4 5V2h8v3M3 11H1V7a1 1 0 011-1h12a1 1 0 011 1v4h-2M4 9h8v5H4z"/></svg>
    Print / Save PDF
  </button>
</div>

<div class="wrap">
<div class="page">

  <div class="doc-header">
    <div class="logo-wrap">
      <img src="https://surgibox-package-slip-929129890.development.catalystserverless.com/app/assets/logo.jpg" alt="SurgiBox" class="logo-img">
    </div>
    <div class="doc-title">Shipment Order</div>
    <div class="company-address">
      <strong>SurgiBox Inc</strong><br>
      1035 Cambridge Street, C/O Geek Offices<br>
      Cambridge Massachusetts<br>
      U.S.A - 02141<br>
      Email: sales@surgibox.com
    </div>
  </div>

  <div class="doc-meta">
    <div>
      <div class="addr-label">Bill To</div>
      <div class="addr-name">${customerName}</div>
      <div class="addr-text">${billAddr}</div>
    </div>
    <div>
      <div class="addr-label">Ship To</div>
      <div class="addr-name">${shipName}</div>
      <div class="addr-text">${shipAddr}</div>
    </div>
  </div>

  <table class="slip-table">
    <thead><tr>
      <th>Sales Order#</th><th>Shipment#</th><th>Order Date</th><th>Shipment Date</th><th>Delivery Date</th><th>Ref#</th>
    </tr></thead>
    <tbody><tr>
      <td>${esc(so.salesorder_number)}</td>
      <td>${esc(shipment.shipment_number)}</td>
      <td>${fmtDate(so.date)}</td>
      <td>${fmtDate(shipment.date)}</td>
      <td>${fmtDate(shipment.delivery_date) || "—"}</td>
      <td>${esc(so.reference_number || "—")}</td>
    </tr></tbody>
  </table>

  <div class="tracking-box">
    <div class="tracking-field"><label>Carrier</label><span>${esc(shipment.carrier || "—")}</span></div>
    <div class="tracking-field"><label>Tracking Number</label><span>${esc(shipment.tracking_number || "—")}</span></div>
    <div class="tracking-field"><label>Shipping Method</label><span>${esc(shipment.shipping_service || shipment.delivery_method || "—")}</span></div>
  </div>

  <table class="slip-table">
    <thead><tr>
      <th>Dimensions (L × W × H)</th><th class="r">Net Weight</th><th class="r">Gross Weight</th>
    </tr></thead>
    <tbody><tr>
      <td>${esc(dimStr)}</td><td class="r">${esc(netWt)}</td><td class="r">${esc(grossWt)}</td>
    </tr></tbody>
  </table>

  <table class="slip-table">
    <thead><tr>
      <th style="width:32px;">#</th>
      <th>Item &amp; Description</th>
      <th style="width:72px;">HS Code</th>
      <th style="width:100px;">Country of Origin</th>
      <th style="width:64px;" class="r">Qty Ordered</th>
      <th style="width:64px;" class="r">Qty Shipped</th>
    </tr></thead>
    <tbody>${itemRows}</tbody>
  </table>

  ${notes ? `<div style="margin-top:24px;font-size:12px;"><div style="font-weight:700;color:var(--ink);margin-bottom:4px;">Notes</div><div style="color:var(--body);line-height:1.75;">${notes}</div></div>` : ""}

</div>
</div>
</body>
</html>`;
}

// ── Express app ────────────────────────────────────────────

const express = require("express");
const app = express();
app.use(express.json());

app.use((req, res, next) => {
  res.set("Access-Control-Allow-Origin", "*");
  res.set("Access-Control-Allow-Methods", "GET, OPTIONS");
  res.set("Access-Control-Allow-Headers", "Content-Type");
  if (req.method === "OPTIONS") return res.status(204).send("");
  next();
});

app.use(async (req, res) => {
  if (req.method !== "GET") return res.status(405).send("Method not allowed");

  const { package_id, shipment_id } = req.query;

  if (package_id) {
    try {
      const pkg     = await getPackageDetails(package_id);
      const so      = await getSalesOrder(pkg.salesorder_id);
      const contact = await getContact(so.customer_id);
      res.set("Content-Type", "text/html");
      return res.status(200).send(packageSlipHtml(pkg, so, contact));
    } catch (err) {
      console.error(err.message);
      return res.status(500).send(`<h2 style="font-family:Arial;color:#C8102E;padding:40px;">Error: ${esc(err.message)}</h2>`);
    }
  }

  if (shipment_id) {
    try {
      const shipment = await getShipmentOrder(shipment_id);
      const so       = await getSalesOrder(shipment.salesorder_id);
      const contact  = await getContact(so.customer_id);
      res.set("Content-Type", "text/html");
      return res.status(200).send(shipmentOrderHtml(shipment, so, contact));
    } catch (err) {
      console.error(err.message);
      return res.status(500).send(`<h2 style="font-family:Arial;color:#C8102E;padding:40px;">Error: ${esc(err.message)}</h2>`);
    }
  }

  return res.status(400).send(`<h2 style="font-family:Arial;padding:40px;">package_id or shipment_id query parameter is required</h2>`);
});

module.exports = app;
