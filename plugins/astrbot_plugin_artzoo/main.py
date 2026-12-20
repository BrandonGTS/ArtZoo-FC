"""Astra QQ bridge. No configuration reads, timer, journal or network while disabled."""

import asyncio
import os
from pathlib import Path

from astrbot.api import logger
from astrbot.api.event import AstrMessageEvent, filter
from astrbot.api.star import Context, Star, StarTools, register

from .astra_bridge import Bridge, HttpsTransport, Rejected, milliseconds
from .astra_journal import Journal, private_directory
from .astra_runtime import Runtime
from .astra_settings import Settings, Simulation, signing_key


@register("astrbot_plugin_artzoo", "ArtZoo", "ArtZoo Astra 群绑定、报名与通知", "0.3.6")
class ArtZooPlugin(Star):
    def __init__(self, context: Context, config, *, simulation: Simulation | None = None):
        super().__init__(context)
        self.config = config
        self.simulation = simulation
        self.runtime = None
        self.task = None
        self._handlers = set()

    async def initialize(self):
        if self.runtime is not None or self.config.get("enabled") is not True:
            return
        fake = self.simulation
        if self.config.get("simulation", True) is not False and fake is None:
            return
        environment = fake.environment if fake is not None else os.environ
        if environment.get("ASTRA_QQ_MODE", "off") == "off":
            return
        journal = None
        try:
            settings = Settings(self.config, environment, mock=fake is not None)
            from botpy.message import GroupMessage

            if fake is not None:
                transport, clock, errors = fake.transport, fake.clock, ()
            else:
                from botpy.errors import AuthenticationFailedError, ForbiddenError

                transport, clock = HttpsTransport(settings.origin), milliseconds
                errors = (AuthenticationFailedError, ForbiddenError)
            root = Path(StarTools.get_data_dir("astrbot_plugin_artzoo")).absolute()
            directory = root / ("astra-mock" if settings.mock else "astra")
            private_directory(directory)
            bridge = Bridge(signing_key(settings, directory, environment), transport=transport, clock=clock)
            journal = Journal(directory / "journal.sqlite3", limits=settings.limits, clock=clock)
            self.runtime = Runtime(settings, self.context, bridge, journal, native_type=GroupMessage,
                                   simulation=fake, permission_errors=errors)
            self.task = asyncio.create_task(self._poll(self.runtime))
        except Exception:
            self.runtime = None
            if journal is not None:
                journal.close()
            logger.warning("[ArtZoo] 机器人桥未启动，请检查配置、账本权限和平台依赖。")

    async def _poll(self, runtime):
        while self.runtime is runtime:
            if await runtime.poll_once():
                logger.warning("[ArtZoo] 本轮有群未完成同步。")
            await asyncio.sleep(runtime.settings.poll_seconds)

    @filter.event_message_type(filter.EventMessageType.GROUP_MESSAGE, priority=100)
    async def handle_group(self, event: AstrMessageEvent):
        runtime = self.runtime
        if runtime is None:
            return
        try:
            # Stop matching events before scheduling any asynchronous operation.
            command = runtime.accept(event)
            if command is None:
                return
            task = asyncio.create_task(runtime.execute(command))
            self._handlers.add(task)
            try:
                await task
            finally:
                self._handlers.discard(task)
        except Rejected:
            return
        except Exception:
            logger.warning("[ArtZoo] 机器人操作未完成。")

    async def terminate(self):
        runtime, self.runtime = self.runtime, None
        jobs = list(self._handlers)
        if self.task is not None:
            jobs.append(self.task)
            self.task = None
        for job in jobs:
            job.cancel()
        if jobs:
            await asyncio.gather(*jobs, return_exceptions=True)
        if runtime is not None:
            runtime.journal.close()
