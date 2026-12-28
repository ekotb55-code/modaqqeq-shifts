// حساب «فرق الاستلام» (من غير واجهة): بيقارن تسليم اللي قبل بأرقام استلام اللي بعده.
import { billsTotal, inquiryFeeOf, machineKey, num, sameAsHanded, WALLETS } from './lib.js';

const r2 = (n) => Math.round(n * 100) / 100;
const faceLabel = (f) => (num(f) < 1 ? `${num(f) * 100} قرش` : `${f} ج`);
const stays = (k) => !k || k === 'stay'; // الفلوس اللي راحت للمحل أو للأساسي مش بتتقارن

// الكاش بس (الفئات + الجانبي) — ده اللي بيأثر على العجز والزيادة مباشرة
export const gapCash = (items) => r2((items || []).filter((x) => x.kind === 'bill' || x.kind === 'side').reduce((a, x) => a + num(x.money), 0));

// تسليم الوردية اللي قبل بعد ما ناخد أرقام المستلم
export function patchedHandover(h, items) {
  const out = { ...h, bills: { ...(h.bills || {}) }, machines: (h.machines || []).map((m) => ({ ...m })), walletsTyped: { ...(h.walletsTyped || {}) } };
  (items || []).forEach((x) => {
    if (x.kind === 'bill') out.bills[x.key] = num(x.to);
    if (x.kind === 'side') out.side = num(x.to);
    if (x.kind === 'machine') { const m = out.machines.find((y) => machineKey(y) === x.key); if (m) m.value = num(x.to); }
    if (x.kind === 'wallet') {
      out.walletsTyped[x.key] = num(x.to);
      if (x.parts) out.walletsTypedParts = { ...(out.walletsTypedParts || {}), [x.key]: x.parts };
    }
  });
  out.drawerTotal = billsTotal(out.bills);
  return out;
}

// شحنات المندوب اللي كانت وصلت قبل الاستلام: مش فرق على اللي قبله
export const topupsOf = (entries) => (entries || []).filter((e) => e.fromReceive && e.type === 'topup' && !e.deleted)
  .reduce((m, e) => { const k = e.machineKey || machineKey(e); m[k] = r2((m[k] || 0) + num(e.amount)); return m; }, {});

// h: التسليم · r: الاستلام · topups: { machineKey: مبلغ }
export function diffHandReceive(h, r, shop, topups = {}) {
  if (!h || !r) return [];
  const items = [];
  if (stays(h.keepDrawer)) {
    [...new Set([...Object.keys(h.bills || {}), ...Object.keys(r.bills || {})])].sort((a, b) => num(b) - num(a)).forEach((f) => {
      const from = num(h.bills?.[f]); const to = num(r.bills?.[f]);
      if (from !== to) items.push({ kind: 'bill', key: String(f), label: `فئة ${faceLabel(f)}`, from, to, money: r2((to - from) * num(f)), unit: 'قطعة' });
    });
  }
  if (!shop?.noSide && stays(h.keepSide) && num(h.side) !== num(r.side)) {
    items.push({ kind: 'side', key: 'side', label: 'الجانبي', from: num(h.side), to: num(r.side), money: r2(num(r.side) - num(h.side)), unit: 'ج' });
  }
  (r.machines || []).filter((m) => !m.startZero).forEach((m) => {
    const key = machineKey(m);
    const was = (h.machines || []).find((x) => machineKey(x) === key);
    if (!was) return; // مكنة جديدة ماكانتش في التسليم
    const t = num(topups[key]);
    const from = num(was.value); const to = r2(num(m.value) - t);
    if (Math.abs(to - from) < 0.01) return;
    items.push({ kind: 'machine', key, label: `${m.machine} · ${m.account}`, from, to, money: r2(to - from), unit: 'ج', ...(t ? { explained: t } : {}) });
  });
  WALLETS.forEach((w) => {
    if (r.wallets?.[w.key] === undefined || r.walletModes?.[w.key] !== 'shop') return;
    const prev = h.walletsTyped?.[w.key] ?? h.wallets?.[w.key];
    if (prev === undefined) return;
    const from = num(prev); const to = num(r.wallets[w.key]);
    if (sameAsHanded(to, from, inquiryFeeOf(shop, w.key))) return;
    const parts = r.walletParts?.[w.key];
    items.push({ kind: 'wallet', key: w.key, label: w.label, from, to, money: r2(to - from), unit: 'ج', ...(parts ? { parts } : {}) });
  });
  return items;
}

const sig = (items) => (items || []).map((x) => `${x.kind}|${x.key}|${num(x.to)}`).sort().join(';');

// الكاشير عدّل الاستلام بعد ما الوردية بدأت: نرجّع الطلب اللي يتكتب على الوردية (editGap)، أو null لو مفيش حاجة جديدة.
// last: آخر تسليم على الدرج · gapDoc: طلب الاستلام الأول (لو كان فيه) · old: آخر طلب تعديل على الوردية
export function buildEditGap({ last, receive, shop, topups, gapDoc, old, shift, nowMs = Date.now() }) {
  if (!last?.shiftId || last.shiftId !== receive?.prevShiftId) return null;
  const applied = [...(old?.applied || []), ...(old?.status === 'approved' ? old.items || [] : [])];
  // اللي اتوافق عليه قبل كده بقى هو التسليم المعتمد
  const base = patchedHandover(last, [...(gapDoc?.status === 'approved' ? gapDoc.items || [] : []), ...applied]);
  const items = diffHandReceive(base, receive, shop, topups);
  const waiting = old?.status === 'pending' || gapDoc?.status === 'pending';
  if (!items.length && !waiting) return null;
  const prev = old && old.status !== 'approved' ? old : !old && gapDoc?.status !== 'approved' ? gapDoc : null;
  if (prev && sig(prev.items) === sig(items)) return null; // نفس الطلب اللي مستني أو اللي اترفض
  return {
    status: 'pending', items, applied, atMs: nowMs, afterStart: true, baseId: gapDoc?.status === 'pending' ? shift.id : null,
    fromShiftId: last.shiftId, fromCashier: last.cashierName || '', fromUid: last.cashierUid || '',
    toShiftId: shift.id, toCashier: shift.cashierName || '', toUid: shift.cashierUid || '', shopId: shift.shopId,
  };
}

export const gapText = (items) => (items || []).length
  ? items.map((x) => `${x.label}: ${num(x.from)} ← ${num(x.to)}`).join(' · ')
  : 'رجّع الأرقام زي ما اتسلّمت';
