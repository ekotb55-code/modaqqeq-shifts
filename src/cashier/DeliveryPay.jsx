import { useEffect, useState } from 'react';
import { fmt } from '../lib';
import { DELIV_MODES, dayOfMs, delivErrText, delivNightOk, delivRegOk, delivSoftErr, fetchDelivDue, hm } from '../delivPay.js';

// كارت «قبض الدليفري» جوه شاشة المصروف: بيجيب المستحق من السيرفر ويقول للكاشير «اديله كذا».
const box = { borderRadius: 22, padding: '12px 14px', lineHeight: 1.7 };

export function useDelivDue(shop, shift, on) {
  const night = delivNightOk(shop, shift), reg = delivRegOk(shop, shift);
  const [res, setRes] = useState(null);
  const [n, setN] = useState(0);
  useEffect(() => {
    if (!on || !night || !reg) return undefined;
    let dead = false;
    setRes(null);
    fetchDelivDue(shop.id).then((j) => { if (!dead) setRes(j); });
    return () => { dead = true; };
  }, [on, night, reg, shop.id, n]);
  return { night, reg, res, reload: () => setN((x) => x + 1) };
}

export function delivStateOf({ night, reg, res }) {
  if (!reg) return { block: 'قبض الدليفري بيتصرف من درج الكاشير، مش من درج الدليفري' };
  if (!night) return { block: 'قبض الدليفري بيتصرف من وردية الليل بس' };
  if (!res) return { wait: true };
  if (res.ok) return { due: Math.max(0, res.due) };
  if (delivSoftErr(res)) return { unmatched: true };
  return { block: delivErrText(res) };
}

export default function DeliveryPay({ d, amount }) {
  const { night, reg, res, reload } = d;
  const st = delivStateOf(d);
  if (st.block) return <div className="alert bad small" role="alert" style={{ lineHeight: 1.7 }}>🛵 {st.block}</div>;
  if (st.wait) return <div style={{ ...box, background: '#F1F0F7' }} className="small">🛵 بنحسب حساب الدليفري من برنامج البيع… <span className="muted">(ممكن ياخد نص دقيقة)</span></div>;
  if (st.unmatched) return (
    <div style={{ ...box, background: '#FFF1C9' }} className="small" role="alert">
      <b>⚠️ {delivErrText(res)}</b><br />
      اصرف للدليفري عادي، والمصروف هيتسجل «لسه متطابقش». أول ما البرنامج يرد هنطابقه، ولو طلع إنه أخد زيادة هتتخصم من قبض اليوم اللي بعده.
      <div><button type="button" className="link" onClick={reload}>جرّب تاني</button></div>
    </div>
  );
  if (!night || !reg) return null;
  const over = Number(amount) > st.due + 0.009;
  const r = res.recent || {};
  const per = res.periods || [];
  const useH = res.mode === 'hour' || res.mode === 'both';
  return (
    <div className="stack" style={{ ...box, background: '#E9F8EF', gap: 8 }}>
      <span className="spread" style={{ alignItems: 'center' }}>
        <span className="small muted">🛵 حساب الدليفري · {DELIV_MODES[res.mode]}</span>
        <button type="button" className="link small" onClick={reload}>⟳ حدّث</button>
      </span>
      <strong style={{ fontSize: 22, color: st.due > 0 ? '#1F6B12' : '#6B6B80' }}>{st.due > 0 ? `اديله ${fmt(st.due)} ج` : 'مفيش حساب للدليفري دلوقتي'}</strong>
      {res.due < -0.009 && <span className="small" style={{ color: '#B42318' }}>اتصرف زيادة {fmt(-res.due)} ج قبل كده · هتتخصم من الحساب الجاي</span>}
      <span className="small">من آخر قبض: <b>{r.n || 0}</b> أوردر{r.n ? ` (من ${hm(r.firstMs)} لـ ${hm(r.lastMs)})` : ''}{res.mode === 'pct' && r.n ? ` · توصيل ${fmt(r.fees)} ج` : ''}</span>
      {over && <span className="small" style={{ color: '#B42318', fontWeight: 700 }}>مينفعش تصرف أكتر من {fmt(st.due)} ج</span>}
      <details>
        <summary className="small" style={{ cursor: 'pointer' }}>اتحسب إزاي؟</summary>
        <div className="stack tiny" style={{ gap: 6, marginTop: 6 }}>
          {useH && per.map((p) => (
            <div key={p.start} style={{ background: 'rgba(255,255,255,.8)', borderRadius: 12, padding: '6px 10px' }}>
              <b>{dayOfMs(p.start)}: من {hm(p.start)} لـ {p.live ? 'دلوقتي' : hm(p.end)} = {p.hours} ساعة</b>
              <div>أول أوردر {hm(p.first)} (بنحسب إنه جه قبله بربع ساعة) · {p.n} أوردر{p.paid ? ' · اتقفلت بالقبض' : p.gap ? ' · اتقفلت بعد آخر أوردر بربع ساعة' : ''}</div>
            </div>
          ))}
          <span>من يوم {res.since}: {res.orders} أوردر{useH ? ` · ${res.hours} ساعة${res.rates?.count > 1 ? ` × ${res.rates.count} دليفري` : ''}` : ''}{res.mode === 'pct' ? ` · توصيل ${fmt(res.fees)} ج × ${res.rates?.pct}%` : ''} = {fmt(res.earned)} ج</span>
          <span>اتصرف {fmt(res.paid)} ج · الباقي {fmt(res.due)} ج</span>
        </div>
      </details>
    </div>
  );
}
