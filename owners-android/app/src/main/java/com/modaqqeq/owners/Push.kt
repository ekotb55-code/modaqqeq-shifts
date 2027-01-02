package com.modaqqeq.owners

import android.content.Context
import com.google.firebase.FirebaseApp
import com.google.firebase.FirebaseOptions
import com.google.firebase.messaging.FirebaseMessaging
import com.google.firebase.messaging.FirebaseMessagingService
import com.google.firebase.messaging.RemoteMessage
import org.json.JSONArray
import org.json.JSONObject

// إشعارات فورية من مدقق (Firebase Cloud Messaging) لموبايل الأونر والمدير.
// أول ما الكاشير يسجّل مصروف، تطبيق الورديات بيسيب طلب في outbox، وسكريبت مدقق بيبعته في خلال دقيقة
// لكل الأجهزة المسجّلة في pushTokens (المتصفح + Owners). هنا Owners بيسجّل عنوانه ويستقبل الإشعار حتى لو مقفول.
// بيانات Firebase (مش سر) بتيجي من السيرفر مع المحافظ (mykeys → push)، فمفيش ملف google-services.json.
object Push {
    private fun prefs(c: Context) = c.getSharedPreferences("push", Context.MODE_PRIVATE)

    // إشعار المصروفات وتقارير التقفيل (من ☰ ← 🎨 الشاشة). الاختيار متحفوظ على الأكونت نفسه (users.notifyPrefs)،
    // فهو نفس اللي في جرس تطبيق الورديات، والسيرفر مبيبعتش للي قافله. الافتراضي للأونر والمدير: مفتوح.
    private fun serverPrefs(c: Context) = prefs(c).getString("server", null)?.let { runCatching { JSONObject(it) }.getOrNull() } ?: JSONObject()
    private fun want(c: Context, key: String): Boolean {
        val p = serverPrefs(c)
        if (p.has(key)) return p.optBoolean(key)
        return c.getSharedPreferences("home", Context.MODE_PRIVATE).getString("role", "") in listOf("owner", "manager")
    }
    fun expenseOn(c: Context) = want(c, "expense")
    fun closeOn(c: Context) = want(c, "close")
    fun setExpense(c: Context, v: Boolean) = setPref(c, "expense", v)
    fun setClose(c: Context, v: Boolean) = setPref(c, "close", v)
    // بييجي مع بيانات الرئيسية (Home.load)
    fun syncFrom(c: Context, p: JSONObject?) { prefs(c).edit().putString("server", (p ?: JSONObject()).toString()).apply() }
    private fun setPref(c: Context, key: String, v: Boolean) {
        prefs(c).edit().putString("server", serverPrefs(c).put(key, v).toString()).apply()
        val app = c.applicationContext
        Thread {
            val uid = Account.uid(app) ?: return@Thread
            val idt = runCatching { Account.idToken(app) }.getOrNull() ?: return@Thread
            val doc = JSONObject().put("name", "projects/modaqqeq-shifts/databases/(default)/documents/users/$uid")
                .put("fields", JSONObject().put("notifyPrefs", JSONObject().put("mapValue", JSONObject().put("fields", JSONObject().put(key, JSONObject().put("booleanValue", v))))))
            val body = JSONObject().put("writes", JSONArray().put(JSONObject().put("update", doc).put("updateMask", JSONObject().put("fieldPaths", JSONArray().put("notifyPrefs.$key")))))
            runCatching { Net.authed("${Home.FS}:commit", idt, body.toString()) }
        }.start()
    }
    fun ready(c: Context) = prefs(c).getString("savedFor", "").orEmpty().isNotBlank()

    fun saveConfig(c: Context, cfg: JSONObject?) {
        if (cfg == null || cfg.optString("appId").isBlank() || cfg.optString("apiKey").isBlank()) return
        prefs(c).edit().putString("cfg", cfg.toString()).apply()
    }

    fun init(c: Context): Boolean {
        if (FirebaseApp.getApps(c).isNotEmpty()) return true
        val cfg = prefs(c).getString("cfg", null)?.let { runCatching { JSONObject(it) }.getOrNull() } ?: return false
        return runCatching {
            FirebaseApp.initializeApp(c.applicationContext, FirebaseOptions.Builder()
                .setApplicationId(cfg.getString("appId")).setApiKey(cfg.getString("apiKey"))
                .setGcmSenderId(cfg.optString("sender")).setProjectId(cfg.optString("project", "modaqqeq-shifts")).build())
            true
        }.getOrDefault(false)
    }

    // بعد الدخول وكل مزامنة: ناخد عنوان الموبايل ونحفظه على الأكونت (لو اتغيّر أو عدّى أسبوع)
    fun register(c: Context) {
        if (Account.mode(c) != "user") return
        val app = c.applicationContext
        if (!init(app)) return
        runCatching { FirebaseMessaging.getInstance().token.addOnSuccessListener { t -> if (!t.isNullOrBlank()) Thread { save(app, t) }.start() } }
    }

    private fun docName(uid: String) = "projects/modaqqeq-shifts/databases/(default)/documents/pushTokens/${uid}_owners"

    fun save(c: Context, token: String) {
        if (Account.mode(c) != "user") return
        val p = prefs(c)
        val uid = Account.uid(c) ?: return
        if (p.getString("savedFor", "") == "$uid|$token" && System.currentTimeMillis() - p.getLong("savedAt", 0) < 7 * 86_400_000L) return
        val idt = runCatching { Account.idToken(c) }.getOrNull() ?: return
        val fields = JSONObject().put("uid", JSONObject().put("stringValue", uid)).put("token", JSONObject().put("stringValue", token))
            .put("device", JSONObject().put("stringValue", "owners-android")).put("atMs", JSONObject().put("integerValue", System.currentTimeMillis().toString()))
        val body = JSONObject().put("writes", JSONArray().put(JSONObject().put("update", JSONObject().put("name", docName(uid)).put("fields", fields))))
        val r = runCatching { Net.authed("${Home.FS}:commit", idt, body.toString()) }.getOrNull() ?: return
        if (r.first == 200) p.edit().putString("savedFor", "$uid|$token").putLong("savedAt", System.currentTimeMillis()).apply()
    }

    // الخروج من الأكونت: الموبايل ده ميوصلوش إشعارات الأكونت تاني
    // (uid والتوكن بيتاخدوا قبل ما بيانات الأكونت تتمسح)
    fun unregister(c: Context, uid: String?, idt: String?) {
        if (uid != null && idt != null) runCatching {
            Net.authed("${Home.FS}:commit", idt, JSONObject().put("writes", JSONArray().put(JSONObject().put("delete", docName(uid)))).toString())
        }
        Beat.stop(c, uid, idt)
        if (init(c.applicationContext)) runCatching { FirebaseMessaging.getInstance().deleteToken() }
        prefs(c).edit().remove("savedFor").remove("savedAt").apply()
    }

    // إشعار وصل من السيرفر
    fun onMessage(c: Context, d: Map<String, String>) {
        // السيرفر بيصحّي الموبايل: ابعت المتأخر وقول إنك شغال (من غير أي حاجة تظهر)
        if (d["type"] == "wake") { SendWorker.kick(c); Beat.send(c, true); return }
        if (Account.mode(c) != "user") return
        // موبايل بيستقبل تحويلات سكت: لصاحب المحل
        if (d["type"] == "phone_silent") { Popup.notify(c, d["title"].orEmpty(), d["body"].orEmpty(), ""); return }
        if (!Lock.has(c)) return
        when (d["type"]) {
            "close_report" -> if (closeOn(c)) Popup.closeReport(c, d["title"].orEmpty().ifBlank { "📋 تقرير وردية" }, d["body"].orEmpty(), d["shiftId"].orEmpty(), d["shopId"].orEmpty())
            "expense" -> if (expenseOn(c)) Popup.expense(c, d["title"].orEmpty().ifBlank { "🧾 مصروف جديد" }, d["body"].orEmpty(), d["shiftId"].orEmpty(), d["shopId"].orEmpty())
            "asst_on" -> Asst.activated(c)
            // باقي الأنواع (التحويلات وفواتير المشتريات) Owners بيعرضها بنفسه، فمنكرّرهاش هنا
        }
    }
}

// بيشتغل قبل أي حاجة (حتى لو الإشعار هو اللي صحّى التطبيق): نجهّز Firebase بالبيانات المتحفوظة
class App : android.app.Application() {
    override fun onCreate() { super.onCreate(); runCatching { Push.init(this) }; runCatching { Beat.schedule(this) } }
}

class PushService : FirebaseMessagingService() {
    override fun onNewToken(token: String) { Thread { Push.save(applicationContext, token) }.start() }
    override fun onMessageReceived(m: RemoteMessage) { Push.onMessage(applicationContext, m.data) }
}
