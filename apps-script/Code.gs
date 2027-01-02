/**
 * مدقق · الورديات — السكريبت المجاني (Google Apps Script)
 *
 * بيعمل حاجتين:
 *  ١. الإشعارات: كل دقيقة بيشوف الإشعارات اللي التطبيق ساب طلبها في "outbox"
 *     ويبعتها للموبايلات والكمبيوترات اللي فعّلت الإشعارات (Firebase Cloud Messaging).
 *  ٢. الصور: بينقل صور الورديات من Firebase لـ Google Drive (15 جيجا مجانًا)،
 *     وبيمسح الصور اللي عدّى عليها أكتر من شهرين.
 *
 * التشغيل لأول مرة: اختار الدالة setup من فوق ودوس Run.
 * لازم الحساب اللي بيشغّل السكريبت يكون صاحب مشروع Firebase (pos-assist@modaqqeq.com، Editor على مشروع Firebase وفولدر الصور).
 */

const PROJECT = 'modaqqeq-shifts';
const FS = 'https://firestore.googleapis.com/v1/projects/' + PROJECT + '/databases/(default)/documents';
const KEEP_DAYS = 60; // الصور بتتمسح بعد كده
// مين يوصله إيه — كل واحد يقدر يغيّر اختياره من الجرس جوّه التطبيق (نفس الجدول في src/notifyPrefs.js)
const PREF_OF = { handover: 'handover', reopen_done: 'handover', dispute: 'request', recv_gap: 'gap', ack: 'request', msg: 'msg', close_report: 'close', sms_claim: 'wallet', sms_big: 'wallet', sms_refused: 'wallet', sms_owner: 'wallet', early_close: 'early', expense: 'expense' };
const DEFAULTS = {
  accountant: { handover: true, request: true, gap: true, msg: true, close: false },
  reviewer: { handover: true, request: true, gap: true, msg: true, close: false },
  owner: { close: true, wallet: true, early: true, expense: true },
  manager: { close: true, wallet: true, early: true, expense: true },
  admin: { gap: true },
  support: {},
};
function wants_(u, key) {
  const p = u.notifyPrefs || {};
  if (key in p) return !!p[key];
  return !!(DEFAULTS[u.role] || {})[key];
}

// ───────── التجهيز (مرة واحدة) ─────────
function setup() {
  const props = PropertiesService.getScriptProperties();
  let folderId = props.getProperty('FOLDER');
  if (!folderId) {
    folderId = DriveApp.createFolder('صور مدقق - الورديات').getId();
    props.setProperty('FOLDER', folderId);
  }
  ScriptApp.getProjectTriggers().forEach(function (t) { ScriptApp.deleteTrigger(t); });
  ScriptApp.newTrigger('tick').timeBased().everyMinutes(1).create();
  ScriptApp.newTrigger('cleanup').timeBased().everyDays(1).atHour(4).create();
  ScriptApp.newTrigger('selfUpdate').timeBased().everyMinutes(10).create();

  // نتأكد إن السكريبت قادر يقرا قاعدة البيانات ويبعت إشعارات
  const r1 = req_('get', FS + '/users?pageSize=1');
  if (r1.code !== 200) throw new Error('مش قادر يقرا Firebase (' + r1.code + '): ' + r1.text.slice(0, 300));
  const r2 = req_('post', 'https://fcm.googleapis.com/v1/projects/' + PROJECT + '/messages:send',
    { validate_only: true, message: { token: 'test-token', data: { t: '1' } } });
  if (r2.code === 403) throw new Error('خدمة الإشعارات مقفولة في المشروع: ' + r2.text.slice(0, 300));
  Logger.log('✅ تمام! كل حاجة شغالة. فولدر الصور: https://drive.google.com/drive/folders/' + folderId);
}

// ───────── كل دقيقة ─────────
function tick() {
  const now = new Date();
  const h = Number(Utilities.formatDate(now, 'Africa/Cairo', 'H'));
  // بالليل (من 3 لـ 7 الصبح) كل 5 دقايق بس علشان نوفّر من الحد اليومي
  if (h >= 3 && h < 7 && now.getMinutes() % 5 !== 0) return;
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(1000)) return;
  try {
    // الأول: مابيصرفش من حد الطلبات، فبيشتغل حتى لو الحد خلصان (الإشعارات ساعتها بتقف بخطأ)
    try { sharePhotosOnce_(); } catch (e) { console.log('sharePhotos: ' + e); }
    try { if (now.getMinutes() % 10 === 0) shortageReveal_(now); } catch (e) { console.log('shortageReveal: ' + e); }
    try { if (now.getMinutes() % 10 === 5) watchPhones_(now); } catch (e) { console.log('watchPhones: ' + e); }
    sendNotifications_();
    movePhotos_(now.getTime() + 25000);
  } finally { lock.releaseLock(); }
}

// الكاشير أقرّ بالعجز وعدّى 24 ساعة: إشعار إن النتيجة ظهرت (من غير الرقم). كل 10 دقايق.
function shortageReveal_(now) {
  const props = PropertiesService.getScriptProperties();
  const DAY = 24 * 3600 * 1000;
  const to = now.getTime() - DAY;
  const from = Math.max(Number(props.getProperty('ACK_LAST') || to - 600000), to - DAY); // لو السكريبت وقف شوية بيعوّض لحد يوم
  const f = function (op, ms) { return { fieldFilter: { field: { fieldPath: 'shortageAckAt' }, op: op, value: { timestampValue: new Date(ms).toISOString() } } }; };
  const r = req_('post', FS + ':runQuery', { structuredQuery: { from: [{ collectionId: 'shifts' }],
    where: { compositeFilter: { op: 'AND', filters: [f('GREATER_THAN', from), f('LESS_THAN_OR_EQUAL', to)] } } } });
  if (r.code !== 200) throw new Error(r.code + ' ' + r.text.slice(0, 200));
  (r.json || []).forEach(function (x) {
    if (!x.document) return;
    const s = fields_(x.document);
    if (s.status !== 'closed' || s.shortageState !== 'acked' || !s.cashierUid) return;
    const sv = function (v) { return { stringValue: String(v || '') }; };
    req_('post', FS + '/outbox', { fields: { type: sv('close'), to: sv('cashier'), toUid: sv(s.cashierUid), shopId: sv(s.shopId), shiftId: sv(x.document.name.split('/').pop()),
      title: sv('نتيجة ورديتك ظهرت'), body: sv('عدّى 24 ساعة على إقرارك بالعجز · افتح التطبيق وشوف النتيجة، ولو عندك سؤال كلّم المحاسب'), byUid: sv('server'), atMs: { integerValue: String(now.getTime()) } } });
  });
  props.setProperty('ACK_LAST', String(to));
}

// ───────── الإشعارات ─────────
function sendNotifications_() {
  const list = req_('get', FS + '/outbox?pageSize=40');
  const docs = (list.json && list.json.documents) || [];
  if (!docs.length) return;
  console.log('outbox: ' + docs.length);
  const staffCache = {};
  adminsCache_ = null;
  let topAdmins = null;
  const messages = [];
  const owners = []; // token doc name for each message (to delete dead ones)
  docs.forEach(function (d) {
    const ev = fields_(d);
    let uids = [];
    if ((ev.to === 'cashier' || ev.to === 'user') && ev.toUid) uids = [ev.toUid];
    else if (ev.to === 'shopCashiers' && ev.shopId) uids = runUsers_({ fieldFilter: { field: { fieldPath: 'shopIds' }, op: 'ARRAY_CONTAINS', value: { stringValue: ev.shopId } } })
      .filter(function (u) { return u.role === 'cashier' && !u.disabled; }).map(function (u) { return u.id; });
    else if (ev.to === 'staff' && ev.shopId) {
      if (!staffCache[ev.shopId]) staffCache[ev.shopId] = staffOf_(ev.shopId);
      const key = PREF_OF[ev.type] || 'handover';
      // تحويل على محفظة شخصية: من الأونرز والمديرين يوصل لصاحبها بس
      const h = ev.holder && ev.holder !== 'shop' ? ev.holder : '';
      let people = staffCache[ev.shopId];
      // فرق الاستلام: الإدارة بيوصلها من كل الفروع، حتى اللي مش مختار «كل الفروع»
      if (ev.type === 'recv_gap') {
        if (!topAdmins) topAdmins = runUsers_({ fieldFilter: { field: { fieldPath: 'role' }, op: 'EQUAL', value: { stringValue: 'admin' } } }).filter(function (u) { return !u.disabled; });
        people = people.concat(topAdmins.filter(function (a) { return !people.some(function (p) { return p.id === a.id; }); }));
      }
      uids = people.filter(function (u) { return wants_(u, key) && !(h && (u.role === 'owner' || u.role === 'manager') && u.id !== h); }).map(function (u) { return u.id; });
    }
    uids = uids.filter(function (u) { return u && u !== ev.byUid; });
    console.log('event ' + ev.type + ' → ' + ev.to + ' · ' + uids.length + ' people');
    const go = ev.type === 'close' ? 'view' : ev.type === 'reopen' || (ev.type === 'msg' && ev.to === 'cashier') ? 'attn' : '';
    // طلب قفل بدري: كل واحد بيوصله زرار «موافق» برابط خاص بيه (علشان يتسجل مين اللي سمح)
    const allowUrl = function (uid) {
      return ev.type === 'early_close' && ev.shiftId ? ScriptApp.getService().getUrl() + '?a=allow&s=' + encodeURIComponent(ev.shiftId) + '&u=' + encodeURIComponent(uid) + '&t=' + actToken_('allow:' + ev.shiftId + ':' + uid) : '';
    };
    tokensOf_(uids).forEach(function (t) {
      const actUrl = ev.type === 'early_close' ? allowUrl(t.uid) : String(ev.actUrl || '');
      messages.push({
        message: {
          token: t.token,
          data: { title: String(ev.title || 'مدقق'), body: String(ev.body || ''), tag: (ev.shiftId || '') + ':' + (ev.type || '') + ':' + (ev.atMs || ''), shiftId: String(ev.shiftId || ''), shopId: String(ev.shopId || ''), type: String(ev.type || ''), go: go || String(ev.go || ''), actUrl: actUrl, alarm: ['handover', 'reopen_done', 'dispute', 'recv_gap', 'early_close'].indexOf(ev.type) >= 0 ? '1' : '0' },
          webpush: { headers: { Urgency: 'high', TTL: '86400' } },
          android: { priority: 'HIGH', ttl: '86400s' }, // موبايلات Owners: يوصل فورًا حتى لو الموبايل نايم
        },
      });
      owners.push(t.name);
    });
  });
  console.log('devices: ' + messages.length);
  // نبعت كله مرة واحدة
  const url = 'https://fcm.googleapis.com/v1/projects/' + PROJECT + '/messages:send';
  const auth = headers_();
  for (let i = 0; i < messages.length; i += 50) {
    const chunk = messages.slice(i, i + 50);
    const res = UrlFetchApp.fetchAll(chunk.map(function (m) {
      return { url: url, method: 'post', contentType: 'application/json', payload: JSON.stringify(m), headers: auth, muteHttpExceptions: true };
    }));
    res.forEach(function (r, k) {
      const code = r.getResponseCode();
      console.log('send → ' + code + ' ' + r.getContentText().slice(0, 300));
      if (code === 404 || /UNREGISTERED|not a valid FCM registration token/.test(r.getContentText())) {
        req_('delete', 'https://firestore.googleapis.com/v1/' + owners[i + k]); // الجهاز ده لغى الإشعارات
      }
    });
  }
  docs.forEach(function (d) { req_('delete', 'https://firestore.googleapis.com/v1/' + d.name); });
}

// كل الموظفين المسؤولين عن الفرع + الإدارة والدعم اللي اختاروا «كل الفروع»
let adminsCache_ = null;
function staffOf_(shopId) {
  const users = runUsers_({ fieldFilter: { field: { fieldPath: 'shopIds' }, op: 'ARRAY_CONTAINS', value: { stringValue: shopId } } });
  if (!adminsCache_) adminsCache_ = runUsers_({ fieldFilter: { field: { fieldPath: 'role' }, op: 'IN', value: { arrayValue: { values: [{ stringValue: 'admin' }, { stringValue: 'support' }] } } } })
    .filter(function (u) { return u.notifyPrefs && u.notifyPrefs.scope === 'all'; });
  const seen = {};
  return users.concat(adminsCache_).filter(function (u) {
    if (seen[u.id] || u.disabled || u.role === 'cashier') return false;
    seen[u.id] = true; return true;
  });
}
function runUsers_(where) {
  const r = req_('post', FS + ':runQuery', { structuredQuery: { from: [{ collectionId: 'users' }], where: where } });
  return (r.json || []).filter(function (x) { return x.document; }).map(function (x) {
    const u = fields_(x.document); u.id = x.document.name.split('/').pop(); return u;
  });
}

function tokensOf_(uids) {
  const out = [];
  for (let i = 0; i < uids.length; i += 30) {
    const part = uids.slice(i, i + 30);
    if (!part.length) continue;
    const r = req_('post', FS + ':runQuery', { structuredQuery: {
      from: [{ collectionId: 'pushTokens' }],
      where: { fieldFilter: { field: { fieldPath: 'uid' }, op: 'IN', value: { arrayValue: { values: part.map(function (u) { return { stringValue: u }; }) } } } },
    } });
    (r.json || []).forEach(function (x) { if (x.document) { const t = fields_(x.document); if (t.token && t.device !== READER_) out.push({ token: t.token, name: x.document.name, uid: t.uid || '' }); } });
  }
  return out;
}

// تجربة يدوية: بتبعت إشعار تجربة لكل الأجهزة اللي فعّلت الإشعارات
function testPush() {
  const r = req_('get', FS + '/pushTokens?pageSize=50');
  const docs = (r.json && r.json.documents) || [];
  console.log('devices: ' + docs.length);
  docs.forEach(function (d) {
    const t = fields_(d);
    const res = req_('post', 'https://fcm.googleapis.com/v1/projects/' + PROJECT + '/messages:send', { message: {
      token: t.token, data: { title: 'تجربة إشعار من مدقق 🔔', body: 'لو شايف الرسالة دي يبقى الإشعارات شغالة', tag: 'test-' + Date.now() },
      webpush: { headers: { Urgency: 'high', TTL: '600' } } } });
    console.log((t.device || '') + ' ' + (t.uid || '') + ' → ' + res.code + ' ' + res.text.slice(0, 300));
  });
}

// ───────── موبايل بيستقبل تحويلات وسكت ─────────
// كل موبايل بيقرا محافظ بيسيب «أنا شغال» كل شوية: موبايل الأونر/المدير في pushTokens/{uid}_reader (من غير ما يكلّم السكريبت)،
// وموبايل المحل في shopPhones عن طريق alive. كل 10 دقايق: اللي بقاله 20 دقيقة ساكت بنصحّيه بإشعار صامت (يبعت المتأخر ويرد)،
// ولو عدّى نص ساعة وبرضه ماردّش بعد ما صحّيناه: إشعار لصاحب المحل بس، مرة واحدة لكل سكتة.
const READER_ = 'owners-reader';
function watchPhones_(now) {
  const h = Number(Utilities.formatDate(now, 'Africa/Cairo', 'H'));
  if (h >= 2 && h < 8) return; // المحلات قافلة
  const t = now.getTime(), MIN = 60 * 1000;
  const find = function (from, where) {
    const r = req_('post', FS + ':runQuery', { structuredQuery: { from: [{ collectionId: from }], where: { fieldFilter: where }, limit: 300 } });
    return (r.json || []).filter(function (x) { return x.document; }).map(function (x) { const f = fields_(x.document); f.id = x.document.name.split('/').pop(); return f; });
  };
  const since = t - 3 * 24 * 60 * MIN; // ساكت من أكتر من 3 أيام: مبقاش موبايل شغال
  const phones = find('pushTokens', { field: { fieldPath: 'device' }, op: 'EQUAL', value: { stringValue: READER_ } })
    .map(function (x) { return { id: x.id, uid: x.uid, token: x.token, at: Number(x.atMs || 0) }; })
    .concat(find('shopPhones', { field: { fieldPath: 'aliveMs' }, op: 'GREATER_THAN', value: { integerValue: String(since) } })
      .map(function (x) { return { id: x.id, shopId: x.shopId, shopToken: x.shopToken, token: x.fcm, at: Number(x.aliveMs || 0) }; }))
    .filter(function (x) { return x.at > since; });
  const props = PropertiesService.getScriptProperties();
  let old = {}; try { old = JSON.parse(props.getProperty('PHONE_WATCH') || '{}') || {}; } catch (e) { old = {}; }
  const st = {}, wake = [];
  phones.forEach(function (x) {
    if (t - x.at < 20 * MIN) return; // شغال
    const o = old[x.id] && old[x.id].at === x.at ? old[x.id] : { at: x.at, wake: t, said: 0 };
    st[x.id] = o;
    if (x.token) wake.push(x);
    if (!o.said && t - x.at >= 30 * MIN && t - o.wake >= 9 * MIN) { phoneSilent_(x, t); o.said = 1; }
  });
  props.setProperty('PHONE_WATCH', JSON.stringify(st));
  if (!wake.length) return;
  const auth = headers_();
  UrlFetchApp.fetchAll(wake.map(function (x) {
    return { url: 'https://fcm.googleapis.com/v1/projects/' + PROJECT + '/messages:send', method: 'post', contentType: 'application/json', headers: auth, muteHttpExceptions: true,
      payload: JSON.stringify({ message: { token: x.token, data: { type: 'wake' }, android: { priority: 'HIGH', ttl: '600s', collapse_key: 'wake' } } }) };
  }));
}
function phoneSilent_(x, t) {
  let ids = [], who = 'موبايل المحل', fallback = '';
  if (x.shopId) {
    const dr = req_('get', FS + '/shopDevices/' + x.shopId);
    if (dr.code !== 200 || fields_(dr.json).token !== x.shopToken) return; // اتفك ربطه
    ids = [x.shopId];
  } else {
    const r = req_('post', FS + ':runQuery', { structuredQuery: { from: [{ collectionId: 'smsKeys' }], where: eqF_('holder', x.uid) } });
    (r.json || []).forEach(function (q) { if (q.document) { const k = fields_(q.document); [k.shopId].concat(k.shopIds || []).forEach(function (id) { if (id && ids.indexOf(id) < 0) ids.push(id); }); } });
    const ur = req_('get', FS + '/users/' + x.uid);
    const u = ur.code === 200 ? fields_(ur.json) : {};
    if (u.disabled) return;
    who = 'موبايل ' + (u.name || 'المدير'); fallback = x.uid;
  }
  // كل صاحب محل مرة واحدة، بأسماء الفروع بتاعته هو بس. الإدارة والدعم لأ.
  const to = {};
  ids.forEach(function (id) {
    const name = (getShop_(id) || {}).name || '';
    let owners = runUsers_({ fieldFilter: { field: { fieldPath: 'shopIds' }, op: 'ARRAY_CONTAINS', value: { stringValue: id } } })
      .filter(function (u) { return u.role === 'owner' && !u.disabled; }).map(function (u) { return u.id; });
    if (!owners.length && fallback) owners = [fallback]; // المحل مالوش أونر متسجّل
    owners.forEach(function (o) { (to[o] = to[o] || { shopId: id, names: [] }).names.push(name); });
  });
  Object.keys(to).forEach(function (uid) {
    req_('post', FS + '/outbox', { fields: toFields_({ type: 'phone_silent', to: 'user', toUid: uid, shopId: to[uid].shopId, shiftId: '', byUid: '', atMs: t,
      title: '📵 ' + who + ' مش بيبعت التحويلات', body: to[uid].names.filter(String).join('، ') + ' · آخر إشارة منه الساعة ' + hmLate_(x.at, t) + ' · اتأكد إنه مفتوح وعليه نت، وافتح عليه «مدقق Owners»' }) });
  });
}
// موبايل المحل (من غير أكونت): «أنا شغال» وعنوان الإشعارات بتاعه
function alive_(b) {
  const id = String(b.deviceId || '');
  if (!/^p\w{6,20}$/.test(id)) return { ok: false, error: 'unpaired' };
  const pr = req_('get', FS + '/shopPhones/' + id);
  const p = pr.code === 200 ? fields_(pr.json) : null;
  if (!p || !p.token || p.token !== String(b.token || '')) return { ok: false, error: 'unpaired' };
  const r = req_('patch', FS + '/shopPhones/' + id + '?updateMask.fieldPaths=aliveMs&updateMask.fieldPaths=fcm', { fields: toFields_({ aliveMs: Date.now(), fcm: String(b.fcm || '').slice(0, 400) }) });
  return r.code === 200 ? { ok: true } : { ok: false, error: 'save' };
}

// ───────── الصور → Google Drive ─────────
function movePhotos_(deadline) {
  const list = req_('get', FS + '/photoQueue?pageSize=20');
  const docs = (list.json && list.json.documents) || [];
  if (!docs.length) return;
  const root = DriveApp.getFolderById(PropertiesService.getScriptProperties().getProperty('FOLDER'));
  docs.forEach(function (q) {
    if (Date.now() > deadline) return; // الباقي في الدقيقة الجاية
    const path = fields_(q).path || '';
    if (!/^shifts\/[^/]+\/photos\/[^/]+$/.test(path)) { req_('delete', 'https://firestore.googleapis.com/v1/' + q.name); return; }
    const r = req_('get', FS + '/' + path);
    if (r.code === 200) {
      const p = fields_(r.json);
      if (p.data && String(p.data).indexOf('data:') === 0 && !p.driveId) {
        const m = String(p.data).match(/^data:([^;]+);base64,(.*)$/);
        if (m) {
          const month = Utilities.formatDate(new Date(), 'Africa/Cairo', 'yyyy-MM');
          const folder = subFolder_(root, month);
          const parts = path.split('/');
          const file = folder.createFile(Utilities.newBlob(Utilities.base64Decode(m[2]), m[1], parts[1] + '_' + parts[3] + '.jpg'));
          file.setDescription(path);
          // نشيل الصورة من Firebase ونسيب مكانها رقم الملف في Drive
          req_('patch', FS + '/' + path + '?updateMask.fieldPaths=data&updateMask.fieldPaths=driveId&updateMask.fieldPaths=driveMonth',
            { fields: { driveId: { stringValue: file.getId() }, driveMonth: { stringValue: month } } });
        }
      }
    }
    req_('delete', 'https://firestore.googleapis.com/v1/' + q.name);
  });
}

function subFolder_(root, name) {
  const it = root.getFoldersByName(name);
  if (it.hasNext()) return it.next();
  const f = root.createFolder(name);
  shareLink_(f);
  return f;
}

// ───────── عرض الصور من Drive على طول ─────────
// فولدر الصور بيبقى «أي حد معاه اللينك يشوف» (اللينك رقم طويل محدش يقدر يخمّنه، ومش ظاهر غير جوه الوردية)،
// فالتطبيق بيجيب الصورة من Drive مباشرة من غير ما يكلّم السكريبت = مابتصرفش من حد جوجل اليومي، وبتفتح أسرع.
// لو جوجل رفض التشيير (إعدادات الحساب) مفيش مشكلة: التطبيق بيرجع يجيبها من السكريبت زي الأول.
function shareLink_(folder) {
  try { folder.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW); return true; }
  catch (e) { console.log('تشيير فولدر الصور اترفض: ' + e); return false; }
}
function sharePhotosOnce_() {
  const props = PropertiesService.getScriptProperties();
  // بنراجع مرة في اليوم: لو التشيير اتشال أو اترفض قبل كده نعمله تاني
  const day = Utilities.formatDate(new Date(), 'Africa/Cairo', 'yyyy-MM-dd');
  if (props.getProperty('PHOTOS_SHARE_DAY') === day) return;
  props.setProperty('PHOTOS_SHARE_DAY', day);
  const root = DriveApp.getFolderById(props.getProperty('FOLDER'));
  const open = function (f) { try { return f.getSharingAccess() === DriveApp.Access.ANYONE_WITH_LINK || shareLink_(f); } catch (e) { return shareLink_(f); } };
  let ok = open(root);
  const it = root.getFolders();
  while (it.hasNext()) ok = open(it.next()) && ok;
  props.setProperty('PHOTOS_SHARED', ok ? '1' : '0');
}

// كل يوم الساعة 4 الصبح: نمسح فولدرات الشهور القديمة
function cleanup() {
  const root = DriveApp.getFolderById(PropertiesService.getScriptProperties().getProperty('FOLDER'));
  const it = root.getFolders();
  const limit = Date.now() - KEEP_DAYS * 24 * 3600 * 1000;
  while (it.hasNext()) {
    const f = it.next();
    const m = f.getName().match(/^(\d{4})-(\d{2})$/);
    if (!m) continue;
    const monthEnd = new Date(Number(m[1]), Number(m[2]), 1).getTime(); // أول الشهر اللي بعده
    if (monthEnd < limit) f.setTrashed(true);
  }
  // تحويلات البنك اللي محدش أكدها من ٣ أيام: تتشال من قدام الكاشير
  const q = req_('post', FS + ':runQuery', { structuredQuery: { from: [{ collectionId: 'walletIn' }], where: { fieldFilter: { field: { fieldPath: 'status' }, op: 'EQUAL', value: { stringValue: 'new' } } }, limit: 300 } });
  (q.json || []).forEach(function (x) {
    if (!x.document) return;
    if ((fields_(x.document).atMs || 0) < Date.now() - 3 * 24 * 3600 * 1000) req_('patch', 'https://firestore.googleapis.com/v1/' + x.document.name + '?updateMask.fieldPaths=status', { fields: { status: { stringValue: 'expired' } } });
  });
}

// ───────── عرض صورة من Drive جوّه التطبيق ─────────
// التطبيق بيبعت مفتاح دخول الشخص؛ بنقرا بيانات الصورة بصلاحياته هو،
// فلو قواعد Firebase مش سامحاله يشوف الوردية دي، مش هياخد الصورة.
function doPost(e) {
  try {
    if (e.parameter && e.parameter.k) return json_(sms_(e.parameter.k, smsText_(e), e.parameter.at));
    if (e.parameter && e.parameter.a === 'personal') return json_(personalFromNote_(e.parameter.g, e.parameter.t));
    const body = JSON.parse(e.postData.contents);
    if (body.action === 'img') return json_(getImg_(body));
    if (body.action === 'allowEarly') return json_(allowEarly_(body.shiftId, uidOf_(body.idToken)));
    if (body.action === 'mykeys') return json_(myKeys_(body.idToken));
    if (body.action === 'pair') return json_(pair_(body.code));
    if (body.action === 'shopkeys') return json_(shopKeys_(body.shopId, body.token, body.deviceId));
    if (body.action === 'alive') return json_(alive_(body));
    if (body.action === 'linkShops') return json_(linkShops_(body));
    if (body.action === 'linkStart') return json_(linkStart_(body));
    if (body.action === 'linkShown') return json_(linkShown_(body));
    if (body.action === 'linkDone') return json_(linkDone_(body));
    if (body.action === 'linkKeys') return json_(linkKeys_(body));
    if (body.action === 'purchases') return json_(purchases_(body));
    if (body.action === 'purchase') return json_(purchase_(body));
    if (body.action === 'pimage') return json_(purImage_(body));
    if (body.action === 'pstores') return json_(purStores_(body));
    if (body.action === 'posShops') return json_(posShops_(body));
    if (body.action === 'posFind') return json_(posFind_(body));
    if (body.action === 'posLink') return json_(posLink_(body));
    if (body.action === 'posPick') return json_(posPick_(body));
    if (body.action === 'posSheet') return json_(posSheet_(body));
    if (body.action === 'posRemoved') return json_(posRemoved_(body));
    if (body.action === 'aboCol') return json_(aboCol_(body));
    if (body.action === 'finPos') return json_(finPos_(body));
    if (body.action === 'finPrices') return json_(finPrices_(body));
    if (body.action === 'delivDue') return json_(delivDue_(body));
    if (body.action === 'asst') return json_(asst_(body));
    if (body.action === 'asstOn') return json_(asstOn_(body.uid));
    if (body.action === 'wsum') return json_(wsum_(body));
    return json_({ ok: false, error: 'unknown action' });
  } catch (err) { return json_({ ok: false, error: String(err) }); }
}
function doGet(e) {
  if (e && e.parameter && e.parameter.a === 'personal') return json_(personalFromNote_(e.parameter.g, e.parameter.t));
  if (e && e.parameter && e.parameter.a === 'allow') return json_(e.parameter.t === actToken_('allow:' + e.parameter.s + ':' + e.parameter.u) ? allowEarly_(e.parameter.s, e.parameter.u) : { ok: false, error: 'bad token' });
  if (e && e.parameter && e.parameter.k && e.parameter.t) return json_(sms_(e.parameter.k, e.parameter.t, e.parameter.at));
  return json_({ ok: true, app: 'modaqqeq-shifts', asst: 1, photosShared: PropertiesService.getScriptProperties().getProperty('PHOTOS_SHARED') === '1' });
}

// ───────── رسايل البنك من موبايل صاحب المحل ─────────
// تطبيق MacroDroid على الموبايل بيبعت نص الرسالة على الرابط بتاع المحفظة (?k=المفتاح).
// بنسجّلها في walletIn والكاشير بيأكد إن التحويل ده بتاع عميله.
function smsText_(e) {
  if (e.parameter.t) return String(e.parameter.t);
  const raw = (e.postData && e.postData.contents) || '';
  try { const j = JSON.parse(raw); if (j && typeof j === 'object') return String(j.text || j.message || j.sms || j.body || ''); } catch (err) { /* نص عادي */ }
  return String(raw);
}
// نفس الطريقة اللي في src/smsFormat.js بالظبط — لو اتغيرت هنا تتغير هناك
function normSms_(text) {
  return String(text || '').replace(/\s+/g, ' ').trim()
    .replace(/[٠-٩]/g, function (d) { return String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)); }).replace(/٫/g, '.').replace(/٬/g, ',');
}
function esc_(s) { return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }
// dir: 'in' فلوس دخلت الحساب، 'out' فلوس طلعت منه. balance: الرصيد اللي في الرسالة لو موجود.
const IN_RE_ = /استقبلت|استلمت|[اإأ]ستلام|[اإأ]يداع|received|credited/i;
const OUT_RE_ = /تم تحويل|تم سحب|تم دفع|تم شراء|حولت|سحبت|دفعت|sent|transferred to|debited|withdraw/i;
function smsDir_(t) { if (IN_RE_.test(t)) return 'in'; if (OUT_RE_.test(t)) return 'out'; return null; }
function smsBalance_(t) {
  const m = t.match(/رصيد[^\d]{0,40}?([\d,]*\d(?:\.\d+)?)/) || t.match(/balance(?: is)?\s*:?\s*(?:EGP|LE)?\s*([\d,]+(?:\.\d+)?)/i);
  return m ? Number(m[1].replace(/,/g, '')) : null;
}
function parseSms_(text) {
  const t = normSms_(text);
  const dir = smsDir_(t);
  if (!dir) return null;
  const am = t.match(/مبلغ\s*:?\s*([\d,]+(?:\.\d+)?)/) || t.match(/([\d,]+(?:\.\d+)?)\s*(?:جم|جنيه|ج\.م|EGP|LE)/i) || t.match(/(?:EGP|LE)\s*([\d,]+(?:\.\d+)?)/i);
  if (!am) return null;
  const amount = Number(am[1].replace(/,/g, ''));
  if (!(amount > 0)) return null;
  const by = t.match(/باسم\s+(.+?)\s*(?:[،,.;]|\s(?:رصيد|رقم|يوم|في)(?:\s|$))/);
  const nm = by || t.match(/(?:^|\s)(?:من|إلى|الى|لـ?)\s+(?!رقم)(.+?)\s*(?:\s(?:يوم|في|بتاريخ|رقم|برقم)(?:\s|$)|[،,])/);
  const ph = t.match(/(?:^|\D)(\+?2?01\d{9})(?!\d)/);
  const dt = t.match(/(?:^|[^\d])(\d{1,2}[\/-]\d{1,2}[\/-]\d{2,4})(?![\d])/);
  const tm = t.match(/(\d{1,2}:\d{2})/);
  const rf = t.match(/(?:رقم المعاملة|رقم العملية|الرقم المرجعي|المرجع|Ref(?:erence)?(?: No)?\.?|Transaction ID)\s*:?\s*([A-Za-z0-9]{4,})/i);
  const ipa = t.match(/([A-Za-z0-9._-]+@[A-Za-z0-9]+)/);
  const name = nm ? nm[1].trim() : ipa ? ipa[1] : ''; // إشعار انستاباي: العنوان بدل الاسم
  const ch = t.match(/مصاريف(?:\s*الخدمة)?\s*:?\s*([\d,]+(?:\.\d+)?)/);
  return { dir: dir, amount: amount, charge: ch ? Number(ch[1].replace(/,/g, '')) : 0, balance: smsBalance_(t), fromName: /^\+?\d+$/.test(name) ? '' : name.slice(0, 80), fromPhone: ph ? ph[1] : '', smsDate: dt ? dt[1] : '', smsTime: tm ? tm[1] : '', ref: rf ? rf[1] : '', text: t.slice(0, 400) };
}
// صيغة اتعلّمت من التطبيق (الإعداد ← رسايل البنك ← علّم السيستم رسالة جديدة)
function applyFormat_(f, text) {
  const t = normSms_(text);
  if (!f || !f.key || t.indexOf(normSms_(f.key)) < 0) return null;
  const rest = function (fd) {
    if (!fd || !fd.before) return null;
    const m = t.match(new RegExp('(?:^|\\s)' + esc_(fd.before) + '\\s*:?\\s*'));
    return m ? t.slice(m.index + m[0].length) : null;
  };
  const num = function (fd, re) { const r = rest(fd); const m = r !== null ? r.match(re) : null; return m ? m[1] : ''; };
  const words = function (fd) {
    const r = rest(fd);
    if (r === null) return '';
    let end = fd.after ? r.indexOf(fd.after) : -1;
    if (end < 0) end = Math.min(r.length, 50);
    return r.slice(0, end).trim().replace(/[،,.:]+$/, '').slice(0, 80);
  };
  const amount = Number(num(f.amount, /^([\d,]+(?:\.\d+)?)/).replace(/,/g, ''));
  if (!(amount > 0)) return null;
  const tm = t.match(/(\d{1,2}:\d{2})/);
  const dt = t.match(/(?:^|[^\d])(\d{1,2}[\/-]\d{1,2}[\/-]\d{2,4})(?![\d])/);
  const bal = num(f.balance, /^([\d,]+(?:\.\d+)?)/);
  return { dir: f.dir === 'out' ? 'out' : 'in', amount: amount, balance: bal ? Number(bal.replace(/,/g, '')) : smsBalance_(t), fromName: words(f.name), fromPhone: num(f.phone, /^(\+?\d{8,13})/), ref: num(f.ref, /^([A-Za-z0-9]{3,})/), smsDate: dt ? dt[1] : '', smsTime: tm ? tm[1] : '', text: t.slice(0, 400) };
}
function smsFormats_() {
  const cache = CacheService.getScriptCache();
  const c = cache.get('smsFormats');
  if (c) return JSON.parse(c);
  const r = req_('get', FS + '/smsFormats?pageSize=100');
  const list = ((r.json && r.json.documents) || []).map(function (d) { return fields_(d); }).filter(function (f) { return f.key && f.on !== false; });
  cache.put('smsFormats', JSON.stringify(list), 120); // دقيقتين
  return list;
}
function parseAny_(text) {
  const fm = smsFormats_();
  for (let i = 0; i < fm.length; i++) { const r = applyFormat_(fm[i], text); if (r) return r; }
  return parseSms_(text);
}

// رسالة واحدة في المرة: لو الإشعار ورسالة البنك وصلوا في نفس اللحظة، التاني يلاقي الأول ويكمّل عليه بدل ما يتسجّل تحويل جديد.
// تاريخ العملية المكتوب جوه الرسالة (21-11-26 أو 21/11/2026 + الساعة) → وقت بتوقيت القاهرة. 0 لو مش واضح.
// فيه موبايلات بتكتب الشهر الأول (12/31/26): بنجرّب الترتيبين وناخد أقرب واحد لدلوقتي مش في المستقبل.
function smsWhen_(p, nowMs) {
  const d = String((p && p.smsDate) || '').match(/^(\d{1,2})[\/-](\d{1,2})[\/-](\d{2,4})$/);
  if (!d) return 0;
  let y = Number(d[3]); if (y < 100) y += 2000;
  const tm = String(p.smsTime || '').match(/^(\d{1,2}):(\d{2})$/);
  const pad = function (n) { return String(n).padStart(2, '0'); };
  const at = function (da, mo) {
    if (mo < 1 || mo > 12 || da < 1 || da > 31 || y < 2020) return 0;
    try { return Utilities.parseDate(y + '-' + pad(mo) + '-' + pad(da) + ' ' + (tm ? pad(tm[1]) + ':' + tm[2] : '23:59'), 'Africa/Cairo', 'yyyy-MM-dd HH:mm').getTime(); }
    catch (e) { return 0; }
  };
  const max = (nowMs || Date.now()) + 24 * 3600 * 1000;
  const c = [at(Number(d[1]), Number(d[2])), at(Number(d[2]), Number(d[1]))].filter(function (x) { return x > 0 && x <= max; });
  return c.length ? Math.max.apply(null, c) : 0;
}
const OLD_SMS_MS_ = 3 * 60 * 60 * 1000; // رسالة عمليتها أقدم من 3 ساعات = «رسالة قديمة» (الموبايل بعتها متأخر)
const LATE_MS_ = 10 * 60 * 1000;        // وصلت بعد وقتها بأكتر من 10 دقايق = «متأخرة»: بتظهر عادي بس بعلامة وتحذير
// «at» من مدقق Owners: الساعة اللي الإشعار/الرسالة جه فيها على الموبايل. 0 لو مش موجود أو مش منطقي.
function phoneAt_(at, nowMs) { const n = Number(at); return n > nowMs - 7 * 24 * 3600 * 1000 && n <= nowMs + 5 * 60 * 1000 ? Math.min(n, nowMs) : 0; }

// نسخ «مدقق Owners» القديمة بتكتب «وقت الإشعار 15:42» من غير تاريخ: آخر مرة الساعة كانت كده
function noteAt_(text, nowMs) {
  const m = String(text || '').match(/وقت الإشعار (\d{1,2}:\d{2})/);
  if (!m) return 0;
  const on = function (ms) { return Utilities.parseDate(Utilities.formatDate(new Date(ms), 'Africa/Cairo', 'yyyy-MM-dd') + ' ' + m[1], 'Africa/Cairo', 'yyyy-MM-dd HH:mm').getTime(); };
  const t = on(nowMs);
  return t <= nowMs + 5 * 60 * 1000 ? Math.min(t, nowMs) : on(nowMs - 24 * 3600 * 1000);
}

function sms_(key, text, at) {
  const lock = LockService.getScriptLock();
  try { lock.waitLock(25000); } catch (e) { /* busy: go on anyway */ }
  try { return smsOne_(key, text, at); } finally { try { lock.releaseLock(); } catch (e) { /* ignore */ } }
}
function smsOne_(key, text, at) {
  if (!/^[a-z0-9]{10,40}$/.test(String(key))) return { ok: false, error: 'bad key' };
  const kr = req_('get', FS + '/smsKeys/' + key);
  if (kr.code !== 200) return { ok: false, error: 'bad key' };
  const k = fields_(kr.json);
  const p = parseAny_(text);
  // المحفظة «تبع المحل» (زي فودافون كاش): كل رسالة داخل/طالع بتتسجل لوحدها. «بتروح لصاحب المحل»: بس الداخل، والكاشير يأكده.
  const sr = req_('get', FS + '/shops/' + k.shopId);
  const shop = sr.code === 200 ? fields_(sr.json) : {};
  const wallet = k.wallet || 'insta';
  // الموبايل بيحدّث محافظه كل كام ساعة، فممكن يفضل يبعت على رابط محفظة اتقفلت: منسجلش حاجة
  if (!walletOn_(k, function (id) { return id === k.shopId ? (sr.code === 200 ? shop : null) : getShop_(id); })) return { ok: true, skipped: true, off: true };
  const shopMode = (shop.walletModes || {})[wallet] === 'shop';
  const okMsg = !!p && (shopMode || p.dir === 'in');
  req_('patch', FS + '/smsKeys/' + key + '?updateMask.fieldPaths=lastAtMs&updateMask.fieldPaths=lastText&updateMask.fieldPaths=lastOk',
    { fields: toFields_({ lastAtMs: Date.now(), lastText: String(text || '').replace(/\s+/g, ' ').slice(0, 200), lastOk: okMsg }) });
  if (!okMsg) return { ok: true, skipped: true };
  const now = new Date();
  // رسالة قديمة وصلت متأخر: متتحسبش على الوردية اللي شغالة دلوقتي
  const nowMs = now.getTime();
  const whenMs = smsWhen_(p, nowMs);
  const phoneMs = phoneAt_(at, nowMs);
  // وقت التحويل الحقيقي: وقت وصوله على الموبايل، ولو مش معروف (نسخة قديمة من التطبيق) الوقت المكتوب في الرسالة
  const evMs = phoneMs || noteAt_(p.text, nowMs) || (whenMs > 0 && whenMs <= nowMs && p.smsTime ? whenMs : nowMs);
  const firstMs = whenMs > 0 && p.smsTime ? Math.min(evMs, whenMs) : evMs;
  const late = nowMs - firstMs > LATE_MS_;
  const old = whenMs > 0 && now.getTime() - whenMs > OLD_SMS_MS_;
  const home = shopMode ? k.shopId : ((k.shopIds && k.shopIds[0]) || k.shopId);
  // إشعار انستاباي بيوصل أسرع بس من غير رقم عملية، والرسالة النصية بتيجي بعده فيها رقم العملية.
  // الاتنين يبقوا تحويل واحد: اللي ييجي التاني يكمّل على الأول (نفس المحفظة ونفس المبلغ في آخر 45 دقيقة)، بالترتيب.
  // الإشعار فيه عنوان انستاباي (xxx@instapay) ومفيهوش رقم عملية؛ رسالة من غير رقم عملية ومن غير عنوان = رسالة بنك عادية (زي الأول)
  const isNote = !p.ref && /[a-z0-9._-]@[a-z]/i.test(p.text);
  const cache = CacheService.getScriptCache();
  let ck = '', refId = '';
  // بنعلّم «وصلت قبل كده» بعد ما التحويل يتسجّل بس: لو التسجيل فشل (حد جوجل أو النت)، المحاولة اللي بعدها تتسجّل ومتضيعش.
  const arrived = function () {
    if (refId) req_('post', FS + '/smsRefs?documentId=' + refId, { fields: toFields_({ atMs: nowMs }) });
    else if (phoneMs) cache.put(ck, '1', 21600);
  };
  if (isNote) {
    // MacroDroid ممكن يبعت نفس الإشعار مرتين ورا بعض — ده بس اللي نعتبره تكرار؛ نفس المبلغ من نفس الشخص بعد كده = تحويل جديد.
    // مدقق Owners بيبعت وقت الإشعار (at)، فنفس الإشعار لو اتبعت تاني (إعادة محاولة) بنعرفه مهما عدّى وقت.
    ck = 'n:' + key + ':' + (phoneMs ? phoneMs + ':' : '') + md5_(p.text);
    if (cache.get(ck)) return { ok: true, dup: true };
    if (!phoneMs) cache.put(ck, '1', 30);
    const mate = mateOf_(nearIn_(home, wallet, p, now, evMs), 'sms');
    if (mate) { patchGroup_(mate, { noteSeen: true, fromIpa: p.fromName || '' }); arrived(); return { ok: true, matched: true }; }
  } else {
    // نفس الرسالة وصلت مرتين؟ (برقم العملية، ولو البرنامج ماقراهوش: بنص الرسالة)
    refId = encodeURIComponent(key + '_' + (p.ref || 't' + md5_(p.text)));
    if (req_('get', FS + '/smsRefs/' + refId).code === 200) return { ok: true, dup: true };
    const near = nearIn_(home, wallet, p, now, evMs);
    // إشعار البرنامج بييجي أحيانًا مقطوع (رقم العملية ناقص) والرسالة كاملة: نفس المبلغ ونفس الرصيد بعدها = نفس التحويل
    if (twinSms_(near, p)) { arrived(); return { ok: true, dup: true }; }
    const mate = mateOf_(near, 'note');
    if (mate) {
      patchGroup_(mate, { ref: p.ref || '', fromName: p.fromName || mate.fromName || '', fromIpa: mate.fromName || '', fromPhone: p.fromPhone || mate.fromPhone || '', smsDate: p.smsDate, smsTime: p.smsTime,
        balance: p.balance, charge: p.charge || 0, smsText: p.text, bankOk: true, bankAtMs: nowMs });
      arrived();
      return { ok: true, matched: true };
    }
  }
  const refKey = p.ref || (isNote ? 'n' + (phoneMs || nowMs).toString(36) + md5_(p.text).slice(0, 6) : md5_(p.text));
  const base = { wallet: wallet, dir: p.dir, amount: p.amount, charge: p.charge || 0, balance: p.balance, fromName: p.fromName, fromPhone: p.fromPhone, ref: p.ref, smsDate: p.smsDate, smsTime: p.smsTime, text: p.text,
    src: isNote ? 'note' : 'sms', bankOk: !isNote, atMs: now.getTime(), day: Utilities.formatDate(now, 'Africa/Cairo', 'yyyy-MM-dd') };
  if (old) { base.old = true; base.smsAtMs = whenMs; }
  base.evAtMs = evMs;
  if (late) { base.late = true; base.lateMs = firstMs; }
  const lateTxt = late ? '⏰ متأخر: التحويل الساعة ' + hmLate_(firstMs, nowMs) + ' ووصل دلوقتي · راجعه قبل ما تأكده' : '';
  if (shopMode) base.group = key + '_' + refKey;
  if (shopMode) {
    const r0 = req_('post', FS + '/walletIn?documentId=' + encodeURIComponent(k.shopId + '_' + refKey), { fields: toFields_(Object.assign({ shopId: k.shopId, status: old ? 'ignored' : 'auto' }, base)) });
    if (r0.code !== 200 && r0.code !== 409) return { ok: false, error: 'save ' + r0.code };
    arrived();
    return r0.code === 409 ? { ok: true, dup: true } : { ok: true };
  }
  // «بتروح لصاحب المحل»: one copy per branch of this account; one lock (smsLocks/group) so only one cashier takes it.
  // Bigger than the limit → not for the cashiers: the owner / accountant decide in «التحويلات».
  // كل رابط ليه اختياراته (الإعداد ← رسايل البنك ← الحماية). بتتنسخ على كل تحويل علشان التطبيق يعرفها.
  const g = Object.assign({ limit: true, window: true, invoice: true, notify: true, personal: true }, k.guards || {});
  const max = Number(k.maxAmount) > 0 ? Number(k.maxAmount) : 3000;
  // رسالة قديمة: متظهرش للكاشير، تستنى قرار صاحب المحل
  const big = old || (g.limit && p.amount > max);
  base.windowMin = g.window ? (Number(k.windowMin) > 0 ? Number(k.windowMin) : 60) : 0;
  base.needInvoice = !!g.invoice;
  base.notifyClaim = !!g.notify;
  base.allowPersonal = !!g.personal;
  // «مع مين؟»: المحفظة الشخصية يشوفها ويتنبّه بيها صاحبها بس (الأونر/المدير التانيين لأ)
  base.holder = k.holder || '';
  const shopIds = (k.shopIds && k.shopIds.length ? k.shopIds : [k.shopId]).filter(function (x, i, a) { return x && a.indexOf(x) === i; });
  const group = key + '_' + refKey;
  let saved = 0, failed = 0;
  shopIds.forEach(function (sid) {
    const r = req_('post', FS + '/walletIn?documentId=' + encodeURIComponent(sid + '_' + refKey), { fields: toFields_(Object.assign({ shopId: sid, group: group, status: big ? 'big' : 'new' }, base)) });
    if (r.code === 200) saved++; else if (r.code !== 409) failed = r.code;
  });
  if (!saved && failed) return { ok: false, error: 'save ' + failed }; // متسجّلش: الموبايل يحاول تاني
  arrived();
  if (!saved) return { ok: true, dup: true }; // نفس الرسالة وصلت مرتين
  // صاحب المحل: إشعار لكل تحويل، فيه زرار «شخصي» يشيله من عند الكاشيرية من غير ما يفتح التطبيق (أندرويد).
  // sms_big القديم بقى جوّه الإشعار ده.
  const actUrl = ScriptApp.getService().getUrl() + '?a=personal&g=' + encodeURIComponent(group) + '&t=' + actToken_(group);
  req_('post', FS + '/outbox', { fields: toFields_({ type: 'sms_owner', holder: k.holder || '', shopId: shopIds[0], shiftId: '', to: 'staff', toUid: '', byUid: '', atMs: now.getTime(), go: 'wallet', actUrl: g.personal ? actUrl : '',
    title: (old ? '🕓 رسالة قديمة (' + p.smsDate + ') ' : big ? '⚠️ تحويل كبير ' : late ? '⏰ تحويل متأخر ' : '💰 وصل ') + p.amount + ' ج' + (p.fromName ? ' من ' + p.fromName : ''),
    body: old ? 'العملية دي من يوم ' + p.smsDate + ' والموبايل بعتها متأخر · مش ظاهرة للكاشير · قرر من «التحويلات»' : (lateTxt ? lateTxt + ' · ' : '') + (big ? 'أكبر من الحد · مش ظاهر للكاشير · ابعته للكاشير من «التحويلات» أو دوس «شخصي»' : (g.personal ? 'ظاهر للكاشيرية دلوقتي · لو بتاعك إنت دوس «شخصي»' : 'ظاهر للكاشيرية دلوقتي')) }) });
  shopIds.forEach(function (sid) {
    if (big) return;
    const ev = big
      ? { type: 'sms_big', holder: k.holder || '', shopId: sid, shiftId: '', to: 'staff', toUid: '', byUid: '', atMs: now.getTime(), title: '⚠️ تحويل كبير ' + p.amount + ' ج', body: (p.fromName ? 'من ' + p.fromName + ' · ' : '') + 'أكبر من الحد · مش هيظهر للكاشير إلا لو بعته من «التحويلات»' }
      : { type: 'sms', shopId: sid, shiftId: '', to: 'shopCashiers', toUid: '', byUid: '', atMs: now.getTime(), title: (late ? '⏰ تحويل متأخر ' : '💰 وصل تحويل ') + p.amount + ' ج', body: (p.fromName ? 'من ' + p.fromName + ' · ' : '') + (lateTxt ? lateTxt : base.windowMin ? 'لو ده عميلك أكّده في التطبيق خلال ' + base.windowMin + ' دقيقة' : 'لو ده عميلك أكّده في التطبيق') };
    req_('post', FS + '/outbox', { fields: toFields_(ev) });
  });
  // تطبيق «مدقق Owners» بيعرض شباك عايم بالتحويل وزرار «شخصي»
  const WL = WALLET_NAMES_;
  return { ok: true, popup: { amount: p.amount, from: p.fromName || '', wallet: WL[wallet] || wallet, big: !!big, late: late ? hmLate_(firstMs, nowMs) : '', actUrl: g.personal ? actUrl : '' } };
}
// «15:17»، ولو من يوم تاني «15:17 يوم 1/1»
function hmLate_(ms, nowMs) {
  const d = new Date(ms), f = function (x, k) { return Utilities.formatDate(x, 'Africa/Cairo', k); };
  return f(d, 'HH:mm') + (f(d, 'yyyy-MM-dd') === f(new Date(nowMs), 'yyyy-MM-dd') ? '' : ' يوم ' + f(d, 'd/M'));
}
function md5_(t) { return Utilities.computeDigest(Utilities.DigestAlgorithm.MD5, String(t)).map(function (b) { return ((b + 256) % 256).toString(16).padStart(2, '0'); }).join('').slice(0, 16); }
// تحويلات المحفظة دي من يوم العملية لحد النهارده (رسالة متأخرة ممكن نصّها التاني يكون اتسجّل امبارح) — آخر 3 أيام بالكتير
const evOf_ = function (x) { return Number(x.evAtMs || x.atMs || 0); };
const NEAR_MS_ = 45 * 60 * 1000;
function nearIn_(shopId, wallet, p, now, evMs) {
  const key = function (ms) { return Utilities.formatDate(new Date(ms), 'Africa/Cairo', 'yyyy-MM-dd'); };
  const days = [];
  for (let ms = Math.max(evMs - NEAR_MS_, now.getTime() - 3 * 24 * 3600 * 1000); ; ms += 12 * 3600 * 1000) {
    const k = key(Math.min(ms, now.getTime()));
    if (days.indexOf(k) < 0) days.push(k);
    if (ms >= now.getTime()) break;
  }
  let list = [];
  days.forEach(function (day) {
    const r = req_('post', FS + ':runQuery', { structuredQuery: { from: [{ collectionId: 'walletIn' }], where: { compositeFilter: { op: 'AND', filters: [
      { fieldFilter: { field: { fieldPath: 'shopId' }, op: 'EQUAL', value: { stringValue: shopId } } },
      { fieldFilter: { field: { fieldPath: 'day' }, op: 'EQUAL', value: { stringValue: day } } }] } } } });
    list = list.concat((r.json || []).filter(function (x) { return x.document; }).map(function (x) { const f = fields_(x.document); f.name = x.document.name; return f; }));
  });
  return list.filter(function (x) { return x.wallet === wallet && x.dir === p.dir && Number(x.amount) === Number(p.amount) && Math.abs(evOf_(x) - evMs) <= NEAR_MS_; })
    .sort(function (a, b) { return evOf_(a) - evOf_(b); });
}
// أقدم تحويل لسه مستني نصّه التاني: من «src» التاني، نفس المحفظة ونفس المبلغ، في حدود 45 دقيقة من وقت العملية نفسها (مش وقت الوصول)
function mateOf_(near, src) {
  return near.filter(function (x) {
    if (src === 'note') return x.src === 'note' && !x.bankOk;   // رسالة البنك بتدوّر على إشعار من غير رسالة
    return x.src === 'sms' && !x.noteSeen;                      // إشعار متأخر بيدوّر على رسالة من غير إشعار
  })[0] || null;
}
// نفس رسالة البنك اتسجّلت قبل كده: نفس رقم العملية، أو رقم مقطوع منه (أو ناقص خالص) ونفس المبلغ ونفس الرصيد بعدها
function twinSms_(near, p) {
  const bal = function (v) { return v === null || v === undefined || v === '' ? null : Number(v); };
  return near.some(function (x) {
    const r = String(x.ref || ''), q = String(p.ref || '');
    if (r && r === q) return true;
    if (bal(p.balance) === null || bal(x.balance) !== bal(p.balance)) return false;
    return r.indexOf(q) === 0 || q.indexOf(r) === 0;
  });
}
// ───────── تطبيق «مدقق Owners» بيجيب محافظه لوحده ─────────
// كل محفظة في الإعدادات ليها «مع مين؟»: موبايل المحل ('shop') أو أكونت شخص (uid).
// صاحب الأكونت يدخل التطبيق فيجيله المحافظ اللي باسمه؛ وموبايل المحل يتربط مرة بكود/QR من الإعدادات.
const WALLET_NAMES_ = { insta: 'انستاباي', insta2: 'انستاباي شخصي', vf: 'فودافون كاش', vf2: 'فودافون كاش شخصي', nbe: 'الأهلي فون كاش', insta3: 'انستاباي فرعي', vf3: 'فودافون كاش فرعي' };
const WEB_KEY_ = 'AIzaSyCRCvSveuol7K9eQdDVTPEFundBVD8HtWs'; // مفتاح Firebase العام (نفس اللي في التطبيق)
// محفظة اتقفلت من «المحافظ المفعّلة للمحل» = رابطها يقف: متظهرش على الموبايل ورسايلها متتسجلش، ولو اتفتحت تاني يرجع لوحده.
// رابط بيوصل لكذا فرع يفضل شغال طول ما فرع واحد فيهم فاتح المحفظة. لو مقدرناش نقرا محل: نسيبه شغال (منضيّعش تحويل).
function walletOn_(k, shopOf) {
  const w = k.wallet || 'insta';
  const ids = [k.shopId].concat(k.shopIds || []).filter(function (x, i, a) { return x && a.indexOf(x) === i; });
  return !ids.length || ids.some(function (id) {
    const s = shopOf(id);
    return !s || (s.wallets || ['insta', 'vf']).indexOf(w) >= 0;
  });
}
function keysWhere_(filters) {
  const where = filters.length === 1 ? filters[0] : { compositeFilter: { op: 'AND', filters: filters } };
  const r = req_('post', FS + ':runQuery', { structuredQuery: { from: [{ collectionId: 'smsKeys' }], where: where } });
  const base = ScriptApp.getService().getUrl();
  const shopNames = {};
  const shopLines = {};
  const seenShops = {};
  const shopOf = function (id) { if (!(id in seenShops)) seenShops[id] = getShop_(id); return seenShops[id]; };
  return ((r.json || []).filter(function (x) { return x.document && walletOn_(fields_(x.document), shopOf); })).map(function (x) {
    const f = fields_(x.document);
    const id = x.document.name.split('/').pop();
    if (!(f.shopId in shopNames)) {
      const sf = shopOf(f.shopId) || {};
      shopNames[f.shopId] = sf.name || f.shopName || '';
      shopLines[f.shopId] = (sf.vfLines && sf.vfLines.length === 2) ? sf.vfLines : null;
    }
    // فودافون كاش برقمين: اسم الرقم جنب اسم المحفظة علشان يتفرقوا في «🔗 الربط»
    const ln = f.wallet === 'vf' && shopLines[f.shopId] && f.line !== undefined && f.line !== null ? (String(shopLines[f.shopId][Number(f.line)] || '').trim() || (Number(f.line) ? 'الرقم التاني' : 'الرقم الأول')) : '';
    return { k: id, url: base + '?k=' + id, wallet: f.wallet || 'insta', label: (WALLET_NAMES_[f.wallet] || f.wallet || '') + (ln ? ' · ' + ln : ''), shopId: f.shopId, shopName: shopNames[f.shopId] };
  });
}
function eqF_(field, v) { return { fieldFilter: { field: { fieldPath: field }, op: 'EQUAL', value: { stringValue: String(v) } } }; }
// مين صاحب الطلب (بتسجيل دخوله في مدقق) — بنفتكره ساعة إلا ربع علشان مانسألش جوجل كل مرة
function uidOf_(idToken) {
  if (!idToken) return '';
  const cache = CacheService.getScriptCache();
  const ck = 'tok:' + md5_(idToken);
  const hit = cache.get(ck);
  if (hit) return hit;
  const r = UrlFetchApp.fetch('https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=' + WEB_KEY_, { method: 'post', contentType: 'application/json', payload: JSON.stringify({ idToken: String(idToken) }), muteHttpExceptions: true });
  let uid = '';
  try { uid = (JSON.parse(r.getContentText()).users || [])[0].localId || ''; } catch (e) { uid = ''; }
  if (uid) cache.put(ck, uid, 45 * 60);
  return uid;
}
function myKeys_(idToken) {
  const uid = uidOf_(idToken);
  if (!uid) return { ok: false, error: 'login' };
  const ur = req_('get', FS + '/users/' + uid);
  const u = ur.code === 200 ? fields_(ur.json) : {};
  if (!u.role || u.disabled || ['owner', 'manager', 'admin', 'support'].indexOf(u.role) < 0) return { ok: false, error: 'role', name: u.name || '' };
  return { ok: true, name: u.name || '', role: u.role, keys: keysWhere_([eqF_('holder', uid)]), push: ownersPush_() };
}

// إشعارات فورية لتطبيق Owners (أندرويد): التطبيق محتاج «بطاقة» من Firebase علشان ياخد عنوان إشعارات.
// أول مرة بنسجّل تطبيق أندرويد com.modaqqeq.owners في مشروع Firebase لوحدنا (Firebase Management API)
// وبنحفظ البيانات العامة بتاعته (مش سر) في خصائص السكريبت، وبعد كده بتتبعت مع المحافظ لكل موبايل.
const OWNERS_PKG = 'com.modaqqeq.owners';
function ownersPush_() {
  const props = PropertiesService.getScriptProperties();
  const saved = props.getProperty('OWNERS_PUSH');
  if (saved) return JSON.parse(saved);
  // لو فشلت: منحاولش تاني غير بعد ساعة (علشان المحافظ متتأخرش)
  if (Date.now() - Number(props.getProperty('OWNERS_PUSH_TRY') || 0) < 3600 * 1000) return null;
  props.setProperty('OWNERS_PUSH_TRY', String(Date.now()));
  try {
    const cfg = setupOwnersPush_();
    props.setProperty('OWNERS_PUSH', JSON.stringify(cfg));
    return cfg;
  } catch (e) { console.warn('owners push: ' + e); return null; }
}
function setupOwnersPush_() {
  const API = 'https://firebase.googleapis.com/v1beta1/';
  const list = req_('get', API + 'projects/' + PROJECT + '/androidApps?pageSize=100');
  if (list.code !== 200) throw new Error('list ' + list.code + ' ' + list.text.slice(0, 200));
  let app = ((list.json && list.json.apps) || []).filter(function (a) { return a.packageName === OWNERS_PKG && a.state !== 'DELETED'; })[0];
  if (!app) {
    let op = req_('post', API + 'projects/' + PROJECT + '/androidApps', { packageName: OWNERS_PKG, displayName: 'مدقق Owners' });
    if (op.code !== 200) throw new Error('create ' + op.code + ' ' + op.text.slice(0, 200));
    for (let i = 0; i < 20 && !(op.json && op.json.done); i++) { Utilities.sleep(1500); op = req_('get', API + op.json.name); }
    if (!op.json || !op.json.done || op.json.error) throw new Error('create op ' + JSON.stringify(op.json || {}).slice(0, 200));
    app = op.json.response;
  }
  const cr = req_('get', API + 'projects/-/androidApps/' + app.appId + '/config');
  if (cr.code !== 200) throw new Error('config ' + cr.code + ' ' + cr.text.slice(0, 200));
  const gs = JSON.parse(Utilities.newBlob(Utilities.base64Decode(cr.json.configFileContents)).getDataAsString());
  const client = (gs.client || []).filter(function (c) { return c.client_info && c.client_info.android_client_info && c.client_info.android_client_info.package_name === OWNERS_PKG; })[0] || (gs.client || [])[0];
  return {
    appId: client.client_info.mobilesdk_app_id,
    apiKey: ((client.api_key || [])[0] || {}).current_key,
    sender: gs.project_info.project_number,
    project: gs.project_info.project_id || PROJECT,
  };
}
// تشغيل يدوي (اختياري): يجهّز إشعارات Owners دلوقتي ويطبع النتيجة
function setupOwnersPush() {
  PropertiesService.getScriptProperties().deleteProperty('OWNERS_PUSH_TRY');
  PropertiesService.getScriptProperties().deleteProperty('OWNERS_PUSH');
  Logger.log(JSON.stringify(ownersPush_()));
}
// كود الربط بيتعمل من الإعدادات وبيعيش ربع ساعة ويتستخدم مرة واحدة
function pair_(code) {
  if (!/^\d{6}$/.test(String(code || ''))) return { ok: false, error: 'code' };
  const r = req_('get', FS + '/devicePairs/' + code);
  if (r.code !== 200) return { ok: false, error: 'code' };
  const p = fields_(r.json);
  req_('delete', FS + '/devicePairs/' + code);
  if (!(Number(p.expMs) > Date.now())) return { ok: false, error: 'expired' };
  const dr = req_('get', FS + '/shopDevices/' + p.shopId);
  const d = dr.code === 200 ? fields_(dr.json) : {};
  if (!d.token) return { ok: false, error: 'code' };
  return { ok: true, shopId: p.shopId, shopName: p.shopName || '', token: d.token };
}
function shopKeys_(shopId, token, deviceId) {
  if (deviceId) return phoneKeys_(String(deviceId), token);
  if (!shopId || !token) return { ok: false, error: 'unpaired' };
  const dr = req_('get', FS + '/shopDevices/' + shopId);
  const d = dr.code === 200 ? fields_(dr.json) : {};
  if (!d.token || d.token !== String(token)) return { ok: false, error: 'unpaired' };
  const sr = req_('get', FS + '/shops/' + shopId);
  return { ok: true, shopName: sr.code === 200 ? (fields_(sr.json).name || '') : '', keys: keysWhere_([eqF_('shopId', shopId), eqF_('holder', 'shop')]) };
}

// ───────── ربط موبايل المحل من التطبيق نفسه (QR على شاشة الكاشير) ─────────
// المدير أو الأونر بيدخل مرة واحدة على موبايل المحل ويختار الفرع والدرج (الكاشير الأساسي أو الفرعي).
// السيرفر بيحط طلب في المحل نفسه (shops/{id}.phoneLink)، فيظهر QR على شاشة الكاشير ده بس.
// الموبايل يصوّره ← يتربط بالدرج ده (shopPhones/{id})، والمدير يعلّم على المحافظ اللي على الموبايل.
// المحافظ اللي «فرعي» (انستاباي فرعي، فودافون كاش فرعي) بتتحسب للكاشير الفرعي لوحدها.
const LINK_ROLES_ = ['owner', 'manager', 'admin', 'support'];
const SUB_WALLETS_ = ['insta3', 'vf3'];
const MAIN_REG_NAME_ = 'الكاشير الأساسي';
function rnd_(n) { return Utilities.getUuid().replace(/-/g, '').slice(0, n); }
function strArr_(list) { return { arrayValue: (list || []).length ? { values: list.map(function (x) { return { stringValue: String(x) }; }) } : {} }; }
function linkUser_(idToken) {
  const uid = uidOf_(idToken);
  if (!uid) return { error: 'login' };
  const ur = req_('get', FS + '/users/' + uid);
  const u = ur.code === 200 ? fields_(ur.json) : {};
  if (!u.role || u.disabled || LINK_ROLES_.indexOf(u.role) < 0) return { error: 'role' };
  u.uid = uid;
  u.isAdmin = ['admin', 'support'].indexOf(u.role) >= 0;
  return u;
}
function linkMay_(u, shopId) { return u.isAdmin || (u.shopIds || []).indexOf(shopId) >= 0; }
function regsOf_(shop) {
  return (shop.registers || []).filter(function (r) { return r && r.id && r.active !== false && String(r.name || '').trim(); })
    .map(function (r) { return { id: String(r.id), name: String(r.name).trim(), kind: r.kind || 'sub', wallets: r.wallets || [] }; });
}
function regName_(shop, reg) {
  if (!reg || reg === 'main') return MAIN_REG_NAME_;
  const r = regsOf_(shop).filter(function (x) { return x.id === reg; })[0];
  return r ? r.name : '';
}
// محافظ الدرج: الأساسي = محافظ المحل من غير «فرعي»، والفرعي = المحافظ اللي متعلّم عليها في «الأدراج في المحل»
function regWallets_(shop, reg) {
  // نفس الافتراضي اللي في الإعدادات: محل مالوش اختيار = انستاباي وفودافون كاش
  if (!reg || reg === 'main') return (shop.wallets || ['insta', 'vf']).filter(function (w) { return SUB_WALLETS_.indexOf(w) < 0; });
  const r = regsOf_(shop).filter(function (x) { return x.id === reg; })[0];
  return r ? r.wallets : [];
}
function getShop_(shopId) {
  if (!shopId || !/^[\w-]{1,80}$/.test(String(shopId))) return null;
  const r = req_('get', FS + '/shops/' + shopId);
  return r.code === 200 ? fields_(r.json) : null;
}
// الفروع اللي الأونر/المدير يقدر يربط فيها موبايل، وأدراج كل فرع
function linkShops_(b) {
  const u = linkUser_(b.idToken);
  if (u.error) return { ok: false, error: u.error };
  let list = [];
  if (u.isAdmin && !(u.shopIds || []).length) {
    const q = req_('post', FS + ':runQuery', { structuredQuery: { from: [{ collectionId: 'shops' }], select: { fields: [{ fieldPath: 'name' }, { fieldPath: 'registers' }] }, limit: 500 } });
    list = (q.json || []).filter(function (x) { return x.document; }).map(function (x) { const f = fields_(x.document); f.id = x.document.name.split('/').pop(); return f; });
  } else {
    (u.shopIds || []).forEach(function (id) { const s = getShop_(id); if (s) { s.id = id; list.push(s); } });
  }
  const shops = list.map(function (s) {
    return { id: s.id, name: s.name || '', regs: [{ id: 'main', name: MAIN_REG_NAME_ }].concat(regsOf_(s).map(function (r) { return { id: r.id, name: r.name }; })) };
  }).sort(function (a, b) { return a.name.localeCompare(b.name, 'ar'); });
  return { ok: true, name: u.name || '', role: u.role, shops: shops };
}
// المدير طلب QR: بيظهر على شاشة الكاشير اللي اختاره (الطلب الجديد بيلغي اللي قبله)
function linkStart_(b) {
  const u = linkUser_(b.idToken);
  if (u.error) return { ok: false, error: u.error };
  const shopId = String(b.shopId || '');
  if (!linkMay_(u, shopId)) return { ok: false, error: 'shop' };
  const shop = getShop_(shopId);
  if (!shop) return { ok: false, error: 'shop' };
  const reg = String(b.register || 'main');
  const rn = regName_(shop, reg);
  if (!rn) return { ok: false, error: 'reg' };
  const now = Date.now();
  const link = { id: rnd_(10), secret: rnd_(24), register: reg, registerName: rn, byUid: u.uid, byName: u.name || '', atMs: now, expMs: now + 10 * 60000, status: 'wait', shownAtMs: 0 };
  const r = req_('patch', FS + '/shops/' + shopId + '?updateMask.fieldPaths=phoneLink', { fields: { phoneLink: { mapValue: { fields: toFields_(link) } } } });
  if (r.code !== 200) return { ok: false, error: 'save' };
  return { ok: true, id: link.id, shopName: shop.name || '', registerName: rn, expMs: link.expMs };
}
// شاشة الكاشير بتقول «الـQR ظهر عندي» علشان الموبايل يعرف يفتح الكاميرا
function linkShown_(b) {
  const uid = uidOf_(b.idToken);
  if (!uid) return { ok: false, error: 'login' };
  const ur = req_('get', FS + '/users/' + uid);
  const u = ur.code === 200 ? fields_(ur.json) : {};
  const shopId = String(b.shopId || '');
  if (!u.role || u.disabled || !((u.shopIds || []).indexOf(shopId) >= 0 || ['admin', 'support'].indexOf(u.role) >= 0)) return { ok: false, error: 'role' };
  const shop = getShop_(shopId);
  const L = shop && shop.phoneLink;
  if (!L || L.id !== String(b.id || '')) return { ok: false, error: 'gone' };
  if (L.status !== 'wait') return { ok: true };
  req_('patch', FS + '/shops/' + shopId + '?updateMask.fieldPaths=phoneLink.status&updateMask.fieldPaths=phoneLink.shownAtMs&updateMask.fieldPaths=phoneLink.shownBy',
    { fields: { phoneLink: { mapValue: { fields: toFields_({ status: 'shown', shownAtMs: Date.now(), shownBy: u.name || '' }) } } } });
  return { ok: true };
}
// الموبايل صوّر الـQR: نعمل له ربط بالدرج ده، ونرجّع محافظ المحل اللي «مع موبايل المحل» علشان المدير يعلّم عليها
function linkDone_(b) {
  const u = linkUser_(b.idToken);
  if (u.error) return { ok: false, error: u.error };
  const shopId = String(b.shopId || '');
  const shop = getShop_(shopId);
  const L = shop && shop.phoneLink;
  if (!L || L.id !== String(b.id || '') || L.secret !== String(b.secret || '')) return { ok: false, error: 'code' };
  if (L.status === 'done') return { ok: false, error: 'used' };
  if (!(Number(L.expMs) > Date.now())) return { ok: false, error: 'expired' };
  if (L.byUid !== u.uid) return { ok: false, error: 'other' };
  // مفتاح المحل: «فك ربط كل موبايلات المحل» من الإعدادات بيغيّره، فكل الموبايلات اللي اتربطت قبلها تتفك
  const dr = req_('get', FS + '/shopDevices/' + shopId);
  let shopToken = dr.code === 200 ? fields_(dr.json).token : '';
  if (!shopToken) {
    shopToken = rnd_(32);
    req_('patch', FS + '/shopDevices/' + shopId, { fields: toFields_({ token: shopToken, atMs: Date.now() }) });
  }
  const reg = L.register || 'main';
  const rn = regName_(shop, reg) || L.registerName || MAIN_REG_NAME_;
  const deviceId = 'p' + rnd_(15);
  const token = rnd_(32);
  const keys = keysWhere_([eqF_('shopId', shopId), eqF_('holder', 'shop')]);
  const sug = regWallets_(shop, reg);
  // كل محفظة شغالة على موبايل تاني في نفس المحل؟
  const also = {};
  const q = req_('post', FS + ':runQuery', { structuredQuery: { from: [{ collectionId: 'shopPhones' }], where: eqF_('shopId', shopId) } });
  (q.json || []).filter(function (x) { return x.document; }).forEach(function (x) {
    const p = fields_(x.document);
    if (p.shopToken !== shopToken || p.pending) return;
    if (b.prevId && x.document.name.split('/').pop() === String(b.prevId)) return;
    (p.keys || []).forEach(function (k) { (also[k] = also[k] || []).push(p.registerName || MAIN_REG_NAME_); });
  });
  const fields = toFields_({ shopId: shopId, shopName: shop.name || '', register: reg, registerName: rn, token: token, shopToken: shopToken,
    byUid: u.uid, byName: u.name || '', model: String(b.model || '').slice(0, 80), atMs: Date.now(), pending: true });
  fields.keys = strArr_([]); fields.seen = strArr_([]);
  const w = req_('patch', FS + '/shopPhones/' + deviceId, { fields: fields });
  if (w.code !== 200) return { ok: false, error: 'save' };
  // نفس الموبايل كان مربوط قبل كده: الربط القديم يتلغي
  if (b.prevId && /^p\w{6,20}$/.test(String(b.prevId))) {
    const pr = req_('get', FS + '/shopPhones/' + b.prevId);
    if (pr.code === 200 && fields_(pr.json).token === String(b.prevToken || '')) req_('delete', FS + '/shopPhones/' + b.prevId);
  }
  req_('patch', FS + '/shops/' + shopId + '?updateMask.fieldPaths=phoneLink.status&updateMask.fieldPaths=phoneLink.doneAtMs',
    { fields: { phoneLink: { mapValue: { fields: toFields_({ status: 'done', doneAtMs: Date.now() }) } } } });
  return { ok: true, deviceId: deviceId, token: token, shopId: shopId, shopName: shop.name || '', register: reg, registerName: rn,
    keys: keys.map(function (k) { return { k: k.k, label: k.label, wallet: k.wallet, suggest: sug.indexOf(k.wallet) >= 0, also: (also[k.k] || []).join('، ') }; }) };
}
// المدير علّم على المحافظ اللي على الموبايل ده
function linkKeys_(b) {
  const id = String(b.deviceId || '');
  if (!/^p\w{6,20}$/.test(id)) return { ok: false, error: 'unpaired' };
  const pr = req_('get', FS + '/shopPhones/' + id);
  const p = pr.code === 200 ? fields_(pr.json) : null;
  if (!p || p.token !== String(b.token || '')) return { ok: false, error: 'unpaired' };
  const all = keysWhere_([eqF_('shopId', p.shopId), eqF_('holder', 'shop')]).map(function (k) { return k.k; });
  const pick = (b.keys || []).map(String).filter(function (k) { return all.indexOf(k) >= 0; });
  const r = req_('patch', FS + '/shopPhones/' + id + '?updateMask.fieldPaths=keys&updateMask.fieldPaths=seen&updateMask.fieldPaths=pending',
    { fields: { keys: strArr_(pick), seen: strArr_(all), pending: { booleanValue: false } } });
  return r.code === 200 ? { ok: true } : { ok: false, error: 'save' };
}
// موبايل اتربط بالـQR: المحافظ اللي المدير علّم عليها، ولو اتضافت محفظة جديدة للدرج ده بعد الربط بتيجي لوحدها
function phoneKeys_(deviceId, token) {
  if (!/^p\w{6,20}$/.test(deviceId)) return { ok: false, error: 'unpaired' };
  const pr = req_('get', FS + '/shopPhones/' + deviceId);
  const p = pr.code === 200 ? fields_(pr.json) : null;
  if (!p || !token || p.token !== String(token)) return { ok: false, error: 'unpaired' };
  const dr = req_('get', FS + '/shopDevices/' + p.shopId);
  const d = dr.code === 200 ? fields_(dr.json) : {};
  if (!d.token || d.token !== p.shopToken) return { ok: false, error: 'unpaired' };
  const shop = getShop_(p.shopId) || {};
  const sug = regWallets_(shop, p.register);
  const sel = p.keys || [], seen = p.seen || [];
  const keys = keysWhere_([eqF_('shopId', p.shopId), eqF_('holder', 'shop')]).filter(function (k) {
    return sel.indexOf(k.k) >= 0 || (seen.indexOf(k.k) < 0 && sug.indexOf(k.wallet) >= 0);
  });
  return { ok: true, shopName: shop.name || p.shopName || '', register: p.register || 'main', registerName: regName_(shop, p.register) || p.registerName || MAIN_REG_NAME_, keys: keys, push: ownersPush_() };
}
// ───────── المشتريات لصاحب المحل ─────────
// من شيت «فواتير المشتريات» بتاع لوحة الدعم (متشارك مع الحساب ده مشاهدة بس) — من غير ما نلمس مشروع «دليل الموظفين».
// المحل بيتربط بالاسم: اسمه في تطبيق الورديات = اسمه في المشتريات، أو الاسم اللي اتختار في الإعدادات (purchasesName).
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
// نفس توحيد الكتابة اللي في تطبيق الورديات (src/lib.js · normShopName)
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
// محلات صاحب الأكونت: اسم كل واحد في المشتريات ← المحل
// بيانات المحل من فايربيز. اللي بيتقري بيتحفظ نص ساعة، واللي بياخد المحفوظ هو تشييك «الأصناف المحذوفة» بس (بيتكرر كل ربع ساعة)
function shopDoc_(id, cached) {
  const cache = CacheService.getScriptCache(), k = 'shopDoc_' + id;
  const hit = cached ? cache.get(k) : null;
  if (hit) return JSON.parse(hit);
  const sr = req_('get', FS + '/shops/' + id);
  if (sr.code !== 200) return null;
  const s = fields_(sr.json), txt = JSON.stringify(s);
  if (txt.length < 95000) cache.put(k, txt, 1800);
  return s;
}
// الأكونت نفسه بيتقري من جديد كل مرة (علشان اللي يتوقف أو يتشال منه محل يقف على طول)
function purAccess_(idToken, cachedShops) {
  const uid = uidOf_(idToken);
  if (!uid) return { error: 'login' };
  const ur = req_('get', FS + '/users/' + uid);
  const u = ur.code === 200 ? fields_(ur.json) : {};
  if (!u.role || u.disabled || ['owner', 'manager', 'admin', 'support'].indexOf(u.role) < 0) return { error: 'role' };
  const map = {}, shops = [], docs = {};
  (u.shopIds || []).forEach(function (id) {
    const s = shopDoc_(id, cachedShops);
    if (!s) return;
    docs[id] = s;
    const key = normShop_(s.purchasesName || s.name);
    map[key] = { id: id, name: s.name || '' };
    shops.push({ id: id, name: s.name || '', key: key });
  });
  return { uid: uid, role: u.role, all: !(u.shopIds || []).length && ['admin', 'support'].indexOf(u.role) >= 0, map: map, shops: shops, docs: docs, linked: u.posAccounts || {} };
}
function purchases_(d) {
  const a = purAccess_(d.idToken);
  if (a.error) return { ok: false, error: a.error };
  let ss;
  try { ss = purSS_(); } catch (e) { return { ok: false, error: 'nosheet' }; }
  const days = Math.min(Math.max(Number(d.days) || 7, 1), 92);
  const since = Date.now() - days * 86400000;
  const t = purRows_(ss, 'الفواتير');
  const found = {};
  const list = t.rows.map(function (r) { return purObj_(t, r); }).filter(function (v) {
    const k = normShop_(v.store);
    if (!a.all && !a.map[k]) return false;
    found[k] = true;
    return v.createdAt && new Date(v.createdAt).getTime() >= since;
  }).map(function (v) {
    const sh = a.map[normShop_(v.store)];
    v.shopId = sh ? sh.id : ''; v.shopName = sh ? sh.name : v.store;
    delete v.urgeLog; delete v.qaLog; // السجلات الطويلة في التفاصيل بس
    return v;
  });
  list.sort(function (x, y) { return y.createdAt.localeCompare(x.createdAt); });
  // المحلات اللي ملهاش أي فاتورة باسمها في الشيت (يعني مش مربوطة)
  const unmatched = a.shops.filter(function (s) { return !found[s.key]; }).map(function (s) { return s.name; });
  return { ok: true, list: list.slice(0, 600), unmatched: unmatched, days: days };
}
function purFind_(a, id) {
  const ss = purSS_();
  const t = purRows_(ss, 'الفواتير');
  const r = t.rows.find(function (x) { return String(x[t.m['id']]) === String(id); });
  if (!r) return null;
  const v = purObj_(t, r);
  if (!a.all && !a.map[normShop_(v.store)]) return null;
  return { ss: ss, inv: v };
}
function purchase_(d) {
  const a = purAccess_(d.idToken);
  if (a.error) return { ok: false, error: a.error };
  let f;
  try { f = purFind_(a, d.id); } catch (e) { return { ok: false, error: 'nosheet' }; }
  if (!f) return { ok: false, error: 'notfound' };
  const l = purRows_(f.ss, 'أصناف الفواتير');
  const g = function (r, c) { return (c in l.m) ? r[l.m[c]] : ''; };
  const num = function (v) { return v === '' || v === null ? null : Number(v); };
  const lines = l.rows.filter(function (r) { return String(g(r, 'id الفاتورة')) === String(d.id); }).map(function (r) {
    return { n: g(r, 'م'), code: String(g(r, 'كود الصنف') || ''), barcode: String(g(r, 'الباركود')), name: String(g(r, 'اسم الصنف')), isNew: g(r, 'صنف جديد') === 'جديد',
      unit: String(g(r, 'الوحدة')), qty: Number(g(r, 'الكمية')) || 0, cartonSize: g(r, 'قطع في الكرتونة'), pieces: Number(g(r, 'عدد القطع')) || 0,
      piecePrice: Number(g(r, 'سعر القطعة')) || 0, total: Number(g(r, 'الإجمالي')) || 0,
      oldPrice: num(g(r, 'سعر الشراء القديم')), oldSale: num(g(r, 'سعر البيع القديم')), newSale: num(g(r, 'سعر البيع الجديد')), saleAction: String(g(r, 'تعديل السعر') || '') };
  });
  const sh = a.map[normShop_(f.inv.store)];
  f.inv.shopName = sh ? sh.name : f.inv.store;
  return { ok: true, invoice: f.inv, lines: lines };
}
// صورة من صور الفاتورة بس (صور الفرع / سكرين السيستم / المدمجة)
function purImage_(d) {
  const a = purAccess_(d.idToken);
  if (a.error) return { ok: false, error: a.error };
  let f;
  try { f = purFind_(a, d.id); } catch (e) { return { ok: false, error: 'nosheet' }; }
  if (!f) return { ok: false, error: 'notfound' };
  const ids = f.inv.photos.concat(f.inv.screens, f.inv.merged ? [f.inv.merged] : []);
  if (ids.indexOf(String(d.file)) < 0) return { ok: false, error: 'notfound' };
  try {
    const b = DriveApp.getFileById(d.file).getBlob();
    return { ok: true, data: 'data:' + (b.getContentType() || 'image/jpeg') + ';base64,' + Utilities.base64Encode(b.getBytes()) };
  } catch (e) { return { ok: false, error: 'image' }; }
}
// شغّلها مرة من المحرر بعد ما شيت «فواتير المشتريات» يتشارك مع الحساب ده (مشاهدة بس، فمش هيقدر يكتب فيه): بتاخد إذن الشيتات وتتأكد إنها شايفاه
function purCheck() {
  PropertiesService.getScriptProperties().deleteProperty('PUR_SHEET');
  const ss = purSS_();
  const t = purRows_(ss, 'الفواتير');
  Logger.log('✅ شايف شيت المشتريات: ' + ss.getName() + ' · ' + t.rows.length + ' فاتورة');
}
// أسامي المحلات اللي في المشتريات (لإعدادات تطبيق الورديات)
function purStores_(d) {
  const uid = uidOf_(d.idToken);
  if (!uid) return { ok: false, error: 'login' };
  const ur = req_('get', FS + '/users/' + uid);
  const u = ur.code === 200 ? fields_(ur.json) : {};
  if (['admin', 'support'].indexOf(u.role) < 0) return { ok: false, error: 'role' };
  let ss;
  try { ss = purSS_(); } catch (e) { return { ok: false, error: 'nosheet' }; }
  const t = purRows_(ss, 'الفواتير');
  const seen = {};
  t.rows.forEach(function (r) { const n = String(r[t.m['المحل']] || '').trim(); if (n) seen[n] = (seen[n] || 0) + 1; });
  return { ok: true, stores: Object.keys(seen).sort().map(function (n) { return { name: n, count: seen[n] }; }) };
}

// نفس التعديل على كل نسخ التحويل (كل فرع ليه نسخة)
function patchGroup_(mate, patch) {
  let docs = [mate];
  if (mate.group) {
    const r = req_('post', FS + ':runQuery', { structuredQuery: { from: [{ collectionId: 'walletIn' }], where: { fieldFilter: { field: { fieldPath: 'group' }, op: 'EQUAL', value: { stringValue: mate.group } } } } });
    const g = (r.json || []).filter(function (x) { return x.document; }).map(function (x) { return { name: x.document.name }; });
    if (g.length) docs = g;
  }
  const mask = Object.keys(patch).map(function (f) { return 'updateMask.fieldPaths=' + f; }).join('&');
  docs.forEach(function (d) { req_('patch', 'https://firestore.googleapis.com/v1/' + d.name + '?' + mask, { fields: toFields_(patch) }); });
}
// مفتاح سري للزرار اللي في الإشعار: محدش يقدر يعلّم تحويل «شخصي» غير من الإشعار نفسه.
function actToken_(group) {
  const props = PropertiesService.getScriptProperties();
  let sec = props.getProperty('ACT_SECRET');
  if (!sec) { sec = Utilities.getUuid() + Utilities.getUuid(); props.setProperty('ACT_SECRET', sec); }
  return Utilities.computeHmacSha256Signature(String(group), sec).map(function (b) { return ((b + 256) % 256).toString(16).padStart(2, '0'); }).join('').slice(0, 32);
}
function personalFromNote_(group, token) {
  if (!group || !token || token !== actToken_(group)) return { ok: false, error: 'bad token' };
  const r = req_('post', FS + ':runQuery', { structuredQuery: { from: [{ collectionId: 'walletIn' }], where: { fieldFilter: { field: { fieldPath: 'group' }, op: 'EQUAL', value: { stringValue: String(group) } } } } });
  const docs = (r.json || []).filter(function (x) { return x.document; }).map(function (x) { const f = fields_(x.document); f.name = x.document.name; return f; });
  if (!docs.length) return { ok: false, error: 'not found' };
  const taken = docs.filter(function (x) { return x.status === 'claimed'; })[0];
  if (taken) return { ok: false, claimed: true, by: taken.claimedByName || 'الكاشير', amount: taken.amount };
  if (docs.every(function (x) { return x.status === 'personal'; })) return { ok: true, already: true, amount: docs[0].amount };
  const now = Date.now();
  docs.forEach(function (x) {
    if (['new', 'big', 'expired'].indexOf(x.status) < 0) return;
    req_('patch', 'https://firestore.googleapis.com/v1/' + x.name + '?updateMask.fieldPaths=status&updateMask.fieldPaths=decidedByName&updateMask.fieldPaths=decidedAtMs',
      { fields: toFields_({ status: 'personal', decidedByName: 'صاحب المحل (من الإشعار)', decidedAtMs: now }) });
  });
  return { ok: true, amount: docs[0].amount };
}
// ───────── إذن القفل بدري (الوردية الليلية) ─────────
// الكاشير بيكتب على الوردية earlyAskStatus = pending، والمدير/الأونر بيوافق من زرار الإشعار أو من التطبيق،
// والدعم/الإدارة من التطبيق في الحالات القهرية. الموافقة بتتكتب هنا بس (مع اسم اللي سمح).
function allowEarly_(shiftId, uid) {
  if (!shiftId || !uid) return { ok: false, error: 'login' };
  const ur = req_('get', FS + '/users/' + uid);
  const u = ur.code === 200 ? fields_(ur.json) : {};
  const sr = req_('get', FS + '/shifts/' + encodeURIComponent(shiftId));
  if (sr.code !== 200) return { ok: false, error: 'الوردية مش موجودة' };
  const sh = fields_(sr.json);
  const shops = (ur.json && ur.json.fields && ur.json.fields.shopIds && ur.json.fields.shopIds.arrayValue && ur.json.fields.shopIds.arrayValue.values || []).map(function (v) { return v.stringValue; });
  const can = !u.disabled && (['admin', 'support'].indexOf(u.role) >= 0 || (['owner', 'manager'].indexOf(u.role) >= 0 && shops.indexOf(sh.shopId) >= 0));
  if (!can) return { ok: false, error: 'مالكش صلاحية تسمح بالقفل في المحل ده' };
  if (sh.earlyAskStatus === 'ok') return { ok: true, already: true, by: sh.earlyAskBy || '', cashier: sh.cashierName || '' };
  if (sh.earlyAskStatus !== 'pending') return { ok: false, error: 'مفيش طلب قفل بدري مستني على الوردية دي' };
  const patch = { earlyAskStatus: 'ok', earlyAskBy: u.name || '', earlyAskByUid: uid, earlyAskByRole: u.role || '', earlyAskDecidedMs: Date.now() };
  const mask = Object.keys(patch).map(function (f) { return 'updateMask.fieldPaths=' + f; }).join('&');
  const r = req_('patch', FS + '/shifts/' + encodeURIComponent(shiftId) + '?' + mask, { fields: toFields_(patch) });
  if (r.code !== 200) return { ok: false, error: 'حصلت مشكلة · جرّب تاني' };
  return { ok: true, by: u.name || '', cashier: sh.cashierName || '' };
}
function toFields_(o) {
  const out = {};
  Object.keys(o).forEach(function (k) {
    const v = o[k];
    if (v === null || v === undefined) out[k] = { nullValue: null };
    else if (typeof v === 'boolean') out[k] = { booleanValue: v };
    else if (typeof v === 'number') out[k] = Number.isInteger(v) ? { integerValue: String(v) } : { doubleValue: v };
    else out[k] = { stringValue: String(v) };
  });
  return out;
}

function getImg_(body) {
  if (!/^shifts\/[^/]+\/photos\/[^/]+$/.test(body.path || '') || !body.idToken) return { ok: false, error: 'bad request' };
  const r = UrlFetchApp.fetch(FS + '/' + body.path, { headers: { Authorization: 'Bearer ' + body.idToken }, muteHttpExceptions: true });
  if (r.getResponseCode() !== 200) return { ok: false, error: 'denied' };
  const p = fields_(JSON.parse(r.getContentText()));
  if (p.data) return { ok: true, data: p.data };
  if (!p.driveId) return { ok: false, error: 'no file' };
  try {
    const file = DriveApp.getFileById(p.driveId);
    if (file.isTrashed()) return { ok: false, error: 'deleted' };
    return { ok: true, data: 'data:' + (file.getMimeType() || 'image/jpeg') + ';base64,' + Utilities.base64Encode(file.getBlob().getBytes()) };
  } catch (err) { return { ok: false, error: 'deleted' }; }
}

// ───────── حساب صاحب المحل في البدر (سيستم البيع) ─────────
// صاحب المحل ليه حساب عميل في البدر بتاع كل محل من محلاته. بيختاره مرة من Owners (posLink)، والسيرفر بيدخل البدر
// بأكونت المحل اللي في تاب «ربط برامج البيع» بشيت «دليل الموظفين» (قراية بس) ويجيب «كشف حساب العميل».
// الباسوردات بتفضل هنا على السيرفر ومبتنزلش على أي موبايل.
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
// المحلات اللي ليها بدر: الاسم واللينك والأكونت (متخزنة نص ساعة)
function posConns_() {
  const cache = CacheService.getScriptCache();
  const c = cache.get('posConns');
  if (c) return JSON.parse(c);
  const sh = posSS_().getSheetByName('ربط برامج البيع');
  if (!sh || sh.getLastRow() < 2) return [];
  const v = sh.getRange(1, 1, sh.getLastRow(), sh.getLastColumn()).getValues();
  const m = {}; v[0].forEach(function (h, i) { m[String(h).trim()] = i; });
  const g = function (r, k) { return k in m ? String(r[m[k]] || '').trim() : ''; };
  const list = v.slice(1).map(function (r) { return { name: g(r, 'الفرع'), url: g(r, 'رابط البرنامج'), user: g(r, 'اسم المستخدم'), pass: g(r, 'كلمة السر') }; })
    .filter(function (x) { return x.name && /^https?:\/\//.test(x.url) && x.user && x.pass; });
  cache.put('posConns', JSON.stringify(list), 1800);
  return list;
}
function posKey_(s) { return normShop_(s).replace(/^فرع/, ''); }
// المحل في الورديات ← البدر بتاعه. لو صاحب المحل اختار الصف بنفسه (posName) ده اللي بيمشي،
// غير كده بالاسم (اسم المشتريات أو اسم المحل): الأول نفس الاسم بالظبط، وبعدين لو اسم واحد بس جوه التاني
// (زي «الحوامدية» و«فرع الحوامدية»)
function posConnFor_(shop) {
  const conns = posConns_();
  if (shop.posName) return conns.filter(function (c) { return posKey_(c.name) === posKey_(shop.posName); })[0] || null;
  const keys = [shop.purchasesName, shop.name].filter(Boolean).map(posKey_).filter(Boolean);
  for (let i = 0; i < keys.length; i++) {
    const hit = conns.filter(function (c) { return posKey_(c.name) === keys[i]; })[0];
    if (hit) return hit;
  }
  for (let i = 0; i < keys.length; i++) {
    const k = keys[i];
    const near = conns.filter(function (c) { const n = posKey_(c.name); return n.length > 2 && k.length > 2 && (n.indexOf(k) >= 0 || k.indexOf(n) >= 0); });
    const names = near.map(function (c) { return posKey_(c.name); }).filter(function (x, j, a) { return a.indexOf(x) === j; });
    if (names.length === 1) return near[0];
  }
  return null;
}
function posBase_(c) { return c.url.split('?')[0].replace(/[^\/]*$/, ''); }
// طلب بالكوكيز اللي معانا، وبنمشي ورا التحويلات بإيدنا علشان نلم الكوكيز
function posFetch_(jar, url, form) {
  for (let i = 0; i < 8; i++) {
    const opt = { method: form ? 'post' : 'get', followRedirects: false, muteHttpExceptions: true, headers: { Cookie: Object.keys(jar).map(function (k) { return k + '=' + jar[k]; }).join('; ') } };
    if (form) opt.payload = form;
    const r = UrlFetchApp.fetch(url, opt);
    const h = r.getAllHeaders();
    let sc = h['Set-Cookie'] || h['set-cookie'] || [];
    if (!Array.isArray(sc)) sc = [sc];
    sc.forEach(function (x) { const p = String(x).split(';')[0]; const k = p.indexOf('='); if (k > 0) jar[p.slice(0, k).trim()] = p.slice(k + 1); });
    const code = r.getResponseCode();
    if (code >= 300 && code < 400) {
      const loc = h.Location || h.location;
      url = /^https?:/.test(loc) ? loc : url.replace(/^(https?:\/\/[^\/]+).*$/, '$1') + (loc.charAt(0) === '/' ? loc : '/' + loc);
      form = null; continue;
    }
    return { code: code, url: url, text: r.getContentText() };
  }
  throw new Error('redirects');
}
// دخول البدر (الصفحات القديمة + صفحات tools الجديدة)، والكوكيز بتتحفظ 20 دقيقة
function posLogin_(c) {
  const base = posBase_(c), jar = {};
  const r = posFetch_(jar, base + 'logincheck.php', { username: c.user, password: c.pass, lang: 'ar' });
  if (!(Number(r.text) > 0)) throw new Error('poslogin');
  const idx = posFetch_(jar, base + 'index.php');
  const m = idx.text.match(/tools\?user_id=([^&"']+)&(?:amp;)?shop_id=([^&"']+)/);
  if (m) posFetch_(jar, base + 'tools/?user_id=' + m[1] + '&shop_id=' + m[2] + '&language=ar&type=0&id=&url=purchase.index');
  CacheService.getScriptCache().put('posJar:' + md5_(base + c.user), JSON.stringify(jar), 1200);
  return jar;
}
function posGet_(c, path) {
  const base = posBase_(c);
  const ck = CacheService.getScriptCache().get('posJar:' + md5_(base + c.user));
  let jar = ck ? JSON.parse(ck) : posLogin_(c);
  let r = posFetch_(jar, base + path);
  if (/\/login(\.php)?(\?|$)/.test(r.url) || /id="loginform"/.test(r.text)) { jar = posLogin_(c); r = posFetch_(jar, base + path); }
  return r.text;
}
function posText_(h) {
  return String(h).replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#0?39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/\s+/g, ' ').trim();
}
function posAccess_(d, cachedShops) { return purAccess_(d.idToken, cachedShops); }
function posShop_(a, shopId) {
  if (!a.shops.some(function (s) { return s.id === shopId; })) return null;
  return a.docs[shopId] || null;
}
// محلاتك: مربوطة بالبدر ولا لأ، وحسابك فيها
function posShops_(d) {
  const a = posAccess_(d);
  if (a.error) return { ok: false, error: a.error };
  let err = '';
  const out = a.shops.map(function (s) {
    const shop = posShop_(a, s.id) || {};
    let c = null;
    try { c = posConnFor_(shop); } catch (e) { err = String(e.message || e); }
    return { shopId: s.id, shopName: s.name, connected: !!c, posName: c ? c.name : '', picked: !!shop.posName, account: a.linked[s.id] || null };
  });
  // أسامي البدر اللي في الشيت (من غير لينكات ولا باسوردات) علشان صاحب المحل يختار لو الاسم مختلف
  let choices = [];
  try { choices = posConns_().map(function (c) { return c.name; }).filter(function (x, i, a) { return a.indexOf(x) === i; }); } catch (e) { /* nosheet */ }
  return { ok: true, shops: out, choices: choices, error: err === 'nosheet' ? 'nosheet' : '' };
}
// صاحب المحل بيختار أنهي صف في «ربط برامج البيع» هو بدر المحل ده (فاضي = يرجع للاسم)
function posPick_(d) {
  const a = posAccess_(d);
  if (a.error) return { ok: false, error: a.error };
  if (['owner', 'admin', 'support'].indexOf(a.role) < 0) return { ok: false, error: 'role' };
  if (!posShop_(a, d.shopId)) return { ok: false, error: 'shop' };
  const name = String(d.posName || '').trim();
  if (name && !posConns_().some(function (c) { return c.name === name; })) return { ok: false, error: 'noconn' };
  const r = req_('patch', FS + '/shops/' + d.shopId + '?updateMask.fieldPaths=posName', { fields: { posName: { stringValue: name } } });
  if (r.code !== 200) return { ok: false, error: 'save' };
  CacheService.getScriptCache().remove('shopDoc_' + d.shopId);
  // الحساب اللي كان مربوط كان في بدر تاني: نفكّه
  if (a.linked[d.shopId]) { d.clientId = ''; posLink_(d); }
  return { ok: true };
}
// دوّر على اسمك في عملاء البدر بتاع المحل
function posFind_(d) {
  const a = posAccess_(d);
  if (a.error) return { ok: false, error: a.error };
  const shop = posShop_(a, d.shopId);
  if (!shop) return { ok: false, error: 'shop' };
  const c = posConnFor_(shop);
  if (!c) return { ok: false, error: 'noconn' };
  const q = posKey_(String(d.q || '')).replace(/^فرع/, '');
  if (q.length < 2) return { ok: true, list: [] };
  const h = posGet_(c, 'payments/receipt.php?type=1');
  const i = h.indexOf('id="clients_list"');
  if (i < 0) return { ok: false, error: 'noclients' };
  const blk = h.slice(i, h.indexOf('</select', i));
  const re = /<option[^>]*value="(\d+)"[^>]*balance="([^"]*)"[^>]*>([^<]*)/g;
  const out = []; let m;
  while ((m = re.exec(blk)) && out.length < 40) {
    const name = posText_(m[3]);
    if (normShop_(name).indexOf(q) >= 0) out.push({ id: m[1], name: name, balance: Number(m[2]) || 0 });
  }
  return { ok: true, list: out };
}
// اربط حسابك (أو فكّه لو clientId فاضي) — بيتحفظ على أكونتك في users/{uid}.posAccounts
function posLink_(d) {
  const a = posAccess_(d);
  if (a.error) return { ok: false, error: a.error };
  if (!posShop_(a, d.shopId)) return { ok: false, error: 'shop' };
  const linked = a.linked;
  if (d.clientId) linked[d.shopId] = { id: String(d.clientId), name: String(d.name || '') };
  else delete linked[d.shopId];
  const f = {};
  Object.keys(linked).forEach(function (k) { f[k] = { mapValue: { fields: toFields_({ id: String(linked[k].id), name: String(linked[k].name || '') }) } }; });
  const r = req_('patch', FS + '/users/' + a.uid + '?updateMask.fieldPaths=posAccounts', { fields: { posAccounts: { mapValue: { fields: f } } } });
  return r.code === 200 ? { ok: true } : { ok: false, error: 'save' };
}
// كشف حسابك في كل محل مربوط، آخر [days] يوم
function posSheet_(d) {
  const a = posAccess_(d);
  if (a.error) return { ok: false, error: a.error };
  const days = Math.min(Math.max(Number(d.days) || 7, 1), 62);
  const day = function (ms) { return Utilities.formatDate(new Date(ms), 'Africa/Cairo', 'yyyy-MM-dd'); };
  const from = day(Date.now() - (days - 1) * 86400000), to = day(Date.now());
  const out = [];
  a.shops.filter(function (s) { return a.linked[s.id] && a.linked[s.id].id; }).forEach(function (s) {
    const acc = a.linked[s.id];
    const one = { shopId: s.id, shopName: s.name, clientId: acc.id, client: acc.name, rows: [] };
    try {
      const shop = posShop_(a, s.id) || {};
      const c = posConnFor_(shop);
      if (!c) { one.error = 'noconn'; out.push(one); return; }
      const h = posGet_(c, 'tools/clients/balance-sheet/' + encodeURIComponent(acc.id) + '?from=' + from + '&to=' + to);
      const t = h.indexOf('<tbody') >= 0 ? h.slice(h.indexOf('<tbody')) : h;
      const prev = h.match(/رصيد سابق:[\s\S]*?<td>\s*(-?[\d.,]+)/);
      one.prev = prev ? Number(prev[1].replace(/,/g, '')) : null;
      (t.match(/<tr[^>]*>[\s\S]*?<\/tr>/g) || []).forEach(function (tr) {
        const cells = (tr.match(/<td[^>]*>[\s\S]*?<\/td>/g) || []).map(posText_);
        if (cells.length < 6 || !/^\d+$/.test(cells[0]) || !/^\d{4}-\d{2}-\d{2}/.test(cells[1])) return;
        const n = function (x) { return Number(String(x || '').replace(/,/g, '')) || 0; };
        if (cells.length >= 8 && /^\d{4}-\d{2}-\d{2}/.test(cells[2])) {
          // البدر الجديد (modern): م · تاريخ السيرفر · التاريخ · صادر له · مدفوع منه · الرصيد · البيان · الخزنة · نوع الخزنة · … ملاحظات
          one.rows.push({ at: cells[1], day: cells[2], to: n(cells[3]), from: n(cells[4]), balance: n(cells[5]), what: cells[6], safe: cells[7], notes: cells.length > 10 ? cells[10] : (cells.length > 9 ? cells[9] : '') });
        } else {
          // البدر القديم (زي الدواجن): م · التاريخ · صادر له · مدفوع منه · الرصيد · البيان · ملاحظات — من غير وقت ولا خزنة
          one.rows.push({ at: cells[1], day: cells[1].slice(0, 10), to: n(cells[2]), from: n(cells[3]), balance: n(cells[4]), what: cells[5], safe: '', notes: cells[6] || '' });
        }
      });
      one.balance = one.rows.length ? one.rows[one.rows.length - 1].balance : one.prev;
    } catch (e) { one.error = String(e.message || e) === 'poslogin' ? 'poslogin' : 'pos'; }
    out.push(one);
  });
  return { ok: true, from: from, to: to, shops: out };
}

// ───────── تقرير أبو سمرة اليومي (التحصيل اليومي) لصاحب كل محل ─────────
// التقرير بيتعمل ويتحفظ في «إدارة أبو سمرة» (سكريبت «دليل الموظفين»، السحب الليلي 1:30 بيقفل امبارح لكل الفروع).
// السيرفر هنا بيدخل هناك بأكونت الداش بورد (من غير ما صاحب المحل يسجّل دخول)، بيقرا المحفوظ بس (colInit + colSaved)،
// وبيدّي كل أونر/مدير أرقام محلاته هو بس. الأكونت: خصائص السكريبت ABO_USER / ABO_PASS لو موجودين،
// غير كده أول أكونت نشط «الكل» في تاب «الموظفين» بشيت «دليل الموظفين» (قراية بس، والباسورد مبينزلش على أي موبايل).
const ABO_API = 'https://script.google.com/macros/s/AKfycbxUjxuVtROKO7MrxHtmBfzOxsjgwgfvWMVodCHxUdxuFszmgTyWMQFavjt82iJ8U0s/exec';
function aboFetch_(action, data) {
  const r = UrlFetchApp.fetch(ABO_API + '?action=' + action + '&data=' + encodeURIComponent(JSON.stringify(data || {})), { muteHttpExceptions: true, followRedirects: true });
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
// طلب بتوكن الداش بورد (متخزن 5 ساعات، والجلسة هناك 6)، ولو خلصت ندخل تاني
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
// فرع التقرير اللي هو المحل ده: اسم البدر المختار، صف «ربط برامج البيع»، اسم المشتريات، اسم المحل
function aboStoreFor_(shop, stores) {
  let c = null; try { c = posConnFor_(shop); } catch (e) {}
  const keys = [shop.posName, c && c.name, shop.purchasesName, shop.name].filter(Boolean).map(posKey_).filter(function (k) { return k.length > 1; });
  for (let i = 0; i < keys.length; i++) { const hit = stores.filter(function (s) { return posKey_(s) === keys[i]; })[0]; if (hit) return hit; }
  for (let i = 0; i < keys.length; i++) {
    const near = stores.filter(function (s) { const n = posKey_(s); return n.length > 2 && (n.indexOf(keys[i]) >= 0 || keys[i].indexOf(n) >= 0); });
    if (near.length === 1) return near[0];
  }
  return '';
}
// d: { idToken, from, to } ← لكل محل من محلاتك اللي في التقرير: النسبة وأيام الفترة المحفوظة
function aboCol_(d) {
  const a = posAccess_(d);
  if (a.error) return { ok: false, error: a.error };
  const ok = function (x) { return /^\d{4}-\d{2}-\d{2}$/.test(String(x || '')); };
  const yest = Utilities.formatDate(new Date(Date.now() - 86400000), 'Africa/Cairo', 'yyyy-MM-dd');
  const to = ok(d.to) ? String(d.to) : yest, from = ok(d.from) && d.from <= to ? String(d.from) : to;
  if ((new Date(to) - new Date(from)) / 86400000 > 62) return { ok: false, error: 'range' };
  const cache = CacheService.getScriptCache();
  let init, saved;
  try {
    init = JSON.parse(cache.get('aboInit') || 'null');
    if (!init) { const j = aboCall_('colInit', {}); init = { stores: j.stores || [], pcts: j.pcts || {}, def: j.def || 90 }; cache.put('aboInit', JSON.stringify(init), 1800); }
    const key = 'aboSaved_' + from + '_' + to;
    saved = JSON.parse(cache.get(key) || 'null');
    if (!saved) { const j = aboCall_('colSaved', { from: from, to: to }); saved = { days: j.days || [], rows: j.rows || {} }; const s = JSON.stringify(saved); if (s.length < 95000) cache.put(key, s, 600); }
  } catch (e) {
    const m = String(e.message || e);
    return { ok: false, error: m === 'nosheet' ? 'nosheet' : m === 'abouser' ? 'abouser' : /الاسم \(أو الإيميل\)|كلمة السر/.test(m) ? 'abologin' : /action غير معروف|مفتاح غلط/.test(m) ? 'abooff' : 'abo' };
  }
  const shops = [];
  a.shops.forEach(function (s) {
    const store = aboStoreFor_(posShop_(a, s.id) || { name: s.name }, init.stores);
    if (!store) return;
    const pct = Number(init.pcts[store]) || Number(init.def) || 90;
    const rows = (saved.rows[store] || []).map(function (x) { return { date: x.date, sales: +x.sales || 0, ret: +x.ret || 0, net: +x.net || 0, paid: +x.paid || 0, final: !!x.final }; });
    shops.push({ shopId: s.id, shopName: s.name, store: store, pct: pct, rows: rows });
  });
  return { ok: true, from: from, to: to, days: saved.days, shops: shops };
}

// ───────── 💰 الموقف المالي: الصافي زاد أو قل ليه (لمدير المحل وصاحبه، محله هو بس) ─────────
// البدر بياخد صورة «الموقف المالي» كل يوم الساعة 4 الفجر (بعد ما المحلات تقفل). فالفرق بين صف يوم D وصف يوم D+1
// هو شغل يوم D من 4 الفجر لـ 4 الفجر. السيرفر بيدخل بدر المحل بأكونت «ربط برامج البيع» (قراية بس) وبيجيب:
// صورتين الموقف المالي، صافي الربح (report7)، المبيعات (report9)، المصروفات بالوقت، سندات الموردين والعملاء،
// المشتريات ومرتجعاتها، التعديل المباشر على الكميات، وفواتير البيع بالوقت علشان بيع ما بعد نص الليل يتحسب في يومه الصح.
// d: { idToken, shopId, day: 'yyyy-MM-dd' (فاضي = آخر يوم اتقفل) }
// ───────── الأصناف المحذوفة من فواتير البيع ─────────
// تقرير البدر «الأصناف المحذوفة من فواتير البيع» (tools/newreport/items/bill-removed-items): كل صنف الكاشير شاله من فاتورة
// قبل ما يقفلها: الوقت بالثانية، الكاشير، الصنف، الوحدة، الكمية، ورقم الفاتورة. Owners بيعرضه وبيبعت إشعار بالجديد
// علشان صاحب المحل يراجع على الكاميرا. السيرفر بيدخل بدر المحل بأكونت «ربط برامج البيع» (قراية بس).
const REM_PATH = 'tools/newreport/items/bill-removed-items';
// الدخول هنا بيتجدد مع كل استعمال (posJarT)، فتشييك كل ربع ساعة مايدخلش من الأول كل مرة. باقي الصفحات ليها posJar لوحدها
function posUrl_(c, url, form) {
  const base = posBase_(c), cache = CacheService.getScriptCache(), id = md5_(base + c.user);
  const ck = cache.get('posJarT:' + id) || cache.get('posJar:' + id);
  let jar = ck ? JSON.parse(ck) : posLogin_(c);
  let r = posFetch_(jar, url, form);
  if (/\/login(\.php)?(\?|$)/.test(r.url) || /id="loginform"/.test(r.text) || (form && !String(r.text).trim())) { jar = posLogin_(c); r = posFetch_(jar, url, form); }
  cache.put('posJarT:' + id, JSON.stringify(jar), 3000);
  return r;
}
function remAttr_(tag, k) { const m = String(tag).match(new RegExp('\\s' + k + '\\s*=\\s*(?:"([^"]*)"|\'([^\']*)\'|([^\\s>]+))', 'i')); return m ? (m[1] != null ? m[1] : m[2] != null ? m[2] : m[3]) : null; }
function remDecode_(s) { return String(s == null ? '' : s).replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#0?39;/g, "'"); }
// فورمة البحث اللي فوق التقرير: الحقول بقيمها الافتراضية، وأنهي حقلين هما «من تاريخ» و«إلى تاريخ»
function remForm_(h) {
  const forms = String(h).match(/<form[\s\S]*?<\/form>/gi) || [];
  const f = forms.filter(function (x) { return /\d{4}-\d{2}-\d{2}|type=["']?date|from|date/i.test(x) && !/logout/i.test(x); })[0];
  if (!f) return null;
  const open = f.match(/<form[^>]*>/i)[0];
  const fields = [], dates = [], named = [];
  (f.match(/<input[^>]*>/gi) || []).forEach(function (t) {
    const name = remAttr_(t, 'name'); if (!name) return;
    const type = (remAttr_(t, 'type') || 'text').toLowerCase();
    if (/^(submit|button|image|reset|file)$/.test(type)) return;
    if (/^(checkbox|radio)$/.test(type) && !/\schecked/i.test(t)) return;
    const v = remDecode_(remAttr_(t, 'value') || '');
    fields.push([name, v]);
    if (type === 'date' || /^\d{4}-\d{2}-\d{2}/.test(v)) dates.push(fields.length - 1);
    else if (type !== 'hidden' && /(^|[_\-\[])(from|to|start|end)([_\-\]]|$)|date/i.test(name) && !/bill|invoice|token/i.test(name)) named.push(fields.length - 1);
  });
  if (dates.length < 2) named.forEach(function (i) { if (dates.length < 2 && dates.indexOf(i) < 0) dates.push(i); });
  dates.sort(function (x, y) { return x - y; });
  (f.match(/<select[\s\S]*?<\/select>/gi) || []).forEach(function (s) {
    const name = remAttr_(s.match(/<select[^>]*>/i)[0], 'name'); if (!name) return;
    const opts = s.match(/<option[^>]*>/gi) || [];
    const sel = opts.filter(function (o) { return /\sselected/i.test(o); })[0] || opts[0];
    fields.push([name, sel ? remDecode_(remAttr_(sel, 'value') || '') : '']);
  });
  return { method: (remAttr_(open, 'method') || 'get').toLowerCase(), action: remDecode_(remAttr_(open, 'action') || ''), fields: fields, dates: dates };
}
function remAbs_(base, cur, action) {
  if (!action) return cur.split('?')[0];
  if (/^https?:/.test(action)) return action;
  if (action.charAt(0) === '/') return base.replace(/^(https?:\/\/[^\/]+).*$/, '$1') + action;
  return cur.split('?')[0].replace(/[^\/]*$/, '') + action;
}
function remQuery_(fields) { return fields.map(function (f) { return encodeURIComponent(f[0]) + '=' + encodeURIComponent(f[1]); }).join('&'); }
// جدول التقرير ← صفوف. الأعمدة بالعنوان (ولو مش لاقيها: # | التاريخ | المستخدم | الصنف | الوحدة | الكمية | الفاتورة)
function remRows_(h) {
  const tables = String(h).match(/<table[\s\S]*?<\/table>/gi) || [];
  const t = tables.filter(function (x) { return /اسم الصنف/.test(x); })[0] || tables[0] || '';
  const heads = (((t.match(/<thead[\s\S]*?<\/thead>/i) || [])[0] || (t.match(/<tr[\s\S]*?<\/tr>/i) || [''])[0]).match(/<th[^>]*>[\s\S]*?<\/th>/gi) || []).map(posText_);
  const col = function (re, def) { for (let i = 0; i < heads.length; i++) if (re.test(heads[i])) return i; return def; };
  const ix = { at: col(/تاريخ|الوقت/, 1), user: col(/المستخدم|الكاشير/, 2), item: col(/الصنف/, 3), unit: col(/الوحد/, 4), qty: col(/كمي/, 5), bill: col(/فاتور/, 6) };
  const out = [];
  (t.match(/<tr[\s\S]*?<\/tr>/gi) || []).forEach(function (tr) {
    const cells = (tr.match(/<td[^>]*>[\s\S]*?<\/td>/gi) || []).map(posText_);
    if (cells.length < 5) return;
    const at = cells[ix.at] || '';
    if (!/^\d{4}-\d{2}-\d{2}/.test(at)) return;
    out.push({ at: at.slice(0, 19), user: cells[ix.user] || '', item: cells[ix.item] || '', unit: cells[ix.unit] || '', qty: Number(String(cells[ix.qty] || '').replace(/,/g, '')) || 0, bill: cells[ix.bill] || '' });
  });
  return out;
}
// فورمة البحث بتتحفظ 6 ساعات، فالتشييك المتكرر بيطلب التقرير على طول. لو الرد مش مظبوط بنمسح المحفوظ ونعيد مرة من الأول
function remShop_(c, from, to) {
  const cache = CacheService.getScriptCache(), id = md5_(posBase_(c) + c.user), k = 'remForm_' + id;
  const saved = JSON.parse(cache.get(k) || 'null');
  if (saved) { const r = remRead_(c, from, to, saved); if (r.table && r.dateOk) return r; cache.remove(k); }
  const r = remRead_(c, from, to, null);
  if (!r.table) cache.remove('posJarT:' + id);
  else if (r.dateOk && r.form) cache.put(k, JSON.stringify(r.form), 21600);
  return r;
}
function remRead_(c, from, to, saved) {
  const base = posBase_(c), url0 = base + REM_PATH;
  const first = saved ? { url: saved.url } : posUrl_(c, url0);
  if (first.code === 404) throw new Error('noreport');
  const f = saved ? saved.f : remForm_(first.text);
  let pages = [];
  let dateOk = false, how = '';
  if (f && f.dates.length) {
    const fields = f.fields.slice();
    fields[f.dates[0]] = [fields[f.dates[0]][0], from];
    if (f.dates.length > 1) fields[f.dates[1]] = [fields[f.dates[1]][0], to];
    const url = remAbs_(base, first.url, f.action);
    const r = f.method === 'post' ? posUrl_(c, url, fields.reduce(function (o, x) { o[x[0]] = x[1]; return o; }, {})) : posUrl_(c, url + (url.indexOf('?') >= 0 ? '&' : '?') + remQuery_(fields));
    pages.push(r.text); how = f.method;
    const back = remForm_(r.text);
    dateOk = !!(back && back.dates.length && back.fields[back.dates[0]][1].slice(0, 10) === from);
    // الصفحات التانية (لو التقرير متقسّم)
    if (f.method !== 'post') {
      let max = 1; (r.text.match(/[?&](?:amp;)?page=(\d+)/g) || []).forEach(function (m) { max = Math.max(max, Number(m.replace(/\D/g, ''))); });
      for (let p = 2; p <= Math.min(max, 25); p++) pages.push(posUrl_(c, url + (url.indexOf('?') >= 0 ? '&' : '?') + remQuery_(fields) + '&page=' + p).text);
    }
  } else {
    // مفيش فورمة واضحة: نجرّب الأسامي المعروفة
    const r = posUrl_(c, url0 + '?from=' + from + '&to=' + to + '&date_from=' + from + '&date_to=' + to + '&start_date=' + from + '&end_date=' + to);
    pages.push(r.text); how = 'guess';
  }
  const seen = {}, rows = [];
  pages.forEach(function (p) { remRows_(p).forEach(function (x) {
    const k = [x.at, x.bill, x.item, x.qty, x.unit].join('|');
    if (seen[k] || x.at.slice(0, 10) < from || x.at.slice(0, 10) > to) return;
    seen[k] = 1; rows.push(x);
  }); });
  rows.sort(function (a, b) { return a.at < b.at ? 1 : a.at > b.at ? -1 : 0; });
  const keep = f && f.method !== 'post' && f.dates.length === 2 && !f.fields.some(function (x) { return /token/i.test(x[0]); });
  return { rows: rows, dateOk: dateOk, how: how, table: /اسم الصنف/.test(pages.join('')), form: keep ? { url: first.url, f: f } : null };
}
function posRemoved_(d) {
  const a = posAccess_(d, !d.fresh);
  if (a.error) return { ok: false, error: a.error };
  const today = finDay_(Date.now());
  const ok = function (x) { return /^\d{4}-\d{2}-\d{2}$/.test(String(x || '')); };
  let from = ok(d.from) ? String(d.from) : today, to = ok(d.to) ? String(d.to) : today;
  if (to > today) to = today;
  if (from > to) from = to;
  if (from < finDay_(Date.now() - 62 * 86400000)) from = finDay_(Date.now() - 62 * 86400000);
  const cache = CacheService.getScriptCache();
  const out = [];
  a.shops.filter(function (s) { return !d.shopId || s.id === d.shopId; }).forEach(function (s) {
    const one = { shopId: s.id, shopName: s.name, rows: [] };
    const ck = 'rem1_' + s.id + '_' + from + '_' + to;
    const hit = d.fresh ? null : cache.get(ck);
    if (hit) { out.push(JSON.parse(hit)); return; }
    try {
      const c = posConnFor_(posShop_(a, s.id) || {});
      if (!c) { one.error = 'noconn'; out.push(one); return; }
      const r = remShop_(c, from, to);
      one.rows = r.rows; one.dateOk = r.dateOk; one.how = r.how;
      if (!r.table) one.error = 'format';
      const txt = JSON.stringify(one);
      if (!one.error && txt.length < 95000) cache.put(ck, txt, to < today ? 21600 : 90);
    } catch (e) { const m = String(e.message || e); one.error = m === 'poslogin' || m === 'nosheet' || m === 'noreport' ? m : 'pos'; }
    out.push(one);
  });
  return { ok: true, from: from, to: to, shops: out };
}
function posPost_(c, path, form) {
  const base = posBase_(c);
  const ck = CacheService.getScriptCache().get('posJar:' + md5_(base + c.user));
  let jar = ck ? JSON.parse(ck) : posLogin_(c);
  let r = posFetch_(jar, base + path, form);
  // الصفحات القديمة بترجع فاضي (أو صفحة الدخول) لما الجلسة تخلص
  if (!String(r.text).trim() || /\/login(\.php)?(\?|$)/.test(r.url) || /id="loginform"/.test(r.text)) { jar = posLogin_(c); r = posFetch_(jar, base + path, form); }
  return r.text;
}
// كل التقارير مرة واحدة على التوازي (UrlFetchApp.fetchAll) بكوكيز الجلسة؛ لو الجلسة خلصت ندخل تاني ونعيد مرة
// reqs: { key: [path, form|null] } ← { key: text }
function posBatch_(c, reqs) {
  const base = posBase_(c), keys = Object.keys(reqs);
  const cache = CacheService.getScriptCache();
  let jar = JSON.parse(cache.get('posJar:' + md5_(base + c.user)) || 'null') || posLogin_(c);
  const go = function () {
    const ck = Object.keys(jar).map(function (k) { return k + '=' + jar[k]; }).join('; ');
    return UrlFetchApp.fetchAll(keys.map(function (k) {
      const o = { url: base + reqs[k][0], method: reqs[k][1] ? 'post' : 'get', followRedirects: false, muteHttpExceptions: true, headers: { Cookie: ck } };
      if (reqs[k][1]) o.payload = reqs[k][1];
      return o;
    }));
  };
  let res = go();
  const bad = function (r) { const code = r.getResponseCode(); return (code >= 300 && code < 400) || code === 401 || code === 419 || !String(r.getContentText()).trim() || /id="loginform"/.test(r.getContentText()); };
  // صفحة واحدة فاضية ممكن تكون طبيعي (يوم مفيهوش بيع)؛ نعيد الدخول بس لو أي صفحة اتحولت للدخول، أو أغلبها فاضي
  const redirected = res.some(function (r) { const code = r.getResponseCode(); return code >= 300 && code < 400; });
  if (redirected || res.filter(bad).length > keys.length / 2) { jar = posLogin_(c); res = go(); }
  const out = {};
  keys.forEach(function (k, i) { out[k] = res[i].getResponseCode() < 300 ? res[i].getContentText() : ''; });
  return out;
}
function finRows_(h) {
  return (String(h).match(/<tr[\s\S]*?<\/tr>/gi) || []).map(function (tr) {
    return (tr.match(/<t[dh][^>]*>[\s\S]*?<\/t[dh]>/gi) || []).map(posText_);
  }).filter(function (r) { return r.length; });
}
function finNum_(x) { const v = Number(String(x == null ? '' : x).replace(/[,\s]/g, '').replace(/ج.*$/, '')); return isNaN(v) ? 0 : v; }
function finDay_(ms) { return Utilities.formatDate(new Date(ms), 'Africa/Cairo', 'yyyy-MM-dd'); }
function finNext_(day) { const p = day.split('-').map(Number); return finDay_(Date.UTC(p[0], p[1] - 1, p[2], 12) + 86400000); }
function finSlash_(day) { return day.replace(/-/g, '/'); }
// الموقف المالي: صف لكل يوم
function finSnaps_(h) {
  const out = {};
  finRows_(h).forEach(function (r) {
    const i = r.findIndex(function (x) { return /^\d{4}-\d{2}-\d{2}$/.test(x); });
    if (i < 0 || r.length < i + 7) return;
    out[r[i]] = { khazn: finNum_(r[i + 1]), clients: finNum_(r[i + 2]), stock: finNum_(r[i + 3]), total: finNum_(r[i + 4]), sup: finNum_(r[i + 5]), net: finNum_(r[i + 6]) };
  });
  return out;
}
// صافي الربح لليوم (report7): كل رقم في خلية ليها class و data-value
function finProfit_(h) {
  const g = function (cls) { const m = String(h).match(new RegExp("class=['\"]" + cls + "['\"][^>]*data-value=['\"]([-\\d.]+)")); return m ? Number(m[1]) : 0; };
  return { gross: g('earn'), income: g('import'), purDisc: g('purchase_discount'), supDisc: g('supplierDisc'), expenses: g('spend'), perish: g('depreciation'), cliDisc: g('clientDisc'), net: g('total_net') };
}
// المبيعات والمرتجع (report9)
function finSales_(h) {
  const isD = function (y) { return /^\d{4}\/\d{2}\/\d{2}$/.test(y); };
  const r = finRows_(h).filter(function (x) { return x.some(isD); })[0];
  if (!r) return { sales: 0, ret: 0 };
  const i = r.findIndex(isD);
  return { sales: finNum_(r[i + 1]), ret: finNum_(r[i + 3]) };
}
// المصروفات بوقت تسجيلها
function finSpends_(h) {
  return finRows_(h).filter(function (r) { return /^\d+$/.test(r[0]) && /^\d{4}-\d{2}-\d{2}$/.test(r[1] || ''); }).map(function (r) {
    return { date: r[1], at: /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}/.test(r[2]) ? r[2].slice(0, 16) : '', item: r[3], amount: finNum_(r[4]), safe: r[6] || '', note: r.length > 9 ? r[r.length - 1] : (r[8] || '') };
  });
}
function finSpendForm_(day) { return { type: 'Period', spend_item: '0', date_start: finSlash_(day), date_end: finSlash_(day), mony_info: '0', user_id: '' }; }
// سندات القبض والصرف (users: 0 موردين · 1 عملاء)
function finVPath_(users, day) { return 'tools/collection/clients-safe?type=2&users=' + users + '&' + (users ? 'client%5B%5D=0' : 'supplier%5B%5D=0') + '&safe_point=0&from=' + day + '&to=' + day; }
function finVouchers_(h) {
  return finRows_(h).filter(function (r) { return /^\d+$/.test(r[0]) && r.length >= 8; }).map(function (r) {
    return { name: r[1], inn: finNum_(r[2]), out: finNum_(r[3]), kind: r[4], note: r[5].replace(/\s*تعديل$/, ''), safe: r[6] };
  });
}
// فواتير المشتريات / المرتجعات بتاريخ اليوم. صفحة المشتريات فيها عمود مخفي (رقم داخلي) قبل رقم الفاتورة
function finBills_(h, day, seen, out) {
  const rows = finRows_(h).filter(function (r) { return /^\d{4}-\d{2}-\d{2}$/.test(r[0]); });
  rows.forEach(function (r) {
    const o = /^-?[\d.,]+$/.test(r[3] || '') ? 0 : 1;
    if (r[0] === day && !seen[r[1 + o]]) { seen[r[1 + o]] = 1; out.push({ no: r[1 + o], supplier: r[2 + o], total: finNum_(r[3 + o]) }); }
  });
  return rows.length ? rows[rows.length - 1][0] : '';
}
// تعديل مباشر على كميات الأصناف (بيغيّر قيمة المخزون من غير فاتورة): الصنف، قبل، بعد، مين، إمتى
// «مقدار التغير» في التقرير من غير إشارة، فالفرق الحقيقي = بعد − قبل
function finEdits_(h) {
  return finRows_(h).filter(function (r) { return /^\d+$/.test(r[0]) && r.length >= 6; }).map(function (r) {
    const at = (r.length > 6 && /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}/.test(r[6])) ? r[6].slice(0, 16) : '';
    return { item: r[1], before: finNum_(r[2]), after: finNum_(r[4]), delta: finR_(finNum_(r[4]) - finNum_(r[2])), by: r[5], at: at };
  });
}
// سعر شراء صنف بالاسم من صفحة الأصناف (toggle-pay-price)؛ null لو مش لاقيه أو السعر مش ظاهر للأكونت
function finPayPrice_(h, name) {
  const norm = function (x) { return String(x).replace(/\s+/g, ' ').trim(); };
  const rows = [];
  (String(h).match(/<tr[\s\S]*?<\/tr>/gi) || []).forEach(function (tr) {
    const n = tr.match(/class=["']toggle-name["'][^>]*>([\s\S]*?)<\/td>/), pp = tr.match(/class=["']toggle-pay-price["'][^>]*>([\s\S]*?)<\/td>/);
    if (n && pp && posText_(pp[1]) !== '') rows.push({ name: norm(posText_(n[1])), price: finNum_(posText_(pp[1])) });
  });
  const hit = rows.filter(function (r) { return r.name === norm(name); })[0] || (rows.length === 1 ? rows[0] : null);
  return hit ? hit.price : null;
}
function finItemForm_(name) { return { current: '1', searchval: name, store: '', select_cat: '', comp_id: '', barcode_only: '0', factory_id: '' }; }
// فواتير البيع قبل 4 الفجر في يوم (بتاريخ اليوم بس هي تبع الليلة اللي قبله): الصافي وسعر الشراء
function finEarly_(h) {
  const parts = posText_(h).split(/فاتورة\s*:/);
  const out = { n: 0, net: 0, cost: 0 };
  for (let i = 0; i < parts.length - 1; i++) {
    const times = parts[i].match(/\d{4}-\d{2}-\d{2} (\d{2}):\d{2}:\d{2}/g);
    if (!times) continue;
    if (Number(times[times.length - 1].slice(11, 13)) >= 4) continue;
    const net = parts[i + 1].match(/الصافى\s*:\s*(-?[\d.,]+)/), cost = parts[i + 1].match(/سعر الشراء\s*:\s*(-?[\d.,]+)/);
    if (!net) continue;
    out.n++; out.net += finNum_(net[1]); out.cost += cost ? finNum_(cost[1]) : 0;
  }
  return out;
}
// الإيرادات اللي اتسجلت قبل 4 الفجر (من جدول «تقارير الإيرادات» في تقرير اليوم): تبع الليلة اللي قبلها
function finEarlyInc_(h) {
  const out = { n: 0, sum: 0, items: [] };
  const s = String(h || ''), i = s.indexOf('تقارير الإيرادات');
  if (i < 0) return out;
  let j = s.indexOf('إجمالى الايرادات', i); if (j < 0) j = s.length;
  finRows_(s.slice(i, j)).forEach(function (r) {
    if (!/^\d+$/.test(r[0] || '') || !/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}/.test(r[1] || '')) return;
    if (Number(r[1].slice(11, 13)) >= 4) return;
    const v = finNum_(r[3]);
    out.n++; out.sum += v; out.items.push({ at: r[1].slice(0, 16), item: r[2] || '', amount: v, note: r[5] || '' });
  });
  out.sum = finR_(out.sum);
  return out;
}
// فاتورة مشتريات: مجموع الأصناف (اللي بيدخل المخزون) من صفحة التفاصيل؛ الصافي (اللي على حسابك للمورد) من القايمة
function finPurItemsSum_(h) {
  let t = 0;
  finRows_(h).forEach(function (r) { if (r.length === 4 && r[0] !== 'اسم الصنف' && /جنيه/.test(r[2]) && /جنيه/.test(r[3])) t += finNum_(r[3].replace(/جنيه/, '')); });
  return finR_(t);
}
// مرتجع مشتريات: صفحة التعديل فيها total_bill (الأصناف) و net_price (الصافي)
function finBackSums_(h) {
  const g = function (n) { const m = String(h).match(new RegExp('name=["\']' + n + '["\'][^>]*value=["\']([-\\d.]+)')) || String(h).match(new RegExp('value=["\']([-\\d.]+)["\'][^>]*name=["\']' + n + '["\']')); return m ? Number(m[1]) : null; };
  return { items: g('total_bill'), net: g('net_price') };
}
function finSum_(list, k) { return list.reduce(function (s, x) { return s + (Number(x[k]) || 0); }, 0); }
function finR_(x) { return Math.round(x * 100) / 100; }
function finPos_(d) {
  const a = posAccess_(d);
  if (a.error) return { ok: false, error: a.error };
  const shop = posShop_(a, d.shopId);
  if (!shop) return { ok: false, error: 'shop' };
  let c = null;
  try { c = posConnFor_(shop); } catch (e) { return { ok: false, error: String(e.message || e) === 'nosheet' ? 'nosheet' : 'pos' }; }
  if (!c) return { ok: false, error: 'noconn' };
  const now = Date.now();
  // آخر يوم اتقفل: قبل 5 الصبح = أول امبارح، بعدها = امبارح
  const def = finDay_(now - (Number(Utilities.formatDate(new Date(now), 'Africa/Cairo', 'H')) < 5 ? 2 : 1) * 86400000);
  const day = /^\d{4}-\d{2}-\d{2}$/.test(String(d.day || '')) ? String(d.day) : def;
  if (day > finDay_(now)) return { ok: false, error: 'future' };
  const next = finNext_(day);
  const ck = 'fin5_' + d.shopId + '_' + day;
  const cache = CacheService.getScriptCache();
  if (!d.fresh) { const hit = cache.get(ck); if (hit) return JSON.parse(hit); }
  try {
    const h = posBatch_(c, {
      fp: ['tools/reports/financial-position-report?from=' + day + '&to=' + next, null],
      r7: ['reports/report7.php', { date_start: day, date_end: day, store_id: '-1', mony_info: '0', user_id: '0' }],
      r9: ['reports/report9.php', { date_start: day, date_end: day, store_id: '-1' }],
      sp0: ['spend/spend_report.php', finSpendForm_(day)], sp1: ['spend/spend_report.php', finSpendForm_(next)],
      sv: [finVPath_(0, day), null], cv: [finVPath_(1, day), null],
      pur: ['tools/purchase?from=' + day + '&to=' + day, null], back: ['tools/backpurchase', null],
      r8: ['reports/report8.php', { date_start: day, date_end: next }],
      d0: ['sales/day_report.php', { day: finSlash_(day) }], d1: ['sales/day_report.php', { day: finSlash_(next) }]
    });
    const snaps = finSnaps_(h.fp);
    if (!snaps[day]) return { ok: false, error: 'nosnap', day: day };
    if (!snaps[next]) return { ok: false, error: 'notyet', day: day };
    const p = finProfit_(h.r7), s = finSales_(h.r9);
    const spends = finSpends_(h.sp0).concat(finSpends_(h.sp1));
    // المصروف تبع اليوم ده لو اتسجّل من 4 الفجر لـ 4 الفجر (ولو مفيهوش وقت: بتاريخه)
    const inWin = function (x) { return x.at ? (x.at >= day + ' 04:00' && x.at < next + ' 04:00') : x.date === day; };
    const exp = spends.filter(inWin).map(function (x) { return { item: x.item, amount: x.amount, at: x.at, safe: x.safe, note: x.note }; });
    const supV = finVouchers_(h.sv), cliV = finVouchers_(h.cv);
    const pur = [], back = [], seenP = {}, seenB = {};
    finBills_(h.pur, day, seenP, pur);
    // المرتجعات مفيهاش فلتر بالتاريخ: نكمّل صفحات لحد ما نعدّي اليوم
    let last = finBills_(h.back, day, seenB, back);
    for (let pg = 2; pg <= 4 && last && last >= day; pg++) last = finBills_(posGet_(c, 'tools/backpurchase?page=' + pg), day, seenB, back);
    // التعديل المباشر على الكميات في نفس الشباك (4 الفجر لـ 4 الفجر)، وقيمته بسعر شراء كل صنف
    // إضافة على الفاتورة (فواتير أبو سمرة عليها +4%): الصافي بيتضاف على حسابك للمورد، والأصناف بس اللي بتدخل المخزون
    const dreq = {};
    pur.forEach(function (x, i) { dreq['p' + i] = ['tools/purchase/' + encodeURIComponent(x.no), null]; });
    back.forEach(function (x, i) { dreq['b' + i] = ['tools/backpurchase/edit/' + encodeURIComponent(x.no), null]; });
    const dh = Object.keys(dreq).length ? posBatch_(c, dreq) : {};
    pur.forEach(function (x, i) { const it = finPurItemsSum_(dh['p' + i]); x.items = it > 0 ? it : x.total; x.extra = finR_(x.total - x.items); });
    back.forEach(function (x, i) { const b = finBackSums_(dh['b' + i]); x.items = (b.items !== null && b.items > 0) ? finR_(b.items) : x.total; x.extra = finR_(x.total - x.items); });
    const edits = finEdits_(h.r8).filter(function (x) { return x.delta && inWin({ at: x.at, date: x.at.slice(0, 10) }); });
    const names = [];
    edits.forEach(function (x) { if (names.indexOf(x.item) < 0) names.push(x.item); });
    const MAXLOOK = 80;   // يوم جرد ممكن يبقى فيه آلاف التعديلات: نسعّر أول 80 صنف بس
    const look = {};
    names.slice(0, MAXLOOK).forEach(function (n, i) { look['i' + i] = ['items/show_items.php', finItemForm_(n)]; });
    const ph = names.length ? posBatch_(c, look) : {};
    const price = {};
    names.slice(0, MAXLOOK).forEach(function (n, i) { price[n] = finPayPrice_(ph['i' + i], n); });
    let editValue = 0, editUnknown = 0;
    edits.forEach(function (x) {
      const p0 = price[x.item];
      if (p0 === null || p0 === undefined) { x.price = null; x.value = null; editUnknown++; return; }
      x.price = p0; x.value = finR_(x.delta * p0); editValue += x.value;
    });
    const e0 = finEarly_(h.d0), e1 = finEarly_(h.d1);
    // الإيرادات زي البيع: اللي قبل 4 الفجر في اليوم ده تبع امبارح، واللي قبل 4 الفجر في اليوم اللي بعده تبعنا
    const i0 = finEarlyInc_(h.d0), i1 = finEarlyInc_(h.d1);
    p.income = finR_(p.income - i0.sum + i1.sum);
    // ── الحساب ──
    const gross = p.gross - (e0.net - e0.cost) + (e1.net - e1.cost);
    const netSales = s.sales - s.ret - e0.net + e1.net;
    const cogs = netSales - gross;
    const expT = finSum_(exp, 'amount');
    const purT = finSum_(pur, 'total'), backT = finSum_(back, 'total');
    const purI = finSum_(pur, 'items'), backI = finSum_(back, 'items');           // اللي دخل/خرج من المخزون فعلًا
    const addPur = finR_(purT - purI), addBack = finR_(backT - backI);              // الإضافة (4%) على المشتريات / المرتجعات
    const supOut = finSum_(supV, 'out'), supIn = finSum_(supV, 'inn'), cliOut = finSum_(cliV, 'out'), cliIn = finSum_(cliV, 'inn');
    const A = snaps[day], B = snaps[next];
    const chg = { khazn: B.khazn - A.khazn, clients: B.clients - A.clients, stock: B.stock - A.stock, sup: B.sup - A.sup, net: B.net - A.net };
    const should = gross + p.income + p.purDisc + p.supDisc - expT - p.perish - p.cliDisc + editValue - addPur + addBack;   // المفروض الصافي يزيد كام (والتعديل المباشر على الكميات، والإضافة على فواتير المورد)
    const exStock = purI - backI - cogs - p.perish + editValue;
    const exSup = purT - backT - supOut + supIn - p.purDisc - p.supDisc;
    const exCash = netSales + p.income - expT - supOut + supIn - p.cliDisc;   // الخزن + العملاء مع بعض (سندات العملاء بتلغي بعض)
    // علشان النسخة القديمة من التطبيق تعرضها من غير تحديث: الإضافة على المشتريات بتتبعت كسطر في المصروفات،
    // وعلى المرتجعات كإيراد (kind:'add'). النسخة الجديدة بتشيلهم من هنا وتعرضهم في سطر لوحدهم (addInExp)
    const addLine = function (l) { return l.filter(function (x) { return Math.abs(x.extra) >= 0.01; }).map(function (x) { return 'فاتورة ' + x.no + ': الأصناف ' + x.items + ' والفاتورة ' + x.total; }).join(' · '); };
    let addExp = 0, addInc = 0;
    if (addPur > 0.004) { addExp += addPur; exp.push({ item: 'نسبة المخزن ' + (purI > 0 ? '(' + (Math.round(addPur * 1000 / purI) / 10) + '%) ' : '') + '(بتتضاف على حسابك للمورد ومبتدخلش المخزون)', amount: addPur, at: '', safe: '', note: addLine(pur), kind: 'add' }); }
    else if (addPur < -0.004) addInc += -addPur;
    if (addBack > 0.004) addInc += addBack;
    else if (addBack < -0.004) { addExp += -addBack; exp.push({ item: 'نسبة المخزن على المرتجعات', amount: -addBack, at: '', safe: '', note: addLine(back), kind: 'add' }); }
    const res = {
      ok: true, shopId: d.shopId, shopName: shop.name || '', pos: c.name, day: day, next: next, at: now,
      snap: { from: A, to: B }, change: Object.keys(chg).reduce(function (o, k) { o[k] = finR_(chg[k]); return o; }, {}),
      profit: { gross: finR_(gross), income: finR_(p.income + addInc), addInExp: true, addExp: finR_(addExp), addInc: finR_(addInc), edits: finR_(editValue), editUnknown: editUnknown, editCount: edits.length, addPur: addPur, addBack: addBack, purDisc: p.purDisc, supDisc: p.supDisc, expenses: finR_(expT + addExp), perish: p.perish, cliDisc: p.cliDisc, should: finR_(should), report: p.net, reportGross: p.gross, reportExp: p.expenses },
      sales: { sales: s.sales, ret: s.ret, net: finR_(netSales), cogs: finR_(cogs) },
      night: { before: { n: e0.n, net: finR_(e0.net), gp: finR_(e0.net - e0.cost) }, after: { n: e1.n, net: finR_(e1.net), gp: finR_(e1.net - e1.cost) }, incBefore: i0, incAfter: i1 },
      expenses: exp, supV: supV, cliV: cliV, purchases: pur, backs: back, edits: edits,
      expected: { stock: finR_(exStock), sup: finR_(exSup), cash: finR_(exCash), cliVouchers: finR_(cliOut - cliIn) },
      residual: { stock: finR_(chg.stock - exStock), sup: finR_(chg.sup - exSup), cash: finR_(chg.khazn + chg.clients - exCash), net: finR_(chg.net - should) }
    };
    const js = JSON.stringify(res);
    if (js.length < 95000) cache.put(ck, js, 6 * 3600);
    return res;
  } catch (e) {
    const m = String(e.message || e);
    return { ok: false, error: m === 'poslogin' ? 'poslogin' : 'pos', detail: m.slice(0, 200) };
  }
}

// ── 💰 الموقف المالي: أثر تغيير أسعار الشراء في فواتير اليوم على البضاعة اللي كانت موجودة ──
// المخزون في الموقف المالي متقيّم بسعر الشراء. لما فاتورة تيجي بسعر جديد لصنف، البضاعة القديمة من الصنف ده بتتقيّم بالسعر الجديد:
// الأثر = الكمية اللي كانت موجودة قبل الفاتورة × (السعر الجديد − القديم). القديم والكمية من «تقرير عمليات صنف» (report3).
// الشغل تقيل (صنف صنف)، فبيتقسم على كذا نداء: كل نداء بيخلّص حتة ويرجّع {done:false, progress}، والتطبيق يكمّل.
// d: { idToken, shopId, day }
function finInvItems_(h) {
  const d = [];
  finRows_(h).forEach(function (r) {
    if (r.length !== 4 || r[0] === 'اسم الصنف' || !/جنيه/.test(r[2])) return;
    d.push({ n: r[0].replace(/\s+/g, ' ').trim(), price: finNum_(r[2].replace(/جنيه/, '')) });
  });
  return d;
}
// صفوف المشتريات في الصفحة: [التاريخ، الرقم الداخلي، رقم الفاتورة، المورد، الصافي]
function finPurRows_(h) {
  const out = [];
  (String(h).match(/<tr[\s\S]*?<\/tr>/gi) || []).forEach(function (tr) {
    const c = (tr.match(/<td[^>]*>[\s\S]*?<\/td>/gi) || []).map(posText_);
    const hid = tr.match(/<!--\s*<td>\s*(\d+)\s*<\/td>\s*-->/);
    if (!c.length || !/^\d{4}-\d{2}-\d{2}$/.test(c[0])) return;
    const o = hid ? 1 : 0;   // الرقم الداخلي جوه تعليق HTML، فـ posText_ بيرجّعه كخلية فاضية/رقم حسب الصفحة
    const vis = c.filter(function (x, i) { return !(o && i === 1 && x === hid[1]); });
    out.push({ date: c[0], id: hid ? hid[1] : '', no: vis[1], supplier: vis[2], total: finNum_(vis[3]) });
  });
  return out;
}
function finPrices_(d) {
  const a = posAccess_(d);
  if (a.error) return { ok: false, error: a.error };
  const shop = posShop_(a, d.shopId);
  if (!shop) return { ok: false, error: 'shop' };
  let c = null;
  try { c = posConnFor_(shop); } catch (e) { return { ok: false, error: 'pos' }; }
  if (!c) return { ok: false, error: 'noconn' };
  const day = String(d.day || '');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return { ok: false, error: 'day' };
  const next = finNext_(day);
  const cache = CacheService.getScriptCache();
  const fk = 'finpr1_' + d.shopId + '_' + day, sk = 'finprS1_' + d.shopId + '_' + day;
  if (!d.fresh) { const hit = cache.get(fk); if (hit) return JSON.parse(hit); }
  const t0 = Date.now();
  try {
    let st = d.fresh ? null : JSON.parse(cache.get(sk) || 'null');
    if (!st) {
      // ١) فواتير اليوم وأصنافها
      const list = finPurRows_(posGet_(c, 'tools/purchase?from=' + day + '&to=' + day)).filter(function (x) { return x.date === day; });
      if (!list.length) { const none = { ok: true, done: true, day: day, invoices: [], total: 0, up: [], down: [], changed: 0, checked: 0 }; cache.put(fk, JSON.stringify(none), 6 * 3600); return none; }
      const req = {};
      list.forEach(function (x, i) { req['v' + i] = ['tools/purchase/' + encodeURIComponent(x.no), null]; });
      // ٢) آخر فواتير قبل اليوم (لسعر كل صنف قبلها): أول صفحة من المشتريات
      const prevList = finPurRows_(posGet_(c, 'tools/purchase')).filter(function (x) { return x.date < day; }).slice(0, 15);
      prevList.forEach(function (x, i) { req['p' + i] = ['tools/purchase/' + encodeURIComponent(x.no), null]; });
      req.ids = ['reports/report3.php', {}];
      const h = posBatch_(c, req);
      const prev = {};
      prevList.forEach(function (x, i) { finInvItems_(h['p' + i]).forEach(function (it) { if (!(it.n in prev)) prev[it.n] = it.price; }); });
      const ids = {};
      (String(h.ids).match(/<option[^>]*value=["'](\d+)["'][^>]*>[^<]*<\/option>/g) || []).forEach(function (o) {
        const m = o.match(/value=["'](\d+)["'][^>]*>([^<]*)</);
        const n = posText_(m[2]).replace(/\s+/g, ' ').trim();
        if (!(n in ids)) ids[n] = m[1];
      });
      const cands = [], seen = {};
      let same = 0, total = 0;
      list.forEach(function (x, i) {
        finInvItems_(h['v' + i]).forEach(function (it) {
          total++;
          if (seen[it.n]) return;
          seen[it.n] = 1;
          if (it.n in prev && Math.abs(prev[it.n] - it.price) < 0.005) { same++; return; }   // نفس السعر: مفيش أثر
          if (ids[it.n]) cands.push({ n: it.n, id: ids[it.n], inv: x.id, no: x.no });
        });
      });
      st = { invoices: list.map(function (x) { return { no: x.no, supplier: x.supplier, total: x.total }; }), cands: cands, i: 0, out: [], same: same, items: total };
    }
    // ٣) صنف صنف من «تقرير عمليات صنف» (مشتريات بس) لحد ~25 ثانية في النداء
    const from = finDay_(Date.UTC(+day.slice(0, 4), +day.slice(5, 7) - 1, +day.slice(8, 10), 12) - 150 * 86400000);
    while (st.i < st.cands.length && Date.now() - t0 < 25000) {
      const chunk = st.cands.slice(st.i, st.i + 40), req = {};
      chunk.forEach(function (x, k) { req['k' + k] = ['reports/report3_getdata.php', { item_id: x.id, date_start: from, date_end: next, operation_list: '3', client_id: '', store_list: '-1' }]; });
      const h = posBatch_(c, req);
      chunk.forEach(function (x, k) {
        const rows = finRows_('<table>' + h['k' + k] + '</table>').filter(function (r) { return r.length >= 7 && /^\d{4}-\d{2}-\d{2}/.test(r[1]) && /مشتريات/.test(r[5]); });
        // صف الفاتورة دي: «فاتورة مشتريات رقم <الرقم الداخلي>» في نفس اليوم
        let i = rows.findIndex(function (r) { return r[1].slice(0, 10) >= day && r[1].slice(0, 16) < next + ' 04:00' && x.inv && new RegExp('رقم\\s*' + x.inv + '(\\D|$)').test(r[5]); });
        if (i < 0) i = rows.findIndex(function (r) { return r[1].slice(0, 10) === day; });
        if (i <= 0) return;   // صنف جديد (مفيش شراء قبل كده) أو مش لاقي الصف
        const cur = rows[i], old = rows[i - 1];
        const pNew = finNum_(cur[4]), pOld = finNum_(old[4]), qty = finNum_(cur[3]), bal = finNum_(cur[6]);
        const before = bal - qty;
        if (Math.abs(pNew - pOld) < 0.0005 || Math.abs(before) < 0.0005) return;
        st.out.push({ n: x.n, no: x.no, before: finR_(before), old: Math.round(pOld * 1000) / 1000, neu: Math.round(pNew * 1000) / 1000, value: finR_(before * (pNew - pOld)) });
      });
      st.i += chunk.length;
    }
    if (st.i < st.cands.length) {
      cache.put(sk, JSON.stringify(st), 3600);
      return { ok: true, done: false, day: day, progress: st.i, of: st.cands.length };
    }
    const tot = st.out.reduce(function (s, x) { return s + x.value; }, 0);
    const byAbs = function (a, b) { return Math.abs(b.value) - Math.abs(a.value); };
    const res = {
      ok: true, done: true, day: day, at: Date.now(), invoices: st.invoices, items: st.items, same: st.same, checked: st.cands.length,
      changed: st.out.length, total: finR_(tot),
      up: st.out.filter(function (x) { return x.value > 0; }).sort(byAbs).slice(0, 25),
      down: st.out.filter(function (x) { return x.value < 0; }).sort(byAbs).slice(0, 25),
      upSum: finR_(st.out.filter(function (x) { return x.value > 0; }).reduce(function (s, x) { return s + x.value; }, 0)),
      downSum: finR_(st.out.filter(function (x) { return x.value < 0; }).reduce(function (s, x) { return s + x.value; }, 0))
    };
    cache.put(fk, JSON.stringify(res), 6 * 3600);
    cache.remove(sk);
    return res;
  } catch (e) {
    const m = String(e.message || e);
    return { ok: false, error: m === 'poslogin' ? 'poslogin' : 'pos', detail: m.slice(0, 200) };
  }
}

// ───────── 🛵 قبض الدليفري ─────────
// إعداد المحل (shops/{id}.deliveryPay): { on, mode: hour|order|both|pct, hour, order, pct, count, since: 'yyyy-MM-dd' }
// مفيش حضور وانصراف: كل حاجة من «تقرير رسوم التوصيل» في البدر (tools/bill-adds-fee) — كل فاتورة عليها رسوم توصيل = أوردر.
// • بالأوردر / بالنسبة: كل أوردر بيزوّد الرصيد، والكاشير بيقبّضه في أي وقت.
// • بالساعة: الدليفري بيتحسب إنه جه قبل أول أوردر بربع ساعة، ومشي ساعة القبض (أول أوردر 1:15 = جه 1:00).
//   كل قبض بيقفل فترة، والفترة الجاية بتبدأ من أول أوردر بعده. لو عدّى 4 ساعات من غير ولا أوردر ومفيش قبض،
//   الفترة بتتقفل بعد آخر أوردر بربع ساعة (علشان يوم مااتقبضش مايتحسبش لحد تاني يوم). الساعات × عدد الدليفرية.
// المستحق = كل اللي اتحسب من يوم البداية − كل اللي اتصرف (مصروفات «قبض دليفري»). الباقي بيترحّل، والزيادة بتتخصم.
const DELIV_MAX_DAYS_ = 30;
const DELIV_LEAD_MS_ = 15 * 60000;       // قبل أول أوردر بربع ساعة
const DELIV_GAP_MS_ = 4 * 3600 * 1000;   // 4 ساعات من غير أوردرات = الفترة خلصت
function delivR_(x) { return Math.round((Number(x) || 0) * 100) / 100; }
function delivDayOf_(ms) { return Utilities.formatDate(new Date(ms), 'Africa/Cairo', 'yyyy-MM-dd'); }
function delivDayMs_(day) { return Utilities.parseDate(day + ' 00:00:00', 'Africa/Cairo', 'yyyy-MM-dd HH:mm:ss').getTime(); }
function delivCfg_(shop) {
  const c = shop.deliveryPay || {};
  return { on: !!c.on, mode: ['hour', 'order', 'both', 'pct'].indexOf(c.mode) >= 0 ? c.mode : 'order', hour: Number(c.hour) || 0, order: Number(c.order) || 0, pct: Number(c.pct) || 0,
    count: Math.max(1, Math.round(Number(c.count) || 1)), since: /^\d{4}-\d{2}-\d{2}$/.test(String(c.since || '')) ? String(c.since) : '' };
}
function delivAccess_(idToken, shopId) {
  const uid = uidOf_(idToken);
  if (!uid) return { error: 'login' };
  const ur = req_('get', FS + '/users/' + uid);
  const u = ur.code === 200 ? fields_(ur.json) : {};
  if (!u.role || u.disabled || u.role === 'worker') return { error: 'role' };
  if (['admin', 'support'].indexOf(u.role) < 0 && (u.shopIds || []).indexOf(shopId) < 0) return { error: 'shop' };
  return { uid: uid, role: u.role };
}
// الأيام من يوم البداية لحد النهارده (آخر 30 يوم بالكتير)
function delivDays_(since, now) {
  const today = delivDayOf_(now);
  const out = [];
  const ms = delivDayMs_(today) + 12 * 3600 * 1000;
  for (let i = 0; i < DELIV_MAX_DAYS_; i++) {
    const d = delivDayOf_(ms - i * 86400000);
    if (since && d < since) break;
    out.unshift(d);
  }
  return out;
}
// «تقرير رسوم التوصيل»: الفواتير اللي ليها رسوم توصيل أكبر من صفر (الأعمدة بالاسم علشان لو الترتيب اتغير)
function delivFeeRows_(h) {
  const rows = finRows_(h);
  const hi = rows.findIndex(function (r) { return r.some(function (c) { return /رسوم\s*التوصيل/.test(c); }) && r.some(function (c) { return /تاريخ/.test(c); }); });
  if (hi < 0) throw new Error('posfmt');
  const head = rows[hi];
  const col = function (re) { for (let i = 0; i < head.length; i++) if (re.test(head[i])) return i; return -1; };
  const iFee = col(/رسوم\s*التوصيل/), iDate = col(/تاريخ/), iNo = col(/رقم\s*الفاتور/), iNet = col(/صاف/);
  const out = [];
  rows.slice(hi + 1).forEach(function (r) {
    if (!/^\d+$/.test(String(r[0] || '').trim()) || r.length < head.length - 1) return;
    const fee = finNum_(r[iFee]);
    if (!(fee > 0)) return;
    const m = String(r[iDate] || '').match(/(\d{4}-\d{2}-\d{2})\s+(\d{1,2}:\d{2})(?::(\d{2}))?/);
    if (!m) return;
    const ms = Utilities.parseDate(m[1] + ' ' + m[2] + ':' + (m[3] || '00'), 'Africa/Cairo', 'yyyy-MM-dd HH:mm:ss').getTime();
    out.push({ no: iNo >= 0 ? r[iNo] : '', ms: ms, fee: fee, net: iNet >= 0 ? finNum_(r[iNet]) : 0 });
  });
  return out.sort(function (a, b) { return a.ms - b.ms; });
}
// اللي اتصرف: مصروفات «قبض دليفري» في ورديات المحل من يوم البداية (مش الممسوحة)
function delivPaid_(shopId, days, sinceMs) {
  const months = days.map(function (d) { return d.slice(0, 7); }).filter(function (m, i, a) { return a.indexOf(m) === i; });
  const q = req_('post', FS + ':runQuery', { structuredQuery: {
    from: [{ collectionId: 'shifts' }],
    where: { compositeFilter: { op: 'AND', filters: [eqF_('shopId', shopId), { fieldFilter: { field: { fieldPath: 'month' }, op: 'IN', value: { arrayValue: { values: months.map(function (m) { return { stringValue: m }; }) } } } }] } },
    select: { fields: [{ fieldPath: 'cashierName' }] }
  } });
  if (q.code !== 200) throw new Error('shifts');
  const shifts = (q.json || []).filter(function (x) { return x.document; }).map(function (x) { return { name: x.document.name, cashier: fields_(x.document).cashierName || '' }; });
  const out = [];
  for (let i = 0; i < shifts.length; i += 40) {
    const part = shifts.slice(i, i + 40);
    const res = UrlFetchApp.fetchAll(part.map(function (s) {
      return { url: 'https://firestore.googleapis.com/v1/' + s.name + ':runQuery', method: 'post', contentType: 'application/json', headers: headers_(), muteHttpExceptions: true,
        payload: JSON.stringify({ structuredQuery: { from: [{ collectionId: 'entries' }], where: eqF_('kind', 'delivery') } }) };
    }));
    res.forEach(function (r, k) {
      let j = null; try { j = JSON.parse(r.getContentText()); } catch (e) { j = null; }
      if (r.getResponseCode() !== 200 || !Array.isArray(j)) throw new Error('entries');
      j.filter(function (x) { return x.document; }).forEach(function (x) {
        const e = fields_(x.document);
        if (e.type !== 'expense' || e.deleted) return;
        const ms = e.createdAtLocal ? new Date(e.createdAtLocal).getTime() : (e.createdAt ? new Date(e.createdAt).getTime() : 0);
        if (!ms || ms < sinceMs) return;
        out.push({ ms: ms, amount: Number(e.amount) || 0, by: e.byName || part[k].cashier, unmatched: !!e.delivUnmatched });
      });
    });
  }
  return out.sort(function (a, b) { return a.ms - b.ms; });
}
// فترات الشغل (للحساب بالساعة): بتبدأ قبل أول أوردر بربع ساعة (ومش قبل القبض اللي فات)، وبتخلص بالقبض،
// أو بعد آخر أوردر بربع ساعة لو عدّى 4 ساعات من غير أوردرات، أو دلوقتي لو لسه شغالة.
function delivPeriods_(orders, pays, sinceMs, now) {
  const cuts = pays.map(function (p) { return p.ms; }).concat([now]);
  const out = [];
  let from = sinceMs;
  cuts.forEach(function (cut, ci) {
    const os = orders.filter(function (o) { return o.ms >= from && o.ms < cut; });
    let cur = null;
    os.forEach(function (o) {
      if (cur && o.ms - cur.last > DELIV_GAP_MS_) { cur.end = cur.last + DELIV_LEAD_MS_; cur.gap = true; out.push(cur); cur = null; }
      if (!cur) cur = { start: Math.max(from, o.ms - DELIV_LEAD_MS_), first: o.ms, last: o.ms, n: 0 };
      cur.last = o.ms; cur.n++;
    });
    if (cur) {
      const isNow = ci === cuts.length - 1;
      if (isNow && now - cur.last > DELIV_GAP_MS_) { cur.end = cur.last + DELIV_LEAD_MS_; cur.gap = true; }
      else { cur.end = cut; cur.paid = !isNow; cur.live = isNow; }
      out.push(cur);
    }
    from = cut;
  });
  return out;
}
// d: { idToken, shopId } ← { due, earned, paid, orders, periods[], payments[] }
function delivDue_(d) {
  const a = delivAccess_(d.idToken, String(d.shopId || ''));
  if (a.error) return { ok: false, error: a.error };
  const sr = req_('get', FS + '/shops/' + d.shopId);
  if (sr.code !== 200) return { ok: false, error: 'shop' };
  const shop = fields_(sr.json);
  const cfg = delivCfg_(shop);
  if (!cfg.on) return { ok: false, error: 'off' };
  const now = Date.now();
  const days = delivDays_(cfg.since, now);
  const sinceMs = delivDayMs_(days[0]);
  try {
    const c = posConnFor_(shop);
    if (!c) return { ok: false, error: 'noconn' };
    const from = days[0], to = days[days.length - 1];
    const cache = CacheService.getScriptCache();
    const ck = 'dvFee_' + md5_(c.url + from + to + Math.floor(now / 120000));
    const hit = cache.get(ck);
    let orders;
    if (hit) orders = JSON.parse(hit);
    else {
      orders = delivFeeRows_(posGet_(c, 'tools/bill-adds-fee?from=' + from + '&to=' + to + '&client_id=x&user_id=x&sale_point_id=x&delivery_man_id=x'))
        .filter(function (o) { return o.ms >= sinceMs && o.ms <= now; }).map(function (o) { return { ms: o.ms, fee: o.fee, no: o.no }; });
      const js = JSON.stringify(orders);
      if (js.length < 95000) cache.put(ck, js, 120);
    }
    const pays = delivPaid_(d.shopId, days, sinceMs);
    const paid = pays.reduce(function (t, x) { return t + x.amount; }, 0);
    const feeSum = orders.reduce(function (t, o) { return t + o.fee; }, 0);
    const useH = cfg.mode === 'hour' || cfg.mode === 'both', useO = cfg.mode === 'order' || cfg.mode === 'both';
    const periods = useH ? delivPeriods_(orders, pays, sinceMs, now) : [];
    const hours = periods.reduce(function (t, p) { return t + (p.end - p.start) / 3600000; }, 0);
    const earned = (useH ? hours * cfg.hour * cfg.count : 0) + (useO ? orders.length * cfg.order : 0) + (cfg.mode === 'pct' ? feeSum * cfg.pct / 100 : 0);
    // آخر أوردرات (من آخر قبض) علشان الكاشير يشوف اتحسب إزاي
    const lastPay = pays.length ? pays[pays.length - 1].ms : sinceMs;
    const recent = orders.filter(function (o) { return o.ms >= lastPay; });
    return { ok: true, at: now, mode: cfg.mode, rates: { hour: cfg.hour, order: cfg.order, pct: cfg.pct, count: cfg.count }, since: days[0],
      earned: delivR_(earned), paid: delivR_(paid), due: delivR_(earned - paid),
      orders: orders.length, fees: delivR_(feeSum), hours: delivR_(hours),
      recent: { from: lastPay, n: recent.length, fees: delivR_(recent.reduce(function (t, o) { return t + o.fee; }, 0)), firstMs: recent.length ? recent[0].ms : null, lastMs: recent.length ? recent[recent.length - 1].ms : null },
      periods: periods.slice(-6).map(function (p) { return { start: p.start, end: p.end, first: p.first, n: p.n, hours: delivR_((p.end - p.start) / 3600000), paid: !!p.paid, live: !!p.live, gap: !!p.gap }; }),
      payments: pays.slice(-6).map(function (x) { return { ms: x.ms, amount: x.amount, by: x.by, unmatched: x.unmatched }; }) };
  } catch (e) {
    const m = String(e.message || e);
    return { ok: false, error: m === 'poslogin' ? 'poslogin' : m === 'posfmt' ? 'posfmt' : m === 'shifts' || m === 'entries' ? 'fs' : 'pos', detail: m.slice(0, 200) };
  }
}

// ───────── «مساعد مدقق» (شاشة المساعد في إدارة أبو سمرة) — قراية بس ─────────
// سيرفر المساعد بيطلب من هنا بيانات فروع أبو سمرة بس: الورديات، فواتير المشتريات، المرتجعات، ونسب التحصيل.
// المفتاح: تاب «_مساعد مدقق» في شيت «دليل الموظفين» (سيرفر المساعد بيكتبه، وهنا بيتقرا). ومبيرجعش أسماء موظفين الدعم.
// d: { key, kind, names: [فروع أبو سمرة], from, to, no, ids }
// أصحاب المحلات (26/12): مع uid بيرجع محلات الشخص ده بس، مهما كانت الأسامي اللي في الطلب. who = مين صاحب الدخول، owners = قايمة الأونرز للمدير.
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
// محلات أبو سمرة في الورديات: مطابقة بالاسم كامل بس (من غير تخمين) علشان محل عميل تاني ما يدخلش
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
// محلات أونر أو مدير فرع واحد من فايربيز على طول: لازم يكون شغال. الاسم اللي متكرر عنده بياخد رقم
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
// إشعار «فهيم أفندي اتفعّل عندك»: الداشبورد بيطلبه بعد التفعيل على طول. من غير مفتاح، فبنتأكد من سيرفر المساعد إنه متفعّل فعلًا، ومرة واحدة كل ساعة للأكونت
const ASST_SERVER = 'https://script.google.com/macros/s/AKfycbzTfKQPcQkHgpQlkRgPOdIWmkCazyErXBTdJATuekjzhsiiA4NmHvEXXec8KTjEvw_Wlw/exec';
function asstOn_(uid) {
  uid = String(uid || ''); if (!/^[A-Za-z0-9]{10,128}$/.test(uid)) return { ok: false, error: 'uid' };
  const c = CacheService.getScriptCache(), k = 'asstOn:' + uid; if (c.get(k)) return { ok: true, sent: 0, already: true };
  c.put(k, '1', 3600);
  const toks = tokensOf_([uid]).filter(function (t) { return /_owners$/.test(t.name); }); if (!toks.length) return { ok: true, sent: 0 };
  const r = UrlFetchApp.fetch(ASST_SERVER, { method: 'post', contentType: 'text/plain', payload: JSON.stringify({ action: 'ownerHas', uid: uid }), muteHttpExceptions: true });
  let on = false; try { on = JSON.parse(r.getContentText()).on === true; } catch (e) { on = false; }
  if (!on) { c.remove(k); return { ok: true, sent: 0 }; }
  let n = 0; toks.forEach(function (t) {
    const s = req_('post', 'https://fcm.googleapis.com/v1/projects/' + PROJECT + '/messages:send', { message: { token: t.token, data: { type: 'asst_on' }, android: { priority: 'HIGH', ttl: '86400s' } } });
    if (s.code === 200) n++; else console.log('asstOn → ' + s.code + ' ' + s.text.slice(0, 200));
  });
  return { ok: true, sent: n };
}
// اسم المحل في شيت المشتريات والمرتجعات ← الاسم اللي المساعد بيستعمله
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
// استعلامات كتير مع بعض على فايربيز
function asstQ_(list) {
  const out = [];
  for (let i = 0; i < list.length; i += 40) UrlFetchApp.fetchAll(list.slice(i, i + 40).map(function (q) { return { url: q.url || FS + ':runQuery', method: 'post', contentType: 'application/json', headers: headers_(), muteHttpExceptions: true, payload: JSON.stringify({ structuredQuery: q.q }) }; })).forEach(function (r) {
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
// عمليات وردية واحدة برقمها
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

// ───────── أدوات ─────────
function headers_() {
  return { Authorization: 'Bearer ' + ScriptApp.getOAuthToken(), 'X-Goog-User-Project': PROJECT };
}
function req_(method, url, payload) {
  const opt = { method: method, headers: headers_(), muteHttpExceptions: true };
  if (payload !== undefined) { opt.contentType = 'application/json'; opt.payload = JSON.stringify(payload); }
  const r = UrlFetchApp.fetch(url, opt);
  const text = r.getContentText();
  let j = null; try { j = JSON.parse(text); } catch (e) { j = null; }
  return { code: r.getResponseCode(), json: j, text: text };
}
function json_(o) { return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON); }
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


// ───────── ملخص الشغل تحت فاتورة العميل (داش بورد الدعم · الحسابات) ─────────
// الشاشة: accounts.js في modaqqeq-dashboard. فواتير المشتريات من شيتها، والورديات والعجز والزيادة من فايربيز.
// • الصلاحية من «دليل الموظفين» (accMe): 1 يشوف • 2 يثبّت الأرقام • 3 (صاحب الحسابات) يعدّل ويحدّث.
// • الملخص بيتحفظ في workSums/{العميل_الشهر} فمبيتغيّرش بعد ما الفاتورة تتبعت. محدش بيقراه غير السكريبت.
// • العجز والزيادة من سجل «العجز والزيادة»: المبلغ بعد المراجعة، واللي «اتلقى» مابيتحسبش. من غير أسامي كاشيرات.
// • التحميل والتفريغ على سيرفر تاني، فالشاشة بتعدّهم وبتبعت العدد (loads).
const WSUM_KEYS_ = ['invN', 'invA', 'shiftN', 'shortN', 'shortA', 'overN', 'overA', 'loadN', 'unloadN'];
function wsum_(d) {
  try {
    const lv = wsumLv_(d.token), cid = String(d.cid || ''), month = String(d.month || '');
    if (!/^[A-Za-z0-9]{4,40}$/.test(cid) || !/^20\d{2}-(0[1-9]|1[0-2])$/.test(month)) throw new Error('اختار العميل والشهر');
    const url = FS + '/workSums/' + cid + '_' + month;
    if (d.op === 'save') {
      if (lv < 3) throw new Error('التعديل لصاحب الحسابات بس');
      const it = d.item || {}, o = { hide: it.hide === true, edited: true, till: /^\d{4}-\d{2}-\d{2}$/.test(String(it.till || '')) ? it.till : wsumTill_(month) };
      WSUM_KEYS_.forEach(function (k) {
        const n = Number(it[k] || 0);
        if (!isFinite(n) || n < 0 || n > 1e9 || (/N$/.test(k) && n % 1)) throw new Error('فيه رقم مكتوب غلط');
        o[k] = Math.round(n * 100) / 100;
      });
      return wsumPut_(url, o, d);
    }
    if (!d.fresh) {
      const r = req_('get', url);
      if (r.code === 200) return { ok: true, saved: true, sum: fields_(r.json), miss: [] };
      if (r.code !== 404) throw new Error('سيرفر الورديات مش بيرد دلوقتي - جرّب تاني');
    } else if (lv < 3) throw new Error('تحديث الأرقام لصاحب الحسابات بس');
    const c = wsumCalc_(d.names, month), l = d.loads || {};
    c.sum.loadN = Math.max(0, Math.floor(Number(l.load) || 0)); c.sum.unloadN = Math.max(0, Math.floor(Number(l.unload) || 0));
    c.sum.till = wsumTill_(month); c.sum.hide = d.hide === true; c.sum.edited = false;
    if (d.freeze === true && lv >= 2) { const o = wsumPut_(url, c.sum, d); o.miss = c.miss; return o; }
    return { ok: true, saved: false, sum: c.sum, miss: c.miss };
  } catch (e) { return { ok: false, error: String(e.message || e) }; }
}
function wsumPut_(url, o, d) {
  o.by = String(d.by || '').slice(0, 60); o.atMs = Date.now();
  if (req_('patch', url, { fields: toFields_(o) }).code !== 200) throw new Error('الملخص ما اتحفظش - جرّب تاني');
  return { ok: true, saved: true, sum: o, miss: [] };
}
function wsumDay_(v) { const x = v instanceof Date ? v : new Date(v); return v && !isNaN(x) ? Utilities.formatDate(x, 'Africa/Cairo', 'yyyy-MM-dd') : ''; }
function wsumTill_(m) {
  const t = wsumDay_(new Date()), last = m + '-' + ('0' + new Date(Date.UTC(+m.slice(0, 4), +m.slice(5), 0)).getUTCDate()).slice(-2);
  return t < last ? t : last;
}
function wsumLv_(token) {
  if (!token) throw new Error('انتهت الجلسة - ادخل تاني');
  const cache = CacheService.getScriptCache(), k = 'wsumLv_' + md5_(token), hit = cache.get(k);
  if (hit) return Number(hit);
  let j = null;
  try { j = JSON.parse(UrlFetchApp.fetch(ABO_API + '?action=accMe&data=' + encodeURIComponent(JSON.stringify({ token: String(token) })), { muteHttpExceptions: true }).getContentText('UTF-8')); } catch (e) { j = null; }
  if (!j) throw new Error('مقدرتش أتأكد من حسابك - جرّب تاني');
  if (!j.ok) throw new Error(j.error || 'مقدرتش أتأكد من حسابك - جرّب تاني');
  if (!(Number(j.lv) > 0)) throw new Error('الحسابات مش متاحة ليك - كلّم المدير');
  cache.put(k, String(j.lv), 300);
  return Number(j.lv);
}
function wsumCalc_(names, month) {
  const list = (Array.isArray(names) ? names : []).slice(0, 200).map(String), s = {}, miss = [], ids = {}, pur = {};
  WSUM_KEYS_.forEach(function (k) { s[k] = 0; });
  const q = req_('post', FS + ':runQuery', { structuredQuery: { from: [{ collectionId: 'shops' }], select: { fields: ['name', 'purchasesName'].map(function (f) { return { fieldPath: f }; }) }, limit: 1000 } });
  if (q.code !== 200) throw new Error('سيرفر الورديات مش بيرد دلوقتي - جرّب تاني');
  const shops = (q.json || []).filter(function (x) { return x.document; }).map(function (x) { const f = fields_(x.document); return { id: x.document.name.split('/').pop(), n: normShop_(f.name), p: normShop_(f.purchasesName) }; });
  list.forEach(function (name) {
    const k = normShop_(name); if (!k) return;
    pur[k] = 0;
    // الربط بالاسم كامل بس. اسمين على نفس المحل = مش متأكدين، فمابنحسبش ونقول
    let hit = shops.filter(function (x) { return x.p === k; });
    if (!hit.length) hit = shops.filter(function (x) { return x.n === k; });
    if (hit.length === 1) ids[hit[0].id] = 1;
    else miss.push({ n: name, w: hit.length ? 'dup' : 'shifts' });
  });
  const t = purRows_(purSS_(), 'الفواتير');
  ['المحل', 'الحالة', 'وقت الإدخال', 'الإجمالي'].forEach(function (c) { if (!(c in t.m)) throw new Error('شيت المشتريات ناقص عمود «' + c + '»'); });
  t.rows.forEach(function (r) {
    const k = normShop_(r[t.m['المحل']]); if (!(k in pur)) return;
    pur[k]++;
    if (String(r[t.m['الحالة']]).trim() !== 'تم الإدخال' || wsumDay_(r[t.m['وقت الإدخال']]).slice(0, 7) !== month) return;
    s.invN++; s.invA += Number(String(r[t.m['الإجمالي']]).replace(/٫/g, '.').replace(/[٬,]/g, '')) || 0;
  });
  list.forEach(function (name) { if (pur[normShop_(name)] === 0) miss.push({ n: name, w: 'pur' }); });
  const all = Object.keys(ids);
  for (let i = 0; i < all.length; i += 30) {
    const part = all.slice(i, i + 30), closed = {};
    wsumRows_('shifts', part, month, ['status']).forEach(function (x) { if (x.status === 'closed') { closed[x.id] = 1; s.shiftN++; } });
    wsumRows_('ledger', part, month, ['kind', 'amount', 'adjustedAmount', 'status']).forEach(function (x) {
      const a = Number(x.adjustedAmount === undefined || x.adjustedAmount === null ? x.amount : x.adjustedAmount) || 0;
      if (!closed[x.id] || x.status === 'found' || !(a > 0)) return;
      if (x.kind === 'shortage') { s.shortN++; s.shortA += a; } else if (x.kind === 'overage') { s.overN++; s.overA += a; }
    });
  }
  ['invA', 'shortA', 'overA'].forEach(function (k) { s[k] = Math.round(s[k] * 100) / 100; });
  return { sum: s, miss: miss };
}
function wsumRows_(col, ids, month, keep) {
  const r = req_('post', FS + ':runQuery', { structuredQuery: { from: [{ collectionId: col }], select: { fields: keep.map(function (f) { return { fieldPath: f }; }) },
    where: { compositeFilter: { op: 'AND', filters: [eqF_('month', month), { fieldFilter: { field: { fieldPath: 'shopId' }, op: 'IN', value: { arrayValue: { values: ids.map(function (x) { return { stringValue: x }; }) } } } }] } } } });
  if (r.code !== 200) throw new Error('سيرفر الورديات مش بيرد دلوقتي - جرّب تاني');
  return (r.json || []).filter(function (x) { return x.document; }).map(function (x) { const f = fields_(x.document); f.id = x.document.name.split('/').pop(); return f; });
}

// ───────── التحديث التلقائي من GitHub ─────────
// كل 10 دقايق السكريبت بيشوف apps-script/Code.gs و appsscript.json على فرع main في GitHub.
// لو اتغيّروا: بيحطهم مكان القديم (ملف السكريبت ده بس + الـ manifest، من غير ما يلمس أي ملف تاني)، يعمل نسخة جديدة،
// ويحدّث نفس النشر (اللينك مبيتغيّرش). محتاج «Google Apps Script API» يكون ON من
// https://script.google.com/home/usersettings — والتشغيل لأول مرة: الدالة enableAutoUpdate.
const GH_RAW = 'https://raw.githubusercontent.com/ekotb55-code/modaqqeq-shifts/main/apps-script/';
const DEPLOY_ID = 'AKfycbwOUayDsXPiUJPCXfE6JQWzMfKdWXbaDHNbvKv7qhrEkzcGSLHervdq5NzDZirfFg'; // نفس اللينك اللي في التطبيقات

function enableAutoUpdate() {
  const has = ScriptApp.getProjectTriggers().some(function (t) { return t.getHandlerFunction() === 'selfUpdate'; });
  if (!has) ScriptApp.newTrigger('selfUpdate').timeBased().everyMinutes(10).create();
  PropertiesService.getScriptProperties().deleteProperty('SELF_HASH'); // أول مرة: نحدّث على طول
  const r = selfUpdate();
  Logger.log(r.ok ? '✅ التحديث التلقائي شغال. ' + (r.msg || '') : '❌ ' + r.msg);
}

function selfUpdate() {
  const props = PropertiesService.getScriptProperties();
  try {
    const bust = '?t=' + Date.now();
    const code = UrlFetchApp.fetch(GH_RAW + 'Code.gs' + bust, { muteHttpExceptions: true });
    const man = UrlFetchApp.fetch(GH_RAW + 'appsscript.json' + bust, { muteHttpExceptions: true });
    if (code.getResponseCode() !== 200 || man.getResponseCode() !== 200) return selfLog_(false, 'مقدرناش نقرا GitHub (' + code.getResponseCode() + ')');
    const codeText = code.getContentText(), manText = man.getContentText();
    // حماية: ميتحطش ملف ناقص أو مش سكريبتنا
    if (codeText.length < 5000 || codeText.indexOf('function selfUpdate') < 0) return selfLog_(false, 'الملف على GitHub شكله ناقص · متحدّثش');
    JSON.parse(manText);
    const hash = Utilities.base64Encode(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, codeText + '\n' + manText, Utilities.Charset.UTF_8));
    if (props.getProperty('SELF_HASH') === hash) return { ok: true, msg: 'مفيش جديد' };

    const API = 'https://script.googleapis.com/v1/projects/' + ScriptApp.getScriptId();
    const h = { Authorization: 'Bearer ' + ScriptApp.getOAuthToken() };
    const call = function (method, url, body) {
      const o = { method: method, headers: h, muteHttpExceptions: true, contentType: 'application/json' };
      if (body) o.payload = JSON.stringify(body);
      const r = UrlFetchApp.fetch(url, o);
      const t = r.getContentText();
      if (r.getResponseCode() >= 300) throw new Error(r.getResponseCode() + ' ' + t.slice(0, 400));
      return t ? JSON.parse(t) : {};
    };
    const cur = call('get', API + '/content');
    // ملف السكريبت ده نفسه: اسمه ممكن يكون «Code» أو «الرمز» (لو جوجل بالعربي)، فبندوّر عليه بمحتواه
    const isMain = function (f) { return f.type === 'SERVER_JS' && (/function sendNotifications_\(/.test(f.source || '') || f.name === 'Code' || f.name === 'الرمز'); };
    const mains = (cur.files || []).filter(isMain);
    if (mains.length !== 1) return selfLog_(false, 'مش لاقي ملف السكريبت الأساسي (لقيت ' + mains.length + ')');
    const files = (cur.files || []).map(function (f) {
      const out = { name: f.name, type: f.type, source: f.source };
      if (f === mains[0]) out.source = codeText;
      if (f.name === 'appsscript' && f.type === 'JSON') out.source = manText;
      return out;
    });
    call('put', API + '/content', { files: files });
    const v = call('post', API + '/versions', { description: 'GitHub ' + Utilities.formatDate(new Date(), 'Africa/Cairo', 'yyyy-MM-dd HH:mm') });
    // النشر اللي السكريبت ده شغال عليه (نفس اللينك)، علشان نفس الكود يشتغل في أي مشروع اتلزق فيه:
    // اللينك بتاع السكريبت أو DEPLOY_ID لو موجودين في المشروع ده، غير كده كل نشر «تطبيق ويب» متنشر بإصدار
    const own = (String(ScriptApp.getService().getUrl() || '').match(/\/s\/([\w-]{20,})\/exec/) || [])[1];
    const deps = (call('get', API + '/deployments?pageSize=50').deployments || []).filter(function (d) {
      return d.deploymentConfig && d.deploymentConfig.versionNumber && (d.entryPoints || []).some(function (e) { return e.entryPointType === 'WEB_APP'; });
    });
    let targets = deps.filter(function (d) { return d.deploymentId === own || d.deploymentId === DEPLOY_ID; });
    if (!targets.length) targets = deps;
    if (!targets.length) return selfLog_(false, 'مفيش نشر «تطبيق ويب» في المشروع ده');
    targets.forEach(function (d) {
      call('put', API + '/deployments/' + d.deploymentId, { deploymentConfig: { versionNumber: v.versionNumber, manifestFileName: 'appsscript', description: 'تحديث تلقائي من GitHub' } });
    });
    props.setProperty('SELF_HASH', hash);
    return selfLog_(true, 'اتحدّث للنسخة ' + v.versionNumber);
  } catch (e) {
    const m = String(e.message || e);
    if (/has not been used|disabled|SERVICE_DISABLED|User has not enabled the Apps Script API/i.test(m))
      return selfLog_(false, 'فعّل «Google Apps Script API» من https://script.google.com/home/usersettings وجرّب تاني · ' + m.slice(0, 200));
    return selfLog_(false, m.slice(0, 300));
  }
}
function selfLog_(ok, msg) {
  console.log('selfUpdate: ' + msg);
  PropertiesService.getScriptProperties().setProperty('SELF_LAST', Utilities.formatDate(new Date(), 'Africa/Cairo', 'yyyy-MM-dd HH:mm') + ' · ' + msg);
  return { ok: ok, msg: msg };
}
