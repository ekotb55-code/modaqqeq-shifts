// كل التطبيق بيكلّم Firestore من هنا بدل 'firebase/firestore' مباشرة.
// في الوضع العادي كل دالة بتنادي الأصلية زي ما هي بالظبط.
// في «وضع التجربة» (SANDBOX.on) كل حاجة بتتكتب وتتقري من نسخة في الذاكرة بس:
// مفيش أي حاجة بتوصل لقاعدة البيانات الحقيقية، ولما التجربة تتقفل النسخة دي بتتمسح.
import * as R from 'firebase/firestore';

export * from 'firebase/firestore';
// runTransaction بيكتب برضه: في «عرض بس» بيترفض
export function runTransaction(db, fn, opts) { const v = viewBlock({ path: 'tx/x' }); if (v) return v; return R.runTransaction(db, fn, opts); }

export const SANDBOX = { on: false };

// «👁 شاشة الكاشير» (عرض بس): البيانات حقيقية ومباشرة، بس أي كتابة بتترفض — مفيش حاجة بتتغير.
// المسموح بس سجل النشاط وأجهزة الإشعارات بتاعة اللي بيتفرج نفسه.
export const VIEWONLY = { on: false };
const VIEW_OK = /^(activity|pushTokens)\//;
const pathOf = (r) => String(r?.path || '');
function viewBlock(ref) {
  if (!VIEWONLY.on || VIEW_OK.test(pathOf(ref))) return null;
  try { window.dispatchEvent(new CustomEvent('mdq-view-blocked')); } catch { /* ignore */ }
  return Promise.reject(new Error('عرض بس · مفيش حاجة بتتغير'));
}

// ───────── المخزن اللي في الذاكرة ─────────
const store = new Map(); // path → data
const listeners = new Set();
let seq = 0;

const FAKE = Symbol('sandbox');
const isFake = (x) => !!x && x[FAKE] === true;
const clone = (v) => {
  if (v === null || typeof v !== 'object') return v;
  if (v instanceof FakeTimestamp || typeof v.toDate === 'function') return v; // Timestamp حقيقي أو بتاع التجربة
  if (v instanceof Date) return new Date(v.getTime());
  if (Array.isArray(v)) return v.map(clone);
  const o = {};
  Object.keys(v).forEach((k) => { o[k] = clone(v[k]); });
  return o;
};

class FakeTimestamp {
  constructor(ms) { this.seconds = Math.floor(ms / 1000); this.nanoseconds = (ms % 1000) * 1e6; this.ms = ms; }
  toDate() { return new Date(this.ms); }
  toMillis() { return this.ms; }
  valueOf() { return this.ms; }
}

const newId = () => `sbx${Date.now().toString(36)}${(seq++).toString(36)}${Math.random().toString(36).slice(2, 7)}`;
const segs = (parts) => parts.flatMap((p) => String(p).split('/')).filter(Boolean);

function fakeDoc(path) {
  const s = path.split('/');
  return { [FAKE]: true, type: 'document', path, id: s[s.length - 1], parent: fakeCol(s.slice(0, -1).join('/')) };
}
function fakeCol(path) {
  const s = path.split('/');
  return { [FAKE]: true, type: 'collection', path, id: s[s.length - 1] };
}
const fakeQuery = (col, cons = []) => ({ [FAKE]: true, type: 'query', col, cons });

// ───────── المراجع ─────────
export function doc(a, ...rest) {
  if (isFake(a)) {
    if (a.type === 'collection') return fakeDoc([a.path, ...(rest.length ? segs(rest) : [newId()])].join('/'));
    return fakeDoc([a.path, ...segs(rest)].join('/'));
  }
  if (SANDBOX.on) return fakeDoc(segs(rest).join('/'));
  return R.doc(a, ...rest);
}
export function collection(a, ...rest) {
  if (isFake(a)) return fakeCol([a.path, ...segs(rest)].join('/'));
  if (SANDBOX.on) return fakeCol(segs(rest).join('/'));
  return R.collection(a, ...rest);
}
export function where(field, op, value) {
  return SANDBOX.on ? { [FAKE]: true, kind: 'where', field, op, value } : R.where(field, op, value);
}
export function orderBy(field, dir = 'asc') {
  return SANDBOX.on ? { [FAKE]: true, kind: 'order', field, dir } : R.orderBy(field, dir);
}
export function limit(n) {
  return SANDBOX.on ? { [FAKE]: true, kind: 'limit', n } : R.limit(n);
}
export function query(q, ...cons) {
  if (isFake(q)) return q.type === 'query' ? fakeQuery(q.col, [...q.cons, ...cons]) : fakeQuery(q.path, cons);
  return R.query(q, ...cons);
}

// ───────── القيم الخاصة ─────────
const FV = Symbol('fv');
export function serverTimestamp() { return SANDBOX.on ? { [FV]: 'ts' } : R.serverTimestamp(); }
export function deleteField() { return SANDBOX.on ? { [FV]: 'del' } : R.deleteField(); }
export function increment(n) { return SANDBOX.on ? { [FV]: 'inc', n } : R.increment(n); }
export function arrayUnion(...v) { return SANDBOX.on ? { [FV]: 'union', v } : R.arrayUnion(...v); }
export function arrayRemove(...v) { return SANDBOX.on ? { [FV]: 'remove', v } : R.arrayRemove(...v); }

const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);
function resolve(v, old) {
  if (v && typeof v === 'object' && v[FV]) {
    if (v[FV] === 'ts') return new FakeTimestamp(Date.now());
    if (v[FV] === 'inc') return (typeof old === 'number' ? old : 0) + v.n;
    if (v[FV] === 'union') { const a = Array.isArray(old) ? [...old] : []; v.v.forEach((x) => { if (!a.some((y) => eq(x, y))) a.push(clone(x)); }); return a; }
    if (v[FV] === 'remove') return (Array.isArray(old) ? old : []).filter((y) => !v.v.some((x) => eq(x, y)));
    return undefined;
  }
  if (v === null || typeof v !== 'object' || v instanceof FakeTimestamp || v instanceof Date || typeof v.toDate === 'function') return v;
  if (Array.isArray(v)) return v.map((x) => resolve(x));
  const o = {};
  Object.keys(v).forEach((k) => {
    const r = resolve(v[k], old && typeof old === 'object' ? old[k] : undefined);
    if (!(v[k] && v[k][FV] === 'del')) o[k] = r;
  });
  return o;
}
const isPlain = (v) => v && typeof v === 'object' && !Array.isArray(v) && !(v instanceof FakeTimestamp) && !(v instanceof Date) && typeof v.toDate !== 'function' && !v[FV];
function mergeInto(target, src) {
  Object.keys(src).forEach((k) => {
    const v = src[k];
    if (v && v[FV] === 'del') { delete target[k]; return; }
    if (isPlain(v)) { target[k] = isPlain(target[k]) ? target[k] : {}; mergeInto(target[k], v); return; }
    target[k] = resolve(v, target[k]);
  });
}
function setPath(target, dotted, v) {
  const p = dotted.split('.');
  let o = target;
  for (let i = 0; i < p.length - 1; i += 1) { if (!isPlain(o[p[i]])) o[p[i]] = {}; o = o[p[i]]; }
  const last = p[p.length - 1];
  if (v && v[FV] === 'del') delete o[last];
  else o[last] = resolve(v, o[last]);
}

// ───────── الكتابة ─────────
const w = {
  set(ref, data, opts) {
    if (opts && (opts.merge || opts.mergeFields)) { const cur = clone(store.get(ref.path) || {}); mergeInto(cur, data); store.set(ref.path, cur); }
    else store.set(ref.path, resolve(data, store.get(ref.path)));
  },
  update(ref, a, ...more) {
    const cur = clone(store.get(ref.path) || {});
    let pairs = Object.entries(a || {});
    if (typeof a === 'string') { const l = [a, ...more]; pairs = []; for (let i = 0; i < l.length; i += 2) pairs.push([l[i], l[i + 1]]); }
    pairs.forEach(([k, v]) => setPath(cur, k, v));
    store.set(ref.path, cur);
  },
  del(ref) { store.delete(ref.path); },
};
const later = (fn) => new Promise((res, rej) => setTimeout(() => { try { res(fn()); } catch (e) { rej(e); } }, 0));
const commit = (fn) => { fn(); notify(); return Promise.resolve(); };

export function setDoc(ref, data, opts) { const v = viewBlock(ref); if (v) return v; return isFake(ref) ? commit(() => w.set(ref, data, opts)) : R.setDoc(ref, data, opts); }
export function updateDoc(ref, ...args) { const v = viewBlock(ref); if (v) return v; return isFake(ref) ? commit(() => w.update(ref, ...args)) : R.updateDoc(ref, ...args); }
export function deleteDoc(ref) { const v = viewBlock(ref); if (v) return v; return isFake(ref) ? commit(() => w.del(ref)) : R.deleteDoc(ref); }
export function addDoc(col, data) {
  const v = viewBlock({ path: pathOf(col) + '/x' }); if (v) return v;
  if (!isFake(col)) return R.addDoc(col, data);
  const ref = doc(col);
  w.set(ref, data);
  notify();
  return Promise.resolve(ref);
}
export function writeBatch(db) {
  if (VIEWONLY.on) {
    const b = { set: () => b, update: () => b, delete: () => b, commit: () => viewBlock({ path: 'batch/x' }) };
    return b;
  }
  if (!SANDBOX.on) return R.writeBatch(db);
  const ops = [];
  const b = {
    set(ref, data, opts) { ops.push(() => w.set(ref, data, opts)); return b; },
    update(ref, ...args) { ops.push(() => w.update(ref, ...args)); return b; },
    delete(ref) { ops.push(() => w.del(ref)); return b; },
    commit() { return commit(() => ops.forEach((f) => f())); },
  };
  return b;
}
export function waitForPendingWrites(db) { return SANDBOX.on ? Promise.resolve() : R.waitForPendingWrites(db); }

// ───────── القراية ─────────
const getField = (data, f) => String(f).split('.').reduce((o, k) => (o == null ? undefined : o[k]), data);
const key = (v) => (v instanceof FakeTimestamp ? v.ms : v instanceof Date ? v.getTime() : v && typeof v.toMillis === 'function' ? v.toMillis() : v);
function test(v, op, x) {
  const a = key(v), b = key(x);
  switch (op) {
    case '==': return eq(a, b);
    case '!=': return v !== undefined && !eq(a, b);
    case '<': return v !== undefined && a < b;
    case '<=': return v !== undefined && a <= b;
    case '>': return v !== undefined && a > b;
    case '>=': return v !== undefined && a >= b;
    case 'in': return (x || []).some((y) => eq(a, key(y)));
    case 'not-in': return v !== undefined && !(x || []).some((y) => eq(a, key(y)));
    case 'array-contains': return Array.isArray(v) && v.some((y) => eq(y, x));
    case 'array-contains-any': return Array.isArray(v) && v.some((y) => (x || []).some((z) => eq(y, z)));
    default: return false;
  }
}
function docSnap(path) {
  const data = store.get(path);
  const ref = fakeDoc(path);
  return { id: ref.id, ref, exists: () => data !== undefined, data: () => (data === undefined ? undefined : clone(data)), get: (f) => clone(getField(data, f)), metadata: { hasPendingWrites: false, fromCache: false } };
}
function runQuery(q) {
  const depth = q.col.split('/').length + 1;
  let list = [...store.keys()].filter((p) => p.startsWith(q.col + '/') && p.split('/').length === depth).map((p) => ({ p, d: store.get(p) }));
  q.cons.filter((c) => c.kind === 'where').forEach((c) => { list = list.filter((x) => test(getField(x.d, c.field), c.op, c.value)); });
  const orders = q.cons.filter((c) => c.kind === 'order');
  orders.forEach((c) => { list = list.filter((x) => getField(x.d, c.field) !== undefined); });
  if (orders.length) {
    list.sort((A, B) => {
      for (const c of orders) {
        const a = key(getField(A.d, c.field)), b = key(getField(B.d, c.field));
        if (a < b) return c.dir === 'desc' ? 1 : -1;
        if (a > b) return c.dir === 'desc' ? -1 : 1;
      }
      return 0;
    });
  }
  const lim = q.cons.find((c) => c.kind === 'limit');
  if (lim) list = list.slice(0, lim.n);
  const docs = list.map((x) => docSnap(x.p));
  return { docs, size: docs.length, empty: !docs.length, forEach: (fn) => docs.forEach(fn), docChanges: () => docs.map((d) => ({ type: 'added', doc: d })), metadata: { hasPendingWrites: false, fromCache: false } };
}
const snapOf = (ref) => (ref.type === 'document' ? docSnap(ref.path) : runQuery(ref.type === 'query' ? ref : fakeQuery(ref.path)));

export function getDoc(ref) { return isFake(ref) ? later(() => docSnap(ref.path)) : R.getDoc(ref); }
export function getDocFromServer(ref) { return isFake(ref) ? later(() => docSnap(ref.path)) : R.getDocFromServer(ref); }
export function getDocFromCache(ref) { return isFake(ref) ? later(() => docSnap(ref.path)) : R.getDocFromCache(ref); }
export function getDocs(q) { return isFake(q) ? later(() => snapOf(q)) : R.getDocs(q); }

export function onSnapshot(ref, ...args) {
  if (!isFake(ref)) return R.onSnapshot(ref, ...args);
  const fns = args.filter((x) => typeof x === 'function');
  const obs = args.find((x) => x && typeof x === 'object' && (typeof x.next === 'function'));
  const next = fns[0] || obs?.next;
  if (!next) return () => {};
  const l = { ref, next, last: null };
  const fire = () => {
    const s = snapOf(ref);
    const sig = JSON.stringify(ref.type === 'document' ? [s.exists(), s.data()] : s.docs.map((d) => [d.id, d.data()]));
    if (sig === l.last) return;
    l.last = sig;
    try { next(s); } catch (e) { console.error(e); }
  };
  l.fire = fire;
  listeners.add(l);
  setTimeout(() => { if (listeners.has(l)) fire(); }, 0);
  return () => { listeners.delete(l); };
}
let queued = false;
function notify() {
  if (queued) return;
  queued = true;
  setTimeout(() => { queued = false; [...listeners].forEach((l) => l.fire()); }, 0);
}

// ───────── فتح وقفل التجربة ─────────
// docs = { 'shops/x': {...}, 'shopsPublic/x': {...} } بيانات حقيقية بتتنسخ للذاكرة علشان التجربة تبدأ منها.
export function sandboxStart(docs = {}) {
  store.clear();
  listeners.clear();
  Object.entries(docs).forEach(([p, d]) => store.set(p, clone(d)));
  SANDBOX.on = true;
}
export function sandboxStop() {
  SANDBOX.on = false;
  store.clear();
  listeners.clear();
}
export const sandboxNow = (ms = Date.now()) => new FakeTimestamp(ms);
export const sandboxNewId = newId;
