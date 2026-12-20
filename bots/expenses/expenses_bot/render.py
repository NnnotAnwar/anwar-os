"""Message texts (Telegram HTML). Pure functions: data in, string out.

Every value that came from a user (categories, notes) goes through `escape`.
"""

from __future__ import annotations

from collections.abc import Mapping, Sequence
from dataclasses import dataclass, field
from html import escape
from typing import Any

from . import categories
from .config import DEFAULT_CURRENCY
from .money import NBSP, format_amount, format_exact, format_number
from .periods import Period, human_datetime, human_day, to_local

EXAMPLE = "<code>250 coffee</code>"

PERIOD_ICON = {"d": "📅", "w": "🗓", "m": "📊"}

BAR_WIDTH = 8
NAME_WIDTH = 10
TOP_CATEGORIES = 6
DAY_ENTRIES = 12

Row = Mapping[str, Any]


def plural(n: int, word: str) -> str:
    return f"{n} {word}" if n == 1 else f"{n} {word}s"


# --- onboarding ------------------------------------------------------------------


def welcome(first_name: str | None) -> str:
    hello = f"Hi, {escape(first_name)}!" if first_name else "Hi!"
    return (
        f"👋 <b>{hello}</b> I keep track of what you spend.\n\n"
        f"Just send an amount, optionally with a note:\n"
        f"{EXAMPLE} · <code>89</code> · <code>1200 food groceries</code>\n\n"
        "I'll ask for the category (or remember it), and you can undo or fix it right away.\n"
        "Use the buttons below for today, this week, this month and your recent entries."
    )


def help_text(currency: str = DEFAULT_CURRENCY) -> str:
    return (
        "<b>How to use the bot</b>\n\n"
        "<b>Log an expense</b> — send a message:\n"
        f"• {EXAMPLE} → amount + note, then pick a category\n"
        "• <code>250 food</code> → saved straight to Food\n"
        "• <code>250 food lunch</code> → Food, with the note “lunch”\n"
        "• <code>15,50</code> or <code>15.50</code> → decimals work too\n"
        "• <code>12 eur lunch</code>, <code>€12</code>, <code>$5</code> → other currencies: saved in your account "
        f"in that currency, or converted to {currency} at the ČNB rate\n"
        "Notes you have used before are filed under the same category automatically.\n"
        "📷 Or send a photo of a receipt: I read the total, shop and date, and you pick the category "
        "(my guess comes first). A caption like <code>250 food</code> is used as typed.\n"
        "🎙 Or say it in a voice message: “250 coffee”, “plus 25000 salary”, “100 euros lunch”.\n\n"
        "<b>Log income</b> — start with a plus: <code>+25000 salary</code>, <code>+500 refund</code> (or /income)\n"
        "<b>Move money</b> between your accounts: <code>/transfer 2000 savings</code>, "
        "<code>/transfer 2000 cash → savings</code>\n\n"
        "<b>See your spending</b>\n"
        "/today · /week · /month — totals, top categories, comparison with the previous period; "
        "use ◀ ▶ to move between periods\n"
        "/history — recent entries; tap one to edit or delete it\n"
        "/subscriptions — what your subscriptions cost a month and a year, and when each charges next\n"
        "/limits — what's left this month in each category with a limit\n"
        "/export — this month as a CSV file\n\n"
        f"Everything lands in Budget on anwar.os ({currency}, your default account); "
        "categories are Budget's, dates are Prague time. Edits made there show up here too."
    )


def unknown_text() -> str:
    return (
        "🤔 I didn't catch an amount there.\n"
        f"Send something like {EXAMPLE} or <code>89</code>, or use the menu below."
    )


def ask_amount() -> str:
    return f"💸 How much did you spend? Send an amount, optionally with a note, e.g. {EXAMPLE}."


def ask_income() -> str:
    return "💰 How much came in? Send an amount, optionally with a note, e.g. <code>25000 salary</code>."


def invalid_amount() -> str:
    return "That doesn't look like an amount. Send a positive number like <code>250</code> or <code>15.50</code>."


# --- expense cards ---------------------------------------------------------------


def is_income(row: Row) -> bool:
    return row.get("kind") == "income"


def money_text(row: Row) -> str:
    """"250 CZK"; "+25 000 CZK" for income; "12.00 EUR ≈ 302 CZK" for an amount typed in another currency."""
    sign = "+" if is_income(row) else ""
    original = row.get("original")
    if original:
        return f"{sign}{format_exact(original[0], original[1])} ≈ {format_amount(row['amount_minor'], row['currency'], whole_only=True)}"
    return f"{sign}{format_amount(row['amount_minor'], row['currency'])}"


def amount_line(row: Row) -> str:
    return f"<b>{money_text(row)}</b> · {escape(categories.label(row['category']))}"


def picker(
    amount_minor: int,
    note: str | None,
    currency: str = DEFAULT_CURRENCY,
    day: Any = None,
    today: Any = None,
    *,
    kind: str = "expense",
    exact: bool = False,
    suggested: str | None = None,
) -> str:
    """The question above the category picker; `exact` shows hundredths (an amount in another currency).

    `suggested`: the category read from a receipt, whose button comes first (ticked)."""
    amount = format_exact(amount_minor, currency) if exact else format_amount(amount_minor, currency)
    head = f"💰 <b>+{amount}</b>" if kind == "income" else f"💸 <b>{amount}</b>"
    if note:
        head += f" · {escape(note)}"
    if day is not None and human_day(day, today) != "Today":
        head += f" · {human_day(day, today)}"
    if suggested:
        return f"{head}\nLooks like {escape(categories.label(suggested))}: tap ✓ to save, or pick another:"
    return f"{head}\nPick a category:"


@dataclass(frozen=True)
class CardContext:
    title: str = "✅ <b>Saved</b>"
    footer: str | None = None
    prompt: str | None = None


def expense_card(row: Row, ctx: CardContext | None = None, today: Any = None) -> str:
    ctx = ctx or CardContext()
    lines = [ctx.title, "", amount_line(row)]
    if row.get("note"):
        lines.append(f"📝 {escape(row['note'])}")
    lines.append(f"🕘 {when_text(row, today)}")
    if ctx.footer:
        lines += ["", ctx.footer]
    if ctx.prompt:
        lines += ["", ctx.prompt]
    return "\n".join(lines)


def when_text(row: Row, today: Any = None) -> str:
    """"Today, 09:15" when Budget knows the time (it was recorded that day), else just the day."""
    if row.get("timed", True):
        return human_datetime(row.get("when") or row["created_at"], today)
    return human_day(row["occurred_on"], today)


def running_totals(
    day_total: Mapping[str, int], month_total: Mapping[str, int], period_month: Period, currency: str = DEFAULT_CURRENCY
) -> str:
    day = _currency_list(day_total) or format_amount(0, currency)
    month = _currency_list(month_total) or format_amount(0, currency)
    return f"<i>Today {day} · {period_month.start:%B} {month}</i>"


def income_total(month_income: Mapping[str, int], period_month: Period, currency: str = DEFAULT_CURRENCY) -> str:
    """Under a saved income entry: "December income 25 000 CZK"."""
    month = _currency_list(month_income) or format_amount(0, currency)
    return f"<i>{period_month.start:%B} income {month}</i>"


def limit_line(limit: Any) -> str:
    """The monthly limit the expense counts against (api.Limit):

    🎯 Food · 800 CZK left of 6 000 CZK
    ⚠️ Food · 300 CZK left of 6 000 CZK · 95 %
    🔴 Food · over by 1 300 CZK · limit 6 000 CZK
    """
    name = escape(limit.name)
    cap = format_amount(limit.limit_minor, limit.currency)
    if limit.left_minor < 0 or limit.status == "over":
        over = format_amount(max(0, -limit.left_minor), limit.currency)
        return f"🔴 <b>{name}</b> · over by {over} · limit {cap}" if limit.left_minor < 0 else f"🔴 <b>{name}</b> · limit used up ({cap})"
    left = format_amount(limit.left_minor, limit.currency)
    if limit.status == "near":
        return f"⚠️ <b>{name}</b> · {left} left of {cap} · {limit.percent} %"
    return f"🎯 {name} · {left} left of {cap}"


def undone(row: Row) -> str:
    return f"↩️ <s>{money_text(row)} · {escape(row['category'])}</s>\nRemoved. Send a new amount whenever you're ready."


def deleted(row: Row) -> str:
    return f"🗑 Deleted {money_text(row)} · {escape(row['category'])}."


def confirm_delete(row: Row, today: Any = None) -> str:
    title = "🗑 <b>Delete this income?</b>" if is_income(row) else "🗑 <b>Delete this expense?</b>"
    return expense_card(row, CardContext(title=title, prompt="This can't be undone."), today)


PROMPT_AMOUNT = "✏️ <b>Send the new amount</b>, e.g. <code>320</code> or <code>15.50</code>."


def prompt_amount(row: Row, default_currency: str = DEFAULT_CURRENCY) -> str:
    """The amount prompt; names the currency when it isn't the default one (12 EUR edits as EUR)."""
    original = row.get("original")
    currency = original[1] if original else row["currency"]
    if currency == default_currency:
        return PROMPT_AMOUNT
    return (
        f"✏️ <b>Send the new amount in {escape(currency)}</b>, e.g. <code>15.50</code> "
        f"(or <code>320 {escape(default_currency.lower())}</code> for another currency)."
    )
PROMPT_NOTE = "📝 <b>Send the note</b> (up to 200 characters). Send <code>-</code> to remove it."
PROMPT_CATEGORY = "🏷 <b>Pick the new category:</b>"


# --- overviews -------------------------------------------------------------------


@dataclass
class Overview:
    period: Period
    category_rows: Sequence[Row]  # category, currency, total_minor, n
    previous_totals: Mapping[str, int]  # per currency, for the comparison window
    previous_partial: bool = False  # True: previous period cut at the same point in time
    entries: Sequence[Row] = field(default_factory=list)  # for day overviews
    elapsed_days: int | None = None  # for the daily average of the current period


def _currency_list(totals: Mapping[str, int]) -> str:
    def order(currency: str) -> tuple[int, str]:
        return (0 if currency == DEFAULT_CURRENCY else 1, currency)

    return ", ".join(format_amount(totals[c], c) for c in sorted(totals, key=order) if totals[c])


def primary_currency(totals: Mapping[str, int]) -> str:
    if not totals or DEFAULT_CURRENCY in totals:
        return DEFAULT_CURRENCY
    return max(totals, key=lambda c: totals[c])


def bar(share: float, width: int = BAR_WIDTH) -> str:
    filled = round(share * width)
    if share > 0 and filled == 0:
        filled = 1
    return "█" * filled + "░" * (width - filled)


def _fit(text: str, width: int) -> str:
    return text if len(text) <= width else text[: width - 1] + "…"


def comparison(current: int, previous: int, label: str, currency: str) -> str:
    prev_text = format_amount(previous, currency, whole_only=True)
    if previous <= 0:
        return f"Nothing spent {label}" if current else ""
    change = round((current - previous) / previous * 100)
    if change == 0:
        return f"＝ same as {label} ({prev_text})"
    arrow = "▲" if change > 0 else "▼"
    return f"{arrow} {abs(change)}% vs {label} ({prev_text})"


def category_table(rows: Sequence[tuple[str, int]], total: int) -> str:
    """Monospace block: name, bar, amount (whole units), share."""
    shown = list(rows[:TOP_CATEGORIES])
    rest = rows[TOP_CATEGORIES:]
    if rest:
        shown.append((f"+{len(rest)} more", sum(amount for _, amount in rest)))
    name_width = min(NAME_WIDTH, max(len(name) for name, _ in shown))
    amounts = [format_number(amount, whole_only=True).replace(NBSP, " ") for _, amount in shown]
    amount_width = max(len(a) for a in amounts)
    lines = []
    for (name, amount), amount_text in zip(shown, amounts, strict=True):
        share = amount / total if total else 0
        lines.append(
            f"{_fit(name, name_width):<{name_width}} {bar(share)} "
            f"{amount_text:>{amount_width}} {round(share * 100):>3}%"
        )
    return "<pre>" + escape("\n".join(lines)) + "</pre>"


def aligned_amounts(values: Sequence[int]) -> list[str]:
    """Amounts as equal-width strings aligned on the decimal point: "  250   ", "1 120.50"."""
    parts = [format_number(v).replace(NBSP, " ").partition(".") for v in values]
    whole_width = max(len(whole) for whole, _, _ in parts)
    any_cents = any(cents for _, _, cents in parts)
    out = []
    for whole, _, cents in parts:
        tail = f".{cents}" if cents else ("   " if any_cents else "")
        out.append(f"{whole:>{whole_width}}{tail}")
    return out


def day_entries_table(entries: Sequence[Row], currency: str) -> str:
    shown = [e for e in entries if e["currency"] == currency][:DAY_ENTRIES]
    amounts = aligned_amounts([e["amount_minor"] for e in shown])
    width = max(len(a) for a in amounts)
    lines = []
    for entry, amount_text in zip(shown, amounts, strict=True):
        what = entry["category"] + (f" · {entry['note']}" if entry.get("note") else "")
        clock = f"{to_local(entry['when']):%H:%M}" if entry.get("timed", True) else "--:--"
        lines.append(f"{clock} {amount_text:>{width}}  {_fit(what, 22)}")
    more = len([e for e in entries if e["currency"] == currency]) - len(shown)
    if more > 0:
        lines.append(f"… and {more} more")
    return "<pre>" + escape("\n".join(lines)) + "</pre>"


def overview(ov: Overview) -> str:
    period = ov.period
    head = f"{PERIOD_ICON[period.kind]} <b>{escape(period.title())}</b>"
    totals: dict[str, int] = {}
    count = 0
    for row in ov.category_rows:
        totals[row["currency"]] = totals.get(row["currency"], 0) + row["total_minor"]
        count += row["n"]

    if not count:
        if period.is_current():
            empty = f"Nothing logged yet.\nSend an amount like {EXAMPLE} to add one."
        else:
            empty = "No expenses in this period."
        lines = [head, "", empty]
        if ov.previous_totals:
            cur = primary_currency(ov.previous_totals)
            line = comparison(0, ov.previous_totals.get(cur, 0), _vs_label(ov), cur)
            if line:
                lines += ["", line]
        return "\n".join(lines)

    currency = primary_currency(totals)
    total = totals[currency]
    lines = [head, "", f"<b>{format_amount(total, currency)}</b> · {plural(count, 'expense')}"]
    others = {c: v for c, v in totals.items() if c != currency}
    if others:
        lines.append(f"+ {_currency_list(others)}")
    line = comparison(total, ov.previous_totals.get(currency, 0), _vs_label(ov), currency)
    if line:
        lines.append(line)
    if period.kind != "d":
        days = ov.elapsed_days or period.days
        lines.append(f"≈ {format_amount(round(total / days), currency, whole_only=True)} a day")

    lines.append("")
    if period.kind == "d" and ov.entries:
        lines.append(day_entries_table(ov.entries, currency))
    else:
        rows = [(r["category"], r["total_minor"]) for r in ov.category_rows if r["currency"] == currency]
        lines.append(category_table(rows, total))
    return "\n".join(lines)


def _vs_label(ov: Overview) -> str:
    label = ov.period.comparison_label()
    if ov.previous_partial:
        return f"{label} by this time" if ov.period.kind == "d" else f"{label} at this point"
    return label


# --- history ---------------------------------------------------------------------


def history_page(rows: Sequence[Row], page: int, pages: int, total: int, offset: int, today: Any = None) -> str:
    if not rows:
        return f"🧾 <b>Recent expenses</b>\n\nNothing here yet. Send an amount like {EXAMPLE} to log your first one."
    first, last = offset + 1, offset + len(rows)
    lines = [f"🧾 <b>Recent expenses</b> · {first}–{last} of {total}"]
    current_day = None
    for number, row in enumerate(rows, start=1):
        day = row["occurred_on"]
        if day != current_day:
            current_day = day
            lines += ["", f"<b>{human_day(current_day, today)}</b>"]
        note = f" — {escape(row['note'])}" if row.get("note") else ""
        clock = f" <i>{to_local(row['when']):%H:%M}</i>" if row.get("timed", True) else ""
        lines.append(f"{number}. <b>{money_text(row)}</b> {escape(categories.label(row['category']))}{note}{clock}")
    lines += ["", "Tap a number to edit or delete."]
    return "\n".join(lines)


def export_caption(period: Period, count: int) -> str:
    return f"📄 {escape(period.title())} · {plural(count, 'expense')}"


def stale() -> str:
    return "This button has expired."


# --- transfers -------------------------------------------------------------------

TRANSFER_EXAMPLES = "<code>/transfer 2000 savings</code> or <code>/transfer 2000 cash → savings</code>"


def ask_transfer() -> str:
    return "🔁 How much should move, and where to? Send e.g. <code>2000 savings</code> or <code>2000 cash → savings</code>."


def invalid_transfer() -> str:
    return f"That doesn't look like a transfer. Send an amount and the account, e.g. {TRANSFER_EXAMPLES}."


def _route(transfer: Any) -> str:
    return f"{escape(transfer.source.name)} → {escape(transfer.target.name)}"


def transfer_card(transfer: Any, today: Any = None) -> str:
    """🔁 Transferred · 2 000 CZK · Main account → Savings, when, and both balances now."""
    balances = " · ".join(f"{escape(a.name)} {format_amount(a.balance_minor, a.currency)}" for a in (transfer.source, transfer.target))
    return "\n".join(
        [
            "🔁 <b>Transferred</b>",
            "",
            f"<b>{format_amount(transfer.amount_minor, transfer.currency)}</b> · {_route(transfer)}",
            f"🕘 {human_datetime(transfer.recorded_at, today)}",
            "",
            f"<i>{balances}</i>",
        ]
    )


def transfer_picker(draft: Any) -> str:
    lines = [f"🔁 <b>{format_amount(draft.amount_minor, draft.currency)}</b> from {escape(draft.source.name)}"]
    if draft.unmatched:
        lines.append(f"No account matches “{escape(draft.unmatched)}”.")
    lines.append("Move it to:")
    return "\n".join(lines)


def transfer_undone(transfer: Any) -> str:
    return (
        f"↩️ <s>{format_amount(transfer.amount_minor, transfer.currency)} · {_route(transfer)}</s>\n"
        "Transfer undone: both accounts are back as they were."
    )


# Under /start and /help, above the Budget Mini App button.
MINI_APP_LINE = "📱 Budget as an app: add, this month and recent entries in one screen."
