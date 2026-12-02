// 📢 تنبيه بيظهر للكاشير مرة واحدة (على الجهاز): الاستلام بقى بالموافقة على تسليم اللي قبله.
// مافيهوش تخطّي: لازم يعلّم «قريت وفهمت» علشان يقفله.
import { useState } from 'react';
import { logAct } from '../activity.js';

const KEY = (uid) => `mdq-notice-recv-approve:${uid}`;
const seen = (uid) => { try { return !!localStorage.getItem(KEY(uid)); } catch { return false; } };

export default function RecvNotice({ profile }) {
  const [open, setOpen] = useState(() => !!profile?.id && !seen(profile.id));
  const [read, setRead] = useState(false);
  if (!open) return null;
  const done = () => {
    try { localStorage.setItem(KEY(profile.id), String(Date.now())); } catch { /* ignore */ }
    logAct('notice_read', 'قرا تنبيه الاستلام بالموافقة');
    setOpen(false);
  };
  const li = { fontSize: 19, fontWeight: 800, lineHeight: 1.9 };
  return (
    <div className="overlay" style={{ zIndex: 9999 }}>
      <div role="dialog" aria-modal="true" aria-label="تغيير مهم في استلام الوردية" className="modal" style={{ maxWidth: 620, gap: 14, border: '3px solid #FFB020' }}>
        <h2 style={{ fontSize: 26, fontWeight: 900, color: '#B3261E' }}>📢 تغيير مهم في استلام الوردية</h2>
        <p style={{ fontSize: 19, fontWeight: 800, lineHeight: 1.9 }}>من النهارده إنت بتستلم وردية اللي قبلك بالأرقام والصور بتاعته، من غير ما تصوّر من الأول.</p>
        <ul style={{ margin: 0, paddingInlineStart: 22, display: 'grid', gap: 6 }}>
          <li style={li}>لو الرقم والصورة زي اللي قدامك فعلاً، دوس <span style={{ color: '#1F8A4C' }}>«✓ تمام»</span>. <span style={{ color: '#B3261E' }}>من ساعتها الرقم ده عليك وهتتحاسب عليه.</span></li>
          <li style={li}>لو لقيت فرق، دوس <span style={{ color: '#1565D8' }}>«✏️ غيّر»</span> واكتب اللي لقيته وصوّره، والمحاسب هيراجع الفرق.</li>
          <li style={li}><span style={{ color: '#B3261E' }}>متدوسش «تمام» غير لما تعدّ الدرج والجانبي وتبص على المكن والمحافظ بنفسك.</span></li>
        </ul>
        <label style={{ display: 'flex', alignItems: 'center', gap: 10, fontSize: 18, fontWeight: 800, cursor: 'pointer', background: '#FFF4D6', borderRadius: 14, padding: '12px 14px' }}>
          <input type="checkbox" checked={read} onChange={(e) => setRead(e.target.checked)} style={{ width: 22, height: 22 }} />
          قريت وفهمت
        </label>
        <button type="button" className="btn full" disabled={!read} onClick={done}>تمام</button>
      </div>
    </div>
  );
}
