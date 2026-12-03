// تنبيه بيظهر مرة واحدة لكل مستخدم على الجهاز، ومافيهوش تخطّي: لازم يعلّم «قريت وفهمت».
import { useState } from 'react';
import { logAct } from './activity.js';

const seen = (k) => { try { return !!localStorage.getItem(k); } catch { return false; } };

export default function OnceNotice({ id, uid, title, intro, items = [], z = 9990 }) {
  const key = `mdq-notice-${id}:${uid}`;
  const [open, setOpen] = useState(() => !!uid && !seen(key));
  const [read, setRead] = useState(false);
  if (!open) return null;
  const done = () => {
    try { localStorage.setItem(key, String(Date.now())); } catch { /* ignore */ }
    logAct('notice_read', `قرا تنبيه: ${title}`);
    setOpen(false);
  };
  const li = { fontSize: 18, fontWeight: 800, lineHeight: 1.9 };
  return (
    <div className="overlay" style={{ zIndex: z }}>
      <div role="dialog" aria-modal="true" aria-label={title} className="modal" style={{ maxWidth: 640, gap: 14, border: '3px solid #FFB020', maxHeight: '92vh', overflowY: 'auto' }}>
        <h2 style={{ fontSize: 24, fontWeight: 900, color: '#B3261E', lineHeight: 1.5 }}>{title}</h2>
        {intro && <p style={{ fontSize: 18, fontWeight: 800, lineHeight: 1.9 }}>{intro}</p>}
        <ul style={{ margin: 0, paddingInlineStart: 22, display: 'grid', gap: 6 }}>
          {items.map((t, i) => <li key={i} style={li}>{t}</li>)}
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

const R = { color: '#B3261E' };
const G = { color: '#1F8A4C' };
const B = { color: '#1565D8' };

// للكاشير في محل فيه مكنة ممكن
export const MOMKN_CASHIER = {
  id: 'momkn-credit',
  title: '📢 مهم لمكنة ممكن · شحن المندوب الآجل',
  intro: 'الشحنة الواحدة بتتسجل مرة واحدة بس، وإلا الوردية بتطلع بعجز مش حقيقي.',
  items: [
    <>لو المندوب شحن المكنة <span style={B}>وإنت شغال</span>: سجّل «شحن رصيد مكن» واختار <span style={G}>«آجل · المندوب هيتحاسب بعدين»</span>.</>,
    <>لو المندوب شحن <span style={B}>قبل ما تستلم</span> (الرصيد اللي لقيته زايد): وإنت بتستلم هيسألك «زايدة عن تسليم فلان. ليه؟»، اختار <span style={G}>«🚚 المندوب شحنها آجل»</span> واكتب المبلغ. <span style={R}>ومتسجّلهاش تاني بعد كده.</span></>,
    <>لو نسيت وسجّلتها وإنت شغال وهي كانت قبل الاستلام: علّم على <span style={G}>«الشحنة دي كانت في الرصيد وقت ما استلمت»</span>.</>,
  ],
};

// للمحاسبين والإدارة
export const MOMKN_STAFF = {
  id: 'momkn-credit-staff',
  title: '📢 للمحاسبين · شحن آجل وصل قبل الاستلام',
  intro: 'لو مكنة (زي ممكن) زادت في الاستلام عن تسليم الوردية اللي قبلها، والسبب إن المندوب شحنها آجل قبل الاستلام:',
  items: [
    <><span style={R}>متعتمدش «فرق في الاستلام»</span>، لأن الفرق مش غلطة من اللي سلّم، <span style={R}>ومتضيفش مصروفات</span> علشان تظبط النتيجة.</>,
    <>في المراجعة، جنب «شحن آجل» علّم على <span style={G}>«كانت في رصيد الاستلام»</span>: المباع ومقابل الخدمة والنتيجة بيتظبطوا لوحدهم.</>,
    <>في البرنامج: <span style={B}>مندوب المكنة ← المكنة</span> بمبلغ الشحنة، و<span style={B}>المكنة ← خزنة الكاشير</span> بالمباع بس (اللي التطبيق بيطلّعه بعد العلامة).</>,
  ],
};
