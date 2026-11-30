# Techfest Campus to Cloud: FRAUDGRAPH submission pack

Fill in: **Prototype URL:** `<CloudFront URL from deploy.sh>` · **Repo:** `<GitHub URL>` · **Demo video:** `<link>`

---

## 1. Idea brief

**Problem.** UPI fraud in India is organised. Gangs run scripted scams (fake KYC, job tasks, lotteries, fake customer care) and move money through dozens of rented "mule" accounts that pass it to a collector within minutes. Victims report one by one, through 1930 or cybercrime.gov.in, to different police stations in different cities. Each complaint looks small and isolated, so the network behind it stays invisible and the money is gone before anyone connects the dots. Citizens also have no simple way to know whether a UPI ID has already cheated someone.

**Insight.** Detect *networks*, not transactions. A single ₹1,999 payment is unremarkable. Twenty such payments to accounts that share two phones and all forward to one collector are not.

**Solution.** FRAUDGRAPH builds a payment graph from transaction records and citizen reports, scores every account with explainable signals, and joins suspicious accounts into fraud networks.
- *Citizens*: check a UPI ID before paying (English/Hindi); report a fraud and see it linked to others instantly.
- *Investigators*: interactive network map, collector identification, loss and victim totals, a freeze-priority case brief.

**Bharat impact.** One victim's report protects the next payer. Scattered FIRs across cities become one case. Mule accounts can be frozen in order of inflow while money is still moving. Hindi interface for non-English users.

**Results on synthetic data.** 96–100% precision and 89–96% recall on fraud accounts, all planted rings recovered on 4 different datasets, against 3–4% precision for a "flag large transactions" rule.

## 2. AWS build summary

| Service | Role |
|---|---|
| AWS Lambda (Python 3.12, arm64) | Graph engine and REST API: scoring, ring detection, citizen check, reports, briefs |
| Amazon API Gateway (HTTP API) | `/api/*` routes with throttling (20 rps, burst 50) |
| Amazon S3 | Encrypted private store for transaction datasets; second bucket hosts the web app |
| Amazon DynamoDB (on-demand) | Citizen fraud reports, merged into the graph on every analysis |
| Amazon CloudFront (OAC) | HTTPS delivery of the app and same-origin API proxy |
| Amazon Bedrock (optional) | Investigator case brief written only from computed evidence, with rule-based fallback |
| AWS SAM / CloudFormation | Whole stack as code in `template.yaml`, one-command deploy |

Design choices: serverless and pay-per-request (near-zero idle cost, scales with complaint spikes); pure-Python engine with no dependencies for fast cold starts; S3 buckets private with public access blocked; least-privilege IAM via SAM policy templates; region ap-south-1 (Mumbai) for data residency.

## 3. Three-minute demo script

**0:00–0:20 Hook.** "Indians file lakhs of cyber-fraud complaints every year (check the latest I4C/NCRP figure before recording). Each one is handled alone. But fraud isn't done alone. It's done by networks."

**0:20–0:55 Citizen check.** Open the app. Paste a safe UPI ID → green. Paste the danger sample → red DANGER: "linked to network FG-001, already took money from 22 people", with reasons: 21-day-old account, device shared with 5 other IDs, forwards money within 30 minutes. Toggle Hindi.

**0:55–1:20 Report.** Fill the report form for a UPI ID from FG-002. Result: "linked to network FG-002: 12 victims, 5 reports. Investigators can see your case together with theirs." That's the moment a lone complaint becomes part of a case.

**1:20–2:15 Investigator.** Switch tab. KPIs: 4 networks, 65 victims, ₹3.1 lakh traced. Click FG-001: the graph collapses to one ring with the collector in red, mules in orange, victims around them. Click a mule to show its "why flagged" list and transactions. Click *Generate case brief* to get the freeze order: collector first, then mules by inflow, plus device IDs to request from the bank.

**2:15–2:40 Why it's different.** "How it works" tab: network detection 100% precision vs 3% for a transaction-size rule on the same data. Be upfront that this is synthetic data.

**2:40–3:00 AWS + close.** Show the architecture strip: CloudFront → API Gateway → Lambda → S3 + DynamoDB, all serverless, deployed in Mumbai. "FRAUDGRAPH turns lakhs of isolated complaints into a handful of networks you can actually stop."

## 4. Honest limitations (say these if asked)
- Synthetic data only; no access to real bank/NPCI data. Real accuracy will be lower.
- Device fingerprints and account age would come from PSPs/banks in production.
- A public lookup on real data would need legal and privacy controls; the realistic home is inside banks or I4C/NCRP.
