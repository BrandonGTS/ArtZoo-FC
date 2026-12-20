"""Transport and SDK doubles exercise the whole single-dispatch path."""
import asyncio
import json
import sqlite3
from types import SimpleNamespace
from unittest.mock import AsyncMock
from uuid import uuid4

from test_astra_bridge import response
from test_astra_journal import LedgerCase
from plugins.astrbot_plugin_artzoo.astra_bridge import Scope
from plugins.astrbot_plugin_artzoo.astra_commands import Command
from plugins.astrbot_plugin_artzoo.astra_journal import DAY, Limits
from plugins.astrbot_plugin_artzoo.astra_sender import Sender
from plugins.astrbot_plugin_artzoo.sdk import ProviderHttpError


def denial(status, code):
    return status, json.dumps({"ok": False, "error": {"code": code, "message": "已停止"}}).encode()


class SenderTests(LedgerCase):
    def setUp(self):
        super().setUp()
        self.api = SimpleNamespace(post_group_message=AsyncMock(return_value={"id": "mock_sent"}))
        self.acks = []
        self.claims, self.begins = 0, 0
        self.ack_response = self.begin_response = None
        self.wire.side_effect = self.transport
        self.sender = Sender(self.bridge, self.journal, lambda scope: self.api)

    async def transport(self, path, headers, raw):
        body = json.loads(raw)
        if path.endswith("/claim"):
            self.claims += 1
            return response({"item": self.task(fence=self.claims)})
        if path.endswith("/begin"):
            self.begins += 1
            if self.begin_response:
                if isinstance(self.begin_response, BaseException):
                    raise self.begin_response
                return self.begin_response
            return response({**self.task(fence=body["fence"]), "text": "公开活动"})
        if not path.endswith("/ack"):
            raise AssertionError("unexpected operation")
        self.acks.append(body)
        if self.ack_response:
            return self.ack_response
        return response({"id": body["id"], "outcome": body["outcome"]})

    async def test_commits_before_the_sdk_and_replays_ack_only_after_a_lost_response_and_restart(self):
        records = []

        async def inspect(**kwargs):
            records.append(self.open().db.execute("SELECT state FROM attempts").fetchone()[0])
            return {"id": "mock_sent", "ext_info": {"ref_idx": "not_the_native_id"}}

        self.api.post_group_message.side_effect = inspect
        self.ack_response = (503, b"")
        self.assertEqual(await self.sender.poll(self.scope), "SENT")
        self.assertEqual(records, ["STARTED"])
        self.assertEqual(self.acks[0]["messageId"], "mock_sent")
        self.assertFalse("公开活动" in "\n".join(self.journal.db.iterdump()))
        self.journal.close()
        journal = self.open()
        next_process = Sender(self.bridge, journal, lambda _: self.api)
        self.ack_response = None
        await next_process.poll(self.scope, notify=False)
        self.assertEqual(self.acks[0], self.acks[1])
        self.assertEqual(self.claims, 1)
        self.assertFalse(journal.pending(self.scope))
        self.assertFalse("mock_sent" in "\n".join(journal.db.iterdump()))
        await next_process.poll(self.scope)
        self.assertEqual(self.begins, 1)
        self.api.post_group_message.assert_awaited_once()

    async def test_ambiguous_or_interrupted_begin_never_calls_sdk_or_restarts_this_delivery(self):
        self.begin_response = TimeoutError()
        self.assertEqual(await self.sender.poll(self.scope), "UNKNOWN")
        self.assertEqual(self.acks[0]["outcome"], "UNKNOWN")
        self.assertNotIn("messageId", self.acks[0])
        self.begin_response = None
        await self.sender.poll(self.scope)
        self.assertEqual(self.begins, 1)
        self.api.post_group_message.assert_not_awaited()
        self.item = str(uuid4())
        self.begin_response = asyncio.CancelledError()
        with self.assertRaises(asyncio.CancelledError):
            await self.sender.poll(self.scope)
        self.assertEqual(self.open().pending(self.scope)[0]["state"], "UNKNOWN")
        self.api.post_group_message.assert_not_awaited()

    async def test_only_explicit_denial_can_release_pre_dispatch_reservation_for_new_server_fence(self):
        self.begin_response = denial(409, "CONFLICT")
        self.assertIsNone(await self.sender.poll(self.scope))
        self.assertFalse(self.acks)
        self.api.post_group_message.assert_not_awaited()
        self.begin_response = None
        self.assertEqual(await self.sender.poll(self.scope), "SENT")
        self.assertEqual(self.acks[0]["fence"], 2)
        self.api.post_group_message.assert_awaited_once()

    async def test_timeouts_ambiguous_results_and_definite_refusals_never_repeat_the_sdk(self):
        for result, expected in (
            (TimeoutError(), "UNKNOWN"), (ConnectionResetError(), "UNKNOWN"),
            ({"ext_info": {"ref_idx":"not_a_receipt"}}, "UNKNOWN"), ({"id":"wrong id"}, "UNKNOWN"),
            (ProviderHttpError(503), "UNKNOWN"), (ProviderHttpError(429), "UNKNOWN"),
            (ProviderHttpError(413), "UNKNOWN"), (ProviderHttpError(403), "FAILED"),
        ):
            self.item = str(uuid4())
            self.now += 60_000
            self.api.post_group_message.reset_mock()
            if isinstance(result, Exception):
                self.api.post_group_message.side_effect = result
            else:
                self.api.post_group_message.side_effect = None
                self.api.post_group_message.return_value = result
            self.assertEqual(await self.sender.poll(self.scope), expected)
            self.assertEqual(self.acks[-1]["outcome"], expected)
            self.assertNotIn("messageId", self.acks[-1])
            await self.sender.poll(self.scope)
            self.api.post_group_message.assert_awaited_once()
        self.assertFalse(self.open().can_claim(self.scope))
        self.assertTrue(self.open().can_claim(self.other))

    async def test_ambiguous_gateway_responses_retain_ack_only_structured_business_closure_retires_it(self):
        self.ack_response = (404, b"<html>missing</html>")
        self.assertEqual(await self.sender.poll(self.scope), "SENT")
        for error in ((413,b""), (500,b""), denial(409,"GATEWAY"), (409,b"")):
            self.ack_response = error
            await self.sender.poll(self.scope)
            self.assertTrue(self.journal.pending(self.scope))
        self.ack_response = denial(404,"NOT_FOUND")
        await self.sender.poll(self.scope, notify=False)
        self.assertFalse(self.journal.pending(self.scope))
        self.assertEqual(self.journal.db.execute("SELECT ack FROM attempts").fetchone()[0], "MANUAL")
        self.assertEqual(self.claims, 1)
        self.api.post_group_message.assert_awaited_once()

    async def test_late_provider_reply_cannot_override_an_expired_dispatch(self):
        async def late(**kwargs):
            self.now += 30_000
            return {"id": "mock_late"}

        self.api.post_group_message.side_effect = late
        self.assertEqual(await self.sender.poll(self.scope), "UNKNOWN")
        self.assertEqual(self.acks[0]["outcome"], "UNKNOWN")
        self.assertNotIn("messageId", self.acks[0])
        await self.sender.poll(self.scope)
        self.api.post_group_message.assert_awaited_once()

    async def test_cancel_during_send_is_durable_before_propagating_cancellation(self):
        self.api.post_group_message.side_effect = asyncio.CancelledError()
        with self.assertRaises(asyncio.CancelledError):
            await self.sender.poll(self.scope)
        self.assertEqual(self.open().pending(self.scope)[0]["state"], "UNKNOWN")
        await self.sender.poll(self.scope)
        self.assertEqual(self.acks[0]["outcome"], "UNKNOWN")
        self.api.post_group_message.assert_awaited_once()

    async def test_passive_reply_uses_original_event_exactly_once_and_never_creates_a_proactive_ack(self):
        event = Command(self.scope, "mock_event", "mock_member", "报名", None)
        first, second = await asyncio.gather(*[self.sender.reply(event, "已处理") for _ in range(2)])
        self.assertCountEqual([first,second],["SENT",None])
        self.api.post_group_message.assert_awaited_once_with(
            group_openid=self.scope.group_open_id, msg_type=0, content="已处理", msg_seq=1,
            msg_id=event.event_id,
        )
        self.assertIsNone(await self.sender.reply(event,"不同回复"))
        self.assertFalse(self.journal.pending(self.scope))
        self.wire.assert_not_awaited()

    async def test_provider_success_then_local_commit_failure_recovers_only_unknown_after_expiry(self):
        # Fail the actual SQLite write after the provider has returned success.
        self.journal.db.execute("""
            CREATE TEMP TRIGGER fail_write BEFORE UPDATE OF state ON attempts
            WHEN NEW.state='SENT' BEGIN SELECT RAISE(ABORT,'simulated failure'); END
        """)
        with self.assertRaises(sqlite3.IntegrityError):
            await self.sender.poll(self.scope)
        self.api.post_group_message.assert_awaited_once()
        self.assertFalse(self.acks)
        self.assertEqual(self.journal.db.execute("SELECT state FROM attempts").fetchone()[0], "STARTED")
        self.journal.close()
        self.now += 30_000
        journal = self.open()
        sender = Sender(self.bridge, journal, lambda _: self.api)
        await sender.poll(self.scope, notify=False)
        self.assertEqual(len(self.acks), 1)
        self.assertEqual(self.acks[0]["outcome"], "UNKNOWN")
        self.assertNotIn("messageId", self.acks[0])
        self.assertFalse(journal.pending(self.scope))
        await sender.poll(self.scope)
        self.assertEqual((self.claims, self.begins), (2, 1))
        self.api.post_group_message.assert_awaited_once()

    async def test_permission_denials_and_unknown_persistently_pause_the_affected_direction_only(self):
        class Refusal(Exception):
            pass

        limits = Limits(pause_on_unknown=True)
        for index, error in enumerate((ProviderHttpError(400, 40034105), ProviderHttpError(401),
                                       Refusal(), TimeoutError())):
            scope = Scope("mock_app", "mock_bot", f"mock_group_{index}")
            journal = self.open(limits)
            sender = Sender(self.bridge, journal, lambda _: self.api, permission_errors=(Refusal,))
            self.api.post_group_message.side_effect = error
            command = Command(scope, "mock_event", "mock_member", "报名", None)
            self.assertEqual(await sender.reply(command, "已处理"),
                             "UNKNOWN" if isinstance(error, TimeoutError) else "FAILED")
            journal.close()
            self.now += 2 * DAY
            reopened = self.open()
            self.assertIsNone(reopened.reserve_reply(scope, "mock_next", "mock_member"))
            self.assertTrue(reopened.can_claim(scope))
            self.assertIsNotNone(reopened.reserve_reply(self.other, f"mock_{index}", "mock_member"))
        self.assertEqual(self.api.post_group_message.await_count, 4)
        self.wire.assert_not_awaited()
