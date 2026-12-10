"""The assistant's light Markdown → Telegram HTML (osbot/markdown.py)."""

from __future__ import annotations

from osbot.markdown import CHUNK, balanced, inline, render


def test_inline_formatting():
    assert inline("**bold**, *italic*, _also_, ~~gone~~ and `x < y`") == "<b>bold</b>, <i>italic</i>, <i>also</i>, <s>gone</s> and <code>x &lt; y</code>"
    assert inline("[the docs](https://react.dev/learn?a=1&b=2)") == '<a href="https://react.dev/learn?a=1&amp;b=2">the docs</a>'


def test_everything_is_escaped():
    assert inline("<script>alert(1)</script> & co") == "&lt;script&gt;alert(1)&lt;/script&gt; &amp; co"
    assert inline("**<b>**") == "<b>&lt;b&gt;</b>"
    # Only web links become links.
    assert inline("[x](javascript:alert(1))") == "[x](javascript:alert(1))"
    assert inline('[x](https://a.example/"onclick=")') == '[x](https://a.example/"onclick=")'


def test_markdown_inside_code_and_words_stays_literal():
    assert inline("`**not bold**`") == "<code>**not bold**</code>"
    assert inline("snake_case_name and 2*3*4") == "snake_case_name and 2*3*4"


def test_unbalanced_nesting_falls_back_to_plain_text():
    line = "**bold *ital***"
    out = inline(line)
    assert balanced(out)
    assert out in ("<b>bold <i>ital</i></b>", "**bold *ital***")


def test_blocks():
    md = "# Today\n\n- Pay rent\n  - online\n1. first\n> quoted\n---\n```\nif a < b:\n    pass\n```"
    assert render(md) == [
        "<b>Today</b>\n\n• Pay rent\n  • online\n1. first\n▏<i>quoted</i>\n——————\n<pre>if a &lt; b:\n    pass</pre>"
    ]


def test_an_unclosed_code_block_is_closed():
    assert render("Run:\n```\nls -la") == ["Run:\n<pre>ls -la</pre>"]


def test_long_replies_split_between_lines():
    md = "\n".join(f"Line {n} " + "x" * 90 for n in range(100))
    messages = render(md)
    assert len(messages) > 1
    assert all(len(m) <= CHUNK and balanced(m) for m in messages)
    assert "\n".join(messages).count("Line ") == 100


def test_a_single_huge_line_or_code_block_is_cut_safely():
    messages = render("**" + "a" * 9000 + "**")
    assert len(messages) > 1 and all(len(m) <= CHUNK and balanced(m) for m in messages)
    code = render("```\n" + "\n".join("print('x')" for _ in range(1000)) + "\n```")
    assert len(code) > 1 and all(m.startswith("<pre>") and m.endswith("</pre>") and len(m) <= CHUNK for m in code)


def test_empty():
    assert render("") == []
    assert render("\n\n  \n") == []
