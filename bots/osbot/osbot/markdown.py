"""The assistant's light Markdown as Telegram HTML.

Claude is asked for light Markdown only (bold, italics, lists, `code`, links;
lib/prompt.ts in the web app). This turns that into the HTML subset Telegram
accepts, safely:

  - everything is escaped first, so nothing in the reply can become a tag;
  - formatting is matched within one line and every line's tags are checked
    for balance; a line that comes out unbalanced is sent as plain text;
  - links become <a> only for http(s) addresses;
  - code blocks (```) become <pre>, headings bold, bullets "•".

`render` also splits a long reply into messages under Telegram's 4096
characters, between lines (a code block too long for one message is cut into
several <pre> blocks).
"""

from __future__ import annotations

import re

from .fmt import esc

# Telegram allows 4096 characters per message; leave room for tags and notices.
CHUNK = 3800

_FENCE = re.compile(r"^\s*```")
_HEADING = re.compile(r"^\s{0,3}#{1,6}\s+(.+?)\s*#*\s*$")
_BULLET = re.compile(r"^(\s*)[-*+]\s+(.*)$")
_RULE = re.compile(r"^\s*([-*_])(\s*\1){2,}\s*$")
_QUOTE = re.compile(r"^\s*>\s?(.*)$")
_CODE_SPAN = re.compile(r"(`[^`\n]+`)")
_LINK = re.compile(r"\[([^\]\n]+)\]\((https?://[^\s)\"<>]+)\)")
_BOLD = re.compile(r"(\*\*|__)(?=\S)(.+?)(?<=\S)\1")
_ITALIC_STAR = re.compile(r"(?<![\w*])\*(?=[^\s*])([^*\n]+?)(?<=[^\s*])\*(?![\w*])")
_ITALIC_UNDERSCORE = re.compile(r"(?<![\w_])_(?=[^\s_])([^_\n]+?)(?<=[^\s_])_(?![\w_])")
_STRIKE = re.compile(r"~~(?=\S)(.+?)(?<=\S)~~")
_TAG = re.compile(r"<(/?)([a-z]+)[^>]*>")


def balanced(html: str) -> bool:
    """Every tag closed in order (what Telegram insists on)."""
    stack: list[str] = []
    for closing, name in _TAG.findall(html):
        if not closing:
            stack.append(name)
        elif not stack or stack.pop() != name:
            return False
    return not stack


def _emphasis(escaped: str) -> str:
    out = _LINK.sub(lambda m: f'<a href="{m.group(2)}">{m.group(1)}</a>', escaped)
    out = _BOLD.sub(r"<b>\2</b>", out)
    out = _STRIKE.sub(r"<s>\1</s>", out)
    out = _ITALIC_STAR.sub(r"<i>\1</i>", out)
    return _ITALIC_UNDERSCORE.sub(r"<i>\1</i>", out)


def inline(text: str) -> str:
    """One line of Markdown → HTML (plain escaped text if the result wouldn't be valid)."""
    parts = _CODE_SPAN.split(text)
    html = "".join(f"<code>{esc(p[1:-1])}</code>" if i % 2 else _emphasis(esc(p)) for i, p in enumerate(parts))
    return html if balanced(html) else esc(text)


def _line(line: str) -> str:
    if _RULE.match(line):
        return "——————"
    if m := _HEADING.match(line):
        return f"<b>{inline(m.group(1))}</b>"
    if m := _BULLET.match(line):
        indent = "  " * (len(m.group(1).expandtabs(2)) // 2)
        return f"{indent}• {inline(m.group(2))}"
    if m := _QUOTE.match(line):
        return f"▏<i>{inline(m.group(1))}</i>"
    return inline(line)


def blocks(md: str) -> list[str]:
    """The reply as HTML pieces that are safe to put in separate messages: lines and whole code blocks."""
    out: list[str] = []
    code: list[str] | None = None
    for line in md.replace("\r\n", "\n").split("\n"):
        if _FENCE.match(line):
            if code is None:
                code = []
            else:
                out.extend(_pre(code))
                code = None
            continue
        if code is not None:
            code.append(line)
        else:
            out.append(_line(line))
    if code is not None:
        out.extend(_pre(code))
    return out


def _pre(lines: list[str]) -> list[str]:
    """A code block as one <pre>, or several when it is too long for one message."""
    pieces: list[str] = []
    current: list[str] = []
    size = 0
    for line in lines:
        cost = len(esc(line)) + 1
        if current and size + cost > CHUNK - 20:
            pieces.append("\n".join(current))
            current, size = [], 0
        current.append(line)
        size += cost
    pieces.append("\n".join(current))
    return [f"<pre>{esc(p[: CHUNK - 20])}</pre>" for p in pieces]


def _cut(piece: str) -> list[str]:
    """A single line too long for a message: plain text in slices (no tag can be cut in half)."""
    if len(piece) <= CHUNK:
        return [piece]
    text = _TAG.sub("", piece).replace("&lt;", "<").replace("&gt;", ">").replace("&amp;", "&")
    step = CHUNK // 2  # escaping can double the length at most for these characters
    return [esc(text[i : i + step]) for i in range(0, len(text), step)]


def render(md: str) -> list[str]:
    """Markdown → Telegram HTML messages, in order (empty list for an empty reply)."""
    messages: list[str] = []
    current = ""
    for piece in (p for block in blocks(md.strip()) for p in _cut(block)):
        candidate = f"{current}\n{piece}" if current else piece
        if len(candidate) <= CHUNK:
            current = candidate
            continue
        if current.strip():
            messages.append(current.strip("\n"))
        current = piece
    if current.strip():
        messages.append(current.strip("\n"))
    return messages
