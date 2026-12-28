// 📹 «عدّ قدام الكاميرا»: رسالة كبيرة مع كل استلام وكل تسليم + شريط ثابت فوق الشاشة وهو بيعدّ.
import { useEffect, useState } from 'react';
import { SANDBOX } from '../fs.js';
import { logAct } from '../activity.js';

const TEXT = {
  receive: { title: 'استلم الوردية قدام الكاميرا', body: 'عدّ الفلوس والدرج قدام الكاميرا، وماتستلمش بعيد عنها.', log: 'أكّد إنه بيستلم الوردية قدام الكاميرا' },
  handover: { title: 'سلّم الوردية قدام الكاميرا', body: 'عدّ الفلوس والدرج قدام الكاميرا، وماتسلّمش بعيد عنها.', log: 'أكّد إنه بيسلّم الوردية قدام الكاميرا' },
};
const KEY = 'mdq-cam-ok'; // آخر 20 استلام/تسليم اتأكدوا على الجهاز (علشان الرسالة ماترجعش مع كل تحديث للصفحة)
const read = () => { try { return JSON.parse(localStorage.getItem(KEY) || '[]'); } catch { return []; } };

export default function CameraNotice({ what, id, shopId, shiftId = null, ask = true }) {
  const t = TEXT[what];
  const [ok, setOk] = useState(() => !ask || (!SANDBOX.on && read().includes(id)));
  // الشريط يقف تحت الهيدر الثابت على طول، مهما كان ارتفاعه
  const [top, setTop] = useState(8);
  useEffect(() => {
    const bar = document.querySelector('.topbar');
    if (!bar) return undefined;
    const f = () => { const c = getComputedStyle(bar); setTop(['sticky', 'fixed'].includes(c.position) ? bar.offsetHeight + (parseFloat(c.top) || 0) + 6 : 30); };
    f();
    const o = new ResizeObserver(f); o.observe(bar);
    window.addEventListener('resize', f);
    return () => { o.disconnect(); window.removeEventListener('resize', f); };
  }, []);
  const done = () => {
    setOk(true);
    if (SANDBOX.on) return;
    try { localStorage.setItem(KEY, JSON.stringify([...read().filter((x) => x !== id), id].slice(-20))); } catch { /* ignore */ }
    logAct('camera_ok', t.log, { shopId, shiftId });
  };
  return (
    <>
      <div style={{ position: 'sticky', top, zIndex: 15, background: '#B3261E', color: '#fff', borderRadius: 16, padding: '12px 16px', textAlign: 'center', fontSize: 20, fontWeight: 900 }}>📹 عدّ قدام الكاميرا</div>
      {!ok && (
        <div className="overlay" style={{ zIndex: 9000 }}>
          <div role="dialog" aria-modal="true" aria-label={t.title} className="modal center" style={{ maxWidth: 620, gap: 16, textAlign: 'center', border: '4px solid #B3261E' }}>
            <span style={{ fontSize: 64, lineHeight: 1 }} aria-hidden="true">📹</span>
            <h2 style={{ fontSize: 32, fontWeight: 900, color: '#B3261E', lineHeight: 1.5 }}>{t.title}</h2>
            <p style={{ fontSize: 22, fontWeight: 900, lineHeight: 1.8, margin: 0 }}>{t.body}</p>
            <p style={{ fontSize: 19, fontWeight: 800, lineHeight: 1.8, margin: 0 }}>لو حصل فرق في الحساب، هنرجع للتسجيل. العدّ قدام الكاميرا بيحفظ حقك.</p>
            <button type="button" className="btn full" style={{ height: 66, fontSize: 21 }} onClick={done}>تمام، أنا قدام الكاميرا</button>
          </div>
        </div>
      )}
    </>
  );
}
