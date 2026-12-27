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
