"""Notify project members when a markup is added: SiteFlow push first, email fallback."""
from __future__ import annotations

import asyncio
import logging
import smtplib
from dataclasses import dataclass
from email.message import EmailMessage
from typing import Awaitable, Callable, Iterable, Optional

log = logging.getLogger("bim_collab.notify")


@dataclass
class Member:
    user: str                       # must match the `author` value the auth dependency yields
    email: Optional[str] = None
    push_token: Optional[str] = None


PushSender = Callable[[Member, str, str], Awaitable[None]]    # (member, title, body)
EmailSender = Callable[[Member, str, str], Awaitable[None]]


class MarkupNotifier:
    def __init__(self,
                 members: Callable[[str], Iterable[Member]] = lambda project_id: (),
                 push: Optional[PushSender] = None,
                 email: Optional[EmailSender] = None):
        self._members, self._push, self._email = members, push, email

    async def markup_added(self, m: dict) -> None:
        title = f"New {m['type']} markup by {m['author']}"
        body = (m.get("text") or "").strip() or f"View {m['view_id']}"
        for member in self._members(m["project_id"]):
            if member.user == m["author"]:
                continue
            try:
                if self._push and member.push_token:
                    await self._push(member, title, body)
                elif self._email and member.email:
                    await self._email(member, title, body)
            except Exception:  # one failed recipient must not block the rest
                log.exception("notify failed for %s", member.user)


def smtp_email_sender(host: str, port: int, user: str, password: str, sender: str) -> EmailSender:
    def _send(member: Member, subject: str, body: str) -> None:
        msg = EmailMessage()
        msg["From"], msg["To"], msg["Subject"] = sender, member.email, subject
        msg.set_content(body)
        with smtplib.SMTP(host, port, timeout=10) as s:
            s.starttls()
            s.login(user, password)
            s.send_message(msg)

    async def send(member: Member, subject: str, body: str) -> None:
        await asyncio.to_thread(_send, member, subject, body)

    return send
