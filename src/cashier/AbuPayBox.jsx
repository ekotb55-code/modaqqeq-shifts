// 💰 بوكس «تحصيل أبو سمرة» على شاشة الكاشير (جنب سرعة النت).
// الرقم بيتحسب على سيرفر الورديات كل يوم 7:30 الصبح (payBox في apps-script/Code.gs):
// المطلوب = 90% من صافي المبيعات + اللي اترحّل، في حدود الكاش (الصافي − الفيزا − المحافظ).
// في الأيام اللي مفيهاش تحصيل بيبان «التحصيل الجاي يوم كذا» والمتجمع لحد دلوقتي.
// قبل ما حسبة النهارده تتعمل (قبل 7:30) البوكس مش بيظهر.
// 🧪 دلوقتي تجربة: بيظهر جوه زرار «تجربة» بس (PAY_BOX_LIVE في Code.gs).
import { useEffect, useState } from 'react';
import { auth } from '../firebase';
import { CLOUD } from '../cloud.js';
import { SANDBOX } from '../fs.js';
import { WEEKDAYS, fmt, todayKey } from '../lib';

const dayName = (d) => WEEKDAYS[new Date(d + 'T12:00:00').getDay()];

export function useAbuPay(shopId) {
  const [data, setData] = useState(null);
  useEffect(() => {
    if (!shopId || !CLOUD.url) return undefined;
    let dead = false;
    const load = async () => {
      try {
        if (!auth.currentUser || !navigator.onLine) return;
        const idToken = await auth.currentUser.getIdToken();
        const r = await fetch(CLOUD.url, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify({ action: 'payBox', idToken, shopId }) }).then((x) => x.json());
        if (!dead && r && r.ok) setData(r);
      } catch { /* مفيش نت: بيفضل آخر رقم */ }
    };
    load();
    const t = setInterval(load, 15 * 60 * 1000);
    return () => { dead = true; clearInterval(t); };
  }, [shopId]);
  return data;
}

export default function AbuPayBox({ shopId }) {
  const data = useAbuPay(shopId);
  const b = data?.box;
  if (!b || data.today !== todayKey()) return null;
  // 🧪 لحد ما ننشر: بيظهر جوه «تجربة» بس
  if (!SANDBOX.on && !data.live) return null;
  const late = !b.ready && <span className="tiny" style={{ opacity: 0.8 }}>⏳ أرقام امبارح لسه بتكمل</span>;
  if (!b.col) {
    return (
      <div className="abu-pay soft-box" role="group" aria-label="تحصيل أبو سمرة">
        <span className="small soft">💰 تحصيل أبو سمرة</span>
        <span style={{ fontWeight: 700, fontSize: 16 }}>{b.next ? `التحصيل الجاي يوم ${dayName(b.next)}` : 'مفيش تحصيل الأسبوع ده'}</span>
        {b.acc > 0 && <span className="small soft">متجمع لحد دلوقتي <b style={{ color: '#fff' }}>{fmt(b.acc)}</b> ج</span>}
        {late}
      </div>
    );
  }
  if (!(b.req > 0)) {
    return (
      <div className="abu-pay soft-box" role="group" aria-label="تحصيل أبو سمرة">
        <span className="small soft">💰 تحصيل أبو سمرة النهارده</span>
        <span style={{ fontWeight: 700, fontSize: 18 }}>مفيش مطلوب النهارده ✓</span>
        {late}
      </div>
    );
  }
  return (
    <div className="abu-pay due" role="group" aria-label="تحصيل أبو سمرة النهارده">
      <span className="small" style={{ fontWeight: 700 }}>💰 تحصيل أبو سمرة النهارده</span>
      <span style={{ display: 'flex', alignItems: 'baseline', gap: 6 }}>
        <span className="abu-num">{fmt(b.req)}</span><span className="small" style={{ fontWeight: 700 }}>ج</span>
      </span>
      {b.carry > 1 && <span className="small">منهم <b>{fmt(Math.min(b.carry, b.req))}</b> ج مترحّلين من قبل</span>}
      {late}
    </div>
  );
}
