"""Signed Astra wire protocol. No implicit transport, environment access or logging."""
from __future__ import annotations

import asyncio
import hashlib
import hmac
import http.client
import json
import re
import secrets
import time
import unicodedata
from collections.abc import Awaitable, Callable
from dataclasses import dataclass
from urllib.parse import urlsplit
from uuid import UUID

PREFIX = "/api/astra-qq/"
ROUTES = frozenset(PREFIX + route for route in (
    "commands", "deliveries/claim", "deliveries/begin", "deliveries/ack"
))
MAX_RESPONSE = 65536
Transport = Callable[[str, dict[str, str], bytes], Awaitable[tuple[int, bytes]]]


class Rejected(ValueError):
    """Only fixed diagnostic labels cross the boundary."""


class BridgeError(Rejected):
    def __init__(self, status: int = 0, *, confirmed=False):
        self.status, self.confirmed = status, confirmed
        super().__init__("bridge_request_failed")


def milliseconds() -> int:
    return time.time_ns() // 1_000_000


def identity(value, *, short=False) -> str:
    pattern = r"[A-Za-z0-9_-]{1,128}" if short else r"[A-Za-z0-9_-]{5,128}"
    if type(value) is not str or not re.fullmatch(pattern, value):
        raise Rejected("invalid_identity")
    return value


def message_id(value) -> str:
    if type(value) is not str or not re.fullmatch(r"[A-Za-z0-9._:-]{1,160}", value):
        raise Rejected("invalid_message_id")
    return value


def uuid_text(value) -> str:
    if type(value) is str and len(value) == 36:
        try:
            parsed = UUID(value)
            if parsed.version and str(parsed) == value:
                return value
        except ValueError:
            pass
    raise Rejected("invalid_uuid")


def positive(value) -> int:
    if type(value) is not int or not 0 < value <= 2**53 - 1:
        raise Rejected("invalid_positive_integer")
    return value


def sanitize_qq_text(text: str) -> str:
    if type(text) is not str or len(text) > 1800:
        raise Rejected("invalid_outgoing_text")
    visible = "".join(c for c in text if c == "\n" or not unicodedata.category(c).startswith("C"))
    if not visible.strip():
        raise Rejected("invalid_outgoing_text")
    return visible.translate(str.maketrans("<>@", "＜＞＠"))


@dataclass(frozen=True, slots=True, repr=False)
class Scope:
    app_id: str
    bot_id: str
    group_open_id: str

    def __post_init__(self):
        identity(self.app_id, short=True)
        identity(self.bot_id, short=True)
        identity(self.group_open_id)
        if self.bot_id == "qq_official":
            raise Rejected("placeholder_bot_identity")

    def wire(self) -> dict[str, str]:
        return {"appId": self.app_id, "botId": self.bot_id, "groupOpenId": self.group_open_id}


class HttpsTransport:
    """A fresh TLS connection to a configured origin. No proxy, redirects or automatic retry."""

    def __init__(self, origin: str):
        if (type(origin) is not str or len(origin) > 512 or not origin.isascii()
                or not re.fullmatch(r"https://[A-Za-z0-9.\[\]:-]+/?", origin)):
            raise Rejected("invalid_origin")
        try:
            parts = urlsplit(origin)
            host, port = parts.hostname, parts.port
        except ValueError:
            raise Rejected("invalid_origin") from None
        if not host or port == 0 or parts.netloc.endswith(":"):
            raise Rejected("invalid_origin")
        self.host, self.port = host, port

    def _post(self, path, headers, body):
        connection = http.client.HTTPSConnection(self.host, self.port, timeout=8)
        try:
            connection.request("POST", path, body=body, headers=headers)
            response = connection.getresponse()
            if response.status not in (200, 400, 403, 404, 409, 429):
                return response.status, b""
            if response.getheader("Content-Type", "").split(";", 1)[0].strip().lower() != "application/json":
                return response.status, b""
            return response.status, response.read(MAX_RESPONSE + 1)
        finally:
            connection.close()

    async def __call__(self, path, headers, body):
        if path not in ROUTES:
            raise Rejected("invalid_route")
        return await asyncio.to_thread(self._post, path, headers, body)


def _object(pairs):
    result = dict(pairs)
    if len(result) != len(pairs):
        raise BridgeError()
    return result


def _invalid_number(_):
    raise BridgeError()


def _shape(value, *keys):
    if type(value) is not dict or set(value) != set(keys):
        raise BridgeError()
    return value


def _denial(status, raw):
    # A gateway status alone is not proof that Astra refused a begin or closed an ACK.
    codes = {400: "VALIDATION_ERROR", 403: "FORBIDDEN", 404: "NOT_FOUND",
             409: "CONFLICT", 429: "RATE_LIMITED"}
    if status not in codes or type(raw) is not bytes or len(raw) > MAX_RESPONSE:
        return False
    try:
        obj = json.loads(raw.decode("utf-8"), object_pairs_hook=_object, parse_constant=_invalid_number)
        return (type(obj) is dict and obj.get("ok") is False and type(obj.get("error")) is dict
                and obj["error"].get("code") == codes[status]
                and type(obj["error"].get("message")) is str)
    except (ValueError, RecursionError):
        return False


def _ticket(client_id, item_id, fence):
    return {"clientId": uuid_text(client_id), "id": uuid_text(item_id), "fence": positive(fence)}


class Bridge:
    def __init__(self, key_hex: str, *, transport: Transport, clock=milliseconds):
        if type(key_hex) is not str or not re.fullmatch(r"[A-Fa-f0-9]{64}", key_hex):
            raise Rejected("invalid_bridge_key")
        if not callable(transport) or not callable(clock):
            raise Rejected("missing_transport")
        self._key = bytes.fromhex(key_hex)
        self._transport = transport
        self._clock = clock

    async def _post(self, route: str, scope: Scope, fields: dict) -> dict:
        path = PREFIX + route
        if path not in ROUTES or type(scope) is not Scope or fields.keys() & scope.wire().keys():
            raise Rejected("invalid_route")
        timestamp = str(positive(self._clock()) // 1000)
        if len(timestamp) != 10:
            raise Rejected("invalid_clock")
        nonce = secrets.token_hex(16)
        try:
            body = json.dumps({**scope.wire(), **fields}, sort_keys=True, ensure_ascii=False,
                              separators=(",", ":"), allow_nan=False).encode("utf-8")
            material = "\n".join((timestamp, nonce, "POST", path, hashlib.sha256(body).hexdigest()))
            headers = {
                "Content-Type": "application/json",
                "X-Astra-Time": timestamp,
                "X-Astra-Nonce": nonce,
                "X-Astra-Signature": hmac.digest(self._key, material.encode("ascii"), "sha256").hex(),
            }
            async with asyncio.timeout(12):
                status, raw = await self._transport(path, headers, body)
            if type(status) is not int or not 100 <= status <= 599:
                raise BridgeError()
            if status != 200:
                raise BridgeError(status, confirmed=_denial(status, raw))
            if type(raw) is not bytes or len(raw) > MAX_RESPONSE:
                raise BridgeError()
            envelope = json.loads(raw.decode("utf-8"), object_pairs_hook=_object,
                                  parse_constant=_invalid_number)
            _shape(envelope, "ok", "data")
            if envelope["ok"] is not True or type(envelope["data"]) is not dict:
                raise BridgeError()
            return envelope["data"]
        except BridgeError:
            raise
        except Exception:
            # Do not attach transport exceptions, response bodies or credentials.
            raise BridgeError() from None

    async def command(self, scope: Scope, event_id: str, member_open_id: str,
                      text: str, reply_to: str | None = None) -> dict:
        fields = {"eventId": message_id(event_id), "memberOpenId": identity(member_open_id)}
        if type(text) is not str or len(text) > 512:
            raise Rejected("invalid_command")
        binding = re.fullmatch(r"绑定 [A-Za-z0-9_-]{43}", text)
        if binding:
            if reply_to is not None:
                raise Rejected("unexpected_reference")
            codes = ("BOUND", "BIND_REJECTED")
        else:
            if (not re.fullmatch(r"报名(?: [^ <@>]+)*", text)
                    or any(unicodedata.category(c).startswith("C") for c in text)):
                raise Rejected("invalid_command")
            if reply_to is not None:
                fields["replyTo"] = message_id(reply_to)
            codes = ("BOOKED", "BOOK_REJECTED")
        result = await self._post("commands", scope, {**fields, "text": text})
        _shape(result, "code", "reply")
        if result["code"] not in codes:
            raise BridgeError()
        reply = result["reply"]
        if reply is not None:
            reply = sanitize_qq_text(reply)
            if (binding and text[3:] in reply) or any(
                len(token) >= 5 and token in reply for token in
                (event_id, member_open_id, scope.group_open_id, scope.bot_id, scope.app_id)
            ):
                raise BridgeError()
        return {"code": result["code"], "reply": reply}

    async def claim(self, scope: Scope, client_id: str) -> dict | None:
        data = await self._post("deliveries/claim", scope, {"clientId": uuid_text(client_id)})
        item = _shape(data, "item")["item"]
        if item is not None:
            _shape(item, "id", "fence", "leaseUntil")
            uuid_text(item["id"])
            positive(item["fence"])
            positive(item["leaseUntil"])
        return item

    async def begin(self, scope: Scope, client_id: str, item_id: str, fence: int) -> dict:
        data = await self._post("deliveries/begin", scope, _ticket(client_id, item_id, fence))
        _shape(data, "id", "fence", "leaseUntil", "text")
        if data["id"] != item_id or positive(data["fence"]) != fence:
            raise BridgeError()
        positive(data["leaseUntil"])
        return {**data, "text": sanitize_qq_text(data["text"])}

    async def ack(self, scope: Scope, client_id: str, item_id: str, fence: int,
                  outcome: str, receipt: str | None = None) -> dict:
        fields = _ticket(client_id, item_id, fence)
        if outcome not in ("SENT", "UNKNOWN", "FAILED") or (outcome == "SENT") != (receipt is not None):
            raise Rejected("invalid_outcome")
        if receipt is not None:
            fields["messageId"] = message_id(receipt)
        data = await self._post("deliveries/ack", scope, {**fields, "outcome": outcome})
        _shape(data, "id", "outcome")
        if data["id"] != item_id or data["outcome"] != outcome:
            raise BridgeError()
        return data
