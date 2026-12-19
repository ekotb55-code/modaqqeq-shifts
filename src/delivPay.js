import { auth } from './firebase';
import { CLOUD } from './cloud.js';
import { closeRulesOf, nightState } from './closeRules.js';
import { todayKey, toDate } from './lib';

// 🛵 قبض الدليفري (shops/{id}.deliveryPay) — الحساب كله على السيرفر (apps-script/Code.gs → delivDue_)
// من «تقرير رسوم التوصيل» في برنامج البيع، من غير حضور وانصراف: كل فاتورة عليها رسوم توصيل = أوردر،
// واللي بالساعة بيتحسب من قبل أول أوردر بربع ساعة لحد ساعة القبض.
// الكاشير بتاع وردية الليل بس اللي بيصرف، ومايقدرش يصرف أكتر من المستحق. الساعات بعد الانصراف، والأوردرات في أي وقت.
export const DELIV_MODES = { hour: 'بالساعة', order: 'بالأوردر', both: 'بالساعة والأوردر', pct: 'نسبة من قيمة التوصيل' };
export const DELIV_DEF = { on: false, mode: 'order', hour: '', order: '', pct: '', count: 1, since: '' };
export const delivPayOf = (shop) => ({ ...DELIV_DEF, ...(shop?.deliveryPay || {}) });

// الوردية دي ليلية؟ (نفس معاد «الوردية الليلية بتفتح الساعة» اللي في شروط التقفيل)
export function delivNightOk(shop, shift, now = new Date()) {
  const cr = closeRulesOf(shop);
  const opened = toDate(shift?.openedAt) || (shift?.openedAtLocal ? new Date(shift.openedAtLocal) : null);
  return nightState({ ...cr, nightOn: true }, now, opened).isNight;
}
// درج الدليفري نفسه مايصرفش قبض الدليفري
export const delivRegOk = (shop, shift) => (shop?.registers || []).find((r) => r.id === shift?.register)?.kind !== 'delivery';

export const DELIV_ERR = {
  off: 'قبض الدليفري مقفول في إعدادات المحل',
  noconn: 'المحل مش مربوط ببرنامج البيع',
  poslogin: 'الدخول على برنامج البيع ما نجحش',
  posfmt: 'حساب الربط مش شايف «تقرير رسوم التوصيل» في برنامج البيع',
  pos: 'برنامج البيع مش بيرد',
  fs: 'مش قادرين نقرا الورديات',
  login: 'سجّل دخول تاني',
  role: 'مالكش صلاحية',
  shop: 'المحل ده مش من محلاتك',
  net: 'مفيش نت أو السيرفر مش بيرد',
};

export async function fetchDelivDue(shopId, timeoutMs = 90000) {
  if (!CLOUD.url || !auth.currentUser) return { ok: false, error: 'login' };
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    const idToken = await auth.currentUser.getIdToken();
    const r = await fetch(CLOUD.url, { method: 'POST', signal: ctl.signal, headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify({ action: 'delivDue', shopId, idToken }) });
    const j = await r.json();
    return j && typeof j === 'object' ? j : { ok: false, error: 'net' };
  } catch { return { ok: false, error: 'net' }; } finally { clearTimeout(t); }
}

export const delivErrText = (j) => DELIV_ERR[j?.error] || 'حصلت مشكلة في الحساب';
// الأخطاء اللي معناها «البرنامج أو النت مش بيرد»: القبض بيتسجل مصروف عادي ويتطابق بعدين
export const delivSoftErr = (j) => ['pos', 'poslogin', 'net', 'fs'].includes(j?.error);
export const hm = (ms) => (ms ? new Date(ms).toLocaleTimeString('ar-EG', { hour: 'numeric', minute: '2-digit' }) : '—');
export const dayLabel = (day) => (day === todayKey() ? 'النهارده' : day === todayKey(new Date(Date.now() - 864e5)) ? 'امبارح' : new Date(day + 'T12:00:00').toLocaleDateString('ar-EG', { weekday: 'long', day: 'numeric', month: 'numeric' }));
export const dayOfMs = (ms) => dayLabel(todayKey(new Date(ms)));
