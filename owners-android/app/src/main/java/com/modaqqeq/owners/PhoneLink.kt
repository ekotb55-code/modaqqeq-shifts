package com.modaqqeq.owners

import android.content.Context
import android.os.Build
import org.json.JSONArray
import org.json.JSONObject
import java.net.URLEncoder

// ربط موبايل المحل من غير كود: المدير أو الأونر بيدخل مرة واحدة على الموبايل (من غير ما الأكونت يفضل عليه)،
// يختار الفرع والدرج (الكاشير الأساسي أو الفرعي)، ويطلب QR يظهر على شاشة الكاشير ده في تطبيق الورديات.
// الموبايل يصوّره ← يتربط بالدرج ده، والمدير يعلّم على المحافظ اللي على الموبايل.
object PhoneLink {
    private const val KEY = "AIzaSyCRCvSveuol7K9eQdDVTPEFundBVD8HtWs" // Firebase web key (public)

    // دخول المدير: في الذاكرة بس، بيتمسح أول ما الربط يخلص
    var idToken: String? = null; private set
    private var refresh: String? = null
    private var idExp = 0L
    var who = ""; private set

    fun clear() { idToken = null; refresh = null; idExp = 0; who = "" }

    private fun token(): String? {
        if (idToken != null && System.currentTimeMillis() < idExp) return idToken
        val rt = refresh ?: return null
        val r = Net.call("https://securetoken.googleapis.com/v1/token?key=$KEY",
            "grant_type=refresh_token&refresh_token=" + URLEncoder.encode(rt, "UTF-8"), "application/x-www-form-urlencoded")
        if (r.first >= 400) return null
        val j = JSONObject(r.second)
        idToken = j.optString("id_token"); refresh = j.optString("refresh_token", rt); idExp = System.currentTimeMillis() + 50 * 60_000
        return idToken
    }

    private fun err(code: String) = when (code) {
        "login" -> "ادخل تاني"
        "role" -> "الأكونت ده مش أونر ولا مدير · المدير أو الأونر بس اللي يربط موبايل المحل"
        "shop" -> "الفرع ده مش من فروعك"
        "reg" -> "الكاشير ده مبقاش موجود في إعدادات المحل"
        "code" -> "ده مش الكود اللي طلبته · اطلب QR جديد"
        "used" -> "الكود ده اتستخدم قبل كده · اطلب QR جديد"
        "expired" -> "الكود خلص وقته · اطلب QR جديد"
        "other" -> "الكود ده طلبه حد تاني · اطلب QR من الموبايل ده"
        "unpaired" -> "الربط اتلغى · ابدأ من الأول"
        else -> "حصلت مشكلة · جرّب تاني"
    }
    private fun call(body: JSONObject): JSONObject = JSONObject(Net.post(Account.SERVER, body.toString()))

    // ١) دخول المدير / الأونر ← فروعه وأدراج كل فرع
    fun signIn(login: String, secret: String): Pair<String?, List<JSONObject>> {
        val isEmail = login.contains("@")
        val email = if (isEmail) login.trim() else Account.cashierEmail(login)
        val pass = if (isEmail) secret else "mdq-${secret.trim()}-shift"
        val r = try {
            Net.call("https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=$KEY",
                JSONObject().put("email", email).put("password", pass).put("returnSecureToken", true).toString(), "application/json")
        } catch (e: Exception) { return "مفيش نت · جرّب تاني" to emptyList() }
        val j = runCatching { JSONObject(r.second) }.getOrNull() ?: return "حصلت مشكلة · جرّب تاني" to emptyList()
        if (r.first >= 400) {
            val m = j.optJSONObject("error")?.optString("message") ?: ""
            return when {
                m.contains("TOO_MANY") -> "محاولات كتير · استنى شوية وجرّب تاني"
                m.contains("DISABLED") -> "الأكونت ده متوقف"
                else -> "الإيميل أو الباسورد غلط"
            } to emptyList()
        }
        idToken = j.optString("idToken"); refresh = j.optString("refreshToken"); idExp = System.currentTimeMillis() + 50 * 60_000
        val s = try { call(JSONObject().put("action", "linkShops").put("idToken", idToken)) } catch (e: Exception) { clear(); return "مفيش نت · جرّب تاني" to emptyList() }
        if (!s.optBoolean("ok")) { clear(); return err(s.optString("error")) to emptyList() }
        who = s.optString("name")
        val arr = s.optJSONArray("shops") ?: JSONArray()
        val list = (0 until arr.length()).map { arr.getJSONObject(it) }
        if (list.isEmpty()) { clear(); return "الأكونت ده مالوش فروع" to emptyList() }
        return null to list
    }

    // ٢) اطلب QR على شاشة الكاشير ده
    fun start(shopId: String, reg: String): Pair<String?, JSONObject?> {
        val t = try { token() } catch (e: Exception) { return "مفيش نت · جرّب تاني" to null } ?: return "ادخل تاني" to null
        val j = try { call(JSONObject().put("action", "linkStart").put("idToken", t).put("shopId", shopId).put("register", reg)) } catch (e: Exception) { return "مفيش نت · جرّب تاني" to null }
        return if (j.optBoolean("ok")) null to j else err(j.optString("error")) to null
    }

    // الـQR ظهر على الشاشة ولا لسه؟ (من Firebase على طول بدخول المدير، من غير ما نتعب السيرفر)
    // wait = لسه مظهرش · shown = ظاهر على الشاشة · done = اتستخدم · gone = في طلب أحدث أو اتمسح
    fun status(shopId: String, id: String): String {
        val t = token() ?: return ""
        val r = Net.authed("${Home.FS}/shops/$shopId?mask.fieldPaths=phoneLink", t, null)
        if (r.first >= 400) return ""
        val f = JSONObject(r.second).optJSONObject("fields")?.optJSONObject("phoneLink")?.optJSONObject("mapValue")?.optJSONObject("fields") ?: return "gone"
        if (f.optJSONObject("id")?.optString("stringValue") != id) return "gone"
        return f.optJSONObject("status")?.optString("stringValue") ?: ""
    }

    // ٣) الموبايل صوّر الـQR: «MDQLINK:المحل:الطلب:السر»
    fun done(c: Context, qr: String): Pair<String?, JSONObject?> {
        val p = qr.removePrefix("MDQLINK:").split(":")
        if (p.size != 3) return "ده مش كود ربط مدقق" to null
        val t = try { token() } catch (e: Exception) { return "مفيش نت · جرّب تاني" to null } ?: return "ادخل تاني" to null
        val body = JSONObject().put("action", "linkDone").put("idToken", t).put("shopId", p[0]).put("id", p[1]).put("secret", p[2])
            .put("model", "${Build.MANUFACTURER} ${Build.MODEL}")
        Account.deviceId(c).takeIf { it.isNotBlank() }?.let { body.put("prevId", it).put("prevToken", Account.deviceToken(c)) }
        val j = try { call(body) } catch (e: Exception) { return "مفيش نت · جرّب تاني" to null }
        return if (j.optBoolean("ok")) null to j else err(j.optString("error")) to null
    }

    // ٤) المحافظ اللي المدير علّم عليها ← الموبايل يبقى موبايل المحل والمدير يخرج
    fun finish(c: Context, dev: JSONObject, keys: List<String>): String? {
        val j = try {
            call(JSONObject().put("action", "linkKeys").put("deviceId", dev.optString("deviceId")).put("token", dev.optString("token")).put("keys", JSONArray(keys)))
        } catch (e: Exception) { return "مفيش نت · جرّب تاني" }
        if (!j.optBoolean("ok")) return err(j.optString("error"))
        val e = Account.useLinkedPhone(c, dev)
        clear()
        return e
    }

    // «🧪 جرّب الربط»: رقم بيظهر على شاشة الكاشير اللي الموبايل مربوط بيها
    private fun devBody(c: Context, action: String): JSONObject {
        val b = JSONObject().put("action", action)
        val id = Account.deviceId(c)
        return if (id.isNotBlank()) b.put("deviceId", id).put("token", Account.deviceToken(c))
        else b.put("shopId", Account.shopIdOf(c)).put("token", Account.legacyToken(c))
    }
    fun testSend(c: Context, code: String): Pair<String?, JSONObject?> {
        val j = try { call(devBody(c, "linkTest").put("code", code)) } catch (e: Exception) { return "مفيش نت · جرّب تاني" to null }
        return if (j.optBoolean("ok")) null to j else when (j.optString("error")) {
            "unpaired" -> "الموبايل ده مش مربوط بالمحل · اربطه تاني"
            "code" -> "اكتب رقم"
            else -> "حصلت مشكلة · جرّب تاني"
        } to null
    }
    // wait · shown · expired · gone · unpaired · "" (النت)
    fun testStatus(c: Context, id: String): String = runCatching {
        val j = call(devBody(c, "testStatus").put("id", id))
        if (j.optBoolean("ok")) j.optString("status") else "unpaired"
    }.getOrDefault("")
}
