import { useEffect, useState } from 'react';
import { logout } from '../activity.js';
import { Avatar } from '../ui.jsx';
import { collection, onSnapshot, query, where } from '../fs.js';
import { db } from '../firebase';
import { todayKey } from '../lib';
import { feed } from '../notify.jsx';
import { CHECK_WIN } from '../attCheck.js';

const hm = (ms) => new Date(ms).toLocaleTimeString('ar-EG', { hour: 'numeric', minute: '2-digit', timeZone: 'Africa/Cairo' });

// التفقّد على تليفون العامل: شاشة الكاشير بتبعت «نداء» أول ما ميعاده ييجي، والتليفون ده بيرن ويقوله يروح لتليفون الحضور.
// (التليفون ده مبيعرفش المواعيد قبلها، وبيشتغل بس وهو فاتح التطبيق أو في الخلفية.)
function useMyCalls(uid) {
  const [calls, setCalls] = useState([]);
  const [done, setDone] = useState({});
  const day = todayKey();
  useEffect(() => {
    const days = [todayKey(new Date(Date.now() - 864e5)), day];
    const a = onSnapshot(query(collection(db, 'attCalls'), where('uid', '==', uid), where('day', 'in', days)),
      (q) => setCalls(q.docs.map((d) => ({ id: d.id, ...d.data() }))), () => {});
    const b = onSnapshot(query(collection(db, 'attChecks'), where('uid', '==', uid), where('day', 'in', days)),
      (q) => setDone(Object.fromEntries(q.docs.map((d) => [d.id, true]))), () => {});
    return () => { a(); b(); };
  }, [uid, day]);
  const [, tick] = useState(0);
  useEffect(() => { const i = setInterval(() => tick((x) => x + 1), 20000); return () => clearInterval(i); }, []);
  return calls.filter((c) => !done[c.id] && Date.now() < c.dueMs + CHECK_WIN * 60000);
}

// شاشة العامل: من غير فلوس ولا ورديات. الجرد اليومي بتاعه هيتضاف هنا في الخطوة الجاية.
export default function WorkerHome({ profile }) {
  const quota = Number(profile.quota) || 0;
  const calls = useMyCalls(profile.id);
  const [perm, setPerm] = useState(() => ('Notification' in window ? Notification.permission : 'none'));
  useEffect(() => { feed(profile.id, 'chk', []); }, [profile.id]);
  const key = calls.map((c) => c.id).join(',');
  useEffect(() => {
    if (!calls.length) return;
    feed(profile.id, 'chk', calls.map((c) => ({ key: `chk:${c.id}`, local: true, emoji: '✋', color: '#E5484D', title: 'أكّد تواجدك دلوقتي', body: `روح لتليفون الحضور وصوّر وشّك قبل ${hm(c.dueMs + CHECK_WIN * 60000)}` })));
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div className="login">
      <section className="login-main">
        <img className="logo-mdq" style={{ height: 72, alignSelf: 'flex-start' }} src="./modaqqeq-logo.png" alt="مدقق" />
        <div style={{ flexGrow: 1, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
          <div className="card card-lg stack" style={{ alignItems: 'center', gap: 12, textAlign: 'center' }}>
            {calls.map((c) => (
              <div key={c.id} className="stack" style={{ gap: 6, background: '#FFE3E3', color: '#8A1C1C', borderRadius: 18, padding: 14, width: '100%' }}>
                <strong style={{ fontSize: 22 }}>✋ أكّد تواجدك دلوقتي</strong>
                <span>روح لتليفون الحضور اللي في المحل، دوس على اسمك وصوّر وشّك قبل <bdi>{hm(c.dueMs + CHECK_WIN * 60000)}</bdi>.</span>
              </div>
            ))}
            <Avatar name={profile.name} photo={profile.photo} color={profile.color} size={72} />
            <h1 className="h2">أهلاً يا {profile.name}</h1>
            {profile.shopName && <span className="muted">{profile.shopName}</span>}
            {profile.canCount && quota > 0 ? (
              <span className="badge">حصتك في الجرد: {quota} صنف في اليوم</span>
            ) : null}
            <span className="muted small">الجرد اليومي هيظهر هنا قريب.</span>
            {perm === 'default' && (
              <button type="button" className="btn sm" onClick={() => Notification.requestPermission().then(setPerm).catch(() => {})}>🔔 شغّل التنبيهات على التليفون ده</button>
            )}
            {perm === 'denied' && <span className="tiny muted">التنبيهات مقفولة على التليفون ده. افتحها من إعدادات المتصفح علشان يوصلك «أكّد تواجدك».</span>}
            <button type="button" className="btn soft sm" onClick={() => logout()}>خروج</button>
          </div>
        </div>
      </section>
    </div>
  );
}
