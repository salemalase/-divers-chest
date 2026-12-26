// Diver's Chest — pure core logic (no network, fully unit-tested).
// All amounts are XLM as decimal strings; arithmetic uses integer stroops
// (1 XLM = 10,000,000 stroops) via BigInt to avoid float errors.

export const STROOPS_PER_XLM = 10_000_000n;

export function xlmToStroops(xlm) {
  const s = String(xlm).trim();
  if (!/^\d+(\.\d{1,7})?$/.test(s)) throw new Error(`Invalid XLM amount: ${xlm}`);
  const [whole, frac = ""] = s.split(".");
  return BigInt(whole) * STROOPS_PER_XLM + BigInt(frac.padEnd(7, "0"));
}

export function stroopsToXlm(stroops) {
  const v = BigInt(stroops);
  const whole = v / STROOPS_PER_XLM;
  const frac = (v % STROOPS_PER_XLM).toString().padStart(7, "0").replace(/0+$/, "");
  return frac ? `${whole}.${frac}` : `${whole}`;
}

/** Majority threshold: smallest number strictly greater than half. */
export function majorityThreshold(memberCount) {
  if (!Number.isInteger(memberCount) || memberCount < 1)
    throw new Error("memberCount must be a positive integer");
  return Math.floor(memberCount / 2) + 1;
}

export function hasMajority(approvals, memberCount) {
  return approvals >= majorityThreshold(memberCount);
}

/** Chest state from goal, balance, deadline and payout flag. */
export function chestStatus({ goalXlm, balanceXlm, deadlineMs, nowMs, paidOut }) {
  if (paidOut) return "paid";
  const funded = xlmToStroops(balanceXlm) >= xlmToStroops(goalXlm);
  if (funded) return "funded"; // ready for majority payout
  if (nowMs >= deadlineMs) return "refundable"; // deadline passed, goal missed
  return "collecting";
}

export function canPayout({ goalXlm, balanceXlm, approvals, memberCount, paidOut }) {
  if (paidOut) return { ok: false, reason: "already paid out" };
  if (xlmToStroops(balanceXlm) < xlmToStroops(goalXlm))
    return { ok: false, reason: "goal not reached" };
  if (!hasMajority(approvals, memberCount))
    return { ok: false, reason: `needs ${majorityThreshold(memberCount)} approvals` };
  return { ok: true };
}

export function canRefund({ goalXlm, balanceXlm, deadlineMs, nowMs, approvals, memberCount, paidOut }) {
  if (paidOut) return { ok: false, reason: "already paid out" };
  if (xlmToStroops(balanceXlm) >= xlmToStroops(goalXlm))
    return { ok: false, reason: "goal was reached; use payout" };
  if (nowMs < deadlineMs) return { ok: false, reason: "deadline not reached" };
  if (!hasMajority(approvals, memberCount))
    return { ok: false, reason: `needs ${majorityThreshold(memberCount)} approvals` };
  return { ok: true };
}

/**
 * Refund split: each contributor gets back exactly what they contributed,
 * capped proportionally if the chest balance is somehow lower (fees).
 * contributions: [{address, amountXlm}] — duplicates are merged.
 * Returns [{address, amountXlm}] with amounts > 0, total <= balance.
 */
export function refundSplit(contributions, balanceXlm) {
  const merged = new Map();
  for (const c of contributions) {
    merged.set(c.address, (merged.get(c.address) || 0n) + xlmToStroops(c.amountXlm));
  }
  const total = [...merged.values()].reduce((a, b) => a + b, 0n);
  const balance = xlmToStroops(balanceXlm);
  if (total === 0n || balance === 0n) return [];
  const out = [];
  let allocated = 0n;
  const entries = [...merged.entries()];
  entries.forEach(([address, amount], i) => {
    let share;
    if (total <= balance) share = amount;
    else if (i === entries.length - 1) share = balance - allocated; // remainder to last
    else share = (amount * balance) / total;
    allocated += share;
    if (share > 0n) out.push({ address, amountXlm: stroopsToXlm(share) });
  });
  return out;
}

/** Progress 0..100 (one decimal) toward goal. */
export function goalProgress(goalXlm, balanceXlm) {
  const goal = xlmToStroops(goalXlm);
  if (goal === 0n) return 100;
  const pct = Number((xlmToStroops(balanceXlm) * 1000n) / goal) / 10;
  return Math.min(100, pct);
}
