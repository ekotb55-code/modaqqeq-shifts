import { useEffect, useState } from 'react';
import { fmt } from '../lib';
import { DELIV_MODES, dayLabel, delivErrText, delivNightOk, delivRegOk, delivSoftErr, fetchDelivDue, hm } from '../delivPay.js';

// كارت «قبض الدليفري» جوه شاشة المصروف: بيجيب المستحق من السيرفر ويقول للكاشير «اديله كذا».
// onState({ block, wait, due, unmatched, names }) ← شاشة المصروف بتمنع الحفظ أو تحط الحد الأقصى.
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
  if (res.ok) return { due: Math.max(0, res.due), names: (res.days || []).flatMap((d) => d.people.map((p) => p.name)).filter((x, i, a) => a.indexOf(x) === i) };
  if (delivSoftErr(res)) return { unmatched: true };
  return { block: delivErrText(res) };
}

export default function DeliveryPay({ d, amount }) {
  const { night, reg, res, reload } = d;
  const st = delivStateOf(d);
  if (st.block) return <div className="alert bad small" role="alert" style={{ lineHeight: 1.7 }}>🛵 {st.block}</div>;
  if (st.wait) return <div style={{ ...box, background: '#F1F0F7' }} className="small">🛵 بنحسب حساب الدليفري من الحضور وبرنامج البيع… <span className="muted">(ممكن ياخد نص دقيقة)</span></div>;
  if (st.unmatched) return (
    <div style={{ ...box, background: '#FFF1C9' }} className="small" role="alert">
      <b>⚠️ {delivErrText(res)}</b><br />
      اصرف للدليفري عادي، والمصروف هيتسجل «لسه متطابقش». أول ما البرنامج يرد هنطابقه، ولو طلع إنه أخد زيادة هتتخصم من قبض اليوم اللي بعده.
      <div><button type="button" className="link" onClick={reload}>جرّب تاني</button></div>
    </div>
  );
  if (!night || !reg) return null;
  const over = Number(amount) > st.due + 0.009;
  const days = (res.days || []).filter((x) => x.earned || x.forgot?.length);
  return (
    <div className="stack" style={{ ...box, background: '#E9F8EF', gap: 8 }}>
      <span className="spread" style={{ alignItems: 'center' }}>
        <span className="small muted">🛵 حساب الدليفري · {DELIV_MODES[res.mode]}</span>
        <button type="button" className="link small" onClick={reload}>⟳ حدّث</button>
      </span>
      <strong style={{ fontSize: 22, color: st.due > 0 ? '#1F6B12' : '#6B6B80' }}>{st.due > 0 ? `اديله ${fmt(st.due)} ج` : 'مفيش حساب للدليفري دلوقتي'}</strong>
      {res.due < -0.009 && <span className="small" style={{ color: '#B42318' }}>اتصرف زيادة {fmt(-res.due)} ج قبل كده · هتتخصم من الحساب الجاي</span>}
      {(res.open || []).map((p) => <span key={p.name + p.inMs} className="small" style={{ color: '#8A5A00' }}>⏳ {p.name} لسه حاضر من {hm(p.inMs)} · {res.mode === 'hour' ? 'حساب ساعاته هيظهر بعد ما يسجل انصراف' : res.mode === 'both' ? 'الأوردرات محسوبة لحد دلوقتي، والساعات بعد ما يسجل انصراف' : 'الأوردرات محسوبة لحد دلوقتي'}</span>)}
      {over && <span className="small" style={{ color: '#B42318', fontWeight: 700 }}>مينفعش تصرف أكتر من {fmt(st.due)} ج</span>}
      {days.length > 0 && (
        <details>
          <summary className="small" style={{ cursor: 'pointer' }}>اتحسب إزاي؟</summary>
          <div className="stack tiny" style={{ gap: 6, marginTop: 6 }}>
            {days.map((x) => (
              <div key={x.day} style={{ background: 'rgba(255,255,255,.8)', borderRadius: 12, padding: '6px 10px' }}>
                <b>{dayLabel(x.day)}: {fmt(x.earned)} ج</b>
                {' · '}{x.hours} ساعة{res.mode !== 'hour' ? ` · ${x.orders} أوردر` : ''}{res.mode === 'pct' ? ` · توصيل ${fmt(x.fees)} ج` : ''}
                {x.people.map((p) => <div key={p.name + p.inMs}>{p.name}: من {hm(p.inMs)} {p.outMs ? `لـ ${hm(p.outMs)}` : 'لحد دلوقتي'}</div>)}
                {x.forgot?.length > 0 && <div style={{ color: '#B42318' }}>نسي يسجل انصراف (مش محسوب): {x.forgot.join('، ')}</div>}
              </div>
            ))}
            <span>اتحسب {fmt(res.earned)} ج · اتصرف {fmt(res.paid)} ج · من يوم {res.since}</span>
          </div>
        </details>
      )}
    </div>
  );
}
