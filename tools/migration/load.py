#!/usr/bin/env python3
"""GoldVault migration — LOAD (run once at cutover, after extract_transform).

Inserts masters into PostgreSQL (idempotent by legacy_ref), creates DRAFT
Opening Balance / Opening Stock documents with their lines, and stores the
open desktop orders as reference rows. Posting the OB/OS documents is a
deliberate human step in the web app (it allocates the dual numbers and
applies the balances atomically — spec sections 8A, 9.11).

Env: DATABASE_URL, GV_COMPANY_ID, GV_BRANCH_ID, GV_AS_OF_DATE (YYYY-MM-DD)
Requires: pip install "psycopg[binary]"
"""
import json, os, sys
import psycopg

BASE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(BASE, "out")
def load(name):
    with open(os.path.join(OUT, name), encoding="utf-8") as f:
        return json.load(f)

company_id = os.environ["GV_COMPANY_ID"]
branch_id = os.environ["GV_BRANCH_ID"]
as_of = os.environ["GV_AS_OF_DATE"]

parties = load("parties.json"); products = load("products.json")
ob = load("opening_balances.json"); os_lines = load("opening_stock.json"); orders = load("open_orders.json")

with psycopg.connect(os.environ["DATABASE_URL"]) as conn:
    conn.execute("SELECT set_config('app.company_id', %s, false)", (company_id,))
    party_ids, product_ids = {}, {}
    for p in parties:
        row = conn.execute(
            """INSERT INTO parties (company_id, name, mobile, address, is_customer, is_vendor, is_refiner, is_bullion_dealer, legacy_ref)
               VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s)
               ON CONFLICT (company_id, legacy_ref) WHERE legacy_ref IS NOT NULL DO UPDATE SET name = EXCLUDED.name
               RETURNING id""",
            (company_id, p["name"], p["mobile"], p["address"], p["is_customer"], p["is_vendor"], p["is_refiner"], p["is_bullion_dealer"], p["legacy_ref"]),
        ).fetchone()
        party_ids[p["legacy_ref"]] = row[0]
        conn.execute("INSERT INTO party_balances (party_id, company_id) VALUES (%s,%s) ON CONFLICT DO NOTHING", (row[0], company_id))
    for p in products:
        row = conn.execute(
            """INSERT INTO products (company_id, name, legacy_ref, waste, impurity, div_factor, mul_factor, per_gram_lab, labour_jeweller)
               VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s)
               ON CONFLICT (company_id, legacy_ref) WHERE legacy_ref IS NOT NULL DO UPDATE SET name = EXCLUDED.name
               RETURNING id""",
            (company_id, p["name"], p["legacy_ref"], p["waste"], p["impurity"], p["div_factor"], p["mul_factor"], p["per_gram_lab"], p["labour_jeweller"]),
        ).fetchone()
        product_ids[p["legacy_ref"]] = row[0]

    doc = conn.execute(
        """INSERT INTO opening_balance_documents (company_id, branch_id, as_of_date) VALUES (%s,%s,%s) RETURNING id""",
        (company_id, branch_id, as_of),
    ).fetchone()[0]
    for line in ob:
        conn.execute("INSERT INTO opening_balance_lines (document_id, party_id, gold, amount) VALUES (%s,%s,%s,%s)",
                     (doc, party_ids[line["legacy_ref"]], line["gold"], line["amount"]))
    sdoc = conn.execute(
        """INSERT INTO opening_stock_documents (company_id, branch_id, as_of_date) VALUES (%s,%s,%s) RETURNING id""",
        (company_id, branch_id, as_of),
    ).fetchone()[0]
    for line in os_lines:
        conn.execute("INSERT INTO opening_stock_lines (document_id, product_id, qty, weight) VALUES (%s,%s,%s,%s)",
                     (sdoc, product_ids[line["legacy_ref"]], line["qty"], line["weight"]))
    for o in orders:
        conn.execute(
            """INSERT INTO migration_open_orders (company_id, legacy_order_no, legacy_customer_id, order_date, remaining_amount, payload)
               VALUES (%s,%s,%s,%s,%s,%s) ON CONFLICT (company_id, legacy_order_no) DO NOTHING""",
            (company_id, o["legacy_order_no"], o["legacy_customer_id"], o["order_date"], o["remaining_amount"], json.dumps(o["payload"])),
        )
    conn.commit()

print(f"loaded: {len(parties)} parties, {len(products)} products, OB draft {doc} ({len(ob)} lines), "
      f"OS draft {sdoc} ({len(os_lines)} lines), {len(orders)} open orders")
print("NEXT: sign in as the company Owner and POST both opening documents from the app — that allocates their dual numbers and applies the balances.")
