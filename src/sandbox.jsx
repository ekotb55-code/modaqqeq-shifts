// «🧪 جرّب شاشة الكاشير»: شاشة الكاشير بإعدادات محل حقيقي، بس كل حاجة بتتكتب في نسخة في الذاكرة (fs.js)
// ومفيش أي حاجة بتوصل لقاعدة البيانات ولا للسكريبتات. لما التجربة تتقفل النسخة بتتمسح.
import { useEffect, useMemo, useState } from 'react';
import { collection, doc, getDoc, onSnapshot, orderBy, query, sandboxNow, sandboxNewId, sandboxStart, sandboxStop } from './fs.js';
import { db } from './firebase';
import { DEFAULT_SHOP, MAIN_REG, billsTotal, emptyBills, num, shopForRegister, todayKey, walletModesOf } from './lib';
import { Modal, Spinner, useToast } from './ui.jsx';
import { logAct } from './activity.js';
import { Topbar } from './cashier/parts.jsx';
import Receive from './cashier/Receive.jsx';
import Dash from './cashier/Dash.jsx';
import Handover from './cashier/Handover.jsx';
import { ShiftDetail } from './staff/Review.jsx';

// ───────── حالة التجربة (مفتوحة ولا لأ) ─────────
let state = null;
const subs = new Set();
const emit = () => subs.forEach((f) => f());
export function useSandbox() {
  const [, set] = useState(0);
  useEffect(() => { const f = () => set((x) => x + 1); subs.add(f); return () => { subs.delete(f); }; }, []);
  return state;
}

// أثناء التجربة: أي طلب لسكريبتات جوجل (برنامج البيع، الجرد، الصور) بيتوقف
let realFetch = null;
function blockScripts() {
  if (realFetch) return;
  realFetch = window.fetch;
  window.fetch = (url, ...rest) => {
    const u = String(url?.url || url || '');
    // الصور (قراية بس) مسموحة علشان صور التسليم تبان
    const isImg = typeof rest[0]?.body === 'string' && rest[0].body.includes('"action":"img"');
    if (!isImg && /script\.google(usercontent)?\.com/.test(u)) return Promise.reject(new Error('وضع التجربة · مفيش اتصال ببرنامج البيع'));
    return realFetch(url, ...rest);
  };
}
function unblockScripts() { if (realFetch) { window.fetch = realFetch; realFetch = null; } }
const cleanDrafts = () => {
  try { Object.keys(localStorage).filter((k) => k.startsWith('mdq-draft') && k.includes('sbx')).forEach((k) => localStorage.removeItem(k)); } catch { /* ignore */ }
};

// shop: المحل الحقيقي (من الإعداد)، pub: shopsPublic بتاعه، start: 'receive' أو 'middle'، staff: حساب اللي بيجرّب
export function openSandbox({ shop, pub, start, staff }) {
  const id = shop.id;
  const base = { ...DEFAULT_SHOP, ...shop };
  delete base.id;
  // جرد الوردية وشروط القفل بيكلّموا برنامج البيع: مقفولين في التجربة
  const s = {
    ...base, openShift: null, openShifts: {},
    shiftJard: { ...(base.shiftJard || {}), on: false },
    closeRules: { ...(base.closeRules || {}), orders: false, nightOn: false },
  };
  const cashier = { id: `sbx-${Date.now().toString(36)}`, name: 'كاشير تجربة', role: 'cashier', shopIds: [id], color: '#A07CFF' };
  const docs = { [`shops/${id}`]: s, [`shopsPublic/${id}`]: { ...(pub || {}), name: pub?.name || shop.name || '' } };
  if (start === 'middle') {
    // الوردية مفتوحة من 3 ساعات، استلامها من آخر تسليم حقيقي
    const lh = shop.lastHandover || {};
    const opened = new Date(Date.now() - 3 * 3600e3);
    const sid = sandboxNewId();
    const bills = lh.keepDrawer !== 'shop' ? { ...emptyBills(), ...(lh.bills || {}) } : emptyBills();
    const machines = (s.machines || []).map((m) => {
      const f = (lh.machines || []).find((x) => x.machine === m.machine && x.account === m.account);
      return { ...m, value: m.startZero ? 0 : num(f?.value), photo: false };
    });
    const wallets = Object.fromEntries((s.wallets || []).map((k) => [k, num(lh.walletsTyped?.[k] ?? lh.wallets?.[k])]));
    docs[`shifts/${sid}`] = {
      shopId: id, cashierUid: cashier.id, cashierName: cashier.name, status: 'open', register: MAIN_REG, registerName: 'الكاشير الأساسي', registerKind: 'main',
      day: todayKey(opened), month: todayKey(opened).slice(0, 7), openedAt: sandboxNow(opened.getTime()), openedAtLocal: opened.toISOString(),
      receive: {
        bills, drawerTotal: billsTotal(bills), side: lh.keepSide !== 'shop' ? num(lh.side) : 0, machines,
        prevShiftId: lh.shiftId || null, prevCashier: lh.cashierName || null, prevDrawerTotal: billsTotal(bills), prevSide: num(lh.side),
        wallets, walletParts: lh.walletsTypedParts || {}, walletModes: walletModesOf(s), vaults: {}, diffFromPrev: false,
      },
    };
    docs[`shops/${id}`] = { ...s, openShift: { id: sid, cashierUid: cashier.id, cashierName: cashier.name, openedAt: opened.toISOString() } };
  }
  blockScripts();
  sandboxStart(docs);
  state = { shopId: id, cashier, staff, start, key: Date.now(), src: { shop, pub, start } };
  emit();
}
export function closeSandbox() {
  sandboxStop();
  unblockScripts();
  cleanDrafts();
  state = null;
  emit();
}

// ───────── الشاشة ─────────
export function SandboxApp({ sbx }) {
  const { shopId, cashier, staff } = sbx;
  const [shop, setShop] = useState(undefined);
  const [pub, setPub] = useState(null);
  const [shift, setShift] = useState(null);
  const [entries, setEntries] = useState([]);
  const [screen, setScreen] = useState('dash');
  const [doneId, setDoneId] = useState(null);
  const [doneShift, setDoneShift] = useState(null);

  useEffect(() => {
    const a = onSnapshot(doc(db, 'shops', shopId), (s) => setShop(s.exists() ? { ...DEFAULT_SHOP, ...s.data(), id: s.id } : null));
    const b = onSnapshot(doc(db, 'shopsPublic', shopId), (s) => setPub(s.data() || null));
    return () => { a(); b(); };
  }, [shopId]);
  const shiftId = shop?.openShift?.cashierUid === cashier.id ? shop.openShift.id : null;
  useEffect(() => {
    if (!shiftId) { setShift(null); setEntries([]); return undefined; }
    const a = onSnapshot(doc(db, 'shifts', shiftId), (s) => setShift(s.exists() ? { id: s.id, ...s.data() } : null));
    const b = onSnapshot(query(collection(db, 'shifts', shiftId, 'entries'), orderBy('createdAt', 'desc')), (s) => setEntries(s.docs.map((d) => ({ id: d.id, ...d.data() }))));
    return () => { a(); b(); };
  }, [shiftId]);
  useEffect(() => {
    if (!doneId) { setDoneShift(null); return undefined; }
    return onSnapshot(doc(db, 'shifts', doneId), (s) => setDoneShift(s.exists() ? { id: s.id, ...s.data() } : null));
  }, [doneId]);

  const steps = useMemo(() => {
    if (doneId) return [{ title: 'الاستلام', n: 1, state: 'done' }, { title: 'العمليات', n: 2, state: 'done' }, { title: 'التسليم', n: 3, state: 'done' }];
    if (!shiftId) return [{ title: 'الاستلام', n: 1, state: 'on' }, { title: 'العمليات', n: 2, state: '' }, { title: 'التسليم', n: 3, state: '' }];
    return [
      { title: 'الاستلام', n: 1, state: screen === 'receive' ? 'on' : 'done', go: screen !== 'receive' ? () => setScreen('receive') : null },
      { title: 'العمليات', n: 2, state: screen === 'dash' ? 'on' : 'done', go: screen !== 'dash' ? () => setScreen('dash') : null },
      { title: 'التسليم', n: 3, state: screen === 'handover' ? 'on' : '', go: screen !== 'handover' ? () => setScreen('handover') : null },
    ];
  }, [doneId, shiftId, screen]);

  let body;
  if (shop === undefined) body = <Spinner text="بنجهّز التجربة…" />;
  else if (shop === null) body = <div className="wrap"><div className="card empty">مش لاقيين المحل</div></div>;
  else {
    const rshop = shopForRegister(shop, MAIN_REG);
    if (doneId) {
      body = doneShift ? (
        <div className="wrap">
          <section className="card tint-blue" style={{ gap: 6 }}>
            <h2 className="h2">ده اللي المحاسب هيشوفه</h2>
            <span className="tiny muted" style={{ lineHeight: 1.7 }}>اكتب مبيعات البرنامج تحت علشان العجز أو الزيادة يتحسب. تقدر تجرّب أي حاجة هنا، مفيش حاجة بتتحفظ.</span>
          </section>
          <ShiftDetail key={doneShift.id} shift={doneShift} shop={shop} profile={staff} canReview />
        </div>
      ) : <Spinner text="بنفتح الوردية…" />;
    } else if (!shiftId) body = <Receive shop={rshop} reg={MAIN_REG} profile={cashier} onStarted={() => setScreen('dash')} />;
    else if (!shift) body = <Spinner text="بنفتح الوردية…" />;
    else if (screen === 'receive') body = <Receive key="edit" shop={rshop} reg={MAIN_REG} profile={cashier} editShift={shift} onStarted={() => setScreen('dash')} onCancel={() => setScreen('dash')} />;
    else if (screen === 'handover') body = <Handover cashiers={(pub?.cashiers || []).filter((c) => !c.disabled && c.username)} shop={rshop} shift={shift} entries={entries.filter((e) => !e.deleted)} profile={cashier} onBack={() => setScreen('dash')} onDone={() => setDoneId(shift.id)} />;
    else body = <Dash shop={rshop} fullShop={shop} shift={shift} entries={entries.filter((e) => !e.deleted)} deleted={entries.filter((e) => e.deleted)} profile={cashier} onHandover={() => setScreen('handover')} onReceive={() => setScreen('receive')} onChat={() => {}} />;
  }

  return (
    <div>
      <div className="sbx-bar" role="status">
        <span className="sbx-tag">🧪 وضع تجربة · مفيش حاجة بتتحفظ</span>
        <span className="sbx-name">{shop?.name || ''}</span>
        <span className="tiny" style={{ opacity: 0.9 }}>جرد الوردية وشروط القفل مش بيتجربوا هنا علشان بيكلّموا برنامج البيع</span>
        <span style={{ display: 'flex', gap: 8, marginInlineStart: 'auto' }}>
          <button type="button" className="btn sm soft" onClick={() => openSandbox({ ...sbx.src, staff })}>ابدأ من جديد</button>
          <button type="button" className="btn sm" style={{ background: '#fff', color: '#B45309' }} onClick={closeSandbox}>اقفل التجربة</button>
        </span>
      </div>
      <span className="sbx-pill" aria-hidden="true">🧪 تجربة · مفيش حاجة بتتحفظ</span>
      <Topbar shopPub={pub} profile={cashier} steps={steps} onLogout={closeSandbox} posUrl={shop?.posUrl} />
      {body}
    </div>
  );
}

// ───────── الزرار اللي فوق (الإدارة والدعم والمحاسب) ─────────
export function SandboxButton({ shop, profile }) {
  const toast = useToast();
  const [ask, setAsk] = useState(false);
  const [busy, setBusy] = useState(false);
  const go = async (start) => {
    setBusy(true);
    try {
      const p = await getDoc(doc(db, 'shopsPublic', shop.id)).then((x) => x.data() || null).catch(() => null);
      logAct('sandbox', `فتح تجربة شاشة الكاشير · ${shop.name}`, { shopId: shop.id });
      setAsk(false);
      openSandbox({ shop, pub: p, start, staff: profile });
    } catch (e) { console.error(e); toast('مش قادرين نفتح التجربة، جرّب تاني', 'err'); }
    setBusy(false);
  };
  return (
    <>
      <button type="button" className="btn sm soft" style={{ height: 44 }} onClick={() => setAsk(true)} title="افتح شاشة الكاشير بإعدادات المحل ده من غير ما حاجة تتحفظ">🧪 جرّب شاشة الكاشير</button>
      {ask && (
        <Modal title={`جرّب شاشة الكاشير · ${shop.name}`} icon="eye" color="#F59E0B" onClose={() => setAsk(false)} width={480}>
          <span className="small muted" style={{ lineHeight: 1.8 }}>هتفتح شاشة الكاشير بإعدادات المحل ده بالظبط، وتعمل أي حاجة: استلام ومصروفات وتحويلات وتسليم، وبعد التسليم تشوف حساب المحاسب. <b>مفيش أي حاجة بتتحفظ ولا بتوصل لحد.</b></span>
          <button type="button" className="btn full" disabled={busy} onClick={() => go('receive')}>ابدأ من الأول · الاستلام</button>
          <button type="button" className="btn soft full" disabled={busy} onClick={() => go('middle')}>ابدأ من النص · الوردية مفتوحة</button>
          <span className="tiny muted">الأرقام بتبدأ من آخر تسليم حقيقي في المحل.</span>
        </Modal>
      )}
    </>
  );
}
