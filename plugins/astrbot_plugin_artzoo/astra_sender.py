"""Journal before dispatch and retry only the acknowledgement."""
from __future__ import annotations

import asyncio

from .astra_bridge import Bridge, BridgeError, Rejected, Scope, message_id, sanitize_qq_text
from .astra_commands import Command
from .astra_journal import Journal, Reservation
from .sdk import ProviderHttpError


class Sender:
    def __init__(self, bridge: Bridge, journal: Journal, provider, *, permission_errors=()):
        self.bridge, self.journal = bridge, journal
        self.provider, self.permission_errors = provider, permission_errors

    async def reply(self, command: Command, text: str):
        scope = command.scope
        text = sanitize_qq_text(text)
        api = self.provider(scope)
        reservation = self.journal.reserve_reply(scope, command.event_id, command.member_open_id)
        if reservation is None:
            return None
        return await self._send(scope, reservation, api, text, command.event_id)

    async def _send(self, scope: Scope, reservation: Reservation, api, text: str, event_id=None):
        """Never invoke automatic fallback helpers. The receipt id is the sole reference."""
        journal = self.journal
        outcome, receipt, pause = "UNKNOWN", None, False
        try:
            remaining = (reservation.expires - journal.clock()) / 1000
            if remaining > 0:
                async with asyncio.timeout(min(remaining, 15)):
                    result = await api.post_group_message(
                        group_openid=scope.group_open_id, msg_type=0, content=text,
                        msg_seq=1, msg_id=event_id,
                    )
                if type(result) is dict:
                    receipt = message_id(result.get("id"))
                    outcome = "SENT"
        except asyncio.CancelledError:
            journal.finish(reservation, "UNKNOWN")
            raise
        except ProviderHttpError as error:
            pause = error.http_status in (401, 403) or error.code == 40034105
            if error.http_status in (400, 401, 403, 404, 405, 410, 422):
                outcome = "FAILED"
        except self.permission_errors:
            outcome, pause = "FAILED", True
        except Exception:
            # Timeout, malformed or missing id, transport loss and unknown SDK errors
            # cannot establish a negative result. Never log the provider exception.
            pass
        return journal.finish(reservation, outcome, receipt, pause=pause)

    async def flush(self, scope: Scope) -> bool:
        """Flush even if new sends are disabled or paused. No SDK or claim in this method."""
        journal = self.journal
        for row in journal.pending(scope):
            delivery, fence = row["delivery"], row["fence"]
            try:
                await self.bridge.ack(scope, journal.client_id, delivery, fence,
                                      row["state"], row["receipt"])
            except BridgeError as error:
                if error.confirmed and error.status in (404, 409):
                    journal.resolved(delivery, fence, manual=True)
                return False
            except Rejected:
                return False
            journal.resolved(delivery, fence)
        # A bounded journal page can omit older unconfirmed receipts.
        return not journal.pending(scope)

    async def poll(self, scope: Scope, *, notify=True):
        """Continue only after a successful send and its confirmed acknowledgement."""
        if not await self.flush(scope) or not notify:
            return None
        outcome = None
        for _ in range(3):
            if not self.journal.can_claim(scope):
                break
            result = await self._claim_one(scope)
            if result is None:
                break
            outcome = result
            if not await self.flush(scope) or outcome != "SENT":
                break
        return outcome

    async def _claim_one(self, scope: Scope):
        journal = self.journal
        # Verify the local adapter before asking Astra to reserve any work.
        self.provider(scope)
        item = await self.bridge.claim(scope, journal.client_id)
        if item is None:
            return None
        reservation = journal.reserve_notice(scope, item)
        if reservation is None:
            return None
        try:
            begin = await self.bridge.begin(scope, journal.client_id, item["id"], item["fence"])
            active = journal.start(reservation, begin["leaseUntil"])
            if active is None:
                raise Rejected("lease_unavailable")
            api = self.provider(scope)
        except asyncio.CancelledError:
            journal.finish(reservation, "UNKNOWN")
            raise
        except BridgeError as error:
            if error.confirmed:
                journal.denied(reservation)
                return None
            active = None
        except Exception:
            active = None
        if active is None:
            # A missing begin response may mean the site is already DISPATCHING.
            journal.finish(reservation, "UNKNOWN")
            return "UNKNOWN"
        return await self._send(scope, active, api, begin["text"])
