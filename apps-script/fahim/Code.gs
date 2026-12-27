// متولّد من apps-script/Code.gs بـ apps-script/fahim/build.cjs: عدّل هناك وشغّله، مش هنا
// تتشغل مرة بالإيد بعد التركيب: بتطلب الموافقة وبتتأكد إن الحساب شايف الشيتات والورديات. مابتطبعش أي سر
function setup() {
  const out = {}, t = function (n, f) { try { out[n] = f(); } catch (e) { out[n] = 'مشكلة: ' + String(e.message).slice(0, 80); } };
  t('المفتاح', function () { return !!asstKey_(); });
  t('الفواتير', function () { return !!purSS_().getSheetByName('الفواتير'); });
  t('كود الورديات', function () { const r = req_('get', FS + '/shops?pageSize=1&mask.fieldPaths=name'); return r.code === 200 ? 200 : r.code + ' ' + String(((r.json || {}).error || {}).status || ''); });
  t('محلات الورديات', function () { return asstAll_(true).length; });
  t('أبو سمرة', function () { return Object.keys(aboCall_('colInit', {}).pcts || {}).length; });
  netSave_(); console.log(JSON.stringify(out)); return out;
}
// سيرفر بيانات «فهيم أفندي» لوحده على pos-assist@modaqqeq.com. قراية بس: مفيهوش تريجرات ولا دخول ولا إشعارات.
// ليه سقف خاص بيه في اليوم، علشان مايسحبش من رصيد جوجل اللي دخول الأونرز شغال عليه (نفس الحساب).
const NET_CAP = 3000;
let NET_USED = 0;
function netKey_() { return 'NET_' + Utilities.formatDate(new Date(), 'Africa/Cairo', 'yyyy-MM-dd'); }
function netToday_() { return Number(PropertiesService.getScriptProperties().getProperty(netKey_())) || 0; }
function netTake_(n) {
  if (netToday_() + NET_USED + n > NET_CAP) throw new Error('بيانات تطبيقات مدقق وصلت لحد النهارده، وهترجع بكرة');
  NET_USED += n;
}
function net_(url, o) { netTake_(1); return UrlFetchApp.fetch(url, o || {}); }
function netAll_(l) { netTake_(l.length); return UrlFetchApp.fetchAll(l); }
function netSave_() {
  if (!NET_USED) return;
  const lock = LockService.getScriptLock();
  try {
    lock.waitLock(5000);
    const p = PropertiesService.getScriptProperties(), k = netKey_(), t = netToday_() + NET_USED; NET_USED = 0;
    if (!p.getProperty(k)) p.getKeys().forEach(function (x) { if (x.indexOf('NET_') === 0) p.deleteProperty(x); });
    p.setProperty(k, String(t));
  } catch (e) { console.error('العداد: ' + e.message); } finally { lock.releaseLock(); }
}
function json_(o) { return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON); }
// ?check=1: بيقول السيرفر شايف الشيتات والورديات ولا لأ (صح/غلط وأعداد بس)، ومحفوظ 5 دقايق
function doGet(e) {
  const out = { ok: true, app: 'fahim', used: netToday_(), cap: NET_CAP };
  if (e && e.parameter && e.parameter.check) { const c = CacheService.getScriptCache(), hit = c.get('check'); out.check = hit ? JSON.parse(hit) : setup(); if (!hit) c.put('check', JSON.stringify(out.check), 300); }
  return json_(out);
}
function doPost(e) {
  let o; NET_USED = 0;
  try { const d = JSON.parse(e.postData.contents); o = d.action === 'asst' ? asst_(d) : { ok: false, error: 'action' }; } catch (x) { o = { ok: false, error: 'bad' }; }
  netSave_(); return json_(o);
}
const PROJECT = 'modaqqeq-shifts';
const FS = 'https://firestore.googleapis.com/v1/projects/' + PROJECT + '/databases/(default)/documents';
function md5_(t) { return Utilities.computeDigest(Utilities.DigestAlgorithm.MD5, String(t)).map(function (b) { return ((b + 256) % 256).toString(16).padStart(2, '0'); }).join('').slice(0, 16); }
const WALLET_NAMES_ = { insta: 'انستاباي', insta2: 'انستاباي شخصي', vf: 'فودافون كاش', vf2: 'فودافون كاش شخصي', nbe: 'الأهلي فون كاش', insta3: 'انستاباي فرعي', vf3: 'فودافون كاش فرعي' };
const WEB_KEY_ = 'AIzaSyCRCvSveuol7K9eQdDVTPEFundBVD8HtWs'; // مفتاح Firebase العام (نفس اللي في التطبيق)
function eqF_(field, v) { return { fieldFilter: { field: { fieldPath: field }, op: 'EQUAL', value: { stringValue: String(v) } } }; }
function uidOf_(idToken) {
  if (!idToken) return '';
  const cache = CacheService.getScriptCache();
  const ck = 'tok:' + md5_(idToken);
  const hit = cache.get(ck);
  if (hit) return hit;
  const r = net_('https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=' + WEB_KEY_, { method: 'post', contentType: 'application/json', payload: JSON.stringify({ idToken: String(idToken) }), muteHttpExceptions: true });
  let uid = '';
  try { uid = (JSON.parse(r.getContentText()).users || [])[0].localId || ''; } catch (e) { uid = ''; }
  if (uid) cache.put(ck, uid, 45 * 60);
  return uid;
}
function strArr_(list) { return { arrayValue: (list || []).length ? { values: list.map(function (x) { return { stringValue: String(x) }; }) } : {} }; }
function purSS_() {
  const props = PropertiesService.getScriptProperties();
  const id = props.getProperty('PUR_SHEET');
  if (id) { try { return SpreadsheetApp.openById(id); } catch (e) { /* اتشال أو اتغيّر: ندوّر تاني */ } }
  const it = DriveApp.searchFiles("title = 'فواتير المشتريات' and mimeType = 'application/vnd.google-apps.spreadsheet' and trashed = false");
  if (!it.hasNext()) throw new Error('nosheet');
  const f = it.next();
  props.setProperty('PUR_SHEET', f.getId());
  return SpreadsheetApp.openById(f.getId());
}
function purRows_(ss, name) {
  const sh = ss.getSheetByName(name);
  if (!sh || sh.getLastRow() < 2) return { m: {}, rows: [] };
  const v = sh.getRange(1, 1, sh.getLastRow(), sh.getLastColumn()).getValues();
  const m = {};
  v[0].forEach(function (h, i) { h = String(h).trim(); if (h) m[h] = i; });
  return { m: m, rows: v.slice(1).filter(function (r) { return String(r[m['id']] || r[m['id الفاتورة']] || '').trim(); }) };
}
function normShop_(s) {
  return String(s || '').trim().toLowerCase().replace(/[ً-ْـ]/g, '').replace(/[أإآٱ]/g, 'ا').replace(/ى/g, 'ي').replace(/ة/g, 'ه').replace(/\s+/g, '');
}
function iso_(v) { return v instanceof Date ? v.toISOString() : (v ? String(v) : ''); }
function purObj_(t, r) {
  const g = function (c) { return (c in t.m) ? r[t.m[c]] : ''; };
  const n = function (c) { return Number(g(c)) || 0; };
  const list = function (c) { return String(g(c) || '').split(',').map(function (x) { return x.trim(); }).filter(Boolean); };
  return {
    id: String(g('id')), store: String(g('المحل')), supplier: String(g('المورد')), number: String(g('رقم فاتورة المورد')),
    createdAt: iso_(g('وقت الرفع')), user: String(g('الموظف')), count: n('عدد الأصناف'), total: n('الإجمالي'), notes: String(g('ملاحظات')),
    status: String(g('الحالة')).trim(), receivedBy: String(g('استلمها')), receivedAt: iso_(g('وقت الاستلام')),
    systemNo: String(g('رقم الفاتورة في السيستم')), balance: String(g('رصيد المورد')), doneBy: String(g('أدخلها')), doneAt: iso_(g('وقت الإدخال')),
    photos: list('صور الفرع'), screens: list('سكرينات السيستم'), merged: String(g('الصورة المدمجة') || '').trim(),
    typedTotal: g('الإجمالي المكتوب') === '' ? null : Number(g('الإجمالي المكتوب')), totalNote: String(g('ملاحظة الإجمالي')),
    priceChanges: n('تعديلات أسعار البيع'), pricesBy: String(g('عدّل الأسعار')),
    rejectReason: String(g('سبب الرفض')), rejectedBy: String(g('رفضها')), rejectedAt: iso_(g('وقت الرفض')), rejectCount: n('مرات الرفض'),
    reviewedBy: String(g('راجعها الفرع')), reviewedAt: iso_(g('وقت المراجعة')), reviewNotes: String(g('ملاحظات المراجعة')),
    urgeCount: n('مرات الاستعجال'), urgedAt: iso_(g('آخر استعجال')), urgeLog: String(g('سجل الاستعجال')),
    report: String(g('تقرير المدير')), priceUps: n('زيادات الأسعار'), priceDowns: n('نقص الأسعار'),
    qaBy: String(g('راجعتها الجودة')), qaAt: iso_(g('وقت اعتماد الجودة')), qaChecks: String(g('بنود الجودة')), qaNotes: String(g('ملاحظات الجودة')),
    qaRejects: n('مرات رجوع الجودة'), qaLog: String(g('سجل الجودة'))
  };
}
function posSS_() {
  const props = PropertiesService.getScriptProperties();
  const id = props.getProperty('STAFF_SHEET');
  if (id) { try { return SpreadsheetApp.openById(id); } catch (e) { /* اتشال أو اتغيّر: ندوّر تاني */ } }
  const it = DriveApp.searchFiles("title = 'دليل الموظفين' and mimeType = 'application/vnd.google-apps.spreadsheet' and trashed = false");
  if (!it.hasNext()) throw new Error('nosheet');
  const f = it.next();
  props.setProperty('STAFF_SHEET', f.getId());
  return SpreadsheetApp.openById(f.getId());
}
function posKey_(s) { return normShop_(s).replace(/^فرع/, ''); }
const ABO_API = 'https://script.google.com/macros/s/AKfycbxUjxuVtROKO7MrxHtmBfzOxsjgwgfvWMVodCHxUdxuFszmgTyWMQFavjt82iJ8U0s/exec';
function aboFetch_(action, data) {
  const r = net_(ABO_API + '?action=' + action + '&data=' + encodeURIComponent(JSON.stringify(data || {})), { muteHttpExceptions: true, followRedirects: true });
  let j = null; try { j = JSON.parse(r.getContentText()); } catch (e) { throw new Error('abo'); }
  if (!j || j.ok !== true) { const e = new Error(String((j && j.error) || 'abo')); e.abo = true; throw e; }
  return j;
}
function aboCreds_() {
  const p = PropertiesService.getScriptProperties();
  if (p.getProperty('ABO_USER') && p.getProperty('ABO_PASS')) return { email: p.getProperty('ABO_USER'), password: p.getProperty('ABO_PASS') };
  const sh = posSS_().getSheetByName('الموظفين');
  if (!sh || sh.getLastRow() < 2) throw new Error('abouser');
  const v = sh.getRange(1, 1, sh.getLastRow(), Math.min(sh.getLastColumn(), 6)).getValues();
  const m = {}; v[0].forEach(function (h, i) { m[String(h).trim()] = i; });
  if (!('الإيميل' in m) || !('كلمة السر' in m) || !('المحلات' in m)) throw new Error('abouser');
  const row = v.slice(1).filter(function (r) {
    const on = !('نشط' in m) || r[m['نشط']] === true || String(r[m['نشط']]).toUpperCase() === 'TRUE';
    return on && String(r[m['المحلات']]).trim() === 'الكل' && String(r[m['الإيميل']]).trim() && String(r[m['كلمة السر']]).trim();
  })[0];
  if (!row) throw new Error('abouser');
  return { email: String(row[m['الإيميل']]).trim(), password: String(row[m['كلمة السر']]).trim() };
}
function aboCall_(action, data) {
  const cache = CacheService.getScriptCache();
  const login = function () { const t = aboFetch_('retDLogin', aboCreds_()).token; cache.put('aboTok', t, 18000); return t; };
  let tok = cache.get('aboTok') || login();
  try { return aboFetch_(action, Object.assign({ token: tok }, data || {})); } catch (e) {
    if (!/انتهت الجلسة/.test(String(e.message))) throw e;
    tok = login();
    return aboFetch_(action, Object.assign({ token: tok }, data || {}));
  }
}
function asstKey_() {
  const c = CacheService.getScriptCache(); let k = c.get('asstKey');
  if (!k) { const sh = posSS_().getSheetByName('_مساعد مدقق'); k = sh ? String(sh.getRange(1, 1).getValue()).trim() : ''; if (k.length >= 32) c.put('asstKey', k, 600); }
  return k.length >= 32 ? k : '';
}
function asstDays_(from, to) {
  const ok = /^\d{4}-\d{2}-\d{2}$/, l = [];
  if (!ok.test(from) || !ok.test(to) || from > to) throw new Error('الفترة غلط');
  for (let t = Date.parse(from + 'T12:00:00Z'); t <= Date.parse(to + 'T12:00:00Z'); t += 864e5) { l.push(new Date(t).toISOString().slice(0, 10)); if (l.length > 93) throw new Error('الفترة طويلة. أقصى حاجة 3 شهور'); }
  return l;
}
function asstAll_(fresh) {
  const c = CacheService.getScriptCache(); let all = fresh ? null : JSON.parse(c.get('asstShops2') || 'null');
  if (!all) {
    const q = req_('post', FS + ':runQuery', { structuredQuery: { from: [{ collectionId: 'shops' }], select: { fields: ['name', 'purchasesName', 'posName'].map(function (f) { return { fieldPath: f }; }) }, limit: 500 } });
    if (q.code !== 200) throw new Error('الورديات مش بترد دلوقتي');
    all = (q.json || []).filter(function (x) { return x.document; }).map(function (x) { const f = fields_(x.document); return { id: x.document.name.split('/').pop(), name: f.name || '', pur: f.purchasesName || '', key: posKey_(f.posName || f.purchasesName || f.name), key2: f.posName ? '' : posKey_(f.name) }; });
    const s = JSON.stringify(all); if (s.length < 95000) c.put('asstShops2', s, 1800);
  }
  return all;
}
let ASST_OWN = null;
function asstOwner_(uid) {
  if (!/^[A-Za-z0-9]{10,128}$/.test(String(uid || ''))) throw new Error('الأكونت مش معروف');
  const ur = req_('get', FS + '/users/' + uid), u = ur.code === 200 ? fields_(ur.json) : {};
  if (['owner', 'manager'].indexOf(u.role) < 0 || u.disabled) throw new Error('الأكونت ده مش أونر ولا مدير فرع، أو موقوف');
  return { uid: String(uid), name: u.name || '', role: u.role, shops: asstLabel_(asstAll_().filter(function (s) { return (u.shopIds || []).indexOf(s.id) >= 0; })) };
}
function asstLabel_(l) { const n = {}; return l.map(function (s) { const b = s.name || s.pur || 'محل'; n[b] = (n[b] || 0) + 1; return { id: s.id, name: n[b] > 1 ? b + ' (' + n[b] + ')' : b, raw: s.name, pur: s.pur }; }); }
function asstOut_(o) { return { uid: o.uid, name: o.name, role: o.role, shops: o.shops.map(function (s) { return { id: s.id, name: s.name, pur: s.pur }; }) }; }
function asstOwners_() {
  const q = req_('post', FS + ':runQuery', { structuredQuery: { from: [{ collectionId: 'users' }], select: { fields: ['name', 'role', 'disabled', 'shopIds'].map(function (f) { return { fieldPath: f }; }) }, where: { fieldFilter: { field: { fieldPath: 'role' }, op: 'IN', value: strArr_(['owner', 'manager']) } }, limit: 1000 } });
  if (q.code !== 200) throw new Error('الورديات مش بترد دلوقتي');
  // محل لسه متضاف ومش في النسخة المحفوظة (نص ساعة): نقرا المحلات من جديد، علشان مديره يظهر على طول
  let all = asstAll_(); const has = {}; all.forEach(function (s) { has[s.id] = 1; });
  if ((q.json || []).some(function (x) { return x.document && (fields_(x.document).shopIds || []).some(function (id) { return !has[id]; }); })) all = asstAll_(true);
  return { owners: (q.json || []).filter(function (x) { return x.document; }).map(function (x) { const u = fields_(x.document); return u.disabled ? null : asstOut_({ uid: x.document.name.split('/').pop(), name: u.name || '', role: u.role, shops: asstLabel_(all.filter(function (s) { return (u.shopIds || []).indexOf(s.id) >= 0; })) }); }).filter(function (o) { return o && o.shops.length; }) };
}
function asstWant_(names) {
  const w = {};
  if (ASST_OWN) ASST_OWN.shops.forEach(function (s) { if (names.indexOf(s.name) >= 0) w[posKey_(s.pur || s.raw)] = s.name; });
  else names.forEach(function (n) { w[posKey_(n)] = n; });
  delete w['']; return w;
}
function asstShops_(names) {
  if (ASST_OWN) return ASST_OWN.shops.filter(function (s) { return names.indexOf(s.name) >= 0; }).map(function (s) { return { branch: s.name, ids: [s.id] }; });
  const all = asstAll_();
  return names.map(function (n) { const k = posKey_(n), l = all.filter(function (s) { return k && (s.key === k || s.key2 === k); }); return l.length ? { branch: n, ids: l.map(function (s) { return s.id; }) } : null; }).filter(Boolean);
}
function asstQ_(list) {
  const out = [];
  for (let i = 0; i < list.length; i += 40) netAll_(list.slice(i, i + 40).map(function (q) { return { url: q.url || FS + ':runQuery', method: 'post', contentType: 'application/json', headers: headers_(), muteHttpExceptions: true, payload: JSON.stringify({ structuredQuery: q.q }) }; })).forEach(function (r) {
    if (r.getResponseCode() !== 200) { console.error('asst ' + r.getContentText().slice(0, 300)); throw new Error('الورديات مش بترد دلوقتي'); }
    out.push((JSON.parse(r.getContentText()) || []).filter(function (x) { return x.document; }).map(function (x) { return Object.assign(fields_(x.document), { _id: x.document.name.split('/').pop(), _name: x.document.name }); }));
  });
  return out;
}
function asstShifts_(d) {
  const days = asstDays_(d.from, d.to), sh = asstShops_(d.names), n = sh.reduce(function (t, s) { return t + s.ids.length; }, 0);
  if (n * days.length > 450) throw new Error('الفترة كبيرة على عدد الفروع ده. لكل الفروع أقصى حاجة حوالي ' + Math.max(1, Math.floor(450 / n)) + ' يوم');
  const qs = [], own = [];
  sh.forEach(function (s) { s.ids.forEach(function (id) { for (let i = 0; i < days.length; i += 30) ['shifts', 'reviews'].forEach(function (col) {
    own.push([s.branch, col]);
    qs.push({ q: { from: [{ collectionId: col }], select: { fields: (col === 'shifts' ? ['no', 'day', 'cashierName', 'registerName', 'status', 'diff', 'openedAtLocal', 'submittedAt', 'closedAt', 'forced', 'handover.drawerTotal', 'handover.side'] : ['sales', 'totals']).map(function (f) { return { fieldPath: f }; }) },
      where: { compositeFilter: { op: 'AND', filters: [eqF_('shopId', id), { fieldFilter: { field: { fieldPath: 'day' }, op: 'IN', value: strArr_(days.slice(i, i + 30)) } }] } } } });
  }); }); });
  const res = asstQ_(qs), rv = {}, rows = [];
  res.forEach(function (l, i) { if (own[i][1] === 'reviews') l.forEach(function (x) { rv[x._id] = x; }); });
  res.forEach(function (l, i) { if (own[i][1] === 'shifts') l.forEach(function (x) { const r = rv[x._id] || {}, t = r.totals || {}, h = x.handover || {}; rows.push({ branch: own[i][0], no: x.no || '', day: x.day || '', cashier: x.cashierName || '', reg: x.registerName || '', open: x.openedAtLocal || '', sent: x.submittedAt || '', closed: x.closedAt || '', status: x.status || '', forced: !!x.forced, diff: x.status === 'closed' && typeof x.diff === 'number' ? x.diff : null, sales: typeof r.sales === 'number' ? r.sales : null, exp: t.expenses == null ? null : t.expenses, inc: t.income == null ? null : t.income, insta: t.insta == null ? null : t.insta, vf: t.vf == null ? null : t.vf, cash: x.handover ? (Number(h.drawerTotal) || 0) + (Number(h.side) || 0) : null }); }); });
  rows.sort(function (a, b) { return a.branch < b.branch ? -1 : a.branch > b.branch ? 1 : a.open < b.open ? -1 : 1; });
  return { rows: rows, linked: sh.map(function (s) { return s.branch; }) };
}
function asstShift_(d) {
  const no = Number(d.no); if (!no) throw new Error('رقم الوردية ناقص');
  const s = asstQ_([{ q: { from: [{ collectionId: 'shifts' }], where: { fieldFilter: { field: { fieldPath: 'no' }, op: 'EQUAL', value: { integerValue: String(no) } } }, limit: 2 } }])[0][0];
  const b = s && asstShops_(d.names).filter(function (x) { return x.ids.indexOf(s.shopId) >= 0; })[0];
  if (!b) throw new Error('مفيش وردية بالرقم ده في الفروع دي');
  const L = { expense: 'مصروف', income: 'إيراد', transfer: 'تحويل من عميل', topup: 'شحن رصيد مكنة', repPay: 'سداد لمندوب', move: 'نقل بين الدرجين', liquidate: 'تسييل / تحويل', withdraw: 'سحب لصاحب المحل', xfer_out: 'فلوس لكاشير تاني', xfer_in: 'فلوس من كاشير تاني' };
  const W = { drawer: 'درج الكاشير', side: 'الدرج الجانبي' };
  const e = asstQ_([{ url: 'https://firestore.googleapis.com/v1/' + s._name + ':runQuery', q: { from: [{ collectionId: 'entries' }], limit: 1000 } }])[0];
  return { branch: b.branch, cashier: s.cashierName || '', day: s.day || '', status: s.status || '', diff: s.status === 'closed' && typeof s.diff === 'number' ? s.diff : null,
    rows: e.map(function (x) { return { at: x.createdAtLocal || x.createdAt || '', type: L[x.type] || x.type || '', what: [x.kindLabel, x.sub, x.reason, x.note, x.toName || x.fromName].filter(Boolean).join(' · '), from: W[x.src || x.from] || WALLET_NAMES_[x.src || x.wallet || x.from] || '', amount: Number(x.amount) || 0, deleted: !!x.deleted, why: x.deleteReason || '' }; }).sort(function (a, b) { return a.at < b.at ? -1 : 1; }) };
}
function asstDay_(v) { if (!v) return ''; const t = new Date(v); return isNaN(t) ? '' : Utilities.formatDate(t, 'Africa/Cairo', 'yyyy-MM-dd'); }
function asstInvoices_(d) {
  asstDays_(d.from, d.to);
  const ss = purSS_(), want = asstWant_(d.names), t = purRows_(ss, 'الفواتير'), ids = {}, one = String(d.no || '').trim(); let last = '';
  const rows = t.rows.map(function (r) { return purObj_(t, r); }).filter(function (x) {
    const day = asstDay_(x.createdAt); if (day > last) last = day;
    x.branch = want[posKey_(x.store)]; x.day = day;
    return x.branch && (one ? x.number === one || x.systemNo === one : day >= d.from && day <= d.to);
  }).slice(-6000);
  rows.forEach(function (x) { ids[x.id] = x; });
  const out = { last: last, rows: rows.map(function (x) { return { branch: x.branch, day: x.day, supplier: x.supplier, number: x.number, sys: x.systemNo, count: x.count, total: x.total, typed: x.typedTotal, status: x.status, done: x.doneAt, balance: x.balance, reject: x.rejectReason, rejects: x.rejectCount, up: x.priceUps, down: x.priceDowns, note: [x.notes, x.totalNote, x.reviewNotes].filter(Boolean).join(' · ') }; }) };
  if (d.items) {
    const l = purRows_(ss, 'أصناف الفواتير'), g = function (r, c) { return c in l.m ? r[l.m[c]] : ''; }, num = function (v) { return v === '' || v == null || isNaN(Number(v)) ? null : Number(v); };
    out.items = l.rows.filter(function (r) { return ids[String(g(r, 'id الفاتورة'))]; }).slice(-20000).map(function (r) { const x = ids[String(g(r, 'id الفاتورة'))]; return { branch: x.branch, day: x.day, supplier: x.supplier, sys: x.systemNo, name: String(g(r, 'اسم الصنف')), barcode: String(g(r, 'الباركود')), isNew: !!g(r, 'صنف جديد'), qty: num(g(r, 'عدد القطع')), price: num(g(r, 'سعر القطعة')), total: num(g(r, 'الإجمالي')), oldPrice: num(g(r, 'سعر الشراء القديم')), oldSale: num(g(r, 'سعر البيع القديم')), sale: num(g(r, 'سعر البيع الجديد')) }; });
    delete out.rows;
  }
  return out;
}
function asstReturns_(d) {
  asstDays_(d.from, d.to);
  const want = asstWant_(d.names);
  const j = aboCall_('retDList', { from: d.from, to: d.to, withLines: !!d.items }), rows = [], items = [];
  (j.list || []).forEach(function (x) {
    const b = want[posKey_(x.store)]; if (!b) return; const day = asstDay_(x.at);
    rows.push({ branch: b, day: day, no: x.no, type: x.type, items: x.items, qty: x.qty, sub: x.sub, rate: x.rateVal, total: x.total, status: x.wh, okAt: x.whAt, wh: x.posId, br: x.brNo, note: x.note });
    (x.lines || []).forEach(function (l) { items.push({ branch: b, day: day, no: x.no, type: x.type, name: l.name, barcode: l.barcode, qty: l.qty, price: l.price, total: l.total }); });
  });
  return d.items ? { items: items } : { rows: rows };
}
function asst_(d) {
  try {
    const k = asstKey_(); if (!k || String(d.key || '') !== k) return { ok: false, error: 'asstkey' };
    d.names = (Array.isArray(d.names) ? d.names : []).map(String).filter(Boolean).slice(0, 100); d.from = String(d.from || ''); d.to = String(d.to || '');
    ASST_OWN = null;
    if (d.kind === 'who') return Object.assign({ ok: true }, asstOut_(asstOwner_(uidOf_(d.idToken))));
    if (d.kind === 'owners') return Object.assign({ ok: true }, asstOwners_());
    if (d.uid !== undefined) { ASST_OWN = asstOwner_(d.uid); if (d.kind === 'mine') return Object.assign({ ok: true }, asstOut_(ASST_OWN)); }
    const F = { shifts: asstShifts_, shift: asstShift_, invoices: asstInvoices_, returns: asstReturns_, pcts: function () { const j = aboCall_('colInit', {}), w = {}, want = asstWant_(d.names); Object.keys(j.pcts || {}).forEach(function (s) { const n = want[posKey_(s)]; if (n) w[n] = Number(j.pcts[s]) || null; }); return { pcts: w, def: Number(j.def) || 90 }; } };
    if (!Object.prototype.hasOwnProperty.call(F, d.kind)) return { ok: false, error: 'kind' };
    return Object.assign({ ok: true }, F[d.kind](d));
  } catch (e) { const m = String(e.message || e); console.error('asst ' + d.kind + ': ' + m); return { ok: false, error: m === 'nosheet' ? 'شيت الفواتير مش متشارك مع سيرفر الورديات' : /^[\u0600-\u06FF]/.test(m) ? m : 'البيانات مش متاحة دلوقتي' }; }
}
function headers_() {
  return { Authorization: 'Bearer ' + ScriptApp.getOAuthToken(), 'X-Goog-User-Project': PROJECT };
}
function req_(method, url, payload) {
  const opt = { method: method, headers: headers_(), muteHttpExceptions: true };
  if (payload !== undefined) { opt.contentType = 'application/json'; opt.payload = JSON.stringify(payload); }
  const r = net_(url, opt);
  const text = r.getContentText();
  let j = null; try { j = JSON.parse(text); } catch (e) { j = null; }
  return { code: r.getResponseCode(), json: j, text: text };
}
function fields_(d) {
  const out = {};
  const f = (d && d.fields) || {};
  Object.keys(f).forEach(function (k) { out[k] = val_(f[k]); });
  return out;
}
function val_(v) {
  if (!v) return null;
  if ('stringValue' in v) return v.stringValue;
  if ('integerValue' in v) return Number(v.integerValue);
  if ('doubleValue' in v) return v.doubleValue;
  if ('booleanValue' in v) return v.booleanValue;
  if ('timestampValue' in v) return v.timestampValue;
  if ('nullValue' in v) return null;
  if ('arrayValue' in v) return ((v.arrayValue && v.arrayValue.values) || []).map(val_);
  if ('mapValue' in v) return fields_(v.mapValue);
  return null;
}
