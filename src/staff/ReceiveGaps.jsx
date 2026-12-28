import { useEffect, useState } from 'react';
import { collection, doc, getDoc, getDocs, onSnapshot, query, serverTimestamp, where, writeBatch } from '../fs.js';
import { db } from '../firebase';
import { useToast } from '../ui.jsx';
import { computeShift, dateStr, fmt, machineKey, num, timeStr, toDate } from '../lib';
import { diffHandReceive, gapCash, patchedHandover, topupsOf } from '../receiveGap.js';
import { logAct } from '../activity.js';
import { pushEvent } from '../cloud.js';

// ───────── فرق الاستلام ─────────
// الكاشير اللي مستلم عدّ حاجة غير اللي اتسلّمت (مثلًا فئة الـ5: اتسلّم 10 واتعدّ 30):
// بيتعمل طلب للمحاسب. لو اعتمده، تسليم الوردية اللي قبلها بيتعدّل بأرقام المستلم ونتيجتها بتتحسب من جديد
// (عجز يقل، أو زيادة). لو رفضه، مفيش حاجة بتتغيّر.

const faceLabel = (f) => (num(f) < 1 ? `${num(f) * 100} قرش` : `${f} ج`);

// بيتنادي من شاشة الاستلام: يرجّع بنود الفرق (فاضية لو مفيش فرق)
export function receiveGapItems({ last, bills, prevBills, side, prevSide, machines, vis, mvals, prevMachines, walletKeys, wallets, prevWallets }) {
  if (!last?.shiftId) return [];
  const items = [];
  if (!last.keepDrawer || last.keepDrawer === 'stay') {
    Object.keys(bills).forEach((f) => {
      const from = num(prevBills[f]); const to = num(bills[f]);
      if (from !== to) items.push({ kind: 'bill', key: String(f), label: `فئة ${faceLabel(f)}`, from, to, money: Math.round((to - from) * num(f) * 100) / 100, unit: 'قطعة' });
    });
  }
  if ((!last.keepSide || last.keepSide === 'stay') && num(side) !== num(prevSide)) {
    items.push({ kind: 'side', key: 'side', label: 'الجانبي', from: num(prevSide), to: num(side), money: Math.round((num(side) - num(prevSide)) * 100) / 100, unit: 'ج' });
  }
  vis.forEach((i) => {
    if (String(mvals[i] ?? '').trim() === '' || num(mvals[i]) === num(prevMachines[i])) return;
    const m = machines[i];
    items.push({ kind: 'machine', key: machineKey(m), label: `${m.machine} · ${m.account}`, from: num(prevMachines[i]), to: num(mvals[i]), money: Math.round((num(mvals[i]) - num(prevMachines[i])) * 100) / 100, unit: 'ج' });
  });
  walletKeys.forEach((w) => {
    if (String(wallets[w.key] ?? '').trim() === '' || num(wallets[w.key]) === num(prevWallets[w.key])) return;
    items.push({ kind: 'wallet', key: w.key, label: w.label, from: num(prevWallets[w.key]), to: num(wallets[w.key]), money: Math.round((num(wallets[w.key]) - num(prevWallets[w.key])) * 100) / 100, unit: 'ج' });
  });
  return items;
}

const diffText = (d) => (num(d) < 0 ? `عجز ${fmt(-num(d))} ج` : num(d) > 0 ? `زيادة ${fmt(num(d))} ج` : 'مظبوطة');

// طلب الفرق ليه مكانين: receiveGaps (وقت الاستلام) و editGap على الوردية نفسها (تعديل بعد ما بدأت).
const fromDoc = (id, d) => ({ ...d, id, src: 'doc' });
const fromShift = (s) => ({ ...s.editGap, id: s.id, src: 'shift', shopId: s.shopId, toShiftId: s.id });
const canDecide = (profile) => ['admin', 'support', 'accountant', 'reviewer'].includes(profile?.role);
const cashOf = (g) => gapCash(g.items);

// بيكتب القرار على الطلب نفسه (وعلى طلب الاستلام الأول لو طلب التعديل حلّ مكانه)
function writeDecision(b, g, status, profile, result = null) {
  const at = { status, decidedBy: profile.name, decidedAt: serverTimestamp(), result };
  if (g.src === 'doc') { b.update(doc(db, 'receiveGaps', g.id), at); return; }
  const { id, src, legacy, ...rest } = g; // eslint-disable-line no-unused-vars
  b.update(doc(db, 'shifts', g.toShiftId), { editGap: { ...rest, ...at } });
  if (g.baseId) b.update(doc(db, 'receiveGaps', g.baseId), { status: status === 'approved' ? 'approved' : 'rejected', decidedBy: profile.name, decidedAt: serverTimestamp(), result, items: g.items });
}

// حد تاني قرر، أو الكاشير عدّل تاني وإحنا بنبص؟
async function assertFresh(g) {
  const s = await getDoc(doc(db, g.src === 'doc' ? 'receiveGaps' : 'shifts', g.src === 'doc' ? g.id : g.toShiftId));
  const cur = g.src === 'doc' ? s.data() : s.data()?.editGap;
  const ok = g.legacy ? !cur : cur?.status === 'pending' && num(cur.atMs) === num(g.atMs);
  if (!ok) throw new Error('الطلب ده اتغيّر أو حد قرر فيه · بص عليه تاني');
}

async function approveGap(g, profile, shop) {
  await assertFresh(g);
  if (!g.items.length) { // رجّع الأرقام زي ما اتسلّمت: الطلب الأول مالوش لازمة
    const b0 = writeBatch(db);
    writeDecision(b0, g, 'cancelled', profile);
    await b0.commit();
    logAct('receive_gap', `قفل طلب فرق استلام ${g.toCashier} من ${g.fromCashier}: الكاشير رجّع الأرقام زي ما اتسلّمت`, { shopId: g.shopId, shiftId: g.toShiftId });
    return null;
  }
  const sSnap = await getDoc(doc(db, 'shifts', g.fromShiftId));
  if (!sSnap.exists()) throw new Error('الوردية اللي سلّمت مش موجودة');
  const shift = { id: sSnap.id, ...sSnap.data() };
  if (!shift.handover) throw new Error('الوردية اللي سلّمت لسه متسلّمتش');
  const newH = patchedHandover(shift.handover, g.items);
  const b = writeBatch(db);
  const fixes = [...(shift.receiveGapFixes || []), { gapId: g.id, by: profile.name, atMs: Date.now(), cash: gapCash(g.items), toCashier: g.toCashier || '' }];
  let result = null;
  if (shift.status === 'closed') {
    // النتيجة الجديدة = القديمة + أثر التعديل (بنحسب الوردية بالتسليم القديم والجديد ونطرح)
    const [eSnap, rSnap] = await Promise.all([getDocs(collection(db, 'shifts', shift.id, 'entries')), getDoc(doc(db, 'reviews', shift.id))]);
    const entries = eSnap.docs.map((d) => ({ id: d.id, ...d.data() }));
    const sales = rSnap.exists() ? rSnap.data().sales : null;
    const before = computeShift(shift, entries, shop, sales).diff;
    const after = computeShift({ ...shift, handover: newH }, entries, shop, sales).diff;
    const delta = before === null || after === null ? gapCash(g.items) : after - before;
    result = Math.round((num(shift.diff) + delta) * 100) / 100;
    b.update(doc(db, 'shifts', shift.id), { handover: newH, diff: result, receiveGapFixes: fixes });
    if (rSnap.exists()) b.update(doc(db, 'reviews', shift.id), { diff: result });
    if (Math.abs(result) >= 0.01) {
      b.set(doc(db, 'ledger', shift.id), {
        shopId: shift.shopId, shiftId: shift.id, cashierUid: shift.cashierUid, cashierName: shift.cashierName, day: shift.day, month: shift.month,
        kind: result < 0 ? 'shortage' : 'overage', amount: Math.abs(result), confirmed: false, ackRequired: result < 0, createdAt: serverTimestamp(), by: profile.name,
        note: `اتعدّل بفرق استلام ${g.toCashier || ''}`.trim(),
      });
    } else if (Math.abs(num(shift.diff)) >= 0.01) b.delete(doc(db, 'ledger', shift.id));
  } else {
    // لسه بتتراجع: التسليم يتعدّل والمحاسب هيقفلها بالأرقام الجديدة
    b.update(doc(db, 'shifts', shift.id), { handover: newH, receiveGapFixes: fixes });
  }
  writeDecision(b, g, 'approved', profile, result);
  await b.commit();
  const what = g.items.map((x) => `${x.label} ${x.from}→${x.to}`).join('، ');
  logAct('receive_gap', `وافق على فرق استلام ${g.toCashier} من ${g.fromCashier}: ${what}${result !== null ? ` · وردية ${g.fromCashier} بقت ${diffText(result)}` : ''}`, { shopId: g.shopId, shiftId: g.fromShiftId });
  if (shift.cashierUid) {
    pushEvent({ type: 'close', shopId: g.shopId, shiftId: shift.id, to: 'cashier', toUid: shift.cashierUid, title: 'اتعدّل تسليم ورديتك',
      body: `${g.toCashier} عدّ ${what}${result !== null ? ` · ورديتك بقت ${diffText(result)}` : ''}` });
  }
  return result;
}

async function rejectGap(g, profile) {
  await assertFresh(g);
  const b = writeBatch(db);
  writeDecision(b, g, 'rejected', profile);
  await b.commit();
  logAct('receive_gap', `رفض فرق استلام ${g.toCashier} من ${g.fromCashier}`, { shopId: g.shopId, shiftId: g.toShiftId });
}

// كل الطلبات المستنية (من المكانين) في الفروع دي
export function usePendingGaps(shops) {
  const [list, setList] = useState([]);
  const ids = shops.map((s) => s.id).join(',');
  useEffect(() => {
    setList([]);
    if (!ids) return undefined;
    const docs = {}; const edits = {};
    const put = () => {
      const e = Object.values(edits).flat();
      const covered = new Set(e.map((g) => g.baseId).filter(Boolean)); // طلب التعديل حلّ مكان الأول
      setList([...Object.values(docs).flat().filter((g) => !covered.has(g.id)), ...e].sort((a, b) => num(b.atMs) - num(a.atMs)));
    };
    const subs = shops.flatMap((s) => [
      onSnapshot(query(collection(db, 'receiveGaps'), where('shopId', '==', s.id), where('status', '==', 'pending')),
        (q) => { docs[s.id] = q.docs.map((d) => fromDoc(d.id, d.data())); put(); }, (e) => console.warn('receiveGaps', e.code)),
      onSnapshot(query(collection(db, 'shifts'), where('shopId', '==', s.id), where('editGap.status', '==', 'pending')),
        (q) => { edits[s.id] = q.docs.map((d) => fromShift({ id: d.id, ...d.data() })); put(); }, (e) => console.warn('editGap', e.code)),
    ]);
    return () => subs.forEach((u) => u());
  }, [ids]); // eslint-disable-line react-hooks/exhaustive-deps
  return list;
}

// طلب الفرق بتاع وردية واحدة (اللي استلمت). legacy: عدّل بعد ما بدأ قبل ما الطلبات دي تتعمل، فبنحسب الفرق من الورديتين.
export function useShiftGap(next, shop, on = true) {
  const [d, setD] = useState({ id: null, doc: null, loaded: false });
  const id = on && next?.receive?.diffFromPrev ? next.id : null;
  useEffect(() => {
    if (!id) return undefined;
    return onSnapshot(query(collection(db, 'receiveGaps'), where('shopId', '==', next.shopId), where('toShiftId', '==', id)),
      (q) => setD({ id, doc: q.docs[0] ? fromDoc(q.docs[0].id, q.docs[0].data()) : null, loaded: true }), () => setD({ id, doc: null, loaded: false }));
  }, [id]); // eslint-disable-line react-hooks/exhaustive-deps
  const base = d.id === id ? d.doc : null;
  const prevId = next?.receive?.prevShiftId;
  const old = !!id && d.id === id && d.loaded && !next.editGap && num(next.receiveEdits) > 0 && !!prevId && (!base || base.status === 'approved');
  const [prev, setPrev] = useState(null);
  const [tops, setTops] = useState(null);
  useEffect(() => {
    setPrev(null); setTops(null);
    if (!old) return undefined;
    const a = onSnapshot(doc(db, 'shifts', prevId), (s) => setPrev(s.exists() ? { id: s.id, ...s.data() } : null), () => {});
    const b = onSnapshot(query(collection(db, 'shifts', id, 'entries'), where('fromReceive', '==', true)), (q) => setTops(topupsOf(q.docs.map((x) => x.data()))), () => {});
    return () => { a(); b(); };
  }, [old, prevId, id]);
  if (!id) return null;
  if (next.editGap) return fromShift(next);
  if (old && prev?.handover && tops) {
    const items = diffHandReceive(prev.handover, next.receive, shop, tops);
    if (items.length) return { id, src: 'shift', legacy: true, afterStart: true, status: 'pending', items, applied: [], baseId: null, atMs: 0, shopId: next.shopId,
      fromShiftId: prev.id, fromCashier: prev.cashierName || '', fromUid: prev.cashierUid || '', toShiftId: id, toCashier: next.cashierName || '', toUid: next.cashierUid || '' };
  }
  return base;
}

// الوردية اللي استلمت من دي (علشان نعرف لو عدّت حاجة غير اللي اتسلّم)
export function useNextShift(shift, on = true) {
  const [s, setS] = useState(null);
  const id = on && shift.handover ? shift.id : null;
  useEffect(() => {
    setS(null);
    if (!id) return undefined;
    return onSnapshot(query(collection(db, 'shifts'), where('shopId', '==', shift.shopId), where('receive.prevShiftId', '==', id)),
      (q) => setS(q.docs[0] ? { id: q.docs[0].id, ...q.docs[0].data() } : null), () => {});
  }, [id]); // eslint-disable-line react-hooks/exhaustive-deps
  return s;
}

function GapItems({ g }) {
  const cash = cashOf(g);
  if (!g.items?.length) return <span className="small">الكاشير رجّع الأرقام زي ما {g.fromCashier} سلّمها.</span>;
  return (
    <>
      {g.items.map((x, i) => (
        <span key={i} className="spread small">
          <span>{x.label}: اتسلّم <b>{fmt(x.from)}</b> · اتعدّ <b>{fmt(x.to)}</b> {x.unit === 'قطعة' ? 'قطعة' : ''}{x.explained ? <span className="tiny muted"> · بعد شحنة المندوب {fmt(x.explained)} ج</span> : null}</span>
          <b style={{ color: x.money >= 0 ? '#1B7F3B' : '#B3261E' }}>{x.money >= 0 ? '+' : ''}{fmt(x.money)} ج</b>
        </span>
      ))}
      {cash !== 0 && <span className="small">على كاش الوردية: <b style={{ color: cash > 0 ? '#1B7F3B' : '#B3261E' }}>{cash > 0 ? `+${fmt(cash)} ج لصالح ${g.fromCashier}` : `${fmt(cash)} ج على ${g.fromCashier}`}</b></span>}
    </>
  );
}

function GapButtons({ g, profile, shop }) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const run = async (fn, okText) => {
    setBusy(true);
    try { toast(okText(await fn())); }
    catch (e) { console.error(e); toast(e.message && /[؀-ۿ]/.test(e.message) ? e.message : 'مش قادرين نحفظ القرار · جرّب تاني', 'err'); }
    setBusy(false);
  };
  const approve = () => {
    if (g.items.length && !window.confirm(`تعتمد الفرق؟ تسليم وردية ${g.fromCashier} هيتعدّل بأرقام ${g.toCashier} ونتيجتها هتتحسب من جديد.`)) return;
    run(() => approveGap(g, profile, shop), (r) => (!g.items.length ? 'تمام · الطلب اتقفل' : r === null ? '✓ اتعدّل التسليم · هيتحسب لما الوردية تتقفل' : `✓ وردية ${g.fromCashier} بقت ${diffText(r)}`));
  };
  const reject = () => {
    if (!window.confirm('ترفض الفرق؟ وردية اللي سلّم مش هتتغيّر.')) return;
    run(() => rejectGap(g, profile), () => 'اترفض');
  };
  return (
    <div className="row no-print" style={{ gap: 8, marginTop: 4 }}>
      <button type="button" className="btn sm" onClick={approve} disabled={busy}>{busy ? 'لحظة…' : g.items.length ? '✓ اعتمد' : '✓ تمام'}</button>
      {g.items.length > 0 && <button type="button" className="btn soft sm" onClick={reject} disabled={busy}>✗ ارفض</button>}
    </div>
  );
}

const GAP_LOOK = {
  pending: { cls: 'warn', text: '⏳ مستني قرار' },
  approved: { cls: 'ok', text: '✓ اعتمده' },
  rejected: { cls: 'info', text: '✗ رفضه' },
  cancelled: { cls: 'info', text: 'الأرقام رجعت زي ما اتسلّمت · قفله' },
};
// السطر اللي جوه الوردية: الفرق + القرار اتاخد ولا لأ
export function GapStrip({ g, profile, shop, readOnly }) {
  if (!g) return null;
  const look = GAP_LOOK[g.status] || GAP_LOOK.pending;
  const at = toDate(g.decidedAt);
  return (
    <div className={`alert ${look.cls}`} style={{ gap: 6 }}>
      <span className="spread" style={{ gap: 8, flexWrap: 'wrap' }}>
        <strong>🔁 {g.toCashier} استلم من {g.fromCashier} بأرقام مختلفة{g.afterStart ? ' (عدّل بعد ما بدأ)' : ''}</strong>
        <span className="badge" style={{ background: '#fff', whiteSpace: 'normal' }}>{look.text}{g.status !== 'pending' ? ` ${g.decidedBy || ''}${at ? ` · ${dateStr(at)} ${timeStr(at)}` : ''}` : ''}</span>
      </span>
      <GapItems g={g} />
      {g.status === 'pending' && !readOnly && canDecide(profile) && <GapButtons g={g} profile={profile} shop={shop} />}
    </div>
  );
}

// للمحاسب: طلبات فرق الاستلام المستنية
export function ReceiveGapsCard({ shops, profile }) {
  const list = usePendingGaps(shops);
  if (!list.length) return null;
  const shopOf = (id) => shops.find((s) => s.id === id);
  return (
    <section className="card" style={{ gap: 10, background: '#FFF7E6', border: '1px solid #F5D9A8' }}>
      <h2 style={{ fontSize: 17, fontWeight: 700 }}>🔁 فرق في الاستلام <span className="muted" style={{ fontWeight: 500 }}>· {list.length}</span></h2>
      <span className="tiny muted" style={{ lineHeight: 1.7 }}>الكاشير اللي استلم عدّ غير اللي اتسلّم. لو اعتمدت، تسليم الوردية اللي قبله بيتعدّل بأرقامه ونتيجتها بتتحسب من جديد.</span>
      {list.map((g) => (
        <div key={g.src + g.id} className="card" style={{ gap: 6, padding: 12 }}>
          <strong>{g.toCashier} استلم من {g.fromCashier} {shops.length > 1 ? <span className="tiny muted">· {shopOf(g.shopId)?.name}</span> : null}</strong>
          {g.afterStart && <span className="badge warn" style={{ alignSelf: 'flex-start' }}>عدّل بعد ما بدأ الوردية</span>}
          <GapItems g={g} />
          <GapButtons g={g} profile={profile} shop={shopOf(g.shopId)} />
        </div>
      ))}
    </section>
  );
}
