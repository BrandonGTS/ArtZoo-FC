"""AstrBot lifecycle and SDK identity tests without installing or contacting QQ."""
import asyncio
import importlib
import json
from pathlib import Path
import sqlite3
import sys
from types import ModuleType, SimpleNamespace
from unittest.mock import Mock, patch

from test_astra_bridge import response
from test_astra_commands import Event, NativeGroup
from test_astra_runtime import RuntimeCase
from plugins.astrbot_plugin_artzoo import sdk


def modules(path):
    names = ("astrbot", "astrbot.api", "astrbot.api.event", "astrbot.api.star",
             "botpy", "botpy.message", "botpy.http")
    bundle = {name: ModuleType(name) for name in names}
    bundle["astrbot.api"].logger = SimpleNamespace(warning=Mock())
    event = bundle["astrbot.api.event"]
    event.AstrMessageEvent = object
    event.filter = SimpleNamespace(EventMessageType=SimpleNamespace(GROUP_MESSAGE="group"),
                                   event_message_type=lambda *args, **opts: lambda fn: fn)

    class Star:
        def __init__(self, context):
            self.context = context

    star = bundle["astrbot.api.star"]
    star.Context, star.Star = object, Star
    star.StarTools = SimpleNamespace(get_data_dir=Mock(return_value=path))
    star.register = lambda *args: lambda cls: cls
    bundle["botpy.message"].GroupMessage = NativeGroup

    class BotHttp:
        async def request(self, _route):
            raise AssertionError("SDK must never be called")

    bundle["botpy.http"].BotHttp, bundle["botpy.http"].Route = BotHttp, object
    return bundle


class PluginTests(RuntimeCase):
    def setUp(self):
        super().setUp()
        name = "plugins.astrbot_plugin_artzoo.main"
        doubles = modules(self.root)
        stubs = patch.dict(sys.modules, doubles)
        stubs.start()
        self.addCleanup(stubs.stop)
        sys.modules.pop(name, None)
        self.main = importlib.import_module(name)

    async def test_default_off_creates_no_bridge_journal_task_or_environment_lookup(self):
        for cfg in ({}, {"enabled":False}, {"enabled":True,"simulation":True}):
            plugin=self.main.ArtZooPlugin(self.context,cfg)
            with patch.object(self.main,"os") as environment, patch.object(self.main,"Bridge") as bridge:
                await plugin.initialize()
                event=Event()
                await plugin.handle_group(event)
                await plugin.terminate()
                self.assertIsNone(plugin.runtime)
                self.assertIsNone(plugin.task)
                self.assertFalse(event.stopped)
                self.assertFalse(environment.mock_calls)
                bridge.assert_not_called()
        self.main.StarTools.get_data_dir.assert_not_called()
        self.wire.assert_not_awaited()

    async def test_entrypoint_uses_mock_bridge_receipts_and_shuts_down_its_own_database_only(self):
        plugin=self.main.ArtZooPlugin(self.context,self.cfg,simulation=self.fake)
        self.wire.return_value=response({"code":"BOOKED","reply":"已处理。"})
        await plugin.initialize()
        self.addAsyncCleanup(plugin.terminate)
        task, journal = plugin.task, plugin.runtime.journal
        self.assertIsNotNone(task)
        await plugin.initialize()
        self.assertIs(plugin.task,task)
        event=Event()
        await plugin.handle_group(event)
        self.assertTrue(event.stopped)
        self.api.post_group_message.assert_awaited_once()
        self.wire.assert_awaited_once()
        await plugin.terminate()
        self.assertTrue(task.done())
        self.assertIsNone(plugin.runtime)
        with self.assertRaises(sqlite3.ProgrammingError):
            journal.db.execute("SELECT 1")
        self.assertTrue(self.journal.can_claim(self.scope))

    async def test_mid_send_shutdown_leaves_durable_unknown_and_no_handler(self):
        plugin=self.main.ArtZooPlugin(self.context,self.cfg,simulation=self.fake)
        self.wire.return_value=response({"code":"BOOKED","reply":"已处理。"})
        started=asyncio.Event()

        async def sending(**kwargs):
            started.set()
            await asyncio.Future()

        self.api.post_group_message.side_effect=sending
        await plugin.initialize()
        self.addAsyncCleanup(plugin.terminate)
        waiting=asyncio.create_task(plugin.handle_group(Event()))
        await asyncio.wait_for(started.wait(),timeout=2)
        await plugin.terminate()
        await asyncio.gather(waiting,return_exceptions=True)
        self.assertFalse(plugin._handlers)
        with sqlite3.connect(self.root/"astra-mock"/"journal.sqlite3") as db:
            self.assertEqual(db.execute("SELECT state FROM attempts").fetchone()[0],"UNKNOWN")
        db.close()
        self.api.post_group_message.assert_awaited_once()

    async def test_unavailable_bridge_never_routes_handled_content_to_a_model_or_emits_private_logs(self):
        plugin=self.main.ArtZooPlugin(self.context,self.cfg,simulation=self.fake)
        await plugin.initialize()
        self.addAsyncCleanup(plugin.terminate)
        self.wire.side_effect=TimeoutError(self.key)
        event=Event()
        await plugin.handle_group(event)
        self.assertTrue(event.stopped)
        self.api.post_group_message.assert_not_awaited()
        self.main.logger.warning.assert_not_called()
        self.main.StarTools.get_data_dir.assert_called_once()

    async def test_legacy_configuration_or_missing_private_source_fails_closed_without_sensitive_logs(self):
        cfg={**self.cfg,"bridge_secret_env":"old_name"}
        plugin=self.main.ArtZooPlugin(self.context,cfg,simulation=self.fake)
        await plugin.initialize()
        self.assertIsNone(plugin.task)
        self.wire.assert_not_awaited()
        logs=str(self.main.logger.warning.call_args_list)
        for value in (self.key, "mock_app", "mock_bot", "mock_group"):
            self.assertFalse(value in logs)

    def test_sdk_version_class_and_source_lock_refuse_a_mock_provider_implementation(self):
        client=SimpleNamespace(api=SimpleNamespace(_http=object()))
        with patch.object(sdk,"version",return_value="1.2.2"):
            with self.assertRaisesRegex(sdk.Rejected,"unsupported_sdk_version"):
                sdk.SingleAttemptAPI(client)
        with patch.object(sdk,"version",return_value="1.2.1"):
            with self.assertRaisesRegex(sdk.Rejected,"unrecognized_sdk_http"):
                sdk.SingleAttemptAPI(client)
            client.api._http=sys.modules["botpy.http"].BotHttp()
            with self.assertRaisesRegex(sdk.Rejected,"unrecognized_sdk_request"):
                sdk.SingleAttemptAPI(client)

    def test_schema_and_example_are_disabled_consistent_and_do_not_contain_credentials(self):
        base=Path(__file__).resolve().parents[2]/"plugins"/"astrbot_plugin_artzoo"
        schema=json.loads((base/"_conf_schema.json").read_text(encoding="utf-8"))
        sample=json.loads((base/"config.example.json").read_text(encoding="utf-8"))
        self.assertEqual({key:field["default"] for key,field in schema.items()},sample)
        self.assertTrue(sample["simulation"])
        for key in ("enabled","allow_real_send","allow_passive_replies","allow_proactive_send",
                    "app_id","bot_id","platform_id","allow_groups","approved_test_groups",
                    "max_proactive_attempts","max_passive_attempts"):
            self.assertFalse(sample[key])
        self.assertFalse(any(key in sample for key in ("token", "secret", "bridge_key")))
