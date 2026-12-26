// End-to-end verification on Stellar TESTNET (free Friendbot XLM only).
// Flow A: create chest (3 members, majority=2) -> contribute to goal ->
//         1-signature payout must be REJECTED by the network ->
//         2-signature payout succeeds.
// Flow B: create chest with a deadline ~20s out -> contribute below goal ->
//         refund before deadline must be REJECTED (timebounds) ->
//         after deadline, majority refund succeeds and contributors are repaid.
import {
  StellarSdk, friendbotFund, createChest, contribute, fetchContributions,
  majorityPayout, deadlineRefund, nativeBalance, explorerTx,
} from "../src/stellar.js";

const log = (...a) => console.log(...a);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function makeMembers(n) {
  const members = Array.from({ length: n }, () => StellarSdk.Keypair.random());
  for (const m of members) await friendbotFund(m.publicKey());
  return members;
}

async function flowA() {
  log("\n=== Flow A: majority payout ===");
  const members = await makeMembers(3);
  const beneficiary = StellarSdk.Keypair.random();
  await friendbotFund(beneficiary.publicKey());
  const before = Number(await nativeBalance(beneficiary.publicKey()));

  const { chestPublicKey, threshold, setupTxHash } = await createChest({
    memberPublicKeys: members.map((m) => m.publicKey()),
  });
  log(`chest ${chestPublicKey} threshold ${threshold}/3 setup ${explorerTx(setupTxHash)}`);

  const c1 = await contribute({ memberKeypair: members[0], chestPublicKey, amountXlm: "60" });
  const c2 = await contribute({ memberKeypair: members[1], chestPublicKey, amountXlm: "40" });
  log(`contributions 60 + 40 XLM: ${explorerTx(c1.txHash)} , ${explorerTx(c2.txHash)}`);

  const { contributions } = await fetchContributions(chestPublicKey);
  log(`Horizon sees ${contributions.length} contributions totalling ${contributions.reduce((a, c) => a + Number(c.amountXlm), 0)} XLM`);

  // One signature only — the network itself must reject this.
  try {
    await majorityPayout({ chestPublicKey, beneficiary: beneficiary.publicKey(), amountXlm: "100", approverKeypairs: [members[0]] });
    log("FAIL: single-signature payout was accepted!");
    process.exitCode = 1;
  } catch (e) {
    log(`single-signature payout correctly rejected by network: ${e.message}`);
  }

  const pay = await majorityPayout({
    chestPublicKey, beneficiary: beneficiary.publicKey(), amountXlm: "100",
    approverKeypairs: [members[0], members[2]],
  });
  const after = Number(await nativeBalance(beneficiary.publicKey()));
  log(`majority payout OK: ${explorerTx(pay.txHash)} beneficiary +${(after - before).toFixed(7)} XLM`);
  return { chestPublicKey, setupTxHash, payoutTxHash: pay.txHash };
}

async function flowB() {
  log("\n=== Flow B: deadline refund ===");
  const members = await makeMembers(3);
  const { chestPublicKey, setupTxHash } = await createChest({
    memberPublicKeys: members.map((m) => m.publicKey()),
  });
  const deadlineMs = Date.now() + 25_000;
  log(`chest ${chestPublicKey} setup ${explorerTx(setupTxHash)} deadline in 25s`);

  await contribute({ memberKeypair: members[0], chestPublicKey, amountXlm: "30" });
  await contribute({ memberKeypair: members[1], chestPublicKey, amountXlm: "10" });
  const bal0 = Number(await nativeBalance(members[0].publicKey()));
  const bal1 = Number(await nativeBalance(members[1].publicKey()));

  const { contributions } = await fetchContributions(chestPublicKey);
  // Refund before the deadline — timebounds must make the network reject it.
  try {
    await deadlineRefund({ chestPublicKey, contributions, balanceXlm: "40", deadlineMs, approverKeypairs: [members[0], members[1]] });
    log("FAIL: early refund was accepted!");
    process.exitCode = 1;
  } catch (e) {
    log(`early refund correctly rejected by network: ${e.message}`);
  }

  const wait = deadlineMs - Date.now() + 6000; // ledger close margin
  log(`waiting ${Math.ceil(wait / 1000)}s for deadline...`);
  await sleep(wait);

  const refund = await deadlineRefund({
    chestPublicKey, contributions, balanceXlm: "40", deadlineMs,
    approverKeypairs: [members[0], members[1]],
  });
  const back0 = Number(await nativeBalance(members[0].publicKey())) - bal0;
  const back1 = Number(await nativeBalance(members[1].publicKey())) - bal1;
  log(`refund OK: ${explorerTx(refund.txHash)} split ${JSON.stringify(refund.split)}`);
  log(`member0 repaid +${back0.toFixed(7)} XLM, member1 repaid +${back1.toFixed(7)} XLM`);
  return { chestPublicKey, setupTxHash, refundTxHash: refund.txHash };
}

const a = await flowA();
const b = await flowB();
log("\n=== SUMMARY (testnet) ===");
log(JSON.stringify({ flowA: a, flowB: b }, null, 2));
