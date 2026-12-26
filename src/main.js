import {
  StellarSdk, friendbotFund, createChest, contribute, fetchContributions,
  majorityPayout, deadlineRefund, explorerTx, explorerAccount,
} from "./stellar.js";
import { chestStatus, canPayout, canRefund, goalProgress, majorityThreshold } from "./core.js";

const $ = (id) => document.getElementById(id);
const store = {
  get: () => JSON.parse(localStorage.getItem("divers-chest") || "null"),
  set: (v) => localStorage.setItem("divers-chest", JSON.stringify(v)),
};
let state = store.get(); // {chest, goal, deadlineMs, members:[{name,secret}], beneficiary}
let chain = { contributions: [], payouts: [] };

const I18N = {
  ar: { title: "صندوق جماعي لا يُفتح إلا بالأغلبية", subtitle: "تجمع العائلة أو الفريق أو النادي مبلغ XLM نحو هدف. مفتاح الصندوق الرئيسي معطّل وكل عضو موقّع، فتفرض شبكة Stellar القاعدة نفسها: لا تتحرك الأموال إلا بتوقيع الأغلبية — للمستفيد إن اكتمل الهدف، أو عودة للمساهمين بعد المهلة إن لم يكتمل.", create: "١ · إنشاء صندوق", goal: "الهدف (XLM شبكة اختبار)", deadline: "المهلة (دقائق من الآن)", members: "الأعضاء", createBtn: "إنشاء الصندوق وأعضاء تجريبيين (مجانًا)", createHint: "مفاتيح الأعضاء التجريبية تُولّد في متصفحك وتُحفظ محليًا. شبكة اختبار فقط — لا تستخدمها مع أموال حقيقية أبدًا.", dash: "٢ · لوحة الصندوق الحية (من شبكة الاختبار)", status: "الحالة", raised: "المجموع / الهدف", threshold: "الأغلبية المطلوبة", timeLeft: "الوقت حتى المهلة", contributions: "المساهمات على السلسلة", payouts: "الصرف والاسترداد على السلسلة", refresh: "↻ تحديث من السلسلة", act: "٣ · المساهمة والموافقة", beneficiary: "حساب المستفيد (شبكة اختبار)", payoutBtn: "صرف بالأغلبية للمستفيد", refundBtn: "استرداد بعد المهلة للمساهمين", actHint: "علّم «موافقة» لكل عضو موافق. بأقل من الأغلبية ترفض شبكة Stellar المعاملة نفسها — جرّب.", log: "النشاط", footer: "بُني لمسابقة Stellar Hacks: Full Orbit · شبكة اختبار فقط · مفتوح المصدر" },
};
let lang = "en";
$("langBtn").onclick = () => {
  lang = lang === "en" ? "ar" : "en";
  document.documentElement.lang = lang;
  document.documentElement.dir = lang === "ar" ? "rtl" : "ltr";
  $("langBtn").textContent = lang === "en" ? "العربية" : "English";
  document.querySelectorAll("[data-i18n]").forEach((el) => {
    const k = el.dataset.i18n;
    if (!el.dataset.en) el.dataset.en = el.textContent;
    el.textContent = lang === "ar" ? (I18N.ar[k] || el.dataset.en) : el.dataset.en;
  });
  renderMembers();
};

function log(msg, hash) {
  const li = document.createElement("li");
  li.textContent = msg + " ";
  if (hash) {
    const a = document.createElement("a");
    a.href = explorerTx(hash); a.target = "_blank"; a.textContent = "tx ↗";
    li.appendChild(a);
  }
  $("log").prepend(li);
}
async function busy(btn, fn) {
  btn.disabled = true;
  try { await fn(); } catch (e) { log("⚠️ " + e.message); } finally { btn.disabled = false; }
}
const memberKeypairs = () => state.members.map((m) => StellarSdk.Keypair.fromSecret(m.secret));
const raisedXlm = () =>
  chain.contributions.reduce((a, c) => a + Number(c.amountXlm), 0) -
  chain.payouts.reduce((a, p) => a + Number(p.amountXlm), 0);
const approvals = () =>
  [...document.querySelectorAll(".approve input:checked")].map((el) => memberKeypairs()[Number(el.dataset.i)]);

async function refresh() {
  if (!state) return;
  chain = await fetchContributions(state.chest);
  const raised = raisedXlm().toFixed(7).replace(/\.?0+$/, "");
  const paidOut = chain.payouts.length > 0;
  const status = chestStatus({ goalXlm: state.goal, balanceXlm: raised, deadlineMs: state.deadlineMs, nowMs: Date.now(), paidOut });
  $("status").textContent = status;
  $("raised").textContent = `${raised} / ${state.goal} XLM`;
  $("threshold").textContent = `${majorityThreshold(state.members.length)} of ${state.members.length}`;
  const mins = Math.max(0, Math.round((state.deadlineMs - Date.now()) / 60000));
  $("timeLeft").textContent = Date.now() >= state.deadlineMs ? "passed" : `~${mins} min`;
  $("barFill").style.width = goalProgress(state.goal, raised) + "%";
  $("chestAddr").innerHTML = `Chest: <a target="_blank" href="${explorerAccount(state.chest)}">${state.chest}</a>`;
  const nameOf = (addr) => state.members.find((m) => StellarSdk.Keypair.fromSecret(m.secret).publicKey() === addr)?.name || addr.slice(0, 8) + "…";
  $("contribList").innerHTML = chain.contributions.map((c) =>
    `<li>${nameOf(c.address)} → ${c.amountXlm} XLM · <a target="_blank" href="${explorerTx(c.txHash)}">tx ↗</a></li>`).join("") || "<li>—</li>";
  $("payoutList").innerHTML = chain.payouts.map((p) =>
    `<li>${p.amountXlm} XLM → ${nameOf(p.address)} · <a target="_blank" href="${explorerTx(p.txHash)}">tx ↗</a></li>`).join("") || "<li>—</li>";
}

function renderMembers() {
  if (!state) return;
  $("dashCard").classList.remove("hidden");
  $("actCard").classList.remove("hidden");
  $("beneficiary").value = state.beneficiary || "";
  $("memberRows").innerHTML = state.members.map((m, i) => `
    <div class="member">
      <span><strong>${m.name}</strong><br><span class="mono">${StellarSdk.Keypair.fromSecret(m.secret).publicKey().slice(0, 12)}…</span></span>
      <input type="number" id="amt${i}" value="40" min="1" />
      <button type="button" data-contrib="${i}">${lang === "ar" ? "ساهم" : "Contribute"}</button>
      <label class="approve"><input type="checkbox" data-i="${i}" /> ${lang === "ar" ? "موافقة" : "approve"}</label>
    </div>`).join("");
  document.querySelectorAll("[data-contrib]").forEach((btn) => {
    btn.onclick = () => busy(btn, async () => {
      const i = Number(btn.dataset.contrib);
      const { txHash } = await contribute({
        memberKeypair: memberKeypairs()[i], chestPublicKey: state.chest,
        amountXlm: $("amt" + i).value,
      });
      log(`${state.members[i].name} contributed ${$("amt" + i).value} XLM`, txHash);
      await refresh();
    });
  });
}

$("createBtn").onclick = (e) => busy(e.target, async () => {
  const n = Number($("memberCount").value);
  const names = ["Salem", "Noura", "Khalid", "Mariam", "Yousef"];
  const members = Array.from({ length: n }, (_, i) => {
    const kp = StellarSdk.Keypair.random();
    return { name: names[i], secret: kp.secret(), publicKey: kp.publicKey() };
  });
  log("Funding demo members via Friendbot…");
  for (const m of members) await friendbotFund(m.publicKey);
  const beneficiary = StellarSdk.Keypair.random();
  await friendbotFund(beneficiary.publicKey());
  const { chestPublicKey, threshold, setupTxHash } = await createChest({
    memberPublicKeys: members.map((m) => m.publicKey),
  });
  state = {
    chest: chestPublicKey, goal: $("goal").value,
    deadlineMs: Date.now() + Number($("deadlineMin").value) * 60000,
    members: members.map(({ name, secret }) => ({ name, secret })),
    beneficiary: beneficiary.publicKey(),
  };
  store.set(state);
  log(`Chest created. Majority = ${threshold} of ${n}. Master key disabled.`, setupTxHash);
  renderMembers();
  await refresh();
});

$("refreshBtn").onclick = (e) => busy(e.target, refresh);

$("payoutBtn").onclick = (e) => busy(e.target, async () => {
  await refresh();
  const raised = raisedXlm().toFixed(7).replace(/\.?0+$/, "");
  const check = canPayout({ goalXlm: state.goal, balanceXlm: raised, approvals: approvals().length, memberCount: state.members.length, paidOut: chain.payouts.length > 0 });
  if (!check.ok) log("Payout blocked: " + check.reason + " (submitting anyway would be rejected on-chain)");
  const { txHash } = await majorityPayout({
    chestPublicKey: state.chest, beneficiary: $("beneficiary").value.trim(),
    amountXlm: raised, approverKeypairs: approvals(),
  });
  log(`Majority payout of ${raised} XLM sent`, txHash);
  await refresh();
});

$("refundBtn").onclick = (e) => busy(e.target, async () => {
  await refresh();
  const raised = raisedXlm().toFixed(7).replace(/\.?0+$/, "");
  const check = canRefund({ goalXlm: state.goal, balanceXlm: raised, deadlineMs: state.deadlineMs, nowMs: Date.now(), approvals: approvals().length, memberCount: state.members.length, paidOut: chain.payouts.length > 0 });
  if (!check.ok) log("Refund blocked: " + check.reason);
  const { txHash, split } = await deadlineRefund({
    chestPublicKey: state.chest, contributions: chain.contributions,
    balanceXlm: raised, deadlineMs: state.deadlineMs, approverKeypairs: approvals(),
  });
  log(`Deadline refund sent to ${split.length} contributors`, txHash);
  await refresh();
});

if (state) { renderMembers(); refresh().catch((err) => log("⚠️ " + err.message)); }
setInterval(() => { if (state) refresh().catch(() => {}); }, 30000);
