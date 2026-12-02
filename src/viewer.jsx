// «👁 شاشة الكاشير»: الإدارة تشوف شاشة الكاشير زي ما هو شايفها دلوقتي (بيانات حقيقية وبتتحدّث لوحدها)،
// بس عرض بس: أي حفظ أو تسجيل بيترفض (VIEWONLY في fs.js) وسكريبتات جوجل مقفولة.
import { useEffect, useState } from 'react';
import { VIEWONLY, collection, doc, onSnapshot, orderBy, query } from './fs.js';
import { db } from './firebase';
import { DEFAULT_SHOP, MAIN_REG, shopForRegister } from './lib';
import { Spinner, useToast } from './ui.jsx';
import { logAct } from './activity.js';
import { Topbar } from './cashier/parts.jsx';
import Dash from './cashier/Dash.jsx';
import { usePendingTransfers } from './cashier/Transfers.jsx';

let state = null;
const subs = new Set();
const emit = () => subs.forEach((f) => f());
export function useViewer() {
  const [, set] = useState(0);
  useEffect(() => { const f = () => set((x) => x + 1); subs.add(f); return () => { subs.delete(f); }; }, []);
  return state;
}

let realFetch = null;
function blockScripts() {
  if (realFetch) return;
  realFetch = window.fetch;
  window.fetch = (url, ...rest) => {
    const u = String(url?.url || url || '');
    // الصور (قراية بس) مسموحة علشان صور التسليم تبان
    const isImg = typeof rest[0]?.body === 'string' && rest[0].body.includes('"action":"img"');
    if (!isImg && /script\.google(usercontent)?\.com/.test(u)) return Promise.reject(new Error('عرض بس · مفيش اتصال ببرنامج البيع'));
    return realFetch(url, ...rest);
  };
}
function unblockScripts() { if (realFetch) { window.fetch = realFetch; realFetch = null; } }

// shift: الوردية المفتوحة (فيها shopId وcashierUid وcashierName)
export function openViewer(shift, staff) {
  logAct('view_cashier', `اتفرج على شاشة ${shift.cashierName || 'الكاشير'}`, { shopId: shift.shopId, shiftId: shift.id });
  VIEWONLY.on = true;
  blockScripts();
  state = { shopId: shift.shopId, shiftId: shift.id, cashierUid: shift.cashierUid, cashierName: shift.cashierName || 'الكاشير', reg: shift.register || MAIN_REG, staff, key: Date.now() };
  emit();
}
export function closeViewer() {
  VIEWONLY.on = false;
  unblockScripts();
  state = null;
  emit();
}

export function ViewerApp({ v }) {
  const toast = useToast();
  const { shopId, shiftId, reg } = v;
  const [shop, setShop] = useState(undefined);
  const [pub, setPub] = useState(null);
  const [shift, setShift] = useState(undefined);
  const [entries, setEntries] = useState([]);
  const pending = usePendingTransfers(shopId);

  useEffect(() => {
    const a = onSnapshot(doc(db, 'shops', shopId), (s) => setShop(s.exists() ? { ...DEFAULT_SHOP, ...s.data(), id: s.id } : null), () => setShop(null));
    const b = onSnapshot(doc(db, 'shopsPublic', shopId), (s) => setPub(s.data() || null), () => {});
    const c = onSnapshot(doc(db, 'shifts', shiftId), (s) => setShift(s.exists() ? { id: s.id, ...s.data() } : null), () => setShift(null));
    const d = onSnapshot(query(collection(db, 'shifts', shiftId, 'entries'), orderBy('createdAt', 'desc')), (s) => setEntries(s.docs.map((x) => ({ id: x.id, ...x.data() }))), () => {});
    return () => { a(); b(); c(); d(); };
  }, [shopId, shiftId]);

  // أي محاولة حفظ: رسالة واحدة واضحة
  useEffect(() => {
    let last = 0;
    // بعد شوية علشان تيجي بعد رسالة «حصلت مشكلة» بتاعة الشاشة نفسها
    const f = () => { if (Date.now() - last > 1500) { last = Date.now(); setTimeout(() => toast('👁 عرض بس · مفيش حاجة بتتغير', 'err'), 250); } };
    window.addEventListener('mdq-view-blocked', f);
    return () => window.removeEventListener('mdq-view-blocked', f);
  }, [toast]);
  // لو الشاشة اتقفلت بأي طريقة نرجّع كل حاجة زي ما كانت
  useEffect(() => () => { if (state && state.key === v.key) closeViewer(); }, [v.key]);

  const only = () => toast('👁 عرض بس · مفيش حاجة بتتغير', 'err');
  const cashier = { id: v.cashierUid, name: v.cashierName, role: 'cashier', photo: pub?.photos?.[v.cashierUid] || null, color: (pub?.cashiers || []).find((c) => c.uid === v.cashierUid)?.color || null };
  const ended = shift && shift.status !== 'open';

  let body;
  if (shop === undefined || shift === undefined) body = <Spinner text="بنفتح شاشة الكاشير…" />;
  else if (!shop || !shift) body = <div className="wrap"><div className="card empty">مش لاقيين الوردية دي</div></div>;
  else {
    const rshop = shopForRegister(shop, reg);
    const active = entries.filter((e) => !e.deleted);
    const deleted = entries.filter((e) => e.deleted);
    const incoming = pending.filter((t) => t.toReg === reg && t.fromShiftId !== shiftId);
    const outgoing = pending.filter((t) => t.fromShiftId === shiftId);
    body = (
      <>
        {ended && <div className="wrap" style={{ paddingBottom: 0 }}><div className="alert ok small"><strong>الكاشير سلّم الوردية دي خلاص · ده آخر شكل كانت عليه</strong></div></div>}
        <div className="view-only">
          <Dash shop={rshop} fullShop={shop} shift={shift} entries={active} deleted={deleted} incoming={incoming} outgoing={outgoing} profile={cashier} onHandover={only} onReceive={only} onChat={only} />
        </div>
      </>
    );
  }

  return (
    <div>
      <div className="sbx-bar view-bar" role="status">
        <span className="sbx-tag">👁 عرض بس · مفيش حاجة بتتغير</span>
        <span className="sbx-name">شاشة {v.cashierName}{shop?.name ? ` · ${shop.name}` : ''}</span>
        <span className="tiny" style={{ opacity: 0.9 }}>بتتحدّث لوحدها أول ما الكاشير يسجّل حاجة</span>
        <span style={{ display: 'flex', gap: 8, marginInlineStart: 'auto' }}>
          <button type="button" className="btn sm" style={{ background: '#fff', color: '#0B6B8A' }} onClick={closeViewer}>اقفل ورجّعني</button>
        </span>
      </div>
      <span className="sbx-pill view-pill" aria-hidden="true">👁 عرض بس</span>
      <Topbar shopPub={pub} profile={cashier} steps={[{ title: 'الاستلام', n: 1, state: 'done' }, { title: 'العمليات', n: 2, state: 'on' }, { title: 'التسليم', n: 3, state: '' }]} onLogout={closeViewer} posUrl={shop?.posUrl} />
      {body}
    </div>
  );
}
