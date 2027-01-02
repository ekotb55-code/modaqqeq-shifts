import { useCallback, useEffect, useState } from 'react';
import { Icon, useToast } from '../ui.jsx';
import { fmt } from '../lib';
import { logAct } from '../activity.js';
import { droppedOf, hideReturn, markPrinted, returnsStoreOf, shopReturns } from '../abuReturns.js';

// مرتجعات أبو سمرة في الوردية: أول ما المرتجع يتسلم (من المندوب أو المخزن) بيظهر هنا بالكميات النهائية،
// والكاشير يطبعه على برنتر المحل أو يخفيه. ممكن يطبعه تاني.
// المحلات اللي مش أبو سمرة السيرفر بيرجّعلها قايمة فاضية فالكارت مابيظهرش.

const EVERY = 5 * 60 * 1000; // بيسأل كل 5 دقايق وهي مفتوحة (ضغط السيرفر)
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const when = (iso) => { const d = iso ? new Date(iso) : null; return d && !isNaN(d) ? d.toLocaleString('ar-EG', { day: 'numeric', month: 'numeric', hour: 'numeric', minute: '2-digit' }) : ''; };
const dayOf = (iso) => { const d = iso ? new Date(iso) : null; return d && !isNaN(d) ? d.toLocaleDateString('en-GB', { day: 'numeric', month: 'numeric', year: 'numeric' }) : ''; };

// لسه ما اتطبعش، أو المندوب أظهره تاني بعد آخر طباعة
const asked = (r) => !!r.shown && r.shown > (r.lastPrint || '');
const isFresh = (r) => !r.prints || asked(r);

// اللي ما اتسلمش (قرار 2/1/2027): تحت الإجمالي وعليه خط، المندوب رفضه أو المخزن حذفه. مش محسوب في الإجمالي
function droppedHtml(r) {
  const { rep, wh } = droppedOf(r);
  if (!rep.length && !wh.length) return '';
  const cut = 'text-decoration:line-through;text-decoration-thickness:1px';
  const block = (title, list, foot) => (list.length ? `
      <div style="text-align:right;font-weight:800;font-size:12pt;margin-top:8px">${title} (${fmt(list.length)})</div>
      <table style="width:100%;border-collapse:collapse;font-size:11pt;text-align:center"><tbody>${list.map((l) => `
        <tr style="border-bottom:1px dashed #999"><td style="text-align:right;padding:3px 0"><span style="${cut}">${esc(l.name)}</span>${l.note ? `<div style="font-size:9.5pt">السبب: ${esc(l.note)}</div>` : ''}</td><td style="font-weight:800;width:14mm"><span style="${cut}">${fmt(l.qty)}</span></td></tr>`).join('')}</tbody></table>${foot || ''}` : '');
  return `<div style="border-top:2px solid #000;margin-top:8px">
      ${block('✗ المندوب رفض استلام', rep, r.rvSign ? `<div style="text-align:right;font-size:9.5pt;margin-top:2px">أكد الرفض من الفرع: ${esc(r.rvSign)}</div>` : '')}
      ${block('✗ المخزن حذف', wh)}
      <div style="font-size:9.5pt;margin-top:5px">الأصناف دي مش محسوبة في الإجمالي</div>
    </div>`;
}

function printReturn(r, shop) {
  let el = document.getElementById('receipt');
  if (!el) { el = document.createElement('div'); el.id = 'receipt'; el.className = 'receipt'; document.body.appendChild(el); }
  el.className = 'receipt ret-paper'; // في نص الورقة مهما كان عرضها
  // ورقة مختصرة (قرار 22/12/2026): اسم الصنف والكمية بس، وفي الآخر الإجمالي شامل نسبة المخزن
  const rows = (r.lines || []).map((l) => `
    <tr style="border-bottom:1px dashed #999"><td style="text-align:right;padding:3px 0">${esc(l.name)}</td><td style="font-weight:800;width:14mm">${fmt(l.qty)}</td></tr>`).join('');
  el.innerHTML = `
    <div style="font-family:Alexandria,sans-serif;text-align:center">
      <img src="./modaqqeq-logo.png" alt="" style="width:56mm;max-width:90%;height:auto" />
      <div style="font-weight:800;font-size:14pt;margin:4px 0">مرتجع رقم ${esc(r.no)} - ${esc(r.type)}</div>
      <div>${esc(r.store || shop.name || '')} · ${esc(dayOf(r.repDone || r.whAt || r.at))}</div>
      ${r.rep ? `<div style="font-weight:800;font-size:13pt;margin-top:3px">المندوب: ${esc(r.rep)}</div>` : ''}
      <hr />
      <table style="width:100%;border-collapse:collapse;font-size:11pt;text-align:center">
        <thead><tr style="border-bottom:1px solid #000"><th style="text-align:right">الصنف</th><th>الكمية</th></tr></thead>
        <tbody>${rows}</tbody>
      </table>
      <div style="display:flex;justify-content:space-between;font-weight:800;font-size:15pt;margin-top:6px"><span>الإجمالي</span><span>${fmt(r.total)} ج</span></div>
      ${droppedHtml(r)}
    </div>`;
  document.body.classList.add('print-receipt');
  const done = () => { el.className = 'receipt'; document.body.classList.remove('print-receipt'); window.removeEventListener('afterprint', done); };
  window.addEventListener('afterprint', done);
  setTimeout(() => { window.print(); setTimeout(done, 1000); }, 50);
}

export default function ReturnsCard({ shop, shift, profile }) {
  const toast = useToast();
  const store = returnsStoreOf(shop);
  const [list, setList] = useState([]);
  const [off, setOff] = useState(false); // السيرفر لسه مش شغال: نبطّل نسأل
  const [busy, setBusy] = useState('');
  const [showOld, setShowOld] = useState(false);
  const [abo, setAbo] = useState(false); // فرع من أبو سمرة (السيرفر بيقول): زرار التحديث يفضل ظاهر حتى من غير مرتجعات
  const [loading, setLoading] = useState(false);

  const load = useCallback(async () => {
    if (!store || off) return;
    try {
      const j = await shopReturns(store);
      setList(j.list || []);
      setAbo(!!j.abo);
      return j;
    } catch (e) {
      if (e.notReady) setOff(true);
      throw e;
    }
  }, [store, off]);

  useEffect(() => {
    const quiet = () => load().catch(() => {});
    quiet();
    const t = setInterval(() => { if (document.visibilityState === 'visible') quiet(); }, EVERY);
    const vis = () => { if (document.visibilityState === 'visible') quiet(); };
    document.addEventListener('visibilitychange', vis);
    return () => { clearInterval(t); document.removeEventListener('visibilitychange', vis); };
  }, [load]);

  // الكاشير داس تحديث بإيده (المندوب واقف قدامه مستني الورقة)
  const refresh = async () => {
    setLoading(true);
    try {
      const j = await load();
      if (j && !(j.list || []).some(isFresh)) toast('مفيش مرتجع جديد يتطبع');
    } catch (e) { toast(`ماقدرناش نحدّث المرتجعات: ${e.message}`, 'err'); }
    setLoading(false);
  };

  if (!store || off || (list.length === 0 && !abo)) return null;
  const fresh = list.filter(isFresh);
  const old = list.filter((r) => !isFresh(r));

  const print = async (r) => {
    printReturn(r, shop);
    setBusy(r.id);
    try {
      const j = await markPrinted(store, r.id, profile.name);
      setList((l) => l.map((x) => (x.id === r.id ? { ...x, prints: j.prints || (x.prints || 0) + 1, lastPrint: new Date().toISOString() } : x)));
      logAct('returnPrint', `طبع مرتجع أبو سمرة رقم ${r.no} (${r.type}) ${fmt(r.total)} ج`, { shopId: shift.shopId, shiftId: shift.id });
    } catch (e) {
      toast(`اتطبع، بس ماقدرناش نعلّم عليه إنه اتطبع: ${e.message}`, 'err');
    }
    setBusy('');
  };

  const hide = async (r) => {
    if (!window.confirm(`تخفي مرتجع رقم ${r.no} من غير ما تطبعه؟ مش هيظهر هنا تاني.`)) return;
    setBusy(r.id);
    try {
      await hideReturn(store, r.id, profile.name);
      setList((l) => l.filter((x) => x.id !== r.id));
      logAct('returnHide', `أخفى مرتجع أبو سمرة رقم ${r.no} (${r.type}) من غير طباعة`, { shopId: shift.shopId, shiftId: shift.id });
    } catch (e) {
      toast(`المرتجع ما اتخفاش: ${e.message}`, 'err');
    }
    setBusy('');
  };

  const row = (r, again) => (
    <div key={r.id} className="feed-row">
      <span className="stack" style={{ gap: 0, minWidth: 0 }}>
        <span style={{ fontSize: 16, fontWeight: 700 }}>مرتجع رقم {r.no} · {r.type}</span>
        <span className="tiny muted">{r.items} صنف · {fmt(r.qty)} قطعة · {r.rep ? `استلمه المندوب ${r.rep}` : 'استلمه المخزن'} {when(r.repDone || r.whAt)}{again ? ` · اتطبع ${r.prints} مرة` : ''}</span>
        {!again && asked(r) && <span className="tiny" style={{ color: '#D9480F', fontWeight: 700 }}>🖨️ المندوب طلب طباعته{r.prints ? ` · اتطبع قبل كده ${r.prints} مرة` : ''}</span>}
      </span>
      <span style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
        <span style={{ fontSize: 17, fontWeight: 800, whiteSpace: 'nowrap' }}>{fmt(r.total)} ج</span>
        <button type="button" className={again ? 'btn soft sm' : 'btn sm'} style={again ? undefined : { background: '#D9480F', color: '#fff' }} disabled={busy === r.id} onClick={() => print(r)}>
          <Icon d="print" size={18} />{again ? 'اطبع تاني' : 'اطبع'}
        </button>
        {!again && <button type="button" className="btn soft sm" disabled={busy === r.id} onClick={() => hide(r)}>إخفاء</button>}
      </span>
    </div>
  );

  return (
    <section className={'card ' + (fresh.length ? 'tint-orange' : '')} data-tour="abu-returns" style={{ gap: 6 }}>
      <div className="spread">
        <h2 style={{ fontSize: 17, fontWeight: 700 }}>{fresh.length ? `↩️ مرتجع اتسلم · اطبعه (${fresh.length})` : '↩️ مرتجعات أبو سمرة'}</h2>
        <button type="button" className="btn soft sm" disabled={loading} onClick={refresh}><Icon d="refresh" size={18} />{loading ? 'بيحدّث…' : 'تحديث المرتجعات'}</button>
      </div>
      {fresh.length > 0 && <span className="small muted">المرتجع اتسلم من المحل. اطبع الورقة على برنتر المحل، أو دوس «إخفاء» لو مش محتاجها.</span>}
      {fresh.map((r) => row(r, false))}
      {old.length > 0 && (
        <>
          <button type="button" className="link" style={{ alignSelf: 'flex-start' }} onClick={() => setShowOld(!showOld)} aria-expanded={showOld}>
            {showOld ? 'اخفي اللي اتطبع' : `اللي اتطبع قبل كده (${old.length})`}
          </button>
          {showOld && old.map((r) => row(r, true))}
        </>
      )}
    </section>
  );
}
