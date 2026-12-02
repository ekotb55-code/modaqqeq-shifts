// رقم الوردية: رقم واحد متسلسل لكل المحلات اللي على التطبيق، بيبدأ من 100000.
// العداد في counters/shifts ({ next, ready }). أول ما حد من الإدارة يفتح التطبيق، الورديات القديمة
// كلها بتاخد أرقام بترتيب فتحها (الأقدم الأول)، وبعدها العداد بيبقى «جاهز» وكل وردية جديدة بتاخد الرقم اللي عليه الدور.
// وردية اتفتحت والنت قاطع بتاخد رقمها أول ما النت يرجع (من الكاشير أو من المحاسب، اللي يشوفها الأول).
import { useEffect } from 'react';
import { collection, doc, getDocs, runTransaction, writeBatch, SANDBOX, VIEWONLY } from './fs.js';
import { db } from './firebase';

export const SHIFT_NO_START = 100000;
const counterRef = () => doc(db, 'counters', 'shifts');
const offline = () => SANDBOX.on || VIEWONLY.on || (typeof navigator !== 'undefined' && navigator.onLine === false);

// شكل الرقم في الشاشات: 100012 (من غير فواصل علشان يتكتب في البحث زي ما هو)
export const shiftNoText = (s) => (s?.no ? String(s.no) : '');

const asking = new Set();
export async function ensureShiftNo(shiftId) {
  if (!shiftId || offline() || asking.has(shiftId)) return null;
  asking.add(shiftId);
  try {
    return await runTransaction(db, async (tx) => {
      const c = await tx.get(counterRef());
      if (!c.exists() || !c.data().ready) return null; // لسه الإدارة ما رقّمتش القديم
      const sRef = doc(db, 'shifts', shiftId);
      const s = await tx.get(sRef);
      if (!s.exists()) return null;
      if (s.data().no) return s.data().no;
      const n = Number(c.data().next) || SHIFT_NO_START;
      tx.update(counterRef(), { next: n + 1 });
      tx.update(sRef, { no: n });
      return n;
    });
  } catch (e) {
    console.warn('shift no', e?.code || e);
    return null;
  } finally {
    asking.delete(shiftId);
  }
}

// أي ورديات ظاهرة لسه مالهاش رقم (اتفتحت والنت قاطع مثلاً) بتاخد رقمها
export function useEnsureShiftNos(list) {
  const missing = (list || []).filter((s) => s && s.id && !s.no).map((s) => s.id).slice(0, 20).join(',');
  useEffect(() => {
    if (!missing) return undefined;
    const t = setTimeout(() => {
      missing.split(',').reduce((p, id) => p.then(() => ensureShiftNo(id)), Promise.resolve());
    }, 1500);
    return () => clearTimeout(t);
  }, [missing]);
}

// ترقيم الورديات القديمة مرة واحدة (الإدارة بس). لو اتقطع في النص بيكمّل من الأول المرة الجاية.
let backfilling = null;
export function backfillShiftNos() {
  if (offline()) return Promise.resolve(false);
  if (backfilling) return backfilling;
  backfilling = (async () => {
    try {
      const claimed = await runTransaction(db, async (tx) => {
        const c = await tx.get(counterRef());
        if (c.exists() && c.data().ready) return false;
        // ready:false بيوقّف الترقيم من أي جهاز تاني لحد ما القديم يخلص
        tx.set(counterRef(), { next: SHIFT_NO_START, ready: false, startedAt: new Date().toISOString() });
        return true;
      });
      if (!claimed) return false;
      const snap = await getDocs(collection(db, 'shifts'));
      const when = (s) => String(s.openedAtLocal || (s.openedAt?.toDate ? s.openedAt.toDate().toISOString() : '') || '');
      const list = snap.docs.map((d) => ({ id: d.id, ...d.data() })).sort((a, b) => when(a).localeCompare(when(b)) || a.id.localeCompare(b.id));
      for (let i = 0; i < list.length; i += 400) {
        const b = writeBatch(db);
        list.slice(i, i + 400).forEach((s, j) => b.update(doc(db, 'shifts', s.id), { no: SHIFT_NO_START + i + j }));
        await b.commit();
      }
      await runTransaction(db, async (tx) => {
        tx.set(counterRef(), { next: SHIFT_NO_START + list.length, ready: true, backfilled: list.length, doneAt: new Date().toISOString() });
      });
      return true;
    } catch (e) {
      console.warn('shift no backfill', e?.code || e);
      return false;
    } finally {
      backfilling = null;
    }
  })();
  return backfilling;
}
