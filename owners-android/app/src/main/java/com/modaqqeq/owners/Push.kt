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

    // إشعار المصروفات (من ☰ ← 🎨 الشاشة)
    fun expenseOn(c: Context) = prefs(c).getBoolean("expense", true)
    fun setExpense(c: Context, v: Boolean) = prefs(c).edit().putBoolean("expense", v).apply()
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
        if (init(c.applicationContext)) runCatching { FirebaseMessaging.getInstance().deleteToken() }
        prefs(c).edit().remove("savedFor").remove("savedAt").apply()
    }

    // إشعار وصل من السيرفر
    fun onMessage(c: Context, d: Map<String, String>) {
        if (Account.mode(c) != "user" || !Lock.has(c)) return
        when (d["type"]) {
            "expense" -> if (expenseOn(c)) Popup.expense(c, d["title"].orEmpty().ifBlank { "🧾 مصروف جديد" }, d["body"].orEmpty(), d["shiftId"].orEmpty(), d["shopId"].orEmpty())
            // باقي الأنواع (التحويلات وفواتير المشتريات) Owners بيعرضها بنفسه، فمنكرّرهاش هنا
        }
    }
}

// بيشتغل قبل أي حاجة (حتى لو الإشعار هو اللي صحّى التطبيق): نجهّز Firebase بالبيانات المتحفوظة
class App : android.app.Application() {
    override fun onCreate() { super.onCreate(); runCatching { Push.init(this) } }
}

class PushService : FirebaseMessagingService() {
    override fun onNewToken(token: String) { Thread { Push.save(applicationContext, token) }.start() }
    override fun onMessageReceived(m: RemoteMessage) { Push.onMessage(applicationContext, m.data) }
}
