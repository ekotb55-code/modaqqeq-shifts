import OnceNotice, { MOMKN_STAFF } from '../OnceNotice.jsx';
import { usePendingGaps } from './ReceiveGaps.jsx';
import { useEffect, useRef, useState } from 'react';
import { signOut } from 'firebase/auth';
import { collection, deleteField, doc, onSnapshot, serverTimestamp, setDoc, updateDoc, writeBatch } from '../fs.js';
import { EmailAuthProvider, reauthenticateWithCredential, updatePassword } from 'firebase/auth';
import { auth, db, SUPER_ADMINS } from '../firebase';
import Activity from './Activity.jsx';
import MyPhoto from '../MyPhoto.jsx';
import { Avatar, DesktopInstall, Icon, Modal, useToast } from '../ui.jsx';
import { DEFAULT_SHOP, ROLE_LABEL, allOpen, dateStr, isAdminRole, matches, num, toDate, walletModeOf, walletVisible } from '../lib';
import Review from './Review.jsx';
import Ledger from './Ledger.jsx';
import Reports from './Reports.jsx';
import Setup from './Setup.jsx';
import Safes from './Safes.jsx';
import { NetStrip, ThemePicker, useTheme } from '../theme.jsx';
import { HelpButton, TourHost, useTour } from '../Tour.jsx';
import { STAFF_PAGE, staffShell } from '../tours.js';
import { logAct, logout } from '../activity.js';
import { NotifyBell, feed } from '../notify.jsx';
import { UpdateButton } from '../update.jsx';
import { MoreMenu, shareApp } from '../cashier/parts.jsx';
import WalletTransfers from './WalletTransfers.jsx';
import Reps from './Reps.jsx';
import { wants } from '../notifyPrefs.js';
import { useShopShifts } from './Review.jsx';
import EarlyAsks from './EarlyAsks.jsx';
import { SandboxButton } from '../sandbox.jsx';
import StaffTab from './StaffTab.jsx';
import { backfillShiftNos } from '../shiftNo.js';

export default function StaffApp({ profile }) {
  const isAdmin = isAdminRole(profile.role);
  const canReview = isAdmin || ['reviewer', 'accountant'].includes(profile.role);
  // the login & activity log: Modaqqeq's owner and support only
  const canSeeLog = SUPER_ADMINS.includes((auth.currentUser?.email || profile.email || '').toLowerCase()) || profile.role === 'support';
  const [shops, setShops] = useState([]);
  const tabs = [
    canReview && { id: 'review', label: 'الورديات' },
    canReview && { id: 'safes', label: 'الخزن' },
    canReview && { id: 'reps', label: 'المناديب' },
    { id: 'reports', label: 'التقارير' },
    { id: 'ledger', label: 'العجز والزيادة' },
    shops.some((sh) => (sh.wallets || []).some((w) => walletModeOf(sh, w) === 'owner' && walletVisible(sh, { wallet: w }, profile))) && { id: 'wallet', label: 'التحويلات' },
    { id: 'attendance', label: 'الموظفين' },
    isAdmin && { id: 'setup', label: 'الإعداد' },
    canSeeLog && { id: 'activity', label: 'سجل الدخول' },
  ].filter(Boolean);
  const [tab, setTab] = useState(tabs[0].id);
  // opened from a transfer notification (./#wallet): go to «التحويلات» once the shops are known
  const hasWallet = tabs.some((t) => t.id === 'wallet');
  useEffect(() => {
    if (hasWallet && location.hash === '#wallet') { setTab('wallet'); history.replaceState(null, '', location.pathname + location.search); }
  }, [hasWallet]);
  const [theme, setTheme] = useTheme(profile);
  const [photoOpen, setPhotoOpen] = useState(false);
  const [myPhoto, setMyPhoto] = useState(profile.photo || null);
  const [themeOpen, setThemeOpen] = useState(false);
  useTour('s-shell', staffShell(tabs), { uid: profile.id, prio: 0 });
  // what each staff member opened, for the activity log
  const tabLabel = tabs.find((t) => t.id === tab)?.label;
  useEffect(() => { if (tabLabel) logAct('view', `فتح صفحة ${tabLabel}`); }, [tabLabel]);
  // أرقام الورديات: أول مرة حد من الإدارة يفتح، الورديات القديمة كلها بتاخد أرقام (الأقدم الأول)
  useEffect(() => { if (isAdmin) { const t = setTimeout(() => backfillShiftNos(), 3000); return () => clearTimeout(t); } return undefined; }, [isAdmin]);
  useTour(`s-${tab}`, STAFF_PAGE[tab] || [], { uid: profile.id, prio: 1, enabled: !!STAFF_PAGE[tab] });
  const [pwOpen, setPwOpen] = useState(false);
  // The branch chosen at the top applies to every tab. 'all' = every branch.
  const [shopSel, setShopSelRaw] = useState(() => { try { return sessionStorage.getItem('mdq-staff-shop') || null; } catch { return null; } });
  const setShopSel = (v) => { setShopSelRaw(v); try { if (v) sessionStorage.setItem('mdq-staff-shop', v); else sessionStorage.removeItem('mdq-staff-shop'); } catch { /* ignore */ } };
  const validSel = shopSel === 'all' || shops.some((x) => x.id === shopSel) ? shopSel : null;
  // من غير اختيار: «كل الفروع» (ولو فرع واحد بس يبقى هو)
  const effSel = validSel || (shops.length === 1 ? shops[0].id : shops.length > 1 ? 'all' : null);
  const viewShops = effSel && effSel !== 'all' ? shops.filter((x) => x.id === effSel) : shops;

  // Notifications for accountants: a shift handed over (or fixed after reopening), a cashier's request, a message.
  // Each person picks which notifications he gets (saved on his account, the script reads the same choice).
  const [prefs, setPrefs] = useState(profile.notifyPrefs || {});
  const me = { ...profile, notifyPrefs: prefs };
  const savePrefs = (v) => { setPrefs(v); updateDoc(doc(db, 'users', profile.id), { notifyPrefs: v }).catch(() => toast('مش قادرين نحفظ الاختيار، اتأكد من النت', 'err')); };
  const watchShops = !canReview ? [] : isAdmin && prefs.scope !== 'all' ? shops.filter((x) => (profile.shopIds || []).includes(x.id)) : shops;
  const live = useShopShifts(watchShops, ['open', 'submitted', 'reviewing', 'reopened', 'disputed']);
  const gaps = usePendingGaps(!canReview ? [] : profile.role === 'admin' ? shops : watchShops); // الإدارة: كل الفروع
  useEffect(() => {
    if (!canReview) return undefined;
    const t = setTimeout(() => {
      const name = (id) => shops.find((x) => x.id === id)?.name || '';
      const ms = (v) => toDate(v)?.getTime?.() || 0;
      const items = [];
      live.forEach((s) => {
        const day = dateStr(s.openedAt || s.openedAtLocal);
        if (s.status === 'submitted') {
          const fixed = !!s.reopenDoneAt;
          items.push({ key: `${s.id}:sub:${ms(s.submittedAt || s.submittedAtLocal)}:${ms(s.reopenDoneAt)}`, emoji: fixed ? '✅' : '📥', color: '#1565D8', alarm: true,
            title: fixed ? `${s.cashierName} خلّص تعديل الوردية` : `${s.cashierName} سلّم الوردية`, body: `${name(s.shopId)} · وردية ${day} · مستنية مراجعتك`, shiftId: s.id, shopId: s.shopId });
        }
        if (s.status === 'disputed') items.push({ key: `${s.id}:disp:${(s.cashierRequests || []).length}`, emoji: '✋', color: '#E5484D', alarm: true, title: `${s.cashierName} عنده طلب على الوردية`, body: `${name(s.shopId)} · وردية ${day}`, shiftId: s.id, shopId: s.shopId });
        if (s.staffUnread && s.lastMsg?.side === 'cashier') items.push({ key: `${s.id}:msg:${s.lastMsg.at}`, emoji: '💬', color: '#4CC3FF', title: `رسالة من ${s.cashierName}`, body: s.lastMsg.text, shiftId: s.id, shopId: s.shopId });
      });
      gaps.forEach((g) => items.push({ key: `${g.toShiftId}:gap:${num(g.atMs)}`, emoji: '🔁', color: '#FFB020', alarm: true, title: `فرق في استلام ${g.toCashier} من ${g.fromCashier}`, body: `${name(g.shopId)} · مستني موافقتك`, shiftId: g.toShiftId, shopId: g.shopId }));
      const keyOf = (it) => (it.key.includes(':gap:') ? 'gap' : it.key.includes(':msg:') ? 'msg' : it.key.includes(':disp:') ? 'request' : 'handover');
      feed(profile.id, 'staff', items.filter((it) => wants(me, keyOf(it))));
    }, 2500);
    return () => clearTimeout(t);
  }, [live, gaps]); // eslint-disable-line react-hooks/exhaustive-deps
  const openNote = (n) => {
    if (n.go === 'wallet' && tabs.some((t) => t.id === 'wallet')) { if (effSel && effSel !== 'all' && n.shopId && effSel !== n.shopId) setShopSel(n.shopId); setTab('wallet'); return; }
    if (!n.shiftId) return;
    if (effSel && effSel !== 'all' && effSel !== n.shopId) setShopSel(n.shopId);
    try { sessionStorage.setItem('mdq-open-shift', n.shiftId); } catch { /* ignore */ }
    setTab(canReview ? 'review' : 'reports');
    setTimeout(() => window.dispatchEvent(new CustomEvent('mdq-open-shift', { detail: n.shiftId })), 50);
  };
  // وردية اتفتحت للمراجعة تاني (من التقارير أو من سجل العجز): روح عليها في «المراجعة»
  useEffect(() => {
    const h = (e) => openNote({ shiftId: e.detail?.shiftId, shopId: e.detail?.shopId });
    window.addEventListener('mdq-go-shift', h);
    return () => window.removeEventListener('mdq-go-shift', h);
  });
  const setupShop = effSel && effSel !== 'all' ? effSel : null;
  const selName = effSel === 'all' ? 'كل الفروع' : shops.find((x) => x.id === effSel)?.name;
  useEffect(() => { if (selName && shops.length > 1) logAct('branch', `اختار ${selName === 'كل الفروع' ? 'كل الفروع' : `فرع ${selName}`}`, { shopId: effSel !== 'all' ? effSel : null }); }, [selName]); // eslint-disable-line react-hooks/exhaustive-deps
  const toast = useToast();
  const newShop = async () => {
    const name = window.prompt('اسم المحل الجديد');
    if (!name?.trim()) return;
    const ref = doc(collection(db, 'shops'));
    const b = writeBatch(db);
    b.set(ref, { ...DEFAULT_SHOP, name: name.trim(), createdAt: serverTimestamp(), openShift: null, lastHandover: null });
    b.set(doc(db, 'shopsPublic', ref.id), { name: name.trim(), logo: null, cashiers: [] });
    await b.commit();
    setShopSel(ref.id);
    toast('المحل اتعمل');
  };

  // «مع مين؟» بتاعة كل محفظة بتتنسخ على المحل (walletHolders) علشان الأونر والمدير يشوف كل واحد محافظه بس
  const [smsKeys, setSmsKeys] = useState(null);
  useEffect(() => (isAdmin ? onSnapshot(collection(db, 'smsKeys'), (q) => setSmsKeys(q.docs.map((d) => d.data())), () => {}) : undefined), [isAdmin]);
  useEffect(() => {
    if (!isAdmin || !smsKeys || !shops.length) return;
    const want = {};
    [...smsKeys].sort((a, b) => (a.atMs || 0) - (b.atMs || 0)).forEach((k) => {
      if (!k.wallet || !k.holder) return;
      [...new Set([k.shopId, ...(k.shopIds || [])].filter(Boolean))].forEach((sid) => { (want[sid] = want[sid] || {})[k.wallet] = k.holder; });
    });
    const flat = (o) => JSON.stringify(Object.keys(o || {}).sort().map((x) => [x, o[x]]));
    shops.forEach((sh) => { if (flat(want[sh.id]) !== flat(sh.walletHolders)) updateDoc(doc(db, 'shops', sh.id), { walletHolders: want[sh.id] || {} }).catch(() => {}); });
  }, [isAdmin, smsKeys, shops]);

  useEffect(() => {
    const norm = (s) => ({ ...DEFAULT_SHOP, ...s.data(), id: s.id });
    if (isAdmin) {
      return onSnapshot(collection(db, 'shops'), (q) => setShops(q.docs.map(norm).sort((a, b) => (a.name || '').localeCompare(b.name || ''))), () => {});
    }
    const ids = profile.shopIds || [];
    const map = {};
    const subs = ids.map((id) => onSnapshot(doc(db, 'shops', id), (s) => {
      if (s.exists()) map[id] = norm(s); else delete map[id];
      setShops(ids.filter((x) => map[x]).map((x) => map[x]));
    }, () => {}));
    return () => subs.forEach((u) => u());
  }, [isAdmin, profile.shopIds]);

  return (
    <div>
      <NetStrip />
      <TourHost />
      {canReview && <OnceNotice {...MOMKN_STAFF} uid={profile.id} />}
      <EarlyAsks profile={profile} isAdmin={isAdmin} shops={shops} />
      {photoOpen && (
        <MyPhoto profile={profile} photo={myPhoto} onClose={() => setPhotoOpen(false)}
          onSave={async (data) => {
            await updateDoc(doc(db, 'users', profile.id), { photo: data || deleteField() });
            setMyPhoto(data || null);
            logAct('photo_self', data ? 'غيّر صورته' : 'شال صورته');
          }} />
      )}
      {pwOpen && <MyPassword onClose={() => setPwOpen(false)} />}
      {themeOpen && <ThemePicker value={theme} onChange={setTheme} onClose={() => setThemeOpen(false)} />}
      <header className="topbar staff">
        <div className="topbar-in">
          <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
            <img className="logo-mdq" src="./modaqqeq-logo.png" alt="مدقق" />
            {shops.length > 0 && <ShopPicker shops={shops} value={effSel} onChange={setShopSel} onNew={isAdmin ? newShop : null} />}
            {canReview && setupShop && shops.find((x) => x.id === setupShop) && <SandboxButton shop={shops.find((x) => x.id === setupShop)} profile={profile} />}
          </div>
          <nav className="tabs" data-tour="tabs" aria-label="الأقسام" style={{ boxShadow: 'none', background: 'var(--bg)' }}>
            {tabs.map((t) => <button key={t.id} type="button" className={tab === t.id ? 'on' : ''} onClick={() => setTab(t.id)} aria-current={tab === t.id ? 'page' : undefined}>{t.label}</button>)}
          </nav>
          <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
            <span className="who" data-tour="me">
              <button type="button" className="who-btn" onClick={() => setPhotoOpen(true)} aria-label="غيّر صورتك" title="غيّر صورتك">
                <Avatar name={profile.name} photo={myPhoto} color={profile.color || '#4CC3FF'} size={46} />
                <span className="who-badge"><Icon d="cam" size={11} stroke={2.6} /></span>
              </button>
              <span className="stack" style={{ gap: 0 }}><strong style={{ fontSize: 15 }}>{profile.name}</strong><span className="tiny muted">{ROLE_LABEL[profile.role]}</span></span>
            </span>
            <span className="tb-wide">
              <button type="button" className="icon-btn" aria-label="غيّر الباسورد بتاعي" title="غيّر الباسورد بتاعي" onClick={() => setPwOpen(true)}><Icon d="lock" /></button>
              <button type="button" className="icon-btn" aria-label="غيّر شكل التطبيق" title="غيّر شكل التطبيق" onClick={() => setThemeOpen(true)}><Icon d="palette" /></button>
            </span>
            <NotifyBell uid={profile.id} onOpen={openNote} alarmable={canReview && wants(me, 'handover')} settings={{ profile: me, onSave: savePrefs, canAll: isAdmin }} />
            <span className="tb-upd"><UpdateButton /></span>
            <span className="tb-wide"><button type="button" className="icon-btn" aria-label="شارك التطبيق" title="شارك التطبيق" onClick={shareApp}><Icon d="share" /></button></span>
            <HelpButton />
            <span className="tb-wide"><button type="button" className="icon-btn" aria-label="تسجيل خروج" title="تسجيل خروج" onClick={logout}><Icon d="logout" /></button></span>
            <MoreMenu items={[
              { label: 'غيّر الباسورد بتاعي', el: <button type="button" className="icon-btn" aria-label="غيّر الباسورد بتاعي" onClick={() => setPwOpen(true)}><Icon d="lock" /></button> },
              { label: 'غيّر شكل التطبيق', el: <button type="button" className="icon-btn" aria-label="غيّر شكل التطبيق" onClick={() => setThemeOpen(true)}><Icon d="palette" /></button> },
              { label: 'حدّث التطبيق', el: <UpdateButton noBanner /> },
              { label: 'شارك التطبيق', el: <button type="button" className="icon-btn" aria-label="شارك التطبيق" onClick={shareApp}><Icon d="share" /></button> },
              { label: 'تسجيل خروج', el: <button type="button" className="icon-btn" aria-label="تسجيل خروج" onClick={logout}><Icon d="logout" /></button> },
            ]} />
          </div>
        </div>
      </header>
      <div className="no-print" style={{ display: 'flex', justifyContent: 'center', padding: '8px 16px 0' }}><DesktopInstall /></div>
      {shops.length > 1 && !effSel && tab !== 'reps' ? (
        <BranchChooser shops={shops} onPick={setShopSel} onNew={isAdmin ? newShop : null} />
      ) : (
        <>
          {tab === 'review' && <Review key={effSel} profile={profile} shops={viewShops} allShops={shops} />}
          {tab === 'safes' && <Safes key={effSel} shops={viewShops} />}
          {tab === 'reps' && canReview && <Reps shops={shops} />}
          {tab === 'reports' && <Reports key={effSel} profile={profile} shops={viewShops} />}
          {tab === 'ledger' && <Ledger key={effSel} profile={profile} shops={viewShops} canReview={canReview} />}
          {tab === 'wallet' && <WalletTransfers key={effSel} profile={profile} shops={viewShops} />}
          {tab === 'activity' && canSeeLog && <Activity shops={shops} branch={effSel} />}
          {tab === 'attendance' && <StaffTab key={effSel} shops={viewShops} allShops={shops} profile={profile} />}
          {tab === 'setup' && <Setup profile={profile} shops={shops} sel={setupShop} setSel={setShopSel} />}
        </>
      )}
    </div>
  );
}

export function ShopPicker({ shops, value, onChange, onNew }) {
  const [open, setOpen] = useState(false);
  const ref = useRef(null);
  useEffect(() => {
    if (!open) return undefined;
    const close = (e) => { if (ref.current && !ref.current.contains(e.target)) setOpen(false); };
    document.addEventListener('pointerdown', close);
    return () => document.removeEventListener('pointerdown', close);
  }, [open]);
  const cur = shops.find((s) => s.id === value);
  const [q, setQ] = useState('');
  useEffect(() => { if (!open) setQ(''); }, [open]);
  const list = shops.filter((s) => matches(s.name, q));
  return (
    <div className="shop-picker" ref={ref} data-tour="branch">
      <button type="button" className={'sp-btn' + (cur || value === 'all' ? ' on' : '')} onClick={() => setOpen(!open)} aria-expanded={open} aria-haspopup="listbox">
        <Icon d="shop" size={20} />
        <span className="stack" style={{ gap: 0, alignItems: 'flex-start' }}>
          <span className="tiny" style={{ opacity: 0.8 }}>الفرع</span>
          <strong>{value === 'all' ? 'كل الفروع' : cur ? cur.name : 'اختار الفرع'}</strong>
        </span>
        <Icon d="chevron" size={16} style={{ transform: 'rotate(-90deg)' }} />
      </button>
      {open && (
        <div className="sp-menu" role="listbox" aria-label="المحلات">
          {shops.length > 4 && (
            <div className="sp-search">
              <Icon d="search" size={18} />
              <input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="دوّر على فرع…" aria-label="دوّر على فرع"
                onKeyDown={(e) => { if (e.key === 'Enter' && list.length === 1) { onChange(list[0].id); setOpen(false); } }} />
              {q && <button type="button" aria-label="امسح البحث" onClick={() => setQ('')}>✕</button>}
            </div>
          )}
          {shops.length > 1 && !q && (
            <button type="button" role="option" aria-selected={value === 'all'} className={'sp-item' + (value === 'all' ? ' on' : '')} onClick={() => { onChange('all'); setOpen(false); }}>
              <strong>كل الفروع</strong><span className="tiny">في الورديات والخزن والتقارير</span>
            </button>
          )}
          {q && !list.length && <span className="tiny muted" style={{ padding: '8px 12px' }}>مفيش فرع بالاسم ده</span>}
          {list.map((s) => {
            const o = allOpen(s);
            return (
              <button key={s.id} type="button" role="option" aria-selected={s.id === value} className={'sp-item' + (s.id === value ? ' on' : '')} onClick={() => { onChange(s.id); setOpen(false); }}>
                <strong>{s.name}</strong>
                <span className="tiny">{o.length ? `شغّال · ${o.map((x) => x.cashierName).join('، ')}` : 'مفيش وردية مفتوحة'}</span>
              </button>
            );
          })}
          {onNew && <button type="button" className="sp-item add" onClick={() => { setOpen(false); onNew(); }}><Icon d="plus" size={18} />محل جديد</button>}
        </div>
      )}
    </div>
  );
}

export function BranchChooser({ shops, onPick, onNew }) {
  const [q, setQ] = useState('');
  const list = shops.filter((s) => matches(s.name, q));
  return (
    <div className="wrap" style={{ maxWidth: 900 }}>
      <div className="stack" style={{ gap: 4 }}>
        <h1 className="title">اختار الفرع</h1>
        <span className="sub">الفرع اللي تختاره هيفضل فوق جنب لوجو مدقق، وكل الصفحات هتشتغل عليه. تقدر تغيّره في أي وقت.</span>
      </div>
      {shops.length > 4 && (
        <div className="sp-search big">
          <Icon d="search" size={20} />
          <input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="دوّر على فرع…" aria-label="دوّر على فرع"
            onKeyDown={(e) => { if (e.key === 'Enter' && list.length === 1) onPick(list[0].id); }} />
          {q && <button type="button" aria-label="امسح البحث" onClick={() => setQ('')}>✕</button>}
        </div>
      )}
      {q && !list.length && <div className="empty">مفيش فرع بالاسم ده</div>}
      <div className="branch-grid">
        {list.map((s) => {
          const o = allOpen(s);
          return (
            <button key={s.id} type="button" className="branch-card" onClick={() => onPick(s.id)}>
              <span className="bc-ic"><Icon d="shop" size={26} /></span>
              <strong>{s.name}</strong>
              <span className={'badge ' + (o.length ? 'warn' : 'ok')}>{o.length ? `شغّال · ${o.map((x) => x.cashierName).join('، ')}` : 'مفيش وردية مفتوحة'}</span>
            </button>
          );
        })}
        {!q && <button type="button" className="branch-card all" onClick={() => onPick('all')}>
          <span className="bc-ic"><Icon d="dots" size={26} /></span>
          <strong>كل الفروع</strong>
          <span className="tiny muted">تشوف الفروع كلها مع بعض</span>
        </button>}
        {onNew && (
          <button type="button" className="branch-card add" onClick={onNew}>
            <span className="bc-ic"><Icon d="plus" size={26} /></span>
            <strong>محل جديد</strong>
          </button>
        )}
      </div>
    </div>
  );
}

function MyPassword({ onClose }) {
  const toast = useToast();
  const [cur, setCur] = useState('');
  const [a, setA] = useState('');
  const [b, setB] = useState('');
  const [busy, setBusy] = useState(false);
  const save = async () => {
    if (a.length < 6) { toast('الباسورد الجديد 6 حروف أو أرقام على الأقل', 'err'); return; }
    if (a !== b) { toast('الباسوردين مش زي بعض', 'err'); return; }
    setBusy(true);
    try {
      const u = auth.currentUser;
      await reauthenticateWithCredential(u, EmailAuthProvider.credential(u.email, cur));
      await updatePassword(u, a);
      setDoc(doc(db, 'cashierSecrets', u.uid), { password: a, updatedAt: serverTimestamp() }, { merge: true }).catch(() => {});
      logAct('password', 'غيّر الباسورد بتاعه');
      toast('الباسورد اتغيّر');
      onClose();
    } catch (e) {
      toast(['auth/invalid-credential', 'auth/wrong-password'].includes(e.code) ? 'الباسورد الحالي غلط' : 'مش قادرين نغيّره، اتأكد من النت', 'err');
      setBusy(false);
    }
  };
  return (
    <Modal title="غيّر الباسورد بتاعك" icon="lock" color="var(--violet)" onClose={onClose} width={420}>
      <label className="field">الباسورد الحالي<input className="input" type="password" dir="ltr" value={cur} onChange={(e) => setCur(e.target.value)} autoFocus /></label>
      <label className="field">الباسورد الجديد<input className="input" type="password" dir="ltr" value={a} onChange={(e) => setA(e.target.value)} /></label>
      <label className="field">اكتبه تاني<input className="input" type="password" dir="ltr" value={b} onChange={(e) => setB(e.target.value)} /></label>
      <button type="button" className="btn full" onClick={save} disabled={busy}>{busy ? 'لحظة…' : 'حفظ'}</button>
    </Modal>
  );
}
