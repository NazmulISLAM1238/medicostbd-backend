/**
 * Local SPG (Sonali Payment Gateway) simulator.
 * ============================================
 * Sonali Bank does not publish a public sandbox or test credentials; the real
 * gateway is available only after onboarding with Sonali Bank IT. To let
 * developers exercise the full SPG flow (init → hosted page → callback →
 * server-to-server verify → receipt), this module implements the SPG contract
 * against in-memory transactions.
 *
 * HARD GUARDS — this simulator:
 *   • only mounts when SONALI_SIMULATION=true AND NODE_ENV !== "production";
 *   • only answers on localhost origins configured via SONALI_GATEWAY_BASE_URL;
 *   • clearly labels itself as a simulation on every page and payment result
 *     (senderBank shows "Sonali Pay (Simulation)" on receipts);
 *   • never charges anyone. Real payments require the bank's credentials.
 *
 * In production it is never mounted, and the SONALI_* HTTPS checks in
 * getSonaliConfig() keep the gateway disabled until real credentials exist.
 */

import { Router } from "express";
import { randomBytes } from "node:crypto";

export function sonaliSimulationEnabled(): boolean {
  return (
    process.env.SONALI_SIMULATION === "true" &&
    process.env.NODE_ENV !== "production"
  );
}

export function isLocalHostname(hostname: string): boolean {
  const host = hostname.toLowerCase();
  return (
    host === "localhost" ||
    host === "127.0.0.1" ||
    host === "[::1]" ||
    host.endsWith(".localhost")
  );
}

interface SimTxn {
  tranId: string;
  valId: string;
  amount: string;
  currency: string;
  valueA: string;
  customerName: string;
  channel?: string;
  state: "initiated" | "success" | "failed" | "cancelled";
  createdAt: number;
}

const txns = new Map<string, SimTxn>();
const MAX_TXNS = 500;

function remember(txn: SimTxn) {
  if (txns.size >= MAX_TXNS) {
    const oldest = [...txns.values()].sort((a, b) => a.createdAt - b.createdAt)[0];
    if (oldest) txns.delete(oldest.tranId);
  }
  txns.set(txn.tranId, txn);
}

function esc(value: unknown): string {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function baseUrl(): string {
  return (process.env.SONALI_GATEWAY_BASE_URL ?? "http://localhost:8000").replace(/\/+$/, "");
}

// ── GET /checkout — simulated bank-hosted payment page ───────────────────
// Layout mirrors the original Sonali Payment Gateway screen (navy + amber,
// 4 tabs with channel grid). It is a clearly-labeled local simulator.
// Brand logos are served from the frontend (public/brands/*.svg) — same origin
// in production; PUBLIC_APP_URL points at the frontend in local development.
function brandLogoBase(): string {
  return (process.env.PUBLIC_APP_URL ?? "http://localhost:3000").replace(/\/+$/, "") + "/brands";
}
const SPG_LOGO_BASE = brandLogoBase();

const CHANNELS_BY_TAB: Record<string, { id: string; label: string; detail: string; img?: string; text?: string; cls?: string }[]> = {
  sonali: [
    { id: "sonali-account", label: "Sonali Account", detail: "Sonali Bank Account Transfer", img: `${SPG_LOGO_BASE}/sonali-account.png` },
    { id: "sonali-ewallet", label: "Sonali e-Wallet", detail: "সোনালী ব্যাংকের অফিসিয়াল ওয়ালেট", img: `${SPG_LOGO_BASE}/sonali-ewallet.png` },
  ],
  card: [
    { id: "visa", label: "Visa", detail: "ক্রেডিট / ডেবিট কার্ড", img: `${SPG_LOGO_BASE}/visa.svg` },
    { id: "mastercard", label: "Mastercard", detail: "ক্রেডিট / ডেবিট কার্ড", img: `${SPG_LOGO_BASE}/mastercard.svg` },
    { id: "amex", label: "American Express", detail: "ক্রেডিট / ডেবিট কার্ড", img: `${SPG_LOGO_BASE}/amex.png` },
    { id: "nexus", label: "DBBL Nexus", detail: "ডেবিট / ক্রেডিট কার্ড", img: `${SPG_LOGO_BASE}/nexus.svg` },
  ],
  mobile: [
    { id: "bkash", label: "bKash", detail: "Mobile Financial Service", img: `${SPG_LOGO_BASE}/bkash.svg` },
    { id: "rocket", label: "Rocket", detail: "DBBL Mobile Banking", img: `${SPG_LOGO_BASE}/rocket.svg` },
    { id: "nagad", label: "Nagad", detail: "Mobile Financial Service", img: `${SPG_LOGO_BASE}/nagad.svg` },
    { id: "upay", label: "upay", detail: "UCB Mobile Banking", img: `${SPG_LOGO_BASE}/upay.svg` },
    { id: "tap", label: "tap", detail: "Mobile Banking / MFS", img: `${SPG_LOGO_BASE}/tap.svg` },
    { id: "cellfin", label: "CellFin", detail: "Islami Bank Mobile Banking", text: "CellFin", cls: "#4338ca" },
    { id: "meghna-pay", label: "Meghna Pay", detail: "Meghna Bank Mobile Banking", text: "MEGHNA", cls: "#047857" },
    { id: "telecash", label: "Telecash", detail: "IFIC Mobile Banking", text: "Telecash", cls: "#0369a1" },
  ],
  internet: [
    { id: "ibbl", label: "Islami Bank", detail: "ইসলামী ব্যাংক ইন্টারনেট ব্যাংকিং", text: "IBBL", cls: "#047857" },
    { id: "brac", label: "Brac Bank", detail: "Brac Bank ইন্টারনেট ব্যাংকিং", text: "BRAC", cls: "#be123d" },
    { id: "ebl", label: "Eastern Bank", detail: "ইস্টার্ন ব্যাংক ইন্টারনেট ব্যাংকিং", text: "EBL", cls: "#0f766e" },
    { id: "prime", label: "Prime Bank", detail: "প্রাইম ব্যাংক ইন্টারনেট ব্যাংকিং", text: "Prime Bank", cls: "#1d4ed8" },
    { id: "ucb", label: "UCB", detail: "ইউনাইটেড কমার্শিয়াল ব্যাংক", text: "UCB", cls: "#3730a3" },
    { id: "pubali", label: "Pubali Bank", detail: "পুবালি ব্যাংক ইন্টারনেট ব্যাংকিং", text: "Pubali", cls: "#15803d" },
    { id: "agrani", label: "Agrani Bank", detail: "অগ্রণী ব্যাংক ইন্টারনেট ব্যাংকিং", text: "Agrani", cls: "#b91c1c" },
    { id: "mtb", label: "MTB", detail: "MTB ইন্টারনেট ব্যাংকিং", text: "MTB", cls: "#1e40af" },
    { id: "southeast", label: "Southeast Bank", detail: "Southeast ইন্টারনেট ব্যাংকিং", text: "Southeast", cls: "#4338ca" },
    { id: "meghna", label: "Meghna Bank", detail: "Meghna ইন্টারনেট ব্যাংকিং", text: "MEGHNA", cls: "#047857" },
    { id: "citytouch", label: "Citytouch", detail: "City Bank ইন্টারনেট ব্যাংকিং", text: "citytouch", cls: "#ea580c" },
  ],
};

const TAB_HEADINGS: Record<string, string> = {
  sonali: "সোনালী ব্যাংক অ্যাকাউন্ট ও ওয়ালেট",
  card: "যেকোনো ব্যাংকের ক্রেডিট / ডেবিট কার্ড",
  mobile: "মোবাইল ব্যাংকিং / MFS",
  internet: "ইন্টারনেট ব্যাংকিং",
};

const ICONS: Record<string, string> = {
  sonali: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="3" y1="21" x2="21" y2="21"/><line x1="5" y1="21" x2="5" y2="10"/><line x1="9" y1="21" x2="9" y2="10"/><line x1="15" y1="21" x2="15" y2="10"/><line x1="19" y1="21" x2="19" y2="10"/><polygon points="12 2 20 7 4 7"/></svg>',
  card: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="5" width="20" height="14" rx="2"/><line x1="2" y1="10" x2="22" y2="10"/></svg>',
  mobile: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="7" y="2" width="10" height="20" rx="2"/><line x1="11" y1="18" x2="13" y2="18"/></svg>',
  internet: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><line x1="2" y1="12" x2="22" y2="12"/><path d="M12 2a15 15 0 0 1 0 20 15 15 0 0 1 0-20z"/></svg>',
};

function channelTile(c: { id: string; label: string; detail: string; img?: string; text?: string; cls?: string }): string {
  const visual = c.img
    ? `<img src="${esc(c.img)}" alt="${esc(c.label)} logo" loading="lazy" style="max-height:34px;max-width:100%;object-fit:contain" onerror="this.style.display='none'">`
    : `<span style="font-size:15px;font-weight:800;color:${esc(c.cls ?? "#1e1b4b")}">${esc(c.text ?? c.label)}</span>`;
  return `<button type="button" class="tile" data-channel="${esc(c.id)}" data-label="${esc(c.label)}" aria-pressed="false">
    <span class="tile-logo">${visual}<span class="tile-check"><svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="3.4" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 10"/></svg></span></span>
    <span class="tile-label">${esc(c.label)}</span>
    <span class="tile-detail">${esc(c.detail)}</span>
  </button>`;
}

const router = Router();

function setSimSecurityHeaders(res: import("express").Response) {
  // The simulator renders a small inline page; relax the API's restrictive
  // CSP for these pages only.
  res.removeHeader("Content-Security-Policy");
  res.setHeader(
    "Content-Security-Policy",
    "default-src 'self'; img-src 'self' data: http: https:; style-src 'unsafe-inline'; script-src 'unsafe-inline'; frame-ancestors 'none'"
  );
}

// ── POST /pay/init — SPG-compatible session init ─────────────────────────
router.post("/pay/init", (req, res) => {
  const body = req.body as Record<string, unknown> | undefined;
  if (!body || typeof body !== "object") {
    res.status(400).json({ status: "FAILED", message: "Missing payload." });
    return;
  }
  const merchantId = String(body.merchant_id ?? "");
  const merchantPassword = String(body.merchant_password ?? "");
  if (
    !process.env.SONALI_MERCHANT_ID ||
    merchantId !== process.env.SONALI_MERCHANT_ID ||
    merchantPassword !== process.env.SONALI_MERCHANT_PASSWORD
  ) {
    res.status(401).json({ status: "FAILED", message: "Invalid merchant credentials." });
    return;
  }
  const tranId = String(body.tran_id ?? "").trim();
  const amount = Number(body.total_amount);
  if (!/^[\w-]{6,80}$/.test(tranId) || !Number.isFinite(amount) || amount <= 0) {
    res.status(400).json({ status: "FAILED", message: "Invalid transaction." });
    return;
  }
  const txn: SimTxn = {
    tranId,
    valId: `SIM${randomBytes(10).toString("hex").toUpperCase()}`,
    amount: amount.toFixed(2),
    currency: String(body.currency ?? "BDT").toUpperCase() || "BDT",
    valueA: String(body.value_a ?? ""),
    customerName: String(body.cus_name ?? body.ship_name ?? "Customer"),
    state: "initiated",
    createdAt: Date.now(),
  };
  remember(txn);
  res.json({
    status: "SUCCESS",
    payment_url: `${baseUrl()}/api/sonali-sim/checkout?tran_id=${encodeURIComponent(tranId)}`,
    tran_id: tranId,
  });
});

router.get("/checkout", (req, res) => {
  const tranId = String(req.query.tran_id ?? "");
  const txn = txns.get(tranId);
  setSimSecurityHeaders(res);
  if (!txn) {
    res
      .status(404)
      .type("html")
      .send(`<!doctype html><html lang="bn"><meta charset="utf-8"><title>লেনদেন পাওয়া যায়নি</title>
<body style="font-family:system-ui;background:#1e1b4b;color:#fff;display:grid;place-items:center;min-height:100vh;margin:0">
<div style="text-align:center"><h1>লেনদেনটি পাওয়া যায়নি</h1><p>পেমেন্ট সেশনটির মেয়াদ শেষ বা ভুল লিংক।</p></div></body></html>`);
    return;
  }
  const done = txn.state !== "initiated";
  const tabsHtml = (Object.keys(CHANNELS_BY_TAB) as (keyof typeof CHANNELS_BY_TAB)[])
    .map((id, i) => {
      const label = { sonali: "Sonali Bank", card: "Card", mobile: "Mobile Banking", internet: "Internet Banking" }[id];
      return `<button type="button" class="tab${i === 0 ? " active" : ""}" data-tab="${id}" aria-pressed="${i === 0}">${ICONS[id]}<span>${label}</span></button>`;
    })
    .join("");
  const panelsHtml = (Object.keys(CHANNELS_BY_TAB) as (keyof typeof CHANNELS_BY_TAB)[])
    .map((id) => `<div class="panel" data-panel="${id}"${id === "sonali" ? "" : ' style="display:none"'}><p class="panel-heading">${esc(TAB_HEADINGS[id])}</p><div class="grid">${CHANNELS_BY_TAB[id].map(channelTile).join("")}</div>${id === "internet" ? '<p class="panel-note">কোন ব্যাংকটি সক্রিয় থাকবে তা Sonali Payment Gateway-এর নিরাপদ পেজে চূড়ান্তভাবে দেখানো হবে।</p>' : ""}</div>`)
    .join("");

  res.type("html").send(`<!doctype html>
<html lang="bn">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Sonali Payment Gateway — ${esc(tranId)}</title>
<style>
  * { box-sizing: border-box; }
  body { margin: 0; min-height: 100dvh; display: grid; place-items: center; background: #0f172a;
         font-family: system-ui, "Hind Siliguri", sans-serif; color: #1e293b; padding: 12px; }
  .spg { width: 100%; max-width: 440px; max-height: calc(100dvh - 24px); overflow-y: auto;
         background: #fff; border-radius: 14px; border: 1px solid #1e1b4b; box-shadow: 0 25px 55px rgba(0,0,0,.55); }
  .head { background: #1e1b4b; color: #fff; padding: 16px 18px 14px; }
  .head-top { display: flex; align-items: flex-start; justify-content: space-between; gap: 12px; }
  .brand { display: flex; align-items: center; gap: 11px; min-width: 0; }
  .bank-icon { flex-shrink: 0; width: 44px; height: 44px; border-radius: 9999px; background: #fcd34d; color: #1e1b4b; display: grid; place-items: center; }
  .bank-name { font-size: 12px; font-weight: 600; letter-spacing: .04em; color: rgba(255,255,255,.88); }
  .gateway-name { font-size: 17px; font-weight: 800; color: #fde68a; line-height: 1.25; margin-top: 2px; }
  .sim-strip { margin-top: 12px; background: #fef3c7; border: 1px dashed #f59e0b; color: #92400e;
               font-size: 10.5px; font-weight: 700; text-align: center; border-radius: 8px; padding: 5px 8px; }
  .amount-row { display: flex; align-items: center; justify-content: space-between; gap: 10px;
                border-top: 1px solid rgba(255,255,255,.16); margin-top: 12px; padding-top: 11px; }
  .amount-label { font-size: 11px; font-style: italic; color: rgba(255,255,255,.8); }
  .amount-chip { background: rgba(255,255,255,.15); border-radius: 6px; padding: 7px 13px;
                 font-size: 17px; font-weight: 800; font-variant-numeric: tabular-nums; color: #fff; }
  .tabs { display: grid; grid-template-columns: repeat(2, 1fr); background: #fef3c7; }
  @media (min-width: 480px) { .tabs { grid-template-columns: repeat(4, 1fr); } }
  .tab { display: flex; align-items: center; justify-content: center; gap: 6px; min-height: 46px;
         padding: 8px 6px; font-size: 11px; font-weight: 700; color: #1e1b4b; background: transparent;
         border: 0; cursor: pointer; line-height: 1.15; }
  .tab:hover { background: #fde68a; }
  .tab.active { background: #1e1b4b; color: #fcd34d; }
  .panel { background: linear-gradient(135deg, #ffffff 0%, #f4f5f8 50%, #ffffff 100%); padding: 14px 14px 16px; }
  .panel-heading { margin: 0 0 10px; font-size: 11px; font-weight: 700; color: #1e1b4b; }
  .grid { display: grid; grid-template-columns: repeat(2, 1fr); gap: 9px; }
  @media (min-width: 480px) { .grid { grid-template-columns: repeat(3, 1fr); } }
  .tile { display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 5px;
          min-height: 96px; padding: 10px 8px; background: #fff; border: 1px solid #e2e8f0; border-radius: 12px;
          cursor: pointer; text-align: center; position: relative; box-shadow: 0 1px 2px rgba(15,23,42,.06); }
  .tile:hover { transform: translateY(-2px); border-color: #fbbf24; box-shadow: 0 6px 14px rgba(251,191,36,.25); }
  .tile[aria-pressed="true"] { border-color: #4338ca; box-shadow: 0 0 0 2px #c7d2fe; }
  .tile-logo { position: relative; display: flex; align-items: center; justify-content: center; height: 34px; width: 100%; }
  .tile-check { display: none; position: absolute; top: -6px; right: -4px; width: 20px; height: 20px; border-radius: 9999px;
                background: #4338ca; align-items: center; justify-content: center; }
  .tile[aria-pressed="true"] .tile-check { display: flex; }
  .tile-label { font-size: 10.5px; font-weight: 800; color: #1e293b; line-height: 1.2; }
  .tile-detail { font-size: 8.5px; color: #64748b; line-height: 1.25; }
  .panel-note { margin: 10px 2px 0; font-size: 10px; color: #64748b; text-align: center; line-height: 1.5; }
  .status-line { min-height: 16px; margin: 10px 2px 0; font-size: 10.5px; font-weight: 600; color: #312e81; text-align: center; }
  .foot { border-top: 1px solid #e2e8f0; background: #f8fafc; padding: 14px 16px; }
  .foot-note { font-size: 10.5px; color: #475569; text-align: center; line-height: 1.55; }
  .pay-btn { display: flex; align-items: center; justify-content: center; gap: 8px; width: 100%; margin-top: 10px;
             padding: 13px; border: 0; border-radius: 12px; background: #fbbf24; color: #1e1b4b;
             font-size: 14px; font-weight: 800; cursor: pointer; }
  .pay-btn:hover { background: #fde047; }
  .pay-btn:disabled { opacity: .55; cursor: not-allowed; }
  .sub-row { display: flex; justify-content: center; gap: 14px; margin-top: 8px; }
  .link-btn { border: 0; background: none; font-size: 11px; font-weight: 600; color: #64748b; cursor: pointer; padding: 4px;
              display: inline-flex; align-items: center; gap: 5px; }
  .link-btn:hover { color: #0f172a; text-decoration: underline; }
  .secure-line { display: flex; align-items: center; justify-content: center; gap: 6px; margin-top: 8px;
                 font-size: 9.5px; font-weight: 600; color: #64748b; }
  .closed-msg { text-align: center; padding: 22px 10px; font-size: 14px; font-weight: 700; color: #b91c1c; }
</style>
</head>
<body>
  <main class="spg" role="dialog" aria-modal="true" aria-label="Sonali Payment Gateway">
    <header class="head">
      <div class="head-top">
        <div class="brand">
          <span class="bank-icon">
            <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><line x1="3" y1="21" x2="21" y2="21"/><line x1="5" y1="21" x2="5" y2="10"/><line x1="9" y1="21" x2="9" y2="10"/><line x1="15" y1="21" x2="15" y2="10"/><line x1="19" y1="21" x2="19" y2="10"/><polygon points="12 2 20 7 4 7"/></svg>
          </span>
          <div>
            <div class="bank-name">SONALI BANK PLC</div>
            <div class="gateway-name">Sonali Payment Gateway</div>
          </div>
        </div>
      </div>
      <div class="sim-strip"><svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" style="vertical-align:-1px;margin-right:5px"><path d="M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"/><line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/></svg>স্যান্ডবক্স সিমুলেশন — কোনো আসল টাকা কাটা হবে না</div>
      <div class="amount-row">
        <span class="amount-label">লেনদেনের পরিমাণ</span>
        <strong class="amount-chip">৳ ${esc(txn.amount)}</strong>
      </div>
    </header>

    <nav class="tabs" aria-label="পেমেন্টের ধরন">${tabsHtml}</nav>

    <form id="payForm" method="post" action="/api/sonali-sim/pay">
      <input type="hidden" name="tran_id" value="${esc(txn.tranId)}">
      <input type="hidden" name="action" value="success" id="actionField">
      <input type="hidden" name="channel" value="" id="channelField">

      ${done
        ? `<p class="closed-msg">এই লেনদেনটি ইতিমধ্যে সম্পন্ন হয়েছে (${esc(txn.state)})।</p>`
        : `${panelsHtml}
      <p class="status-line" id="statusLine" role="status"></p>
      <div class="foot">
        <p class="foot-note">অর্ডার নিশ্চিত করলে Sonali Payment Gateway-এর নিরাপদ পেজে পাঠানো হতো। এটি সিমুলেশন — কার্ড নম্বর, PIN বা OTP দেবেন না।</p>
        <button class="pay-btn" type="submit" id="payBtn"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 10"/></svg> ৳ ${esc(txn.amount)} পরিশোধ করুন</button>
        <div class="sub-row">
          <button class="link-btn" type="button" id="failBtn"><svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><circle cx="12" cy="12" r="10"/><line x1="15" y1="9" x2="9" y2="15"/><line x1="9" y1="9" x2="15" y2="15"/></svg> ব্যর্থ পেমেন্ট সিমুলেট করুন</button>
          <button class="link-btn" type="button" id="cancelBtn"><svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><polyline points="15 18 9 12 15 6"/></svg> ফিরে যান</button>
        </div>
        <p class="secure-line"><svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="#059669" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><path d="M12 22s8-3.6 8-10V5l-8-3-8 3v7c0 6.4 8 10 8 10z"/></svg>SSL এনক্রিপ্টেড • Tokenization — Sonali Bank PLC (Simulation)</p>
      </div>`}
    </form>
  </main>
  <script>
    (function () {
      var tabs = document.querySelectorAll('.tab');
      var panels = document.querySelectorAll('.panel');
      function activateTab(id) {
        tabs.forEach(function (t) {
          var on = t.getAttribute('data-tab') === id;
          t.classList.toggle('active', on);
          t.setAttribute('aria-pressed', on ? 'true' : 'false');
        });
        panels.forEach(function (p) {
          p.style.display = p.getAttribute('data-panel') === id ? '' : 'none';
        });
      }
      tabs.forEach(function (t) {
        t.addEventListener('click', function () { activateTab(t.getAttribute('data-tab')); });
      });

      var channelField = document.getElementById('channelField');
      var statusLine = document.getElementById('statusLine');
      var actionField = document.getElementById('actionField');
      var form = document.getElementById('payForm');
      var payBtn = document.getElementById('payBtn');

      document.querySelectorAll('.tile').forEach(function (tile) {
        tile.addEventListener('click', function () {
          document.querySelectorAll('.tile').forEach(function (other) {
            other.setAttribute('aria-pressed', 'false');
          });
          tile.setAttribute('aria-pressed', 'true');
          channelField.value = tile.getAttribute('data-channel') || '';
          if (statusLine) statusLine.textContent = (tile.getAttribute('data-label') || '') + ' নির্বাচিত — অর্ডার নিশ্চিত করলে সরাসরি এই পেজে নিয়ে যাওয়া হবে।';
        });
      });

      function submitAs(action) {
        actionField.value = action;
        if (payBtn) payBtn.disabled = true;
        form.submit();
      }
      var failBtn = document.getElementById('failBtn');
      var cancelBtn = document.getElementById('cancelBtn');
      if (failBtn) failBtn.addEventListener('click', function () { submitAs('fail'); });
      if (cancelBtn) cancelBtn.addEventListener('click', function () { submitAs('cancel'); });
    })();
  </script>
</body>
</html>`);
});

// ── POST /pay — complete / fail / cancel, then POST back to the merchant ──
router.post("/pay", (req, res) => {
  const body = req.body as Record<string, unknown> | undefined;
  const tranId = String(body?.tran_id ?? "");
  const action = String(body?.action ?? "");
  const txn = txns.get(tranId);
  setSimSecurityHeaders(res);
  if (!txn || txn.state !== "initiated") {
    res.status(400).type("html").send("<p>Invalid or expired transaction.</p>");
    return;
  }
  if (!["success", "fail", "cancel"].includes(action)) {
    res.status(400).type("html").send("<p>Invalid action.</p>");
    return;
  }
  const channel = String(body?.channel ?? "").toLowerCase().replace(/[^a-z0-9-]/g, "").slice(0, 40);
  if (channel) txn.channel = channel;
  txn.state = action === "success" ? "success" : action === "fail" ? "failed" : "cancelled";

  const callbackBase = `${baseUrl()}/api/payments/sonali`;
  const target =
    txn.state === "success"
      ? `${callbackBase}/success`
      : txn.state === "failed"
        ? `${callbackBase}/fail`
        : `${callbackBase}/cancel`;

  // Browsers cannot turn the 303 into a POST, so emulate the gateway's
  // server-to-browser form POST exactly like SSLCommerz does.
  res.type("html").send(`<!doctype html>
<html lang="bn"><meta charset="utf-8"><title>ফিরে নেওয়া হচ্ছে…</title>
<body style="font-family:system-ui;background:#1e1b4b;color:#fff;display:grid;place-items:center;min-height:100vh;margin:0">
<p>মার্চেন্টে ফিরে নেওয়া হচ্ছে…</p>
<form id="callback" method="post" action="${esc(target)}">
  <input type="hidden" name="status" value="${txn.state === "success" ? "VALID" : txn.state}">
  <input type="hidden" name="val_id" value="${esc(txn.valId)}">
  <input type="hidden" name="tran_id" value="${esc(txn.tranId)}">
  <input type="hidden" name="bank_tran_id" value="${esc(txn.valId)}">
  <input type="hidden" name="amount" value="${esc(txn.amount)}">
  <input type="hidden" name="currency" value="${esc(txn.currency)}">
  <input type="hidden" name="value_a" value="${esc(txn.valueA)}">
  <input type="hidden" name="payment_method" value="Sonali Pay (Simulation)">
</form>
<script>document.getElementById("callback").submit();</script>
</body></html>`);
});

// ── POST /verify — server-to-server validation used by the backend ───────
router.post("/verify", (req, res) => {
  const body = req.body as Record<string, unknown> | undefined;
  const tranId = String(body?.tran_id ?? "");
  const txn = txns.get(tranId);
  if (!txn || txn.state !== "success") {
    res.json({ status: "INVALID", tran_id: tranId });
    return;
  }
  res.json({
    status: "VALID",
    tran_id: txn.tranId,
    val_id: txn.valId,
    bank_tran_id: txn.valId,
    amount: txn.amount,
    currency: txn.currency,
    value_a: txn.valueA,
    payment_method: txn.channel
      ? `Sonali ${txn.channel} (Simulation)`
      : "Sonali Pay (Simulation)",
  });
});

export const sonaliSimulationRoutes = router;
