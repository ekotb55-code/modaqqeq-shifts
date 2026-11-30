import { useEffect, useState } from 'react';
import { doc, onSnapshot, updateDoc } from '../fs.js';
import { db } from '../firebase';
import { useDraft } from '../ui.jsx';
import { fmt } from '../lib';
import { pushEvent } from '../cloud.js';
import { closeRulesOf, nightState, shopOrders } from '../closeRules.js';

// شروط تقفيل الوردية (بتظهر في شاشة التسليم):
// 0) طلبات الأبليكيشن (طلبات المتجر الإلكترونى) من ٢٨/١١: «تم الاستلام»/«ملغي» أو الكاشير يأكد عليها.
// 1) الأوردرات المفتوحة في برنامج البيع (توصيل للمنزل): مابتمنعش القفل، بس الكاشير بيأكد على كل أوردر
//    إنه هيتسلم بكرة (الوردية الليلية) أو الوردية الجاية هتستلمه.
// 2) الوردية الليلية: مايقفلش قبل المعاد (فيه سماح) إلا بإذن المدير/الأونر (زرار في الإشعار) أو الدعم.
//    الكاشير اللي هو المدير بيقفل لنفسه ويتسجل. لو النت قاطع بيعدّي ويتعلّم للمحاسب يراجع.
// onState({ ready, missing:[], data }) بيقول لشاشة التسليم فاضل إيه وإيه اللي يتحفظ مع التسليم.

// ٣ بوكسات جنب بعض (وتحت بعض على الموبايل) — كل بوكس ليه لونه المنعش، وحالته في بادج فوق
const THEMES = {
  night: { bg: 'linear-gradient(145deg,#F1EAFF 0%,#DCCBFF 100%)', edge: '#B79CFF', accent: '#6D3FE0' },
  app: { bg: 'linear-gradient(145deg,#DDFCF3 0%,#AEF0DC 100%)', edge: '#6FDDBE', accent: '#0B8A73' },
  del: { bg: 'linear-gradient(145deg,#FFF6D6 0%,#FFD98F 100%)', edge: '#FFC24D', accent: '#D9670F' },
};
const box = (t) => ({ display: 'flex', flexDirection: 'column', gap: 10, padding: 16, borderRadius: 24, background: THEMES[t].bg, border: `2px solid ${THEMES[t].edge}`, color: '#16152B', boxShadow: '0 6px 18px rgba(30,30,60,.07)', minWidth: 0 });
const row = { display: 'flex', justifyContent: 'space-between', alignItems: 'center', background: 'rgba(255,255,255,.9)', borderRadius: 16, padding: '8px 10px', gap: 8, flexWrap: 'wrap' };
const STATE = { ok: ['#D8F7C4', '#1F6B12', '✓ تمام'], wait: ['#FFFFFF', '#6B4500', '⏳ مستني'], need: ['#FFE0E0', '#A11A1A', '● أكّد'], warn: ['#FFF1C9', '#8A5A00', '⚠️ مراجعة'] };
const Pill = ({ s }) => { const [bg, c, t] = STATE[s]; return <span style={{ background: bg, color: c, fontSize: 12, fontWeight: 800, borderRadius: 999, padding: '4px 10px', whiteSpace: 'nowrap' }}>{t}</span>; };
const Head = ({ t, icon, title, state, onRefresh, loading }) => (
  <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
    <span style={{ width: 38, height: 38, borderRadius: 12, background: '#fff', display: 'grid', placeItems: 'center', fontSize: 20, flex: 'none', boxShadow: `inset 0 0 0 2px ${THEMES[t].edge}` }}>{icon}</span>
    <b style={{ fontSize: 17, color: THEMES[t].accent, flex: '1 1 0', minWidth: 0 }}>{title}</b>
    <Pill s={state} />
    {onRefresh && <button type="button" title="حدّث" aria-label="حدّث" onClick={onRefresh} disabled={loading} style={{ width: 34, height: 34, borderRadius: 999, border: 0, background: '#fff', color: THEMES[t].accent, fontSize: 17, fontWeight: 800, flex: 'none', opacity: loading ? 0.5 : 1 }}>{loading ? '…' : '⟳'}</button>}
  </div>
);

export default function CloseRules({ shop, shift, profile, cashiers = [], dkey, onState }) {
  const cfg = closeRulesOf(shop);
  const [now, setNow] = useState(() => new Date());
  useEffect(() => { const t = setInterval(() => setNow(new Date()), 30000); return () => clearInterval(t); }, []);
  const opened = shift.openedAt?.toDate ? shift.openedAt.toDate() : (shift.openedAt || shift.openedAtLocal || null);
  const night = nightState(cfg, now, opened);

  // ── الأوردرات ──
  const [orders, setOrders] = useDraft(dkey, 'orders', null); // { list, at } | { failed, msg }
  const [confirmed, setConfirmed] = useDraft(dkey, 'ordersOk', {});
  const [loading, setLoading] = useState(false);
  const load = async () => {
    setLoading(true);
    try {
      const j = await shopOrders(cfg);
      setOrders({ list: j.orders || [], app: j.app || [], appError: j.appError || '', at: j.at || new Date().toISOString() });
    } catch (e) {
      setOrders({ failed: true, msg: e.message, at: new Date().toISOString() });
    }
    setLoading(false);
  };
  // بنجيب الطلبات من جديد كل ما الصفحة تتفتح وكل ٣ دقايق — المسودة القديمة ممكن تكون من قبل ما طلب جديد ييجي
  useEffect(() => {
    if (!cfg.orders) return undefined;
    load();
    const t = setInterval(load, 3 * 60000);
    return () => clearInterval(t);
    /* eslint-disable-next-line react-hooks/exhaustive-deps */
  }, [cfg.orders]);
  const list = orders?.list || [];
  const later = night.isNight ? 'هيتسلم بكرة' : 'الوردية الجاية هتستلمه';
  const ordersLeft = cfg.orders ? (!orders ? 1 : list.filter((o) => !confirmed[o.no]).length) : 0;
  // طلبات الأبليكيشن: كل طلب لازم يبقى «تم الاستلام» أو «ملغي» في برنامج البيع، أو الكاشير يأكد عليه
  // أي طلب من يوم ٢٨/١١/٢٠٢٦ وطالع لازم يتقفل أو يتأكد عليه (قبل كده كان فيه طلبات قديمة متعلّقة في البرنامج، دي مابتمنعش القفل)
  const appSince = new Date('2026-11-28T00:00:00').getTime();
  const appWhen = (o) => { const t = new Date(String(o.time || o.day || '').trim().replace(' ', 'T')).getTime(); return Number.isFinite(t) ? t : Infinity; };
  const appAll = orders?.app || [];
  const appList = appAll.filter((o) => appWhen(o) >= appSince);
  // اللي مش هيتسلم دلوقتي الكاشير بيأكد عليه («هيتسلم بكرة» / «الوردية الجاية هتستلمه») زي أوردرات التوصيل
  const [appOk, setAppOk] = useDraft(dkey, 'appOk', {});
  const appLeft = cfg.orders && orders && !orders.failed ? appList.filter((o) => !appOk[o.no]).length : 0;

  // ── إذن القفل بدري ──
  const me = cashiers.find((c) => c.uid === profile.id);
  const isMgr = !!me?.isManager;
  const [ask, setAsk] = useState({ status: shift.earlyAskStatus || '', by: shift.earlyAskBy || '' });
  useEffect(() => onSnapshot(doc(db, 'shifts', shift.id), (s) => {
    const d = s.data() || {};
    setAsk({ status: d.earlyAskStatus || '', by: d.earlyAskBy || '' });
  }, () => {}), [shift.id]);
  const [offline, setOffline] = useDraft(dkey, 'earlyOffline', false);
  const early = night.early && ask.status !== 'ok';
  const requestOk = async () => {
    try {
      await updateDoc(doc(db, 'shifts', shift.id), { earlyAskStatus: 'pending', earlyAskAtMs: Date.now(), earlyAskMins: night.minsLeft, earlyAskBy: '', earlyAskByUid: '' });
      pushEvent({ type: 'early_close', shopId: shop.id, shiftId: shift.id, to: 'staff', title: `🌙 ${profile.name} عايز يقفل بدري`, body: `معاد القفل ${cfg.nightClose} · فاضل ${night.minsLeft} دقيقة · دوس «موافق» لو مسموح` });
    } catch { /* offline: هيتبعت لما النت يرجع */ }
  };
  const selfOk = async () => {
    if (!window.confirm(`هتقفل الوردية قبل المعاد بـ ${night.minsLeft} دقيقة على مسؤوليتك كمدير. متأكد؟`)) return;
    try {
      await updateDoc(doc(db, 'shifts', shift.id), { earlyAskStatus: 'ok', earlyAskAtMs: Date.now(), earlyAskMins: night.minsLeft, earlyAskBy: `${profile.name} (المدير بنفسه)`, earlyAskByUid: profile.id, earlyAskByRole: 'self' });
    } catch { /* ignore */ }
  };
  const net = typeof navigator !== 'undefined' ? navigator.onLine : true;

  const missing = [];
  if (ordersLeft > 0) missing.push(orders ? 'أكّد على الأوردرات المفتوحة' : 'استنى الأوردرات');
  if (appLeft > 0) missing.push('أكّد على طلبات الأبليكيشن المفتوحة');
  if (early && !offline) missing.push(ask.status === 'pending' ? 'مستني إذن المدير' : 'إذن القفل بدري');
  const data = {
    ...(cfg.orders ? { orders: orders?.failed ? { failed: true, msg: orders.msg } : { count: list.length, list: list.map((o) => ({ no: o.no, total: o.total, client: o.client, by: o.by, note: confirmed[o.no] ? later : '' })), app: appList.map((o) => ({ no: o.no, total: o.total, client: o.client, status: o.status, note: appOk[o.no] ? later : '' })), ...(orders?.appError ? { appError: orders.appError } : {}) } } : {}),
    ...(night.isNight && cfg.nightOn ? { night: { close: cfg.nightClose, minsLeft: night.minsLeft, early: night.early, ok: ask.status === 'ok' ? ask.by : '', offline: early && offline } } : {}),
  };
  const key = JSON.stringify([missing, data]);
  useEffect(() => { onState?.({ missing, data, review: !!(orders?.failed || orders?.appError || (early && offline)) }); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [key]);

  const showNight = cfg.nightOn && night.isNight && night.early;
  if (!cfg.orders && !showNight) return null;
  const toggle = (map, set, no) => set({ ...map, [no]: !map[no] });
  const ConfirmBtn = ({ on, onClick }) => (
    <button type="button" className={'chip sm' + (on ? ' on' : '')} style={on ? { height: 34 } : { height: 34, background: '#fff' }} aria-pressed={!!on} onClick={onClick}>
      {on ? `✓ ${later}` : later}
    </button>
  );
  return (
    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(270px, 1fr))', gap: 14, alignItems: 'start' }}>
      {showNight && (
        <section style={box('night')}>
          <Head t="night" icon="🌙" title="إذن القفل" state={ask.status === 'ok' ? 'ok' : offline ? 'warn' : ask.status === 'pending' ? 'wait' : 'need'} />
          {ask.status === 'ok' ? (
            <span className="small" style={{ fontWeight: 700, color: '#1F6B12' }}>✓ {ask.by || 'المدير'} سمح بالقفل بدري</span>
          ) : (
            <>
              <span className="small" style={{ lineHeight: 1.8 }}>معاد القفل <b>{cfg.nightClose}</b> · لسه فاضل <b>{night.minsLeft} دقيقة</b>. تقدر تقفل قبل المعاد بـ {cfg.grace} دقايق بس، غير كده لازم المدير يسمح.</span>
              {ask.status === 'pending' && <span className="small" style={{ fontWeight: 700 }}>⏳ الطلب اتبعت للمدير · أول ما يدوس «موافق» الشاشة هتفتح لوحدها</span>}
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                {isMgr
                  ? <button type="button" className="btn" style={{ background: THEMES.night.accent }} onClick={selfOk}>أنا المدير · اقفل بدري</button>
                  : <button type="button" className="btn" style={{ background: THEMES.night.accent }} onClick={requestOk} disabled={!net}>{ask.status === 'pending' ? 'ابعت الطلب تاني' : 'اطلب إذن من المدير'}</button>}
                {!net && !offline && <button type="button" className="btn soft" onClick={() => setOffline(true)}>النت قاطع · كمّل والمحاسب يراجع</button>}
              </div>
              {offline && <span className="small" style={{ color: '#8A5A00', fontWeight: 700 }}>⚠️ هتقفل من غير إذن علشان النت قاطع · المحاسب هيراجع الوردية دي</span>}
            </>
          )}
        </section>
      )}
      {cfg.orders && (
        <section style={box('app')}>
          <Head t="app" icon="📱" title="طلبات الأبليكيشن" onRefresh={load} loading={loading}
            state={!orders ? 'wait' : orders.failed || orders.appError ? 'warn' : appLeft ? 'need' : 'ok'} />
          {!orders && <span className="small">بندوّر في برنامج البيع…</span>}
          {orders && (orders.failed || orders.appError) && <span className="small" style={{ color: '#8A5A00', fontWeight: 700, lineHeight: 1.7 }}>⚠️ مقدرناش نشوف طلبات الأبليكيشن ({orders.appError || orders.msg}) · تقدر تقفل، والمحاسب هيراجع</span>}
          {orders && !orders.failed && !orders.appError && !appList.length && <span className="small" style={{ color: '#1F6B12', fontWeight: 700 }}>✓ كل طلبات الأبليكيشن «تم الاستلام» أو «ملغي»</span>}
          {orders && !orders.failed && !orders.appError && appList.length > 0 && (
            <>
              <span className="small" style={{ lineHeight: 1.7 }}>لو اتسلّم خلّيه <b>«تم الاستلام»</b> (أو <b>«ملغي»</b>) في «طلبات المتجر الإلكترونى» ودوس ⟳. اللي مش هيتسلم دلوقتي أكّد عليه.</span>
              {appList.map((o) => (
                <div key={o.no} className="small" style={row}>
                  <span className="stack" style={{ gap: 2 }}>
                    <b>طلب {o.no} · {fmt(o.total)} ج</b>
                    <span className="tiny" style={{ color: '#5B5A70' }}>{[o.client, o.status].filter(Boolean).join(' · ')}</span>
                  </span>
                  <ConfirmBtn on={appOk[o.no]} onClick={() => toggle(appOk, setAppOk, o.no)} />
                </div>
              ))}
            </>
          )}
        </section>
      )}
      {cfg.orders && (
        <section style={box('del')}>
          <Head t="del" icon="🛵" title="أوردرات التوصيل" onRefresh={load} loading={loading}
            state={!orders ? 'wait' : orders.failed ? 'warn' : ordersLeft ? 'need' : 'ok'} />
          {!orders && <span className="small">بندوّر في برنامج البيع…</span>}
          {orders?.failed && <span className="small" style={{ color: '#8A5A00', fontWeight: 700, lineHeight: 1.7 }}>⚠️ مقدرناش نشوف الأوردرات ({orders.msg}) · تقدر تقفل، والمحاسب هيراجع الأوردرات</span>}
          {orders && !orders.failed && !list.length && <span className="small" style={{ color: '#1F6B12', fontWeight: 700 }}>✓ مفيش أوردرات توصيل مفتوحة</span>}
          {list.length > 0 && (
            <>
              <span className="small" style={{ lineHeight: 1.7 }}>لو تقدر توصّلها قبل ما تقفل وصّلها ودوس «تم التوصيل» في البرنامج وبعدين ⟳. اللي مش هيتسلم دلوقتي أكّد عليه.</span>
              {list.map((o) => (
                <div key={o.no} className="small" style={row}>
                  <span className="stack" style={{ gap: 2 }}>
                    <b>فاتورة {o.no} · {fmt(o.total)} ج</b>
                    <span className="tiny" style={{ color: '#5B5A70' }}>{[o.client, o.by && `بواسطة ${o.by}`].filter(Boolean).join(' · ')}</span>
                  </span>
                  <ConfirmBtn on={confirmed[o.no]} onClick={() => toggle(confirmed, setConfirmed, o.no)} />
                </div>
              ))}
            </>
          )}
        </section>
      )}
    </div>
  );
}
