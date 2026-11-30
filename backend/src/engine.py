"""FRAUDGRAPH core engine.

1. Synthetic UPI data generator (legit users, merchants and organised fraud rings
   with mules, collectors, shared devices and rapid layering).
2. Graph analysis: per-account risk scoring with human-readable reasons, then
   linking of suspicious accounts into fraud networks (rings).
3. Evaluation against ground truth vs a classic single-transaction rule baseline.

Pure standard library so it runs unchanged in AWS Lambda and locally.
"""
from __future__ import annotations

import random
from collections import defaultdict
from datetime import datetime, timedelta

FIRST = ["rahul", "priya", "amit", "sneha", "vikram", "anjali", "rohit", "pooja", "arjun", "kavya",
         "suresh", "neha", "manoj", "divya", "karan", "ritu", "sanjay", "meera", "deepak", "isha",
         "ajay", "nisha", "ravi", "simran", "gaurav", "tanya", "harish", "lakshmi", "imran", "fatima",
         "arun", "geeta", "naveen", "swati", "pradeep", "asha", "mohit", "rekha", "yash", "zoya"]
LAST = ["sharma", "verma", "patel", "reddy", "iyer", "khan", "singh", "das", "nair", "gupta",
        "joshi", "mehta", "rao", "yadav", "kumar", "pillai", "bose", "shah", "mishra", "jain"]
HANDLES = ["okaxis", "oksbi", "okhdfcbank", "okicici", "ybl", "paytm", "ibl", "axl"]
CITIES = ["Mumbai", "Delhi", "Bengaluru", "Pune", "Jaipur", "Lucknow", "Patna", "Indore",
          "Kolkata", "Chennai", "Hyderabad", "Bhopal", "Nagpur", "Surat", "Ranchi"]
MERCHANTS = ["kiranastore", "chaipoint", "medplus", "freshmart", "autofuel", "metrocard",
             "booksnook", "mobilerecharge", "electricitybill", "dairyfresh", "tiffinwala", "gymfit"]
SCAMS = [
    ("KYC update scam", [1999, 4999, 9999]),
    ("Fake job / task scam", [500, 1500, 3500, 7500]),
    ("Lottery / prize scam", [2500, 5100, 11000]),
    ("Fake customer care", [999, 2999, 4999]),
    ("Sextortion / threat", [5000, 10000, 15000]),
    ("Investment / trading app", [10000, 25000, 49999]),
]
MULE_HUBS = ["Jamtara", "Nuh", "Bharatpur", "Deoghar"]

T0 = datetime(2026, 11, 1, 0, 0)


def _vpa(rng, used, prefix=None):
    while True:
        name = prefix or f"{rng.choice(FIRST)}.{rng.choice(LAST)}"
        v = f"{name}{rng.randint(1, 999)}@{rng.choice(HANDLES)}"
        if v not in used:
            used.add(v)
            return v


def generate(seed: int = 42, n_users: int = 220, n_rings: int = 4, days: int = 14) -> dict:
    """Return a synthetic dataset: accounts, transactions, citizen reports and ground truth."""
    rng = random.Random(seed)
    used: set[str] = set()
    accounts: dict[str, dict] = {}
    txns: list[dict] = []
    reports: list[dict] = []
    truth: dict[str, list[str]] = {}

    def add_acct(vpa, kind, age_days, device, city, ring=None):
        accounts[vpa] = {"id": vpa, "kind": kind, "age_days": age_days, "device": device,
                         "city": city, "ring": ring}

    def add_tx(src, dst, amt, ts, note=""):
        txns.append({"id": f"T{len(txns)+1:05d}", "from": src, "to": dst, "amount": round(amt, 2),
                     "ts": ts.isoformat(timespec="minutes"), "note": note})

    # --- legit population ------------------------------------------------
    users = []
    for i in range(n_users):
        v = _vpa(rng, used)
        add_acct(v, "user", rng.randint(200, 3000), f"DEV-{rng.randint(100000, 999999)}", rng.choice(CITIES))
        users.append(v)
    merchants = []
    for m in MERCHANTS:
        v = f"{m}{rng.randint(10, 99)}@{rng.choice(['ybl', 'paytm', 'okaxis'])}"
        used.add(v)
        add_acct(v, "merchant", rng.randint(400, 2500), f"POS-{rng.randint(1000, 9999)}", rng.choice(CITIES))
        merchants.append(v)

    span = days * 24 * 60
    for _ in range(n_users * 9):
        ts = T0 + timedelta(minutes=rng.randint(0, span))
        ts = ts.replace(hour=rng.choice(range(7, 23)))
        if rng.random() < 0.62:
            add_tx(rng.choice(users), rng.choice(merchants), rng.choice([40, 60, 120, 250, 480, 799, 1200, 2300]) * rng.uniform(0.8, 1.2), ts, "purchase")
        else:
            a, b = rng.sample(users, 2)
            add_tx(a, b, rng.choice([200, 500, 1000, 1500, 3000, 5000, 12000, 25000]) * rng.uniform(0.7, 1.1), ts, "p2p")
    # some legit big payments (rent, fees) to make the naive baseline noisy
    for _ in range(n_users // 4):
        a, b = rng.sample(users, 2)
        add_tx(a, b, rng.choice([15000, 18000, 22000, 35000, 60000]), T0 + timedelta(minutes=rng.randint(0, span)), "rent/fees")

    # --- fraud rings -----------------------------------------------------
    victims_pool = users[:]
    rng.shuffle(victims_pool)
    for r in range(n_rings):
        ring_id = f"RING-{r+1}"
        scam, amounts = SCAMS[r % len(SCAMS)]
        hub = MULE_HUBS[r % len(MULE_HUBS)]
        shared_devices = [f"DEV-{rng.randint(100000, 999999)}" for _ in range(2)]
        collector = _vpa(rng, used)
        add_acct(collector, "collector", rng.randint(20, 90), shared_devices[0], hub, ring_id)
        mules = []
        for _ in range(rng.randint(4, 7)):
            v = _vpa(rng, used)
            add_acct(v, "mule", rng.randint(2, 30), rng.choice(shared_devices), hub, ring_id)
            mules.append(v)
        truth[ring_id] = [collector] + mules

        n_victims = rng.randint(10, 22)
        victims = [victims_pool.pop() for _ in range(n_victims)]
        for vic in victims:
            mule = rng.choice(mules)
            ts = T0 + timedelta(minutes=rng.randint(0, span))
            amt = rng.choice(amounts)
            add_tx(vic, mule, amt, ts, scam)
            # rapid layering: mule forwards 85-98% within minutes
            fwd = amt * rng.uniform(0.85, 0.98)
            hop_ts = ts + timedelta(minutes=rng.randint(2, 25))
            if rng.random() < 0.35 and len(mules) > 1:
                mid = rng.choice([m for m in mules if m != mule])
                add_tx(mule, mid, fwd, hop_ts, "")
                add_tx(mid, collector, fwd * 0.97, hop_ts + timedelta(minutes=rng.randint(1, 10)), "")
            else:
                add_tx(mule, collector, fwd, hop_ts, "")
            if rng.random() < 0.45:  # some victims file a complaint (like cybercrime.gov.in / 1930)
                reports.append({"id": f"R{len(reports)+1:04d}", "reporter": vic, "upi_id": mule,
                                "amount": amt, "category": scam, "city": accounts[vic]["city"],
                                "ts": (ts + timedelta(hours=rng.randint(1, 30))).isoformat(timespec="minutes"),
                                "source": "synthetic"})
        # collector cashes out at night
        for _ in range(rng.randint(2, 4)):
            add_tx(collector, f"cashout{r}@crypto-otc" if rng.random() < 0.5 else rng.choice(merchants),
                   rng.choice([20000, 45000, 90000]), T0 + timedelta(minutes=rng.randint(0, span)), "")
        if f"cashout{r}@crypto-otc" not in accounts:
            add_acct(f"cashout{r}@crypto-otc", "exit", 15, "UNKNOWN", hub, ring_id)

    txns.sort(key=lambda t: t["ts"])
    return {"seed": seed, "accounts": accounts, "transactions": txns, "reports": reports, "truth": truth}


# ----------------------------------------------------------------------
# Analysis
# ----------------------------------------------------------------------
class _DSU:
    def __init__(self):
        self.p = {}

    def find(self, x):
        self.p.setdefault(x, x)
        while self.p[x] != x:
            self.p[x] = self.p[self.p[x]]
            x = self.p[x]
        return x

    def union(self, a, b):
        self.p[self.find(a)] = self.find(b)


def _ts(s):
    return datetime.fromisoformat(s)


def analyze(data: dict, extra_reports: list[dict] | None = None, threshold: int = 45) -> dict:
    accounts = data["accounts"]
    txns = data["transactions"]
    reports = list(data.get("reports", [])) + list(extra_reports or [])

    inc = defaultdict(list)
    out = defaultdict(list)
    for t in txns:
        out[t["from"]].append(t)
        inc[t["to"]].append(t)
    device_members = defaultdict(set)
    for a in accounts.values():
        if a["device"] and a["device"] != "UNKNOWN":
            device_members[a["device"]].add(a["id"])
    reports_by = defaultdict(list)
    for r in reports:
        reports_by[r["upi_id"]].append(r)

    # rapid pass-through edges: money in, then >=80% out within 30 minutes
    passthrough = defaultdict(set)  # acct -> set(next hop)
    pt_count = defaultdict(int)
    for acct, ins in inc.items():
        outs = sorted(out.get(acct, []), key=lambda t: t["ts"])
        if not outs:
            continue
        for t in ins:
            tin = _ts(t["ts"])
            for o in outs:
                dt = (_ts(o["ts"]) - tin).total_seconds() / 60
                if 0 <= dt <= 30 and o["amount"] >= 0.8 * t["amount"]:
                    passthrough[acct].add(o["to"])
                    pt_count[acct] += 1
                    break

    scores = {}
    for vpa, a in accounts.items():
        if a["kind"] == "merchant":
            continue
        reasons = []
        s = 0
        ins, outs = inc.get(vpa, []), out.get(vpa, [])
        senders = {t["from"] for t in ins}
        in_amt = sum(t["amount"] for t in ins)
        out_amt = sum(t["amount"] for t in outs)
        if a["age_days"] <= 30 and len(senders) >= 3:
            s += 15
            reasons.append(f"New account ({a['age_days']} days old) already receiving from {len(senders)} people")
        if len(senders) >= 6:
            s += 15
            reasons.append(f"High fan-in: {len(senders)} unique senders")
        if pt_count[vpa] >= 2:
            s += 25
            reasons.append(f"Pass-through behaviour: forwarded >=80% of incoming money within 30 min, {pt_count[vpa]} times")
        if in_amt > 0 and 0.85 <= out_amt / in_amt <= 1.05 and len(ins) >= 3:
            s += 10
            reasons.append(f"Retains almost nothing: {out_amt / in_amt:.0%} of inflow moved out")
        shared = device_members.get(a["device"], set()) - {vpa}
        if shared:
            s += 20
            reasons.append(f"Device {a['device']} shared with {len(shared)} other UPI IDs")
        if reports_by.get(vpa):
            n = len(reports_by[vpa])
            s += min(30, 15 + 5 * n)
            reasons.append(f"{n} citizen fraud report(s) filed against this UPI ID")
        night = [t for t in outs if _ts(t["ts"]).hour < 5]
        if len(night) >= 2:
            s += 5
            reasons.append(f"{len(night)} large outgoing transfers between 00:00-05:00")
        if any(t["to"].endswith("@crypto-otc") for t in outs):
            s += 15
            reasons.append("Cash-out to crypto / OTC exit account")
        upstream_mules = sum(1 for src in senders if pt_count[src] >= 1)
        if upstream_mules >= 2:
            s += 20
            reasons.append(f"Collects layered funds from {upstream_mules} pass-through accounts")
        scores[vpa] = {"score": min(100, s), "reasons": reasons, "in_amount": round(in_amt), "out_amount": round(out_amt),
                       "senders": len(senders), "reports": len(reports_by.get(vpa, []))}

    suspicious = {v for v, sc in scores.items() if sc["score"] >= threshold}

    # link suspicious accounts into networks
    dsu = _DSU()
    for v in suspicious:
        dsu.find(v)
    for dev, members in device_members.items():
        m = [x for x in members if x in suspicious]
        for x in m[1:]:
            dsu.union(m[0], x)
    for src, dsts in passthrough.items():
        if src in suspicious:
            for d in dsts:
                if d in suspicious:
                    dsu.union(src, d)
    for t in txns:  # strong money link between two suspicious accounts
        if t["from"] in suspicious and t["to"] in suspicious:
            dsu.union(t["from"], t["to"])

    groups = defaultdict(set)
    for v in suspicious:
        groups[dsu.find(v)].add(v)

    rings = []
    for members in groups.values():
        if len(members) < 3:
            continue
        # attach exit accounts receiving from members
        exits = {t["to"] for m in members for t in out.get(m, []) if t["to"].endswith("@crypto-otc")}
        victim_tx = [t for m in members for t in inc.get(m, []) if t["from"] not in members]
        victims = {t["from"] for t in victim_tx}
        loss = sum(t["amount"] for t in victim_tx)
        collector = max(members, key=lambda m: sum(t["amount"] for t in inc.get(m, []) if t["from"] in members))
        devices = {accounts[m]["device"] for m in members}
        cats = defaultdict(int)
        for t in victim_tx:
            if t["note"]:
                cats[t["note"]] += 1
        for m in members:
            for r in reports_by.get(m, []):
                cats[r["category"]] += 1
        rep = sum(len(reports_by.get(m, [])) for m in members)
        cities = defaultdict(int)
        for v in victims:
            cities[accounts.get(v, {}).get("city", "?")] += 1
        avg = sum(scores[m]["score"] for m in members) / len(members)
        risk = min(100, round(avg * 0.7 + min(30, len(victims))))
        rings.append({
            "members": sorted(members, key=lambda m: -scores[m]["score"]),
            "collector": collector,
            "exits": sorted(exits),
            "victims": sorted(victims),
            "victim_count": len(victims),
            "estimated_loss": round(loss),
            "reports": rep,
            "devices": sorted(devices),
            "scam_type": max(cats, key=cats.get) if cats else "Unknown",
            "base_city": accounts[collector]["city"],
            "victim_cities": dict(sorted(cities.items(), key=lambda kv: -kv[1])),
            "risk": risk,
        })
    rings.sort(key=lambda r: -r["estimated_loss"])
    for i, r in enumerate(rings):
        r["id"] = f"FG-{i+1:03d}"
        r["summary"] = explain_ring(r, scores)

    return {"scores": scores, "rings": rings, "suspicious": sorted(suspicious),
            "stats": {"accounts": len(accounts), "transactions": len(txns), "reports": len(reports),
                      "suspicious_accounts": len(suspicious), "rings": len(rings),
                      "loss_traced": sum(r["estimated_loss"] for r in rings),
                      "victims": len({v for r in rings for v in r["victims"]})}}


def explain_ring(r: dict, scores: dict) -> str:
    c = r["collector"]
    mules = [m for m in r["members"] if m != c]
    top = scores[c]["reasons"][:2]
    return (f"{len(r['members'])} UPI IDs operate as one network running a '{r['scam_type']}'. "
            f"{len(mules)} mule accounts received ₹{r['estimated_loss']:,} from {r['victim_count']} victims "
            f"and forwarded it within minutes to collector {c}. "
            f"They share {len(r['devices'])} device fingerprint(s), so separate complaints filed in "
            f"{', '.join(list(r['victim_cities'])[:3])} point to the same operator based around {r['base_city']}. "
            f"Collector signals: {'; '.join(top) if top else 'n/a'}.")


def evaluate(data: dict, result: dict) -> dict:
    """Compare network detection vs a classic per-transaction rule (flag txns >= ₹10,000)."""
    truth_accts = {a for m in data["truth"].values() for a in m}
    flagged = set(result["suspicious"])
    tp = len(flagged & truth_accts)
    prec = tp / len(flagged) if flagged else 0
    rec = tp / len(truth_accts) if truth_accts else 0

    rule_flag = {t["to"] for t in data["transactions"] if t["amount"] >= 10000}
    btp = len(rule_flag & truth_accts)
    bprec = btp / len(rule_flag) if rule_flag else 0
    brec = btp / len(truth_accts) if truth_accts else 0

    rings_found = 0
    for members in data["truth"].values():
        ms = set(members)
        if any(len(ms & set(r["members"])) >= 0.6 * len(ms) for r in result["rings"]):
            rings_found += 1
    return {"fraudgraph": {"precision": round(prec, 3), "recall": round(rec, 3), "flagged": len(flagged)},
            "single_txn_rule": {"precision": round(bprec, 3), "recall": round(brec, 3), "flagged": len(rule_flag),
                                "rule": "flag any receiver of a transaction >= ₹10,000"},
            "rings_recovered": rings_found, "rings_total": len(data["truth"])}


def check_upi(data: dict, result: dict, upi_id: str) -> dict:
    """Citizen-facing 'check before you pay' lookup."""
    upi_id = upi_id.strip().lower()
    sc = result["scores"].get(upi_id)
    ring = next((r for r in result["rings"] if upi_id in r["members"]), None)
    if upi_id not in data["accounts"] and not sc:
        return {"upi_id": upi_id, "verdict": "UNKNOWN", "score": None,
                "message": "No transaction history in FRAUDGRAPH. Pay only if you know this person.", "reasons": []}
    if data["accounts"].get(upi_id, {}).get("kind") == "merchant":
        return {"upi_id": upi_id, "verdict": "SAFE", "score": 0, "message": "Verified merchant pattern.", "reasons": []}
    score = sc["score"] if sc else 0
    if ring or score >= 70:
        verdict, msg = "DANGER", "Do NOT pay. This UPI ID is linked to an active fraud network."
    elif score >= 35:
        verdict, msg = "CAUTION", "Unusual activity on this UPI ID. Verify the person by a phone call before paying."
    else:
        verdict, msg = "SAFE", "No fraud signals found."
    return {"upi_id": upi_id, "verdict": verdict, "score": score, "message": msg,
            "reasons": sc["reasons"] if sc else [], "ring": ring["id"] if ring else None,
            "ring_victims": ring["victim_count"] if ring else 0}


def graph_payload(data: dict, result: dict, ring_id: str | None = None) -> dict:
    """Nodes/edges for the investigator graph. Focus on rings + their victims (keeps graph readable)."""
    rings = [r for r in result["rings"] if ring_id in (None, r["id"])]
    ring_of = {}
    for r in rings:
        for m in r["members"]:
            ring_of[m] = r["id"]
        for e in r["exits"]:
            ring_of[e] = r["id"]
    keep = set(ring_of)
    for r in rings:
        keep |= set(r["victims"])
    edges = defaultdict(lambda: {"amount": 0, "count": 0})
    for t in data["transactions"]:
        if t["from"] in keep and t["to"] in keep and (t["from"] in ring_of or t["to"] in ring_of):
            e = edges[(t["from"], t["to"])]
            e["amount"] += t["amount"]
            e["count"] += 1
    nodes = []
    for v in keep:
        a = data["accounts"].get(v, {"kind": "exit", "device": "", "city": ""})
        role = "victim"
        if v in ring_of:
            role = "exit" if v.endswith("@crypto-otc") else ("collector" if any(r["collector"] == v for r in rings) else "mule")
        nodes.append({"id": v, "role": role, "ring": ring_of.get(v), "device": a["device"], "city": a["city"],
                      "score": result["scores"].get(v, {}).get("score", 0)})
    return {"nodes": nodes,
            "edges": [{"source": s, "target": d, "amount": round(e["amount"]), "count": e["count"]} for (s, d), e in edges.items()]}
