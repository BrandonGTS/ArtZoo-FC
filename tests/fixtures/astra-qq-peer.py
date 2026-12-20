"""Wire-level companion for qq-python.pg.test.mjs. All traffic uses one private pipe."""
import asyncio
from base64 import b64encode
import json
import os
from pathlib import Path
import sys
from tempfile import TemporaryDirectory
from types import SimpleNamespace
from uuid import uuid4

from plugins.astrbot_plugin_artzoo.astra_bridge import Bridge
from plugins.astrbot_plugin_artzoo.astra_journal import Journal
from plugins.astrbot_plugin_artzoo.astra_runtime import Runtime
from plugins.astrbot_plugin_artzoo.astra_settings import Settings, Simulation


def no_network(event, args):
    if event in ("socket.connect", "socket.getaddrinfo", "socket.sendto"):
        raise RuntimeError("network disabled")


class Native:
    pass


class Event:
    def __init__(self, text, group, bot, member, quote=None):
        self.stopped = False
        self.text = text
        native = Native()
        self.message_obj = SimpleNamespace(raw_message=native)
        native.raw_data = {
            "t": "GROUP_AT_MESSAGE_CREATE", "group_openid": group,
            "author": {"member_openid": member}, "id": str(uuid4()),
            "content": "<@!" + bot + "> " + text,
        }
        if quote:
            native.raw_data["message_reference"] = {"message_id": quote, "group_openid": group}

    def get_message_str(self):
        return self.text

    def get_platform_id(self):
        return "mock_local"

    def stop_event(self):
        self.stopped = True


async def exercise(stream, root):
    def send(value):
        stream.write((json.dumps(value) + "\n").encode())

    values = json.loads(stream.readline())
    group, app, bot, member = (values[k] for k in ("group", "app", "bot", "member"))
    clock = lambda: values["now"]
    env = {"ARTZOO_DEPLOYMENT_ENV": "local", "ASTRA_QQ_MODE": "mock"}
    settings = Settings({
        "enabled": True, "simulation": True, "platform_id": "mock_local",
        "app_id": app, "bot_id": bot, "allow_groups": [group],
        "allow_passive_replies": True, "allow_proactive_send": True,
    }, env, mock=True)
    metadata = SimpleNamespace(id="mock_local", name="qq_official")
    adapter = SimpleNamespace(appid=app, meta=lambda: metadata,
                              client=SimpleNamespace(robot=SimpleNamespace(id=bot)))
    context = SimpleNamespace(get_platform_inst=lambda _: adapter)
    counts = {"notices": 0, "replies": 0, "acks": 0}
    receipt = "mock_" + uuid4().hex

    async def post_group_message(**params):
        assert params["group_openid"] == group
        assert values["command"][3:] not in params["content"]
        if params["msg_id"] is None:
            counts["notices"] += 1
            if values["loss"] == "send":
                raise TimeoutError()
            return {"id": receipt}
        counts["replies"] += 1
        return {"id": "mock_" + uuid4().hex}

    async def exchange(path, headers, body):
        ack = path.endswith("/ack")
        if ack:
            counts["acks"] += 1
            if counts["acks"] == 1 and values["loss"] == "request":
                raise TimeoutError()
        send({"path": path, "headers": headers, "body": b64encode(body).decode()})
        response = json.loads(stream.readline())
        if ack and counts["acks"] == 1 and values["loss"] == "response":
            raise TimeoutError()
        return response["status"], response["body"].encode()

    fake = Simulation(exchange, SimpleNamespace(post_group_message=post_group_message), env, clock)
    binding = Event(values["command"], group, bot, member)
    for cycle in range(2):
        journal = Journal(root / "journal.sqlite3", clock=clock, limits=settings.limits)
        try:
            bridge = Bridge(values["key"], transport=exchange, clock=clock)
            runtime = Runtime(settings, context, bridge, journal, simulation=fake, native_type=Native)
            if cycle == 0:
                assert await runtime.handle(binding) and binding.stopped
            assert await runtime.poll_once() == 0
            if cycle:
                assert await runtime.handle(binding)
                assert await runtime.poll_once() == 0
                if values["loss"] != "send":
                    signup = Event("报名 H 白魔", group, bot, member, receipt)
                    assert await runtime.handle(signup) and signup.stopped
                    assert await runtime.handle(signup)
        finally:
            journal.close()
    send({"counts": counts})


sys.addaudithook(no_network)
with os.fdopen(3, "r+b", buffering=0) as channel, TemporaryDirectory() as directory:
    asyncio.run(exercise(channel, Path(directory).resolve()))
