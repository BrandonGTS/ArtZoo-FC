"""Explicit policy gates for a disabled-by-default bridge and isolated simulation."""
from __future__ import annotations

import os
import re
from dataclasses import dataclass
from pathlib import Path

from .astra_bridge import HttpsTransport, Rejected, Scope, Transport, identity, milliseconds
from .astra_journal import Limits, private_fd
from .sdk import SingleAttemptAPI


@dataclass(frozen=True, slots=True, repr=False)
class Simulation:
    """Only a local harness supplies these doubles. AstrBot config cannot enable them."""
    transport: Transport
    api: object
    environment: dict[str, str]
    clock: object = milliseconds

    def __post_init__(self):
        if (not callable(self.transport) or isinstance(self.transport, HttpsTransport)
                or isinstance(getattr(self.transport, "__self__", None), HttpsTransport)
                or type(self.api).__module__.split(".", 1)[0] in ("botpy", "astrbot")
                or isinstance(self.api, SingleAttemptAPI) or not callable(self.clock)
                or not callable(getattr(self.api, "post_group_message", None))
                or self.environment.get("ASTRA_QQ_MODE") != "mock"
                or self.environment.get("ARTZOO_DEPLOYMENT_ENV") != "local"):
            raise Rejected("invalid_simulation")


def _toggle(raw, field, default=False):
    value = raw.get(field, default)
    if type(value) is not bool:
        raise Rejected("invalid_switch")
    return value


def _limit(raw, field, low, high):
    value = raw.get(field, high)
    if type(value) is not int or not low <= value <= high:
        raise Rejected("invalid_limit")
    return value


def _groups(raw, field):
    groups = raw.get(field, [])
    if type(groups) is not list or len(groups) > 20:
        raise Rejected("invalid_allowlist")
    result = {identity(group) for group in groups}
    if len(result) != len(groups):
        raise Rejected("duplicate_group")
    return result


class Settings:
    def __init__(self, raw, environment, *, mock: bool):
        mode = environment.get("ASTRA_QQ_MODE", "off")
        if not _toggle(raw, "enabled") or mode != ("mock" if mock else "official"):
            raise Rejected("mode_disabled")
        if (_toggle(raw, "simulation", True) != mock
                or (environment.get("ARTZOO_DEPLOYMENT_ENV") == "local") != mock):
            raise Rejected("mode_mismatch")
        if any(_toggle(raw, field) for field in ("diagnostic_mode", "allow_loopback_http",
                                                "management_enabled", "managed_groups_enabled")):
            raise Rejected("unsupported_legacy_config")
        self.mock = mock
        self.platform_id = identity(raw.get("platform_id"), short=True)
        self.app_id = identity(raw.get("app_id"), short=True)
        self.bot_id = identity(raw.get("bot_id"), short=True)
        if (environment.get("ASTRA_QQ_APP_ID", self.app_id) != self.app_id
                or environment.get("ASTRA_QQ_BOT_ID", self.bot_id) != self.bot_id):
            raise Rejected("configured_identity_mismatch")
        allowed = _groups(raw, "allow_groups")
        approved = _groups(raw, "approved_test_groups")
        if not allowed or not approved.issubset(allowed):
            raise Rejected("invalid_approved_scope")
        self.scopes = {group: Scope(self.app_id, self.bot_id, group) for group in sorted(allowed)}
        real = _toggle(raw, "allow_real_send")
        policy = raw.get("operation_mode", "test_batch")
        if policy not in ("production", "test_batch"):
            raise Rejected("invalid_policy")
        production = policy == "production"
        if mock:
            if (real or production or not all(name.startswith("mock_") for name in
                                              (self.app_id, self.bot_id, *allowed))):
                raise Rejected("unsafe_simulation")
        elif not real or len(allowed) != 1 or approved != allowed:
            raise Rejected("unapproved_scope")

        self.passive = _toggle(raw, "allow_passive_replies")
        self.proactive = _toggle(raw, "allow_proactive_send")
        self.poll_seconds = raw.get("poll_seconds", 30)
        if type(self.poll_seconds) is not int or not (10 if production else 30) <= self.poll_seconds <= 3600:
            raise Rejected("invalid_poll_seconds")
        self.origin = raw.get("bridge_origin")
        self.from_file = _toggle(raw, "bridge_secret_from_data_file")
        if mock and self.from_file:
            raise Rejected("simulation_cannot_read_credentials")
        if raw.get("bridge_secret_env", "ASTRA_QQ_BRIDGE_KEY") != "ASTRA_QQ_BRIDGE_KEY":
            raise Rejected("invalid_secret_source")
        minute = _limit(raw, "per_minute", 1, 3)
        day = _limit(raw, "per_day", 1, 100)
        group = _limit(raw, "group_per_minute", 1, 10)
        passive = _limit(raw, "passive_per_user_minute", 1, 3)
        batch = not mock and not production
        active_budget = raw.get("max_proactive_attempts", 0)
        reply_budget = raw.get("max_passive_attempts", 0)
        if (type(active_budget) is not int or not 0 <= active_budget <= 7
                or type(reply_budget) is not int or not 0 <= reply_budget <= 11):
            raise Rejected("invalid_direction_budget")
        self.limits = Limits(
            proactive_minute=minute, proactive_day=day, passive_minute=group, member_minute=passive,
            shared_minute=min(minute, group) if batch else (group if production else None),
            shared_day=day if batch else None,
            proactive_total=active_budget if batch else None,
            passive_total=reply_budget if batch else None,
            pause_on_unknown=not mock,
        )


def signing_key(settings: Settings, directory: Path, environment) -> str:
    if settings.from_file:
        with os.fdopen(private_fd(directory / "bridge.key"), "rb") as stream:
            raw = stream.read(65)
        if not re.fullmatch(rb"[a-f0-9]{64}", raw):
            raise Rejected("invalid_key_file")
        return raw.decode("ascii")
    key = environment.get("ASTRA_QQ_BRIDGE_KEY")
    if type(key) is not str or not re.fullmatch(r"[a-f0-9]{64}", key):
        raise Rejected("invalid_key")
    return key
