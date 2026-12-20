"""Run the real Astra runtime with isolated platform, HTTPS and QQ substitutes."""
import asyncio
import os
from dataclasses import replace
from types import SimpleNamespace
from unittest.mock import AsyncMock, patch

from test_astra_bridge import response
from test_astra_commands import Event, NativeGroup
from test_astra_journal import LedgerCase
from plugins.astrbot_plugin_artzoo.astra_bridge import HttpsTransport, Rejected
from plugins.astrbot_plugin_artzoo.astra_runtime import Runtime
from plugins.astrbot_plugin_artzoo.astra_settings import Settings, Simulation, signing_key
from plugins.astrbot_plugin_artzoo.sdk import SingleAttemptAPI


class RuntimeCase(LedgerCase):
    def setUp(self):
        super().setUp()
        self.cfg = {
            "enabled": True, "simulation": True, "platform_id": "mock_platform",
            "app_id": "mock_app", "bot_id": "mock_bot", "allow_groups": ["mock_group"],
            "allow_passive_replies": True,
        }
        self.env = {
            "ASTRA_QQ_MODE": "mock", "ARTZOO_DEPLOYMENT_ENV": "local",
            "ASTRA_QQ_BRIDGE_KEY": self.key,
        }
        self.meta = SimpleNamespace(id="mock_platform", name="qq_official")
        self.adapter = SimpleNamespace(appid="mock_app", meta=lambda: self.meta,
                                       client=SimpleNamespace(robot=SimpleNamespace(id="mock_bot")))
        self.context = SimpleNamespace(get_platform_inst=lambda _: self.adapter)
        self.api = SimpleNamespace(post_group_message=AsyncMock(return_value={"id": "mock_sent"}))
        self.fake = Simulation(self.wire, self.api, self.env, lambda: self.now)

    def runtime(self, **changes):
        settings = Settings({**self.cfg, **changes}, self.env, mock=True)
        return Runtime(settings, self.context, self.bridge, self.journal, simulation=self.fake,
                       native_type=NativeGroup)


class RuntimeTests(RuntimeCase):
    async def test_receive_stops_before_first_await_and_only_one_passive_reply_for_the_same_event(self):
        event = Event()
        checkpoints = []

        async def transport(*args):
            checkpoints.append(event.stopped)
            return response({"code": "BOOKED", "reply": "已报名。"})

        self.wire.side_effect = transport
        bridge = self.runtime()
        with patch("plugins.astrbot_plugin_artzoo.astra_runtime.SingleAttemptAPI") as real_sdk:
            self.assertTrue(await bridge.handle(event))
            self.assertTrue(await bridge.handle(Event()))
            self.assertFalse(await bridge.handle(Event("大家好")))
            self.assertEqual(checkpoints, [True, True])
            real_sdk.assert_not_called()
        self.api.post_group_message.assert_awaited_once()
        self.assertEqual(self.api.post_group_message.await_args.kwargs["msg_id"], event.raw["id"])

    async def test_platform_app_bot_and_native_message_must_match_even_if_normalized_text_looks_valid(self):
        for target, key, value in (
            (self.meta, "id", "mock_other"), (self.meta, "name", "not_official"),
            (self.adapter, "appid", "mock_other"), (self.adapter.client.robot, "id", "mock_other"),
            (self.adapter.client.robot, "id", True), (self.adapter.client.robot, "id", 3.0),
        ):
            with patch.object(target, key, value):
                event = Event()
                with self.assertRaises(Rejected):
                    await self.runtime().handle(event)
                self.assertTrue(event.stopped)
        self.wire.assert_not_awaited()
        self.api.post_group_message.assert_not_awaited()

    async def test_no_reply_if_duplicate_response_or_disabled_and_no_claim_if_proactive_disabled(self):
        self.wire.return_value = response({"code": "BOOKED", "reply": None})
        await self.runtime().handle(Event())
        self.wire.return_value = response({"code": "BOOK_REJECTED", "reply": "请到网站查看。"})
        closed = self.runtime(allow_passive_replies=False)
        await closed.handle(Event())
        await closed.poll_once()
        self.api.post_group_message.assert_not_awaited()
        self.assertEqual(self.wire.await_count, 2)

    async def test_proactive_gate_is_independent_and_a_group_outage_cannot_block_the_next_group(self):
        group = self.runtime(allow_groups=["mock_group", "mock_other"], allow_proactive_send=True)
        self.wire.side_effect = [TimeoutError(), response({"item": None})]
        self.assertEqual(await group.poll_once(), 1)
        self.assertEqual(self.wire.await_count, 2)
        self.assertEqual(self.body()["groupOpenId"], "mock_other")
        self.api.post_group_message.assert_not_awaited()

    async def test_platform_replacement_during_begin_never_sends(self):
        async def changed(path, _headers, _body):
            if path.endswith("/claim"):
                return response({"item": self.task()})
            if path.endswith("/begin"):
                self.adapter.client.robot.id = "mock_unrelated"
                return response({**self.task(), "text": "公开活动"})
            return response({"id": self.item, "outcome": "UNKNOWN"})

        self.wire.side_effect = changed
        runtime = self.runtime(allow_proactive_send=True)
        self.assertEqual(await runtime.poll_once(), 0)
        self.api.post_group_message.assert_not_awaited()
        self.assertEqual(self.body()["outcome"], "UNKNOWN")

    async def test_injected_simulation_requires_local_doubles_and_cannot_take_a_real_sdk_or_transport(self):
        for change in (
            {"transport": HttpsTransport("https://site.invalid")},
            {"api": SingleAttemptAPI.__new__(SingleAttemptAPI)},
            {"environment": {"ASTRA_QQ_MODE": "official"}},
            {"environment": {"ASTRA_QQ_MODE": "mock", "ARTZOO_DEPLOYMENT_ENV": "test"}},
        ):
            with self.assertRaises(Rejected):
                replace(self.fake, **change)
        for fields in (
            {"allow_real_send": True}, {"bridge_secret_from_data_file": True},
            {"allow_groups": ["not_a_test_group"]}, {"app_id":"unverified"},
            {"bot_id": "qq_official"}, {"operation_mode": "production"},
            {"allow_loopback_http": True}, {"management_enabled":True},
            {"poll_seconds":29}, {"group_per_minute": 11}, {"per_minute":4},
            {"per_day":101}, {"passive_per_user_minute":4}, {"enabled": "true"},
        ):
            with self.assertRaises(Rejected):
                self.runtime(**fields)
        await asyncio.sleep(0)
        self.wire.assert_not_awaited()
        self.api.post_group_message.assert_not_awaited()

    def test_official_policy_parsing_alone_cannot_bypass_approval_or_the_batch_limit(self):
        config = {**self.cfg, "operation_mode": "test_batch", "simulation": False,
                  "allow_real_send": True, "approved_test_groups": ["mock_group"]}
        environment = {"ASTRA_QQ_MODE": "official"}
        policy = Settings(config, environment, mock=False)
        self.assertEqual((policy.limits.proactive_total, policy.limits.passive_total), (0, 0))
        self.assertTrue(policy.limits.pause_on_unknown)
        for invalid in (
            {"enabled": False}, {"allow_real_send": False}, {"simulation": True},
            {"approved_test_groups": []}, {"allow_groups":[]},
            {"bridge_secret_env": "OTHER"}, {"allow_groups":["mock_group","mock_extra"]},
            {"max_proactive_attempts":8},{"max_passive_attempts":12}, {"max_proactive_attempts":None},
        ):
            with self.assertRaises(Rejected):
                Settings({**config, **invalid}, environment, mock=False)
        for invalid in ({}, {"ASTRA_QQ_MODE":"off"},
                        {**environment, "ARTZOO_DEPLOYMENT_ENV":"local"},
                        {**environment, "ASTRA_QQ_APP_ID":"wrong"}):
            with self.assertRaises(Rejected):
                Settings(config, invalid, mock=False)
        production = Settings({**config,"operation_mode":"production"}, environment, mock=False)
        self.assertIsNone(production.limits.passive_total)
        self.assertTrue(production.limits.pause_on_unknown)

    def test_credentials_come_only_from_the_fixed_private_source_or_named_environment_entry(self):
        directory = self.path.parent
        settings = Settings(self.cfg, self.env, mock=True)
        self.assertTrue(signing_key(settings, directory, self.env) == self.key)
        with self.assertRaises(Rejected):
            signing_key(settings, directory, {})
        cfg = {**self.cfg, "simulation":False, "allow_real_send":True,
               "approved_test_groups":["mock_group"], "bridge_secret_from_data_file":True}
        policy = Settings(cfg, {"ASTRA_QQ_MODE":"official"}, mock=False)
        path = directory / "bridge.key"
        path.write_bytes(self.key.encode())
        for mode in (0o400, 0o600):
            path.chmod(mode)
            self.assertTrue(signing_key(policy,directory,{}) == self.key)
        path.chmod(0o640)
        with self.assertRaises(Rejected):
            signing_key(policy,directory,{})
        path.chmod(0o600)
        path.write_bytes((self.key+"\n").encode())
        with self.assertRaises(Rejected):
            signing_key(policy,directory,{})

    def test_sdk_positive_uint64_identity_is_exact_for_both_app_and_robot(self):
        runtime = self.runtime()
        for target, key, expected in (
            (self.adapter, "appid", "app_id"), (self.adapter.client.robot, "id", "bot_id"),
        ):
            for number in (1, 2**63 + 1, 2**64 - 1):
                with patch.object(runtime.settings, expected, str(number)):
                    for value in (number, str(number)):
                        with patch.object(target, key, value):
                            self.assertIs(runtime._client(), self.adapter.client)
                    with patch.object(target, key, number - 1), self.assertRaises(Rejected):
                        runtime._client()
            for invalid in (True, False, -1, 0, 2**64, float(2**63 + 1), object(), None):
                # The configured representation would match a naive str() conversion.
                with patch.object(runtime.settings, expected, str(invalid)), \
                        patch.object(target, key, invalid), self.assertRaises(Rejected):
                    runtime._client()
        self.wire.assert_not_called()
        self.api.post_group_message.assert_not_called()

    async def test_same_native_event_id_is_independent_per_group_and_unapproved_replay_is_denied(self):
        runtime = self.runtime(allow_groups=[self.scope.group_open_id, self.other.group_open_id])
        self.wire.return_value = response({"code": "BOOKED", "reply": "已处理。"})
        for scope in (self.scope, self.other):
            for _ in range(2):
                event = Event()
                event.raw["group_openid"] = scope.group_open_id
                self.assertTrue(await runtime.handle(event))
                self.assertTrue(event.stopped)
                self.assertEqual(self.body()["groupOpenId"], scope.group_open_id)
        calls = [call.kwargs for call in self.api.post_group_message.await_args_list]
        self.assertEqual([call["group_openid"] for call in calls],
                         [self.scope.group_open_id, self.other.group_open_id])
        self.assertEqual([call["msg_id"] for call in calls], ["mock_event"] * 2)
        command = runtime.accept(event)
        restricted = self.runtime()
        with self.assertRaises(Rejected):
            await restricted.execute(command)
        self.assertEqual(self.wire.await_count, 4)
        self.assertEqual(self.api.post_group_message.await_count, 2)

    def test_configured_private_key_fails_closed_for_missing_directory_and_linked_files(self):
        cfg = {**self.cfg, "simulation": False, "allow_real_send": True,
               "approved_test_groups": ["mock_group"], "bridge_secret_from_data_file": True}
        policy = Settings(cfg, {"ASTRA_QQ_MODE": "official"}, mock=False)
        folder = self.root / "private"
        folder.mkdir(mode=0o700)
        key = folder / "bridge.key"

        def refused():
            # A configured file must not silently fall back to an environment key.
            with self.assertRaises(Rejected):
                signing_key(policy, folder, {"ASTRA_QQ_BRIDGE_KEY": self.key})

        refused()
        key.mkdir(mode=0o700)
        refused()
        key.rmdir()
        target = folder / "elsewhere"
        target.write_bytes(self.key.encode("ascii"))
        target.chmod(0o600)
        key.symlink_to(target)
        refused()
        key.unlink()
        os.link(target, key)
        refused()
