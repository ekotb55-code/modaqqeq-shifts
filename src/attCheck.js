import { schedFor } from './attDay.js';
import { todayKey } from './lib';

// ───── تأكيد التواجد أثناء الوردية («التفقّد») ─────
// صاحب المحل بيختار من «📋 القواعد» كام مرة في الوردية (من 1 لـ 3، و0 = مقفول).
// كل واحد ليه مواعيد عشوائية مختلفة عن التانيين، جوه ميعاده بس: مش في أول ساعة ولا آخر نص ساعة.
// مفيش سيرفر في الخطة المجانية، فالمواعيد بتتحسب على كل جهاز بنفس الطريقة (من «سر» الفرع + الشخص + اليوم)
// علشان تليفون الحضور وشاشة الكاشير وشاشة المدير يطلعوا نفس المواعيد من غير ما حد يبعتها لحد.
// العامل نفسه مبيشوفش المواعيد دي (مالوش يقرا القواعد)، وبيوصله التنبيه أول ما الميعاد ييجي بس.
// معاه 10 دقايق يروح لتليفون الحضور ويصوّر وشّه ← attChecks/{shopId}_{day}_{uid}_{i}.
// معملش ← ⚠️ «مش موجود» والمدير يقرر: معذور أو يتخصم (attDays.chk[`${uid}_${i}`]).

export const CHECK_WIN = 10; // دقايق للتأكيد
export const CHECK_SKIP_START = 60; // مفيش تفقّد في أول ساعة
export const CHECK_SKIP_END = 30; // ولا في آخر نص ساعة
export const DEFAULT_CHECK_DED = { v: 1, unit: 'h' };
const MIN = 60000;

// رقم عشوائي ثابت من نص (نفس النص = نفس الأرقام على أي جهاز)
function rng(str) {
  let h = 1779033703 ^ str.length;
  for (let i = 0; i < str.length; i++) { h = Math.imul(h ^ str.charCodeAt(i), 3432918353); h = (h << 13) | (h >>> 19); }
  let a = h >>> 0;
  return () => {
    a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const checksOn = (rules) => Math.max(0, Math.min(3, Number(rules?.checks) || 0));
export const newSalt = () => { const a = new Uint8Array(12); crypto.getRandomValues(a); return Array.from(a, (x) => x.toString(16).padStart(2, '0')).join(''); };

// مواعيد التفقّد لشخص في يوم (ms)، s = ميعاده من schedFor. كل وردية بتتقسم أجزاء متساوية وميعاد عشوائي في كل جزء،
// علشان المرات متجيش ورا بعض.
export function checkTimes(uid, day, s, rules) {
  let n = checksOn(rules);
  if (!n || !s || s.off || !s.start || !s.end) return [];
  const a = s.start + CHECK_SKIP_START * MIN;
  const b = s.end - (CHECK_SKIP_END + CHECK_WIN) * MIN;
  if (b <= a) return [];
  n = Math.min(n, Math.max(1, Math.floor((b - a) / (45 * MIN)))); // وردية قصيرة = مرات أقل
  const seg = (b - a) / n;
  const r = rng(`${rules?.salt || ''}|${uid}|${day}|${s.startHM}|${s.endHM}`);
  return Array.from({ length: n }, (_, i) => Math.round((a + seg * i + r() * seg * 0.9) / MIN) * MIN);
}

export const checkId = (shopId, day, uid, i) => `${shopId}_${day}_${uid}_${i}`;

// التفقّدات المفتوحة دلوقتي على جهاز الفرع (النهارده + وردية امبارح اللي بتعدّي نص الليل)
// device = mdq-device-shop: { shopId, sched, todayDoc, rules, cashiers, workers }
export function openChecks(device, people, now = Date.now()) {
  if (!device?.shopId || !checksOn(device.rules)) return [];
  const today = todayKey(new Date(now));
  const yest = todayKey(new Date(now - 864e5));
  const out = [];
  people.forEach((p) => {
    [yest, today].forEach((day) => {
      const dd = device.todayDoc?.day === day ? device.todayDoc : null;
      const s = schedFor(p.uid, day, device.sched, dd);
      checkTimes(p.uid, day, s, device.rules).forEach((t, i) => {
        if (now >= t && now < t + CHECK_WIN * MIN) out.push({ id: checkId(device.shopId, day, p.uid, i), p, day, i, dueMs: t, endMs: t + CHECK_WIN * MIN });
      });
    });
  });
  return out.sort((x, y) => x.endMs - y.endMs);
}

// اللي اتأكدوا على الجهاز ده (تليفون الحضور)
const DONE = 'mdq-chk-done';
export const doneHere = () => { try { return JSON.parse(localStorage.getItem(DONE) || '{}'); } catch { return {}; } };
export function markDoneHere(id) {
  const m = doneHere(); m[id] = Date.now();
  Object.keys(m).forEach((k) => { if (Date.now() - m[k] > 2 * 864e5) delete m[k]; });
  try { localStorage.setItem(DONE, JSON.stringify(m)); } catch { /* ignore */ }
}

// حالة كل تفقّد لشخص في يوم (لشاشة المدير). pairs = فترات وجوده من computeDay.
// ok = أكّد في الميعاد · late = أكّد بعد العشر دقايق · miss = مأكدش · off = مكانش حاضر وقتها (مبيتحسبش، التأخير والغياب ليهم قواعدهم)
export function checkStatus({ uid, day, s, rules, pairs, checks, now = Date.now() }) {
  return checkTimes(uid, day, s, rules).filter((t) => t <= now).map((t, i) => {
    const c = checks.find((x) => x.uid === uid && x.day === day && x.i === i);
    const atMs = c ? c.at?.toMillis?.() || c.atLocalMs || 0 : 0;
    const there = pairs.some(([x, y]) => x <= t && t <= y);
    let st;
    if (c) st = atMs <= t + (CHECK_WIN + 1) * MIN ? 'ok' : 'late';
    else if (now < t + CHECK_WIN * MIN) st = 'wait';
    else st = there ? 'miss' : 'off';
    return { i, dueMs: t, endMs: t + CHECK_WIN * MIN, st, c, atMs };
  });
}
