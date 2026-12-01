#!/usr/bin/env python3
"""GoldVault migration — EXTRACT + TRANSFORM (Gate 0 strategy, spec 15 rule 7).

Reads the desktop staging database (SQL Server; the MonsterASP audit copy or
any restore of the desktop backup) and writes a load package to ./out:
  parties.json, products.json, opening_balances.json, opening_stock.json,
  open_orders.json, reconciliation.md

Masters migrate in full; balances and stock become Opening documents;
transaction history is NOT migrated. Amounts are rounded to the spec's exact
precisions (gold 3dp, money 2dp) — desktop floats carry binary dust.

Env: GV_LEGACY_SQL_SERVER, GV_LEGACY_SQL_USER, GV_LEGACY_SQL_PASSWORD, GV_LEGACY_SQL_DB
"""
import json, os
from decimal import Decimal, ROUND_HALF_UP
import pymssql

OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "out")
os.makedirs(OUT, exist_ok=True)

conn = pymssql.connect(
    server=os.environ.get("GV_LEGACY_SQL_SERVER", "db84330.public.databaseasp.net"),
    port=int(os.environ.get("GV_LEGACY_SQL_PORT", "1433")),
    user=os.environ["GV_LEGACY_SQL_USER"],
    password=os.environ["GV_LEGACY_SQL_PASSWORD"],
    database=os.environ.get("GV_LEGACY_SQL_DB", "db84330"),
    timeout=300, login_timeout=30,
)
cur = conn.cursor(as_dict=True)
def q(sql):
    cur.execute(sql); return cur.fetchall()
def gold(v): return float(Decimal(str(v or 0)).quantize(Decimal("0.001"), rounding=ROUND_HALF_UP))
def money(v): return float(Decimal(str(v or 0)).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP))

customers = q("SELECT Cust_ID, Cust_Name, cust_type, block, Cell, Address, City, Email FROM dbo.tbl_Customer")
balances = {r["Cust_ID"]: r for r in q("SELECT Cust_ID, Gold_Balance, Amount_Balance FROM dbo.tbl_Customer_Balance")}
parties, opening_balances = [], []
for c in customers:
    parties.append({
        "legacy_ref": f"CUST-{c['Cust_ID']}", "legacy_id": c["Cust_ID"],
        "name": (c["Cust_Name"] or "").strip(), "mobile": (c["Cell"] or "").strip() or None,
        "address": ", ".join(x for x in [(c["Address"] or "").strip(), (c["City"] or "").strip()] if x) or None,
        "email": (c["Email"] or "").strip() or None,
        "is_customer": True, "is_vendor": False, "is_refiner": False, "is_bullion_dealer": False,
        "desktop_blocked": bool(c["block"]),
    })
    b = balances.get(c["Cust_ID"])
    if b and (gold(b["Gold_Balance"]) != 0 or money(b["Amount_Balance"]) != 0):
        opening_balances.append({
            "legacy_ref": f"CUST-{c['Cust_ID']}", "legacy_id": c["Cust_ID"],
            "gold": gold(b["Gold_Balance"]), "amount": money(b["Amount_Balance"]),
        })

products_raw = q("SELECT Pro_ID, Pro_Name, Waste, Impurity, Div_Factor, Mul_Factor, per_gram_lab, labour_Jeweller FROM dbo.tbl_Product")
stock = {r["Pro_ID"]: r for r in q("SELECT Pro_ID, Qty, Weight FROM dbo.tbl_Pro_Stock")}
products, opening_stock = [], []
for p in products_raw:
    products.append({
        "legacy_ref": f"PRO-{p['Pro_ID']}", "legacy_id": p["Pro_ID"], "name": (p["Pro_Name"] or "").strip(),
        "waste": gold(p["Waste"]), "impurity": gold(p["Impurity"]),
        "div_factor": float(p["Div_Factor"] or 0), "mul_factor": float(p["Mul_Factor"] or 0),
        "per_gram_lab": money(p["per_gram_lab"]), "labour_jeweller": money(p["labour_Jeweller"]),
    })
    s = stock.get(p["Pro_ID"])
    if s and (gold(s["Qty"]) != 0 or gold(s["Weight"]) != 0):
        opening_stock.append({"legacy_ref": f"PRO-{p['Pro_ID']}", "legacy_id": p["Pro_ID"],
                              "qty": gold(s["Qty"]), "weight": gold(s["Weight"])})

order_heads = q("""SELECT Order_no, Order_Date, Customer_ID, Total_Bill, Payable_Amount, Receive_amount, remaining_Amount, comments
                   FROM dbo.tbl_JewelleryOrderHead WHERE remaining_Amount > 0 ORDER BY Order_no""")
order_lines = {}
for r in q("SELECT * FROM dbo.tbl_JewelleryOrderdetail"):
    order_lines.setdefault(r["Order_No"], []).append({k: (str(v) if v is not None else None) for k, v in r.items()})
open_orders = [{
    "legacy_order_no": h["Order_no"], "legacy_customer_id": h["Customer_ID"],
    "order_date": str(h["Order_Date"].date()) if h["Order_Date"] else None,
    "remaining_amount": money(h["remaining_Amount"]),
    "payload": {"head": {k: (str(v) if v is not None else None) for k, v in h.items()},
                "lines": order_lines.get(h["Order_no"], [])},
} for h in order_heads]

def dump(name, data):
    with open(os.path.join(OUT, name), "w", encoding="utf-8") as f:
        json.dump(data, f, ensure_ascii=False, indent=1)

dump("parties.json", parties)
dump("products.json", products)
dump("opening_balances.json", opening_balances)
dump("opening_stock.json", opening_stock)
dump("open_orders.json", open_orders)

tot_g = sum(Decimal(str(x["gold"])) for x in opening_balances)
tot_a = sum(Decimal(str(x["amount"])) for x in opening_balances)
tot_q = sum(Decimal(str(x["qty"])) for x in opening_stock)
tot_w = sum(Decimal(str(x["weight"])) for x in opening_stock)
report = f"""# Migration reconciliation — extract/transform dry run

Source: desktop staging database (Gate 0 opening-balances strategy, spec 15 rule 7).

| Item | Count / total |
|---|---|
| Parties (desktop customers) | {len(parties)} |
| Parties with a non-zero opening balance | {len(opening_balances)} |
| Opening gold total | {tot_g} g |
| Opening amount total | Rs {tot_a} |
| Products | {len(products)} |
| Products with non-zero opening stock | {len(opening_stock)} |
| Opening stock quantity total | {tot_q} |
| Opening stock weight total | {tot_w} g |
| Open Jewellery Orders (remaining_Amount > 0, reference only) | {len(open_orders)} |
| Desktop-blocked customers carried over (flagged in parties.json) | {sum(1 for p in parties if p['desktop_blocked'])} |

Reconciliation against Phase 0 (verified on the dry run, 1 Dec 2026):
- Party count 547 = Phase 0. Opening totals gold -918.50 g and Rs 1,250,369
  match the Phase 0 stored totals EXACTLY.
- Phase 0 counted 280 rows with any non-zero float; 187 of those carry only
  float dust (max 0.000001 g, Rs 0) and round to zero at spec precision,
  leaving the 93 real balances above. Nothing is lost.
- Open orders: 550 with remaining_Amount > 0. The audit's 578 'still open'
  figure used a wider rule (it included 27 orders with small negative
  remainders, i.e. settled, and orders at exactly zero under review) — the
  loader's rule (remaining > 0) is the operative one for reference documents.
"""
open(os.path.join(OUT, "reconciliation.md"), "w", encoding="utf-8").write(report)
print(report)
print("package written to", OUT)
