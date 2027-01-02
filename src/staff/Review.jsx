import RepDebtsCard from '../RepDebtsCard.jsx';
import { TruckCard } from './Reps.jsx';
import { dayTxt, shopOfClosing, timeTxt, useTrucks } from '../trucks.js';
import { WalletSmsReview, useShiftWalletSms } from '../walletSms.jsx';
import { useTour } from '../Tour.jsx';
import { STAFF_DETAIL, STAFF_REVIEWING } from '../tours.js';
import { useEffect, useMemo, useState } from 'react';
import { addDoc, collection, deleteField, doc, increment, onSnapshot, orderBy, query, serverTimestamp, setDoc, updateDoc, where, writeBatch } from '../fs.js';
import { db } from '../firebase';
import { Avatar, CopyBtn, Icon, Img, Modal, PhotoView, ZoomImage, useToast } from '../ui.jsx';
import { BILL_BG, ENTRY_TYPES, LINE_DEFAULTS, walletLinesOf, FACES, SRC_LABEL, VAULT_PREFIX, WALLETS, isVaultKey, shopForRegister, computeShift, feeRuleOf, diffText, durationStr, fmt, minutesBetween, num, safeLabel, timeStr, toDate, dateStr } from '../lib';
import Statements from './Statements.jsx';
import ForceClose from './ForceClose.jsx';
import ShiftChat from '../ShiftChat.jsx';
import { DeletedList, entryTitle } from '../cashier/Dash.jsx';
import { GapStrip, ReceiveGapsCard, StaffSideGap, useNextShift, useShiftGap } from './ReceiveGaps.jsx';
import { logAct } from '../activity.js';
import { openViewer } from '../viewer.jsx';
import { photoSrc, pushEvent } from '../cloud.js';
import { useEnsureShiftNos } from '../shiftNo.js';
import { bundleOps } from '../bundles.js';

const STATUS = {
  open: { label: 'شغالة', cls: 'info' },
  submitted: { label: 'جديدة', cls: 'warn' },
  reviewing: { label: 'بتتراجع', cls: 'dark' },
  reopened: { label: 'مفتوحة للكاشير يعدّل', cls: 'info' },
  disputed: { label: 'طلب من الكاشير', cls: 'bad' },
  closed: { label: 'اتقفلت', cls: 'ok' },
};

const DRAWER_NAME = { drawer: 'درج الكاشير', side: 'الدرج الجانبي' };
const DIR_STYLE = {
  out: { background: '#FFE4E4', color: '#B42318' },
  in: { background: '#E1F7E4', color: '#106B21' },
  move: { background: '#E6F4FF', color: '#144F86' },
};
// Which way did the money go for this operation, and out of / into which drawer.
function dirOf(e, shop) {
  if (e.type === 'transfer') return null;
  const where = DRAWER_NAME[e.src] || SRC_LABEL[e.src] || safeLabel(e.src, shop);
  if (e.type === 'move') {
    const to = (e.to || 'side') === 'side' ? 'side' : 'drawer';
    const from = to === 'side' ? 'drawer' : 'side';
    return { kind: 'move', text: `⇄ نقل من ${DRAWER_NAME[from]} إلى ${DRAWER_NAME[to]}` };
  }
  if (e.type === 'topup' && e.credit) return { kind: 'move', text: `⏳ آجل · سجّلها من حساب «مندوب ${e.machine || 'المكنة'}» (دائن) ← ${e.machine || 'المكنة'} · الدرج مااتأثرش` };
  if (e.type === 'liquidate' && (e.to === 'drawer' || e.to === 'side')) return { kind: 'in', text: `⬇ دخل ${DRAWER_NAME[e.to]}` };
  if (['expense', 'topup', 'withdraw', 'xfer_out', 'liquidate', 'repPay'].includes(e.type)) return { kind: 'out', text: `⬆ خرج من ${where}` };
  if (['income', 'xfer_in'].includes(e.type)) return { kind: 'in', text: `⬇ دخل ${where}` };
  const sign = ENTRY_TYPES[e.type]?.sign;
  if (sign < 0) return { kind: 'out', text: `⬆ خرج من ${where}` };
  if (sign > 0) return { kind: 'in', text: `⬇ دخل ${where}` };
  return null;
}

export function useShopShifts(shops, statuses) {
  const [list, setList] = useState([]);
  const key = shops.map((s) => s.id).join(',') + '|' + statuses.join(',');
  useEffect(() => {
    const map = {};
    const subs = shops.map((s) => onSnapshot(
      query(collection(db, 'shifts'), where('shopId', '==', s.id), where('status', 'in', statuses)),
      (q) => { map[s.id] = q.docs.map((d) => ({ id: d.id, ...d.data() })); setList(Object.values(map).flat()); },
      (e) => console.warn('shifts', e.code),
    ));
    return () => subs.forEach((u) => u());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  return list;
}

export default function Review({ profile, shops, allShops }) {
  // تسليمات العربيات (التحميل والتفريغ) بتظهر جوه فرعها، بمطابقة لينك برنامج البيع
  const canTrucks = ['admin', 'support', 'accountant', 'reviewer'].includes(profile?.role);
  const trucks = useTrucks(canTrucks && shops.length > 0, 60000, allShops || shops);
  const shopTrucks = (trucks.st?.closings || []).filter((c) => c.status === 'مستني').map((c) => ({ c, shop: shopOfClosing(c, allShops || shops).shop }))
    .filter((x) => x.shop && shops.some((s) => s.id === x.shop.id));
  const pending = useShopShifts(shops, ['open', 'submitted', 'reviewing', 'reopened', 'disputed']);
  const [selId, setSelId] = useState(() => { try { const v = sessionStorage.getItem('mdq-open-shift'); sessionStorage.removeItem('mdq-open-shift'); return v; } catch { return null; } });
  useEffect(() => {
    const h = (e) => { setSelId(e.detail); try { sessionStorage.removeItem('mdq-open-shift'); } catch { /* ignore */ } };
    window.addEventListener('mdq-open-shift', h);
    return () => window.removeEventListener('mdq-open-shift', h);
  }, []);
  const shopName = (id) => shops.find((s) => s.id === id)?.name || '';
  const sorted = useMemo(() => {
    const rank = { reviewing: 0, disputed: 1, submitted: 1, open: 2, reopened: 3 };
    return [...pending].sort((a, b) => rank[a.status] - rank[b.status] || (toDate(a.submittedAt || a.openedAt) - toDate(b.submittedAt || b.openedAt)));
  }, [pending]);
  const sel = sorted.find((s) => s.id === selId) || null;
  const selTruck = shopTrucks.find((x) => 'truck:' + x.c.id === selId) || null;
  useEnsureShiftNos(sorted);

  return (
    <div className="wrap">
      <div className="row">
        <aside className="side" style={{ flex: '1 1 300px', maxWidth: 420 }} data-tour="queue">
          {['admin', 'support', 'accountant', 'reviewer'].includes(profile?.role) && <ReceiveGapsCard shops={shops} profile={profile} />}
          <h2 style={{ fontSize: 18, fontWeight: 700 }}>الورديات <span className="muted" style={{ fontWeight: 500 }}>· {sorted.length + shopTrucks.length}</span></h2>
          {shops.length === 0 && <div className="card empty">لسه مفيش محلات مربوطة بحسابك</div>}
          {shops.length > 0 && sorted.length === 0 && shopTrucks.length === 0 && <div className="card empty">مفيش ورديات مستنية مراجعة</div>}
          {sorted.map((s) => {
            const late = s.status === 'submitted' && minutesBetween(s.submittedAt, new Date()) > 60;
            const st = late ? { label: `متأخرة ${durationStr(s.submittedAt)}`, cls: 'bad' } : STATUS[s.status] || STATUS.submitted;
            return (
              <button key={s.id} type="button" className={'q-item' + (selId === s.id ? ' on' : '')} onClick={() => setSelId(s.id)}>
                <span className="spread"><strong>{shopName(s.shopId)}{s.no ? <span className="shift-no-tag">#{s.no}</span> : null}</strong><span className={'badge ' + st.cls}>{st.label}</span></span>
                <span className="small muted">{s.cashierName}{s.registerName && s.register !== 'main' ? ` · ${s.registerName}` : ''} · من {timeStr(s.openedAt || s.openedAtLocal)}{s.submittedAt ? ` لـ ${timeStr(s.submittedAt)}` : ''}</span>
                <span className="tiny muted">{dateStr(s.openedAt || s.openedAtLocal)}</span>
              </button>
            );
          })}
          {shopTrucks.map(({ c, shop }) => (
            <button key={c.id} type="button" className={'q-item' + (selId === 'truck:' + c.id ? ' on' : '')} onClick={() => setSelId('truck:' + c.id)}>
              <span className="spread"><strong>{shop.name}</strong><span className="badge warn">🚚 عربية · جديدة</span></span>
              <span className="small muted">{c.driver} · {c.truck} · سلّم {timeTxt(c.t)}</span>
              <span className="tiny muted">{dayTxt(c.date)}</span>
            </button>
          ))}
          {trucks.err && canTrucks && <div className="tiny muted">العربيات: {trucks.err}</div>}
        </aside>
        <div className="grow">
          {selTruck ? <div className="stack"><TruckCard key={selTruck.c.id} c={selTruck.c} busy={trucks.busy} run={trucks.run} shops={allShops || shops} /><span className="tiny muted">وردية عربية من تطبيق التحميل والتفريغ. بعد التأكيد بتختفي من هنا، وأي عجز بيتسجل على السواق.</span></div> : sel ? <ShiftDetail key={sel.id} shift={sel} shop={shops.find((x) => x.id === sel.shopId)} profile={profile} canReview /> : <div className="card empty" style={{ minHeight: 300, justifyContent: 'center' }}>اختار وردية من القايمة علشان تراجعها</div>}
        </div>
      </div>
    </div>
  );
}

// صور رقمين فودافون (نفس المرحلة ونفس المحفظة) بتتعرض في كارت واحد، وكل صورة ليها «مطابقة» لوحدها
function photoCards(list) {
  const out = [];
  const groups = new Map();
  list.forEach((p) => {
    if (p.kind === 'wallet' && p.line !== undefined && p.line !== null) {
      const k = `${p.stage}|${p.wallet}`;
      if (!groups.has(k)) { groups.set(k, []); out.push(groups.get(k)); }
      groups.get(k).push(p);
    } else out.push([p]);
  });
  return out.map((g) => g.slice().sort((a, b) => Number(a.line ?? 0) - Number(b.line ?? 0)));
}

// shareMode: نسخة للمشاركة (صورة / PDF) — من غير زراير ولا شات، ونتيجة الوردية من الوردية نفسها لو المبيعات مش متاحة.
export function ShiftDetail({ shift, shop: fullShop, profile, canReview, shareMode = false }) {
  const shop = shopForRegister(fullShop, shift.register);
  const toast = useToast();
  const [allEntries, setEntries] = useState([]);
  const [allPhotos, setPhotos] = useState([]);
  const entries = allEntries.filter((e) => !e.deleted);
  const deletedEntries = allEntries.filter((e) => e.deleted);
  const deletedIds = new Set(deletedEntries.map((e) => e.id));
  const photos = allPhotos.filter((p) => !p.entryId || !deletedIds.has(p.entryId));
  const [review, setReview] = useState(null);
  const [xfers, setXfers] = useState([]);
  const [sales, setSales] = useState('');
  const [view, setView] = useState(null);
  const [busy, setBusy] = useState(false);
  const [forceOpen, setForceOpen] = useState(false);
  const [loaded, setLoaded] = useState({ e: false, p: false });

  useEffect(() => {
    setLoaded({ e: false, p: false });
    const a = onSnapshot(query(collection(db, 'shifts', shift.id, 'entries'), orderBy('createdAt', 'asc')), (q) => { setEntries(q.docs.map((d) => ({ id: d.id, ...d.data() }))); setLoaded((l) => ({ ...l, e: true })); }, () => setLoaded((l) => ({ ...l, e: true })));
    const b = onSnapshot(collection(db, 'shifts', shift.id, 'photos'), (q) => { setPhotos(q.docs.map((d) => ({ id: d.id, ...d.data() }))); setLoaded((l) => ({ ...l, p: true })); }, () => setLoaded((l) => ({ ...l, p: true })));
    const c = onSnapshot(doc(db, 'reviews', shift.id), (s) => {
      const r = s.exists() ? s.data() : null;
      setReview(r);
      if (r && r.sales !== null && r.sales !== undefined) setSales((cur) => (cur === '' ? String(r.sales) : cur));
    }, () => {});
    const d = onSnapshot(query(collection(db, 'transfers'), where('shopId', '==', shift.shopId), where('fromShiftId', '==', shift.id)),
      (q) => setXfers(q.docs.map((x) => ({ id: x.id, ...x.data() }))), () => {});
    return () => { a(); b(); c(); d(); };
  }, [shift.id]);

  // Shop wallets (Vodafone Cash «تبع المحل»): their messages give the service fees that stay in the drawer.
  const wsms = useShiftWalletSms(shift, shop);
  const smsFees = shift.status === 'closed' && shift.smsFees ? shift.smsFees : wsms.fees;
  const sum = computeShift({ ...shift, smsFees }, entries, shop, sales === '' ? null : num(sales));
  const rcv = shift.receive || {};
  const hnd = shift.handover || {};
  const status = shift.status;
  // فرق الاستلام: اللي الكاشير ده استلم بيه، واللي بعده استلم منه بيه
  const seesGaps = !shareMode && ['admin', 'support', 'accountant', 'reviewer'].includes(profile?.role);
  const inGap = useShiftGap(shift, shop, seesGaps);
  const nextShift = useNextShift(shift, seesGaps);
  const outGap = useShiftGap(nextShift, shop, seesGaps);
  const reviewing = status === 'reviewing';
  useTour(reviewing ? 's-reviewing' : 's-detail', reviewing ? STAFF_REVIEWING : STAFF_DETAIL, { uid: profile?.id, prio: reviewing ? 3 : 2, enabled: !!canReview });
  const closed = status === 'closed';

  const start = async () => {
    setBusy(true);
    try {
      const b = writeBatch(db);
      b.set(doc(db, 'reviews', shift.id), { shopId: shift.shopId, shiftId: shift.id, day: shift.day, month: shift.month, cashierName: shift.cashierName, accountantUid: profile.id, accountantName: profile.name, startedAt: serverTimestamp(), submittedAtLocal: shift.submittedAtLocal || null, sales: null }, { merge: true });
      b.update(doc(db, 'shifts', shift.id), { status: 'reviewing', reviewer: profile.name, reviewStartedAt: serverTimestamp() });
      await b.commit();
      logAct('review_start', `بدأ مراجعة وردية ${shift.cashierName}`, { shopId: shift.shopId, shiftId: shift.id });
      toast('بدأت المراجعة · اكتب رقم المبيعات');
    } catch (e) { console.error(e); toast('مش قادرين نبدأ المراجعة', 'err'); }
    setBusy(false);
  };

  const saveSales = async () => {
    if (!reviewing || sales === '') return;
    if (review && num(review.sales) === num(sales) && review.sales !== undefined) return;
    try { await updateDoc(doc(db, 'reviews', shift.id), { sales: num(sales), diff: sum.diff, salesAt: serverTimestamp() }); logAct('sales', `كتب رقم المبيعات ${fmt(num(sales))} ج في وردية ${shift.cashierName}`, { shopId: shift.shopId, shiftId: shift.id }); } catch (e) { console.error(e); }
  };

  const unchecked = photos.filter((p) => p.check !== 'ok' && p.check !== 'bad').length;
  const cashierSafe = `خزنة ${shift.cashierName}`;
  // Owner wallets: all transfers of one wallet are posted as one statement (700 + 67 …).
  // التحويل اللي صاحب المحل رفضه («مش بتاع المحل») مش بيتحسب: مش بيتسجّل على السيستم
  const transferEntries = entries.filter((e) => e.type === 'transfer' && !e.smsRejected);
  const opEntries = entries.filter((e) => e.type !== 'transfer');
  // نفس المبلغ على نفس المحفظة أكتر من مرة: تنبيه للمحاسب يراجع الأسماء
  const dupTransfers = Object.values(transferEntries.reduce((m, e) => { const k = `${e.wallet}|${num(e.amount)}`; (m[k] = m[k] || { key: k, wallet: e.wallet, amount: num(e.amount), list: [] }).list.push(e); return m; }, {})).filter((g) => g.list.length > 1);
  // Split operations by drawer: cashier drawer vs side drawer.
  const cashierOps = opEntries.filter((e) => e.src !== 'side');
  const sideOps = opEntries.filter((e) => e.src === 'side');
  const transferMoves = WALLETS.map((w) => {
    const list = transferEntries.filter((e) => e.wallet === w.key);
    if (!list.length) return null;
    return { id: 'tr:' + w.key, title: `تحويلات ${w.label}`, from: cashierSafe, to: w.label, amount: list.reduce((a, e) => a + num(e.amount), 0), parts: list };
  }).filter(Boolean);
  const allMoves = systemMoves(shift, sum, cashierSafe);
  const moves = [...allMoves.filter((m) => m.id !== 'close'), ...transferMoves];
  const endMoves = allMoves.filter((m) => m.id === 'close');
  // ── The same order in every shift (the way the accountant enters it on the POS system) ──
  // 1 receiving → 2 the cashier's operations, same kinds together → 3 machine / wallet differences
  // (they come after the operations, so no safe goes below zero on the system) → 4 service fees → 5 handover.
  const steps = useMemo(() => {
    const sortBy = (l, f) => l.slice().sort((x, y) => String(f(x)).localeCompare(String(f(y)), 'ar') || String(x.createdAtLocal || '').localeCompare(String(y.createdAtLocal || '')));
    const grp = (id, title, list, key) => ({ id, title, items: bundleOps(key ? sortBy(list, key) : sortBy(list, () => '')), count: list.length, total: list.reduce((a, e) => a + num(e.amount), 0) });
    const exp = opEntries.filter((e) => e.type === 'expense');
    const EXP_ORDER = ['supplier', 'advance', 'wage', 'delivery', 'shop'];
    const expKinds = [...new Set(exp.map((e) => e.kind || 'other'))].sort((x, y) => {
      const r = (k) => (EXP_ORDER.includes(k) ? EXP_ORDER.indexOf(k) : k === 'refund' ? 90 : k === 'other' ? 95 : k === 'correction' ? 99 : 50);
      return r(x) - r(y);
    });
    const KIND_TITLE = { supplier: 'مصروفات · موردين', advance: 'مصروفات · سلف موظفين', wage: 'مصروفات · يوميات ومرتبات', delivery: 'مصروفات · قبض دليفري', shop: 'مصروفات · مصروفات المحل', refund: 'مصروفات · مرتجعات عملاء', other: 'مصروفات · حاجات تانية', correction: 'مصروفات · تصحيح من المحاسب' };
    const ops = [
      grp('inc', 'إيرادات', opEntries.filter((e) => e.type === 'income' || e.type === 'xfer_in'), (e) => e.reason || ''),
      ...expKinds.map((k) => { const l = exp.filter((e) => (e.kind || 'other') === k); return grp('exp:' + k, KIND_TITLE[k] || `مصروفات · ${l[0]?.kindLabel || 'تانية'}`, l, (e) => e.sub || ''); }),
      grp('topup', 'شحن رصيد مكن (كاش)', opEntries.filter((e) => e.type === 'topup' && !e.credit), (e) => e.machine || ''),
      grp('credit', 'شحن آجل (من حساب المندوب)', opEntries.filter((e) => e.type === 'topup' && e.credit), (e) => e.machine || ''),
      grp('rep', 'سداد مندوبين', opEntries.filter((e) => e.type === 'repPay'), (e) => e.machine || ''),
      { id: 'tr', title: transferMoves.length ? 'تحويلات العملاء على محافظ صاحب المحل' : '', items: transferMoves.map((m) => ({ m })), count: transferMoves.reduce((a, m) => a + (m.parts?.length || 0), 0), total: transferMoves.reduce((a, m) => a + m.amount, 0) },
      grp('wd', 'سحب لصاحب المحل', opEntries.filter((e) => e.type === 'withdraw'), (e) => e.sub || ''),
      grp('liq', 'تسييل ونقل بين الخزن', opEntries.filter((e) => e.type === 'liquidate' || e.type === 'move'), (e) => e.type),
      grp('xo', 'فلوس لكاشير تاني', opEntries.filter((e) => e.type === 'xfer_out'), () => ''),
    ].filter((g) => g.items.length);
    const known = new Set(ops.flatMap((g) => g.items.flatMap((it) => (it.b ? it.b.parts.map((e) => e.id) : [it.e?.id])).filter(Boolean)));
    const rest = opEntries.filter((e) => !known.has(e.id));
    if (rest.length) ops.push(grp('rest', 'عمليات تانية', rest));
    const pick = (f) => allMoves.filter(f).map((m) => ({ m }));
    const out = [
      { title: 'الاستلام', groups: [{ id: 'o', items: pick((m) => m.id === 'open') }] },
      { title: 'عمليات الكاشير', hint: 'كل نوع ورا بعضه', groups: ops },
      { title: 'فروق المكن والمحافظ', hint: 'بعد العمليات علشان الخزنة ماتنزلش تحت الصفر', groups: [{ id: 'd', items: pick((m) => /^(m|w):/.test(m.id)) }] },
      { title: 'مقابل الخدمة والمصاريف', groups: [{ id: 'f', items: pick((m) => /^(s|wf|f):/.test(m.id)) }] },
      { title: 'التسليم', hint: 'في الآخر خالص', groups: [{ id: 'c', items: pick((m) => m.id === 'close') }] },
    ].filter((st) => st.groups.some((g) => g.items.length));
    // Anything new the steps don't know yet still shows, at the end of the differences.
    const placed = new Set(out.flatMap((st) => st.groups.flatMap((g) => g.items.map((it) => it.m?.id).filter(Boolean))));
    const extra = allMoves.filter((m) => !placed.has(m.id));
    if (extra.length) out.splice(Math.max(out.length - 1, 0), 0, { title: 'حركات تانية', groups: [{ id: 'x', items: extra.map((m) => ({ m })) }] });
    return out.map((st, i) => ({ ...st, n: i + 1 }));
  }, [opEntries, allMoves, transferMoves]); // eslint-disable-line react-hooks/exhaustive-deps
  const autoPosted = review?.autoPosted || {};
  const toggleMove = (m) => setDoc(doc(db, 'reviews', shift.id), { shopId: shift.shopId, autoPosted: { [m.id]: !autoPosted[m.id] } }, { merge: true })
    .then(() => logAct('post', `${autoPosted[m.id] ? 'شال العلامة من' : 'علّم ✓ على'} «${m.title}» ${fmt(m.amount)} ج · وردية ${shift.cashierName}`, { shopId: shift.shopId, shiftId: shift.id }))
    .catch(() => toast('مش قادرين نحفظ', 'err'));
  // البند المتجمع بيتعد حركة واحدة (علامة ✓ واحدة)
  const leftEntries = steps.flatMap((st) => st.groups.flatMap((g) => g.items)).filter((it) => (it.b ? !it.b.posted : it.e && !it.e.posted)).length;
  const leftMoves = [...moves, ...endMoves].filter((m) => !autoPosted[m.id]).length;
  const [typedDiff, setTypedDiff] = useState('');
  const expectAbs = sum.diff === null ? null : Math.round(Math.abs(sum.diff) * 100) / 100;
  const typedOk = expectAbs !== null && typedDiff.trim() !== '' && Math.round(num(typedDiff) * 100) / 100 === expectAbs;
  const blockers = [
    inGap?.status === 'pending' && `فرق استلام ${shift.cashierName} من ${inGap.fromCashier} لسه مستني · اعتمده أو ارفضه الأول`,
    outGap?.status === 'pending' && `${outGap.toCashier} استلم من ${shift.cashierName} بأرقام مختلفة · اعتمد الفرق أو ارفضه الأول`,
    leftMoves + leftEntries > 0 && `فاضل ${leftMoves + leftEntries} حركة ما اتعلّمش عليها`,
    unchecked > 0 && `فاضل ${unchecked} صورة ما اتراجعتش`,
    sum.diff !== null && !typedOk && (typedDiff.trim() === '' ? `اكتب ${sum.diff < 0 ? 'العجز' : sum.diff > 0 ? 'الزيادة' : 'النتيجة'} بإيدك` : 'الرقم اللي كتبته مش زي النتيجة'),
  ].filter(Boolean);

  const close = async () => {
    if (blockers.length) { toast(blockers.join(' · '), 'err'); return; }
    if (sales === '') { toast('اكتب رقم المبيعات الأول', 'err'); return; }
    if (!window.confirm(`تقفيل الوردية بنتيجة: ${diffText(sum.diff)}؟`)) return;
    setBusy(true);
    try {
      const now = new Date();
      const b = writeBatch(db);
      const mins = minutesBetween(review?.startedAt, now);
      b.update(doc(db, 'reviews', shift.id), { sales: num(sales), diff: sum.diff, closedAt: serverTimestamp(), closeMinutes: mins, waitMinutes: minutesBetween(shift.submittedAt, review?.startedAt), totals: { expenses: sum.outCash, income: sum.income, insta: sum.insta, vf: sum.vf, cash: sum.handCash, drawerDiff: sum.drawerDiff, sideDiff: sum.sideDiff } });
      // Shortage: the cashier is alerted, the number stays hidden from him until he answers.
      const nowIso = new Date().toISOString();
      const hadDispute = !!shift.shortageState || (shift.cashierRequests || []).length > 0;
      const reset = { shortageAck: deleteField(), shortageAckAt: deleteField() };
      const alertCashier = sum.diff < 0
        ? { ...reset, shortageState: 'review', cashierAttention: true, cashierUnread: true, lastMsg: { text: 'في عجز في ورديتك · راجع المصروفات والتسليم', side: 'staff', byName: profile.name, at: nowIso } }
        : hadDispute
          ? { ...reset, shortageState: 'cleared', cashierAttention: true, cashierUnread: true, lastMsg: { text: sum.diff === 0 ? 'الوردية اتراجعت واتظبطت · مفيش عجز' : 'الوردية اتراجعت', side: 'staff', byName: profile.name, at: nowIso } }
          : {};
      // الخزن الرئيسية: اللي دخل وخرج منها في الوردية دي بيتضاف على رصيدها المتراكم (لو الوردية اتقفلت تاني بيتحسب الفرق بس)
      const vApplied = { ...(shift.vaultApplied || {}) };
      const vInc = {};
      Object.values(sum.safes).filter((x) => isVaultKey(x.key)).forEach((x) => {
        const id = x.key.slice(VAULT_PREFIX.length);
        const d = Math.round((x.inn - x.out) * 100) / 100;
        const step = Math.round((d - num(vApplied[id])) * 100) / 100;
        if (step) vInc[`vaultBalances.${id}`] = increment(step);
        vApplied[id] = d;
      });
      if (Object.keys(vInc).length) b.update(doc(db, 'shops', shift.shopId), vInc);
      b.update(doc(db, 'shifts', shift.id), { status: 'closed', closedAt: serverTimestamp(), closedBy: profile.name, diff: sum.diff, feeRule: feeRuleOf(shift), smsFees: smsFees || {}, ...(Object.keys(vApplied).length ? { vaultApplied: vApplied } : {}), ...alertCashier });
      if (sum.diff !== 0) {
        b.set(doc(db, 'ledger', shift.id), {
          shopId: shift.shopId, shiftId: shift.id, cashierUid: shift.cashierUid, cashierName: shift.cashierName, day: shift.day, month: shift.month,
          kind: sum.diff < 0 ? 'shortage' : 'overage', amount: Math.abs(sum.diff), confirmed: false, ackRequired: sum.diff < 0, createdAt: serverTimestamp(), by: profile.name,
        });
      } else if (num(shift.diff) !== 0) {
        b.delete(doc(db, 'ledger', shift.id));
      }
      await b.commit();
      logAct('close', `قفل وردية ${shift.cashierName} · ${diffText(sum.diff)} · مبيعات ${fmt(num(sales))} ج`, { shopId: shift.shopId, shiftId: shift.id });
      pushEvent({ type: 'close', shopId: shift.shopId, shiftId: shift.id, to: 'cashier', toUid: shift.cashierUid, title: 'المحاسب قفل ورديتك', body: sum.diff < 0 ? 'فيه عجز في ورديتك · افتح التطبيق وراجعه' : `وردية ${dateStr(shift.openedAt || shift.openedAtLocal)} اتراجعت واتقفلت` });
      {
        const d = sum.diff;
        const res = d < 0 ? `عجز ${fmt(-d)} ج` : d > 0 ? `زيادة ${fmt(d)} ج` : 'مظبوطة ✓';
        pushEvent({ type: 'close_report', shopId: shift.shopId, shiftId: shift.id, to: 'staff',
          title: `تقرير وردية ${shift.cashierName} · ${fullShop?.name || ''}`,
          body: `المبيعات ${fmt(num(sales))} ج · ${res} · المصروفات ${fmt(sum.outCash)} ج · الكاش المتسلّم ${fmt(sum.handCash)} ج · قفلها ${profile.name}` });
      }
      toast('الوردية اتقفلت والتقرير اتبعت');
    } catch (e) {
      console.error(e);
      const why = e?.code === 'permission-denied' ? ' · الحساب ده مالوش صلاحية على حاجة في الوردية دي' : e?.code === 'unavailable' ? ' · النت قاطع، جرّب تاني' : '';
      toast('مش قادرين نقفل الوردية' + why, 'err');
    }
    setBusy(false);
  };

  // "قفل بالنيابة" opens a window with every safe and the number it should hold (see ForceClose.jsx).
  const forceSubmit = () => setForceOpen(true);

  // Cashier sent a request after the shift was closed with a shortage: take it back for review.
  const startAgain = async () => {
    setBusy(true);
    try {
      const b = writeBatch(db);
      b.update(doc(db, 'reviews', shift.id), { startedAt: serverTimestamp(), reopenedForDispute: true });
      b.update(doc(db, 'shifts', shift.id), { status: 'reviewing', reviewer: profile.name, reviewStartedAt: serverTimestamp() });
      await b.commit();
      logAct('review_start', `بدأ مراجعة طلب ${shift.cashierName} على وردية فيها عجز`, { shopId: shift.shopId, shiftId: shift.id });
      toast('بدأت مراجعة الطلب');
    } catch (e) { console.error(e); toast('مش قادرين نبدأ', 'err'); }
    setBusy(false);
  };
  const markRequest = (idx, state) => updateDoc(doc(db, 'shifts', shift.id), { cashierRequests: (shift.cashierRequests || []).map((r, i) => (i === idx ? { ...r, state } : r)) })
    .then(() => logAct('request', `${state === 'rejected' ? 'رفض' : 'نفّذ'} طلب ${shift.cashierName} · وردية ${shift.cashierName}`, { shopId: shift.shopId, shiftId: shift.id }))
    .catch(() => toast('مش قادرين نحفظ', 'err'));

  const [fix, setFix] = useState(null); // { kind: 'entry' | 'photo', target, value }
  const [addOpen, setAddOpen] = useState(false);
  const [addInit, setAddInit] = useState(null); // a cashier request being turned into an expense
  const [reopenOpen, setReopenOpen] = useState(false);
  const [reopenClosedOpen, setReopenClosedOpen] = useState(false);
  const logFix = (what, from, to) => ({ corrections: [...(shift.corrections || []), { what, from, to, by: profile.name, at: new Date().toISOString() }] });
  const fixEntry = async (e, amount) => {
    try {
      await updateDoc(doc(db, 'shifts', shift.id, 'entries', e.id), { amount: num(amount), originalAmount: e.originalAmount ?? e.amount, correctedBy: profile.name, correctedAt: serverTimestamp() });
      await updateDoc(doc(db, 'shifts', shift.id), logFix(entryTitle(e), num(e.amount), num(amount)));
      logAct('fix', `عدّل مبلغ «${entryTitle(e)}» من ${fmt(e.amount)} لـ ${fmt(num(amount))} ج · وردية ${shift.cashierName}`, { shopId: shift.shopId, shiftId: shift.id });
      toast('المبلغ اتعدّل والحساب اتحدّث'); setFix(null);
    } catch (err) { console.error(err); toast('مش قادرين نعدّل', 'err'); }
  };
  // تحويل داخلي بين حسابات نفس المكنة: المحاسب يكتبه أو يعدّله أو يلغيه (0)
  const saveMachineMove = async (mv, amount) => {
    try {
      await updateDoc(doc(db, 'shifts', shift.id), {
        'handover.machineMoves': { ...(hnd.machineMoves || {}), [mv.machine]: { amount, by: 'staff', name: profile.name, at: new Date().toISOString() } },
        ...logFix(`تحويل داخلي في ${mv.machine} (من ${mv.from} لـ ${mv.to})`, mv.amount, amount),
      });
      logAct('fix', `عدّل التحويل الداخلي في ${mv.machine} من ${fmt(mv.amount)} لـ ${fmt(amount)} ج · وردية ${shift.cashierName}`, { shopId: shift.shopId, shiftId: shift.id });
      toast('التحويل اتسجل والحساب اتحدّث');
    } catch (err) { console.error(err); toast('مش قادرين نحفظ', 'err'); }
  };
  // A photo marked "not matching": put the right number where the cashier typed it.
  const fixPhoto = async (p, values) => {
    logAct('fix_photo', `عدّل رقم صورة «${p.label}» لـ ${values.map((v) => fmt(num(v))).join(' + ')} ج · وردية ${shift.cashierName}`, { shopId: shift.shopId, shiftId: shift.id });
    try {
      if (p.entryId) {
        const e = allEntries.find((x) => x.id === p.entryId);
        if (e) await fixEntry(e, values[0]);
        await updateDoc(doc(db, 'shifts', shift.id, 'photos', p.id), { amount: num(values[0]), corrected: true });
        setFix(null);
        return;
      }
      const stageKey = p.stage === 'receive' ? 'receive' : 'handover';
      const st = shift[stageKey] || {};
      const patch = {};
      if (p.kind === 'wallet') {
        const field = stageKey === 'receive' ? 'wallets' : 'walletsTyped';
        // محفظة برقمين: المحاسب بيعدّل كل رقم لوحده، والمجموع هو اللي بيتحسب
        const pField = stageKey === 'receive' ? 'walletParts' : 'walletsTypedParts';
        const oldParts = Array.isArray(st[pField]?.[p.wallet]) ? st[pField][p.wallet] : null;
        const isLine = oldParts && p.line !== undefined && p.line !== null;
        // صورة رقم واحد من الرقمين: يتعدّل رقمها هي بس، والمجموع يتحسب تاني
        const newParts = isLine ? oldParts.map((v, i) => (i === Number(p.line) ? num(values[0]) : num(v))) : values.length > 1 ? values.map((v) => num(v)) : null;
        const total = newParts ? Math.round(newParts.reduce((a, v) => a + v, 0) * 100) / 100 : num(values[0]);
        patch[`${stageKey}.${field}.${p.wallet}`] = total;
        if (newParts) patch[`${stageKey}.${pField}.${p.wallet}`] = newParts;
        const before = isLine ? num(oldParts[Number(p.line)]) : newParts && oldParts ? oldParts.map((v) => fmt(v)).join(' + ') : num(st[field]?.[p.wallet]);
        const after = isLine ? `${fmt(num(values[0]))} · المجموع ${fmt(total)}` : newParts ? `${newParts.map((v) => fmt(v)).join(' + ')} = ${fmt(total)}` : total;
        await updateDoc(doc(db, 'shifts', shift.id), { ...patch, ...logFix(`${p.label} · ${stageKey === 'receive' ? 'استلام' : 'تسليم'}`, before, after) });
      } else {
        const list = (st.machines || []).map((m) => ({ ...m }));
        const idx = list.map((m, i) => (`${m.machine} · ${m.account}` === p.label || m.machine === p.label ? i : -1)).filter((i) => i >= 0);
        const before = idx.map((i) => num(list[i].value)).join(' + ');
        idx.forEach((i, k) => { if (values[k] !== undefined && values[k] !== '') list[i].value = num(values[k]); });
        await updateDoc(doc(db, 'shifts', shift.id), { [`${stageKey}.machines`]: list, ...logFix(`${p.label} · ${stageKey === 'receive' ? 'استلام' : 'تسليم'}`, before, idx.map((i) => num(list[i].value)).join(' + ')) });
      }
      await updateDoc(doc(db, 'shifts', shift.id, 'photos', p.id), { corrected: true });
      toast('الرقم اتعدّل والحساب اتحدّث'); setFix(null);
    } catch (err) { console.error(err); toast('مش قادرين نعدّل', 'err'); }
  };
  const photoFields = (p) => {
    if (p.kind === 'wallet' && !p.entryId) {
      const parts = p.stage === 'receive' ? rcv.walletParts?.[p.wallet] : hnd.walletsTypedParts?.[p.wallet];
      const names = walletLinesOf(shop, p.wallet) || LINE_DEFAULTS;
      if (Array.isArray(parts) && p.line !== undefined && p.line !== null) return [{ label: names[p.line], value: parts[p.line] }];
      if (Array.isArray(parts) && parts.length === 2) {
        const names = walletLinesOf(shop, p.wallet) || LINE_DEFAULTS;
        return parts.map((v, i) => ({ label: names[i], value: v }));
      }
    }
    if (p.entryId || p.kind === 'wallet') return [{ label: 'الرقم الصح', value: photoTyped(p) }];
    const list = (p.stage === 'receive' ? rcv.machines : hnd.machines) || [];
    return list.filter((m) => `${m.machine} · ${m.account}` === p.label || m.machine === p.label).map((m) => ({ label: m.account, value: m.value }));
  };

  const setInOpen = (e) => updateDoc(doc(db, 'shifts', shift.id, 'entries', e.id), { inOpen: !e.inOpen, inOpenBy: profile.name })
    .then(() => logAct('entry_inopen', `${e.inOpen ? 'شال' : 'علّم'} «الشحنة كانت في رصيد الاستلام» · شحن آجل ${fmt(e.amount)} ج ${e.machine || ''}`, { shopId: shift.shopId, shiftId: shift.id }))
    .catch(() => toast('مقدرناش نحفظ · جرّب تاني', 'err'));
  const togglePosted = (e) => updateDoc(doc(db, 'shifts', shift.id, 'entries', e.id), { posted: !e.posted, postedBy: profile.name, postBatch: e.posted ? null : e.id })
    .then(() => logAct('post', `${e.posted ? 'شال العلامة من' : 'علّم ✓ على'} «${entryTitle(e)}» ${fmt(e.amount)} ج · وردية ${shift.cashierName}`, { shopId: shift.shopId, shiftId: shift.id }))
    .catch(() => toast('مش قادرين نحفظ', 'err'));
  // بند متجمع: علامة واحدة على كل العمليات اللي جواه، مع بعض
  const toggleBundle = (b) => {
    const wb = writeBatch(db);
    b.parts.forEach((e) => wb.update(doc(db, 'shifts', shift.id, 'entries', e.id), { posted: !b.posted, postedBy: profile.name, postBatch: b.posted ? null : b.parts[0].id }));
    return wb.commit()
      .then(() => logAct('post', `${b.posted ? 'شال العلامة من' : 'علّم ✓ على'} «${b.title}» ${b.parts.length} عملية · ${fmt(b.amount)} ج · وردية ${shift.cashierName}`, { shopId: shift.shopId, shiftId: shift.id }))
      .catch(() => toast('مش قادرين نحفظ', 'err'));
  };
  const photoOf = (id) => { const p = photos.find((x) => x.id === id); return p ? { ...p, src: photoSrc(shift.id, p) } : null; };
  const checkPhoto = (p, check) => updateDoc(doc(db, 'shifts', shift.id, 'photos', p.id), { check, checkedBy: profile.name, checkedAt: serverTimestamp() })
    .then(() => logAct('photo', `${check === 'ok' ? 'علّم صورة «' + p.label + '» مطابقة' : check === 'bad' ? 'علّم صورة «' + p.label + '» مش مطابقة' : 'شال العلامة من صورة «' + p.label + '»'} · وردية ${shift.cashierName}`, { shopId: shift.shopId, shiftId: shift.id })).catch(() => toast('مش قادرين نحفظ', 'err'));
  const photoTyped = (p) => {
    if (p.kind === 'wallet' && p.line !== undefined && p.line !== null) {
      const parts = p.stage === 'receive' ? rcv.walletParts?.[p.wallet] : hnd.walletsTypedParts?.[p.wallet];
      return Array.isArray(parts) ? parts[p.line] ?? null : p.amount ?? null;
    }
    if (p.kind === 'wallet') return (p.stage === 'receive' ? rcv.wallets?.[p.wallet] : hnd.walletsTyped?.[p.wallet]) ?? p.amount ?? null;
    if (p.kind !== 'machine') return p.amount ?? null;
    const list = (p.stage === 'receive' ? rcv.machines : hnd.machines) || [];
    const m = list.find((x) => `${x.machine} · ${x.account}` === p.label);
    if (m) return m.value;
    const g = list.filter((x) => x.machine === p.label);
    return g.length ? g.reduce((a, x) => a + num(x.value), 0) : null;
  };

  const log = [
    { t: shift.openedAt || shift.openedAtLocal, text: `${shift.cashierName} استلم الوردية${rcv.prevCashier ? ` من ${rcv.prevCashier}` : ''}${rcv.diffFromPrev ? ' · عدّل في أرقام الاستلام' : ''}` },
    ...allEntries.map((e) => ({ t: e.createdAt || e.createdAtLocal, text: `${entryTitle(e)} · ${fmt(e.amount)} ج` })),
    ...deletedEntries.map((e) => ({ t: e.deletedAt || e.deletedAtLocal, text: `🗑 ${e.deletedByName || shift.cashierName} مسح: ${entryTitle(e)} · ${fmt(e.amount)} ج${e.deleteReason ? ` · السبب: ${e.deleteReason}` : ''}` })),
    shift.submittedAt && { t: shift.submittedAt, text: shift.forced ? `${shift.forcedBy} قفل الوردية بالنيابة` : `${shift.cashierName} سلّم الوردية` },
    review?.startedAt && { t: review.startedAt, text: `${review.accountantName} بدأ المراجعة` },
    review?.closedAt && { t: review.closedAt, text: `${review.accountantName} قفل الوردية · ${diffText(review.diff)}` },
  ].filter(Boolean).sort((a, b) => toDate(a.t) - toDate(b.t));

  const resultStyle = sum.diff === null ? { background: 'var(--chip)' } : sum.diff < 0 ? { background: 'var(--red-soft)', color: '#9B1C1C' } : sum.diff > 0 ? { background: 'var(--lime-soft)', color: 'var(--lime-ink)' } : { background: 'var(--blue-soft)', color: '#144F86' };

  const flowOf = (list) => {
    let o = 0;
    let i = 0;
    list.forEach((e) => { const d = dirOf(e, shop); if (d?.kind === 'out') o += num(e.amount); else if (d?.kind === 'in') i += num(e.amount); });
    return `خرج ${fmt(o)} · دخل ${fmt(i)}`;
  };

  // One operation row (used for both "عمليات الكاشير" and "الجانبي").
  // inBundle: جوه بند متجمع، فالعلامة على البند كله مش على العملية.
  const renderOp = (e, inBundle = false) => {
    const ph = e.photoId && photoOf(e.photoId);
    const name = e.sub || e.reason || e.machine || '';
    const dir = dirOf(e, shop);
    return (
      <div key={e.id} className="list-row">
        <label style={{ display: 'flex', alignItems: 'center', gap: 10, flex: '1 1 260px', minWidth: 0 }}>
          {!inBundle && <input type="checkbox" checked={!!e.posted} onChange={() => togglePosted(e)} disabled={!canReview} style={{ width: 20, height: 20, accentColor: 'var(--blue)' }} />}
          <span className="stack" style={{ gap: 1 }}>
            <span style={{ fontWeight: 700 }}>{entryTitle(e)}{e.newItem && <span className="badge warn" style={{ marginInlineStart: 6 }}>جديد</span>}</span>
            <span className="tiny muted">{timeStr(e.createdAt || e.createdAtLocal)} · {e.type === 'topup' && e.credit ? `مندوب ${e.machine || ''} (دائن)` : (SRC_LABEL[e.src] || safeLabel(e.src, shop))}{e.type === 'liquidate' ? ` ← ${safeLabel(e.to, shop)}` : ''}{e.type === 'topup' ? ` ← ${e.machine || ''}${e.account && e.account !== 'الرصيد' ? ` · ${e.account}` : ''}` : ''}{e.type === 'repPay' ? ` ← مندوب ${e.machine || ''}` : ''}</span>
            {dir && !inBundle && <span style={{ alignSelf: 'flex-start', marginTop: 3, padding: '2px 10px', borderRadius: 999, fontSize: 12, fontWeight: 800, ...DIR_STYLE[dir.kind] }}>{dir.text}</span>}
          </span>
        </label>
        {e.type === 'topup' && e.credit && (canReview && !closed
          ? <label className="small" style={{ display: 'flex', alignItems: 'center', gap: 6, fontWeight: 700, background: e.inOpen ? '#EAF3FF' : 'transparent', borderRadius: 10, padding: '4px 8px', cursor: 'pointer' }} title="المندوب شحن قبل ما الكاشير يستلم، فالشحنة جوه رصيد الاستلام">
            <input type="checkbox" checked={!!e.inOpen} onChange={() => setInOpen(e)} style={{ width: 18, height: 18 }} />كانت في رصيد الاستلام
          </label>
          : e.inOpen ? <span className="badge" style={{ background: '#EAF3FF' }}>كانت في رصيد الاستلام</span> : null)}
        {ph && <Img className="thumb" style={{ width: 44, height: 44 }} src={ph.src} alt="صورة" onClick={() => setView(ph.src)} />}
        {name && <span className="small" style={{ display: 'flex', alignItems: 'center' }}>{name}<CopyBtn value={name} label="نسخ الاسم" /></span>}
        <span style={{ display: 'flex', alignItems: 'center', fontWeight: 700, fontSize: 16, minWidth: 90, justifyContent: 'flex-end', gap: 4 }}>
          {e.originalAmount !== undefined && <span className="tiny muted" style={{ textDecoration: 'line-through' }}>{fmt(e.originalAmount)}</span>}
          {fmt(e.amount)}<CopyBtn value={fmt(e.amount)} label="نسخ المبلغ" />
          {canReview && !closed && <button type="button" className="icon-btn" style={{ width: 32, height: 32 }} aria-label={`عدّل مبلغ ${entryTitle(e)}`} title="عدّل المبلغ" onClick={() => setFix({ e, value: String(e.amount) })}><Icon d="gear" size={15} /></button>}
        </span>
        {fix?.e?.id === e.id && (
          <div className="row" style={{ gap: 8, flex: '1 1 100%', alignItems: 'center' }}>
            <input className="input" inputMode="decimal" style={{ flex: '1 1 140px', height: 44 }} value={fix.value} onChange={(ev) => setFix({ ...fix, value: ev.target.value })} aria-label="المبلغ الصح" autoFocus />
            <button type="button" className="btn sm" onClick={() => fixEntry(e, fix.value)}>حفظ التعديل</button>
            <button type="button" className="link" onClick={() => setFix(null)}>إلغاء</button>
          </div>
        )}
      </div>
    );
  };

  const shownDiff = sum.diff === null && shareMode && typeof shift.diff === 'number' ? shift.diff : sum.diff;
  return (
    <div className="stack" style={{ gap: 16 }} data-share-ready={loaded.e && loaded.p ? '1' : '0'}>
      <section className="card spread shift-head" style={{ gap: 16 }} data-tour="shift-head">
        <div style={{ display: 'flex', alignItems: 'center', gap: 18, minWidth: 0 }}>
          {shop?.logo ? <img src={shop.logo} alt="" className="shift-logo" /> : <Avatar name={shop?.name} size={84} color="#FFC99A" />}
          <div className="stack" style={{ gap: 4, minWidth: 0 }}>
            <h1 className="shift-shop">{shop?.name}</h1>
            <span style={{ fontSize: 18, fontWeight: 700 }}>{shift.cashierName}{shift.registerName && shift.register !== 'main' ? <span className="badge info" style={{ marginInlineStart: 8, verticalAlign: 'middle' }}>{shift.registerName}</span> : null}</span>
            <span className="small muted">{dateStr(shift.openedAt || shift.openedAtLocal)} · {timeStr(shift.openedAt || shift.openedAtLocal)} ← {shift.submittedAt ? timeStr(shift.submittedAt) : 'لسه شغالة'} · {durationStr(shift.openedAt || shift.openedAtLocal, shift.submittedAt)}</span>
          </div>
        </div>
        <span style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
          {shift.no ? <span className="shift-no-badge">وردية رقم <b>{shift.no}</b></span> : null}
          {shift.forced && <span className="badge bad">اتقفلت بالنيابة</span>}
          <span className={'badge ' + (STATUS[status] || STATUS.submitted).cls}>{(STATUS[status] || STATUS.submitted).label}</span>
          {shift.staffUnread && <span className="badge warn">💬 رسالة جديدة من الكاشير</span>}
          {reviewing && review?.startedAt && <span className="badge info">بدأت من {durationStr(review.startedAt)}</span>}
          {fullShop?.posUrl && (
            <a className="pos-link keep" data-tour="pos" href={fullShop.posUrl} target="_blank" rel="noopener noreferrer">
              <span className="ic"><Icon d="monitor" size={18} /></span>برنامج البيع بتاع الفرع<Icon d="up" size={14} />
            </a>
          )}
        </span>
      </section>

      {status === 'open' && (
        <section className="card spread no-print" style={{ gap: 10, background: 'linear-gradient(135deg,#DDF6FF,#C4ECFF)' }}>
          <span style={{ lineHeight: 1.7 }}><b>👁 شوف شاشة {shift.cashierName} دلوقتي</b> · زي ما هو شايفها بالظبط وبتتحدّث لوحدها. عرض بس، مفيش حاجة بتتغير.</span>
          <button type="button" className="btn sm" style={{ background: '#0B8BB8' }} onClick={() => openViewer(shift, profile)}>👁 شاشة الكاشير</button>
        </section>
      )}

      {status === 'open' && canReview && (
        <section className="card spread" data-tour="force">
          <span className="muted">الوردية لسه شغالة. لو الكاشير مشي من غير ما يسلّم تقدر تقفلها بالنيابة عنه.</span>
          <button type="button" className="btn soft sm" onClick={forceSubmit}>قفل بالنيابة</button>
        </section>
      )}

      {closed && canReopenClosed(profile) && (
        <section className="card spread no-print" style={{ gap: 10 }}>
          <span className="muted" style={{ lineHeight: 1.7 }}>الوردية مقفولة بنتيجة <b>{diffText(shift.diff)}</b>. لو طلع مصروف أو سبب مش متسجل، رجّعها للمراجعة وضيفه من جوه.</span>
          <button type="button" className="btn soft sm" onClick={() => setReopenClosedOpen(true)}><Icon d="undo" size={16} />افتح الوردية للمراجعة تاني</button>
        </section>
      )}
      {reviewing && shift.closeReopenedBy && (
        <section className="card" style={{ background: '#E6F4FF', lineHeight: 1.7 }}>
          <span><b>الوردية دي كانت مقفولة ورجعت للمراجعة</b> · فتحها {shift.closeReopenedBy}{shift.closeReopenNote ? ` · ${shift.closeReopenNote}` : ''}. ضيف المصروف أو السبب من «إضافة مصروف أو إيراد (تصحيح)» تحت، وقفّلها تاني.</span>
        </section>
      )}

      {status === 'reopened' && (
        <section className="card spread" style={{ background: '#E6F4FF' }}>
          <span style={{ lineHeight: 1.7 }}><b>الوردية مفتوحة للكاشير يعدّلها</b>{shift.reopenNote ? ` · ${shift.reopenNote}` : ''}. أول ما يخلّص هترجعلك «جديدة».</span>
          {canReview && <button type="button" className="btn soft sm" onClick={() => updateDoc(doc(db, 'shifts', shift.id), { status: 'submitted', reopenPending: false, cashierAttention: false }).then(() => logAct('reclose', `قفل وردية ${shift.cashierName} تاني من غير تعديل الكاشير`, { shopId: shift.shopId, shiftId: shift.id })).catch(() => toast('مش قادرين نحفظ', 'err'))}>اقفلها تاني من غير تعديل</button>}
        </section>
      )}

      {status === 'disputed' && (
        <section className="card" style={{ gap: 10, background: '#FFF1F1' }}>
          <h2 className="h2">طلب من {shift.cashierName} بعد قفل الوردية <span className="tiny muted" style={{ fontWeight: 500 }}>· العجز الحالي {diffText(shift.diff)}</span></h2>
          {(shift.cashierRequests || []).map((r, i) => (
            <div key={i} className="list-row" style={{ flexWrap: 'wrap', gap: 10 }}>
              <span className="stack" style={{ gap: 1, flex: '1 1 240px' }}>
                <strong>{r.type === 'expense' ? `مصروف نسيه · ${fmt(r.amount)} ج` : 'طلب تعديل في الاستلام'}</strong>
                <span className="tiny muted">{r.note}</span>
              </span>
              {r.state === 'added' || r.state === 'done' ? <span className="badge ok">اتنفّذ</span> : r.state === 'rejected' ? <span className="badge bad">اترفض</span> : canReview && (
                <span style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                  {r.type === 'expense' && <button type="button" className="btn soft sm" onClick={() => { setAddInit({ index: i, type: 'expense', amount: r.amount, note: r.note }); setAddOpen(true); }}>أضفه</button>}
                  {r.type !== 'expense' && <button type="button" className="btn soft sm" onClick={() => markRequest(i, 'done')}>تمّ التعديل</button>}
                  <button type="button" className="btn soft sm" onClick={() => markRequest(i, 'rejected')}>ارفض</button>
                </span>
              )}
            </div>
          ))}
          {canReview && <button type="button" className="btn" onClick={startAgain} disabled={busy}>ابدأ مراجعة الطلب</button>}
          <span className="tiny muted">نفّذ الطلبات، وبعدين دوس «ابدأ مراجعة الطلب» وقفّل الوردية تاني، والنتيجة الجديدة هتوصل للكاشير.</span>
        </section>
      )}

      {status === 'submitted' && canReview && (
        <section className="card spread" style={{ background: 'var(--blue)', color: '#fff' }} data-tour="start">
          <span style={{ fontSize: 17, fontWeight: 600 }}>الوردية مستنياك. دوس ابدأ وبعدين اكتب رقم المبيعات من السيستم.</span>
          <button type="button" className="btn lime" onClick={start} disabled={busy}>ابدأ المراجعة</button>
        </section>
      )}

      {(reviewing || closed) && (
        <section className="card" style={{ gap: 14 }} data-tour="sales">
          <h2 className="h2">1. رقم المبيعات من السيستم</h2>
          <div className="row" style={{ gap: 14, alignItems: 'stretch' }}>
            <label className="field" style={{ flex: '1 1 220px' }}>إجمالي مبيعات الوردية
              {shareMode
                ? <span className="input" style={{ height: 64, fontSize: 28, fontWeight: 700, background: '#fff', border: '2px solid var(--blue)', display: 'flex', alignItems: 'center' }}>{sales === '' ? '—' : fmt(num(sales))}</span>
                : <input className="input" inputMode="decimal" style={{ height: 64, fontSize: 28, fontWeight: 700, background: '#fff', border: '2px solid var(--blue)' }}
                  value={sales} onChange={(e) => setSales(e.target.value)} onBlur={saveSales} disabled={closed || !canReview} />}
            </label>
            <div className="result" style={shownDiff === sum.diff ? resultStyle : shownDiff < 0 ? { background: 'var(--red-soft)', color: '#9B1C1C' } : shownDiff > 0 ? { background: 'var(--lime-soft)', color: 'var(--lime-ink)' } : { background: 'var(--blue-soft)', color: '#144F86' }}>
              <span className="small" style={{ fontWeight: 600 }}>النتيجة</span>
              <span style={{ fontSize: 28, fontWeight: 800 }}>{diffText(shownDiff)}</span>
            </div>
          </div>
          {sum.diff !== null && sum.sideDiff ? <span className="tiny muted">النتيجة = خزنة الكاشير {fmt(sum.drawerDiff)} + الجانبي {fmt(sum.sideDiff)}</span> : null}
        </section>
      )}

      {inGap && <GapStrip next={shift} g={inGap} profile={profile} shop={fullShop} />}
      {outGap && <GapStrip next={nextShift} g={outGap} profile={profile} shop={fullShop} />}
      {seesGaps && canReview && !closed && !shop?.noSide && rcv.prevShiftId && inGap?.status !== 'pending' && <StaffSideGap shift={shift} shop={shop} entries={entries} profile={profile} />}
      {rcv.diffFromPrev && !inGap && <div className="alert warn small">الكاشير عدّل في أرقام الاستلام{shift.receiveEdits ? ` (${shift.receiveEdits} مرة بعد ما بدأ)` : ''} · اللي قبله سلّم درج {fmt(rcv.prevDrawerTotal)} وجانبي {fmt(rcv.prevSide)}، وهو استلم درج {fmt(rcv.drawerTotal)} وجانبي {fmt(rcv.side)}</div>}
      <Statements c={sum} shift={shift} shop={shop} />
      {canReview && !shareMode && ['submitted', 'reviewing'].includes(status) && sum.machineMoves.filter((x) => x.pct).map((x) => (
        <MachineMoveFix key={`${x.machine}|${x.sig}|${x.amount}|${x.source}`} mv={x} onSave={(v) => saveMachineMove(x, v)} />
      ))}
      {dupTransfers.length > 0 && (
        <div className="alert warn small" style={{ lineHeight: 1.8 }}>
          <strong>⚠️ تحويلات بنفس المبلغ · راجع الأسماء</strong>
          {dupTransfers.map((g) => <div key={g.key}>{fmt(g.amount)} ج × {g.list.length} ({SRC_LABEL[g.wallet] || ''}): {g.list.map((e) => e.smsName || e.byName || '—').join(' · ')}</div>)}
          <div className="tiny">ممكن يكون نفس التحويل اتسجّل مرتين (مرة من إشعار انستاباي ومرة من رسالة البنك). لو كده، صاحب المحل يرفض النسخة الزيادة من «التحويلات».</div>
        </div>
      )}
      <WalletSmsReview shift={shift} shop={shop} data={wsms} canEdit={canReview && shift.status !== 'closed'} />
      <RepDebtsCard shop={fullShop} profile={profile} canEdit={!!canReview} />
      <BillsCompare rcv={rcv} hnd={shift.handover} />
      {shift.handover?.closeRules && (() => {
        const r = shift.handover.closeRules;
        const o = r.orders;
        const n = r.night;
        return (
          <section className="card" style={{ gap: 8, background: r.review ? '#FFF3D6' : '#F4F2FF' }}>
            <h2 className="h2">🔒 شروط القفل{r.review ? ' · ⚠️ محتاجة مراجعة' : ''}</h2>
            {n && (
              <span className="small" style={{ lineHeight: 1.7 }}>
                🌙 معاد القفل {n.close} · {!n.early ? 'قفل في المعاد' : n.ok ? `قفل قبل المعاد بـ ${n.minsLeft} دقيقة بإذن ${n.ok}` : n.offline ? `⚠️ قفل قبل المعاد بـ ${n.minsLeft} دقيقة من غير إذن (النت كان قاطع) · راجع` : `قفل قبل المعاد بـ ${n.minsLeft} دقيقة`}
              </span>
            )}
            {o && (o.failed
              ? <span className="small" style={{ color: '#8A5A00', fontWeight: 700 }}>⚠️ ماتأكدناش من أوردرات التوصيل ({o.msg}) · راجعها في برنامج البيع</span>
              : !o.count
                ? <span className="small">🛵 مكانش فيه أوردرات توصيل مفتوحة</span>
                : (
                  <div className="stack" style={{ gap: 4 }}>
                    <strong className="small">🛵 {o.count} أوردر توصيل مفتوح وقت القفل</strong>
                    {(o.list || []).map((x) => <span key={x.no} className="tiny">فاتورة {x.no} · {fmt(x.total)} ج{x.client ? ` · ${x.client}` : ''} · {x.note || 'من غير تأكيد'}</span>)}
                  </div>
                ))}
          </section>
        );
      })()}
      {shift.handover?.jard && (() => {
        const j = shift.handover.jard;
        return (
          <section className="card" style={{ gap: 8, background: j.shortCount ? '#FFE4E4' : j.overCount ? '#E4F0FF' : '#E2FAB0' }}>
            <h2 className="h2">📋 جرد الوردية{j.test ? ' (تجربة)' : ''}</h2>
            <span className="small">{j.count} صنف · {j.outName} سلّم و{j.inName} استلم{!j.shortCount && !j.overCount ? ' · مفيش فروقات ✅' : ''}</span>
            {j.shortCount > 0 && (
              <div className="stack" style={{ gap: 4 }}>
                <strong className="small" style={{ color: '#9B1C1C' }}>نواقص {j.shortCount} صنف · {fmt(j.shortValue)} ج · فاتورة مبيعات {j.saleNo || '—'} · {({ ok: 'اتأكدنا منها في البرنامج ✓', unverified: '⚠️ الفاتورة ماتأكدتش (البرنامج مارديش)', skipped: '⚠️ الكاشير كمّل من غير تطابق · راجعها', bad: '✗ مش مطابقة', none: 'ماتراجعتش' })[j.saleCheck] || (j.invoice ? 'الكاشير أكّد إنه ضربها' : 'ماتأكدتش')}</strong>
                {(j.short || []).map((l) => <span key={l.code} className="tiny">{l.name} · {fmt(l.diff)} × {fmt(l.sale)} = {fmt(l.value)} ج</span>)}
                <span className="tiny muted">قيمة الفاتورة دي بتدخل في مبيعات الوردية، فبتطلع عجز وردية على الكاشير.</span>
              </div>
            )}
            {j.overCount > 0 && (
              <div className="stack" style={{ gap: 4 }}>
                <strong className="small">زيادة {j.overCount} صنف · {fmt(j.overValue)} ج · فاتورة مرتجع {j.retNo || '—'} · {({ ok: 'اتأكدنا منها في البرنامج ✓', unverified: '⚠️ الفاتورة ماتأكدتش (البرنامج مارديش)', skipped: '⚠️ الكاشير كمّل من غير تطابق · راجعها', bad: '✗ مش مطابقة', none: 'ماتراجعتش' })[j.retCheck] || 'ماتراجعتش'}</strong>
                {(j.over || []).map((l) => <span key={l.code} className="tiny">{l.name} · +{fmt(l.diff)}</span>)}
              </div>
            )}
          </section>
        );
      })()}

      <section className="card" style={{ gap: 0 }} data-tour="moves">
        <div className="spread" style={{ marginBottom: 8 }}>
          <h2 className="h2">2. المصروفات والحركات <span className="tiny muted" style={{ fontWeight: 500 }}>· علّم على كل حاجة دخلتها على السيستم</span></h2>
          {leftMoves + leftEntries > 0 ? <span className="badge warn">فاضل {leftMoves + leftEntries}</span> : <span className="badge ok">✓ كله اتعلّم</span>}
        </div>
        {steps.length === 0 && <div className="empty">مفيش عمليات في الوردية دي</div>}
        {steps.map((st) => (
          <div key={st.n} className="stack" style={{ gap: 0 }}>
            <div className="spread" style={{ margin: '16px 0 4px', padding: '9px 14px', borderRadius: 12, background: '#E6F4FF', color: '#144F86', borderInlineStart: '6px solid var(--blue)', fontSize: 16, fontWeight: 800, gap: 10 }}>
              <span>{st.n}. {st.title}</span>
              {st.hint && <span style={{ fontSize: 12, fontWeight: 600 }}>{st.hint}</span>}
            </div>
            {st.groups.map((g) => (
              <div key={g.id} className="stack" style={{ gap: 0 }}>
                {g.title && (
                  <div className="spread" style={{ padding: '8px 4px 2px', gap: 10 }}>
                    <span className="small" style={{ fontWeight: 800 }}>{g.title}</span>
                    <span className="tiny muted" style={{ fontWeight: 700 }}>{g.count} · {fmt(g.total)} ج</span>
                  </div>
                )}
                {g.items.map((it) => (it.m
                  ? <MoveRow key={it.m.id} m={it.m} on={!!autoPosted[it.m.id]} onToggle={() => toggleMove(it.m)} canReview={canReview} photoOf={photoOf} onView={setView} />
                  : it.b
                    ? <BundleRow key={it.b.id} b={it.b} from={SRC_LABEL[it.b.src] || safeLabel(it.b.src, shop)} dir={dirOf(it.b.parts[0], shop)} onToggle={() => toggleBundle(it.b)} canReview={canReview} shareMode={shareMode} renderPart={(e) => renderOp(e, true)} />
                    : renderOp(it.e)))}
              </div>
            ))}
          </div>
        ))}

        {canReview && !closed && (
          <div className="row" style={{ gap: 8, paddingTop: 12 }}>
            <button type="button" className="btn soft sm" onClick={() => setAddOpen(true)} data-tour="add-fix"><Icon d="plus" size={16} />إضافة مصروف أو إيراد (تصحيح)</button>
            {['submitted', 'reviewing'].includes(status) && <button type="button" className="btn soft sm" onClick={() => setReopenOpen(true)} data-tour="reopen"><Icon d="undo" size={16} />افتح الوردية للكاشير يعدّلها</button>}
          </div>
        )}
        {(shift.corrections || []).length > 0 && (
          <div className="stack" style={{ gap: 2, paddingTop: 10 }}>
            <span className="tiny muted" style={{ fontWeight: 700 }}>تعديلات المحاسب</span>
            {shift.corrections.map((c, i) => <span key={i} className="tiny">{c.by}: {c.what} · من {typeof c.from === 'number' ? fmt(c.from) : c.from} لـ {typeof c.to === 'number' ? fmt(c.to) : c.to}</span>)}
          </div>
        )}
      </section>

      {xfers.filter((t) => t.status !== 'cancelled').length > 0 && (
        <section className="card" style={{ gap: 6 }}>
          <h2 className="h2">فلوس اتبعتت لكاشير تاني</h2>
          {xfers.filter((t) => t.status !== 'cancelled').map((t) => (
            <div key={t.id} className="list-row">
              <span className="stack" style={{ gap: 1, flex: '1 1 220px' }}>
                <strong>{t.kind === 'handover' ? 'تسليم آخر الوردية' : t.kind === 'float' ? 'فكة' : 'فلوس'} ← {t.toRegName}</strong>
                <span className="tiny muted">{timeStr(t.createdAt || t.createdAtLocal)}{t.note ? ` · ${t.note}` : ''}</span>
              </span>
              <strong>{fmt(t.amount)} ج</strong>
              {t.status === 'pending' ? <span className="badge warn">لسه ما اتأكدش</span>
                : <span className={'badge ' + (t.acceptedDiff ? 'bad' : 'ok')}>{t.toName} استلم {fmt(t.acceptedAmount)}{t.acceptedDiff ? ` · فرق ${fmt(t.acceptedDiff)}` : ' ✓'}</span>}
            </div>
          ))}
        </section>
      )}

      {deletedEntries.length > 0 && (
        <section className="card" style={{ gap: 0, background: '#FFF1F1' }}>
          <h2 className="h2" style={{ marginBottom: 4 }}>المحذوفات ({deletedEntries.length}) <span className="tiny muted" style={{ fontWeight: 500 }}>· الكاشير مسحها قبل التسليم ومش داخلة في الحساب</span></h2>
          <DeletedList items={deletedEntries} shop={shop} />
        </section>
      )}

      {photos.length > 0 && (
        <section className="card" data-tour="photos">
          <div className="spread">
            <h2 className="h2">الصور <span className="tiny muted" style={{ fontWeight: 500 }}>· اتأكد إن الرقم اللي في الصورة هو اللي الكاشير كتبه</span></h2>
            {unchecked > 0 ? <span className="badge warn">فاضل {unchecked} صورة</span> : <span className="badge ok">✓ كل الصور اتراجعت</span>}
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(300px, 1fr))', gap: 16 }}>
            {photoCards(photos).map((c) => {
              // صورة واحدة (أو مجموعة صور رقمين فودافون في كارت واحد)
              const one = (p, inGroup) => {
                const ok = p.check === 'ok', bad = p.check === 'bad';
                const typed = photoTyped(p);
                return (
                  <div key={p.id} style={{ background: inGroup ? 'var(--card, #fff)' : 'var(--bg)', borderRadius: 20, padding: 10, display: 'flex', flexDirection: 'column', gap: 8, flex: '1 1 260px', minWidth: 0, border: `2px solid ${ok ? 'var(--lime)' : bad ? 'var(--red)' : 'transparent'}` }}>
                    <ZoomImage src={photoSrc(shift.id, p)} alt={p.label} height={inGroup ? 300 : 340} />
                    <button type="button" className="link" style={{ alignSelf: 'flex-start', fontSize: 13 }} onClick={() => setView(photoSrc(shift.id, p))}>افتحها كبيرة</button>
                    {inGroup ? <span className="small"><b>{photoFields(p)[0]?.label || p.label}</b></span>
                      : <span className="small"><b>{{ transfer: 'تحويل', invoice: 'فاتورة', machine: p.stage === 'receive' ? 'مكنة · استلام' : 'مكنة · تسليم', wallet: p.stage === 'receive' ? 'محفظة · استلام' : 'محفظة · تسليم' }[p.kind]}</b> · {p.label}{p.carried ? <span className="tiny muted"> · ✓ وافق عليها من تسليم {p.carriedFrom}</span> : null}</span>}
                    {typed !== null && <span className="small">الكاشير كتب: <b>{fmt(typed)}</b>{!inGroup && p.kind === 'wallet' && photoFields(p).length > 1 ? <span className="tiny muted"> ({photoFields(p).map((f) => `${f.label} ${fmt(f.value)}`).join(' + ')})</span> : null}</span>}
                    {p.kind === 'transfer' && shop?.walletName && <span className="tiny muted">لازم يكون المستلم: {shop.walletName}</span>}
                    {canReview ? (
                      <span style={{ display: 'flex', gap: 6 }}>
                        <button type="button" className={'chip sm' + (ok ? ' on' : '')} style={{ flex: 1 }} onClick={() => checkPhoto(p, ok ? 'pending' : 'ok')}>{ok ? '✓ مطابقة' : 'مطابقة'}</button>
                        <button type="button" className="chip sm" style={{ flex: 1, background: bad ? 'var(--red)' : undefined, color: bad ? '#fff' : undefined }} onClick={() => checkPhoto(p, bad ? 'pending' : 'bad')}>مش مطابقة</button>
                      </span>
                    ) : <span className={'badge ' + (ok ? 'ok' : bad ? 'bad' : 'warn')}>{ok ? 'مطابقة' : bad ? 'مش مطابقة' : 'لسه'}</span>}
                    {bad && canReview && !closed && <PhotoFix fields={photoFields(p)} done={p.corrected} onSave={(vals) => fixPhoto(p, vals)} />}
                  </div>
                );
              };
              if (c.length === 1) return one(c[0], false);
              const f = c[0];
              const total = f.stage === 'receive' ? rcv.wallets?.[f.wallet] : hnd.walletsTyped?.[f.wallet];
              return (
                <div key={'g' + f.id} style={{ gridColumn: '1 / -1', background: 'var(--bg)', borderRadius: 22, padding: 12, display: 'flex', flexDirection: 'column', gap: 10 }}>
                  <span className="small"><b>{f.stage === 'receive' ? 'محفظة · استلام' : 'محفظة · تسليم'}</b> · {safeLabel(f.wallet, shop)} · رقمين</span>
                  <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap' }}>{c.map((p) => one(p, true))}</div>
                  {total !== undefined && total !== null && <span className="small" style={{ fontWeight: 800 }}>المجموع: {fmt(total)} ج</span>}
                </div>
              );
            })}
          </div>
        </section>
      )}

      {!shareMode && <section className="card" style={{ gap: 10 }} data-tour="s-chat">
        <h2 className="h2">💬 شات الوردية <span className="tiny muted" style={{ fontWeight: 500 }}>· بينك وبين {shift.cashierName}</span></h2>
        <ShiftChat shift={shift} profile={profile} side="staff" />
      </section>}
      {addOpen && <AddCorrection shift={shift} shop={shop} profile={profile} initial={addInit} onSaved={() => { if (addInit) markRequest(addInit.index, 'added'); }} onClose={() => { setAddOpen(false); setAddInit(null); }} />}
      {reopenOpen && <ReopenModal shift={shift} profile={profile} onClose={() => setReopenOpen(false)} />}
      {reopenClosedOpen && <ReopenClosedModal shift={shift} profile={profile} onClose={() => setReopenClosedOpen(false)} />}
      {forceOpen && <ForceClose shift={shift} fullShop={fullShop} shop={shop} entries={entries} profile={profile} onClose={() => setForceOpen(false)} />}

      <div className="row" style={{ gap: 16 }}>
        <section className="card" style={{ flex: '1 1 320px', gap: 4 }}>
          <h2 className="h2" style={{ marginBottom: 6 }}>سجل النشاط</h2>
          {log.map((l, i) => (
            <div key={i} style={{ display: 'flex', gap: 12, fontSize: 13, padding: '4px 0' }}>
              <span className="muted" style={{ width: 70, flexShrink: 0, fontWeight: 600 }}>{timeStr(l.t)}</span><span>{l.text}</span>
            </div>
          ))}
        </section>
        {reviewing && canReview && (
          <section className="card" style={{ flex: '1 1 320px' }} data-tour="close">
            <h2 className="h2">3. التقفيل</h2>
            <span style={{ lineHeight: 1.7 }}>
              {sum.diff === null ? 'اكتب رقم المبيعات علشان النتيجة تطلع.' : sum.diff < 0 ? `العجز ${fmt(-sum.diff)} ج هيتسجل على ${shift.cashierName} في سجل العجز، ويستنى تأكيد إنه اتخصم.` : sum.diff > 0 ? `الزيادة ${fmt(sum.diff)} ج هتتسجل باسم ${shift.cashierName} في سجل الزيادات.` : 'الوردية مضبوطة، مفيش عجز ولا زيادة.'}
            </span>
            {sum.diff !== null && (
              <label className="field">{sum.diff < 0 ? 'اكتب العجز بإيدك' : sum.diff > 0 ? 'اكتب الزيادة بإيدك' : 'اكتب النتيجة بإيدك (0 لو مضبوطة)'}
                <input className="input" inputMode="decimal" value={typedDiff} onChange={(e) => setTypedDiff(e.target.value)} placeholder="المبلغ" style={{ fontSize: 22, fontWeight: 800, textAlign: 'center', borderColor: typedDiff === '' ? undefined : typedOk ? 'var(--lime)' : 'var(--red)' }} />
                {typedDiff !== '' && <span className={'badge ' + (typedOk ? 'ok' : 'bad')}>{typedOk ? '✓ مطابق للنتيجة' : 'مش مطابق، راجع تاني'}</span>}
              </label>
            )}
            {blockers.map((b) => <span key={b} className="badge warn" style={{ whiteSpace: 'normal' }}>{b}</span>)}
            <button type="button" className="btn blue full" onClick={close} disabled={busy || sales === '' || blockers.length > 0}><Icon d="check" />تقفيل الوردية وإرسال التقرير</button>
            <span className="tiny muted">التقرير بيوصل للمدير والأونر في صفحة التقارير.</span>
          </section>
        )}
      </div>
      <PhotoView src={view} onClose={() => setView(null)} />
    </div>
  );
}

// انستاباي / محفظة اتسجلت كذا مرة: بند واحد بإجمالي واحد، والتفاصيل (الوقت والصورة والتعديل) بتتفتح من تحته.
function BundleRow({ b, from, dir, onToggle, canReview, shareMode, renderPart }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="list-row" style={{ background: b.posted ? undefined : '#F2F7FF' }}>
      <label style={{ display: 'flex', alignItems: 'center', gap: 10, flex: '1 1 260px', minWidth: 0 }}>
        <input type="checkbox" checked={b.posted} onChange={onToggle} disabled={!canReview} style={{ width: 20, height: 20, flexShrink: 0, accentColor: 'var(--blue)' }} />
        <span className="stack" style={{ gap: 1, minWidth: 0 }}>
          <span style={{ fontWeight: 700 }}>{b.title}<span className="tiny muted" style={{ fontWeight: 500 }}> · {b.parts.length} تحويل</span></span>
          <span className="tiny muted">{from} ← {b.title}</span>
          <span className="small" style={{ fontWeight: 700, direction: 'ltr', textAlign: 'right' }}>{b.parts.map((e) => fmt(e.amount)).join(' + ')}</span>
          {dir && <span style={{ alignSelf: 'flex-start', marginTop: 3, padding: '2px 10px', borderRadius: 999, fontSize: 12, fontWeight: 800, ...DIR_STYLE[dir.kind] }}>{dir.text}</span>}
        </span>
      </label>
      {!shareMode && <button type="button" className="btn soft sm no-print" aria-expanded={open} onClick={() => setOpen(!open)}>{open ? 'اقفل التفاصيل' : 'التفاصيل والصور'}</button>}
      <span style={{ display: 'flex', alignItems: 'center', fontWeight: 700, fontSize: 16, minWidth: 90, justifyContent: 'flex-end' }}>{fmt(b.amount)}<CopyBtn value={fmt(b.amount)} label="نسخ الإجمالي" /></span>
      {open && <div style={{ flex: '1 1 100%', background: 'var(--bg)', borderRadius: 16, padding: '2px 12px' }}>{b.parts.map((e) => renderPart(e))}</div>}
    </div>
  );
}

function MoveRow({ m, on, onToggle, canReview, photoOf, onView }) {
  return (
    <div className="list-row" style={{ background: on ? undefined : '#F2F7FF', flexWrap: 'wrap' }}>
      <label style={{ display: 'flex', alignItems: 'center', gap: 10, flex: '1 1 260px', minWidth: 0 }}>
        <input type="checkbox" checked={on} onChange={onToggle} disabled={!canReview} style={{ width: 20, height: 20, accentColor: 'var(--blue)' }} />
        <span className="stack" style={{ gap: 1 }}>
          <span style={{ fontWeight: 700 }}>{m.title}{m.parts ? <span className="tiny muted" style={{ fontWeight: 500 }}> · {m.parts.length} تحويل</span> : null}</span>
          <span className="tiny muted">{m.from} ← {m.to}</span>
          {m.parts && <span className="small" style={{ fontWeight: 700, direction: 'ltr', textAlign: 'right' }}>{m.parts.map((e) => fmt(e.amount)).join(' + ')}</span>}
        </span>
      </label>
      {m.parts && (
        <span style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}>
          {m.parts.map((e) => { const ph = e.photoId && photoOf(e.photoId); return ph ? <Img key={e.id} className="thumb" style={{ width: 38, height: 38 }} src={ph.src} alt={`صورة تحويل ${fmt(e.amount)}`} title={fmt(e.amount)} onClick={() => onView(ph.src)} /> : null; })}
        </span>
      )}
      <span style={{ display: 'flex', alignItems: 'center', fontWeight: 700, fontSize: 16, minWidth: 90, justifyContent: 'flex-end' }}>{fmt(m.amount)}<CopyBtn value={fmt(m.amount)} label="نسخ المبلغ" /></span>
    </div>
  );
}

// Safe-to-safe moves the accountant has to make in the POS system for this shift.
function systemMoves(shift, sum, cashierSafe) {
  const rcv = shift.receive || {};
  const hnd = shift.handover || null;
  const list = [];
  if (num(rcv.drawerTotal) > 0) list.push({ id: 'open', title: 'استلام أول المدة', from: 'خزنة التسليم', to: cashierSafe, amount: num(rcv.drawerTotal) });
  (sum.walletInfo || []).filter((w) => w.mode === 'shop' && (w.sales || w.smsFees)).forEach((w) => {
    if (w.sales) list.push({ id: 'w:' + w.key, title: `فرق ${w.label}`, from: w.sales < 0 ? w.label : cashierSafe, to: w.sales < 0 ? cashierSafe : w.label, amount: Math.abs(w.sales) });
    if (w.smsFees) list.push({ id: 'wf:' + w.key, title: `مقابل خدمة ${w.label}`, from: 'إيراد مقابل خدمة', to: w.label, amount: w.smsFees });
  });
  (sum.machineGroups || []).filter((g) => g.affects && (g.sales || g.svc || g.fee)).forEach((g) => {
    if (g.sales) list.push({ id: 'm:' + g.machine, title: `فرق ${g.machine} الإجمالي`, from: g.sales < 0 ? g.machine : cashierSafe, to: g.sales < 0 ? cashierSafe : g.machine, amount: Math.abs(g.sales) });
    if (g.svc) list.push({ id: 's:' + g.machine, title: `مقابل خدمة ${g.machine} (${fmt(g.svcPct)}%)`, from: 'إيراد مقابل خدمة', to: cashierSafe, amount: g.svc });
    if (g.fee) list.push({ id: 'f:' + g.machine, title: `مصاريف ${g.machine} (${fmt(g.rate)}%)`, from: cashierSafe, to: 'مصروف', amount: g.fee });
  });
  if (hnd && hnd.keepDrawer === 'stay' && num(hnd.drawerTotal) > 0) list.push({ id: 'close', title: 'تسليم آخر المدة للي بعده', from: cashierSafe, to: 'خزنة التسليم', amount: num(hnd.drawerTotal) });
  return list;
}

function BillsCompare({ rcv, hnd }) {
  const tot = (b) => FACES.reduce((a, f) => a + f * num(b?.[f]), 0);
  if (!rcv?.bills && !hnd?.bills) return null;
  return (
    <section className="card" style={{ gap: 10 }} data-tour="bills-compare">
      <h2 className="h2">الفئات · استلم وسلّم</h2>
      <div style={{ overflowX: 'auto' }}>
        <table className="table" style={{ minWidth: 420 }}>
          <thead><tr><th>الفئة</th>{FACES.map((f, i) => <th key={f} style={{ background: BILL_BG[i] }}>{f}</th>)}<th>الإجمالي</th></tr></thead>
          <tbody>
            <tr><td><b>استلم</b></td>{FACES.map((f) => <td key={f}>{num(rcv?.bills?.[f])}</td>)}<td><b>{fmt(tot(rcv?.bills))}</b></td></tr>
            <tr><td><b>سلّم</b></td>{FACES.map((f) => <td key={f}>{hnd?.bills ? num(hnd.bills[f]) : '—'}</td>)}<td><b>{hnd?.bills ? fmt(tot(hnd.bills)) : '—'}</b></td></tr>
          </tbody>
        </table>
      </div>
    </section>
  );
}

function MachineMoveFix({ mv, onSave }) {
  const [val, setVal] = useState(String(mv.amount || mv.cap));
  const [busy, setBusy] = useState(false);
  const v = Math.round(num(val) * 100) / 100;
  const bad = val.trim() === '' || v < 0 || v > mv.cap;
  const save = async (x) => { setBusy(true); await onSave(x); setBusy(false); };
  return (
    <section className="card no-print" style={{ gap: 10, background: '#E6F4FF' }}>
      <h2 className="h2">🔁 تحويل بين حسابات {mv.machine}</h2>
      <span className="small" style={{ lineHeight: 1.8 }}>
        {mv.from} نزل <b>{fmt(mv.down)}</b> و{mv.to} زاد <b>{fmt(mv.up)}</b>. {mv.amount > 0
          ? <>متسجل منهم <b>{fmt(mv.amount)} ج</b> تحويل داخلي من غير خدمة.</>
          : 'لو ده رصيد اتنقل جوه المكنة سجّله تحويل، علشان مايتحسبش عليه خدمة.'}
      </span>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
        <input className="input" inputMode="decimal" style={{ flex: '1 1 140px', maxWidth: 220, height: 46, fontWeight: 700 }} value={val} onChange={(e) => setVal(e.target.value)} aria-label="مبلغ التحويل الداخلي" />
        <button type="button" className="btn blue sm" disabled={busy || bad || (v === mv.amount && mv.source !== 'none')} onClick={() => save(v)}>سجّله تحويل داخلي</button>
        {mv.amount > 0 && <button type="button" className="btn soft sm" disabled={busy} onClick={() => save(0)}>مش تحويل · ألغيه</button>}
      </div>
      {bad && <span className="tiny" style={{ color: '#9B1C1C', fontWeight: 700 }}>اكتب مبلغ لحد {fmt(mv.cap)} ج</span>}
    </section>
  );
}

function PhotoFix({ fields, done, onSave }) {
  const [vals, setVals] = useState(() => fields.map((f) => (f.value === null || f.value === undefined ? '' : String(f.value))));
  return (
    <div className="stack" style={{ gap: 6, background: '#FFF1F1', borderRadius: 14, padding: 10 }}>
      <span className="tiny" style={{ fontWeight: 700, color: '#9B1C1C' }}>{done ? '✓ اتعدّل · تقدر تعدّل تاني' : 'اكتب الرقم اللي في الصورة'}</span>
      {fields.map((f, i) => (
        <label key={i} className="small" style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          <span style={{ minWidth: 70 }}>{f.label}</span>
          <input className="input" style={{ height: 40, flex: 1 }} inputMode="decimal" value={vals[i]} onChange={(e) => setVals(vals.map((v, j) => (j === i ? e.target.value : v)))} />
        </label>
      ))}
      <button type="button" className="btn sm" onClick={() => onSave(vals)}>عدّل الرقم</button>
    </div>
  );
}

function AddCorrection({ shift, shop, profile, onClose, initial, onSaved }) {
  const toast = useToast();
  const [type, setType] = useState(initial?.type || 'expense');
  const [src, setSrc] = useState('drawer');
  const [amount, setAmount] = useState(initial?.amount != null ? String(initial.amount) : '');
  const [note, setNote] = useState(initial?.note || '');
  const [busy, setBusy] = useState(false);
  const save = async () => {
    if (num(amount) <= 0) { toast('اكتب المبلغ', 'err'); return; }
    if (!note.trim()) { toast('اكتب السبب', 'err'); return; }
    setBusy(true);
    try {
      await addDoc(collection(db, 'shifts', shift.id, 'entries'), {
        type, src, amount: num(amount), ...(type === 'expense' ? { kind: 'correction', kindLabel: 'تصحيح من المحاسب', note: note.trim() } : { reason: 'تصحيح من المحاسب', note: note.trim() }),
        byAccountant: true, by: profile.id, byName: profile.name, posted: false,
        createdAt: serverTimestamp(), createdAtLocal: new Date().toISOString(),
      });
      await updateDoc(doc(db, 'shifts', shift.id), { corrections: [...(shift.corrections || []), { what: `${type === 'expense' ? 'مصروف' : 'إيراد'} جديد · ${note.trim()}`, from: 0, to: num(amount), by: profile.name, at: new Date().toISOString() }] });
      logAct('correction', `ضاف ${type === 'expense' ? 'مصروف' : 'إيراد'} تصحيح ${fmt(num(amount))} ج · ${note.trim()} · وردية ${shift.cashierName}`, { shopId: shift.shopId, shiftId: shift.id });
      toast('العملية اتضافت والحساب اتحدّث'); if (onSaved) onSaved(); onClose();
    } catch (e) { console.error(e); toast('مش قادرين نضيف', 'err'); setBusy(false); }
  };
  return (
    <Modal title="إضافة عملية تصحيح" icon="plus" color="var(--blue)" onClose={onClose} width={460}>
      <div className="chips">
        <button type="button" className={'chip' + (type === 'expense' ? ' on' : '')} onClick={() => setType('expense')}>مصروف</button>
        <button type="button" className={'chip' + (type === 'income' ? ' on' : '')} onClick={() => setType('income')}>إيراد</button>
      </div>
      <div className="chips">
        <button type="button" className={'chip' + (src === 'drawer' ? ' on' : '')} onClick={() => setSrc('drawer')}>درج الكاشير</button>
        {!shop?.noSide && <button type="button" className={'chip' + (src === 'side' ? ' on' : '')} onClick={() => setSrc('side')}>الدرج الجانبي</button>}
      </div>
      <label className="field">المبلغ<input className="input" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} autoFocus /></label>
      <label className="field">السبب<input className="input" value={note} onChange={(e) => setNote(e.target.value)} placeholder="مثلًا: مصروف الكاشير نسي يسجله" /></label>
      <button type="button" className="btn full" onClick={save} disabled={busy}>{busy ? 'لحظة…' : 'أضف'}</button>
    </Modal>
  );
}

// ↩︎ وردية مقفولة ترجع «بتتراجع»: الإدارة ودعم مدقق والمحاسب بس.
// المحاسب يضيف المصروف أو السبب من جوه («إضافة مصروف أو إيراد»)، ولما يقفلها تاني العجز/الزيادة بيتحسبوا من جديد وسجل العجز بيتصلّح لوحده.
export const canReopenClosed = (profile) => ['admin', 'support', 'accountant'].includes(profile?.role);
export async function reopenClosedShift(shift, profile, note) {
  const b = writeBatch(db);
  b.update(doc(db, 'reviews', shift.id), { startedAt: serverTimestamp(), reopenedAfterClose: true });
  b.update(doc(db, 'shifts', shift.id), {
    status: 'reviewing', reviewer: profile.name, reviewStartedAt: serverTimestamp(),
    closeReopenNote: (note || '').trim(), closeReopenedBy: profile.name, closeReopenedAt: serverTimestamp(), closeReopenCount: (shift.closeReopenCount || 0) + 1,
  });
  await b.commit();
  logAct('reopen', `رجّع وردية ${shift.cashierName} المقفولة للمراجعة تاني${(note || '').trim() ? ` · ${note.trim()}` : ''}`, { shopId: shift.shopId, shiftId: shift.id });
  // افتحها في «المراجعة» على طول
  window.dispatchEvent(new CustomEvent('mdq-go-shift', { detail: { shiftId: shift.id, shopId: shift.shopId } }));
}

export function ReopenClosedModal({ shift, profile, onClose }) {
  const toast = useToast();
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const go = async () => {
    if (!note.trim()) { toast('اكتب السبب الأول', 'err'); return; }
    setBusy(true);
    try { await reopenClosedShift(shift, profile, note); toast('الوردية رجعت للمراجعة · ضيف المصروف وقفّلها تاني'); onClose(); }
    catch (e) { console.error(e); toast('مش قادرين نفتحها', 'err'); setBusy(false); }
  };
  return (
    <Modal title="افتح الوردية للمراجعة تاني" icon="undo" color="var(--blue)" onClose={onClose} width={480}>
      <span className="small" style={{ lineHeight: 1.8 }}>
        وردية <b>{shift.cashierName}</b> هترجع «بتتراجع». من جوه دوس <b>«إضافة مصروف أو إيراد (تصحيح)»</b> وضيف اللي ناقص، وبعدين قفّلها تاني:
        العجز أو الزيادة هيتحسبوا من جديد، وسجل العجز والزيادة هيتصلّح لوحده، و{shift.cashierName} هيوصله إشعار بالنتيجة الجديدة.
      </span>
      <label className="field">ليه بتفتحها؟<input className="input" autoFocus value={note} onChange={(e) => setNote(e.target.value)} placeholder="مثلًا: أيمن قال فيه مصروف محل زجاج 2800 مش متسجل" /></label>
      <button type="button" className="btn full" onClick={go} disabled={busy}>{busy ? 'بيفتحها…' : 'افتحها للمراجعة'}</button>
    </Modal>
  );
}

function ReopenModal({ shift, profile, onClose }) {
  const toast = useToast();
  const [note, setNote] = useState('');
  const go = async () => {
    try {
      await updateDoc(doc(db, 'shifts', shift.id), { status: 'reopened', reopenPending: true, cashierAttention: true, reopenNote: note.trim(), reopenedBy: profile.name, reopenedAt: serverTimestamp(), reopenCount: (shift.reopenCount || 0) + 1 });
      logAct('reopen', `فتح وردية ${shift.cashierName} للكاشير يعدّلها${note.trim() ? ` · ${note.trim()}` : ''}`, { shopId: shift.shopId, shiftId: shift.id });
      pushEvent({ type: 'reopen', shopId: shift.shopId, shiftId: shift.id, to: 'cashier', toUid: shift.cashierUid, title: 'المحاسب فتحلك وردية تعدّلها', body: note.trim() || 'افتح التطبيق وشوف المطلوب' });
      toast(`الوردية اتفتحت لـ ${shift.cashierName} يعدّلها`); onClose();
    } catch (e) { console.error(e); toast('مش قادرين نفتحها', 'err'); }
  };
  return (
    <Modal title="افتح الوردية للكاشير" icon="undo" color="var(--blue)" onClose={onClose} width={460}>
      <span className="small" style={{ lineHeight: 1.7 }}>{shift.cashierName} هيلاقي رسالة أول ما يدخل إن الوردية دي مفتوحة يعدّلها: يضيف أو يمسح عمليات. لما يخلّص هترجعلك «جديدة».</span>
      <label className="field">عاوزه يعدّل إيه؟ (اختياري)<input className="input" value={note} onChange={(e) => setNote(e.target.value)} placeholder="مثلًا: سجّل مصروف المواصلات" /></label>
      <button type="button" className="btn full" onClick={go}>افتحها</button>
    </Modal>
  );
}
