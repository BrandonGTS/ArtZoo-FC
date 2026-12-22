"""Astra's private, append-preserving send journal. No raw events, command text or inbound IDs."""
from __future__ import annotations

import hashlib
import os
import sqlite3
import stat
from contextlib import contextmanager
from dataclasses import dataclass
from pathlib import Path
from uuid import uuid4

from .astra_bridge import Rejected, Scope, identity, message_id, milliseconds, positive, uuid_text

MINUTE = 60_000
DAY = 24 * 60 * MINUTE


def private_directory(directory: Path) -> None:
    if not directory.is_absolute() or directory.resolve() != directory:
        raise Rejected("unsafe_storage")
    directory.mkdir(mode=0o700, exist_ok=True)
    info = directory.lstat()
    if (not stat.S_ISDIR(info.st_mode) or info.st_uid != os.geteuid()
            or stat.S_IMODE(info.st_mode) != 0o700):
        raise Rejected("unsafe_storage")


def private_fd(path: Path, *, create=False) -> int:
    flags = os.O_NOFOLLOW | os.O_NONBLOCK | (os.O_RDWR | os.O_CREAT if create else os.O_RDONLY)
    try:
        fd = os.open(path, flags, 0o600)
    except OSError:
        raise Rejected("unsafe_file") from None
    try:
        info = os.fstat(fd)
        if (not stat.S_ISREG(info.st_mode) or info.st_uid != os.geteuid() or info.st_nlink != 1
                or stat.S_IMODE(info.st_mode) not in ((0o600,) if create else (0o400, 0o600))):
            raise Rejected("unsafe_file")
        return fd
    except BaseException:
        os.close(fd)
        raise


def fingerprint(*fields: str) -> str:
    return hashlib.sha256("\0".join(fields).encode("ascii")).hexdigest()


def channel(scope: Scope) -> str:
    return fingerprint(scope.app_id, scope.bot_id, scope.group_open_id)


@dataclass(frozen=True, slots=True)
class Limits:
    proactive_minute: int = 3
    proactive_day: int = 100
    passive_minute: int = 10
    member_minute: int = 3
    shared_minute: int | None = None
    shared_day: int | None = None
    proactive_total: int | None = None
    passive_total: int | None = None
    pause_on_unknown: bool = False

    def __post_init__(self):
        for value, maximum in ((self.proactive_minute, 3), (self.proactive_day, 100),
                               (self.passive_minute, 10), (self.member_minute, 3)):
            if type(value) is not int or not 1 <= value <= maximum:
                raise Rejected("invalid_rate")
        for value, maximum in ((self.shared_minute, 10), (self.shared_day, 100),
                               (self.proactive_total, 7), (self.passive_total, 11)):
            if value is not None and (type(value) is not int or not 0 <= value <= maximum):
                raise Rejected("invalid_budget")


@dataclass(frozen=True, slots=True, repr=False)
class Reservation:
    token: str
    fence: int
    expires: int


class Journal:
    def __init__(self, path: Path, *, clock=milliseconds, limits=Limits()):
        self.clock, self.limits = clock, limits
        private_directory(path.parent)
        fd = private_fd(path, create=True)
        try:
            self.db = sqlite3.connect(path, isolation_level=None, timeout=3)
        finally:
            os.close(fd)
        self.db.row_factory = sqlite3.Row
        try:
            self.db.executescript("""
                PRAGMA journal_mode=DELETE;
                PRAGMA synchronous=FULL;
                PRAGMA secure_delete=ON;
                CREATE TABLE IF NOT EXISTS client (
                    singleton INTEGER PRIMARY KEY CHECK(singleton=1), id TEXT NOT NULL
                );
                CREATE TABLE IF NOT EXISTS attempts (
                    token TEXT PRIMARY KEY, channel TEXT NOT NULL, member TEXT,
                    direction TEXT NOT NULL, at INTEGER NOT NULL, expires INTEGER NOT NULL,
                    delivery TEXT UNIQUE, fence INTEGER NOT NULL, state TEXT NOT NULL,
                    receipt TEXT, ack TEXT, checked INTEGER NOT NULL DEFAULT 0
                );
                CREATE INDEX IF NOT EXISTS recent ON attempts(channel, at);
                CREATE INDEX IF NOT EXISTS charged ON attempts(channel, direction, at)
                    WHERE state<>'DENIED';
                CREATE INDEX IF NOT EXISTS expiring ON attempts(expires)
                    WHERE state IN ('PREPARED','STARTED');
                CREATE INDEX IF NOT EXISTS due ON attempts(channel, ack, checked);
                CREATE TABLE IF NOT EXISTS paused (
                    channel TEXT, direction TEXT, PRIMARY KEY(channel, direction)
                );
            """)
            with self._transaction() as now:
                self.db.execute("INSERT OR IGNORE INTO client VALUES (1,?)", (str(uuid4()),))
                self.client_id = uuid_text(self.db.execute("SELECT id FROM client").fetchone()[0])
                self._recover(now)
        except BaseException:
            self.db.close()
            raise

    def close(self):
        self.db.close()

    @contextmanager
    def _transaction(self):
        self.db.execute("BEGIN IMMEDIATE")
        try:
            yield positive(self.clock())
            self.db.commit()
        except BaseException:
            self.db.rollback()
            raise

    def _recover(self, now: int):
        # Do not interrupt a different process with an unexpired reservation.
        where = "state IN ('PREPARED','STARTED') AND expires<=?"
        if self.limits.pause_on_unknown:
            self.db.execute(
                "INSERT OR IGNORE INTO paused SELECT channel,direction FROM attempts WHERE " + where, (now,)
            )
        self.db.execute("""UPDATE attempts SET state='UNKNOWN',
            ack=CASE WHEN delivery IS NOT NULL THEN 'DUE' END WHERE """ + where, (now,))

    def _paused(self, group, direction):
        return self.db.execute("SELECT 1 FROM paused WHERE channel=? AND direction=?",
                               (group, direction)).fetchone() is not None

    def _capacity(self, group, direction, member, now):
        if self._paused(group, direction):
            return False
        cap = self.limits
        reply = direction == "reply"
        total = cap.passive_total if reply else cap.proactive_total
        if total is not None:
            count = self.db.execute("""SELECT COUNT(*) FROM attempts WHERE channel=?
                AND direction=? AND state<>'DENIED'""", (group, direction)).fetchone()[0]
            if count >= total:
                return False
        # Materialize at most the last minute. Longer windows only need indexed counts.
        if cap.shared_day is not None:
            day = self.db.execute("""SELECT COUNT(*) FROM attempts
                WHERE channel=? AND at>? AND state<>'DENIED'""", (group, now - DAY)).fetchone()[0]
            if day >= cap.shared_day:
                return False
        recent = self.db.execute("""SELECT member,direction FROM attempts
            WHERE channel=? AND at>? AND state<>'DENIED'""", (group, now - MINUTE)).fetchall()
        if cap.shared_minute is not None and len(recent) >= cap.shared_minute:
            return False
        minute = sum(row["direction"] == direction for row in recent)
        if reply:
            return (minute < cap.passive_minute
                    and sum(row["member"] == member for row in recent) < cap.member_minute)
        if minute >= cap.proactive_minute:
            return False
        day = self.db.execute("""SELECT COUNT(*) FROM attempts
            WHERE channel=? AND direction=? AND at>? AND state<>'DENIED'""",
                              (group, direction, now - DAY)).fetchone()[0]
        return day < cap.proactive_day

    def can_claim(self, scope: Scope):
        with self._transaction() as now:
            self._recover(now)
            return self._capacity(channel(scope), "notice", None, now)

    def reserve_reply(self, scope: Scope, event_id: str, member: str) -> Reservation | None:
        group = channel(scope)
        token = fingerprint("reply", group, message_id(event_id))
        return self._reserve(group, token, fingerprint(group, identity(member)), None, 0, None)

    def reserve_notice(self, scope: Scope, item: dict) -> Reservation | None:
        delivery = uuid_text(item["id"])
        return self._reserve(channel(scope), fingerprint("notice", delivery), None, delivery,
                             positive(item["fence"]), positive(item["leaseUntil"]))

    def _reserve(self, group, token, member, delivery, fence, expires):
        direction = "notice" if delivery else "reply"
        with self._transaction() as now:
            self._recover(now)
            if not self._capacity(group, direction, member, now):
                return None
            expires = expires or now + 30_000
            if expires <= now:
                return None
            prior = self.db.execute("SELECT * FROM attempts WHERE token=?", (token,)).fetchone()
            if prior:
                # Only an authenticated denial BEFORE any SDK attempt may be retried.
                if not (delivery and prior["channel"] == group and prior["state"] == "DENIED"
                        and prior["fence"] < fence):
                    return None
                self.db.execute("""UPDATE attempts SET at=?,expires=?,fence=?,state='PREPARED'
                    WHERE token=?""", (now, expires, fence, token))
            else:
                self.db.execute("""INSERT INTO attempts
                    (token,channel,member,direction,at,expires,delivery,fence,state)
                    VALUES (?,?,?,?,?,?,?,?,?)""", (token, group, member, direction, now, expires,
                                                    delivery, fence, "PREPARED" if delivery else "STARTED"))
            return Reservation(token, fence, expires)

    def denied(self, reservation: Reservation):
        with self._transaction():
            self.db.execute("""UPDATE attempts SET state='DENIED'
                WHERE token=? AND fence=? AND state='PREPARED'""", (reservation.token, reservation.fence))

    def start(self, reservation: Reservation, lease_until: int) -> Reservation | None:
        lease_until = positive(lease_until)
        with self._transaction() as now:
            self._recover(now)
            if now >= lease_until:
                return None
            result = self.db.execute("""UPDATE attempts SET state='STARTED',expires=?,at=?
                WHERE token=? AND fence=? AND state='PREPARED'
                AND NOT EXISTS (SELECT 1 FROM paused p
                    WHERE p.channel=attempts.channel AND p.direction=attempts.direction)""",
                                     (lease_until, now, reservation.token, reservation.fence))
            if result.rowcount == 1:
                return Reservation(reservation.token, reservation.fence, lease_until)
        return None

    def finish(self, reservation: Reservation, outcome: str, receipt=None, *, pause=False):
        if outcome not in ("SENT", "FAILED", "UNKNOWN") or (outcome == "SENT") != (receipt is not None):
            raise Rejected("invalid_outcome")
        if receipt is not None:
            message_id(receipt)
        with self._transaction() as now:
            self._recover(now)
            row = self.db.execute("SELECT * FROM attempts WHERE token=? AND fence=?",
                                  (reservation.token, reservation.fence)).fetchone()
            if not row or row["state"] not in ("PREPARED", "STARTED"):
                return row["state"] if row else None
            if row["state"] == "PREPARED" and outcome == "SENT":
                raise Rejected("not_started")
            if pause or (self.limits.pause_on_unknown and outcome == "UNKNOWN"):
                self.db.execute("INSERT OR IGNORE INTO paused VALUES (?,?)",
                                (row["channel"], row["direction"]))
            # Passive receipts never leave this process. Only the outbound provider id
            # required for a pending site acknowledgement is kept on disk.
            ack = "DUE" if row["delivery"] else None
            self.db.execute("UPDATE attempts SET state=?,receipt=?,ack=? WHERE token=?",
                            (outcome, receipt if ack else None, ack, reservation.token))
            return outcome

    def pending(self, scope: Scope):
        with self._transaction() as now:
            self._recover(now)
            rows = self.db.execute("""SELECT delivery,fence,state,receipt FROM attempts
                WHERE channel=? AND ack='DUE' ORDER BY checked,at,delivery LIMIT 20""",
                                   (channel(scope),)).fetchall()
            self.db.executemany("UPDATE attempts SET checked=? WHERE delivery=?",
                                ((now, row["delivery"]) for row in rows))
            return rows

    def resolved(self, delivery: str, fence: int, *, manual=False):
        with self._transaction():
            self.db.execute("""UPDATE attempts SET ack=?,receipt=NULL
                WHERE delivery=? AND fence=? AND ack='DUE'""",
                            ("MANUAL" if manual else "DONE", delivery, fence))
