"""The SQLite ledger is always isolated in a private temporary directory."""
from concurrent.futures import ThreadPoolExecutor
import os
from pathlib import Path
import secrets
import tempfile
import threading
from uuid import uuid4

from test_astra_bridge import Offline
from plugins.astrbot_plugin_artzoo.astra_bridge import Rejected, Scope
from plugins.astrbot_plugin_artzoo.astra_journal import DAY, MINUTE, Journal, Limits


class LedgerCase(Offline):
    def setUp(self):
        super().setUp()
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.root = Path(directory.name)
        self.path = self.root / "astra" / "journal.sqlite3"
        self.other = Scope("mock_app", "mock_bot", "mock_else")
        self.journal = self.open()

    def open(self, limits=Limits()):
        journal = Journal(self.path, clock=lambda: self.now, limits=limits)
        self.addCleanup(journal.close)
        return journal

    def task(self, item_id=None, fence=1):
        return {"id": item_id or self.item, "fence": fence, "leaseUntil": self.now+30_000}


class LedgerTests(LedgerCase):
    def test_two_process_connections_racing_one_delivery_get_one_committed_reservation(self):
        gate = threading.Barrier(2)

        def compete():
            journal = Journal(self.path, clock=lambda: self.now)
            try:
                gate.wait(timeout=5)
                return journal.reserve_notice(self.scope, self.task())
            finally:
                journal.close()

        with ThreadPoolExecutor(max_workers=2) as pool:
            jobs = [pool.submit(compete) for _ in range(2)]
            got = [job.result(timeout=10) for job in jobs]
        self.assertEqual(sum(bool(value) for value in got), 1)
        winner = next(item for item in got if item)
        self.assertIsNone(self.journal.reserve_notice(self.other, self.task()))
        self.assertIsNotNone(self.journal.start(winner, self.now+30_000))
        self.assertIsNone(self.journal.start(winner, self.now+30_000))
        self.journal.finish(winner, "SENT", "mock_sent")
        self.assertIsNone(self.journal.reserve_notice(self.scope, self.task(fence=2)))

    def test_crash_does_not_destroy_another_live_lease_and_recovers_only_an_ack(self):
        journal = self.journal
        hold = journal.reserve_notice(self.scope, self.task())
        key = journal.client_id
        journal.start(hold, self.now+30_000)
        journal.close()
        self.now += 29_999
        next_process = self.open()
        self.assertEqual(next_process.client_id, key)
        self.assertFalse(next_process.pending(self.scope))
        self.assertIsNone(next_process.reserve_notice(self.scope, self.task(fence=2)))
        self.now += 1
        recovered = self.open().pending(self.scope)
        self.assertEqual(len(recovered), 1)
        self.assertEqual(recovered[0]["state"], "UNKNOWN")
        self.assertIsNone(recovered[0]["receipt"])
        self.assertFalse(next_process.pending(self.other))
        self.assertIsNone(next_process.reserve_notice(self.scope, self.task(fence=3)))

    def test_expiry_and_pre_send_denial_do_not_allow_a_stale_fence(self):
        journal = self.journal
        expired = self.task()
        expired["leaseUntil"] = self.now
        self.assertIsNone(journal.reserve_notice(self.scope, expired))
        first = journal.reserve_notice(self.scope, self.task())
        with self.assertRaises(Rejected):
            journal.finish(first, "SENT", "mock_sent")
        journal.denied(first)
        self.assertIsNone(journal.reserve_notice(self.scope, self.task()))
        second = journal.reserve_notice(self.scope, self.task(fence=2))
        self.assertIsNone(journal.start(first, self.now+30_000))
        journal.finish(first, "UNKNOWN")
        current = journal.start(second, self.now+30_000)
        self.assertIsNotNone(current)
        journal.denied(current)
        self.assertIsNone(journal.reserve_notice(self.scope, self.task(fence=3)))

    def test_rolling_reply_limits_dedupe_and_no_raw_identifiers(self):
        journal = self.journal
        member = "mock_" + secrets.token_hex(12)
        event = "mock_" + secrets.token_hex(12)

        def reply(name, author):
            hold = journal.reserve_reply(self.scope, name, author)
            if hold:
                journal.finish(hold, "SENT", "mock_not_retained")
            return hold

        for index in range(3):
            self.assertIsNotNone(reply(event + str(index), member))
        self.assertIsNone(reply(event+"4", member))
        for index in range(7):
            self.assertIsNotNone(reply(event + "x" + str(index), member + str(index)))
        self.assertIsNone(reply(event+"5", member+"a"))
        self.assertIsNotNone(journal.reserve_reply(self.other, event+"0", member))
        self.assertTrue(journal.can_claim(self.scope))
        self.now += MINUTE
        self.assertIsNone(reply(event+"0", member))
        self.assertIsNotNone(reply(event+"4", member))
        contents = "\n".join(journal.db.iterdump())
        for value in (member, event, "mock_group", "mock_bot", "mock_not_retained"):
            self.assertFalse(value in contents)

    def test_passive_and_proactive_totals_are_independent_and_survive_reopening(self):
        limited = Limits(passive_total=1, proactive_total=1, pause_on_unknown=True)
        journal = self.open(limited)
        hold = journal.reserve_notice(self.scope, self.task())
        journal.finish(hold, "UNKNOWN")
        self.assertIsNotNone(journal.reserve_reply(self.scope, "event", "member"))
        self.now += 2*DAY
        next_process = self.open(limited)
        self.assertFalse(next_process.can_claim(self.scope))
        self.assertIsNone(next_process.reserve_reply(self.scope, "event_new", "member"))
        self.assertTrue(next_process.can_claim(self.other))
        self.assertFalse(self.open().can_claim(self.scope))
        self.assertEqual(len(next_process.pending(self.scope)), 1)

    def test_hundred_active_attempts_across_a_rolling_day_and_three_per_minute(self):
        start = self.now
        journal = self.journal
        for n in range(100):
            if n and n % 3 == 0:
                self.assertFalse(journal.can_claim(self.scope))
                self.now += MINUTE
            hold = journal.reserve_notice(self.scope, self.task(str(uuid4())))
            self.assertIsNotNone(hold)
            journal.finish(hold, "UNKNOWN")
        self.now = start+DAY-1
        self.assertFalse(self.open().can_claim(self.scope))
        self.now += 1
        self.assertTrue(self.open().can_claim(self.scope))

    def test_batch_caps_include_both_directions_in_the_same_rolling_window(self):
        caps = Limits(shared_day=3, shared_minute=2)
        journal, other = self.open(caps), self.open(caps)
        reply = journal.reserve_reply(self.scope, "mock_one", "mock_member")
        journal.finish(reply, "SENT", "mock_result")
        notice = other.reserve_notice(self.scope, self.task())
        other.finish(notice, "UNKNOWN")
        self.assertFalse(journal.can_claim(self.scope))
        self.assertIsNone(other.reserve_reply(self.scope, "mock_two", "mock_member"))
        self.now += MINUTE
        self.assertTrue(journal.can_claim(self.scope))
        last = other.reserve_reply(self.scope, "mock_two", "mock_member")
        other.finish(last, "FAILED")
        self.now += MINUTE
        self.assertFalse(journal.can_claim(self.scope))
        self.assertIsNone(other.reserve_reply(self.scope, "mock_three", "mock_member"))
        self.now += DAY - 2 * MINUTE
        self.assertTrue(journal.can_claim(self.scope))

    def test_only_an_owned_directory_and_private_single_link_regular_database_are_accepted(self):
        self.assertEqual(self.path.stat().st_mode & 0o777, 0o600)
        self.assertEqual(self.path.parent.stat().st_mode & 0o777, 0o700)
        unsafe = self.root / "elsewhere"
        unsafe.mkdir()
        unsafe.chmod(0o755)
        with self.assertRaises(Rejected):
            Journal(unsafe / "unsafe.sqlite3")
        linked = self.root / "linked"
        linked.symlink_to(self.path.parent)
        with self.assertRaises(Rejected):
            Journal(linked / "shadow.sqlite3")
        symlink = self.path.parent / "alias.sqlite3"
        symlink.symlink_to(self.path)
        with self.assertRaises(Rejected):
            Journal(symlink)
        os.link(self.path, self.path.parent / "also-linked")
        with self.assertRaises(Rejected):
            self.open()
        for kwargs in ({"proactive_minute": 4}, {"proactive_day": 101}, {"member_minute": True},
                       {"passive_total": 12}, {"proactive_total": -1}):
            with self.assertRaises(Rejected):
                Limits(**kwargs)

    def test_two_connections_with_fresh_tasks_and_successful_preflights_race_the_last_slot(self):
        for mixed, group in ((False, self.scope), (True, self.other)):
            gate = threading.Barrier(2)
            limits = Limits(shared_minute=1) if mixed else Limits(proactive_minute=1)

            def compete(passive):
                journal = Journal(self.path, limits=limits, clock=lambda: self.now)
                try:
                    available = journal.can_claim(group)
                    gate.wait(timeout=5)
                    if passive:
                        hold = journal.reserve_reply(group, "mock_event", "mock_member")
                    else:
                        hold = journal.reserve_notice(group, self.task(str(uuid4())))
                    return available, hold is not None
                finally:
                    journal.close()

            with ThreadPoolExecutor(max_workers=2) as pool:
                jobs = [pool.submit(compete, passive) for passive in (False, mixed)]
                results = [job.result(timeout=10) for job in jobs]
            self.assertCountEqual(results, [(True, True), (True, False)])
            self.assertFalse(self.open(limits).can_claim(group))

    def test_batch_direction_budgets_survive_time_windows_and_restart(self):
        limits = Limits(proactive_total=7, passive_total=11, shared_minute=3, shared_day=100)
        journal = self.open(limits)
        for index in range(11):
            if index < 7:
                hold = journal.reserve_notice(self.scope, self.task(str(uuid4())))
                self.assertIsNotNone(hold)
                journal.finish(hold, "FAILED")
            else:
                self.assertFalse(journal.can_claim(self.scope))
            reply = journal.reserve_reply(self.scope, f"mock_event_{index}", "mock_member")
            self.assertIsNotNone(reply)
            journal.finish(reply, "SENT", "mock_done")
            self.now += MINUTE
        journal.close()
        self.now += 2 * DAY
        reopened = self.open(limits)
        self.assertFalse(reopened.can_claim(self.scope))
        self.assertIsNone(reopened.reserve_reply(self.scope, "mock_extra", "mock_member"))
        self.assertTrue(reopened.can_claim(self.other))
