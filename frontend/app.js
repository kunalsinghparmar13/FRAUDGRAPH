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
let currentTrace;
let traceRequest = 0;
let flowVisible = false;
let flowFrame = 0;
let flowTime = 0;
let previousFrame = null;
let paintFlow = null;

const trailCanvas = $("#networkDrawing");
const flowLayer = document.createElement("canvas");
flowLayer.setAttribute("aria-hidden", "true");
const trailBox = document.createElement("div");
trailBox.style.position = "relative";
trailCanvas.before(trailBox);
trailBox.append(trailCanvas, flowLayer);
flowLayer.style.cssText = "position:absolute;pointer-events:none;display:block";
function refreshFlow() {
  cancelAnimationFrame(flowFrame);
  previousFrame = null;
  if (paintFlow && flowVisible && !document.hidden) flowFrame = requestAnimationFrame(advanceFlow);
}
function advanceFlow(now) {
  if (previousFrame !== null) flowTime += Math.min(now - previousFrame, 100);
  previousFrame = now;
  paintFlow(flowTime);
  flowFrame = requestAnimationFrame(advanceFlow);
}
document.addEventListener("visibilitychange", refreshFlow);
new IntersectionObserver(([entry]) => { flowVisible = entry.isIntersecting; refreshFlow(); }).observe(trailCanvas);

function animateRoutes(positions, graph, width, height, scale) {
  const next = new Map();
  for (const edge of graph.edges) {
    if (!next.has(edge.source)) next.set(edge.source, []);
    next.get(edge.source).push(edge.target);
  }
  const routes = [];
  for (const victim of graph.nodes.filter(n => n.role === "victim")) {
    for (const mule of next.get(victim.id) || []) {
      if (positions.get(mule)?.role !== "mule") continue;
      for (const collector of next.get(mule) || []) {
        if (positions.get(collector)?.role !== "collector") continue;
        for (const exit of next.get(collector) || []) {
          if (positions.get(exit)?.role === "exit") routes.push([victim.id,mule,collector,exit].map(id => positions.get(id)));
        }
      }
    }
  }
  flowLayer.width = width * scale;
  flowLayer.height = height * scale;
  Object.assign(flowLayer.style, {top:trailCanvas.offsetTop+"px",left:trailCanvas.offsetLeft+"px",width:width+"px",height:height+"px"});
  const ctx = flowLayer.getContext("2d");
  ctx.scale(scale,scale);
  // Each group follows actual connections to the same collector and cash-out point.
  const batches = routes.map((lead, i) => {
    const batch = [lead];
    for (let offset = 1; offset < routes.length && batch.length < 3; offset++) {
      const route = routes[(i + offset) % routes.length];
      if (route[2] === lead[2] && route[3] === lead[3] &&
          batch.every(existing => existing[0] !== route[0] && existing[1] !== route[1])) batch.push(route);
    }
    return batch;
  });
  function point(a, b, t) {
    const q = 1 - t, mid = (a.x + b.x) / 2;
    return {x:q*q*q*a.x + 3*q*t*mid + t*t*t*b.x,
            y:q*q*(1+2*t)*a.y + t*t*(3-2*t)*b.y};
  }
  function comet(a, b, t, color, radius) {
    if (t < 0 || t > 1) return;
    const head = point(a,b,t);
    const start = Math.max(0,t-.32);
    ctx.strokeStyle = color;
    ctx.lineCap = "round";
    let previous = point(a,b,start);
    for (let i=1; i<=12; i++) {
      const fraction = i/12;
      const p = point(a,b,start+(t-start)*fraction);
      ctx.globalAlpha = fraction*.85;
      ctx.lineWidth = .6 + radius*fraction;
      ctx.beginPath(); ctx.moveTo(previous.x,previous.y); ctx.lineTo(p.x,p.y); ctx.stroke();
      previous = p;
    }
    ctx.globalAlpha=1; ctx.shadowColor=color; ctx.shadowBlur=12;
    ctx.fillStyle="#fffdf0"; ctx.beginPath(); ctx.arc(head.x,head.y,radius,0,2*Math.PI); ctx.fill();
    ctx.shadowBlur=0;
  }
  function ripple(node, t, color, size) {
    if (t < 0 || t > 1) return;
    ctx.globalAlpha=(1-t)*(1-t); ctx.strokeStyle=color; ctx.lineWidth=1.8;
    ctx.beginPath(); ctx.arc(node.x,node.y,5+size*t,0,2*Math.PI); ctx.stroke(); ctx.globalAlpha=1;
  }
  paintFlow = batches.length ? elapsed => {
    ctx.clearRect(0,0,width,height);
    const cycle = elapsed / 5000;
    const batch = batches[Math.floor(cycle) % batches.length];
    const ms = (cycle % 1)*5000;
    ctx.save();
    batch.forEach((route,i) => {
      const delay=i*160;
      comet(route[0],route[1],(ms-delay)/1250,"#9dffdf",3);
      ripple(route[1],(ms-delay-1250)/600,"#bcefff",12);
      comet(route[1],route[2],(ms-delay-1250)/(1450-delay),"#ffbf64",3.6);
    });
    const collector=batch[0][2], exit=batch[0][3];
    ripple(collector,(ms-2650)/900,"#ffd994",27);
    ripple(collector,(ms-2820)/780,"#ffc05e",22);
    comet(collector,exit,(ms-3030)/1320,"#ffb13e",5);
    ripple(exit,(ms-4350)/650,"#ffe0a6",19);
    ctx.restore();
  } : null;
  refreshFlow();
}

async function setTrace(id) {
  const request = ++traceRequest;
  const graph = await api('/graph?seed=' + SEED + '&ring=' + encodeURIComponent(id));
  if (request !== traceRequest) return;
  currentTrace = graph;
  flowTime = 0;
  const ring = overview.rings.find(entry => entry.id === id);
  $("#mapKey").textContent = ring.scam_type;
  $("#traceSummary").textContent = ring.victim_count + (lang === 'hi' ? ' पीड़ित · ' : ' victims · ') + inr(ring.estimated_loss);
  drawOverviewNetwork();
}
function drawOverviewNetwork() {
  const canvas = $("#networkDrawing");
  const w = canvas.clientWidth, h = canvas.clientHeight;
  if (!currentTrace || !w || !h) return;
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  const scale = Math.min(devicePixelRatio || 1, 2);
  canvas.width = w * scale;
  canvas.height = h * scale;
  ctx.scale(scale, scale);
  const roles = ["victim", "mule", "collector", "exit"];
  const labels = lang === "hi" ? ["पीड़ित","म्यूल","कलेक्टर","निकासी"] : ["Victims","Mules","Collector","Cash-out"];
  const positions = new Map();
  const x = [.09,.41,.69,.92];
  roles.forEach((role, i) => {
    const nodes = currentTrace.nodes.filter(node => node.role === role);
    const spread = (h - 54) * [1,.72,.35,.2][i];
    const mid = h/2 + [8,3,-14,8][i];
    const column = w*x[i];
    ctx.fillStyle = "#ded1ed"; ctx.font = "11px monospace"; ctx.textAlign = "center";
    ctx.fillText(labels[i],column,14);
    ctx.strokeStyle = "#604c70"; ctx.setLineDash([2,5]);
    ctx.beginPath();ctx.moveTo(column,24);ctx.lineTo(column,h-5);ctx.stroke();ctx.setLineDash([]);
    nodes.forEach((node,k) => positions.set(node.id,{x:column,y:mid+(nodes.length>1 ? k/(nodes.length-1)-.5 : 0)*spread,role}));
  });
  const maxAmount = Math.max(1,...currentTrace.edges.map(e=>e.amount));
  for (const edge of currentTrace.edges) {
    const a=positions.get(edge.source), b=positions.get(edge.target);
    if (!a || !b) continue;
    const mid=(a.x+b.x)/2;
    ctx.strokeStyle = a.role==="victim" ? "#acdecd" : "#ff9d82";
    ctx.lineWidth = .7 + 3*Math.sqrt(edge.amount/maxAmount);
    ctx.beginPath();ctx.moveTo(a.x,a.y);ctx.bezierCurveTo(mid,a.y,mid,b.y,b.x,b.y);ctx.stroke();
  }
  for (const p of positions.values()) {
    const radius = p.role==="victim" ? 2.7 : p.role==="collector" ? 9 : 5;
    ctx.fillStyle=p.role==="victim"?"#d8e7ff":"#ffad50";ctx.strokeStyle="#2b2338";ctx.lineWidth=1.4;
    ctx.beginPath();ctx.arc(p.x,p.y,radius,0,Math.PI*2);ctx.fill();ctx.stroke();
    if(p.role==="collector"){ctx.strokeStyle="#ffad50";ctx.beginPath();ctx.arc(p.x,p.y,15,0,Math.PI*2);ctx.stroke();}
  }
  animateRoutes(positions,currentTrace,w,h,scale);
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
const HI = { studioTitle:"UPI नेटवर्क विश्लेषण",
  exploreMap:"जाँच करें ↗", fieldLabel:"UPI भुगतान पता", networkTitle:"नेटवर्क का अवलोकन", dataset:"सिम्युलेटेड डेटा", ringsLabel:"नेटवर्क", accountsLabel:"जुड़ी आईडी",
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
  if (currentTrace) setTrace($("#mapRing").value).catch(e => toast(e.message));
  if (lastCheck) renderVerdict(lastCheck);
};

/* ---------------- tabs ---------------- */
document.querySelectorAll(".tabs button").forEach((b) => (b.onclick = () => show(b.dataset.view)));
function show(view) {
  document.querySelectorAll(".tabs button").forEach((x) => x.classList.toggle("on", x.dataset.view === view));
  document.querySelectorAll(".view").forEach((v) => v.classList.toggle("on", v.id === "view-" + view));
  history.replaceState(null, "", "#" + view);
  if (view === "investigator") return initInvestigator();
}

/* ---------------- citizen ---------------- */
let overview, lastCheck;
async function loadOverview() {
  overview = await api(`/overview?seed=${SEED}`);
  const { danger, safe } = overview.sample_ids;
  for (const [id, v] of [["#sampleDanger", danger], ["#sampleSafe", safe]]) {
    const b = $(id); b.textContent = v; b.onclick = () => { $("#upiInput").value = v; doCheck(); };
  }
  const selector = $("#mapRing");
  selector.replaceChildren(...overview.rings.map(ring => new Option(ring.id,ring.id)));
  selector.onchange = () => setTrace(selector.value).catch(e => toast(e.message));
  if (selector.value) await setTrace(selector.value);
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
$("#explore").onclick = async () => {
  const ring = $("#mapRing").value;
  try { await show("investigator"); if (ring) await selectRing(ring); }
  catch (error) { toast(error.message); }
};
if (previewMode) {
  const submit = $("#reportForm button[type=submit]");
  submit.disabled = true;
  submit.removeAttribute("data-i18n");
  submit.textContent = "Reports require the connected app";
}
new ResizeObserver(drawOverviewNetwork).observe($("#networkDrawing"));
loadOverview().catch((e) => toast("API error: " + e.message));
const start = location.hash.slice(1);
if (["citizen", "investigator", "impact"].includes(start)) show(start);

/* Original low-resolution coastal terminal illustration. */
function paintCoast() {
  const canvas = document.querySelector("#coastArt");
  if (!canvas) return;
  const g = canvas.getContext("2d");
  if (!g) return;
  function block(x,y,w,h,color) { g.fillStyle=color; g.fillRect(x,y,w,h); }
  const sky=g.createLinearGradient(0,0,0,99);
  for(const [stop,color] of [[0,"#312354"],[.32,"#975077"],[.68,"#fa8b74"],[1,"#ffcf86"]]) sky.addColorStop(stop,color);
  block(0,0,560,128,sky);
  let seed=19;
  function noise(){seed=(seed*1664525+1013904223)>>>0;return seed/4294967296;}
  for(let i=0;i<75;i++) block(Math.floor(noise()*560),Math.floor(noise()*44),1,1,"#ffd9b8");
  for(let y=-30;y<=30;y++) {
    if(y>6 && (y+30)%7<2) continue;
    const dx=Math.floor(Math.sqrt(900-y*y)); block(383-dx,53+y,2*dx,1,"#ffe5a2");
  }
  for(let i=0;i<19;i++){const x=Math.floor(noise()*560),y=36+Math.floor(noise()*31);block(x,y,7+noise()*25,2,"#eea19a");}
  for(let x=0;x<560;x+=3){
    const ridge=76+Math.floor(6*Math.sin(x*.034)+3*Math.sin(x*.092));
    block(x,ridge,3,95-ridge,"#79537a");
  }
  for(let x=0;x<560;) {
    const w=4+Math.floor(noise()*9),h=3+Math.floor(noise()*14);
    block(x,92-h,w,h,"#483551");
    if(h>9) {block(x+1,90-h,w-2,2,"#483551");block(x+2,94-h,1,1,"#ffc898");}
    x+=w+2;
  }
  block(0,92,560,36,"#554266");block(0,93,560,2,"#d68a94");
  for(let i=0;i<250;i++){
    const x=Math.floor(noise()*560),y=96+Math.floor(noise()*31);
    block(x,y,2+Math.floor(noise()*14),1,Math.abs(x-383)<39 && noise()>.28?"#ffc491":"#926584");
  }
  function palm(x,y,size,lean) {
    const ink="#28263e";
    for(let i=0;i<size;i++) block(x+Math.round(lean*(i/size)**2),y-i,Math.max(2,Math.round(4-i/size*2)),2,ink);
    const topX=x+lean,topY=y-size;
    for(const [span,rise,drop] of [[-30,15,12],[-24,21,6],[-13,19,2],[12,21,5],[27,17,12],[32,11,17],[-19,8,19]]) {
      for(let i=0;i<20;i++) {
        const t=i/19;
        block(Math.round(topX+span*t*size/58),Math.round(topY+(drop*t*t-rise*Math.sin(Math.PI*t))*size/58),t>.8?2:3,2+Math.round(3*Math.sin(Math.PI*t)),ink);
      }
    }
  }
  for(let x=0;x<560;x+=3){const y=Math.floor(126-10*Math.exp(-((x-505)**2)/1050)-6*Math.exp(-((x-33)**2)/1300));block(x,y,3,128-y,"#28263e");}
  palm(505,121,56,-8);palm(529,122,37,5);palm(37,125,32,4);
}
paintCoast();
