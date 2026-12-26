import { addDoc, collection, deleteDoc, doc, getDoc, setDoc } from './fs.js';
import { app, auth, db } from './firebase';

// ───── Free "server" on Google Apps Script ─────
// 1. Photos: saved in Firestore first (works offline), then the script moves them to Google Drive (15 GB free)
//    and leaves only a pointer. Viewing a moved photo asks the script, which checks the viewer may read that shift.
// 2. Notifications when the app is closed: the app leaves a note in "outbox", the script sends it with
//    Firebase Cloud Messaging to the phones/computers that turned notifications on.
// Both values below are public (not secrets). Empty = the script isn't set up yet → everything stays as before.
export const CLOUD = {
  url: 'https://script.google.com/macros/s/AKfycbwOUayDsXPiUJPCXfE6JQWzMfKdWXbaDHNbvKv7qhrEkzcGSLHervdq5NzDZirfFg/exec',
  vapid: 'BLjJGVLg7Xai6GfNce7TgSfgIpE4KGrXvdCKwfJXf6dTstN-jnYS9IGayqTTJstr8tYgP6JWFwZQ5DUPM3iVanA',
};
export const cloudReady = () => !!CLOUD.url;

// ── photos ──
// Adds a photo document to a write batch, plus a ticket so the script moves it to Drive.
export function setPhoto(batch, shiftId, payload) {
  const ref = doc(collection(db, 'shifts', shiftId, 'photos'));
  batch.set(ref, payload);
  if (cloudReady() && payload.data && auth.currentUser) batch.set(doc(collection(db, 'photoQueue')), { path: ref.path, uid: auth.currentUser.uid, atMs: Date.now() });
  return ref;
}

// The image to show for a photo document: the data itself, or a pointer the <img> helpers know how to load.
// صورة في Drive: «fs:المسار#رقم الملف» — الموبايل بيجيبها من Drive على طول من غير السكريبت (مابتصرفش من حد جوجل).
// صورة منقولة من تسليم الوردية اللي قبل (ref): بتتجاب من مكانها الأصلي
export const photoSrc = (shiftId, p) => (p?.data ? p.data : p?.driveId ? `fs:shifts/${shiftId}/photos/${p.id}#${p.driveId}` : p?.ref ? `fs:${p.ref}` : null);

// «fs:…» → { path, driveId }
export function parsePtr(src) {
  const [path, driveId = ''] = String(src).slice(3).split('#');
  return { path, driveId: /^[\w-]{10,}$/.test(driveId) ? driveId : '' };
}
// لينك الصورة على Drive (بيشتغل لما فولدر الصور يبقى «أي حد معاه اللينك»)
export const driveImgUrl = (id) => `https://lh3.googleusercontent.com/d/${id}=w1600`;
const driveThumbUrl = (id) => `https://drive.google.com/thumbnail?id=${id}&sz=w1600`;

// ── طابور تحميل: صورتين بس في نفس الوقت (كل الصور مرة واحدة بتخلّي جوجل يرفضها) ──
function makeQueue(max) {
  const waiting = [];
  let running = 0;
  const next = () => {
    while (running < max && waiting.length) {
      const { job, res, rej } = waiting.shift();
      running += 1;
      Promise.resolve().then(job).then(res, rej).finally(() => { running -= 1; next(); });
    }
  };
  return (job) => new Promise((res, rej) => { waiting.push({ job, res, rej }); next(); });
}
const driveQueue = makeQueue(2);
const scriptQueue = makeQueue(2);
const pause = (ms) => new Promise((r) => setTimeout(r, ms));
const isOffline = () => typeof navigator !== 'undefined' && navigator.onLine === false;

// لو Drive فشل كذا صورة ورا بعض: بنفضل نجرّبه مع كل صورة، بس مرة واحدة من غير استنى
let driveFails = 0;
// بيجرّب عنوان ورا عنوان لحد ما واحد ينجح؛ tryUrl بترمي خطأ لو فشلت
async function driveTry(id, tryUrl) {
  const urls = driveFails >= 3 ? [driveImgUrl(id)] : [driveImgUrl(id), driveThumbUrl(id), driveImgUrl(id)];
  let last;
  for (let i = 0; i < urls.length; i += 1) {
    if (isOffline()) throw new Error('Failed to fetch');
    if (i === 2) await pause(1500);
    try { const v = await tryUrl(urls[i]); driveFails = 0; return v; } catch (e) {
      last = e;
      if (/timeout/.test(String(e?.message))) break; // النت بطيء: التكرار مش هيفيد
    }
  }
  driveFails += 1;
  throw last;
}
// بيحمّل الصورة من Drive كصورة عادية ويرجّع اللينك اللي اشتغل
const loadImg = (url) => new Promise((res, rej) => {
  const im = new Image();
  const t = setTimeout(() => { im.onload = null; im.onerror = null; im.src = ''; rej(new Error('timeout')); }, 30000);
  im.referrerPolicy = 'no-referrer';
  im.onload = () => { clearTimeout(t); res(url); };
  im.onerror = () => { clearTimeout(t); rej(new Error('drive')); };
  im.src = url;
});

// ── الصور اللي اتفتحت قبل كده بتتحفظ على الجهاز (IndexedDB): تتفتح تاني من غير نت ومن غير طلبات ──
const IDB_MAX = 120; // آخر 120 صورة بس
let idbP = null;
function idb() {
  if (!idbP) {
    idbP = new Promise((res) => {
      try {
        const r = indexedDB.open('mdq-photos', 1);
        r.onupgradeneeded = () => r.result.createObjectStore('p');
        r.onsuccess = () => res(r.result);
        r.onerror = () => res(null);
      } catch { res(null); }
    });
  }
  return idbP;
}
async function idbGet(key) {
  const d = await idb();
  if (!d) return null;
  return new Promise((res) => {
    try {
      const r = d.transaction('p').objectStore('p').get(key);
      r.onsuccess = () => res(r.result?.d || null);
      r.onerror = () => res(null);
    } catch { res(null); }
  });
}
async function idbPut(key, data) {
  const d = await idb();
  if (!d || !data || !String(data).startsWith('data:')) return;
  try {
    const st = d.transaction('p', 'readwrite').objectStore('p');
    st.put({ d: data, at: Date.now() }, key);
    const all = st.getAll();
    const keys = st.getAllKeys();
    keys.onsuccess = () => {
      if (keys.result.length <= IDB_MAX) return;
      const rows = keys.result.map((k, i) => [k, all.result?.[i]?.at || 0]).sort((a, b) => a[1] - b[1]);
      rows.slice(0, rows.length - IDB_MAX).forEach(([k]) => st.delete(k));
    };
  } catch { /* ignore */ }
}

// سبب إن الصورة مافتحتش، بكلمة واحدة (الرسالة بالعربي في ui.jsx)
export function photoErrReason(err) {
  const m = String(err?.message || err || '');
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return 'offline';
  // ضغط لحظي (طلبات كتير في نفس الوقت) غير الحد اليومي اللي بيستنى 24 ساعة
  if (/short time|per second|simultaneous|Bandwidth|rate limit/i.test(m)) return 'busy';
  if (/too many times|quota|Service invoked/i.test(m)) return 'quota';
  if (/^deleted/.test(m)) return 'deleted';
  if (/^denied/.test(m)) return 'denied';
  if (/^(no file|bad request)/.test(m)) return 'missing';
  if (/Failed to fetch|NetworkError|Load failed|network|timeout|aborted/i.test(m) || err?.name === 'TypeError') return 'net';
  return 'server';
}

const blobToData = (b) => new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(r.result); r.onerror = rej; r.readAsDataURL(b); });
const withTimeout = (p, ms) => Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), ms))]);

// بيرجع صورة أي «fs:…» كـ data (للمشاركة PDF/صورة، وكاحتياطي لما Drive المباشر مايفتحش):
// 1) من الجهاز  2) من Drive على طول  3) من السكريبت (بيصرف طلب من حد جوجل)
// skipDrive: لسه مجرّبين Drive حالًا وفشل، فنروح للسكريبت على طول
const cache = new Map();
export function fetchPhoto(src, { skipDrive = false } = {}) {
  if (!src || !src.startsWith('fs:')) return Promise.resolve(src);
  const { path, driveId } = parsePtr(src);
  if (cache.has(path)) return cache.get(path);
  const p = (async () => {
    const saved = await idbGet(path);
    if (saved) return saved;
    if (!skipDrive) {
      const id = driveId || (await refDriveId(path));
      if (id && typeof id === 'object') { idbPut(path, id.data); return id.data; } // الصورة لسه في Firebase
      if (id) {
        try {
          const d = await driveQueue(() => driveTry(id, async (url) => {
            const r = await withTimeout(fetch(url, { mode: 'cors', credentials: 'omit' }), 30000);
            if (!r.ok || !/^image\//.test(r.headers.get('content-type') || '')) throw new Error('drive ' + r.status);
            return blobToData(await r.blob());
          }));
          idbPut(path, d);
          return d;
        } catch { /* نكمّل بالسكريبت */ }
      }
    }
    return scriptQueue(() => scriptPhoto(path));
  })();
  cache.set(path, p);
  p.catch(() => cache.delete(path));
  return p;
}
// الصورة من السكريبت (بيتأكد إن اللي بيتفرج مسموحله يشوف الوردية)
async function scriptPhoto(path) {
  if (!cloudReady()) throw new Error('cloud not ready');
  if (!auth.currentUser) throw new Error('denied login');
  const idToken = await auth.currentUser.getIdToken();
  const r = await withTimeout(fetch(CLOUD.url, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify({ action: 'img', path, idToken }) }), 60000);
  let j;
  try { j = await r.json(); } catch { throw new Error('server ' + r.status); }
  if (!j.ok) throw new Error(j.error || 'failed');
  idbPut(path, j.data);
  return j.data;
}
// صورة منقولة من الوردية اللي قبل: بنقرا مكانها الأصلي من Firebase علشان نعرف رقمها في Drive
async function refDriveId(path) {
  try {
    const s = await getDoc(doc(db, path));
    const p = s.exists() ? s.data() : null;
    if (p?.data) return { data: p.data };
    return p?.driveId || '';
  } catch { return ''; }
}

// للعرض على الشاشة: لينك Drive بعد ما نتأكد إنه فتح، أو data
// alive: لو الشاشة اتقفلت قبل ما الدور ييجي، الصورة مابتتحمّلش
export async function photoForView(src, alive = () => true) {
  if (!src || !src.startsWith('fs:')) return { src, direct: false };
  const { path, driveId } = parsePtr(src);
  const saved = await idbGet(path);
  if (saved) return { src: saved, direct: false };
  const id = driveId || (await refDriveId(path));
  if (id && typeof id === 'object') return { src: id.data, direct: false };
  if (id) {
    try {
      const url = await driveQueue(() => (alive() ? driveTry(id, loadImg) : null));
      return { src: url, direct: !!url };
    } catch { /* Drive مافتحش: نروح للسكريبت */ }
  }
  if (!alive()) return { src: null, direct: false };
  return { src: await fetchPhoto(src, { skipDrive: !!id }), direct: false };
}
export function forgetPhoto(src) { if (src?.startsWith('fs:')) cache.delete(parsePtr(src).path); }

// ── notifications ──
// to: 'staff' (accountants of the shop) or 'cashier' (toUid).
export function pushEvent({ type, shopId, shiftId, to, toUid = null, title, body = '', holder = '' }) {
  if (!cloudReady() || !auth.currentUser) return;
  addDoc(collection(db, 'outbox'), {
    type, shopId: shopId || null, shiftId: shiftId || null, to, toUid, title: String(title).slice(0, 120), body: String(body || '').slice(0, 240),
    byUid: auth.currentUser.uid, atMs: Date.now(), ...(holder ? { holder } : {}),
  }).catch(() => {});
}

const devId = () => { try { let d = localStorage.getItem('mdq-dev'); if (!d) { d = Math.random().toString(36).slice(2, 10); localStorage.setItem('mdq-dev', d); } return d; } catch { return 'x'; } };
export const pushOn = () => { try { return localStorage.getItem('mdq-push-ok') === '1'; } catch { return false; } };

// Asks Firebase for this device's notification address and saves it, so the script can reach it.
export async function registerPush(uid) {
  if (!cloudReady() || !CLOUD.vapid || !uid || !('Notification' in window) || Notification.permission !== 'granted') return false;
  try {
    const { getMessaging, getToken, isSupported } = await import('firebase/messaging');
    if (!(await isSupported())) return false;
    const reg = await navigator.serviceWorker?.ready;
    if (!reg) return false;
    const token = await getToken(getMessaging(app), { vapidKey: CLOUD.vapid, serviceWorkerRegistration: reg });
    if (!token) return false;
    await setDoc(doc(db, 'pushTokens', `${uid}_${devId()}`), { uid, token, device: /Android|iPhone|iPad|Mobile/i.test(navigator.userAgent) ? 'mobile' : 'desktop', atMs: Date.now() });
    try { localStorage.setItem('mdq-push-ok', '1'); } catch { /* ignore */ }
    return true;
  } catch (e) { console.warn('push', e); return false; }
}
// On logout: this device stops getting this person's notifications.
export function unregisterPush(uid) {
  try { localStorage.removeItem('mdq-push-ok'); } catch { /* ignore */ }
  if (!uid) return Promise.resolve();
  return deleteDoc(doc(db, 'pushTokens', `${uid}_${devId()}`)).catch(() => {});
}
