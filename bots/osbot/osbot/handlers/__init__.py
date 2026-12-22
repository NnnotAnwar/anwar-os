from aiogram import Router

from . import (
    alerts,
    assistant,
    brief,
    capture,
    closing,
    documents,
    fallback,
    find,
    goals,
    habits,
    inline,
    journal,
    loans,
    maintenance,
    media,
    menu,
    monthly,
    parcels,
    people,
    prices,
    task_reminders,
    today,
    transport,
    voice,
    warranties,
    weather_alerts,
    weekly,
)
from .fallback import on_error


def make_routers() -> list[Router]:
    """Fresh routers for one Dispatcher (a router can only be attached once).

    Order matters: capture catches every message the others don't (so /ask and
    its prompt come before it), voice comes before /ask (a voice answer to the
    /ask prompt is transcribed first), and the fallback catches every button
    nobody else handles.
    """
    return [menu.make_router(), today.make_router(), weekly.make_router(), monthly.make_router(), habits.make_router(), goals.make_router(), media.make_router(), find.make_router(), inline.make_router(), brief.make_router(), journal.make_router(), closing.make_router(), documents.make_router(), people.make_router(), maintenance.make_router(), prices.make_router(), warranties.make_router(), parcels.make_router(), transport.make_router(), loans.make_router(), weather_alerts.make_router(), task_reminders.make_router(), alerts.make_router(), voice.make_router(), assistant.make_router(), capture.make_router(), fallback.make_router()]


__all__ = ["make_routers", "on_error"]
