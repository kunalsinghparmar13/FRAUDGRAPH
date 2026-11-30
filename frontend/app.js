const API = (window.FRAUDGRAPH_API || "") + "/api";
const SEED = Number(new URLSearchParams(location.search).get("seed")) || 42;
const $ = (s) => document.querySelector(s);
const inr = (n) => "₹" + Math.round(n).toLocaleString("en-IN");
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

// The shareable static preview reads an explicitly selected synthetic snapshot.
const previewMode = new URLSearchParams(location.search).get("preview") === "1";
let snapshotPromise;
async function previewResponse(path, opts) {
  snapshotPromise ||= fetch("preview-data.json").then(response => {
    if (!response.ok) throw new Error("Preview dataset unavailable");
    return response.json();
  });
  const data = await snapshotPromise;
  const route = new URL(path, location.origin);
  const body = opts.body ? JSON.parse(opts.body) : {};
  switch (route.pathname) {
    case "/overview": return data.overview;
    case "/graph": return data.graphs[route.searchParams.get("ring") || ""];
    case "/brief": return data.briefs[body.ring];
    case "/account": return data.accounts[route.searchParams.get("id")];
    case "/check": {
      const id = body.upi_id.trim().toLowerCase();
      if (!id.includes("@")) throw new Error("Enter a UPI ID like name@bank");
      return Object.hasOwn(data.checks,id) ? data.checks[id] : {upi_id:id,verdict:"UNKNOWN",message:"No record of this address in the synthetic dataset."};
    }
    default: throw new Error("Report submission requires the connected app.");
  }
}
function drawOverviewNetwork(graph) {
  const canvas = $("#networkDrawing");
  const ctx = canvas.getContext("2d");
  const width = canvas.clientWidth, height = canvas.clientHeight;
  if (!width || !height || !ctx) return;
  const scale = Math.min(window.devicePixelRatio || 1, 2);
  canvas.width = width * scale; canvas.height = height * scale; ctx.scale(scale,scale);
  const palette = getComputedStyle(document.documentElement);
  const roleColor = role => palette.getPropertyValue("--" + role).trim();
  ctx.fillStyle = "#364569";
  for (let x=8;x<width;x+=16) for (let y=8;y<height;y+=16) ctx.fillRect(x,y,1,1);
  const positions = new Map(), groups = new Map();
  for (const node of graph.nodes) {
    const group = node.ring || "other";
    if (!groups.has(group)) groups.set(group, []);
    groups.get(group).push(node);
  }
  const centers = [[.27,.35],[.68,.30],[.32,.73],[.72,.70],[.51,.51]];
  Array.from(groups.values()).forEach((nodes,index) => {
    const [cx,cy] = centers[index % centers.length];
    nodes.forEach((node,i) => {
      const angle = i*2.39996, radius = node.role==="collector"?0:Math.sqrt((i+1)/nodes.length);
      positions.set(node.id,[width*(cx+.20*radius*Math.cos(angle)),height*(cy+.23*radius*Math.sin(angle))]);
    });
  });
  ctx.strokeStyle="#8797c4"; ctx.lineWidth=.75; ctx.globalAlpha=.64;
  for (const edge of graph.edges) {
    const a=positions.get(edge.source), b=positions.get(edge.target);
    if (!a || !b) continue;
    ctx.beginPath();ctx.moveTo(...a);ctx.lineTo(...b);ctx.stroke();
  }
  ctx.globalAlpha=1;
  for (const node of graph.nodes) {
    const [x,y]=positions.get(node.id), major=node.role==="collector";
    ctx.fillStyle=roleColor(node.role) || roleColor("victim");
    ctx.beginPath();ctx.arc(x,y,major?5:node.role==="victim"?1.7:3,0,2*Math.PI);ctx.fill();
    if (major) {ctx.beginPath();ctx.arc(x,y,10,0,2*Math.PI);ctx.stroke();}
  }
}

async function api(path, opts = {}) {
  if (previewMode) return previewResponse(path, opts);
  const r = await fetch(API + path, { headers: { "Content-Type": "application/json" }, ...opts });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || r.statusText);
  return j;
}
function toast(msg) { const t = $("#toast"); t.textContent = msg; t.hidden = false; clearTimeout(t._h); t._h = setTimeout(() => (t.hidden = true), 3000); }

/* ---------------- i18n (Hindi for the citizen flow) ---------------- */
const HI = {
  fieldLabel:"UPI भुगतान पता", networkTitle:"नेटवर्क का अवलोकन", dataset:"सिम्युलेटेड डेटा", ringsLabel:"नेटवर्क", accountsLabel:"जुड़ी आईडी",
  tabCitizen: "जाँचें और रिपोर्ट करें", tabInv: "जाँच अधिकारी", tabImpact: "यह कैसे काम करता है",
  heroTitle: "पैसे भेजने से पहले UPI ID जाँचें",
  heroSub: "FRAUDGRAPH बिखरी हुई शिकायतों और भुगतान पैटर्न को जोड़कर धोखाधड़ी नेटवर्क पहचानता है, ताकि एक पीड़ित की रिपोर्ट अगले व्यक्ति को बचाए।",
  checkBtn: "जाँचें", try: "आज़माएँ:", reportTitle: "पैसे गए? UPI ID रिपोर्ट करें",
  reportSub: "आपकी रिपोर्ट उस नेटवर्क से जोड़ी जाती है जिससे वह जुड़ी है। आपात स्थिति में 1930 पर कॉल करें या cybercrime.gov.in पर शिकायत करें।",
  fUpi: "जिस UPI ID पर पैसे भेजे", fAmt: "राशि (₹)", fCat: "क्या हुआ", fCity: "आपका शहर", fDesc: "विवरण (वैकल्पिक)", submit: "रिपोर्ट भेजें",
  DANGER: "भुगतान न करें। यह UPI ID एक सक्रिय धोखाधड़ी नेटवर्क से जुड़ी है।",
  CAUTION: "इस UPI ID पर असामान्य गतिविधि है। भुगतान से पहले फ़ोन करके पुष्टि करें।",
  SAFE: "कोई धोखाधड़ी संकेत नहीं मिला।", UNKNOWN: "FRAUDGRAPH में कोई इतिहास नहीं। केवल जान-पहचान वाले को भुगतान करें।",
};
let lang = "en";
const EN = {};
document.querySelectorAll("[data-i18n]").forEach((el) => (EN[el.dataset.i18n] = el.textContent));
$("#lang").onclick = () => {
  lang = lang === "en" ? "hi" : "en";
  document.documentElement.lang = lang;
  $("#lang").textContent = lang === "en" ? "हिं" : "EN";
  document.querySelectorAll("[data-i18n]").forEach((el) => (el.textContent = (lang === "hi" ? HI : EN)[el.dataset.i18n] || el.textContent));
  if (lastCheck) renderVerdict(lastCheck);
};

/* ---------------- tabs ---------------- */
document.querySelectorAll(".tabs button").forEach((b) => (b.onclick = () => show(b.dataset.view)));
function show(view) {
  document.querySelectorAll(".tabs button").forEach((x) => x.classList.toggle("on", x.dataset.view === view));
  document.querySelectorAll(".view").forEach((v) => v.classList.toggle("on", v.id === "view-" + view));
  history.replaceState(null, "", "#" + view);
  if (view === "investigator") initInvestigator();
}

/* ---------------- citizen ---------------- */
let overview, lastCheck;
async function loadOverview() {
  overview = await api(`/overview?seed=${SEED}`);
  const { danger, safe } = overview.sample_ids;
  for (const [id, v] of [["#sampleDanger", danger], ["#sampleSafe", safe]]) {
    const b = $(id); b.textContent = v; b.onclick = () => { $("#upiInput").value = v; doCheck(); };
  }
  $("#networkTotal").textContent = overview.stats.rings;
  $("#accountTotal").textContent = overview.stats.suspicious_accounts;
  renderEval();
}
$("#checkForm").onsubmit = (e) => { e.preventDefault(); doCheck(); };
async function doCheck() {
  const upi = $("#upiInput").value.trim();
  if (!upi) return;
  try { lastCheck = await api("/check", { method: "POST", body: JSON.stringify({ upi_id: upi, seed: SEED }) }); renderVerdict(lastCheck); }
  catch (e) { toast(e.message); }
}
function renderVerdict(r) {
  const v = $("#verdict");
  v.className = "verdict v-" + r.verdict;
  const msg = lang === "hi" ? HI[r.verdict] : r.message;
  v.innerHTML = `<div class="head"><span class="badge">${r.verdict}</span><span class="mono">${esc(r.upi_id)}</span>${r.score != null ? `<span class="muted" style="margin-left:auto;font-weight:500">risk ${r.score}/100</span>` : ""}</div>
    <p style="margin:8px 0 0">${esc(msg)}</p>
    ${r.ring ? `<p style="margin:6px 0 0"><b>Part of network ${esc(r.ring)}</b>, which has already taken money from ${r.ring_victims} people.</p>` : ""}
    ${r.reasons?.length ? `<ul>${r.reasons.map((x) => `<li>${esc(x)}</li>`).join("")}</ul>` : ""}`;
  v.hidden = false;
}
$("#reportForm").onsubmit = async (e) => {
  e.preventDefault();
  const f = Object.fromEntries(new FormData(e.target));
  try {
    const r = await api("/reports", { method: "POST", body: JSON.stringify({ ...f, seed: SEED }) });
    const out = $("#reportResult");
    out.innerHTML = r.linked_ring
      ? `<b>Report ${esc(r.report.id)} saved and linked to network ${esc(r.linked_ring)}.</b><br>You are not alone: this network is tied to ${r.linked_victims} victims and ${r.linked_reports} reports. Investigators can now see your case together with theirs.`
      : `<b>Report ${esc(r.report.id)} saved.</b><br>No known network yet. If others report the same UPI ID, FRAUDGRAPH will link the cases automatically.`;
    out.hidden = false; e.target.reset(); invLoaded = false;
  } catch (err) { toast(err.message); }
};

/* ---------------- investigator ---------------- */
let cy, invLoaded = false, selectedRing = null;
const css = (n) => getComputedStyle(document.documentElement).getPropertyValue(n).trim();

async function initInvestigator() {
  if (invLoaded) return;
  invLoaded = true;
  if (!overview) await loadOverview();
  overview = await api(`/overview?seed=${SEED}`);
  const s = overview.stats;
  $("#kpis").innerHTML = [
    [s.rings, "fraud networks"], [s.suspicious_accounts, "linked UPI IDs"], [s.victims, "victims connected"],
    [inr(s.loss_traced), "money traced"], [s.reports, "complaints joined"], [s.transactions.toLocaleString("en-IN"), "transactions analysed"],
  ].map(([b, t]) => `<div class="kpi"><b>${b}</b><span>${t}</span></div>`).join("");
  $("#ringList").innerHTML = overview.rings.map((r) => `<li data-ring="${r.id}">
      <div class="t"><span>${r.id}</span><span class="risk">${r.risk}</span></div>
      <div>${esc(r.scam_type)}</div>
      <div class="s">${r.members.length} accounts · ${r.victim_count} victims · ${inr(r.estimated_loss)}</div></li>`).join("");
  document.querySelectorAll("#ringList li").forEach((li) => (li.onclick = () => selectRing(li.dataset.ring)));
  $("#showAll").onclick = () => selectRing(null);
  await drawGraph(null);
}

async function drawGraph(ring) {
  const g = await api(`/graph?seed=${SEED}${ring ? "&ring=" + ring : ""}`);
  const maxAmt = Math.max(...g.edges.map((e) => e.amount), 1);
  const els = [
    ...g.nodes.map((n) => ({ data: { ...n, label: n.role === "victim" ? "" : n.id.split("@")[0] } })),
    ...g.edges.map((e, i) => ({ data: { id: "e" + i, ...e, w: 1 + 5 * Math.sqrt(e.amount / maxAmt) } })),
  ];
  if (cy) cy.destroy();
  cy = cytoscape({
    container: $("#cy"), elements: els, wheelSensitivity: 0.25,
    style: [
      { selector: "node", style: { "background-color": css("--victim"), width: 12, height: 12, label: "data(label)", "font-size": 9, color: css("--ink"), "text-valign": "bottom", "text-margin-y": 3, "font-family": "JetBrains Mono, monospace" } },
      { selector: 'node[role="mule"]', style: { "background-color": css("--mule"), width: 20, height: 20 } },
      { selector: 'node[role="collector"]', style: { "background-color": css("--collector"), width: 32, height: 32, "font-weight": 700, "font-size": 11 } },
      { selector: 'node[role="exit"]', style: { "background-color": css("--exit"), shape: "diamond", width: 24, height: 24 } },
      { selector: "edge", style: { width: "data(w)", "line-color": css("--muted"), "target-arrow-color": css("--muted"), "target-arrow-shape": "triangle", "arrow-scale": 0.7, "curve-style": "bezier", opacity: 0.5 } },
      { selector: "node:selected", style: { "border-width": 3, "border-color": css("--accent") } },
      { selector: ".faded", style: { opacity: 0.12 } },
    ],
    layout: { name: "cose", animate: false, nodeRepulsion: 9000, idealEdgeLength: 60, gravity: 0.4, padding: 30 },
  });
  requestAnimationFrame(() => { cy.resize(); cy.fit(undefined, 30); });
  cy.on("tap", "node", (e) => showAccount(e.target.id()));
  cy.on("tap", (e) => { if (e.target === cy) cy.elements().removeClass("faded"); });
}

async function selectRing(id) {
  selectedRing = id;
  document.querySelectorAll("#ringList li").forEach((li) => li.classList.toggle("on", li.dataset.ring === id));
  await drawGraph(id);
  if (!id) { $("#detail").innerHTML = `<p class="muted">Select a network or click any account in the graph.</p>`; return; }
  const r = overview.rings.find((x) => x.id === id);
  $("#detail").innerHTML = `<h3>${r.id} · ${esc(r.scam_type)}</h3>
    <p style="font-size:.9rem">${esc(r.summary)}</p>
    <dl class="facts">
      <dt>Collector</dt><dd class="mono">${esc(r.collector)}</dd>
      <dt>Accounts</dt><dd>${r.members.length}</dd>
      <dt>Victims</dt><dd>${r.victim_count} across ${Object.keys(r.victim_cities).length} cities</dd>
      <dt>Loss</dt><dd>${inr(r.estimated_loss)}</dd>
      <dt>Reports</dt><dd>${r.reports}</dd>
      <dt>Devices</dt><dd class="mono">${r.devices.map(esc).join(", ")}</dd>
      <dt>Base</dt><dd>${esc(r.base_city)}</dd>
    </dl>
    <button class="btn primary" id="briefBtn">Generate case brief</button>
    <div id="brief"></div>`;
  $("#briefBtn").onclick = async () => {
    $("#brief").innerHTML = `<div class="brief muted">Building brief…</div>`;
    try {
      const b = await api("/brief", { method: "POST", body: JSON.stringify({ seed: SEED, ring: id }) });
      $("#brief").innerHTML = `<div class="brief">${esc(b.text)}</div><p class="muted" style="font-size:.78rem">${b.source === "bedrock" ? "Written by Amazon Bedrock from computed evidence" : "Rule-based brief"}${b.note ? " · " + esc(b.note) : ""}</p>`;
    } catch (e) { $("#brief").innerHTML = ""; toast(e.message); }
  };
}

async function showAccount(vpa) {
  const n = cy.getElementById(vpa);
  cy.elements().addClass("faded"); n.closedNeighborhood().removeClass("faded");
  try {
    const a = await api(`/account?seed=${SEED}&id=${encodeURIComponent(vpa)}`);
    const risk = a.risk || { score: 0, reasons: [] };
    $("#detail").innerHTML = `<h3 class="mono">${esc(vpa)}</h3>
      <dl class="facts">
        <dt>Role</dt><dd>${esc(n.data("role"))}</dd><dt>Risk</dt><dd>${risk.score}/100</dd>
        <dt>Network</dt><dd>${esc(a.ring || "—")}</dd><dt>Account age</dt><dd>${a.account.age_days} days</dd>
        <dt>Device</dt><dd class="mono">${esc(a.account.device)}</dd><dt>City</dt><dd>${esc(a.account.city)}</dd>
        <dt>In / out</dt><dd>${inr(risk.in_amount || 0)} / ${inr(risk.out_amount || 0)}</dd>
      </dl>
      ${risk.reasons.length ? `<b>Why flagged</b><ul class="reasons">${risk.reasons.map((x) => `<li>${esc(x)}</li>`).join("")}</ul>` : ""}
      <b>Recent transactions</b>
      <table><tr><th>Time</th><th>Counterparty</th><th>₹</th></tr>${a.transactions.slice(-8).reverse().map((t) =>
        `<tr><td class="mono">${esc(t.ts.slice(5).replace("T", " "))}</td><td class="mono" style="word-break:break-all">${t.from === vpa ? "→ " + esc(t.to) : "← " + esc(t.from)}</td><td>${Math.round(t.amount).toLocaleString("en-IN")}</td></tr>`).join("")}</table>
      ${selectedRing ? `<p><button class="btn" id="backRing">← Back to ${selectedRing}</button></p>` : ""}`;
    $("#backRing")?.addEventListener("click", () => selectRing(selectedRing));
  } catch (e) { toast(e.message); }
}

/* ---------------- impact ---------------- */
function renderEval() {
  const ev = overview.evaluation, a = ev.fraudgraph, b = ev.single_txn_rule;
  const pct = (x) => Math.round(x * 100) + "%";
  $("#evalTable").innerHTML = `<table>
    <tr><th></th><th>Precision</th><th>Recall</th><th>Accounts flagged</th></tr>
    <tr><td><b>FRAUDGRAPH</b> (network)</td><td class="good">${pct(a.precision)}</td><td class="good">${pct(a.recall)}</td><td>${a.flagged}</td></tr>
    <tr><td>Single-transaction rule</td><td class="bad">${pct(b.precision)}</td><td class="bad">${pct(b.recall)}</td><td>${b.flagged}</td></tr>
  </table><p class="muted" style="margin-top:10px">Fraud rings recovered: <b>${ev.rings_recovered} of ${ev.rings_total}</b>. Synthetic data with planted rings; real-world accuracy would be lower and needs validation on labelled data.</p>`;
}

let rz; addEventListener("resize", () => { clearTimeout(rz); rz = setTimeout(() => cy && (cy.resize(), cy.fit(undefined, 30)), 150); });
$("#explore").onclick = () => show("investigator");
if (previewMode) {
  const submit = $("#reportForm button[type=submit]");
  submit.disabled = true;
  submit.removeAttribute("data-i18n");
  submit.textContent = "Reports require the connected app";
}
api(`/graph?seed=${SEED}`).then(graph => {
  const observer = new ResizeObserver(() => drawOverviewNetwork(graph));
  observer.observe($("#networkDrawing"));
}).catch(() => {});
loadOverview().catch((e) => toast("API error: " + e.message));
const start = location.hash.slice(1);
if (["citizen", "investigator", "impact"].includes(start)) show(start);
