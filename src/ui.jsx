import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { logAct } from './activity.js';
import { fetchPhoto, forgetPhoto, photoErrReason, photoForView } from './cloud.js';
import { fmt, num } from './lib';

export const IC = {
  up: 'M7 17 17 7M8 7h9v9',
  down: 'M17 7 7 17M16 17H7V8',
  phone: 'M7 2h10a2 2 0 0 1 2 2v16a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2zM11 18h2',
  bolt: 'M13 2 4 14h7l-1 8 9-12h-7z',
  swap: 'M4 7h13l-3-3M20 17H7l3 3',
  person: 'M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM4 21a8 8 0 0 1 16 0',
  plus: 'M5 12h14M12 5v14',
  check: 'M20 6 9 17l-5-5',
  x: 'M6 6l12 12M18 6 6 18',
  send: 'M22 2 11 13M22 2l-7 20-4-9-9-4z',
  cam: 'M4 8h3l2-3h6l2 3h3v11H4zM12 16.5a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7z',
  logout: 'M15 4h4v16h-4M10 17l-5-5 5-5M5 12h10',
  chevron: 'M15 6l-6 6 6 6',
  monitor: 'M3 4h18v12H3zM8 20h8M12 16v4',
  wifi: 'M2 8.5a15 15 0 0 1 20 0M5.5 12a10 10 0 0 1 13 0M9 15.5a5 5 0 0 1 6 0M12 19h.01',
  wifiOff: 'M2 8.5a15 15 0 0 1 4-2.6M9.5 5.2A15 15 0 0 1 22 8.5M5.5 12a10 10 0 0 1 3-1.9M9 15.5a5 5 0 0 1 6 0M12 19h.01M3 3l18 18',
  lock: 'M5 11h14v10H5zM8 11V7a4 4 0 0 1 8 0v4',
  warn: 'M12 3 2 20h20zM12 10v4M12 17h.01',
  copy: 'M9 9h11v11H9zM5 15V5a2 2 0 0 1 2-2h10',
  print: 'M6 9V3h12v6M3 9h18v8H3zM6 14h12v7H6z',
  truck: 'M3 7h11v9H3zM14 10h4l3 3v3h-7zM7 19a2 2 0 1 0 0-.1M17 19a2 2 0 1 0 0-.1',
  shop: 'M3 9l1-5h16l1 5M4 9v11h16V9M9 20v-6h6v6',
  card: 'M3 6h18v12H3zM3 10h18M7 15h4',
  palette: 'M12 3a9 9 0 1 0 0 18c1.1 0 1.6-.8 1.6-1.6 0-.5-.2-.8-.4-1.1-.3-.3-.4-.6-.4-1 0-.9.7-1.6 1.6-1.6H16a5 5 0 0 0 5-5c0-4.1-4-7.7-9-7.7zM7.5 12.5h.01M9.5 8h.01M14.5 8h.01M17 11.5h.01',
  cash: 'M3 6h18v12H3zM12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z',
  undo: 'M9 14 4 9l5-5M4 9h11a5 5 0 0 1 0 10h-3',
  dots: 'M5 12h.01M12 12h.01M19 12h.01',
  search: 'M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14zM20 20l-4-4',
  share: 'M4 12v7a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-7M16 6l-4-4-4 4M12 2v13',
  gear: 'M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z',
  trash: 'M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3',
  refresh: 'M20 11a8 8 0 1 0-2.3 5.7M20 4v7h-7',
  bell: 'M6 16V11a6 6 0 0 1 12 0v5l1.5 2h-15zM10 20a2 2 0 0 0 4 0',
  gallery: 'M4 4h16v16H4zM9 10a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3zM20 15l-5-5L4 20',
  eye: 'M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12zM12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z',
  clock: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM12 7v5l3 2',
  calc: 'M7 2h10a2 2 0 0 1 2 2v16a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2zM8.5 5.5h7v4h-7zM9 13.5h.01M12 13.5h.01M15 13.5h.01M9 17.5h.01M12 17.5h.01M15 17.5h.01',
};

export function Icon({ d, size = 20, stroke = 2.2, ...rest }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={stroke}
      strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" {...rest}>
      <path d={IC[d] || d} />
    </svg>
  );
}

export function Avatar({ name, photo, color = '#A07CFF', size = 50 }) {
  return (
    <span className="avatar" style={{ width: size, height: size, background: color }} title={name}>
      {photo ? <img src={photo} alt="" /> : (
        <svg width={size * 0.88} height={size * 0.88} viewBox="0 0 40 40" aria-hidden="true">
          <circle cx="20" cy="15" r="7.5" fill="#15142A" />
          <path d="M5 40c1.5-9 7.5-13.5 15-13.5S33.5 31 35 40z" fill="#15142A" />
        </svg>
      )}
    </span>
  );
}

const ToastCtx = createContext(() => {});
export const useToast = () => useContext(ToastCtx);
export function ToastProvider({ children }) {
  const [t, setT] = useState(null);
  const timer = useRef();
  // opts.undo: a «تراجع» button on the toast, which stays a bit longer
  const show = useCallback((msg, kind = 'ok', opts = {}) => {
    setT({ msg, kind, undo: opts.undo || null });
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setT(null), opts.undo ? 7000 : 2800);
  }, []);
  useEffect(() => { const f = (e) => show(e.detail); window.addEventListener('mdq-toast', f); return () => window.removeEventListener('mdq-toast', f); }, [show]);
  return (
    <ToastCtx.Provider value={show}>
      {children}
      {t && (
        <div role="status" className={'toast' + (t.kind === 'err' ? ' err' : '')}>
          <span className="ok">{t.kind === 'err' ? '!' : '✓'}</span>{t.msg}
          {t.undo && <button type="button" className="toast-undo" onClick={() => { const f = t.undo; setT(null); f(); }}>تراجع</button>}
        </div>
      )}
    </ToastCtx.Provider>
  );
}

export function useOnline() {
  const [on, setOn] = useState(navigator.onLine);
  useEffect(() => {
    const a = () => setOn(true), b = () => setOn(false);
    window.addEventListener('online', a);
    window.addEventListener('offline', b);
    return () => { window.removeEventListener('online', a); window.removeEventListener('offline', b); };
  }, []);
  return on;
}

// Internet speed meter: measures a small download every few seconds.
// One shared speed sampler for the whole app (the top strip and the meter read the same numbers).
const netStore = { hist: [], subs: new Set(), timer: null };
async function netSample() {
  if (!navigator.onLine) { netPush(0); return; }
  let mbps = null;
  try {
    const bytes = 150000;
    const t0 = performance.now();
    const r = await fetch(`https://speed.cloudflare.com/__down?bytes=${bytes}&r=${Math.random()}`, { cache: 'no-store' });
    await r.arrayBuffer();
    mbps = (bytes * 8) / ((performance.now() - t0) / 1000) / 1e6;
  } catch {
    mbps = navigator.connection?.downlink ?? null;
  }
  if (mbps !== null) netPush(Math.round(mbps * 10) / 10);
}
function netPush(v) {
  netStore.hist = [...netStore.hist, v].slice(-30);
  netStore.subs.forEach((f) => f(netStore.hist));
}
export function useNetSpeed() {
  const online = useOnline();
  const [hist, setHist] = useState(netStore.hist);
  useEffect(() => {
    netStore.subs.add(setHist);
    if (!netStore.timer) { netSample(); netStore.timer = setInterval(netSample, 5000); }
    return () => {
      netStore.subs.delete(setHist);
      if (!netStore.subs.size) { clearInterval(netStore.timer); netStore.timer = null; }
    };
  }, []);
  useEffect(() => { if (!online) netPush(0); else netSample(); }, [online]);
  return { online, hist };
}

export function NetMeter({ dark = true }) {
  const { online, hist } = useNetSpeed();
  const now = online ? (hist[hist.length - 1] ?? null) : 0;
  const vals = hist.length ? hist : [0];
  const avg = vals.reduce((a, v) => a + v, 0) / vals.length;
  const min = Math.min(...vals);
  const maxV = Math.max(20, ...vals) * 1.1;
  const W = 222, H = 50;
  const pts = vals.map((v, i) => [vals.length === 1 ? W : (i * W) / (vals.length - 1), H - (v / maxV) * (H - 4)]);
  const line = pts.map((p) => p.map((x) => x.toFixed(1)).join(',')).join(' ');
  const lvl = !online ? 'off' : now === null ? 'wait' : now >= 15 ? 'good' : now >= 5 ? 'mid' : 'bad';
  const st = {
    good: ['ممتازة', '#B6F000'], mid: ['متوسطة', '#FFC800'], bad: ['ضعيفة', '#FF7EB0'],
    off: ['مفيش نت', '#FF7EB0'], wait: ['بيقيس…', '#D6E6FF'],
  }[lvl];
  const last = pts[pts.length - 1];
  return (
    <div className="net" role="group" aria-label="سرعة النت" style={dark ? null : { background: '#F2F0F8', color: '#15142A' }}>
      <span className="spread">
        <span className="small soft" style={{ display: 'flex', alignItems: 'center', gap: 6 }}><Icon d={online ? 'wifi' : 'wifiOff'} size={16} />سرعة النت</span>
        <span className="badge" style={{ background: st[1], color: '#15142A' }}>{st[0]}</span>
      </span>
      <span style={{ display: 'flex', alignItems: 'baseline', gap: 6 }}>
        <span style={{ fontSize: 32, fontWeight: 800, lineHeight: 1.2 }}>{now === null ? '…' : now.toFixed(1)}</span>
        <span className="small soft">ميجا/ثانية</span>
      </span>
      <svg width="100%" height="52" viewBox={`0 0 ${W} 52`} preserveAspectRatio="none" aria-hidden="true" style={{ display: 'block' }}>
        <line x1="0" y1="51" x2={W} y2="51" stroke="rgba(255,255,255,0.25)" />
        {vals.length > 1 && <polygon points={`0,${H} ${line} ${W},${H}`} fill={st[1]} opacity="0.2" />}
        <polyline points={line} fill="none" stroke={st[1]} strokeWidth="2.5" strokeLinejoin="round" strokeLinecap="round" />
        <circle cx={last[0]} cy={last[1]} r="4.5" fill="#fff" stroke={st[1]} strokeWidth="2.5" />
      </svg>
      <span className="tiny soft">{online ? `متوسط ${avg.toFixed(1)} · أقل قراية ${min.toFixed(1)}` : 'العمليات بتتحفظ وهترفع لما النت يرجع'}</span>
    </div>
  );
}

export function CopyBtn({ value, label = 'نسخ' }) {
  const toast = useToast();
  return (
    <button type="button" className="copy" aria-label={label} title={label}
      onClick={() => { navigator.clipboard?.writeText(String(value).replace(/,/g, '')); toast('اتنسخ: ' + value); }}>
      <Icon d="copy" size={15} />
    </button>
  );
}

export function Modal({ title, color, icon, onClose, children, width }) {
  useEffect(() => {
    const k = (e) => e.key === 'Escape' && onClose?.();
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [onClose]);
  return (
    <div className="overlay" onMouseDown={(e) => e.target === e.currentTarget && onClose?.()}>
      <div role="dialog" aria-label={title} className="modal" style={width ? { maxWidth: width } : null}>
        <div className="spread">
          <span style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
            {icon && <span style={{ width: 50, height: 50, borderRadius: 999, background: color, display: 'flex', alignItems: 'center', justifyContent: 'center' }}><Icon d={icon} size={24} /></span>}
            <h2 style={{ fontSize: 24, fontWeight: 700 }}>{title}</h2>
          </span>
          {onClose && <button type="button" className="icon-btn" aria-label="إغلاق" onClick={onClose}><Icon d="x" /></button>}
        </div>
        {children}
      </div>
    </div>
  );
}

// A photo may be the picture itself or a pointer to Google Drive ("fs:…"); this loads either.
// على الشاشة: لينك Drive على طول (من غير السكريبت). جوه المشاركة (PDF/صورة) لازم data، فبنلف الورقة بـ <PhotoDataOnly>.
const DataOnlyCtx = createContext(false);
export const PhotoDataOnly = ({ children }) => <DataOnlyCtx.Provider value>{children}</DataOnlyCtx.Provider>;

// رسالة السبب لما الصورة مش بتفتح
export const PHOTO_ERR = {
  offline: 'مفيش نت دلوقتي — الصورة هتفتح لما النت يرجع',
  net: 'النت ضعيف أو اتقطع والصورة بتتحمّل — جرّب تاني',
  quota: 'الصورة مافتحتش من Drive، وحد جوجل اليومي للطلبات خلص (بيتجدد خلال 24 ساعة) — جرّب تاني بعد شوية',
  busy: 'فيه ضغط على السيرفر دلوقتي — استنى دقيقة وجرّب تاني',
  deleted: 'الصورة دي اتمسحت (الصور بتتمسح بعد شهرين)',
  denied: 'مش مسموحلك تشوف الصورة دي، أو الدخول محتاج يتجدد — اخرج وادخل تاني',
  missing: 'الصورة ماوصلتش كاملة — غالبًا اتصوّرت والنت فاصل ومااترفعتش',
  server: 'السيرفر مارجّعش الصورة — جرّب تاني بعد شوية',
};

// رد جوجل بالنص بيتسجل في «سجل النشاط» (الإدارة والدعم بس) علشان نعرف السبب الحقيقي؛ الموظف بيشوف الرسالة العربي بس.
// نفس السبب بيتسجل مرة واحدة كل نص ساعة من كل جهاز
const photoLogged = new Map();
function logPhotoErr(src, e, reason) {
  if (reason === 'offline') return;
  const raw = String(e?.message || e || '').replace(/\s+/g, ' ').slice(0, 200);
  const key = `${reason}|${raw}`;
  if (Date.now() - (photoLogged.get(key) || 0) < 30 * 60000) return;
  photoLogged.set(key, Date.now());
  const [, shiftId] = String(src).match(/^fs:shifts\/([^/]+)\//) || [];
  logAct('photo_error', `صورة مافتحتش · رد السيرفر: ${raw || 'فاضي'}`, { shiftId });
}

export function useImg(src) {
  const dataOnly = useContext(DataOnlyCtx);
  const plain = src && !src.startsWith('fs:');
  const [state, setState] = useState(() => ({ src: plain ? src : null, err: false, reason: '', direct: false }));
  const [tick, setTick] = useState(0);
  const viaData = useCallback((alive, opts) => {
    setState({ src: null, err: false, reason: '', direct: false });
    fetchPhoto(src, opts).then((d) => alive() && setState({ src: d, err: false, reason: '', direct: false }))
      .catch((e) => { const reason = photoErrReason(e); logPhotoErr(src, e, reason); if (alive()) setState({ src: null, err: true, reason, direct: false }); });
  }, [src]);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    const ok = () => alive.current;
    if (!src) setState({ src: null, err: false, reason: '', direct: false });
    else if (!src.startsWith('fs:')) setState({ src, err: false, reason: '', direct: false });
    else if (dataOnly) viaData(ok);
    else {
      setState({ src: null, err: false, reason: '', direct: false });
      photoForView(src, ok).then((v) => ok() && setState({ src: v.src, err: false, reason: '', direct: v.direct }))
        .catch((e) => { const reason = photoErrReason(e); logPhotoErr(src, e, reason); if (ok()) setState({ src: null, err: true, reason, direct: false }); });
    }
    return () => { alive.current = false; };
  }, [src, dataOnly, tick, viaData]);
  // لينك Drive مافتحش في <img>: نجيبها بالطريقة التانية (السكريبت)
  const onError = useCallback(() => { if (state.direct) viaData(() => alive.current, { skipDrive: true }); }, [state.direct, viaData]);
  const retry = useCallback(() => { forgetPhoto(src); setTick((t) => t + 1); }, [src]);
  return { ...state, onError, retry, msg: state.err ? (PHOTO_ERR[state.reason] || PHOTO_ERR.server) : '' };
}
export function Img({ src, alt = '', ...rest }) {
  const { src: real, err, msg, onError } = useImg(src);
  if (real) return <img src={real} alt={alt} referrerPolicy="no-referrer" onError={onError} {...rest} />;
  return <span className={'img-wait ' + (rest.className || '')} style={rest.style} title={err ? msg : 'بنحمّل الصورة…'} onClick={rest.onClick}>{err ? '⚠' : ''}</span>;
}

// Zoomable photo: buttons, mouse wheel, double-click and drag to move around.
export function ZoomImage({ src: rawSrc, alt = 'صورة', height = 320, big = false }) {
  const { src, err, msg, onError, retry } = useImg(rawSrc);
  const [z, setZ] = useState(1);
  const [pos, setPos] = useState({ x: 0, y: 0 });
  const drag = useRef(null);
  const set = (nz) => { const v = Math.min(6, Math.max(1, Math.round(nz * 100) / 100)); setZ(v); if (v === 1) setPos({ x: 0, y: 0 }); };
  const onWheel = (e) => { e.preventDefault(); set(z * (e.deltaY < 0 ? 1.2 : 1 / 1.2)); };
  const boxRef = useRef(null);
  useEffect(() => {
    const el = boxRef.current;
    if (!el) return undefined;
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  });
  const down = (e) => { if (z === 1) return; drag.current = { x: e.clientX - pos.x, y: e.clientY - pos.y }; e.currentTarget.setPointerCapture?.(e.pointerId); };
  const move = (e) => { if (drag.current) setPos({ x: e.clientX - drag.current.x, y: e.clientY - drag.current.y }); };
  const up = () => { drag.current = null; };
  return (
    <div className={'zoom-frame' + (big ? ' big' : '')} style={{ height }}>
      <div ref={boxRef} className="zoom-box" onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up} onDoubleClick={() => set(z > 1 ? 1 : 2.5)} style={{ cursor: z > 1 ? 'grab' : 'zoom-in' }}>
        {src ? <img src={src} alt={alt} draggable={false} referrerPolicy="no-referrer" onError={onError} style={{ transform: `translate(${pos.x}px, ${pos.y}px) scale(${z})` }} />
          : <span className="zoom-wait">{err ? <>{msg}<br /><button type="button" className="zoom-retry" onPointerDown={(e) => e.stopPropagation()} onClick={(e) => { e.stopPropagation(); retry(); }}>حاول تاني</button></> : 'بنحمّل الصورة…'}</span>}
      </div>
      {src && <div className="zoom-ctl" onClick={(e) => e.stopPropagation()}>
        <button type="button" aria-label="تكبير" onClick={() => set(z * 1.4)}>+</button>
        <span>{Math.round(z * 100)}%</span>
        <button type="button" aria-label="تصغير" onClick={() => set(z / 1.4)} disabled={z <= 1}>−</button>
        {z > 1 && <button type="button" aria-label="رجّع الحجم" onClick={() => set(1)} style={{ fontSize: 12, width: 'auto', padding: '0 8px' }}>1:1</button>}
      </div>}
    </div>
  );
}

export function PhotoView({ src, onClose }) {
  if (!src) return null;
  return (
    <div className="overlay" style={{ alignItems: 'center', justifyContent: 'center', padding: 16 }} onClick={onClose}>
      <div onClick={(e) => e.stopPropagation()} style={{ width: 'min(1000px, 100%)', display: 'flex', flexDirection: 'column', gap: 10 }}>
        <ZoomImage src={src} height="min(82vh, 900px)" big />
        <button type="button" className="btn soft" style={{ alignSelf: 'center' }} onClick={onClose}>قفل</button>
      </div>
    </div>
  );
}

export function Spinner({ text = 'لحظة…' }) {
  return <div className="empty">{text}</div>;
}

// "Add to home screen" helper: Android shows the real install prompt, iPhone gets the steps.
const isDesktopUA = () => typeof navigator !== 'undefined' && !/Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent);
let deferredPrompt = null;
if (typeof window !== 'undefined') {
  window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); deferredPrompt = e; window.dispatchEvent(new Event('mdq-install-ready')); });
}
// 📌 على الكمبيوتر: يثبّت التطبيق في شباك لوحده، وبعدها يقول إزاي يتثبّت على شريط المهام
export function DesktopInstall() {
  const [ready, setReady] = useState(!!deferredPrompt);
  const [tip, setTip] = useState(false);
  const standalone = typeof window !== 'undefined' && window.matchMedia?.('(display-mode: standalone)').matches;
  useEffect(() => {
    const f = () => setReady(true);
    const done = () => { setReady(false); setTip(true); };
    window.addEventListener('mdq-install-ready', f);
    window.addEventListener('appinstalled', done);
    return () => { window.removeEventListener('mdq-install-ready', f); window.removeEventListener('appinstalled', done); };
  }, []);
  if (!isDesktopUA() || standalone || (!ready && !tip)) return null;
  const install = async () => {
    if (!deferredPrompt) return;
    deferredPrompt.prompt();
    const r = await deferredPrompt.userChoice.catch(() => null);
    deferredPrompt = null; setReady(false);
    if (r?.outcome === 'accepted') setTip(true);
  };
  if (tip) {
    return (
      <span className="small" style={{ background: '#E2FAB0', borderRadius: 12, padding: '6px 10px', lineHeight: 1.6 }}>
        ✓ اتثبّت · علشان يفضل تحت: دوس كليك يمين على أيقونة مدقق في شريط المهام ← «تثبيت على شريط المهام»
        <button type="button" className="chip sm" style={{ marginInlineStart: 8 }} onClick={() => setTip(false)}>تمام</button>
      </span>
    );
  }
  return <button type="button" className="btn soft sm" onClick={install} title="ثبّت التطبيق على الكمبيوتر">📌 ثبّت على الكمبيوتر</button>;
}

export function InstallButton() {
  const [ready, setReady] = useState(!!deferredPrompt);
  const [iosHelp, setIosHelp] = useState(false);
  const standalone = typeof window !== 'undefined' && (window.matchMedia?.('(display-mode: standalone)').matches || window.navigator.standalone);
  const ios = /iPhone|iPad|iPod/i.test(navigator.userAgent);
  useEffect(() => {
    const f = () => setReady(true);
    window.addEventListener('mdq-install-ready', f);
    return () => window.removeEventListener('mdq-install-ready', f);
  }, []);
  if (standalone || (!ready && !ios)) return null;
  const install = async () => {
    if (deferredPrompt) { deferredPrompt.prompt(); await deferredPrompt.userChoice.catch(() => {}); deferredPrompt = null; setReady(false); return; }
    setIosHelp(true);
  };
  return (
    <div className="stack center" style={{ gap: 6 }}>
      <button type="button" className="btn soft sm" onClick={install}><Icon d="phone" size={18} />ثبّت التطبيق على الموبايل</button>
      {iosHelp && <span className="small muted" style={{ textAlign: 'center', maxWidth: 320 }}>من Safari دوس زرار المشاركة (المربع اللي فيه سهم لفوق)، واختار «إضافة إلى الشاشة الرئيسية».</span>}
    </div>
  );
}

// Wallet look: brand-like colors so each wallet is recognisable at a glance.
export const WALLET_LOOK = {
  insta: { bg: 'linear-gradient(135deg, #4A1F7A 0%, #7B2FBE 48%, #F0653A 100%)', soft: '#F3E8FF', ink: '#4A1F7A', latin: 'InstaPay' },
  insta2: { bg: 'linear-gradient(135deg, #2B1650 0%, #5B2A9E 55%, #C2549A 100%)', soft: '#EDE4FF', ink: '#2B1650', latin: 'InstaPay' },
  vf: { bg: 'linear-gradient(135deg, #B30000 0%, #E60000 60%, #FF4D4D 100%)', soft: '#FFE5E5', ink: '#9B0000', latin: 'Vodafone Cash' },
  vf2: { bg: 'linear-gradient(135deg, #5C0010 0%, #A8002A 55%, #F0567A 100%)', soft: '#FFE3EA', ink: '#5C0010', latin: 'Vodafone Cash' },
  nbe: { bg: 'linear-gradient(135deg, #0B4F2E 0%, #1F8A4C 60%, #8CC63F 100%)', soft: '#E3F5E8', ink: '#0B4F2E', latin: 'NBE PhoneCash' },
  // محافظ الكاشير الفرعي: نفس شكل المحفظة الأصلية بدرجة مختلفة شوية
  insta3: { bg: 'linear-gradient(135deg, #3A1868 0%, #6A2BB0 50%, #E0567A 100%)', soft: '#F1E6FF', ink: '#3A1868', latin: 'InstaPay' },
  vf3: { bg: 'linear-gradient(135deg, #8E0016 0%, #D1002A 60%, #FF6B6B 100%)', soft: '#FFE6E9', ink: '#8E0016', latin: 'Vodafone Cash' },
};

export function WalletMark({ k, size = 44 }) {
  const look = WALLET_LOOK[k] || WALLET_LOOK.insta;
  return (
    <span aria-hidden="true" style={{ width: size, height: size, borderRadius: size * 0.3, background: look.bg, color: '#fff', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0, boxShadow: '0 4px 12px rgba(74,31,122,.25)' }}>
      <Icon d="phone" size={size * 0.5} stroke={2.2} />
    </span>
  );
}

// A wallet balance field: coloured card, name, hint and a big clear input.
export function WalletField({ k, label, hint, value, onChange, ariaLabel, warn, onPhoto, photo, parts }) {
  const look = WALLET_LOOK[k] || WALLET_LOOK.insta;
  // محفظة برقمين: خانة لكل رقم، والمجموع تحتهم، وصورة واحدة للموبايلين جنب بعض
  if (parts) {
    const total = Math.round(parts.reduce((a, p) => a + num(p.value), 0) * 100) / 100;
    const all = parts.every((p) => String(p.value ?? '').trim() !== '');
    return (
      <div className="wallet-field" style={{ background: look.bg }}>
        <span className="wf-head">
          <WalletMark k={k} size={42} />
          <span className="stack" style={{ gap: 0, minWidth: 0 }}>
            <span className="wf-name">{label}</span>
            <span className="wf-latin">{look.latin} · رقمين</span>
          </span>
        </span>
        {hint && <span className="wf-hint">{hint}</span>}
        {warn && <span className="wf-warn">{warn}</span>}
        {parts.map((p) => (
          <span key={p.label} className="stack" style={{ gap: 4, background: 'rgba(255,255,255,.12)', borderRadius: 16, padding: 8 }}>
            <span className="wf-hint" style={{ fontWeight: 700 }}>{p.label}</span>
            <label className="wf-in">
              <input inputMode="decimal" aria-label={`رصيد ${label} · ${p.label}`} value={p.value ?? ''} onChange={(e) => p.onChange(e.target.value)} onFocus={(e) => e.target.select()} placeholder="اكتب الرصيد" />
              <span className="small" style={{ color: look.ink, fontWeight: 700 }}>ج</span>
            </label>
            {p.onPhoto && <PhotoSlot data={p.photo} onPick={p.onPhoto} label={`صوّر ${p.label}`} tone="#fff" light />}
          </span>
        ))}
        <span className="wf-hint" style={{ fontWeight: 800, fontSize: 15 }}>المجموع: {all ? `${fmt(total)} ج` : '—'}</span>
        {onPhoto && !parts.some((p) => p.onPhoto) && <PhotoSlot data={photo} onPick={onPhoto} label="صوّر الموبايلين مع بعض" tone="#fff" light />}
      </div>
    );
  }
  return (
    <div className="wallet-field" style={{ background: look.bg }}>
      <span className="wf-head">
        <WalletMark k={k} size={42} />
        <span className="stack" style={{ gap: 0, minWidth: 0 }}>
          <span className="wf-name">{label}</span>
          <span className="wf-latin">{look.latin}</span>
        </span>
      </span>
      {hint && <span className="wf-hint">{hint}</span>}
      {warn && <span className="wf-warn">{warn}</span>}
      <label className="wf-in">
        <input inputMode="decimal" aria-label={ariaLabel || `رصيد ${label}`} value={value} onChange={(e) => onChange(e.target.value)} onFocus={(e) => e.target.select()} placeholder="اكتب الرصيد" />
        <span className="small" style={{ color: look.ink, fontWeight: 700 }}>ج</span>
      </label>
      {onPhoto && <PhotoSlot data={photo} onPick={onPhoto} label="صوّر شاشة المحفظة بالرصيد" tone="#fff" light />}
    </div>
  );
}

// Geidea logo (orange drop with the white "g"), embedded so no extra file is needed.
export const GEIDEA_LOGO = 'data:image/png;base64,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';
// Machine brands: each has its own colours (and logo when we have one).
// To add another machine later, add one more entry here: `test` matches the machine name.
export const MAGICPAY_LOGO = 'data:image/png;base64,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';
export const MOMKEN_LOGO = 'data:image/png;base64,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';
const BRANDS = [
  { test: /فوري|fawry/i, look: { bg: '#FFD21F', head: 'linear-gradient(135deg, #FFD21F 0%, #FFC400 100%)', ink: '#0F5C9E', mark: '#0F5C9E', latin: 'FAWRY' } },
  { test: /جيديا|جيديه|geidea/i, logo: GEIDEA_LOGO, look: { bg: '#FFE3D6', head: 'linear-gradient(135deg, #FF4E0D 0%, #FF7A3D 100%)', ink: '#FFFFFF', mark: '#FF4E0D', latin: 'GEIDEA' } },
  { test: /ماجيك|ماجك|magic/i, logo: MAGICPAY_LOGO, look: { bg: '#FFE8D1', head: 'linear-gradient(135deg, #8E2A12 0%, #E8631A 100%)', ink: '#FFFFFF', mark: '#B8401A', latin: 'MAGICPAY' } },
  { test: /ممكن|ممكّن|momken|mumkin/i, logo: MOMKEN_LOGO, look: { bg: '#D6F0E9', head: 'linear-gradient(135deg, #006B58 0%, #01806D 100%)', ink: '#FFFFFF', mark: '#01806D', latin: 'MOMKEN' } },
  { test: /فيزا|visa|ماستر|master|بنك|bank|ميزة|meeza/i, look: { bg: '#E6ECFF', head: 'linear-gradient(135deg, #1A2B6B 0%, #2D4BB8 100%)', ink: '#fff', mark: '#F5B400', latin: 'CARD' }, icon: 'card' },
];
const brandOf = (name = '') => BRANDS.find((b) => b.test.test(String(name))) || null;

// Machines: Fawry yellow/blue, Geidea orange, MagicPay burnt orange, Momken green, card machines navy, others warm yellow.
export function machineLook(name = '') {
  return brandOf(name)?.look || { bg: '#FFF4C2', head: 'linear-gradient(135deg, #FFE27A 0%, #FFC94D 100%)', ink: '#5A4300', mark: '#5A4300', latin: '' };
}

export function MachineMark({ name, size = 40 }) {
  const look = machineLook(name);
  const brand = brandOf(name);
  return (
    <span aria-hidden="true" style={{ width: size, height: size, borderRadius: 999, background: '#fff', color: look.mark, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0, boxShadow: '0 3px 10px rgba(0,0,0,.15)', overflow: 'hidden' }}>
      {brand?.logo
        ? <img src={brand.logo} alt="" style={{ maxHeight: size * 0.62, maxWidth: size * 0.7, width: 'auto', height: 'auto', display: 'block' }} />
        : <Icon d={brand?.icon || 'up'} size={size * 0.5} stroke={2.6} />}
    </span>
  );
}

// Photo box under an amount: dashed "take a photo" box, or the preview with change / view.
// onPick('here') = this device's camera; onPick('phone') = ask the phone (computer only).
export function PhotoSlot({ data, onPick, label = 'صوّر الشاشة', tone = '#6B6F8A', light }) {
  const [view, setView] = useState(false);
  const desk = isDesktopScreen();
  if (!data) {
    if (!desk) {
      return (
        <button type="button" className={'photo-slot ps-empty' + (light ? ' light' : '')} onClick={() => onPick('here')} style={{ color: tone }}>
          <Icon d="cam" size={22} />
          <span>{label}</span>
        </button>
      );
    }
    return (
      <div className={'photo-slot ps-empty ps-two' + (light ? ' light' : '')} style={{ color: tone }}>
        <span className="ps-label">{label}</span>
        <span className="ps-btns">
          <button type="button" onClick={() => onPick('here')}><Icon d="cam" size={20} />صوّر أو ارفع من هنا</button>
          <button type="button" className="ph" onClick={() => onPick('phone')}><Icon d="phone" size={20} />صوّر بالموبايل</button>
        </span>
      </div>
    );
  }
  return (
    <div className="photo-slot has">
      <span className="ps-frame"><Img src={data} alt="الصورة اللي اترفعت" onClick={() => setView(true)} /><span className="ps-ok">✓ اترفعت</span></span>
      <span className="ps-actions">
        <button type="button" onClick={() => setView(true)}><Icon d="eye" size={15} />شوفها كبيرة</button>
        <button type="button" onClick={() => onPick('here')}><Icon d="cam" size={15} />غيّرها</button>
        {desk && <button type="button" onClick={() => onPick('phone')}><Icon d="phone" size={15} />من الموبايل</button>}
      </span>
      {view && <PhotoView src={data} onClose={() => setView(false)} />}
    </div>
  );
}

const isDesktopScreen = () => { try { return !window.matchMedia('(pointer: coarse)').matches && window.innerWidth > 700; } catch { return true; } };

// Drafts: if the phone reloads the page while the camera is open (common on Android),
// the numbers and photos typed so far come back instead of disappearing.
const draftCache = {};
function readDraft(key) {
  if (!(key in draftCache)) {
    try { draftCache[key] = JSON.parse(localStorage.getItem(key) || 'null') || {}; } catch { draftCache[key] = {}; }
  }
  return draftCache[key];
}
function writeDraft(key) {
  try { localStorage.setItem(key, JSON.stringify({ ...draftCache[key], _at: Date.now() })); } catch {
    try {
      const d = { ...draftCache[key] };
      Object.keys(d).forEach((k) => { if (/photo/i.test(k)) delete d[k]; });
      localStorage.setItem(key, JSON.stringify(d));
    } catch { /* storage unavailable */ }
  }
}
export function useDraft(key, name, init) {
  const [v, setV] = useState(() => {
    const d = key ? readDraft(key) : null;
    const fresh = d && (!d._at || Date.now() - d._at < 24 * 3600e3);
    return fresh && name in d ? d[name] : typeof init === 'function' ? init() : init;
  });
  useEffect(() => {
    if (!key) return;
    readDraft(key)[name] = v;
    writeDraft(key);
  }, [key, name, v]);
  return [v, setV];
}
export function clearDraft(key) {
  if (!key) return;
  delete draftCache[key];
  try { localStorage.removeItem(key); } catch { /* ignore */ }
}
