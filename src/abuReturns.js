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
