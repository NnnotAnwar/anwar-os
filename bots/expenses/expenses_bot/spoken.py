"""A voice message's transcript -> an entry, the bot's own way first.

ElevenLabs writes most spoken amounts as digits already ("250 кофе.", "25 000
зарплата"), so the transcript is tidied the way a person would type it and read
with the same parser as typed text (money.parse_entry):

    "250 кофе."              -> "250 кофе"         trailing punctuation goes
    "Плюс 25 000 зарплата"   -> "+25000 зарплата"  digit groups join, "плюс"/"plus" is "+"
    "1,250 coffee"           -> "1250 coffee"      (15,50 stays 15.50: only 3-digit groups)

What that can't read with confidence goes to the web app (POST voice/entry, Claude):
numbers in words ("двести пятьдесят кофе"), or a reading that would leave part of the
amount in the note ("2 тысячи кофе" must not be 2 CZK, "250 и 30 булочка" is not one entry).
"""

from __future__ import annotations

import re

from .money import Entry, parse_entry

_TRAILING = re.compile(r"[\s.!?…,;:]+$")
# A space (thin and no-break spaces are plain ones by now) or a comma between digit groups: "25 000", "1,250".
_GROUPS = re.compile(r"(?<=\d)[ ,](?=\d{3}(?!\d))")
_PLUS = re.compile(r"^(?:плюс|plus)\s*(?=[\d€$£₸₽])", re.IGNORECASE)
# Words that mean the amount went on past its digits: "2 тысячи", "1.5 thousand", "5 a půl".
_SCALE = re.compile(
    r"^(?:тыс\w*|thousand\w*|tisíc\w*|tisic\w*|hundred\w*|сот\w*|миллион\w*|million\w*|milion\w*|"
    r"с\s+половин\w*|and\s+a\s+half|a\s+půl)(?:\s|$)",
    re.IGNORECASE,
)
_DIGIT = re.compile(r"\d")


def tidy(transcript: str) -> str:
    """The transcript the way it would be typed: one line, no final full stop, joined digit groups, "+"."""
    text = " ".join(transcript.split())
    text = _TRAILING.sub("", text)
    text = _GROUPS.sub("", text)
    return _PLUS.sub("+", text)


def read_spoken(transcript: str | None) -> Entry | None:
    """An entry when the parser reads the transcript unambiguously, else None (ask the web app)."""
    if not transcript:
        return None
    entry = parse_entry(tidy(transcript))
    if entry is None:
        return None
    note = entry.text or ""
    if _DIGIT.search(note) or _SCALE.match(note):
        return None
    return entry
