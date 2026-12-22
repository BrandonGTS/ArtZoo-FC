"""Bounded, sequential dispatch per group with no real QQ or HTTP traffic."""
import asyncio
import json
from uuid import uuid4

from test_astra_bridge import response
from test_astra_runtime import RuntimeCase
from test_astra_sender import denial
from plugins.astrbot_plugin_artzoo.astra_journal import Limits, MINUTE
from plugins.astrbot_plugin_artzoo.sdk import ProviderHttpError


class PollTests(RuntimeCase):
    def setUp(self):
        super().setUp()
        self.group = self.scope.group_open_id
        self.queue = {self.group: [str(uuid4()) for _ in range(4)]}
        self.steps, self.reports = [], []
        self.wire.side_effect = self.exchange
        self.app = self.runtime(allow_proactive_send=True)

    def exchange(self, path, headers, raw):
        body = json.loads(raw)
        group = body["groupOpenId"]
        action = path.rsplit("/", 1)[1]
        self.steps.append((group, action))
        if action == "claim":
            queue = self.queue[group]
            return response({"item": self.task(queue.pop(0)) if queue else None})
        if action == "begin":
            return response({**self.task(body["id"]), "text": "活动即将开始"})
        if action == "ack":
            self.reports.append(body)
            return response({"id": body["id"], "outcome": body["outcome"]})
        raise AssertionError("unexpected route")

    def steps_for(self, group=None):
        return [step for target, step in self.steps if target == (group or self.group)]

    async def test_three_ready_reminders_sent_and_acknowledged_in_order_never_a_fourth_claim(self):
        initial = list(self.queue[self.group])

        def transport(*args):
            result = self.exchange(*args)
            # Make capacity available again. The per-poll bound must still apply.
            if args[0].endswith("/ack") and len(self.reports) == 3:
                self.now += MINUTE
            return result

        self.wire.side_effect = transport
        self.assertEqual(await self.app.poll_once(), 0)
        self.assertEqual(self.steps_for(), ["claim", "begin", "ack"] * 3)
        self.assertEqual([body["id"] for body in self.reports], initial[:3])
        self.assertEqual(self.queue[self.group], initial[3:])
        self.assertEqual(self.api.post_group_message.await_count, 3)
        for call in self.api.post_group_message.await_args_list:
            self.assertEqual(call.kwargs, {"group_openid": self.group, "msg_type": 0,
                                          "content": "活动即将开始", "msg_seq": 1, "msg_id": None})
        self.assertEqual(await self.app.poll_once(), 0)
        self.assertEqual(self.steps_for()[9:], ["claim", "begin", "ack", "claim"])
        self.assertEqual(self.api.post_group_message.await_count, 4)

    async def test_each_claim_rechecks_remaining_capacity_and_zero_budget_does_not_claim(self):
        self.journal = self.open(Limits(proactive_total=0))
        self.assertEqual(await self.runtime(allow_proactive_send=True).poll_once(), 0)
        self.assertFalse(self.steps)
        self.journal = self.open(Limits(proactive_minute=2))
        app = self.runtime(allow_proactive_send=True)
        self.assertEqual(await app.poll_once(), 0)
        self.assertEqual(self.steps_for(), ["claim", "begin", "ack"] * 2)
        self.assertEqual(await app.poll_once(), 0)
        self.assertEqual(len(self.steps), 6)
        self.assertEqual(self.api.post_group_message.await_count, 2)

    async def test_claiming_again_stops_on_both_provider_refusal_and_uncertain_send(self):
        for error, state in ((ProviderHttpError(400), "FAILED"), (TimeoutError(), "UNKNOWN")):
            self.steps.clear()
            self.api.post_group_message.side_effect = error
            self.assertEqual(await self.app.poll_once(), 0)
            self.assertEqual(self.steps_for(), ["claim", "begin", "ack"])
            self.assertEqual(self.reports[-1]["outcome"], state)
        self.assertEqual(self.api.post_group_message.await_count, 2)

    async def test_rejected_begin_and_manual_ack_close_the_round(self):
        for blocked in ("begin", "ack"):
            self.steps.clear()

            def transport(*args):
                data = self.exchange(*args)
                return denial(409, "CONFLICT") if args[0].endswith("/" + blocked) else data

            self.wire.side_effect = transport
            self.assertEqual(await self.app.poll_once(), 0)
            expected = ["claim", "begin"] + (["ack"] if blocked == "ack" else [])
            self.assertEqual(self.steps_for(), expected)
            self.assertFalse(self.journal.pending(self.scope))
        self.api.post_group_message.assert_awaited_once()

    async def test_single_due_item_and_lost_ack_wait_for_reopened_journal_not_same_round_retry(self):
        self.queue[self.group] = [self.item]

        def lose_ack(*args):
            result = self.exchange(*args)
            if args[0].endswith("/ack"):
                raise TimeoutError()
            return result

        self.wire.side_effect = lose_ack
        self.assertEqual(await self.app.poll_once(), 0)
        self.assertEqual(self.steps_for(), ["claim", "begin", "ack"])
        self.assertEqual(len(self.journal.pending(self.scope)), 1)
        self.journal.close()
        self.journal = self.open()
        self.wire.side_effect = self.exchange
        self.assertEqual(await self.runtime(allow_proactive_send=True).poll_once(), 0)
        self.assertEqual(self.steps_for()[3:], ["ack", "claim"])
        self.assertEqual(self.reports[0], self.reports[1])
        self.assertFalse(self.journal.pending(self.scope))
        self.api.post_group_message.assert_awaited_once()

    async def test_one_blocked_ack_does_not_delay_another_groups_reminders(self):
        other = "mock_zgroup"
        self.queue[other] = [str(uuid4()) for _ in range(3)]
        complete = asyncio.Event()

        async def transport(*args):
            result = self.exchange(*args)
            if args[0].endswith("/ack"):
                if self.reports[-1]["groupOpenId"] == self.group:
                    await complete.wait()
                    return 503, b""
                if len(self.steps_for(other)) == 9:
                    complete.set()
            return result

        self.wire.side_effect = transport
        app = self.runtime(allow_groups=[self.group, other], allow_proactive_send=True)
        self.assertEqual(await asyncio.wait_for(app.poll_once(), 2), 0)
        self.assertEqual(self.steps_for(), ["claim", "begin", "ack"])
        self.assertEqual(self.steps_for(other), ["claim", "begin", "ack"] * 3)
        self.assertTrue(self.journal.pending(self.scope))
        self.assertFalse(self.journal.pending(app.settings.scopes[other]))
        self.assertEqual(self.api.post_group_message.await_count, 4)
