# FRAUDGRAPH: UPI Fraud Network Intelligence

**Most tools ask "is this transaction suspicious?" FRAUDGRAPH asks "are these separate complaints the same fraud operation?"**

A ₹1,999 "KYC update" payment looks normal on its own. But when 22 people in 12 cities each pay a different UPI ID, and every one of those IDs forwards the money within minutes to the same collector from the same two phones, that's one organised network. Today each victim's complaint is handled on its own. FRAUDGRAPH links them.

## What it does

| For | Feature |
|---|---|
| Citizens | **Check before you pay**: enter a UPI ID, get DANGER / CAUTION / SAFE with plain-language reasons (English + हिंदी) |
| Citizens | **Report fraud**: the report is instantly linked to any network it belongs to ("you are one of 12 victims") |
| Investigators | **Network map**: interactive graph of collectors, mules, cash-out points and victims |
| Investigators | **Explainable risk**: every score lists the signals behind it |
| Investigators | **Case brief**: one-click brief with freeze priority (rule-based, or Amazon Bedrock if enabled) |

### Detection signals
Pass-through (≥80% forwarded within 30 min) · shared device fingerprints · fan-in from many strangers on new accounts · layering (collecting from several pass-through accounts) · citizen reports · cash-out to crypto/OTC and night transfers.
Suspicious accounts are joined into networks through shared devices and money links (union-find), and the collector is identified by inflow from inside the network.

### Results (synthetic data, 4 seeds)
| | Precision | Recall | Rings recovered |
|---|---|---|---|
| FRAUDGRAPH (network) | 96–100% | 89–96% | 4/4 every seed |
| Single-transaction rule (flag receivers of ≥ ₹10,000) | 3–4% | 18–24% | n/a |

The data is synthetic with planted rings, so these numbers show the approach works, not real-world accuracy. Real deployment would need validation on labelled bank/NPCI data.

## AWS architecture

```
Browser ──HTTPS──► API Gateway HTTP API (throttled) ──► Lambda (Python 3.12, arm64)
                                                         ├─ serves the web app (/)
                                                         ├─ graph engine API (/api/*)
                                                         ├─► S3: transaction datasets
                                                         ├─► DynamoDB: citizen reports
                                                         └─► Bedrock (optional): case briefs
```

- **Lambda**: graph engine + API, pure Python standard library (no layers, fast cold start)
- **S3**: raw synthetic transaction batches (`datasets/seed-N.json`), encrypted, private
- **DynamoDB** (on-demand): citizen fraud reports, fed back into the graph on every analysis
- **API Gateway HTTP API**: HTTPS endpoint for the app and `/api/*`, rate limit 20 rps / burst 50
- The web app is bundled into the Lambda, so app and API share one origin (no CORS issues). CloudFront can be added in front once the AWS account is verified for it.
- **Bedrock** (optional parameter): writes investigator briefs only from computed evidence; falls back to rule-based if unavailable
- Everything is defined in [`template.yaml`](template.yaml) (AWS SAM). Region: ap-south-1 (Mumbai).

## Run locally
```bash
python3 backend/local_server.py   # http://localhost:8787
```

## Deploy
```bash
./deploy.sh                       # optional: ./deploy.sh <bedrock-model-id>
```
Live: https://nxl8m65icj.execute-api.ap-south-1.amazonaws.com/

Remove with `sam delete --stack-name fraudgraph --region ap-south-1` (empty the data S3 bucket first).

## API
`GET /api/overview` · `GET /api/graph?ring=FG-001` · `GET /api/account?id=<vpa>` · `POST /api/check` · `GET|POST /api/reports` · `POST /api/brief`. Add `?seed=N` to any route (or the web app URL) for a different synthetic dataset.

## Responsible use
All data is synthetic. FRAUDGRAPH has no access to real bank, PSP or NPCI records. Reasons are shown with every score so a human makes the decision. A production version would run inside a bank or the I4C/NCRP system, not as a public lookup on raw transaction data.
