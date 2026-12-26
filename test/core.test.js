import { test } from "node:test";
import assert from "node:assert/strict";
import {
  majorityThreshold, hasMajority, chestStatus, canPayout, canRefund,
  refundSplit, goalProgress, xlmToStroops, stroopsToXlm,
} from "../src/core.js";

test("majority threshold is strictly more than half", () => {
  assert.equal(majorityThreshold(1), 1);
  assert.equal(majorityThreshold(2), 2);
  assert.equal(majorityThreshold(3), 2);
  assert.equal(majorityThreshold(4), 3);
  assert.equal(majorityThreshold(5), 3);
  assert.equal(hasMajority(1, 3), false);
  assert.equal(hasMajority(2, 3), true);
});

test("stroop conversion is exact", () => {
  assert.equal(xlmToStroops("1"), 10_000_000n);
  assert.equal(xlmToStroops("0.0000001"), 1n);
  assert.equal(xlmToStroops("12.5"), 125_000_000n);
  assert.equal(stroopsToXlm(125_000_000n), "12.5");
  assert.throws(() => xlmToStroops("1.00000001"));
  assert.throws(() => xlmToStroops("-5"));
});

test("chest status lifecycle", () => {
  const base = { goalXlm: "100", deadlineMs: 2000, paidOut: false };
  assert.equal(chestStatus({ ...base, balanceXlm: "40", nowMs: 1000 }), "collecting");
  assert.equal(chestStatus({ ...base, balanceXlm: "100", nowMs: 1000 }), "funded");
  assert.equal(chestStatus({ ...base, balanceXlm: "40", nowMs: 3000 }), "refundable");
  assert.equal(chestStatus({ ...base, balanceXlm: "100", nowMs: 3000, paidOut: true }), "paid");
});

test("payout requires goal + majority", () => {
  const base = { goalXlm: "100", memberCount: 3, paidOut: false };
  assert.equal(canPayout({ ...base, balanceXlm: "90", approvals: 3 }).ok, false);
  assert.equal(canPayout({ ...base, balanceXlm: "100", approvals: 1 }).ok, false);
  assert.equal(canPayout({ ...base, balanceXlm: "150", approvals: 2 }).ok, true);
});

test("refund requires missed goal + passed deadline + majority", () => {
  const base = { goalXlm: "100", deadlineMs: 2000, memberCount: 3, paidOut: false };
  assert.equal(canRefund({ ...base, balanceXlm: "40", nowMs: 1000, approvals: 3 }).ok, false);
  assert.equal(canRefund({ ...base, balanceXlm: "100", nowMs: 3000, approvals: 3 }).ok, false);
  assert.equal(canRefund({ ...base, balanceXlm: "40", nowMs: 3000, approvals: 1 }).ok, false);
  assert.equal(canRefund({ ...base, balanceXlm: "40", nowMs: 3000, approvals: 2 }).ok, true);
});

test("refund split returns exact contributions, merging duplicates", () => {
  const split = refundSplit(
    [
      { address: "A", amountXlm: "30" },
      { address: "B", amountXlm: "10" },
      { address: "A", amountXlm: "5" },
    ],
    "45"
  );
  assert.deepEqual(split, [
    { address: "A", amountXlm: "35" },
    { address: "B", amountXlm: "10" },
  ]);
});

test("refund split caps proportionally when balance is lower", () => {
  const split = refundSplit(
    [
      { address: "A", amountXlm: "60" },
      { address: "B", amountXlm: "40" },
    ],
    "50"
  );
  const total = split.reduce((a, s) => a + xlmToStroops(s.amountXlm), 0n);
  assert.equal(total, xlmToStroops("50"));
  assert.equal(split[0].amountXlm, "30");
  assert.equal(split[1].amountXlm, "20");
});

test("goal progress", () => {
  assert.equal(goalProgress("100", "25"), 25);
  assert.equal(goalProgress("100", "250"), 100);
  assert.equal(goalProgress("3", "1"), 33.3);
});
