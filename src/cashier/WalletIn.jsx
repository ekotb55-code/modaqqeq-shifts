import { useEffect, useState } from 'react';
import { collection, doc, getDoc, getDocs, onSnapshot, query, serverTimestamp, where, writeBatch } from '../fs.js';
import { pushEvent } from '../cloud.js';
import { db } from '../firebase';
import { Icon, Modal, WALLET_LOOK, WalletMark, useToast } from '../ui.jsx';
import { SRC_LABEL, fmt } from '../lib';
import { logAct } from '../activity.js';
import { feed } from '../notify.jsx';

// Transfers that reached the shop owner's wallet (the bank SMS on his phone is forwarded here
// by a small app on his phone, through our free script). The cashier says "this one is my customer's"
// and it is recorded as a wallet transfer — no screenshot needed, the bank already confirmed it.

const HIDE = 'mdq-sms-hide';
const readHidden = () => { try { return JSON.parse(localStorage.getItem(HIDE) || '[]'); } catch { return []; } };
// A transfer shows to the cashiers for one hour only (from when it arrived, or when the owner sent it to them).
export const CLAIM_WINDOW = 60 * 60 * 1000;
// Each link has its own choices (Setup → رسايل البنك); the script copies them on every transfer.
// windowMin 0 = no time limit (a day and a half, like before). Old transfers without the field: one hour.
export const windowOf = (s) => (s.windowMin === 0 ? 36 * 60 * 60 * 1000 : (s.windowMin || 60) * 60 * 1000);
export const needsInvoice = (s) => s.needInvoice !== false;
const since = (s) => s.releasedAtMs || s.atMs || 0;

export function useWalletIn(shopId, wallets, uid) {
  const [list, setList] = useState([]);
  const [hidden, setHidden] = useState(readHidden);
  useEffect(() => {
    if (!shopId) return undefined;
    return onSnapshot(query(collection(db, 'walletIn'), where('shopId', '==', shopId), where('status', '==', 'new')),
      (q) => setList(q.docs.map((d) => ({ id: d.id, ...d.data() }))),
      (e) => console.warn('walletIn', e.code));
  }, [shopId]);
  // Time passes → hide the ones older than an hour without waiting for a new message.
  const [, tick] = useState(0);
  useEffect(() => { const t = setInterval(() => tick((x) => x + 1), 60 * 1000); return () => clearInterval(t); }, []);
  // Same transfer for several branches: once a cashier in any branch takes it, it disappears everywhere.
  const [locked, setLocked] = useState({});
  const groups = list.map((s) => s.group).filter(Boolean).join(',');
  useEffect(() => {
    const subs = groups ? groups.split(',').map((g) => onSnapshot(doc(db, 'smsLocks', g), (d) => setLocked((o) => ({ ...o, [g]: d.exists() })), () => {})) : [];
    return () => subs.forEach((u) => u());
  }, [groups]);
  const fresh = list
    .filter((s) => since(s) > Date.now() - windowOf(s) && (!wallets || wallets.includes(s.wallet)) && !(s.group && locked[s.group]))
    .sort((a, b) => since(b) - since(a));
  const shown = fresh.filter((s) => !hidden.includes(s.id));
  // A new one: bell + sound like any other notification.
  const keys = fresh.map((s) => s.id).join(',');
  useEffect(() => {
    if (!uid) return undefined;
    const t = setTimeout(() => feed(uid, 'sms', fresh.map((s) => ({
      key: 'sms:' + s.id, emoji: '💰', color: '#7B2FBE', title: `وصل تحويل ${fmt(s.amount)} ج على ${SRC_LABEL[s.wallet] || 'المحفظة'}`,
      body: `من ${s.fromName || 'عميل'} · لو ده عميلك أكّده من الصفحة الرئيسية`, atMs: s.atMs,
    }))), 1500);
    return () => clearTimeout(t);
  }, [keys, uid]); // eslint-disable-line react-hooks/exhaustive-deps
  const hide = (id) => {
    const next = [...readHidden(), id].slice(-200);
    try { localStorage.setItem(HIDE, JSON.stringify(next)); } catch { /* ignore */ }
    setHidden(next);
  };
  const unhideAll = () => {
    const ids = new Set(fresh.map((s) => s.id));
    const next = readHidden().filter((id) => !ids.has(id));
    try { localStorage.setItem(HIDE, JSON.stringify(next)); } catch { /* ignore */ }
    setHidden(next);
  };
  return { list: shown, all: fresh, hiddenCount: fresh.length - shown.length, hide, unhideAll };
}

const when = (s) => {
  if (s.smsTime) return s.smsTime;
  const d = new Date(s.atMs || Date.now());
  return d.toLocaleTimeString('ar-EG', { hour: 'numeric', minute: '2-digit' });
};

// Dashboard card.
export function WalletInCard({ sms, shop, shift, profile }) {
  const [open, setOpen] = useState(null);
  if (!sms.list.length && !sms.hiddenCount) return null;
  if (!sms.list.length) return (
    <button type="button" className="link" style={{ alignSelf: 'flex-start' }} onClick={sms.unhideAll}>↩ رجّع التحويلات اللي قلت عليها «مش بتاعي» ({sms.hiddenCount})</button>
  );
  return (
    <section className="card" style={{ background: '#F3E8FF', gap: 10 }} data-tour="sms-in">
      <h2 style={{ fontSize: 17, fontWeight: 700, display: 'flex', alignItems: 'center', gap: 8 }}><Icon d="phone" />تحويلات وصلت لصاحب المحل · لو ده عميلك أكّده</h2>
      {sms.list.map((s) => (
        <div key={s.id} className="m-row" style={{ padding: '10px 14px', background: '#fff', flexWrap: 'wrap', gap: 10 }}>
          <WalletMark k={s.wallet} size={38} />
          <span className="lbl" style={{ flex: '1 1 160px', minWidth: 0 }}>
            <span className="small" style={{ fontWeight: 700, overflowWrap: 'anywhere' }}>{s.fromName || 'عميل'}</span>
            <span className="tiny muted">{SRC_LABEL[s.wallet] || ''} · الساعة {when(s)}{s.fromPhone ? ` · ${s.fromPhone}` : ''}</span>
          </span>
          <strong style={{ fontSize: 20 }}>{fmt(s.amount)} ج</strong>
          <span style={{ display: 'flex', gap: 6 }}>
            <button type="button" className="btn sm lime" onClick={() => setOpen(s)}>ده عميلي</button>
            <button type="button" className="btn sm soft" style={{ height: 44 }} onClick={() => sms.hide(s.id)} title="اخفيه من عندي">مش بتاعي</button>
          </span>
        </div>
      ))}
      {sms.hiddenCount > 0 && <button type="button" className="link" style={{ alignSelf: 'flex-start' }} onClick={sms.unhideAll}>↩ رجّع اللي قلت عليها «مش بتاعي» ({sms.hiddenCount})</button>}
      {open && <ClaimModal s={open} shop={shop} shift={shift} profile={profile} onClose={() => setOpen(null)} />}
    </section>
  );
}

// زرار «🧪 جرّب» في مدقق Owners: كارت بيقول إن التجربة وصلت (الربط شغال). مش تحويل ومش بيتحسب في أي رصيد.
const TEST_SHOW = 10 * 60 * 1000;
export function PhoneTestCard({ shopId, uid }) {
  const [list, setList] = useState([]);
  const [gone, setGone] = useState([]);
  const [, tick] = useState(0);
  useEffect(() => {
    if (!shopId) return undefined;
    return onSnapshot(query(collection(db, 'walletIn'), where('shopId', '==', shopId), where('status', '==', 'test')),
      (q) => setList(q.docs.map((d) => ({ id: d.id, ...d.data() }))), () => {});
  }, [shopId]);
  useEffect(() => { const t = setInterval(() => tick((x) => x + 1), 30 * 1000); return () => clearInterval(t); }, []);
  const t = list.filter((x) => (x.atMs || 0) > Date.now() - TEST_SHOW && !gone.includes(x.id)).sort((a, b) => (b.atMs || 0) - (a.atMs || 0))[0];
  useEffect(() => {
    if (!uid || !t) return;
    feed(uid, 'sms', [{ key: 'test:' + t.id, emoji: '🧪', color: '#2E7D32', title: 'وصلت تجربة من ' + (t.fromName || 'موبايل المحل'), body: 'الربط شغال ✓ · دي تجربة ومش بتتحسب', atMs: t.atMs }]);
  }, [t?.id, uid]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!t) return null;
  return (
    <section className="card" style={{ background: '#E8F5E9', gap: 6 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
        <span style={{ fontSize: 28 }}>🧪</span>
        <span className="lbl" style={{ flex: 1, minWidth: 0 }}>
          <strong style={{ fontSize: 16 }}>وصلت تجربة من {t.fromName || 'موبايل المحل'} ✓</strong>
          <span className="tiny muted">الساعة {when(t)} · الربط شغال · دي تجربة بس ومش بتتحسب في أي رصيد</span>
        </span>
        <button type="button" className="btn sm soft" style={{ height: 44 }} onClick={() => setGone((g) => [...g, t.id])}>تمام</button>
      </div>
    </section>
  );
}

// Same list, small, inside the "تحويل محفظة" window: pick one instead of taking a screenshot.
export function WalletInPick({ list, onPick }) {
  if (!list?.length) return null;
  return (
    <div className="stack" style={{ background: '#F3E8FF', borderRadius: 18, padding: '10px 12px', gap: 8 }}>
      <span className="small" style={{ fontWeight: 700 }}>💰 وصل لصاحب المحل · لو التحويل ده منهم دوس عليه (مش محتاج صورة)</span>
      {list.slice(0, 6).map((s) => (
        <button key={s.id} type="button" className="m-row" onClick={() => onPick(s)} style={{ padding: '8px 12px', background: '#fff', border: 0, cursor: 'pointer', textAlign: 'start', width: '100%' }}>
          <span className="lbl"><span className="small" style={{ fontWeight: 600 }}>{s.fromName || 'عميل'}</span><span className="tiny muted">{SRC_LABEL[s.wallet] || ''} · {when(s)}{s.fromPhone ? ` · ${s.fromPhone}` : ''}</span></span>
          <strong>{fmt(s.amount)} ج</strong>
        </button>
      ))}
    </div>
  );
}

export function ClaimModal({ s, shop, shift, profile, onClose }) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const [inv, setInv] = useState('');
  const look = WALLET_LOOK[s.wallet] || WALLET_LOOK.insta;
  // أكّد تحويل بنفس المبلغ قبل كده في الوردية دي؟ ممكن يكون نفس التحويل اتسجّل مرتين (إشعار + رسالة)
  const [same, setSame] = useState([]);
  useEffect(() => {
    if (!shift?.id) return;
    getDocs(query(collection(db, 'shifts', shift.id, 'entries'), where('type', '==', 'transfer'), where('amount', '==', Number(s.amount) || 0)))
      .then((q) => setSame(q.docs.map((d) => d.data()).filter((e) => !e.deleted && !e.smsRejected && e.smsId !== s.id)))
      .catch(() => {});
  }, [shift?.id, s.id, s.amount]);
  const go = async () => {
    if (!navigator.onLine) { toast('لازم يكون فيه نت علشان نأكد التحويل', 'err'); return; }
    if (needsInvoice(s) && !inv.trim()) { toast('اكتب رقم فاتورة البيع من البرنامج', 'err'); return; }
    if (since(s) < Date.now() - windowOf(s)) { toast('عدّى وقت التأكيد على التحويل ده · كلّم صاحب المحل', 'err'); return; }
    setBusy(true);
    const b = writeBatch(db);
    const eref = doc(collection(db, 'shifts', shift.id, 'entries'));
    const entry = {
      type: 'transfer', wallet: s.wallet, src: s.wallet, amount: Number(s.amount) || 0, by: profile.id, byName: profile.name,
      smsId: s.id, smsGroup: s.group || '', smsName: s.fromName || '', smsPhone: s.fromPhone || '', smsRef: s.ref || '', smsTime: s.smsTime || '', invoiceNo: inv.trim().slice(0, 40),
      createdAt: serverTimestamp(), createdAtLocal: new Date().toISOString(), posted: false,
    };
    b.set(eref, entry);
    // If another cashier already took it, this fails and nothing is saved.
    b.update(doc(db, 'walletIn', s.id), {
      status: 'claimed', claimedBy: profile.id, claimedByName: profile.name, claimedShiftId: shift.id, claimedEntryId: eref.id, claimedAtMs: Date.now(), claimInvoice: inv.trim().slice(0, 40),
    });
    // One lock per transfer for all branches: if a cashier in another branch took it first, this fails.
    if (s.group) b.set(doc(db, 'smsLocks', s.group), { shopId: shift.shopId, walletInId: s.id, by: profile.id, atMs: Date.now() });
    try {
      try { await b.commit(); } catch (e1) {
        // Still free but refused? (rules on the server not updated yet) → the same without the new fields.
        const cur = await getDoc(doc(db, 'walletIn', s.id)).catch(() => null);
        if (e1?.code !== 'permission-denied' || cur?.data()?.status !== 'new') throw e1;
        const b2 = writeBatch(db);
        b2.set(eref, entry);
        b2.update(doc(db, 'walletIn', s.id), { status: 'claimed', claimedBy: profile.id, claimedByName: profile.name, claimedShiftId: shift.id, claimedEntryId: eref.id, claimedAtMs: Date.now() });
        await b2.commit();
      }
      logAct('sms_claim', `أكّد تحويل ${SRC_LABEL[s.wallet] || ''} ${fmt(s.amount)} ج من ${s.fromName || 'عميل'} · فاتورة ${inv.trim()} (رسالة البنك)`, { shopId: shift.shopId, shiftId: shift.id });
      // The owner sees every confirmation and can refuse it if the money isn't the shop's.
      if (s.notifyClaim !== false) pushEvent({ type: 'sms_claim', holder: shop?.walletHolders?.[s.wallet] ?? s.holder ?? '', shopId: shift.shopId, shiftId: shift.id, to: 'staff', title: `✋ ${profile.name} أكّد تحويل ${fmt(s.amount)} ج`, body: `من ${s.fromName || 'عميل'} · فاتورة ${inv.trim()} · لو مش بتاع المحل ارفضه من «التحويلات»` });
      toast('اتسجل التحويل ✓');
      onClose();
    } catch (e) {
      console.error(e);
      toast(e?.code === 'permission-denied' ? 'التحويل ده اتأكد قبل كده من كاشير تاني أو اتشال' : 'حصلت مشكلة، جرّب تاني', 'err');
      setBusy(false);
    }
  };
  return (
    <Modal title="تأكيد تحويل" icon="phone" color="#A07CFF" onClose={onClose} width={460}>
      <div style={{ background: look.bg, color: '#fff', borderRadius: 22, padding: '16px 18px', display: 'flex', flexDirection: 'column', gap: 6 }}>
        <span className="small" style={{ opacity: 0.9 }}>{SRC_LABEL[s.wallet] || ''} · رسالة البنك على موبايل صاحب المحل</span>
        <strong style={{ fontSize: 34, lineHeight: 1.1 }}>{fmt(s.amount)} ج</strong>
        <span style={{ fontWeight: 600, overflowWrap: 'anywhere' }}>من {s.fromName || 'عميل'}</span>
        {s.fromPhone && <span className="small" dir="ltr" style={{ textAlign: 'end' }}>📱 {s.fromPhone}</span>}
        <span className="tiny" style={{ opacity: 0.9 }}>{[s.smsDate, s.smsTime && `الساعة ${s.smsTime}`, s.ref && `رقم العملية ${s.ref}`].filter(Boolean).join(' · ')}</span>
      </div>
      {same.length > 0 && (
        <div className="alert warn small" style={{ lineHeight: 1.7 }}>
          ⚠️ إنت أكّدت تحويل بنفس المبلغ قبل كده في الوردية دي{same[0].smsName ? ` (من ${same[0].smsName})` : ''}. اتأكد إن ده تحويل تاني فعلًا من عميل تاني، مش نفس التحويل.
        </div>
      )}
      <label className="field">رقم فاتورة البيع من البرنامج{needsInvoice(s) ? '' : ' (لو موجود)'}
        <input className="input" autoFocus inputMode="numeric" dir="ltr" value={inv} onChange={(e) => setInv(e.target.value)} placeholder="مثلًا 10458" />
      </label>
      <span className="small muted" style={{ lineHeight: 1.7 }}>اتأكد إن العميل اللي قدامك هو اللي حوّل المبلغ ده{needsInvoice(s) ? '، وإن الفاتورة اتعملت بنفس المبلغ' : ''}.{s.notifyClaim !== false ? ' صاحب المحل بيوصله كل تأكيد.' : ''}</span>
      <button type="button" className="btn full lime" onClick={go} disabled={busy || (needsInvoice(s) && !inv.trim())}>{busy ? 'لحظة…' : 'أيوه، ده تحويل عميل عندي'}</button>
      <button type="button" className="link" onClick={onClose}>رجوع</button>
    </Modal>
  );
}
