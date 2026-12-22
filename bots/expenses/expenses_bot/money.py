"""Parsing and formatting of amounts. Money is integer minor units (1 CZK = 100)."""

from __future__ import annotations

import re
from dataclasses import dataclass
from decimal import Decimal

# Up to 9 integer digits and 2 decimals, "." or "," as separator: 15, 15.5, 15,50.
_AMOUNT = r"\d{1,9}(?:[.,]\d{1,2})?"
_AMOUNT_RE = re.compile(rf"^{_AMOUNT}$")
# In an entry, thousands may be grouped with spaces, the Czech way: "1 250 lunch",
# "lunch 1 250,50". Budget's quick-add parser reads them the same way.
_GROUPED = r"\d{1,3}(?: \d{3}){1,2}(?:[.,]\d{1,2})?"

# The currencies the bot understands: Budget's list (CURRENCIES in
# src/modules/budget/lib/money.ts), the way people type them. A symbol may stand
# before or after the amount ("€12", "12€"); a code or word after it ("12 eur",
# "250 kč", "250,-"). No currency means the default account's.
CURRENCY_SYMBOLS = {"€": "EUR", "$": "USD", "£": "GBP", "₸": "KZT", "₽": "RUB"}
CURRENCY_WORDS = {
    "czk": "CZK",
    "kč": "CZK",
    "kc": "CZK",
    ",-": "CZK",
    "eur": "EUR",
    "euro": "EUR",
    "euros": "EUR",
    "usd": "USD",
    "gbp": "GBP",
    "pln": "PLN",
    "zł": "PLN",
    "kzt": "KZT",
    "rub": "RUB",
    "руб": "RUB",
    "chf": "CHF",
    # Spoken (and typed) names, the way a voice message's transcript writes them:
    # "100 евро обед", "250 korun", "5 dollars".
    "евро": "EUR",
    "eura": "EUR",
    "крон": "CZK",
    "кроны": "CZK",
    "крона": "CZK",
    "korun": "CZK",
    "koruny": "CZK",
    "koruna": "CZK",
    "dollar": "USD",
    "dollars": "USD",
    "доллар": "USD",
    "доллара": "USD",
    "долларов": "USD",
    "dolarů": "USD",
    "dolary": "USD",
    "pounds": "GBP",
    "фунтов": "GBP",
    "фунта": "GBP",
    "liber": "GBP",
    "злотых": "PLN",
    "zlotých": "PLN",
    "тенге": "KZT",
    "tenge": "KZT",
    "рубль": "RUB",
    "рубля": "RUB",
    "рублей": "RUB",
    "франков": "CHF",
    "franků": "CHF",
    "francs": "CHF",
}

_SYMBOL = "|".join(re.escape(s) for s in CURRENCY_SYMBOLS)
_SUFFIX = "|".join(re.escape(w) for w in sorted([*CURRENCY_WORDS, *CURRENCY_SYMBOLS], key=len, reverse=True))
# "+", a symbol, the amount, a currency word: "+25000", "€12", "12 eur", "250,-".
_MONEY = rf"(?P<sign>\+\s*)?(?:(?P<pre>{_SYMBOL})\s*)?(?P<amount>{_GROUPED}|{_AMOUNT})(?:\s*(?P<post>{_SUFFIX}))?"
# "250 coffee", "12€ coffee", "+500 refund", "15,50" -> amount first, then an optional note.
_ENTRY_AMOUNT_FIRST = re.compile(rf"^{_MONEY}(?:\s+(?P<rest>.+))?$", re.IGNORECASE | re.DOTALL)
# "coffee 250", "lunch 12 eur" -> note first, amount last.
_ENTRY_AMOUNT_LAST = re.compile(rf"^(?P<rest>.+?)\s+{_MONEY}$", re.IGNORECASE | re.DOTALL)
# Just an amount, maybe with a currency: "320", "15 eur", "€15".
_MONEY_ONLY = re.compile(rf"^{_MONEY}$", re.IGNORECASE)

NOTE_MAX_LENGTH = 200

NBSP = " "  # keeps "1 250 CZK" on one line


@dataclass(frozen=True)
class Entry:
    amount_minor: int
    text: str | None  # what followed the amount: a category, a note, or both
    currency: str | None = None  # as typed ("12 eur" -> "EUR"); None: the default account's
    income: bool = False  # "+25000 salary": money in


def parse_amount(text: str | None) -> int | None:
    """Return the amount in minor units, or None if the text is not a positive amount."""
    if not text:
        return None
    text = text.strip()
    if not _AMOUNT_RE.match(text):
        return None
    minor = int(Decimal(text.replace(",", ".")) * 100)
    return minor if minor > 0 else None


def _currency(match: re.Match[str]) -> tuple[bool, str | None]:
    """(ok, currency) from the symbol before and the word after the amount; not ok when they disagree."""
    pre = CURRENCY_SYMBOLS.get(match["pre"]) if match["pre"] else None
    post = match["post"]
    post = (CURRENCY_SYMBOLS.get(post) or CURRENCY_WORDS.get(post.lower())) if post else None
    if pre and post and pre != post:
        return False, None
    return True, pre or post


def parse_money(text: str | None) -> tuple[int, str | None] | None:
    """An amount on its own, with an optional currency: "320" -> (32000, None), "15 eur" -> (1500, "EUR")."""
    match = _MONEY_ONLY.match(" ".join((text or "").split()))
    if match is None or match["sign"]:
        return None
    ok, currency = _currency(match)
    amount = parse_amount(match["amount"].replace(" ", ""))
    if not ok or amount is None:
        return None
    return amount, currency


def parse_entry(text: str | None) -> Entry | None:
    """Parse a quick entry like "250", "250 coffee", "12 eur lunch", "+500 refund" or "coffee 250"."""
    if not text:
        return None
    text = " ".join(text.split())  # collapse whitespace and newlines
    match = _ENTRY_AMOUNT_FIRST.match(text) or _ENTRY_AMOUNT_LAST.match(text)
    if match is None:
        return None
    amount = parse_amount(match["amount"].replace(" ", ""))
    ok, currency = _currency(match)
    if amount is None or not ok:
        return None
    rest = (match["rest"] or "").strip() or None
    return Entry(amount, rest[:NOTE_MAX_LENGTH] if rest else None, currency, bool(match["sign"]))


def _group(whole: int) -> str:
    return f"{whole:,}".replace(",", NBSP)


def format_number(minor: int, *, whole_only: bool = False) -> str:
    """1250 -> "12.50", 125000 -> "1 250" (hundredths are dropped when zero)."""
    sign = "-" if minor < 0 else ""
    whole, cents = divmod(abs(minor), 100)
    if whole_only:
        whole += 1 if cents >= 50 else 0
        return f"{sign}{_group(whole)}"
    if cents == 0:
        return f"{sign}{_group(whole)}"
    return f"{sign}{_group(whole)}.{cents:02d}"


def format_amount(minor: int, currency: str, *, whole_only: bool = False) -> str:
    """125000, "CZK" -> "1 250 CZK"; 1550 -> "15.50 CZK" (non-breaking spaces)."""
    return f"{format_number(minor, whole_only=whole_only)}{NBSP}{currency}"


def format_exact(minor: int, currency: str) -> str:
    """Always with hundredths: 1200, "EUR" -> "12.00 EUR" (an amount typed in another currency)."""
    whole, cents = divmod(abs(minor), 100)
    return f"{'-' if minor < 0 else ''}{_group(whole)}.{cents:02d}{NBSP}{currency}"
