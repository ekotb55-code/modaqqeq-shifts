// «أقرّ بالعجز» → الرقم بيستخبى عن الكاشير 24 ساعة بعداد نازل.
// الوقت من السيرفر: وقت الإقرار serverTimestamp، و«دلوقتي» من ساعة سيرفر التطبيق، علشان تغيير ساعة الجهاز مايفرقش.
// الإقرارات القديمة (قبل العداد) وقتها متسجل نص، ودي ظاهرة زي ما هي.
import { useEffect, useState } from 'react';

export const WAIT_MS = 24 * 3600 * 1000;
let base = null; // { server, mono }
let busy = null;
const mono = () => performance.now();
export const serverNow = () => (base ? base.server + (mono() - base.mono) : null);
export const setServerNow = (ms) => { base = { server: ms, mono: mono() }; };

export function syncClock() {
  if (busy) return busy;
  busy = fetch(`./?t=${Date.now()}`, { method: 'HEAD', cache: 'no-store' })
    .then((r) => { const t = Date.parse(r.headers.get('date') || ''); if (t) setServerNow(t); })
    .catch(() => {})
    .finally(() => { busy = null; });
  return busy;
}

const ackMs = (s) => { const v = s?.shortageAckAt; if (!v || typeof v === 'string') return null; return v.toMillis ? v.toMillis() : v.seconds ? v.seconds * 1000 : null; };

// الرقم مستخبي؟ (لسه ماردّش، أو طلبه عند المحاسب، أو العداد لسه شغال)
export function shortageHidden(s, now = serverNow()) {
  if (!s) return false;
  if (s.shortageState === 'review' || s.shortageState === 'disputed') return true;
  if (s.shortageState !== 'acked' || typeof s.shortageAckAt === 'string') return false;
  const at = ackMs(s);
  return at === null || now === null || now < at + WAIT_MS; // من غير نت مانعرفش الوقت: يفضل مستخبي
}
export const shortageWaiting = (s, now = serverNow()) => s?.status === 'closed' && s.shortageState === 'acked' && shortageHidden(s, now);
export function waitLeft(s, now = serverNow()) {
  const at = ackMs(s);
  return at === null || now === null ? null : Math.max(0, at + WAIT_MS - now);
}
export const leftText = (ms) => {
  const t = Math.ceil(ms / 1000);
  return [Math.floor(t / 3600), Math.floor((t % 3600) / 60), t % 60].map((x) => String(x).padStart(2, '0')).join(':');
};

// بيظبط الساعة ويحدّث الشاشة كل ثانية طول ما فيه عداد شغال
export function useShortageClock(on) {
  const [, tick] = useState(0);
  useEffect(() => {
    if (!on) return undefined;
    const sync = () => { if (document.visibilityState !== 'hidden') syncClock().then(() => tick((x) => x + 1)); };
    sync();
    const a = setInterval(() => tick((x) => x + 1), 1000);
    const b = setInterval(() => { if (serverNow() === null) sync(); }, 15000);
    document.addEventListener('visibilitychange', sync); // الجهاز كان نايم
    window.addEventListener('online', sync);
    return () => { clearInterval(a); clearInterval(b); document.removeEventListener('visibilitychange', sync); window.removeEventListener('online', sync); };
  }, [on]);
}
