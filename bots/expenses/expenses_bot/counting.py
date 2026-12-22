"""What a period spent, counted the way Budget's overview counts it (src/modules/budget/lib/net.ts), so /today,
/week and /month agree with the web app and with the totals line under a saved expense:

- A category's amounts net out over the period: a refund (money in, in a spending category) lowers what it
  spent; a category that got more back than it spent counts nothing as spending.
- Subcategories roll up into their top-level category (`group_id`), where the netting happens.
- Uncategorised amounts don't net: each counts by its own sign (income never counts as spending).
- Other currencies count in the base currency at the ČNB rate of their day (`base_minor`); one without a rate
  stays in its own currency.

Rows are api.Expense dicts from BudgetApi.entries_between (expenses and income entries).
"""

from __future__ import annotations

from collections.abc import Sequence
from typing import Any

from .api import Expense


def _counted(row: Expense, base: str) -> tuple[str, int]:
    """(currency, signed minor units) the row counts with: money out negative."""
    converted = row.get("base_minor") is not None
    currency = base if converted else row["currency"]
    minor = row["base_minor"] if converted else row["amount_minor"]
    return currency, minor if row["kind"] == "income" else -minor


def _group(row: Expense) -> str:
    group = row.get("group_id")
    if group:
        return str(group)
    return "none:in" if row["kind"] == "income" else "none:out"


def category_rows(rows: Sequence[Expense], base: str) -> list[dict[str, Any]]:
    """Per (top-level category, currency) that netted to spending: total_minor spent and n expenses, largest
    first."""
    nets: dict[tuple[str, str], dict[str, Any]] = {}
    for row in rows:
        currency, signed = _counted(row, base)
        net = nets.setdefault(
            (_group(row), currency), {"category": row.get("group") or row["category"], "currency": currency, "net": 0, "n": 0}
        )
        net["net"] += signed
        if row["kind"] != "income":
            net["n"] += 1
    spent = [
        {"category": net["category"], "currency": net["currency"], "total_minor": -net["net"], "n": net["n"]}
        for net in nets.values()
        if net["net"] < 0
    ]
    return sorted(spent, key=lambda g: (-g["total_minor"], g["category"]))


def currency_totals(rows: Sequence[Expense], base: str) -> dict[str, int]:
    """Spent per currency."""
    totals: dict[str, int] = {}
    for row in category_rows(rows, base):
        totals[row["currency"]] = totals.get(row["currency"], 0) + row["total_minor"]
    return totals


def day_entries(rows: Sequence[Expense], base: str) -> list[Expense]:
    """A day's lines: its expenses, and refunds (money back in a category it spent in) as negative amounts,
    each in the currency it counts in."""
    spent_in = {_group(r) for r in rows if r["kind"] != "income"}
    lines = []
    for row in rows:
        if row["kind"] == "income" and (not row.get("group_id") or _group(row) not in spent_in):
            continue
        currency, signed = _counted(row, base)
        lines.append({**row, "currency": currency, "amount_minor": -signed})
    return lines
