// «آخر تسليم في المحل» — الرقم اللي الكاشير بيستلم عليه.
// الأساسي: نسخة واحدة على كمبيوتر المحل لكل درج، مشتركة بين كل الكاشيرية (كل كاشير ليه نسخة بيانات لوحده على الجهاز،
// ونسخته بتقف عند آخر مرة كان فاتح فيها، فماينفعش نستلم عليها).
// الاحتياطي: السيرفر (كمبيوتر جديد، المحاسب قفل الوردية بالنيابة، تسليم من جهاز تاني).
import { MAIN_REG, lastOf, openOf } from './lib.js';
import { SANDBOX, VIEWONLY } from './fs.js';

const KEY = (shopId) => `mdq-last-${shopId}`;
const off = () => SANDBOX.on || VIEWONLY.on;
const ms = (x) => { const t = new Date(x?.at || 0).getTime(); return Number.isFinite(t) ? t : 0; };

export function readDevice(shopId) { try { return JSON.parse(localStorage.getItem(KEY(shopId)) || '{}') || {}; } catch { return {}; } }
function write(shopId, all) { try { localStorage.setItem(KEY(shopId), JSON.stringify(all)); } catch { /* الجهاز مليان: السيرفر موجود */ } }

// الكاشير سلّم دلوقتي. بيرجّع دالة ترجّع النسخة اللي قبلها (لو السيرفر رفض التسليم).
export function saveHandover(shopId, reg, last) {
  if (off()) return () => {};
  const all = readDevice(shopId);
  const before = all[reg];
  all[reg] = { last, pending: true };
  write(shopId, all);
  return () => {
    const cur = readDevice(shopId);
    if (cur[reg]?.last?.shiftId !== last.shiftId) return;
    if (before) cur[reg] = before; else delete cur[reg];
    write(shopId, cur);
  };
}

// تسليم على الكمبيوتر لسه ماوصلش السيرفر وأحدث من اللي هناك؟
const waiting = (d, server) => !!d?.pending && d.last?.shiftId !== server?.shiftId && ms(d.last) > ms(server);

// بيانات المحل وصلت من السيرفر: الكمبيوتر ياخد آخر تسليم منها
export function syncDevice(shop) {
  if (off() || !shop?.id) return;
  const all = readDevice(shop.id);
  const before = JSON.stringify(all);
  new Set([MAIN_REG, ...Object.keys(shop.lastHandovers || {}), ...Object.keys(all)]).forEach((reg) => {
    const server = lastOf(shop, reg);
    if (waiting(all[reg], server)) return;
    if (server) all[reg] = { last: server, pending: false }; else delete all[reg];
  });
  if (JSON.stringify(all) !== before) write(shop.id, all);
}

// بيرجّع المحل بآخر تسليم الصح لكل درج.
// fresh: البيانات جاية من السيرفر. uid: الكاشير اللي فاتح.
// lastUnknown[reg]: النت قاطع والكمبيوتر مفيهوش آخر تسليم → مانعرضش رقم قديم.
export function withLast(shop, { fresh, uid }) {
  if (!shop || off()) return shop;
  const dev = readDevice(shop.id);
  const out = { ...shop, lastHandovers: { ...(shop.lastHandovers || {}) }, openShifts: { ...(shop.openShifts || {}) }, lastUnknown: {} };
  new Set([MAIN_REG, ...Object.keys(out.lastHandovers), ...Object.keys(out.openShifts), ...Object.keys(dev), ...(shop.registers || []).map((r) => r.id)]).forEach((reg) => {
    const own = lastOf(shop, reg);
    const d = dev[reg];
    const open = openOf(shop, reg);
    let last = own;
    if (fresh) { if (waiting(d, own)) last = d.last; }
    else if (d?.last) last = ms(d.last) >= ms(own) ? d.last : own;
    else if (open?.cashierUid !== uid) { last = null; out.lastUnknown[reg] = true; }
    // النت قاطع والوردية اللي باينة مفتوحة اتسلّمت فعلًا من الكمبيوتر ده
    const closed = !fresh && open && d?.last?.shiftId === open.id;
    if (reg === MAIN_REG) { out.lastHandover = last; if (closed) out.openShift = null; }
    else { out.lastHandovers[reg] = last; if (closed) out.openShifts[reg] = null; }
  });
  return out;
}

// استلم والنت قاطع بعد تسليم لسه ماترفعش: لما النت يرجع ممكن تسليم اللي قبله يوصل بعد استلامه ويقفل الدرج.
// بنفتكر الوردية، ولو ده حصل بنرجّع الدرج مفتوح عليها.
const OKEY = (shopId, uid) => `mdq-openfix-${shopId}-${uid}`;
export function rememberOpen(shopId, uid, reg, open, prevShiftId) {
  if (off() || !prevShiftId || !readDevice(shopId)[reg]?.pending) return;
  try { localStorage.setItem(OKEY(shopId, uid), JSON.stringify({ reg, open, prevShiftId })); } catch { /* ignore */ }
}
export function lostOpen(shop, uid) {
  if (off() || !shop?.id) return null;
  let x = null;
  try { x = JSON.parse(localStorage.getItem(OKEY(shop.id, uid)) || 'null'); } catch { /* ignore */ }
  if (!x) return null;
  if (lastOf(shop, x.reg)?.shiftId !== x.prevShiftId) {
    if (lastOf(shop, x.reg)?.shiftId === x.open.id) forgetOpen(shop.id, uid);
    return null;
  }
  const cur = openOf(shop, x.reg);
  if (cur) { forgetOpen(shop.id, uid); return null; }
  return x;
}
export function forgetOpen(shopId, uid) { try { localStorage.removeItem(OKEY(shopId, uid)); } catch { /* ignore */ } }

// مسودات الاستلام القديمة ممكن يكون فيها أرقام وردية أقدم: بتتمسح مرة
try { Object.keys(localStorage).filter((k) => k.startsWith('mdq-draft-recv-')).forEach((k) => localStorage.removeItem(k)); } catch { /* ignore */ }
