// انستاباي والمحافظ اللي الكاشير بيسجلها مصروف كذا مرة في نفس الوردية: بتتجمع في بند واحد بإجمالي واحد
// (زي «تحويلات العملاء على محافظ صاحب المحل»)، علشان المحاسب يدخلها على السيستم مرة واحدة ومايتلخبطش.
// عرض بس: العمليات نفسها والحساب زي ما هم.
import { arNorm, num } from './lib.js';

// على الاسم من غير مسافات: «انستا باي» = «انستاباي»، و«فودافون كاش» جواها «فونكاش»
const WALLET_RE = /انستا|instapay|محفظ|فودافون|فونكاش|اورانجكاش|اورنجكاش|اتصالاتكاش|ويكاش|ويباي|vodafone|cash ?wallet/;
const squash = (t) => arNorm(t).replace(/\s+/g, '');
// الأنواع دي مش محافظ حتى لو الاسم فيه كلمة شبهها (مورد أو موظف)
const NOT_WALLET = ['supplier', 'advance', 'wage', 'delivery', 'refund', 'correction'];

// اسم البند لو العملية دي انستاباي أو محفظة، أو null
export function walletNameOf(e) {
  if (e.type === 'withdraw') return WALLET_RE.test(squash(e.sub)) ? e.sub : null;
  if (e.type !== 'expense' || NOT_WALLET.includes(e.kind)) return null;
  // «حاجة تانية»: الاسم هو اللي الكاشير كتبه
  const name = e.kind === 'other' ? e.note : [e.kindLabel, e.sub].filter(Boolean).join(' · ');
  return name && WALLET_RE.test(squash(name)) ? name : null;
}

// قايمة عمليات → صفوف: { e } لعملية لوحدها، أو { b } لبند متجمع.
// نفس الاسم + نفس الدرج + نفس مرة التعليم: اللي يتسجل بعد علامة ✓ بينزل في بند جديد، فالإجمالي اللي اتدخل مايتغيرش.
export function bundleOps(list) {
  const out = [];
  const map = new Map();
  list.forEach((e) => {
    const title = walletNameOf(e);
    if (!title) { out.push({ e }); return; }
    const key = ['b', e.type, e.kind || '', squash(title), e.src || '', e.posted ? 'p:' + (e.postBatch || '') : 'new'].join('|');
    if (!map.has(key)) { const row = { b: { id: key, title, src: e.src, posted: !!e.posted, parts: [] } }; map.set(key, row); out.push(row); }
    map.get(key).b.parts.push(e);
  });
  return out.map((r) => {
    if (!r.b) return r;
    if (r.b.parts.length === 1) return { e: r.b.parts[0] };
    return { b: { ...r.b, amount: Math.round(r.b.parts.reduce((a, e) => a + num(e.amount), 0) * 100) / 100 } };
  });
}
