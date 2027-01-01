import { useEffect, useMemo, useState } from 'react';
import { signOut, updatePassword } from 'firebase/auth';
import { collection, deleteField, doc, getDocFromServer, onSnapshot, orderBy, query, serverTimestamp, setDoc, updateDoc, where, deleteDoc } from '../fs.js';
import { auth, db } from '../firebase';
import { Icon, Avatar, Modal, Spinner, useToast } from '../ui.jsx';
import { DEFAULT_SHOP, MAIN_REG, allOpen, openKey, cashierPassword, dateStr, firstName, openOf, regName, registersOf, shopForRegister, timeStr, toDate, todayKey } from '../lib';
import { usePendingTransfers } from './Transfers.jsx';
import { AttentionBar, AttentionModal, useAttention } from './Attention.jsx';
import { NetStrip, ThemePicker, useTheme } from '../theme.jsx';
import { TourHost } from '../Tour.jsx';
import RecvNotice from './RecvNotice.jsx';
import OnceNotice, { MOMKN_CASHIER } from '../OnceNotice.jsx';
import MyPhoto from '../MyPhoto.jsx';
import { Topbar } from './parts.jsx';
import Receive from './Receive.jsx';
import Dash from './Dash.jsx';
import Handover from './Handover.jsx';
import Follow, { statusOf } from './Follow.jsx';
import History from './History.jsx';
import { useEnsureShiftNos } from '../shiftNo.js';
import { logAct, logout as doLogout } from '../activity.js';
import { rememberPin } from '../sessions.js';
import { captureDocument } from '../DocCamera.jsx';
import { PhoneShotListener } from '../phoneShot.jsx';
import { PhoneJardListener } from '../phoneJard.jsx';
import { PhoneLinkQR } from '../phoneLink.jsx';
import { NotifyBell, feed } from '../notify.jsx';
import { isPhoneDevice } from '../device.js';
import { forgetOpen, lostOpen, syncDevice, withLast } from '../lastHand.js';
import AttendanceModal, { CheckStrip, ForgotStrip } from '../Attendance.jsx';

export default function CashierApp({ profile }) {
  const toast = useToast();
  const shopId = profile.shopIds?.[0];
  const [photoOpen, setPhotoOpen] = useState(false);
  const [raw, setRaw] = useState(undefined); // المحل زي ما وصل، وfresh: جاي من السيرفر مش من نسخة الكاشير على الجهاز
  const [fresh, setFresh] = useState(false);
  const [devTick, setDevTick] = useState(0);
  const shop = useMemo(() => withLast(raw, { fresh, uid: profile.id }), [raw, fresh, devTick, profile.id]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const f = (e) => { if (e.key?.startsWith('mdq-last-')) setDevTick((n) => n + 1); };
    window.addEventListener('storage', f);
    return () => window.removeEventListener('storage', f);
  }, []);
  // قبل الاستلام بنستنى السيرفر شوية. النت قاطع أو بطيء؟ نكمّل بآخر تسليم على الكمبيوتر
  const [ready, setReady] = useState(false);
  useEffect(() => {
    if (ready) return undefined;
    if (fresh) { setReady(true); return undefined; }
    const t = setTimeout(() => setReady(true), navigator.onLine ? 8000 : 600);
    const down = () => setReady(true);
    window.addEventListener('offline', down);
    return () => { clearTimeout(t); window.removeEventListener('offline', down); };
  }, [fresh, ready]);
  const [pub, setPub] = useState(null);
  const [shift, setShift] = useState(null);
  const [entries, setEntries] = useState([]);
  const [screen, setScreen] = useState('dash');
  const [done, setDone] = useState(null);
  const [askLogout, setAskLogout] = useState(false);
  const [pinOpen, setPinOpen] = useState(false);
  const [attOpen, setAttOpen] = useState(false);
  // مواعيد الحضور: تتحفظ على الجهاز علشان «نسي يسجّل؟» و«جيت الساعة كام؟» يشتغلوا حتى من غير نت
  useEffect(() => {
    if (!shopId || !pub?.attendance) return undefined;
    const put = (k, v) => { try { const d = JSON.parse(localStorage.getItem('mdq-device-shop') || 'null'); if (d) localStorage.setItem('mdq-device-shop', JSON.stringify({ ...d, [k]: v })); } catch { /* ignore */ } };
    const a = onSnapshot(doc(db, 'attSched', shopId), (x) => put('sched', x.data() || {}), () => {});
    const day = todayKey();
    const b = onSnapshot(doc(db, 'attDays', `${shopId}_${day}`), (x) => put('todayDoc', { ...(x.data() || {}), day }), () => {});
    const c = onSnapshot(doc(db, 'attRules', shopId), (x) => put('rules', x.data() || null), () => {}); // التفقّد
    return () => { a(); b(); c(); };
  }, [shopId, pub?.attendance]);
  const [pickReg, setPickReg] = useState(null);
  const pending = usePendingTransfers(shopId);
  const attention = useAttention(profile.id);
  // This device belongs to this shop: remember its cashiers so the login page shows their pictures.
  useEffect(() => {
    if (!shop || !pub) return;
    try {
      const cashiers = (pub.cashiers || []).filter((c) => !c.disabled && c.username)
        .map((c) => ({ uid: c.uid, name: c.name, username: c.username, color: c.color || null, photo: pub.photos?.[c.uid] || c.photo || null }));
      const workers = (pub.workers || []).filter((w) => !w.disabled && w.username)
        .map((w) => ({ uid: w.uid, name: w.name, username: w.username, color: w.color || null, photo: pub.photos?.[w.uid] || null }));
      const prev = (() => { try { return JSON.parse(localStorage.getItem('mdq-device-shop') || 'null'); } catch { return null; } })();
      const keep = prev?.shopId === shop.id ? { sched: prev.sched, todayDoc: prev.todayDoc, rules: prev.rules } : {};
      localStorage.setItem('mdq-device-shop', JSON.stringify({ ...keep, shopId: shop.id, name: pub.name || shop.name || '', logo: shop.logo || null, cashiers, workers, attendance: !!pub.attendance, attLock: !!pub.attLock, savedAt: Date.now() }));
    } catch { /* storage full: the normal login still works */ }
  }, [shop?.id, shop?.logo, pub]); // eslint-disable-line react-hooks/exhaustive-deps
  // Notifications for the cashier: shift closed by the accountant, reopened for editing, a message.
  const [closedNow, setClosedNow] = useState([]);
  useEffect(() => onSnapshot(query(collection(db, 'shifts'), where('cashierUid', '==', profile.id), where('status', '==', 'closed'), where('month', '==', todayKey().slice(0, 7))),
    (q) => setClosedNow(q.docs.map((d) => ({ id: d.id, ...d.data() }))), () => {}), [profile.id]);
  useEffect(() => {
    const t = setTimeout(() => {
      const ms = (v) => toDate(v)?.getTime?.() || 0;
      const items = [];
      closedNow.forEach((s) => items.push({ key: `${s.id}:closed:${ms(s.closedAt)}`, emoji: '🔒', color: '#0E9F6E', title: 'المحاسب قفل ورديتك',
        body: `وردية ${dateStr(s.openedAt || s.openedAtLocal)}${s.shortageState === 'review' ? ' · فيه عجز محتاج تراجعه' : ''}`, shiftId: s.id, go: 'view' }));
      attention.forEach((s) => {
        if (s.status === 'reopened') items.push({ key: `${s.id}:reopen:${ms(s.reopenedAt) || s.reopenNote || ''}`, emoji: '✏️', color: '#FF7A1A', title: 'المحاسب فتحلك وردية تعدّلها', body: s.reopenNote || `وردية ${dateStr(s.openedAt || s.openedAtLocal)}`, shiftId: s.id, go: 'attn' });
        if (s.cashierUnread && s.lastMsg?.side === 'staff') items.push({ key: `${s.id}:msg:${s.lastMsg.at}`, emoji: '💬', color: '#4CC3FF', title: `رسالة من ${s.lastMsg.byName || 'المحاسب'}`, body: s.lastMsg.text, shiftId: s.id, go: s.shortageState === 'review' ? 'view' : 'attn' });
      });
      feed(profile.id, 'cashier', items);
    }, 2000);
    return () => clearTimeout(t);
  }, [closedNow, attention]); // eslint-disable-line react-hooks/exhaustive-deps
  const openNote = (n) => {
    if (!n.shiftId) return;
    const a = attention.find((x) => x.id === n.shiftId);
    if (n.go === 'attn' && a && a.shortageState !== 'review') { setAttn(a); return; }
    setHistOpen(false); setViewId(n.shiftId);
  };
  const [attn, setAttn] = useState(null);
  const [theme, setTheme] = useTheme(profile);
  const [themeOpen, setThemeOpen] = useState(false);
  const [recent, setRecent] = useState(null);
  const [skipFollow, setSkipFollow] = useState(false);
  const [viewId, setViewId] = useState(null);
  const [viewDoc, setViewDoc] = useState(null);
  const [histOpen, setHistOpen] = useState(false);

  useEffect(() => {
    if (!shopId) return undefined;
    const a = onSnapshot(doc(db, 'shops', shopId), { includeMetadataChanges: true }, (s) => {
      const v = s.exists() ? { ...DEFAULT_SHOP, ...s.data(), id: s.id } : null;
      const live = !s.metadata.fromCache;
      if (v && live && !s.metadata.hasPendingWrites) {
        syncDevice(v);
        const x = lostOpen(v, profile.id);
        if (x) {
          getDocFromServer(doc(db, 'shifts', x.open.id)).then((d) => {
            if (d.exists() && d.data().status === 'open') return updateDoc(doc(db, 'shops', shopId), { [openKey(x.reg)]: x.open });
            return null;
          }).then(() => forgetOpen(shopId, profile.id)).catch(() => {});
        }
      }
      setRaw(v);
      setFresh(live);
    }, () => setRaw(null));
    const b = onSnapshot(doc(db, 'shopsPublic', shopId), (s) => setPub(s.data() || null), () => {});
    return () => { a(); b(); };
  }, [shopId, profile.id]);

  useEffect(() => {
    const days = [todayKey(new Date()), todayKey(new Date(Date.now() - 864e5))];
    return onSnapshot(
      query(collection(db, 'shifts'), where('cashierUid', '==', profile.id), where('day', 'in', days)),
      (s) => {
        const list = s.docs.map((d) => ({ id: d.id, ...d.data() }))
          .filter((x) => x.status !== 'open')
          .sort((a, b) => String(b.openedAtLocal || '').localeCompare(String(a.openedAtLocal || '')));
        setRecent(list[0] || null);
      },
      (e) => console.warn('recent shift', e.code),
    );
  }, [profile.id]);

  useEffect(() => {
    if (!viewId) { setViewDoc(null); return undefined; }
    return onSnapshot(doc(db, 'shifts', viewId), (d) => setViewDoc(d.exists() ? { id: d.id, ...d.data() } : null), () => {});
  }, [viewId]);

  const regs = registersOf(shop);
  const mineOpen = allOpen(shop).find((o) => o.cashierUid === profile.id) || null;
  const reg = mineOpen ? mineOpen.reg : regs.length ? pickReg : MAIN_REG;
  const open = reg ? openOf(shop, reg) : null;
  const mine = !!mineOpen;
  const shiftId = mine ? mineOpen.id : null;

  useEffect(() => {
    if (!shiftId) { setShift(null); setEntries([]); return undefined; }
    const a = onSnapshot(doc(db, 'shifts', shiftId), (s) => setShift(s.exists() ? { id: s.id, ...s.data() } : null), () => {});
    const b = onSnapshot(query(collection(db, 'shifts', shiftId, 'entries'), orderBy('createdAt', 'desc')),
      (s) => setEntries(s.docs.map((d) => ({ id: d.id, ...d.data() }))), () => {});
    return () => { a(); b(); };
  }, [shiftId]);

  const logout = () => {
    if (mine && !done) { setAskLogout(true); return; }
    doLogout();
  };

  const autoFollow = !done && !mine && !!recent && !skipFollow;
  const followShift = viewId ? viewDoc : (autoFollow ? recent : null);
  const showFollow = !done && !histOpen && !!followShift;
  const startNew = () => { setViewId(null); setHistOpen(false); if (!mine) setSkipFollow(true); };

  const steps = useMemo(() => {
    if (done) return [{ title: 'الاستلام', n: 1, state: 'done' }, { title: 'العمليات', n: 2, state: 'done' }, { title: 'التسليم', n: 3, state: 'done' }];
    if (!mine) return [{ title: 'الاستلام', n: 1, state: 'on' }, { title: 'العمليات', n: 2, state: '' }, { title: 'التسليم', n: 3, state: '' }];
    return [
      { title: 'الاستلام', n: 1, state: screen === 'receive' ? 'on' : 'done', go: screen !== 'receive' ? () => setScreen('receive') : null },
      { title: 'العمليات', n: 2, state: screen === 'dash' ? 'on' : 'done', go: screen !== 'dash' ? () => setScreen('dash') : null },
      { title: 'التسليم', n: 3, state: screen === 'handover' ? 'on' : '', go: screen !== 'handover' ? () => setScreen('handover') : null },
    ];
  }, [done, mine, screen]);
  // رقم الوردية: لو الوردية اتفتحت والنت قاطع بتاخد رقمها أول ما النت يرجع
  useEnsureShiftNos([shift, followShift]);

  if (!shopId) return <NoShop />;
  if (shop === undefined) return <Spinner text="بنحمّل المحل…" />;
  if (shop === null) return <NoShop />;
  const rshop = reg ? shopForRegister(shop, reg) : shop;
  const incoming = mine ? pending.filter((t) => t.toReg === reg && t.fromShiftId !== shiftId) : [];
  const outgoing = mine ? pending.filter((t) => t.fromShiftId === shiftId) : [];

  const me = { ...profile, photo: pub?.photos?.[profile.id] || profile.photo };
  const active = entries.filter((e) => !e.deleted);
  const deleted = entries.filter((e) => e.deleted);
  const top = <Topbar bell={<NotifyBell uid={profile.id} onOpen={openNote} />} shopPub={pub} profile={me} regLabel={reg && reg !== MAIN_REG ? regName(shop, reg) : (regs.length && reg ? regName(shop, reg) : null)} onPhoto={() => setPhotoOpen(true)} onTheme={() => setThemeOpen(true)} steps={showFollow || histOpen || (open && !mine && !done) || !reg ? null : steps} onLogout={logout} posUrl={shop.posUrl} onPin={() => setPinOpen(true)} onAttend={pub?.attendance ? () => setAttOpen(true) : null} />;

  // الاستلام والتسليم من كمبيوتر المحل بس (إلا الفروع اللي الدعم سامح فيها بالموبايل)
  const phoneOff = isPhoneDevice() && !shop.phoneShift;
  let body;
  if (done) body = <Done info={done} profile={me} onFollow={() => setDone(null)} />;
  else if (histOpen) body = <History profile={me} onBack={() => setHistOpen(false)} onOpen={(id) => { setHistOpen(false); setViewId(id); }} />;
  else if (viewId && !viewDoc) body = <Spinner text="بنفتح الوردية…" />;
  else if (showFollow) body = <Follow shift={followShift} shop={shop} profile={me} onNew={startNew} onEdit={() => setAttn(followShift)} newLabel={mine ? 'رجوع للوردية الحالية' : undefined} />;
  else if (!reg) body = <RegisterPicker shop={shop} pub={pub} regs={regs} onPick={setPickReg} />;
  else if (!mine && !ready) body = <Spinner text="بنجيب آخر تسليم في المحل…" />;
  else if (open && !mine) body = <Blocked open={open} pub={pub} shopId={shop?.id} reg={reg} onOther={regs.length ? () => setPickReg(null) : null} />;
  else if (!mine && phoneOff) body = <ShopDeviceOnly what="receive" />;
  else if (!mine) body = <Receive offline={!fresh} shop={rshop} reg={reg} profile={profile} onStarted={() => setScreen('dash')} onCancel={regs.length ? () => setPickReg(null) : null} />;
  else if (!shift) body = <Spinner text="بنفتح ورديتك…" />;
  else if (phoneOff && (screen === 'receive' || screen === 'handover')) body = <ShopDeviceOnly what={screen} onBack={() => setScreen('dash')} />;
  else if (screen === 'receive') body = <Receive key="edit" entries={active} shop={rshop} reg={reg} profile={profile} editShift={shift} onStarted={() => setScreen('dash')} onCancel={() => setScreen('dash')} />;
  else if (screen === 'handover') body = <Handover cashiers={(pub?.cashiers || []).filter((c) => !c.disabled && c.username)} shop={rshop} shift={shift} entries={active} incoming={incoming} profile={me} onBack={() => setScreen('dash')} onDone={setDone} />;
  else body = <Dash shop={rshop} fullShop={shop} shift={shift} entries={active} deleted={deleted} incoming={incoming} outgoing={outgoing} profile={me} onHandover={() => setScreen('handover')} onReceive={() => setScreen('receive')} onChat={() => setAttn(shift)} />;

  return (
    <div>
      <NetStrip />
      <RecvNotice profile={profile} />
      {(shop?.machines || []).some((m) => /ممكن/.test(m.machine || '')) && <OnceNotice {...MOMKN_CASHIER} uid={profile.id} />}
      <TourHost />
      <PhoneShotListener uid={profile.id} />
      <PhoneJardListener uid={profile.id} />
      <PhoneLinkQR shop={shop} reg={reg} />
      {photoOpen && (
        <MyPhoto profile={me} photo={me.photo} onClose={() => setPhotoOpen(false)}
          onSave={async (data) => {
            await updateDoc(doc(db, 'shopsPublic', shopId), { [`photos.${profile.id}`]: data || deleteField() });
            logAct('photo_self', data ? 'غيّر صورته' : 'شال صورته', { shopId });
          }} />
      )}
      {top}
      {pub?.attendance && <ForgotStrip onOpen={() => setAttOpen(true)} />}
      {pub?.attendance && <CheckStrip profile={profile} shopId={shopId} />}
      {themeOpen && <ThemePicker value={theme} onChange={setTheme} onClose={() => setThemeOpen(false)} />}
      {!done && !(mine && screen === 'handover' && !showFollow && !histOpen) && (
        <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', justifyContent: 'center', padding: '10px 16px 0' }}>
          {recent && !(showFollow && followShift?.id === recent.id) && (
            <button type="button" className="btn soft sm" style={{ position: 'relative' }} onClick={() => { setHistOpen(false); setViewId(recent.id); }}>
              الوردية اللي فاتت
              <span className={'badge ' + statusOf(recent).cls} style={{ marginInlineStart: 8 }}>{statusOf(recent).label}</span>
              {recent.cashierUnread && <span className="dot-new" />}
            </button>
          )}
          <button type="button" className="btn soft sm" onClick={() => { setViewId(null); setHistOpen(true); }}>سجلي · التسليمات والعجز</button>
        </div>
      )}
      {!done && <AttentionBar list={attention} currentId={shiftId} onOpen={(x) => { if (x.shortageState === 'review') { setHistOpen(false); setViewId(x.id); } else setAttn(x); }} />}
      {body}
      {attn && <AttentionModal shift={attn} shop={shop} profile={me} onClose={() => setAttn(null)} />}
      {pinOpen && <PinModal onClose={() => setPinOpen(false)} />}
      {attOpen && <AttendanceModal device={(() => { try { return JSON.parse(localStorage.getItem('mdq-device-shop') || 'null'); } catch { return null; } })()} onClose={() => setAttOpen(false)} />}
      {askLogout && (
        <div className="overlay">
          <div role="dialog" aria-label="لسه ما سلّمتش" className="modal center" style={{ maxWidth: 460, textAlign: 'center' }}>
            <span style={{ width: 72, height: 72, borderRadius: 999, background: 'var(--warn-soft)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}><Icon d="warn" size={36} stroke={2} /></span>
            <h2 style={{ fontSize: 24, fontWeight: 700 }}>لسه ما سلّمتش الوردية</h2>
            <span className="muted" style={{ lineHeight: 1.7 }}>لو خرجت دلوقتي الوردية هتفضل مفتوحة باسمك، ومحدش هيقدر يستلم بعدك غير لما ترجع تسلّم.</span>
            <button type="button" className="btn full" onClick={() => { setAskLogout(false); setScreen('handover'); }}>سلّم دلوقتي</button>
            <button type="button" className="btn soft full" onClick={() => doLogout()}>اخرج والوردية تفضل مفتوحة</button>
            <button type="button" className="link" onClick={() => setAskLogout(false)}>رجوع</button>
          </div>
        </div>
      )}
    </div>
  );
}

function PinModal({ onClose }) {
  const toast = useToast();
  const [a, setA] = useState('');
  const [b, setB] = useState('');
  const [busy, setBusy] = useState(false);
  const save = async () => {
    if (!/^[0-9]{4}$/.test(a)) { toast('الرقم السري لازم 4 أرقام', 'err'); return; }
    if (a !== b) { toast('الرقمين مش زي بعض', 'err'); return; }
    setBusy(true);
    try {
      await updatePassword(auth.currentUser, cashierPassword(a));
      rememberPin(auth.currentUser.uid, a).catch(() => {}); // الدخول من غير نت بالرقم الجديد
      setDoc(doc(db, 'cashierSecrets', auth.currentUser.uid), { pin: a, updatedAt: serverTimestamp() }).catch(() => {});
      logAct('password', 'غيّر الرقم السري بتاعه');
      toast('الرقم السري اتغيّر');
      onClose();
    } catch (e) {
      toast(e.code === 'auth/requires-recent-login' ? 'اخرج وادخل تاني وبعدين غيّره' : 'مش قادرين نغيّره، اتأكد من النت', 'err');
      setBusy(false);
    }
  };
  return (
    <Modal title="غيّر الرقم السري" icon="lock" color="var(--violet)" onClose={onClose} width={420}>
      <label className="field">الرقم الجديد (4 أرقام)<input className="input" inputMode="numeric" type="password" maxLength={4} dir="ltr" value={a} onChange={(e) => setA(e.target.value.replace(/\D/g, ''))} autoFocus /></label>
      <label className="field">اكتبه تاني<input className="input" inputMode="numeric" type="password" maxLength={4} dir="ltr" value={b} onChange={(e) => setB(e.target.value.replace(/\D/g, ''))} /></label>
      <button type="button" className="btn full" onClick={save} disabled={busy}>{busy ? 'لحظة…' : 'حفظ'}</button>
    </Modal>
  );
}

function ShopDeviceOnly({ what, onBack }) {
  const w = what === 'handover' ? 'التسليم' : 'الاستلام';
  return (
    <div className="wrap center">
      <section className="card card-lg center" style={{ maxWidth: 520, textAlign: 'center', gap: 14 }}>
        <span style={{ fontSize: 52 }} aria-hidden="true">💻</span>
        <h1 style={{ fontSize: 24, fontWeight: 700 }}>{w} من كمبيوتر المحل بس</h1>
        <span className="muted" style={{ lineHeight: 1.8 }}>افتح التطبيق على كمبيوتر المحل بنفس الحساب واعمل {w} من هناك.</span>
        <span className="alert info small" style={{ lineHeight: 1.8 }}>📷 محتاج تصوّر؟ سيب التطبيق مفتوح على الموبايل، وعلى الكمبيوتر دوس «صوّر بالموبايل». طلب الصورة هيظهرلك هنا.</span>
        {onBack && <button type="button" className="btn soft" onClick={onBack}>رجوع للعمليات</button>}
        <span className="tiny muted">الكمبيوتر عطلان؟ كلّم دعم مدقق.</span>
      </section>
    </div>
  );
}

function NoShop() {
  return (
    <div className="wrap center">
      <div className="card card-lg center" style={{ maxWidth: 480, textAlign: 'center' }}>
        <h1 style={{ fontSize: 24 }}>الحساب ده مش مربوط بمحل</h1>
        <span className="muted">كلّم دعم مدقق يربطك بالمحل.</span>
        <button type="button" className="btn" onClick={() => doLogout()}>تسجيل خروج</button>
      </div>
    </div>
  );
}

function RegisterPicker({ shop, pub, regs, onPick }) {
  const opens = allOpen(shop);
  const list = [{ id: MAIN_REG, name: 'الكاشير الأساسي', kind: 'main' }, ...regs];
  const kindLabel = { main: 'الدرج الأساسي', sub: 'كاشير فرعي', delivery: 'دليفري' };
  return (
    <div className="wrap" style={{ maxWidth: 760 }}>
      <div className="stack" style={{ gap: 4 }}>
        <h1 className="title">هتشتغل على أنهي درج النهارده؟</h1>
        <span className="sub">اختار الدرج اللي هتستلمه</span>
      </div>
      <div className="grid2">
        {list.map((r) => {
          const o = opens.find((x) => x.reg === r.id);
          const who = o && (pub?.cashiers || []).find((c) => c.uid === o.cashierUid);
          return (
            <button key={r.id} type="button" className="card" onClick={() => onPick(r.id)} style={{ textAlign: 'right', cursor: 'pointer', border: o ? '2px solid #FFD27A' : '2px solid transparent', gap: 10 }}>
              <span className="spread">
                <span className="stack" style={{ gap: 0 }}><strong style={{ fontSize: 20 }}>{r.name}</strong><span className="small muted">{kindLabel[r.kind] || ''}</span></span>
                <span className={'badge ' + (o ? 'warn' : 'ok')}>{o ? 'شغّال' : 'فاضي'}</span>
              </span>
              {o ? (
                <span style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                  <Avatar name={o.cashierName} photo={pub?.photos?.[o.cashierUid] || who?.photo} color={who?.color} size={36} />
                  <span className="small">{o.cashierName} · من {timeStr(o.openedAt)}</span>
                </span>
              ) : <span className="small muted">دوس علشان تستلم</span>}
            </button>
          );
        })}
      </div>
    </div>
  );
}

function Blocked({ open, pub, shopId, reg, onOther }) {
  const owner = (pub?.cashiers || []).find((c) => c.uid === open.cashierUid);
  const toast = useToast();
  // الوردية دي اتمسحت من السجل والدرج فضل مقفول عليها: نتأكد من السيرفر (محتاج نت) ونفك القفل
  const [gone, setGone] = useState(false);
  useEffect(() => {
    if (!open?.id) return;
    getDocFromServer(doc(db, 'shifts', open.id)).then((s) => setGone(!s.exists()))
      // صاحب الوردية نفسه بيقدر يقرا ورديته دايمًا: لو اترفض يبقى مش موجودة
      .catch((e) => { if (e?.code === 'permission-denied' && open.cashierUid === auth.currentUser?.uid) setGone(true); });
  }, [open?.id]);
  const unlock = async () => {
    try {
      await updateDoc(doc(db, 'shops', shopId), { [openKey(reg)]: null });
      logAct('unlock', `فك قفل الدرج · وردية ${open.cashierName} كانت اتمسحت من السجل`, { shopId });
      toast('الدرج اتفك · تقدر تستلم دلوقتي');
    } catch (e) { console.error(e); toast('مش قادرين نفك القفل، اتأكد من النت', 'err'); }
  };
  if (gone) {
    return (
      <div className="wrap center">
        <section className="card card-lg center" style={{ maxWidth: 520, textAlign: 'center', gap: 16 }}>
          <h1 style={{ fontSize: 24, fontWeight: 700 }}>وردية {firstName(open.cashierName)} اتمسحت من السجل</h1>
          <span className="muted" style={{ lineHeight: 1.7 }}>الوردية دي مبقتش موجودة، بس الدرج فضل مقفول عليها. فك القفل علشان تستلم وردية جديدة.</span>
          <button type="button" className="btn full" onClick={unlock}>فك القفل واستلم</button>
        </section>
      </div>
    );
  }
  return (
    <div className="wrap center">
      <section className="card card-lg center" style={{ maxWidth: 520, textAlign: 'center', gap: 16 }}>
        <span style={{ width: 84, height: 84, borderRadius: 999, background: 'var(--warn-soft)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}><Icon d="lock" size={42} stroke={2} /></span>
        <h1 style={{ fontSize: 26, fontWeight: 700 }}>مينفعش تستلم دلوقتي</h1>
        <span className="muted" style={{ lineHeight: 1.7 }}>الوردية اللي قبلك لسه مفتوحة ومتسلّمتش. لازم صاحبها يسلّمها الأول، وبعدها تقدر تستلم إنت.</span>
        <div className="m-row" style={{ width: '100%', padding: 12, textAlign: 'right' }}>
          <Avatar name={open.cashierName} photo={pub?.photos?.[open.cashierUid] || owner?.photo} color={owner?.color} size={54} />
          <span className="stack" style={{ gap: 0, flexGrow: 1 }}><strong>{open.cashierName}</strong><span className="small muted">مفتوحة من {timeStr(open.openedAt)}</span></span>
        </div>
        {onOther && <button type="button" className="btn full" onClick={onOther}>اختار درج تاني</button>}
        <button type="button" className={'btn full' + (onOther ? ' soft' : '')} onClick={() => doLogout()}>خروج علشان {firstName(open.cashierName)} يدخل ويسلّم</button>
        <span className="small muted">لو {firstName(open.cashierName)} مش موجود، كلّم دعم مدقق يقفل الوردية من عندهم.</span>
      </section>
    </div>
  );
}

function Done({ info, profile, onFollow }) {
  return (
    <div className="wrap" style={{ maxWidth: 720 }}>
      <section className="card card-lg center" style={{ textAlign: 'center', gap: 18, position: 'relative', overflow: 'hidden' }}>
        <svg width="200" height="200" viewBox="0 0 200 200" aria-hidden="true" style={{ position: 'absolute', top: -70, right: -60 }}><circle cx="100" cy="100" r="80" fill="none" stroke="#B6F000" strokeWidth="22" /></svg>
        <svg width="140" height="140" viewBox="0 0 140 140" aria-hidden="true" style={{ position: 'absolute', bottom: -50, left: -30 }}><rect x="10" y="10" width="120" height="120" rx="40" fill="#A07CFF" /></svg>
        <span style={{ width: 104, height: 104, borderRadius: 999, background: 'var(--lime)', display: 'flex', alignItems: 'center', justifyContent: 'center', position: 'relative' }}><Icon d="check" size={52} stroke={3} /></span>
        <h1 style={{ fontSize: 34, fontWeight: 800, position: 'relative' }}>تسلم إيدك يا {firstName(profile.name)}</h1>
        <span className="muted" style={{ position: 'relative' }}>{info.offline ? 'التسليم اتحفظ وهيتبعت للمحاسب أول ما النت يرجع' : 'الوردية اتبعتت للمحاسب'}</span>
        <div className="grid2" style={{ width: '100%', position: 'relative' }}>
          {info.stats.map((s) => (
            <div key={s.label} style={{ background: 'var(--chip)', borderRadius: 22, padding: 14, textAlign: 'right' }}>
              <div className="small muted">{s.label}</div>
              <div style={{ fontSize: 19, fontWeight: 700 }}>{s.value}</div>
            </div>
          ))}
        </div>
        <span style={{ display: 'flex', gap: 10, flexWrap: 'wrap', justifyContent: 'center', position: 'relative' }}>
          {onFollow && <button type="button" className="btn" onClick={onFollow}>تابع الوردية وكلّم المحاسب</button>}
          <button type="button" className="btn soft" onClick={() => doLogout()}>تسجيل خروج</button>
        </span>
      </section>
    </div>
  );
}
