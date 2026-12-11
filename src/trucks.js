import { useCallback, useEffect, useRef, useState } from 'react';
import { auth } from './firebase';
import { WALLETS } from './lib';

const WALLET_LABEL = Object.fromEntries(WALLETS.map((w) => [w.key, w.label]));

// تسليم العربيات (تطبيق «مدقق • التحميل والتفريغ»): البيانات على سكريبت جوجل لوحده،
// والسكريبت بيتأكد إنك محاسب من حسابك هنا.
export const LU_API = 'https://script.google.com/macros/s/AKfycbzAiM8070GNCmLGOMYDeCHdf-cCMMFFJ3GIjpzznb5znOyWwAHlYZF1eRpqpju9-RoY/exec';

export async function luApi(action, data) {
  return (await luRaw(action, data)).state;
}
async function luRaw(action, data) {
  const idToken = await auth.currentUser?.getIdToken();
  if (!idToken) throw new Error('انتهت الجلسة - ادخل تاني');
  let r;
  try { r = await fetch(LU_API, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify({ auth: { kind: 'fb', idToken }, action, data: data || {} }) }); }
  catch { throw new Error(navigator.onLine ? 'سيرفر العربيات ما ردّش - حاول تاني كمان شوية' : 'مفيش نت'); }
  let j = null;
  try { j = await r.json(); } catch { throw new Error('سيرفر العربيات ما ردّش صح - حاول تاني كمان شوية'); }
  if (!j.ok) throw new Error(j.err || 'حصلت مشكلة');
  return j;
}

// صور العمليات (إيصالات وتحويلات) محفوظة على درايف سكريبت التحميل والتفريغ
const IMGS = new Map();
export function luImg(id) {
  if (!id) return Promise.resolve('');
  if (!IMGS.has(id)) IMGS.set(id, luRaw('img', { id }).then((j) => j.img || '').catch((e) => { IMGS.delete(id); throw e; }));
  return IMGS.get(id);
}

// «المحافظ المفعّلة للمحل» بتتبعت لسكريبت التحميل والتفريغ، والمندوب بيشوفها في «تحويل محفظة»
function walletsPayload(shops) {
  const out = [];
  (shops || []).forEach((s) => {
    const k = posKey(s.posUrl);
    if (!k) return;
    out.push({ posKey: k, wallets: (s.wallets || []).map((w) => ({ k: w, l: WALLET_LABEL[w] || w })) });
  });
  return out.sort((a, b) => a.posKey.localeCompare(b.posKey));
}
async function syncWallets(shops) {
  const list = walletsPayload(shops);
  if (!list.length) return;
  const sig = JSON.stringify(list);
  try { if (sessionStorage.getItem('mdq-lu-wsync') === sig) return; } catch { /* ignore */ }
  await luApi('a_wallets', { shops: list });
  try { sessionStorage.setItem('mdq-lu-wsync', sig); } catch { /* ignore */ }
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
export function useTrucks(enabled = true, every = 60000, shops = null) {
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
  // المحافظ: أول ما الشاشة تفتح، وكل ما إعدادات المحلات تتغير
  const wsig = shops ? JSON.stringify(walletsPayload(shops)) : '';
  useEffect(() => {
    if (!enabled || !shops) return;
    syncWallets(shops).catch(() => { /* هنحاول تاني المرة الجاية */ });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled, wsig]);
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

export const dayTxt = (d) => { const m = String(d || '').match(/^(\d{4})-(\d{2})-(\d{2})$/); return m ? `${+m[3]}/${+m[2]}` : d || ''; };
export const timeTxt = (t) => { const m = String(t || '').match(/^(\d{1,2}):(\d{2})/); if (!m) return t || ''; const h = +m[1]; return `${h % 12 || 12}:${m[2]} ${h < 12 ? 'ص' : 'م'}`; };
