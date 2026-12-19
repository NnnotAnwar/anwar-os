"""Photos in /ask end to end (Telegram, the download and the web API faked)."""

from __future__ import annotations

from types import SimpleNamespace
from unittest.mock import AsyncMock

import pytest

from osbot import texts
from osbot.api import ApiError
from osbot.handlers import assistant

from .conftest import Tg, bot_message, fake_api

JPEG = b"\xff\xd8\xff-fake-jpeg"
REPLY = {"status": "done", "conversationId": "c1", "url": "https://os.example/app/assistant/c1", "text": "That's 250 CZK.", "cards": [], "results": [], "notices": []}
ASK_PROMPT = bot_message(texts.ASK_PROMPT.replace("<b>", "").replace("</b>", ""))


def sizes(*sides: tuple[int, int, int]) -> list[dict]:
    """Telegram's sizes of one photo: (width, height, bytes)."""
    return [{"file_id": f"p{w}", "file_unique_id": f"u{w}", "width": w, "height": h, "file_size": size} for w, h, size in sides]


PHOTO = sizes((90, 68, 1_500), (320, 240, 15_000), (800, 600, 80_000), (1280, 960, 180_000), (2560, 1920, 900_000))


@pytest.fixture
def downloads(monkeypatch: pytest.MonkeyPatch) -> AsyncMock:
    fetch = AsyncMock(return_value=JPEG)
    monkeypatch.setattr(assistant, "download", fetch)
    return fetch


def photo_tg(**overrides) -> Tg:
    return Tg(fake_api(**{"assistant": AsyncMock(return_value=REPLY), **overrides}))


async def test_a_photo_captioned_ask_goes_to_the_assistant_with_its_question(downloads: AsyncMock):
    tg = photo_tg()
    await tg.send(photo=PHOTO, caption="/ask How much was this?", caption_entities=[{"type": "bot_command", "offset": 0, "length": 4}])
    downloads.assert_awaited_once()
    assert downloads.await_args.args[1] == "p1280"  # the largest size up to 1600 px
    tg.api.assistant.assert_awaited_once_with("How much was this?", image=JPEG)
    assert tg.session.last("SendMessage").text == "That's 250 CZK."
    tg.api.capture.assert_not_awaited()


async def test_a_photo_as_the_answer_to_the_prompt_may_have_no_words(downloads: AsyncMock):
    tg = photo_tg()
    await tg.send(photo=PHOTO, reply_to=ASK_PROMPT)
    tg.api.assistant.assert_awaited_once_with("", image=JPEG)

    tg.api.assistant.reset_mock()
    await tg.send(photo=PHOTO, caption="What is this?", reply_to=ASK_PROMPT)
    tg.api.assistant.assert_awaited_once_with("What is this?", image=JPEG)


async def test_an_image_file_goes_too_but_not_other_kinds_or_huge_ones(downloads: AsyncMock):
    tg = photo_tg()
    document = {"file_id": "d1", "file_unique_id": "du1", "mime_type": "image/png", "file_size": 400_000, "file_name": "screen.png"}
    await tg.send(document=document, caption="/ask what's wrong here?")
    tg.api.assistant.assert_awaited_once_with("what's wrong here?", image=JPEG)

    tg.api.assistant.reset_mock()
    await tg.send(document={**document, "mime_type": "image/heic"}, caption="/ask hi")
    assert tg.session.last("SendMessage").text == texts.PHOTO_WRONG_TYPE
    await tg.send(document={**document, "file_size": 8_000_000}, caption="/ask hi")
    assert tg.session.last("SendMessage").text == texts.PHOTO_TOO_LARGE
    tg.api.assistant.assert_not_awaited()


async def test_a_photo_without_ask_is_still_captured(downloads: AsyncMock):
    tg = photo_tg()
    await tg.send(photo=PHOTO, caption="Receipt from the café")
    downloads.assert_not_awaited()
    tg.api.assistant.assert_not_awaited()
    assert tg.session.last("SendMessage").text == texts.ASK_TARGET


async def test_one_question_at_a_time_and_failures(downloads: AsyncMock):
    tg = photo_tg()
    lock = tg.dp["asking"]
    await lock.acquire()
    await tg.send(photo=PHOTO, caption="/ask hi")
    assert tg.session.last("SendMessage").text == texts.ASK_BUSY
    downloads.assert_not_awaited()
    lock.release()

    downloads.side_effect = RuntimeError("telegram said no")
    await tg.send(photo=PHOTO, caption="/ask hi")
    assert tg.session.last("SendMessage").text == texts.PHOTO_NOT_DOWNLOADED

    downloads.side_effect = None
    tg.api.assistant = AsyncMock(side_effect=ApiError(400, "bad_image", "Send a JPEG, PNG, WebP or GIF photo."))
    await tg.send(photo=PHOTO, caption="/ask hi")
    assert "Send a JPEG, PNG, WebP or GIF photo." in tg.session.last("SendMessage").text


def test_photo_sizes():
    def pick(*sides: tuple[int, int, int]):
        return assistant.picture(SimpleNamespace(photo=[SimpleNamespace(**p) for p in sizes(*sides)], document=None))

    assert pick((90, 68, 1_500), (2000, 1500, 900_000)) == ("p90",)  # the largest up to 1600 px
    assert pick((2000, 1500, 900_000), (2560, 1920, 1_400_000)) == ("p2560",)  # none that small: the largest light enough
    assert pick((1600, 1200, 2_000_000), (2560, 1920, 2_900_000)) == ("p1600",)
    assert pick((2000, 2000, 3_500_000), (4000, 4000, 9_000_000)) == texts.PHOTO_TOO_LARGE
