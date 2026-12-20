"""Native group-message doubles. No AstrBot or QQ dependency is imported."""
from types import SimpleNamespace
import secrets

from test_astra_bridge import Offline, response
from plugins.astrbot_plugin_artzoo.astra_commands import receive, Rejected


class NativeGroup:
    def __init__(self, text):
        self.raw_data = {
            "t": "GROUP_AT_MESSAGE_CREATE", "group_openid": "mock_group", "id": "mock_event",
            "author": {"member_openid": "mock_member"}, "content": "<@!mock_bot> " + text,
        }


class Event:
    def __init__(self, text="报名 82345670 H1 白魔"):
        self.text = text
        self.platform = "mock_platform"
        self.stopped = False
        self.message_obj = SimpleNamespace(raw_message=NativeGroup(text))

    @property
    def raw(self):
        return self.message_obj.raw_message.raw_data

    def get_message_str(self):
        return self.text

    def get_platform_id(self):
        return self.platform

    def stop_event(self):
        self.stopped = True


class CommandTests(Offline):
    def parse(self, event):
        return receive(event, platform_id="mock_platform", scopes={"mock_group": self.scope},
                       native_type=NativeGroup, simulation=True)

    async def test_only_self_mention_is_removed_and_verified_native_quote_is_forwarded(self):
        event = Event("报名 A队 H1 白魔")
        event.raw["content"] = '<qqbot-at-user id="mock_self"/>  报名　A队 H1 白魔 '
        event.message_obj.raw_message.mentions = [SimpleNamespace(is_you=True, id="mock_self")]
        event.raw["message_reference"] = {"message_id": "mock_sent", "group_openid": "mock_group"}
        command = self.parse(event)
        self.assertTrue(event.stopped)
        self.wire.return_value = response({"code": "BOOKED", "reply": None})
        await command.submit(self.bridge)
        self.assertEqual(self.body()["text"], event.text)
        self.assertEqual(self.body()["replyTo"], "mock_sent")
        self.assertEqual(self.body()["memberOpenId"], "mock_member")

    async def test_raw_binding_code_reaches_only_the_signed_post(self):
        event = Event("绑定 " + secrets.token_urlsafe(32))
        command = self.parse(event)
        self.assertTrue(event.stopped)
        self.assertFalse(event.text in repr(command))
        self.wire.return_value = response({"code": "BOUND", "reply": None})
        await command.submit(self.bridge)
        self.assertTrue(self.body()["text"] == event.text)
        self.assertNotIn("replyTo", self.body())

    async def test_regular_conversation_and_out_of_scope_native_events_are_not_intercepted(self):
        for text in ("你好", "绑定群", "报名时间是什么", "换职业", "退出", "取消报名"):
            event = Event(text)
            self.assertIsNone(self.parse(event))
            self.assertFalse(event.stopped)
        for patch in ({"group_openid": "mock_other"}, {"t": "C2C_MESSAGE_CREATE"},
                      {"t": "GROUP_MESSAGE_CREATE", "content": "报名 82345670 H1 白魔"},
                      {"t": "GROUP_MESSAGE_CREATE", "content": "<@mock_other> 报名 82345670 H1 白魔"}):
            event = Event()
            event.raw.update(patch)
            self.assertIsNone(self.parse(event))
            self.assertFalse(event.stopped)
        event = Event()
        event.platform = "other"
        self.assertIsNone(self.parse(event))
        event.platform = "mock_platform"
        event.message_obj.raw_message = SimpleNamespace(raw_data=event.raw)
        self.assertIsNone(self.parse(event))
        self.assertFalse(event.stopped)
        self.wire.assert_not_awaited()

    async def test_forged_commands_cannot_fall_through_or_guess_a_reference(self):
        for patch in (
            {"author": {"user_openid": "mock_user"}}, {"author": {"member_openid": "bad"}},
            {"author": {"member_openid": "not_simulated"}}, {"guild_id": "mock_guild"},
            {"content": "报名 22222222 MT 骑士"}, {"content": "<@mock_else> 报名 82345670 H1 白魔"},
            {"message_scene": {"ext": ["ref_msg_idx=wrong"]}},
            {"message_reference": {"message_id": "mock_sent", "group_openid": "mock_else"}},
            {"message_reference": {"message_id": "mock_event"}},
            {"message_reference": {"message_id": "bad/index"}},
            {"id": "e"*161}, {"content": "a" * 2049}
        ):
            event = Event()
            event.raw.update(patch)
            with self.assertRaises(Rejected):
                self.parse(event)
            self.assertTrue(event.stopped)
        self.wire.assert_not_awaited()

    async def test_incomplete_binding_is_stopped_without_exposing_it_to_a_model_or_site(self):
        event = Event("绑定 " + secrets.token_urlsafe(8))
        with self.assertRaises(Rejected):
            await self.parse(event).submit(self.bridge)
        self.assertTrue(event.stopped)
        self.wire.assert_not_awaited()

    async def test_native_self_alias_is_event_local_and_keeps_the_configured_scope(self):
        event = Event("报名 82345670 H1 白魔")
        content = '<qqbot-at-user id="mock_alias"/>\t报名\u300082345670\u00a0H1\n白魔'
        event.raw["content"] = content
        event.message_obj.raw_message.mentions = [SimpleNamespace(is_you=True, id="mock_alias")]
        self.wire.return_value = response({"code": "BOOKED", "reply": None})
        command = self.parse(event)
        self.assertTrue(event.stopped)
        await command.submit(self.bridge)
        body = self.body()
        self.assertEqual(body["text"], event.text)
        for key, value in self.scope.wire().items():
            self.assertEqual(body[key], value)
        for markers in ([], [SimpleNamespace(is_you=1, id="mock_alias")],
                        [SimpleNamespace(is_you=True, id="mock_other")]):
            next_event = Event(event.text)
            next_event.raw["content"] = content
            next_event.message_obj.raw_message.mentions = markers
            with self.assertRaises(Rejected):
                self.parse(next_event)
            self.assertTrue(next_event.stopped)
        self.assertEqual(self.wire.await_count, 1)

    def test_missing_or_nested_native_ids_cannot_be_replaced_by_legacy_indices(self):
        for fields in (
            {"id": None, "message_scene": {"ext": ["msg_idx=mock_index"]}},
            {"id": 123}, {"author": {"id": "mock_member"}},
            {"author": {"member_openid": False}},
            {"message_reference": {"id": "mock_indirect"}},
            {"message_reference": {"message_id": "mock_quote", "message_reference": {}}},
            {"message_reference": {"message_id": "mock_quote", "channel_id": "mock_channel"}},
        ):
            event = Event()
            event.raw.update(fields)
            with self.assertRaises(Rejected):
                self.parse(event)
            self.assertTrue(event.stopped)
        self.wire.assert_not_called()
