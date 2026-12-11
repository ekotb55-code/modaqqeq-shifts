import { useState } from 'react';
import { useToast } from '../ui.jsx';
import { fmt, num } from '../lib';
import { logAct } from '../activity.js';
import { shopOfClosing, useTrucks } from '../trucks.js';

// «المناديب»: كل تسليمات العربيات في مكان واحد (تطبيق التحميل والتفريغ).
// المندوب بيسلّم من تطبيقه، والتسليم بيظهر هنا وكمان جوه فرعه في «الورديات» (بمطابقة لينك برنامج البيع).
// المحاسب يكتب مبيعات العربية من السيستم ويأكّد، وأي عجز بيتسجل باسم المندوب.
export const dayTxt = (d) => { const m = String(d || '').match(/^(\d{4})-(\d{2})-(\d{2})$/); return m ? `${+m[3]}/${+m[2]}` : d || ''; };
export const timeTxt = (t) => { const m = String(t || '').match(/^(\d{1,2}):(\d{2})/); if (!m) return t || ''; const h = +m[1]; return `${h % 12 || 12}:${m[2]} ${h < 12 ? 'ص' : 'م'}`; };
const r3 = (v) => Math.round(v * 1000) / 1000;

function DiffBadge({ d }) {
  if (d == null || d === '') return <span className="muted">—</span>;
  if (d === 0) return <span className="badge ok">مظبوط</span>;
  return d > 0 ? <span className="badge info">زيادة {fmt(d)} ج</span> : <span className="badge bad">عجز {fmt(-d)} ج</span>;
}

// الفرع بتاع التسليم في الورديات، أو سبب إنه مش مربوط
function ShopTag({ c, shops }) {
  if (!shops) return null;
  const m = shopOfClosing(c, shops);
  return m.shop
    ? <span className="badge info">🏪 {m.shop.name}</span>
    : <span className="badge warn" title={m.why}>⚠️ {m.why}</span>;
}

// كارت تسليم عربية مستني مراجعة: المحاسب يكتب المبيعات ويأكّد
export function TruckCard({ c, busy, run, shops }) {
  const toast = useToast();
  const [sys, setSys] = useState('');
  const k = (() => {
    if (String(sys).trim() === '') return { exp: null, diff: null };
    const exp = r3(c.cashIn + num(sys) - c.exp);
    return { exp, diff: r3(c.cashOut - exp) };
  })();
  const rec = (c.lines || []).filter((x) => x.kind === 'استلام');
  const ex = (c.lines || []).filter((x) => x.kind === 'مصروف');
  const confirm = async () => {
    if (String(sys).trim() === '') { toast('اكتب مبيعات العربية من السيستم الأول', 'err'); return; }
    const ok = await run('a_ok', { id: c.id, sys: num(sys) }, (m) => toast(m, 'err'));
    if (ok) {
      toast(k.diff < 0 ? `اتأكد التسليم واتسجل عجز ${fmt(-k.diff)} ج على ${c.driver}` : 'اتأكد التسليم');
      logAct('rep', `أكّد تسليم المندوب ${c.driver}`);
      setSys('');
    }
  };
  return (
    <section className="card rep-card">
      <div className="spread">
        <div className="stack" style={{ gap: 0 }}><strong style={{ fontSize: 20 }}>🚚 {c.driver}</strong><span className="tiny muted">{c.truck} · {dayTxt(c.date)} · {timeTxt(c.t)}</span></div>
        <span className="badge warn">مستني</span>
      </div>
      {shops && <div><ShopTag c={c} shops={shops} /></div>}
      <div className="rep-nums">
        <div><span className="tiny muted">استلم</span><strong>{fmt(c.cashIn)}</strong></div>
        <div><span className="tiny muted">مصروفات</span><strong>{fmt(c.exp)}</strong></div>
        <div><span className="tiny muted">سلّم</span><strong>{fmt(c.cashOut)}</strong></div>
      </div>
      {(rec.length > 0 || ex.length > 0) && (
        <details>
          <summary className="small" style={{ cursor: 'pointer', fontWeight: 700 }}>التفاصيل ({rec.length + ex.length})</summary>
          <div className="stack" style={{ gap: 4, marginTop: 6 }}>
            {rec.map((x, i) => <div key={'r' + i} className="spread small"><span>استلام · {x.type}{x.note ? ` · ${x.note}` : ''}</span><strong>{fmt(x.amt)}</strong></div>)}
            {ex.map((x, i) => <div key={'e' + i} className="spread small"><span>مصروف · {x.type}{x.note ? ` · ${x.note}` : ''}</span><strong>{fmt(x.amt)}</strong></div>)}
          </div>
        </details>
      )}
      <label className="field">
        <span className="small" style={{ fontWeight: 700 }}>مبيعات العربية من السيستم</span>
        <input className="input" inputMode="decimal" value={sys} onChange={(e) => setSys(e.target.value)} placeholder="اكتب المبيعات" />
      </label>
      <div className="spread small"><span>المفروض يسلّم</span><strong>{k.exp == null ? '—' : `${fmt(k.exp)} ج`}</strong></div>
      <div className="spread small"><span>الفرق</span><DiffBadge d={k.diff} /></div>
      <button type="button" className="btn full" disabled={busy} onClick={confirm}>تأكيد التسليم</button>
    </section>
  );
}

export default function Reps({ shops }) {
  const toast = useToast();
  const { st, err, busy, load, run } = useTrucks(true, 30000);

  if (!st) {
    return (
      <div className="wrap">
        <h1 className="title">المناديب</h1>
        <section className="card">{err ? <div className="spread"><span>{err}</span><button type="button" className="btn sm soft" onClick={() => load()}>حاول تاني</button></div> : <div className="empty">بيحمّل…</div>}</section>
      </div>
    );
  }

  const pend = (st.closings || []).filter((c) => c.status === 'مستني');
  const done = (st.closings || []).filter((c) => c.status !== 'مستني');
  const short = st.short || [];
  const byName = {};
  short.forEach((s) => { byName[s.name] = r3((byName[s.name] || 0) + num(s.amount)); });

  return (
    <div className="wrap">
      <div className="spread">
        <h1 className="title">تسليم المناديب</h1>
        <button type="button" className="btn sm soft" onClick={() => load()} disabled={busy}>تحديث</button>
      </div>
      <span className="sub" style={{ marginTop: -8 }}>المندوب بيسلّم من تطبيق التحميل والتفريغ، والتسليم بيظهر هنا وكمان جوه فرعه في «الورديات». اكتب مبيعات العربية من السيستم، والتطبيق يحسب العجز أو الزيادة.</span>

      <h2 className="h2" style={{ marginTop: 8 }}>مستني مراجعة {pend.length ? <span className="badge warn">{pend.length}</span> : null}</h2>
      {pend.length === 0 && <section className="card"><div className="empty">مفيش تسليمات مستنية</div></section>}
      <div className="reps-grid">
        {pend.map((c) => <TruckCard key={c.id} c={c} busy={busy} run={run} shops={shops} />)}
      </div>

      {done.length > 0 && (
        <>
          <h2 className="h2" style={{ marginTop: 8 }}>اتراجع النهارده</h2>
          <section className="card" style={{ overflowX: 'auto' }}>
            <table className="rep-tbl">
              <thead><tr><th>المندوب</th><th>الفرع</th><th>استلم</th><th>مصروفات</th><th>سلّم</th><th>المبيعات</th><th>النتيجة</th><th>راجعه</th></tr></thead>
              <tbody>{done.map((c) => <tr key={c.id}><td><strong>{c.driver}</strong></td><td>{c.shop || '—'}</td><td>{fmt(c.cashIn)}</td><td>{fmt(c.exp)}</td><td>{fmt(c.cashOut)}</td><td>{fmt(c.sys)}</td><td><DiffBadge d={c.diff} /></td><td className="muted">{c.by}</td></tr>)}</tbody>
            </table>
          </section>
        </>
      )}

      <h2 className="h2" style={{ marginTop: 8 }}>عجز المناديب</h2>
      <section className="card" style={{ overflowX: 'auto' }}>
        {Object.keys(byName).length > 0 && <div className="chips">{Object.entries(byName).map(([n, a]) => <span key={n} className="badge bad">{n}: {fmt(a)} ج</span>)}</div>}
        {short.length === 0 ? <div className="empty">مفيش عجز</div> : (
          <table className="rep-tbl">
            <thead><tr><th>الاسم</th><th>الفرع</th><th>التاريخ</th><th>المبلغ</th><th>البيان</th><th>الحالة</th></tr></thead>
            <tbody>{short.map((s) => (
              <tr key={s.id}><td><strong>{s.name}</strong></td><td>{s.shop || '—'}</td><td>{dayTxt(s.date)}</td><td><strong>{fmt(s.amount)} ج</strong></td><td>{s.note}</td>
                <td>{s.status === 'مؤكد' ? <span className="badge ok">مؤكد</span> : <button type="button" className="btn sm soft" disabled={busy} onClick={async () => { if (await run('a_shconf', { id: s.id }, (m) => toast(m, 'err'))) toast('العجز اتأكد'); }}>تأكيد العجز</button>}</td></tr>
            ))}</tbody>
          </table>
        )}
      </section>
    </div>
  );
}
