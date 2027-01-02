// مرتجعات أبو سمرة: الفرع بيعمل المرتجع من التطبيق المجمع، وهنا الكاشير بيطبعه على برنتر المحل.
// البيانات في سكريبت «دليل الموظفين» (Returns.gs) — نفس اسم الفرع اللي في إعدادات المحل (شروط التقفيل / جرد الوردية).
import { closeRulesOf } from './closeRules.js';

const DIR_URL = 'https://script.google.com/macros/s/AKfycbxUjxuVtROKO7MrxHtmBfzOxsjgwgfvWMVodCHxUdxuFszmgTyWMQFavjt82iJ8U0s/exec';
const KEY = 'b4d1771abd401101';

export const returnsStoreOf = (shop) => String(closeRulesOf(shop).store || shop?.name || '').trim();

async function call(action, data, timeoutMs = 45000) {
  const q = new URLSearchParams({ action, data: JSON.stringify({ key: KEY, ...data }) });
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), timeoutMs);
  let res;
  try { res = await fetch(`${DIR_URL}?${q}`, { signal: ctl.signal }); } catch { throw new Error('مفيش نت أو السيرفر مش بيرد'); } finally { clearTimeout(t); }
  let j;
  try { j = await res.json(); } catch { throw new Error('رد غريب من السيرفر'); }
  if (!j || j.ok !== true) {
    const e = new Error(j?.error === 'action غير معروف' || j?.error === 'مفتاح غلط' ? 'المرتجعات لسه مش شغالة على السيرفر' : (j?.error || 'حصلت مشكلة'));
    e.notReady = j?.error === 'action غير معروف' || j?.error === 'مفتاح غلط';
    throw e;
  }
  return j;
}

// المرتجعات اللي اتسلمت ولسه ما اتطبعتش + اللي اتطبعت آخر 3 أيام (بأصنافها) - من غير اللي اتخفى
export const shopReturns = (store) => call('retShift', { store });
// الكاشير طبع (أو طبع تاني)
// الكاشير أخفى المرتجع من غير طباعة
export const hideReturn = (store, id, by) => call('retHide', { store, id, by });
export const markPrinted = (store, id, by) => call('retPrinted', { store, id, by });

// الأصناف اللي كانت في المرتجع وما اتسلمتش ← { rep: [{name, qty}], wh: [{name, qty, note}] }
// المندوب: من «فروق الاستلام» («الاسم (4): مش كامل - اتلغى» أو «الاسم: 4 ← 0 (الفرع مسحه)»). المخزن: من «تعديلات المراجع» (to = 0).
export function droppedOf(r) {
  const rep = [];
  String(r?.recvNote || '').split(' • ').forEach((s) => {
    const m = s.match(/^(.+) \((\d+(?:\.\d+)?)\): مش كامل/) || s.match(/^(.+): (\d+(?:\.\d+)?) ← 0(?: |$)/);
    if (m) rep.push({ name: m[1].trim(), qty: Number(m[2]) });
  });
  const have = new Set([...(r?.lines || []), ...rep].map((l) => l.name)); // اتحذف ورجع تاني: ما يتكتبش محذوف
  const wh = (Array.isArray(r?.rvCh) ? r.rvCh : [])
    .filter((c) => c && c.name && Number(c.to) === 0 && Number(c.from) > 0 && !have.has(c.name))
    .map((c) => ({ name: c.name, qty: Number(c.from), note: String(c.note || '').trim() }));
  return { rep, wh };
}
