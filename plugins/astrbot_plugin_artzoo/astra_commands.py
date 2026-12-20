"""Only verified, native group messages are eligible for the Astra command bridge."""
from __future__ import annotations

from dataclasses import dataclass
import re

from .astra_bridge import Bridge, Rejected, Scope, identity, message_id


@dataclass(frozen=True, slots=True, repr=False)
class Command:
    scope: Scope
    event_id: str
    member_open_id: str
    text: str
    reply_to: str | None

    async def submit(self, bridge: Bridge) -> dict:
        return await bridge.command(self.scope, self.event_id, self.member_open_id, self.text, self.reply_to)


def _canonical(text):
    if type(text) is not str:
        return ""
    return " ".join(text.split())


def _command(text):
    return text.partition(" ")[0] in ("绑定", "报名")


def _quote(raw, event_id):
    # Only the exact id that the provider returned on send can be looked up.
    # A message index, recent event or a quote chain cannot stand in for it.
    reference = raw.get("message_reference")
    scene = raw.get("message_scene")
    if scene is not None:
        ext = scene.get("ext", []) if type(scene) is dict else None
        if type(ext) is not list or len(ext) > 64 or any(type(item) is not str for item in ext):
            raise Rejected("invalid_scene")
        if reference is None and any(item.partition("=")[0] == "ref_msg_idx" for item in ext):
            raise Rejected("unverified_quote")
    if reference is None:
        return None
    if (type(reference) is not dict or "message_reference" in reference
            or any(key in reference for key in ("guild_id", "channel_id", "user_openid"))
            or reference.get("group_openid", raw["group_openid"]) != raw["group_openid"]):
        raise Rejected("invalid_quote")
    result = message_id(reference.get("message_id"))
    if result == event_id:
        raise Rejected("invalid_quote")
    return result


_MARK = re.compile(r'(?:<@!?([A-Za-z0-9_-]{1,128})>|<qqbot-at-user\s+id="([A-Za-z0-9_-]{1,128})"\s*/>)')


def _own_content(native, scope, raw):
    content = raw.get("content")
    if type(content) is not str or len(content) > 2048:
        raise Rejected("invalid_content")
    own = {scope.app_id, scope.bot_id}
    mentions = getattr(native, "mentions", None) or []
    if not isinstance(mentions, (tuple, list)) or len(mentions) > 20:
        raise Rejected("invalid_mentions")
    addressed = raw.get("t") == "GROUP_AT_MESSAGE_CREATE"
    for mention in mentions:
        if getattr(mention, "is_you", None) is True:
            own.add(identity(getattr(mention, "id", None), short=True))
            addressed = True

    def replace(marker):
        nonlocal addressed
        if (marker[1] or marker[2]) not in own:
            raise Rejected("unexpected_mention")
        addressed = True
        return " "

    text = _canonical(_MARK.sub(replace, content))
    if not addressed:
        return None
    if any(char in text for char in "<>@"):
        raise Rejected("invalid_content")
    return text


def receive(event, *, platform_id: str, scopes: dict[str, Scope], native_type: type,
            simulation: bool) -> Command | None:
    """Synchronous: stop supported commands before any I/O or fall-through to a model."""
    if event.get_platform_id() != platform_id:
        return None
    native = getattr(getattr(event, "message_obj", None), "raw_message", None)
    if type(native) is not native_type:
        return None
    raw = getattr(native, "raw_data", None)
    if type(raw) is not dict or raw.get("t") not in (None, "GROUP_AT_MESSAGE_CREATE", "GROUP_MESSAGE_CREATE"):
        return None
    group = raw.get("group_openid")
    scope = scopes.get(group) if type(group) is str else None
    if scope is None or scope.group_open_id != group:
        return None
    normalized = _canonical(event.get_message_str())
    try:
        text = _own_content(native, scope, raw)
    except Rejected:
        if raw.get("t") == "GROUP_AT_MESSAGE_CREATE" and _command(normalized):
            event.stop_event()
            raise
        return None
    if text is None or (not _command(normalized) and not _command(text)):
        return None
    event.stop_event()
    if text != normalized or len(text) > 512:
        raise Rejected("command_mismatch")
    if any(key in raw for key in ("user_openid", "guild_id", "channel_id")):
        raise Rejected("not_native_group")
    author = raw.get("author")
    if type(author) is not dict or "user_openid" in author or author.get("bot"):
        raise Rejected("not_group_member")
    member = identity(author.get("member_openid"))
    if simulation and not member.startswith("mock_"):
        raise Rejected("simulation_requires_mock_member")
    event_id = message_id(raw.get("id"))
    return Command(scope, event_id, member, text, _quote(raw, event_id))
