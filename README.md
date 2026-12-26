# 🤿 Diver's Chest — group conditional payments on Stellar

A group chest that only opens by majority. Families, teams and clubs pool XLM
toward a goal; the chest account's **master key is disabled** and every member
is a signer with a majority threshold, so **Stellar itself enforces the rule**:
funds move only when a majority sign — to the beneficiary if the goal is met,
or back to contributors after the deadline if it is not (the refund
transaction's timebounds make the network reject it before the deadline).

**Testnet only. No real money, no mainnet code path, no card.** Demo keys are
generated in the browser, funded free by Friendbot, and stored in localStorage.

![Majority payout dashboard](screenshots/dashboard-payout.png)
![Deadline refund dashboard](screenshots/dashboard-refund.png)
*(Dashboard illustrations rendered from the verified testnet run below; the
live app reads the same data from Horizon.)*

## Run it

```bash
npm install
npm run build      # bundles src/main.js -> bundle.js (esbuild)
npm start          # serves on http://localhost:8080  (or any static server)
```

## Judge walkthrough (2 minutes, all testnet)

1. Open the app. Goal `100`, deadline `10` minutes, members `3` → **Create chest**.
   Three demo members + beneficiary are Friendbot-funded; the chest is created
   with master weight 0 and threshold 2-of-3. Note the setup tx link.
2. Salem contributes `60`, Noura contributes `40` → dashboard (read live from
   Horizon) shows **100/100, status funded**, with on-chain contribution links.
3. Tick **approve** for only one member → **Majority payout**. The network
   rejects it (`tx_bad_auth`) — no single person can open the chest.
4. Tick a second approval → **Majority payout** succeeds; beneficiary receives
   100 test XLM. Verify via the tx link / stellar.expert testnet.
5. Refund path: create a new chest, deadline `1` minute, contribute below the
   goal, wait for the deadline, tick 2 approvals → **Deadline refund** repays
   each contributor exactly their share in one transaction. Trying before the
   deadline is rejected by the network (`tx_too_early`).

Arabic UI toggle is in the header (العربية).

## Tests & on-chain verification

```bash
npm test   # 8 unit tests: majority, stroop math, status, payout/refund gates, refund split
npm run e2e  # full testnet run: both flows + both network rejections
```

Verified on Stellar testnet, 2026-12-26:

| Flow | Evidence |
|---|---|
| Chest A setup (2-of-3, master weight 0) | `GDMBVXIWKH3K6CGC6MLDZJBZUL23CCLOPE742VIKIQZQT5PS2T3VZECY`, tx `e7cde5a5…97ec9` |
| Contributions 60 + 40 XLM | tx `0c8a9f03…3bc`, `776c5c1d…7cb2` |
| 1-signature payout | **rejected by network: `tx_bad_auth`** |
| Majority payout +100 XLM | tx `a15b5cf1…c0371` |
| Chest B setup | `GDUNZ5EX5VSSSKQLRGXECVLNQMUEIZSXRNJMBWSCELKRSWHAMIBKCC3E`, tx `8d37e39d…f84` |
| Early refund | **rejected by network: `tx_too_early`** |
| Deadline refund 30 + 10 XLM | tx `f0ce2c4e…9cf3`, contributors repaid exactly |

Explorer: https://stellar.expert/explorer/testnet/tx/<hash>

## How it works

- `src/core.js` — pure logic (majority, deadline, refund split in stroops via
  BigInt), unit-tested, no network.
- `src/stellar.js` — official `@stellar/stellar-sdk`, Horizon testnet only:
  `createChest` (signers + thresholds + master weight 0), `contribute`,
  `fetchContributions` (live dashboard data), `majorityPayout`,
  `deadlineRefund` (timebound refund tx). Fee is 100,000 stroops/op because
  testnet is congested by bots bidding far above base fee.
- `src/main.js` + `index.html`/`style.css` — static EN/AR UI, no backend.

## Honest limitations

- Demo member keys live in one browser's localStorage so judges can try the
  full flow solo; a production version would have each member sign from their
  own wallet (the on-chain threshold enforcement is identical).
- Goal/deadline checks are app-level; the majority rule and refund earliest
  time are enforced by the network itself.
- The Friendbot seed stays in the chest as account reserve; only contributed
  amounts are paid out/refunded.
- A 63-second demo video was produced for the hackathon submission; it is
  linked from the submission page, not stored in this repository.

## License

MIT — see `LICENSE`.
