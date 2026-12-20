"""Narrow adapter around the existing authenticated AstrBot QQ platform."""
from __future__ import annotations

import asyncio

from .astra_bridge import Bridge, Rejected, Scope, identity
from .astra_commands import Command, receive
from .astra_journal import Journal
from .astra_sender import Sender
from .astra_settings import Settings, Simulation
from .sdk import SingleAttemptAPI


def _sdk_id(value):
    # qq-botpy can expose numeric AppID/robot IDs as positive unsigned integers.
    if type(value) is int and 0 < value < 2**64:
        return str(value)
    return identity(value, short=True)


class Runtime:
    def __init__(self, settings: Settings, context, bridge: Bridge, journal: Journal, *,
                 native_type: type, simulation: Simulation | None = None, permission_errors=()):
        if settings.mock != (simulation is not None):
            raise Rejected("missing_simulation")
        self.settings, self.context = settings, context
        self.bridge, self.journal = bridge, journal
        self.native_type, self.simulation = native_type, simulation
        self.sender = Sender(bridge, journal, self._provider, permission_errors=permission_errors)

    def _client(self):
        settings = self.settings
        adapter = self.context.get_platform_inst(settings.platform_id)
        if adapter is None:
            raise Rejected("adapter_unavailable")
        metadata = adapter.meta()
        if (metadata.name != "qq_official" or metadata.id != settings.platform_id
                or _sdk_id(adapter.appid) != settings.app_id
                or _sdk_id(adapter.client.robot.id) != settings.bot_id):
            raise Rejected("adapter_mismatch")
        return adapter.client

    def _provider(self, scope: Scope):
        if self.settings.scopes.get(scope.group_open_id) != scope:
            raise Rejected("unapproved_scope")
        client = self._client()
        if self.simulation is not None:
            return self.simulation.api
        return SingleAttemptAPI(client)

    def accept(self, event) -> Command | None:
        return receive(event, platform_id=self.settings.platform_id, scopes=self.settings.scopes,
                       native_type=self.native_type, simulation=self.settings.mock)

    async def execute(self, command: Command):
        if self.settings.scopes.get(command.scope.group_open_id) != command.scope:
            raise Rejected("unapproved_scope")
        self._client()
        result = await command.submit(self.bridge)
        if result["reply"] and self.settings.passive:
            await self.sender.reply(command, result["reply"])
        return result["code"]

    async def handle(self, event):
        command = self.accept(event)
        if command is None:
            return False
        await self.execute(command)
        return True

    async def _poll_group(self, scope: Scope):
        try:
            await self.sender.poll(scope, notify=self.settings.proactive)
            return 0
        except Exception:
            return 1

    async def poll_once(self):
        # A slow claim or ACK must not hold up another group's expiring reminders.
        return sum(await asyncio.gather(*(self._poll_group(scope)
                                          for scope in self.settings.scopes.values())))
