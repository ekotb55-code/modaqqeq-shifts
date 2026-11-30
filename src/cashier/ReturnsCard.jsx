import { useCallback, useEffect, useState } from 'react';
import { Icon, useToast } from '../ui.jsx';
import { fmt } from '../lib';
import { logAct } from '../activity.js';
import { markPrinted, returnsStoreOf, shopReturns } from '../abuReturns.js';

// مرتجعات أبو سمرة في الوردية: أول ما الفرع يأكد مرتجع من التطبيق المجمع بيظهر هنا «تم عمل مرتجع - اطبع»،
// والكاشير بيطبعه على برنتر المحل علشان المندوب يستلم البضاعة. ممكن يطبعه تاني.
// المحلات اللي مش أبو سمرة السيرفر بيرجّعلها قايمة فاضية فالكارت مابيظهرش.

const EVERY = 5 * 60 * 1000; // بيسأل كل 5 دقايق وهي مفتوحة
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const when = (iso) => { const d = iso ? new Date(iso) : null; return d && !isNaN(d) ? d.toLocaleString('ar-EG', { day: 'numeric', month: 'numeric', hour: 'numeric', minute: '2-digit' }) : ''; };

function printReturn(r, shop, profile) {
  let el = document.getElementById('receipt');
  if (!el) { el = document.createElement('div'); el.id = 'receipt'; el.className = 'receipt'; document.body.appendChild(el); }
  const rows = (r.lines || []).map((l) => `
    <tr><td style="text-align:right;padding:2px 0">${esc(l.name)}</td><td>${fmt(l.qty)}</td><td>${fmt(l.price)}</td><td>${fmt(l.total)}</td></tr>`).join('');
  el.innerHTML = `
    <div style="font-family:Alexandria,sans-serif;text-align:center">
      <img src="./modaqqeq-logo.png" alt="" style="max-width:40mm" />
      <div style="font-weight:800;font-size:14pt;margin:4px 0">مرتجع أبو سمرة رقم ${esc(r.no)}</div>
      <div>الفرع: ${esc(r.store || shop.name || '')}</div>
      <div style="font-weight:800;font-size:13pt;margin:2px 0">النوع: ${esc(r.type)}</div>
      <div>اتعمل: ${esc(when(r.at))} · ${esc(r.by)}</div>
      <hr />
      <table style="width:100%;border-collapse:collapse;font-size:9.5pt;text-align:center">
        <thead><tr style="border-bottom:1px solid #000"><th style="text-align:right">الصنف</th><th>ك</th><th>سعر</th><th>إجمالي</th></tr></thead>
        <tbody>${rows}</tbody>
      </table>
      <hr />
      <table style="width:100%;font-size:11pt">
        <tr><td style="text-align:right">المجموع (${esc(r.items)} صنف · ${fmt(r.qty)} قطعة)</td><td style="text-align:left">${fmt(r.sub)}</td></tr>
        <tr><td style="text-align:right">+ نسبة المخزن ${fmt(r.rate)}%</td><td style="text-align:left">${fmt(r.rateVal)}</td></tr>
        <tr style="font-weight:800;font-size:14pt"><td style="text-align:right">الإجمالي</td><td style="text-align:left">${fmt(r.total)} ج</td></tr>
      </table>
      <hr />
      <div>طبعه: ${esc(profile.name)} · ${esc(new Date().toLocaleString('ar-EG'))}</div>
      <div style="margin-top:8mm;text-align:right">توقيع المندوب المستلم: ..................</div>
      <div style="margin-top:6mm;text-align:right">توقيع الكاشير: ..................</div>
    </div>`;
  document.body.classList.add('print-receipt');
  const done = () => { document.body.classList.remove('print-receipt'); window.removeEventListener('afterprint', done); };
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

  const load = useCallback(async () => {
    if (!store || off) return;
    try {
      const j = await shopReturns(store);
      setList(j.list || []);
    } catch (e) {
      if (e.notReady) setOff(true);
    }
  }, [store, off]);

  useEffect(() => {
    load();
    const t = setInterval(() => { if (document.visibilityState === 'visible') load(); }, EVERY);
    const vis = () => { if (document.visibilityState === 'visible') load(); };
    document.addEventListener('visibilitychange', vis);
    return () => { clearInterval(t); document.removeEventListener('visibilitychange', vis); };
  }, [load]);

  if (!store || off || list.length === 0) return null;
  const fresh = list.filter((r) => !r.prints);
  const old = list.filter((r) => r.prints > 0);

  const print = async (r) => {
    printReturn(r, shop, profile);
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

  const row = (r, again) => (
    <div key={r.id} className="feed-row">
      <span className="stack" style={{ gap: 0, minWidth: 0 }}>
        <span style={{ fontSize: 16, fontWeight: 700 }}>مرتجع رقم {r.no} · {r.type}</span>
        <span className="tiny muted">{r.items} صنف · {fmt(r.qty)} قطعة · {when(r.at)} · {r.by}{again ? ` · اتطبع ${r.prints} مرة` : ''}</span>
      </span>
      <span style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
        <span style={{ fontSize: 17, fontWeight: 800, whiteSpace: 'nowrap' }}>{fmt(r.total)} ج</span>
        <button type="button" className={again ? 'btn soft sm' : 'btn sm'} style={again ? undefined : { background: '#D9480F', color: '#fff' }} disabled={busy === r.id} onClick={() => print(r)}>
          <Icon d="print" size={18} />{again ? 'اطبع تاني' : 'اطبع'}
        </button>
      </span>
    </div>
  );

  return (
    <section className={'card ' + (fresh.length ? 'tint-orange' : '')} data-tour="abu-returns" style={{ gap: 6 }}>
      <div className="spread">
        <h2 style={{ fontSize: 17, fontWeight: 700 }}>{fresh.length ? `↩️ تم عمل مرتجع · اطبعه (${fresh.length})` : '↩️ مرتجعات أبو سمرة'}</h2>
        <button type="button" className="icon-btn" aria-label="تحديث المرتجعات" title="تحديث" onClick={load}><Icon d="refresh" size={18} /></button>
      </div>
      {fresh.length > 0 && <span className="small muted">اطبع المرتجع على برنتر المحل وسلّمه للمندوب مع البضاعة.</span>}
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
