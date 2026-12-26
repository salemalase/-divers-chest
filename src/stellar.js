// Diver's Chest — Stellar TESTNET integration.
// Hard safety rule: this module only ever talks to testnet. There is no
// mainnet code path, no real money, and keys are throwaway demo keys.
import * as StellarSdk from "@stellar/stellar-sdk";
import { majorityThreshold, refundSplit } from "./core.js";

export const HORIZON_URL = "https://horizon-testnet.stellar.org";
export const NETWORK_PASSPHRASE = StellarSdk.Networks.TESTNET;
export const server = new StellarSdk.Horizon.Server(HORIZON_URL);
// Testnet is congested by bots bidding far above BASE_FEE (fee_stats p50
// ~21,885 stroops on 2026-12-26); 100,000 stroops/op (0.01 test XLM) lands
// reliably and is still negligible.
export const FEE = "100000";

export function explorerTx(hash) {
  return `https://stellar.expert/explorer/testnet/tx/${hash}`;
}
export function explorerAccount(addr) {
  return `https://stellar.expert/explorer/testnet/account/${addr}`;
}

export async function friendbotFund(publicKey) {
  const res = await fetch(`https://friendbot.stellar.org/?addr=${encodeURIComponent(publicKey)}`);
  if (!res.ok) throw new Error(`Friendbot failed (${res.status})`);
  return res.json();
}

export async function loadAccount(publicKey) {
  return server.loadAccount(publicKey);
}

export async function nativeBalance(publicKey) {
  const acct = await server.loadAccount(publicKey);
  const b = acct.balances.find((x) => x.asset_type === "native");
  return b ? b.balance : "0";
}

async function submit(tx) {
  try {
    return await server.submitTransaction(tx);
  } catch (e) {
    const codes = e?.response?.data?.extras?.result_codes;
    if (codes) throw new Error(`Stellar rejected: ${JSON.stringify(codes)}`);
    // Timeout/network error: the tx may still have landed. Poll by hash
    // instead of resubmitting (a resubmit would conflict on sequence).
    const hash = [...tx.hash()].map((b) => b.toString(16).padStart(2, "0")).join("");
    for (let i = 0; i < 18; i++) {
      await new Promise((r) => setTimeout(r, 5000));
      try {
        const found = await server.transactions().transaction(hash).call();
        if (found.successful) return { hash };
        throw new Error(`Stellar rejected tx ${hash}`);
      } catch (pollErr) {
        if (pollErr?.response?.status !== 404 && !/404|not found/i.test(pollErr.message)) throw pollErr;
      }
    }
    throw new Error(`Submit timed out and tx ${hash} not found on Horizon: ${e.message}`);
  }
}

/**
 * Create a chest: a fresh testnet account whose master key weight is set to 0
 * and whose only signers are the members (weight 1 each), with all thresholds
 * = majority. After this transaction, NO single person — not even the
 * creator — can move the funds; a majority of members must sign.
 */
export async function createChest({ memberPublicKeys }) {
  if (memberPublicKeys.length < 2) throw new Error("A chest needs at least 2 members");
  const chest = StellarSdk.Keypair.random();
  await friendbotFund(chest.publicKey());
  const threshold = majorityThreshold(memberPublicKeys.length);
  const acct = await server.loadAccount(chest.publicKey());
  const builder = new StellarSdk.TransactionBuilder(acct, {
    fee: FEE,
    networkPassphrase: NETWORK_PASSPHRASE,
  });
  for (const pk of memberPublicKeys) {
    builder.addOperation(
      StellarSdk.Operation.setOptions({ signer: { ed25519PublicKey: pk, weight: 1 } })
    );
  }
  builder.addOperation(
    StellarSdk.Operation.setOptions({
      masterWeight: 0,
      lowThreshold: threshold,
      medThreshold: threshold,
      highThreshold: threshold,
    })
  );
  const tx = builder.setTimeout(180).build();
  tx.sign(chest); // last time the master key can act alone
  const result = await submit(tx);
  return { chestPublicKey: chest.publicKey(), threshold, setupTxHash: result.hash };
}

/** A member contributes XLM to the chest (memo tags it as a contribution). */
export async function contribute({ memberKeypair, chestPublicKey, amountXlm }) {
  const acct = await server.loadAccount(memberKeypair.publicKey());
  const tx = new StellarSdk.TransactionBuilder(acct, {
    fee: FEE,
    networkPassphrase: NETWORK_PASSPHRASE,
  })
    .addOperation(
      StellarSdk.Operation.payment({
        destination: chestPublicKey,
        asset: StellarSdk.Asset.native(),
        amount: String(amountXlm),
      })
    )
    .addMemo(StellarSdk.Memo.text("divers-chest"))
    .setTimeout(180)
    .build();
  tx.sign(memberKeypair);
  const result = await submit(tx);
  return { txHash: result.hash };
}

/** Read real contributions to the chest from Horizon payment history. */
export async function fetchContributions(chestPublicKey) {
  const page = await server
    .payments()
    .forAccount(chestPublicKey)
    .order("asc")
    .limit(200)
    .call();
  const contributions = [];
  const payouts = [];
  for (const p of page.records) {
    if (p.type !== "payment" || p.asset_type !== "native") continue;
    if (p.to === chestPublicKey && p.from !== chestPublicKey) {
      // Ignore the Friendbot seed funding of the chest account itself:
      // contributions are payments after setup; friendbot is the funder.
      contributions.push({ address: p.from, amountXlm: p.amount, txHash: p.transaction_hash, at: p.created_at });
    } else if (p.from === chestPublicKey) {
      payouts.push({ address: p.to, amountXlm: p.amount, txHash: p.transaction_hash, at: p.created_at });
    }
  }
  return { contributions, payouts };
}

/**
 * Majority payout: build the payment from the chest to the beneficiary and
 * sign with the approving members' keypairs. Stellar itself enforces the
 * threshold — with fewer than majority signatures the network rejects it.
 * Only the contributed amount is paid out (Friendbot seed stays as reserve).
 */
export async function majorityPayout({ chestPublicKey, beneficiary, amountXlm, approverKeypairs }) {
  const acct = await server.loadAccount(chestPublicKey);
  const tx = new StellarSdk.TransactionBuilder(acct, {
    fee: FEE,
    networkPassphrase: NETWORK_PASSPHRASE,
  })
    .addOperation(
      StellarSdk.Operation.payment({
        destination: beneficiary,
        asset: StellarSdk.Asset.native(),
        amount: String(amountXlm),
      })
    )
    .addMemo(StellarSdk.Memo.text("chest-payout"))
    .setTimeout(180)
    .build();
  for (const kp of approverKeypairs) tx.sign(kp);
  const result = await submit(tx);
  return { txHash: result.hash };
}

/**
 * Deadline refund: one transaction returning each contributor's share.
 * The transaction's timebounds start at the deadline, so the network itself
 * refuses it before then. Majority signatures required, same as payout.
 */
export async function deadlineRefund({ chestPublicKey, contributions, balanceXlm, deadlineMs, approverKeypairs }) {
  const split = refundSplit(contributions, balanceXlm);
  if (split.length === 0) throw new Error("Nothing to refund");
  const acct = await server.loadAccount(chestPublicKey);
  const builder = new StellarSdk.TransactionBuilder(acct, {
    fee: FEE,
    networkPassphrase: NETWORK_PASSPHRASE,
    timebounds: {
      minTime: Math.floor(deadlineMs / 1000),
      maxTime: Math.floor(deadlineMs / 1000) + 7 * 24 * 3600,
    },
  });
  for (const s of split) {
    builder.addOperation(
      StellarSdk.Operation.payment({
        destination: s.address,
        asset: StellarSdk.Asset.native(),
        amount: s.amountXlm,
      })
    );
  }
  const tx = builder.addMemo(StellarSdk.Memo.text("chest-refund")).build();
  for (const kp of approverKeypairs) tx.sign(kp);
  const result = await submit(tx);
  return { txHash: result.hash, split };
}

export { StellarSdk };
