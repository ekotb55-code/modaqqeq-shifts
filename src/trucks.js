import { useCallback, useEffect, useRef, useState } from 'react';
import { auth } from './firebase';

// تسليم العربيات (تطبيق «مدقق • التحميل والتفريغ»): البيانات على سكريبت جوجل لوحده،
// والسكريبت بيتأكد إنك محاسب من حسابك هنا.
export const LU_API = 'https://script.google.com/macros/s/AKfycbzAiM8070GNCmLGOMYDeCHdf-cCMMFFJ3GIjpzznb5znOyWwAHlYZF1eRpqpju9-RoY/exec';

export async function luApi(action, data) {
  const idToken = await auth.currentUser?.getIdToken();
  if (!idToken) throw new Error('انتهت الجلسة - ادخل تاني');
  let r;
  try { r = await fetch(LU_API, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify({ auth: { kind: 'fb', idToken }, action, data: data || {} }) }); }
  catch { throw new Error(navigator.onLine ? 'سيرفر العربيات ما ردّش - حاول تاني كمان شوية' : 'مفيش نت'); }
  let j = null;
  try { j = await r.json(); } catch { throw new Error('سيرفر العربيات ما ردّش صح - حاول تاني كمان شوية'); }
  if (!j.ok) throw new Error(j.err || 'حصلت مشكلة');
  return j.state;
}

// مفتاح الفرع من «لينك برنامج البيع»: اسم الموقع + اسم المحل، من غير https ولا login ولا /pos
// pos-assists.org/al-khaled/modern/login.php → pos-assists.org/al-khaled ، niche.mudaqqeq.com/pos → niche.mudaqqeq.com
// لازم يفضل زي posKey_ اللي في سكريبت التحميل والتفريغ بالظبط
const POS_SKIP = ['pos', 'modern', 'login', 'admin', 'app', 'ar', 'en'];
export function posKey(link) {
  let s = String(link || '').trim().toLowerCase();
  if (!s) return '';
  s = s.replace(/^[a-z]+:\/\//, '').replace(/[?#].*$/, '');
  const parts = s.split('/').filter(Boolean);
  if (!parts.length) return '';
  const host = parts[0].replace(/^www\./, '').replace(/:\d+$/, '');
  const seg = parts.slice(1).find((p) => !POS_SKIP.includes(p) && !/\.[a-z]{2,5}$/.test(p));
  return seg ? `${host}/${seg}` : host;
}

// الفرع في تطبيق الورديات اللي التسليم ده بتاعه: { shop } لو لقينا فرع واحد بس،
// { why } لو مفيش أو فيه أكتر من فرع بنفس اللينك (ساعتها مانحطهوش في فرع غلط)
export function shopOfClosing(c, allShops) {
  if (!c.posKey) return { why: c.shop ? `فرع «${c.shop}» مالوش «لينك البرنامج» في شيت التحميل والتفريغ` : 'المندوب مش مربوط بمحل في شيت التحميل والتفريغ' };
  const hits = (allShops || []).filter((s) => posKey(s.posUrl) === c.posKey);
  if (hits.length === 1) return { shop: hits[0] };
  if (!hits.length) return { why: 'مفيش فرع في الورديات بنفس لينك برنامج البيع' };
  return { why: `فيه ${hits.length} فروع في الورديات بنفس لينك برنامج البيع، راجع الربط` };
}

// حالة التحميل والتفريغ (التسليمات والعجز) - بتتحدث كل دقيقة والصفحة مفتوحة
export function useTrucks(enabled = true, every = 60000) {
  const [st, setSt] = useState(null);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const load = useCallback(async (quiet) => {
    try { setSt(await luApi('state')); setErr(''); }
    catch (e) { if (!quiet) setErr(e.message); }
  }, []);
  useEffect(() => {
    if (!enabled) return undefined;
    load();
    const t = setInterval(() => { if (!busyRef.current && !document.hidden) load(true); }, every);
    return () => clearInterval(t);
  }, [enabled, every, load]);
  // بيرجّع true لو العملية نجحت
  const run = useCallback(async (action, data, onErr) => {
    if (busyRef.current) return false;
    busyRef.current = true; setBusy(true);
    try { setSt(await luApi(action, data)); return true; }
    catch (e) { onErr?.(e.message); return false; }
    finally { busyRef.current = false; setBusy(false); }
  }, []);
  return { st, err, busy, load, run };
}
