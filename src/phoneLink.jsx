import { useEffect, useRef, useState } from 'react';
import { auth } from './firebase';
import { CLOUD } from './cloud.js';
import { Modal } from './ui.jsx';
import { MAIN_REG, timeStr } from './lib';

// ───── ربط موبايل المحل بالـQR ─────
// المدير (أو الأونر) من «مدقق Owners» على موبايل المحل بيطلب QR لدرج معيّن: الكاشير الأساسي أو الفرعي.
// الطلب بيتحط في المحل نفسه (shop.phoneLink)، فيظهر هنا على شاشة الكاشير ده بس، والموبايل يصوّره ويتربط.
// كل طلب جديد بيطلّع QR جديد، والـQR بيشتغل مرة واحدة بس.

async function tellShown(shopId, id) {
  for (let i = 0; i < 3; i++) {
    try {
      const idToken = await auth.currentUser?.getIdToken();
      if (!idToken) return;
      const r = await fetch(CLOUD.url, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify({ action: 'linkShown', shopId, id, idToken }) });
      const j = await r.json();
      if (j.ok || j.error === 'gone') return;
    } catch { /* النت: نجرّب تاني */ }
    await new Promise((ok) => setTimeout(ok, 4000));
  }
}

export function PhoneLinkQR({ shop, reg }) {
  const L = shop?.phoneLink || null;
  const mine = !!L && (reg || MAIN_REG) === (L.register || MAIN_REG);
  const [now, setNow] = useState(() => Date.now());
  const [qr, setQr] = useState(null);          // { id, src }
  const [hidden, setHidden] = useState('');
  const [doneFor, setDoneFor] = useState(null); // اسم الدرج بعد ما الموبايل اتربط
  const acked = useRef('');
  const live = mine && L.status !== 'done' && Number(L.expMs) > now && hidden !== L.id;

  // الطلب بيخلص بعد ١٠ دقايق: نشيله من الشاشة لوحده
  useEffect(() => {
    if (!mine || L.status === 'done') return undefined;
    const t = setInterval(() => setNow(Date.now()), 15000);
    return () => clearInterval(t);
  }, [mine, L?.id, L?.status]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!live || !shop?.id) return;
    if (qr?.id !== L.id) {
      import('qrcode').then(({ default: QR }) => QR.toDataURL(`MDQLINK:${shop.id}:${L.id}:${L.secret}`, { margin: 1, width: 300 }))
        .then((src) => setQr({ id: L.id, src })).catch(() => {});
    }
    if (acked.current !== L.id) { acked.current = L.id; tellShown(shop.id, L.id); }
  }, [live, L?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  // الموبايل صوّره: «اتربط ✓» شوية وبعدين يقفل
  useEffect(() => {
    if (mine && L.status === 'done' && qr?.id === L.id && hidden !== L.id) {
      setDoneFor(L.registerName || 'الكاشير');
      setHidden(L.id);
      const t = setTimeout(() => setDoneFor(null), 4000);
      return () => clearTimeout(t);
    }
    return undefined;
  }, [mine, L?.status, L?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  if (doneFor) {
    return (
      <Modal title="📱 ربط موبايل المحل" onClose={() => setDoneFor(null)} width={420}>
        <div className="stack center" style={{ gap: 12, textAlign: 'center', padding: '10px 0' }}>
          <span style={{ width: 90, height: 90, borderRadius: 999, background: 'var(--lime)', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 46 }}>✓</span>
          <strong style={{ fontSize: 22 }}>الموبايل اتربط</strong>
          <span className="muted">بـ{doneFor} · المدير بيختار المحافظ اللي عليه دلوقتي</span>
        </div>
      </Modal>
    );
  }
  if (!live) return null;
  return (
    <Modal title={`📱 ربط موبايل ${L.registerName || 'الكاشير'}`} onClose={() => setHidden(L.id)} width={440}>
      <div className="stack center" style={{ gap: 10, textAlign: 'center' }}>
        <span className="small" style={{ lineHeight: 1.7 }}><b>{L.byName || 'المدير'}</b> طالب يربط موبايل المحل بالشاشة دي.<br />صوّر الكود ده من الموبايل (تطبيق مدقق Owners).</span>
        {qr?.id === L.id
          ? <img src={qr.src} alt="كود ربط موبايل المحل" width={260} height={260} style={{ borderRadius: 14 }} />
          : <span className="muted" style={{ height: 260, display: 'flex', alignItems: 'center' }}>بنجهّز الكود…</span>}
        <span className="tiny muted">الكود شغال لحد {timeStr(Number(L.expMs))} ولمرة واحدة.</span>
        <button type="button" className="btn soft sm" onClick={() => setHidden(L.id)}>إخفاء</button>
      </div>
    </Modal>
  );
}
