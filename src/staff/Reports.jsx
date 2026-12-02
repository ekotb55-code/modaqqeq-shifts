import { useEffect, useMemo, useState } from 'react';
import { collection, doc, getDoc, getDocs, onSnapshot, query, where, writeBatch } from '../fs.js';
import { db } from '../firebase';
import { Icon, useToast } from '../ui.jsx';
import { useEnsureShiftNos } from '../shiftNo.js';
import { ShareShiftButton } from '../shareShift.jsx';
import { diffText, durationStr, fmt, minutesBetween, num, openKey, openOf, todayKey, timeStr } from '../lib';
import { ShiftDetail } from './Review.jsx';
import { logAct } from '../activity.js';

export function useByShops(coll, shops, field, value) {
  const [rows, setRows] = useState([]);
  const key = coll + shops.map((s) => s.id).join(',') + field + (Array.isArray(value) ? value.join(',') : value);
  useEffect(() => {
    if (!value || (Array.isArray(value) && !value.length)) { setRows([]); return undefined; }
    const map = {};
    // قيمة واحدة (يوم/شهر) أو كذا يوم مع بعض (آخر أسبوع)
    const cond = Array.isArray(value) ? where(field, 'in', value) : where(field, '==', value);
    const subs = shops.map((s) => onSnapshot(query(collection(db, coll), where('shopId', '==', s.id), cond),
      (q) => { map[s.id] = q.docs.map((d) => ({ id: d.id, ...d.data() })); setRows(Object.values(map).flat()); },
      (e) => console.warn(coll, e.code)));
    return () => subs.forEach((u) => u());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  return rows;
}

export default function Reports({ profile, shops }) {
  const toast = useToast();
  const [mode, setMode] = useState('week');
  const [day, setDay] = useState(todayKey());
  const [month, setMonth] = useState(todayKey().slice(0, 7));
  const [shopId, setShopId] = useState('all');
  const [openId, setOpenId] = useState(null);
  const [found, setFound] = useState(null); // وردية لقيناها بالبحث برقمها (ممكن تكون برّه الفترة المعروضة)
  const [noQ, setNoQ] = useState('');
  const [searching, setSearching] = useState(false);
  const chosen = shopId === 'all' ? shops : shops.filter((s) => s.id === shopId);
  // آخر أسبوع = النهارده و6 أيام قبله
  const weekKey = Array.from({ length: 7 }, (_, i) => todayKey(new Date(Date.now() - i * 86400000))).join(',');
  const week = useMemo(() => weekKey.split(','), [weekKey]);
  const field = mode === 'month' ? 'month' : 'day';
  const value = mode === 'week' ? week : mode === 'day' ? day : month;
  const shifts = useByShops('shifts', chosen, field, value);
  const reviews = useByShops('reviews', chosen, field, value);
  const ledger = useByShops('ledger', chosen, field, value);
  const shopName = (id) => shops.find((s) => s.id === id)?.name || '';
  const rev = (id) => reviews.find((r) => r.id === id);

  const rows = useMemo(() => shifts.map((s) => {
    const r = rev(s.id);
    const t = r?.totals || {};
    return { ...s, sales: r?.sales, diff: s.status === 'closed' ? (r?.diff ?? s.diff) : null, exp: t.expenses, insta: t.insta, vf: t.vf, cash: t.cash ?? (num(s.handover?.drawerTotal) + num(s.handover?.side)), mins: minutesBetween(s.openedAt || s.openedAtLocal, s.submittedAt) };
  }).sort((a, b) => String(b.openedAtLocal).localeCompare(String(a.openedAtLocal))), [shifts, reviews]); // الأحدث فوق // eslint-disable-line react-hooks/exhaustive-deps

  const tot = (k) => rows.reduce((a, r) => a + num(r[k]), 0);
  // كل كاشير ليه لون خفيف ثابت في الجدول، علشان صفوفه تتتبع بالعين
  const ROW_TINTS = ['#EAF2FF', '#FFF0E0', '#ECFADC', '#F3EAFF', '#FFEAF2', '#E2F7F3', '#FFF7D6', '#EDEFF3'];
  const ROW_EDGE = ['#1565D8', '#F08A24', '#5FA80F', '#8A5CE6', '#E0569B', '#0E9384', '#D4A300', '#6B6A80'];
  const tintOf = useMemo(() => {
    const names = [...new Set(rows.map((r) => r.cashierName || ''))].sort((a, b) => a.localeCompare(b, 'ar'));
    return (n) => names.indexOf(n || '') % ROW_TINTS.length;
  }, [rows]); // eslint-disable-line react-hooks/exhaustive-deps

  const byCashier = useMemo(() => {
    const m = {};
    rows.forEach((r) => {
      const c = (m[r.cashierName] ||= { name: r.cashierName, mins: 0, shifts: 0, short: 0, over: 0 });
      c.mins += r.mins || 0; c.shifts += 1;
    });
    ledger.forEach((l) => {
      const c = (m[l.cashierName] ||= { name: l.cashierName, mins: 0, shifts: 0, short: 0, over: 0 });
      if (l.kind === 'shortage') c.short += num(l.amount); else c.over += num(l.amount);
    });
    return Object.values(m);
  }, [rows, ledger]);

  const byAccountant = useMemo(() => {
    const m = {};
    // An accountant sees only his own performance; managers, owners and Modaqqeq see everyone.
    const mineOnly = ['accountant', 'reviewer'].includes(profile.role);
    reviews.filter((r) => r.closedAt && (!mineOnly || r.accountantUid === profile.id)).forEach((r) => {
      const a = (m[r.accountantName] ||= { name: r.accountantName, n: 0, close: 0, wait: 0 });
      a.n += 1; a.close += num(r.closeMinutes); a.wait += num(r.waitMinutes);
    });
    return Object.values(m);
  }, [reviews, profile.role, profile.id]);

  useEnsureShiftNos(rows);
  const openShift = rows.find((r) => r.id === openId) || (found && found.id === openId ? found : null);
  const openIdx = rows.findIndex((r) => r.id === openId);
  const closePop = () => { setOpenId(null); setFound(null); };

  // البحث برقم الوردية: المحاسب بيلاقي ورديات محلاته بس، الإدارة والدعم أي محل
  const searchNo = async (e) => {
    e?.preventDefault?.();
    const n = Number(String(noQ).replace(/[^\d٠-٩]/g, '').replace(/[٠-٩]/g, (d) => '٠١٢٣٤٥٦٧٨٩'.indexOf(d)));
    if (!n) { toast('اكتب رقم الوردية', 'err'); return; }
    const inRows = rows.find((r) => r.no === n);
    if (inRows) { setFound(null); setOpenId(inRows.id); return; }
    setSearching(true);
    try {
      const qs = ['admin', 'support'].includes(profile.role)
        ? [query(collection(db, 'shifts'), where('no', '==', n))]
        : shops.map((sh) => query(collection(db, 'shifts'), where('shopId', '==', sh.id), where('no', '==', n)));
      const res = (await Promise.all(qs.map((q) => getDocs(q).then((x) => x.docs).catch(() => [])))).flat();
      const d = res.find((x) => shops.some((sh) => sh.id === x.data().shopId));
      if (!d) { toast(`مش لاقيين وردية رقم ${n} في محلاتك`, 'err'); return; }
      const sh = { id: d.id, ...d.data() };
      const r = await getDoc(doc(db, 'reviews', sh.id)).then((x) => (x.exists() ? x.data() : null)).catch(() => null);
      setFound({ ...sh, sales: r?.sales, diff: sh.status === 'closed' ? (r?.diff ?? sh.diff) : null });
      setOpenId(sh.id);
    } finally { setSearching(false); }
  };
  const hm = (mins) => `${Math.floor(mins / 60)} س ${mins % 60} د`;

  const deleteShift = async (shiftToDelete) => {
    if (profile.role !== 'admin') return;
    const confirmDelete = window.confirm(`هل أنت متأكد من حذف وردية ${shiftToDelete.cashierName} نهائياً؟ لا يمكن التراجع عن هذا الإجراء!`);
    if (!confirmDelete) return;

    try {
      // لو كانت لسه مفتوحة: الدرج يتفك كمان، وإلا هيفضل مقفول على وردية مش موجودة
      const b = writeBatch(db);
      b.delete(doc(db, 'shifts', shiftToDelete.id));
      const sh = shops.find((s) => s.id === shiftToDelete.shopId);
      if (openOf(sh, shiftToDelete.register)?.id === shiftToDelete.id) b.update(doc(db, 'shops', shiftToDelete.shopId), { [openKey(shiftToDelete.register)]: null });
      await b.commit();
      toast('تم حذف الوردية بنجاح');
      closePop();
      logAct('delete_shift', `قام بحذف وردية ${shiftToDelete.cashierName} (محل ${shopName(shiftToDelete.shopId)})`, { shopId: shiftToDelete.shopId });
    } catch (e) {
      console.error(e);
      toast('حدث خطأ أثناء الحذف', 'err');
    }
  };

  return (
    <div className="wrap">
      <div className="spread no-print">
        <h1 className="title">التقارير</h1>
        <button type="button" className="btn soft sm" onClick={() => window.print()}><Icon d="print" size={18} />طباعة</button>
      </div>
      <section className="card spread no-print" style={{ gap: 12 }} data-tour="rep-filter">
        <div className="chips">
          <button type="button" className={'chip' + (mode === 'week' ? ' on' : '')} onClick={() => setMode('week')}>آخر أسبوع</button>
          <button type="button" className={'chip' + (mode === 'day' ? ' on' : '')} onClick={() => setMode('day')}>تقرير يوم</button>
          <button type="button" className={'chip' + (mode === 'month' ? ' on' : '')} onClick={() => setMode('month')}>تقرير شهر</button>
        </div>
        <div className="chips">
          {mode === 'week' ? <span className="input" style={{ width: 190, display: 'flex', alignItems: 'center' }}>{week[6]} ← {week[0]}</span>
            : mode === 'day' ? <input className="input" type="date" value={day} onChange={(e) => setDay(e.target.value)} style={{ width: 190 }} aria-label="اليوم" />
            : <input className="input" type="month" value={month} onChange={(e) => setMonth(e.target.value)} style={{ width: 190 }} aria-label="الشهر" />}
          <select className="input" value={shopId} onChange={(e) => setShopId(e.target.value)} style={{ width: 220 }} aria-label="المحل">
            <option value="all">كل المحلات</option>
            {shops.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          </select>
        </div>
        <form className="no-search" onSubmit={searchNo}>
          <input className="input" inputMode="numeric" placeholder="رقم الوردية" value={noQ} onChange={(e) => setNoQ(e.target.value)} aria-label="ابحث برقم الوردية" />
          <button type="submit" className="btn sm" disabled={searching}><Icon d="search" size={16} />{searching ? 'بندوّر…' : 'افتح'}</button>
        </form>
      </section>

      <div className="print-area stack" style={{ gap: 16 }}>
        <div className="print-only spread"><img src="./modaqqeq-logo.png" alt="مدقق" style={{ height: 50 }} /><strong>{mode === 'week' ? `تقرير آخر أسبوع ${week[6]} ← ${week[0]}` : mode === 'day' ? `تقرير يوم ${day}` : `تقرير شهر ${month}`} · {shopId === 'all' ? 'كل المحلات' : shopName(shopId)}</strong></div>
        <div className="grid2" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))' }}>
          {[
            ['المبيعات', tot('sales')], ['المصروفات', tot('exp')], ['انستاباي', tot('insta')], ['فودافون كاش', tot('vf')],
            ['العجز', ledger.filter((l) => l.kind === 'shortage').reduce((a, l) => a + num(l.amount), 0)],
            ['الزيادة', ledger.filter((l) => l.kind === 'overage').reduce((a, l) => a + num(l.amount), 0)],
          ].map(([l, v], i) => (
            <div key={l} className={'counter ' + ['c-sky', 'c-orange', 'c-violet', 'c-pink', 'c-yellow', 'c-lime'][i]}><span className="small muted">{l}</span><span className="v">{fmt(v)}<span className="small muted" style={{ fontWeight: 500 }}> ج</span></span></div>
          ))}
        </div>

        <section className="card">
          <h2 className="h2">الورديات <span className="muted small" style={{ fontWeight: 500 }}>· {rows.length}</span></h2>
          <div className="scroll-x">
            <table className="table">
              <thead><tr><th>رقم</th><th>المحل</th><th>الكاشير</th><th>اليوم</th><th>الوقت</th><th>المبيعات</th><th>المصروفات</th><th>انستاباي</th><th>فودافون</th><th>النقدية</th><th>النتيجة</th><th>الحالة</th></tr></thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.id} onClick={() => { setFound(null); setOpenId(r.id); }}
                    style={{ cursor: 'pointer', background: ROW_TINTS[tintOf(r.cashierName)], outline: r.id === openId ? `2px solid ${ROW_EDGE[tintOf(r.cashierName)]}` : undefined, outlineOffset: -2 }}>
                    <td className="no-cell" style={{ boxShadow: `inset -4px 0 0 ${ROW_EDGE[tintOf(r.cashierName)]}` }}>{r.no || '…'}</td><td>{shopName(r.shopId)}</td><td><b style={{ color: ROW_EDGE[tintOf(r.cashierName)] }}>{r.cashierName}</b></td><td>{r.day}</td>
                    <td>{timeStr(r.openedAt || r.openedAtLocal)} ← {r.submittedAt ? timeStr(r.submittedAt) : '…'}</td>
                    <td>{r.sales !== undefined && r.sales !== null ? fmt(r.sales) : '—'}</td><td>{fmt(r.exp)}</td><td>{fmt(r.insta)}</td><td>{fmt(r.vf)}</td><td>{fmt(r.cash)}</td>
                    <td><span className={'badge ' + (r.diff === null ? '' : r.diff < 0 ? 'bad' : r.diff > 0 ? 'ok' : 'info')}>{diffText(r.diff)}</span></td>
                    <td>{{ open: 'شغالة', submitted: 'مستنية مراجعة', reviewing: 'بتتراجع', closed: 'اتقفلت' }[r.status]}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {rows.length === 0 && <div className="empty">مفيش ورديات في الفترة دي</div>}
          </div>
        </section>

        <div className="row" style={{ gap: 16 }}>
          <section className="card" style={{ flex: '1 1 380px' }}>
            <h2 className="h2">الكاشيرية</h2>
            <table className="table">
              <thead><tr><th>الاسم</th><th>ورديات</th><th>ساعات الشغل</th><th>عجز</th><th>زيادة</th></tr></thead>
              <tbody>{byCashier.map((c) => <tr key={c.name}><td><b>{c.name}</b></td><td>{c.shifts}</td><td>{hm(c.mins)}</td><td>{fmt(c.short)}</td><td>{fmt(c.over)}</td></tr>)}</tbody>
            </table>
            {byCashier.length === 0 && <div className="empty">—</div>}
          </section>
          <section className="card" style={{ flex: '1 1 380px' }}>
            <h2 className="h2">{['accountant', 'reviewer'].includes(profile.role) ? 'أدائي' : 'أداء المحاسبين'}</h2>
            <table className="table">
              <thead><tr><th>المحاسب</th><th>قفل</th><th>متوسط الانتظار قبل ما يبدأ</th><th>متوسط وقت التقفيل</th></tr></thead>
              <tbody>{byAccountant.map((a) => <tr key={a.name}><td><b>{a.name}</b></td><td>{a.n}</td><td>{Math.round(a.wait / a.n)} د</td><td>{Math.round(a.close / a.n)} د</td></tr>)}</tbody>
            </table>
            {byAccountant.length === 0 && <div className="empty">—</div>}
          </section>
        </div>
      </div>

      {openShift && (
        <ShiftPopup shift={openShift} shop={shops.find((s) => s.id === openShift.shopId)} shopName={shopName(openShift.shopId)} profile={profile}
          onClose={closePop}
          prev={openIdx > 0 ? () => setOpenId(rows[openIdx - 1].id) : null}
          next={openIdx >= 0 && openIdx < rows.length - 1 ? () => setOpenId(rows[openIdx + 1].id) : null}
          onDelete={profile.role === 'admin' ? () => deleteShift(openShift) : null} />
      )}
    </div>
  );
}

// تقرير الوردية في نافذة فوق الصفحة: رقم الوردية فوق، والسابقة/التالية، ومشاركة، وحذف (للإدارة)
export function ShiftPopup({ shift, shop, shopName, profile, onClose, prev, next, onDelete }) {
  useEffect(() => {
    const k = (e) => {
      if (e.target?.closest?.('input, textarea, select, .modal:not(.shift-modal)')) return;
      if (e.key === 'Escape') onClose();
      // الصفحة عربي (من اليمين للشمال): السهم الشمال = الوردية اللي بعدها
      else if (e.key === 'ArrowLeft' && next) next();
      else if (e.key === 'ArrowRight' && prev) prev();
    };
    window.addEventListener('keydown', k);
    const ov = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => { window.removeEventListener('keydown', k); document.body.style.overflow = ov; };
  }, [onClose, prev, next]);
  return (
    <div className="overlay shift-pop no-print" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div role="dialog" aria-label={`تفاصيل وردية ${shift.cashierName}`} className="modal shift-modal">
        <div className="shift-modal-bar">
          <div className="ttl">
            <strong>{shift.no ? `وردية رقم ${shift.no}` : 'تفاصيل الوردية'} · {shift.cashierName}</strong>
            <span className="small muted">{shopName} · {shift.day} · {durationStr(shift.openedAt || shift.openedAtLocal, shift.submittedAt)}</span>
          </div>
          <button type="button" className="btn soft sm" onClick={prev || undefined} disabled={!prev} title="الوردية اللي قبلها في الجدول">→ السابقة</button>
          <button type="button" className="btn soft sm" onClick={next || undefined} disabled={!next} title="الوردية اللي بعدها في الجدول">التالية ←</button>
          <ShareShiftButton shift={shift} shop={shop} profile={profile} className="btn sm" />
          {onDelete && (
            <button type="button" className="btn sm" style={{ background: '#FEE2E2', color: '#991B1B', border: '1px solid #FCA5A5' }} onClick={onDelete}>
              <Icon d="trash" size={16} /> حذف نهائي
            </button>
          )}
          <button type="button" className="icon-btn" aria-label="إغلاق" onClick={onClose}><Icon d="x" /></button>
        </div>
        <div className="shift-modal-body">
          <ShiftDetail key={shift.id} shift={shift} shop={shop} profile={profile} canReview={false} />
        </div>
      </div>
    </div>
  );
}
