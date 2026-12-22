"""/today, /week and /month count spending like Budget's overview: refunds net out per top-level category,
other currencies count in CZK where there's a rate (expenses_bot/counting.py)."""

from __future__ import annotations

from datetime import date

from expenses_bot import counting
from expenses_bot.handlers.common import overview_screen
from expenses_bot.periods import Period

NB = "\u00a0"


def _row(kind: str, amount: int, group: str | None, *, currency: str = "CZK", base: int | None = None, name: str = "") -> dict:
    return {
        "kind": kind,
        "amount_minor": amount,
        "currency": currency,
        "base_minor": amount if currency == "CZK" and base is None else base,
        "group_id": group,
        "group": name or (group or "Uncategorised"),
        "category": name or (group or "Uncategorised"),
        "occurred_on": date(2026, 12, 1),
    }


def test_a_refund_lowers_its_category_and_never_counts_as_spending_elsewhere():
    rows = [
        _row("expense", 100_000, "clothes", name="Clothes"),
        _row("income", 30_000, "clothes", name="Clothes"),  # returned a shirt
        _row("expense", 50_000, "food", name="Food"),
        _row("income", 80_000, "fun", name="Fun"),  # money back from last month: no spending at all
        _row("expense", 10_000, None),
        _row("income", 500_000, None),  # uncategorised money in never lowers spending
    ]
    assert counting.category_rows(rows, "CZK") == [
        {"category": "Clothes", "currency": "CZK", "total_minor": 70_000, "n": 1},
        {"category": "Food", "currency": "CZK", "total_minor": 50_000, "n": 1},
        {"category": "Uncategorised", "currency": "CZK", "total_minor": 10_000, "n": 1},
    ]
    assert counting.currency_totals(rows, "CZK") == {"CZK": 130_000}


def test_other_currencies_count_in_the_base_where_there_is_a_rate():
    rows = [
        _row("expense", 1200, "food", currency="EUR", base=30_240, name="Food"),
        _row("expense", 10_000, "food", name="Food"),
        _row("expense", 999, "food", currency="XTS", base=None, name="Food"),  # no rate: stays apart
    ]
    assert counting.currency_totals(rows, "CZK") == {"CZK": 40_240, "XTS": 999}


def test_a_day_lists_refunds_as_negative_lines():
    rows = [
        _row("expense", 100_000, "clothes", name="Clothes"),
        _row("income", 30_000, "clothes", name="Clothes"),
        _row("income", 2_500_000, "salary", name="Salary"),  # income, not a refund: not a line
    ]
    assert [r["amount_minor"] for r in counting.day_entries(rows, "CZK")] == [100_000, -30_000]


async def test_month_overview_matches_the_running_totals_with_a_refund_and_euros(budget):
    fake, api = budget.fake, budget.api
    fake.add(100_000, "Shopping", "jacket")
    fake.add(-30_000, "Shopping", "returned the shirt")  # a refund, as booked in Budget
    eur = fake.add_account("Revolut EUR", "EUR")
    euro = fake.add(1200, "Food", "lunch", currency="EUR")
    euro.account_id = eur.id
    totals = fake.totals()
    assert totals["monthTotals"] == {"CZK": 70_000 + 30_240}

    text, _ = await overview_screen(api, Period.current("m"))
    assert f"<b>1{NB}002.40{NB}CZK</b> · 2 expenses" in text
    assert "EUR" not in text  # counted in CZK, as on the web

    day, _ = await overview_screen(api, Period.current("d"))
    assert f"<b>1{NB}002.40{NB}CZK</b>" in day
    assert "-300     Shopping · returned" in day
    assert "302.40" in day and "lunch" in day
