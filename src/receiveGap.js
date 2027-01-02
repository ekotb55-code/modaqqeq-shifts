// حساب «فرق الاستلام» (من غير واجهة): بيقارن تسليم اللي قبل بأرقام استلام اللي بعده.
import { billsTotal, inquiryFeeOf, machineKey, num, sameAsHanded, WALLETS } from './lib.js';

// الجانبي في الاستلام رقم ثابت من آخر تسليم. «لقيته مختلف» (بلاغ، مش تعديل) بيظهر بس لو المحل كان قافل بين التسليم والاستلام.
export const SIDE_GAP_HOURS = 2;
export const closedHours = (last, nowMs = Date.now()) => { const t = new Date(last?.at || NaN).getTime(); return Number.isFinite(t) ? Math.max(0, (nowMs - t) / 3600e3) : 0; };
// المحاسب قفل بالنيابة: محدش عدّ مع حد، فالبلاغ مسموح
export const canReportSide = (last, nowMs) => !!last?.shiftId && (!!last.forced || closedHours(last, nowMs) >= SIDE_GAP_HOURS);
export const sideStays = (last) => !last?.keepSide || last.keepSide === 'stay';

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

export const sideReportItem = (from, rep) => ({ kind: 'side', key: 'side', label: 'الجانبي', from: num(from), to: num(rep.found), money: r2(num(rep.found) - num(from)), unit: 'ج', report: true, hours: num(rep.hours), ...(rep.byStaff ? { byStaff: rep.byStaff } : {}) });

// قرار المحاسب على أرقام الاستلام نفسها:
// وافق → الرقم اللي لقاه. رفض → الأرقام ترجع زي ما اتسلّمت بالظبط.
// hand: تسليم الوردية اللي قبل (علشان رصيد كل رقم في فودافون كاش برقمين)
export function settleReceive(r, items, ok, { shop, hand } = {}) {
  const out = { ...r, bills: { ...(r.bills || {}) }, machines: (r.machines || []).map((m) => ({ ...m })), wallets: { ...(r.wallets || {}) } };
  (items || []).forEach((x) => {
    const val = num(ok ? x.to : x.from);
    if (x.kind === 'bill') out.bills[x.key] = val;
    if (x.kind === 'side') out.side = val;
    if (x.kind === 'machine') { const m = out.machines.find((y) => machineKey(y) === x.key); if (m) m.value = r2(val + num(x.explained)); }
    if (x.kind === 'wallet' && !ok) {
      const fee = inquiryFeeOf(shop, x.key);
      out.wallets[x.key] = r2(val - fee);
      if (r.walletParts?.[x.key]) {
        const pp = hand?.walletsTypedParts?.[x.key];
        const base = pp && r2(pp.reduce((a, v) => a + num(v), 0)) === val ? pp : r.walletParts[x.key].map((_, i) => (i ? 0 : val));
        out.walletParts = { ...(out.walletParts || {}), [x.key]: base.map((v, i) => r2(num(v) - (i ? 0 : fee))) };
      }
    }
  });
  if ((items || []).some((x) => x.kind === 'bill')) out.drawerTotal = billsTotal(out.bills);
  if (r.sideReport?.status === 'pending') out.sideReport = { ...r.sideReport, status: ok ? 'approved' : 'rejected' };
  return out;
}
// فيه أرقام لسه على اللي الكاشير كتبه رغم إن الطلب اترفض؟ (طلبات اترفضت قبل ما الرفض يرجّع الأرقام)
export const leftAfterReject = (r, items) => (items || []).filter((x) => {
  if (x.kind === 'bill') return num(r?.bills?.[x.key]) === num(x.to);
  if (x.kind === 'side') return num(r?.side) === num(x.to);
  if (x.kind === 'machine') { const m = (r?.machines || []).find((y) => machineKey(y) === x.key); return !!m && r2(num(m.value) - num(x.explained)) === num(x.to); }
  return x.kind === 'wallet' && num(r?.wallets?.[x.key]) === num(x.to);
});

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
  // بلاغ «لقيته مختلف»: الرقم في الاستلام ثابت، واللي لقاه متسجل لوحده لحد قرار المحاسب
  const rep = r.sideReport;
  if (!shop?.noSide && stays(h.keepSide) && rep?.status === 'pending' && num(rep.found) !== num(h.side)) {
    const i = items.findIndex((x) => x.kind === 'side');
    if (i >= 0) items.splice(i, 1);
    items.push(sideReportItem(h.side, rep));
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
  // الرفض رجّع الأرقام (reverted): لو كتب نفس الفرق تاني يبقى طلب جديد
  if (prev && !(prev.status === 'rejected' && prev.reverted) && sig(prev.items) === sig(items)) return null; // نفس الطلب اللي مستني أو اللي اترفض
  return {
    status: 'pending', items, applied, atMs: nowMs, afterStart: true, baseId: gapDoc?.status === 'pending' ? shift.id : null,
    fromShiftId: last.shiftId, fromCashier: last.cashierName || '', fromUid: last.cashierUid || '',
    toShiftId: shift.id, toCashier: shift.cashierName || '', toUid: shift.cashierUid || '', shopId: shift.shopId,
  };
}

export const gapText = (items) => (items || []).length
  ? items.map((x) => `${x.label}: ${num(x.from)} ← ${num(x.to)}`).join(' · ')
  : 'رجّع الأرقام زي ما اتسلّمت';
