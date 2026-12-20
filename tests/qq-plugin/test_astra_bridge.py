"""Network-free protocol checks. Only synthetic per-test credentials exist here."""
import hashlib
import hmac
import json
from pathlib import Path
import secrets
import sys
import unittest
from unittest.mock import AsyncMock, patch
from uuid import uuid4

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))
from plugins.astrbot_plugin_artzoo.astra_bridge import (  # noqa: E402
    Bridge, BridgeError, HttpsTransport, PREFIX, Rejected, Scope,
)


def response(data):
    return 200, json.dumps({"ok": True, "data": data}, ensure_ascii=False).encode()


class Offline(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        # Also assert call counts: a caught transport exception must not mask an accidental dial.
        for target in ("socket.create_connection", "socket.socket.connect", "socket.socket.connect_ex",
                       "socket.socket.sendto", "socket.getaddrinfo", "http.client.HTTPSConnection.connect"):
            guard = patch(target, side_effect=AssertionError("network disabled"))
            probe = guard.start()
            self.addCleanup(guard.stop)
            self.addCleanup(probe.assert_not_called)
        self.now = 1_831_000_000_789
        self.scope = Scope("mock_app", "mock_bot", "mock_group")
        self.key = secrets.token_hex(32)
        self.client, self.item = str(uuid4()), str(uuid4())
        self.wire = AsyncMock()
        self.bridge = Bridge(self.key, transport=self.wire, clock=lambda: self.now)

    def body(self):
        return json.loads(self.wire.await_args.args[2])

    def command(self, text="报名 82347650 A队 H1 白魔", ref=None):
        return self.bridge.command(self.scope, "mock_event", "mock_member", text, ref)


class BridgeTests(Offline):
    async def test_canonical_utf8_exact_scope_and_fresh_nonce(self):
        self.wire.return_value = response({"code": "BOOKED", "reply": "已报名。"})
        for _ in range(2):
            result = await self.command(ref="mock_reference:1")
            self.assertEqual(result["code"], "BOOKED")
        nonces = set()
        for call in self.wire.await_args_list:
            path, headers, raw = call.args
            self.assertEqual(path, "/api/astra-qq/commands")
            self.assertEqual(headers["Content-Type"], "application/json")
            self.assertFalse(raw.startswith(b"\xef\xbb\xbf"))
            self.assertIn("白魔".encode(), raw)
            nonce = headers["X-Astra-Nonce"]
            self.assertRegex(nonce, r"^[a-f0-9]{32}$")
            nonces.add(nonce)
            self.assertEqual(headers["X-Astra-Time"], str(self.now // 1000))
            canonical = f"{self.now // 1000}\n{nonce}\nPOST\n{path}\n{hashlib.sha256(raw).hexdigest()}"
            good = hmac.new(bytes.fromhex(self.key), canonical.encode(), "sha256").hexdigest()
            self.assertTrue(hmac.compare_digest(headers["X-Astra-Signature"], good))
        self.assertEqual(len(nonces), 2)
        self.assertEqual(self.body(), {**self.scope.wire(), "eventId": "mock_event",
                                       "text": "报名 82347650 A队 H1 白魔",
                                       "memberOpenId": "mock_member", "replyTo": "mock_reference:1"})

    async def test_bind_code_stays_in_post_body_only_and_cannot_be_echoed(self):
        code = secrets.token_urlsafe(32)
        self.wire.return_value = response({"code": "BOUND", "reply": None})
        self.assertIsNone((await self.command("绑定 " + code))["reply"])
        path, headers, _ = self.wire.await_args.args
        self.assertTrue(hmac.compare_digest(code, self.body()["text"].split()[1]))
        self.assertFalse(code in path or code in str(headers) or self.key in repr(self.bridge))
        self.wire.return_value = response({"code": "BOUND", "reply": code})
        with self.assertRaises(BridgeError):
            await self.command("绑定 " + code)

    async def test_bad_inputs_and_unknown_paths_cannot_reach_transport(self):
        for text in ("退出", "取消报名", "闲聊", "绑定", "报名 <@other>", "报名\n1", "报名 " + "甲"*513):
            with self.assertRaises(Rejected):
                await self.command(text)
        for event in ("?", "wrong/id", "a" * 161, "", None):
            with self.assertRaises(Rejected):
                await self.bridge.command(self.scope, event, "mock_member", "报名")
        for bad in ("a", "mock_x#", "a"*129, None):
            with self.assertRaises(Rejected):
                Scope("mock_app", "mock_bot", bad)
        for key in ("", secrets.token_hex(31), secrets.token_hex(33), self.key + "\n"):
            with self.assertRaises(Rejected):
                Bridge(key, transport=self.wire)
        for route in ("commands?", "../commands", "diagnostic", "commands#"):
            with self.assertRaises(Rejected):
                await self.bridge._post(route, self.scope, {})
        self.wire.assert_not_awaited()

    async def test_upstream_exceptions_are_sanitized_and_status_retained(self):
        for status in (301, 307, 400, 401, 403, 404, 409, 429, 503):
            self.wire.return_value = (status, self.key.encode())
            with self.assertRaises(BridgeError) as caught:
                await self.command()
            self.assertEqual(caught.exception.status, status)
            self.assertFalse(self.key in repr(caught.exception))
        self.wire.side_effect = TimeoutError(self.key)
        with self.assertRaises(BridgeError) as caught:
            await self.command()
        self.assertEqual(caught.exception.status, 0)
        self.assertFalse(self.key in str(caught.exception))
        self.assertTrue(caught.exception.__suppress_context__)

    async def test_unexpected_envelopes_and_outbound_identity_echo_fail_closed(self):
        for body in (b"", b"x"*65537, b'{"ok":true,"ok":true,"data":{}}',
                     b'{"ok":1,"data":{}}', b'{"ok":false}', b'{"ok":true,"data":NaN}',
                     response({"code": "BOUND", "reply": "wrong command"})[1],
                     response({"code": "BOOKED", "reply": "mock_member"})[1]):
            self.wire.return_value = (200, body)
            with self.assertRaises(BridgeError):
                await self.command()
        self.wire.return_value = response({"code": "BOOK_REJECTED", "reply": "<@机器人>\u200b"})
        self.assertEqual((await self.command())["reply"], "＜＠机器人＞")

    async def test_delivery_operations_are_scoped_and_fenced(self):
        lease = self.now + 30000
        item = {"id": self.item, "fence": 1, "leaseUntil": lease}
        self.wire.return_value = response({"item": None})
        self.assertIsNone(await self.bridge.claim(self.scope, self.client))
        self.wire.return_value = response({"item": item})
        self.assertEqual(await self.bridge.claim(self.scope, self.client), item)
        self.assertEqual(self.body(), {**self.scope.wire(), "clientId": self.client})
        self.wire.return_value = response({**item, "text": "即将开始"})
        self.assertEqual((await self.bridge.begin(self.scope, self.client, self.item, 1))["text"], "即将开始")
        self.assertEqual(self.body()["fence"], 1)
        for outcome, receipt in (("SENT", "mock_sent"), ("UNKNOWN", None), ("FAILED", None)):
            self.wire.return_value = response({"id": self.item, "outcome": outcome})
            await self.bridge.ack(self.scope, self.client, self.item, 1, outcome, receipt)
            self.assertEqual("messageId" in self.body(), outcome == "SENT")
        count = self.wire.await_count
        for outcome, receipt in (("SENT", None), ("FAILED", "mock_sent"), ("UNKNOWN", ""), ("other", None)):
            with self.assertRaises(Rejected):
                await self.bridge.ack(self.scope, self.client, self.item, 1, outcome, receipt)
        self.assertEqual(self.wire.await_count, count)
        for changed in ({"id": str(uuid4())}, {"fence": 2}, {"fence": True}, {"leaseUntil": 0}):
            self.wire.return_value = response({**item, "text": "即将开始", **changed})
            with self.assertRaises(Rejected):
                await self.bridge.begin(self.scope, self.client, self.item, 1)

    async def test_actual_transport_is_only_a_single_direct_https_request_using_a_double(self):
        for origin in ("http://127.0.0.1", "https://site.invalid/path", "https://site.invalid?",
                       "https://site.invalid#", "https://other@site.invalid", "https://site.invalid:0",
                       "https://site.invalid\n", "https://bad.invalid:99999"):
            with self.assertRaises(Rejected):
                HttpsTransport(origin)
        transport = HttpsTransport("https://site.invalid:8443")
        with patch("http.client.HTTPSConnection") as factory:
            connection = factory.return_value
            remote = connection.getresponse.return_value
            remote.status = 307
            status, body = await transport(PREFIX + "commands", {}, b"{}")
            self.assertEqual((status, body), (307, b""))
            factory.assert_called_once_with("site.invalid", 8443, timeout=8)
            remote.read.assert_not_called()
            connection.request.assert_called_once_with("POST", PREFIX+"commands", body=b"{}", headers={})
            connection.close.assert_called_once()
