"""FRAUDGRAPH API — AWS Lambda handler (API Gateway HTTP API, payload v2).

Routes
  GET  /api/health
  GET  /api/overview?seed=42            stats, rings, evaluation vs baseline
  GET  /api/graph?seed=42&ring=FG-001   nodes/edges for the investigator graph
  GET  /api/account?seed=42&id=<vpa>    full risk profile of one UPI ID
  POST /api/check   {"upi_id", "seed"}  citizen "check before you pay"
  POST /api/reports {"upi_id","amount","category","city","description"}  citizen fraud report
  GET  /api/reports                     latest citizen reports
  POST /api/brief   {"seed","ring"}     investigator case brief (Bedrock if configured, else rule-based)

Storage
  S3 (DATA_BUCKET)        raw synthetic transaction datasets: datasets/seed-<n>.json
  DynamoDB (REPORTS_TABLE) citizen fraud reports
Both fall back to local disk/memory when the env vars are absent (local dev).
"""
from __future__ import annotations

import json
import os
import time
import uuid
from datetime import datetime, timezone

import engine

DATA_BUCKET = os.environ.get("DATA_BUCKET")
REPORTS_TABLE = os.environ.get("REPORTS_TABLE")
BEDROCK_MODEL_ID = os.environ.get("BEDROCK_MODEL_ID", "")
LOCAL_DIR = os.environ.get("LOCAL_DATA_DIR", "/tmp/fraudgraph")

_cache: dict[int, tuple[dict, dict, float]] = {}
_local_reports: list[dict] = []
_s3 = _ddb = _bedrock = None


def _clients():
    global _s3, _ddb
    if (DATA_BUCKET or REPORTS_TABLE) and _s3 is None:
        import boto3
        _s3 = boto3.client("s3")
        _ddb = boto3.resource("dynamodb").Table(REPORTS_TABLE) if REPORTS_TABLE else None
    return _s3, _ddb


# ---------------------------------------------------------------- storage
def load_dataset(seed: int) -> dict:
    key = f"datasets/seed-{seed}.json"
    s3, _ = _clients()
    if DATA_BUCKET:
        try:
            return json.loads(s3.get_object(Bucket=DATA_BUCKET, Key=key)["Body"].read())
        except s3.exceptions.NoSuchKey:
            data = engine.generate(seed)
            s3.put_object(Bucket=DATA_BUCKET, Key=key, Body=json.dumps(data).encode(), ContentType="application/json")
            return data
    path = os.path.join(LOCAL_DIR, f"seed-{seed}.json")
    if os.path.exists(path):
        with open(path) as f:
            return json.load(f)
    data = engine.generate(seed)
    os.makedirs(LOCAL_DIR, exist_ok=True)
    with open(path, "w") as f:
        json.dump(data, f)
    return data


def list_reports(limit: int = 200) -> list[dict]:
    _, ddb = _clients()
    if ddb is not None:
        items = ddb.scan(Limit=limit).get("Items", [])
        for it in items:
            it["amount"] = float(it.get("amount", 0))
        return sorted(items, key=lambda r: r.get("ts", ""), reverse=True)
    return sorted(_local_reports, key=lambda r: r["ts"], reverse=True)[:limit]


def save_report(rep: dict):
    _, ddb = _clients()
    if ddb is not None:
        from decimal import Decimal
        ddb.put_item(Item={**rep, "amount": Decimal(str(rep["amount"]))})
    else:
        _local_reports.append(rep)


def state(seed: int):
    """Dataset + analysis (citizen reports from DynamoDB are fed into the graph). Cached 30 s."""
    hit = _cache.get(seed)
    if hit and time.time() - hit[2] < 30:
        return hit[0], hit[1]
    data = load_dataset(seed)
    result = engine.analyze(data, extra_reports=list_reports())
    _cache[seed] = (data, result, time.time())
    return data, result


# ---------------------------------------------------------------- brief
def case_brief(data, result, ring) -> dict:
    facts = {k: ring[k] for k in ("id", "scam_type", "collector", "members", "victim_count", "estimated_loss",
                                   "reports", "devices", "base_city", "victim_cities", "exits", "risk")}
    facts["member_signals"] = {m: result["scores"][m]["reasons"] for m in ring["members"]}
    if BEDROCK_MODEL_ID:
        try:
            global _bedrock
            if _bedrock is None:
                import boto3
                _bedrock = boto3.client("bedrock-runtime")
            prompt = ("You are assisting an Indian cyber-crime police investigator. Using ONLY the JSON facts below "
                      "(synthetic demo data), write a concise case brief with sections: Summary, How the network operates, "
                      "Evidence, Recommended actions (freeze requests under the 1930 helpline / NCRP process, which accounts first). "
                      "Do not invent facts. Max 220 words.\n\n" + json.dumps(facts))
            out = _bedrock.converse(modelId=BEDROCK_MODEL_ID,
                                    messages=[{"role": "user", "content": [{"text": prompt}]}],
                                    inferenceConfig={"maxTokens": 600, "temperature": 0.2})
            return {"source": "bedrock", "model": BEDROCK_MODEL_ID,
                    "text": out["output"]["message"]["content"][0]["text"]}
        except Exception as e:  # never break the demo on model access issues
            fallback = _template_brief(ring, result)
            fallback["note"] = f"Bedrock unavailable ({type(e).__name__}); rule-based brief shown."
            return fallback
    return _template_brief(ring, result)


def _template_brief(ring, result) -> dict:
    mules = [m for m in ring["members"] if m != ring["collector"]]
    order = sorted(mules, key=lambda m: -result["scores"][m]["in_amount"])
    lines = [
        f"SUMMARY\n{ring['summary']}",
        "HOW IT OPERATES\nVictims pay a mule UPI ID after a "
        f"{ring['scam_type'].lower()} contact. Each mule forwards 85-98% of the money within minutes to "
        f"{ring['collector']}" + (f", which cashes out via {', '.join(ring['exits'])}." if ring['exits'] else "."),
        "EVIDENCE\n" + "\n".join(f"- {m}: " + "; ".join(result['scores'][m]['reasons'][:3]) for m in ring["members"][:5]),
        "RECOMMENDED ACTIONS\n"
        f"1. Request immediate debit freeze on collector {ring['collector']}.\n"
        f"2. Freeze mules in order of inflow: {', '.join(order[:4])}.\n"
        f"3. Link the {ring['reports']} existing complaints into one case (victims across {len(ring['victim_cities'])} cities).\n"
        f"4. Ask the PSP/bank for KYC + device logs for {', '.join(ring['devices'])}.",
    ]
    return {"source": "rules", "text": "\n\n".join(lines)}


# ---------------------------------------------------------------- http
def _resp(code, body):
    return {"statusCode": code,
            "headers": {"Content-Type": "application/json", "Access-Control-Allow-Origin": "*",
                        "Access-Control-Allow-Headers": "Content-Type",
                        "Access-Control-Allow-Methods": "GET,POST,OPTIONS"},
            "body": json.dumps(body, default=str)}


STATIC_DIR = os.path.join(os.path.dirname(os.path.abspath(__file__)), "static")
STATIC_TYPES = {"index.html": "text/html; charset=utf-8", "app.js": "application/javascript; charset=utf-8",
                "styles.css": "text/css; charset=utf-8"}


def _static(path):
    """Serve the web app from the Lambda package (fixed allow-list, no path traversal)."""
    name = path.strip("/") or "index.html"
    if name not in STATIC_TYPES:
        name = "index.html"
    try:
        with open(os.path.join(STATIC_DIR, name), encoding="utf-8") as f:
            body = f.read()
    except FileNotFoundError:
        return _resp(404, {"error": "web app not bundled"})
    return {"statusCode": 200, "headers": {"Content-Type": STATIC_TYPES[name], "Cache-Control": "public, max-age=60"},
            "body": body}


def _seed(q, b=None):
    try:
        return max(1, min(9999, int((b or {}).get("seed") or q.get("seed") or 42)))
    except ValueError:
        return 42


def handler(event, context=None):
    method = event.get("requestContext", {}).get("http", {}).get("method", "GET")
    path = event.get("rawPath", "/")
    q = event.get("queryStringParameters") or {}
    try:
        body = json.loads(event.get("body") or "{}")
    except json.JSONDecodeError:
        return _resp(400, {"error": "invalid JSON"})
    if method == "OPTIONS":
        return _resp(204, {})
    if not path.startswith("/api/"):
        return _static(path)

    try:
        if path == "/api/health":
            return _resp(200, {"ok": True, "storage": "s3+dynamodb" if DATA_BUCKET else "local",
                               "bedrock": bool(BEDROCK_MODEL_ID)})

        if path == "/api/overview" and method == "GET":
            seed = _seed(q)
            data, result = state(seed)
            rings = [{k: v for k, v in r.items() if k not in ("victims",)} for r in result["rings"]]
            return _resp(200, {"seed": seed, "stats": result["stats"], "rings": rings,
                               "evaluation": engine.evaluate(data, result),
                               "sample_ids": {"danger": result["rings"][0]["members"][1] if result["rings"] else None,
                                              "safe": next(v for v, a in data["accounts"].items() if a["kind"] == "user"
                                                           and result["scores"].get(v, {}).get("score", 0) == 0)}})

        if path == "/api/graph" and method == "GET":
            data, result = state(_seed(q))
            return _resp(200, engine.graph_payload(data, result, q.get("ring") or None))

        if path == "/api/account" and method == "GET":
            data, result = state(_seed(q))
            vid = (q.get("id") or "").strip().lower()
            acct = data["accounts"].get(vid)
            if not acct:
                return _resp(404, {"error": "unknown UPI ID"})
            txns = [t for t in data["transactions"] if vid in (t["from"], t["to"])][-40:]
            return _resp(200, {"account": acct, "risk": result["scores"].get(vid), "transactions": txns,
                               "ring": next((r["id"] for r in result["rings"] if vid in r["members"]), None)})

        if path == "/api/check" and method == "POST":
            data, result = state(_seed(q, body))
            upi = str(body.get("upi_id", ""))[:80]
            if "@" not in upi:
                return _resp(400, {"error": "Enter a UPI ID like name@bank"})
            return _resp(200, engine.check_upi(data, result, upi))

        if path == "/api/reports" and method == "GET":
            return _resp(200, {"reports": list_reports(50)})

        if path == "/api/reports" and method == "POST":
            upi = str(body.get("upi_id", "")).strip().lower()[:80]
            if "@" not in upi:
                return _resp(400, {"error": "Enter the UPI ID you paid"})
            try:
                amount = max(0.0, min(1e7, float(body.get("amount") or 0)))
            except ValueError:
                amount = 0.0
            rep = {"id": "C-" + uuid.uuid4().hex[:8].upper(), "upi_id": upi, "amount": amount,
                   "category": str(body.get("category", "Other"))[:60], "city": str(body.get("city", ""))[:40],
                   "description": str(body.get("description", ""))[:500], "reporter": "citizen",
                   "ts": datetime.now(timezone.utc).isoformat(timespec="minutes"), "source": "citizen"}
            save_report(rep)
            _cache.clear()
            data, result = state(_seed(q, body))
            ring = next((r for r in result["rings"] if upi in r["members"]), None)
            return _resp(201, {"report": rep, "linked_ring": ring["id"] if ring else None,
                               "linked_victims": ring["victim_count"] if ring else 0,
                               "linked_reports": ring["reports"] if ring else 0})

        if path == "/api/brief" and method == "POST":
            data, result = state(_seed(q, body))
            ring = next((r for r in result["rings"] if r["id"] == body.get("ring")), None)
            if not ring:
                return _resp(404, {"error": "unknown ring"})
            return _resp(200, case_brief(data, result, ring))

        return _resp(404, {"error": f"no route {method} {path}"})
    except Exception as e:
        print("ERROR", repr(e))
        return _resp(500, {"error": "internal error"})
