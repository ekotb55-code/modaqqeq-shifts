package com.modaqqeq.owners

import android.content.Context
import android.content.Intent
import androidx.work.Constraints
import androidx.work.CoroutineWorker
import androidx.work.ExistingPeriodicWorkPolicy
import androidx.work.NetworkType
import androidx.work.PeriodicWorkRequestBuilder
import androidx.work.WorkManager
import androidx.work.WorkerParameters
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import org.json.JSONObject
import java.net.URLEncoder
import java.util.concurrent.TimeUnit

// The phone either belongs to a person (owner / manager signs in with his Modaqqeq account)
// or sits in the shop (linked once with a code from Setup, no password, no numbers shown).
// Either way the wallets come by themselves from Modaqqeq: nothing to copy or paste.
object Account {
    const val SERVER = "https://script.google.com/macros/s/AKfycbwOUayDsXPiUJPCXfE6JQWzMfKdWXbaDHNbvKv7qhrEkzcGSLHervdq5NzDZirfFg/exec"
    private const val KEY = "AIzaSyCRCvSveuol7K9eQdDVTPEFundBVD8HtWs" // Firebase web key (public)
    private fun prefs(c: Context) = c.getSharedPreferences("account", Context.MODE_PRIVATE)

    fun mode(c: Context) = prefs(c).getString("mode", "") ?: ""          // "" | "user" | "shop"
    fun name(c: Context) = prefs(c).getString("name", "") ?: ""
    fun email(c: Context) = prefs(c).getString("email", "") ?: ""
    fun shopName(c: Context) = prefs(c).getString("shopName", "") ?: ""
    fun lastSync(c: Context) = prefs(c).getLong("syncAt", 0)
    fun isShopPhone(c: Context) = mode(c) == "shop"
    // موبايل اتربط بالـQR من شاشة الكاشير: ليه رقمه هو، ومربوط بدرج (الكاشير الأساسي أو الفرعي)
    fun deviceId(c: Context) = prefs(c).getString("deviceId", "") ?: ""
    fun deviceToken(c: Context) = prefs(c).getString("deviceToken", "") ?: ""
    fun registerName(c: Context) = prefs(c).getString("registerName", "") ?: ""
    fun shopLabel(c: Context) = shopName(c) + (registerName(c).takeIf { it.isNotBlank() && deviceId(c).isNotBlank() }?.let { " · $it" } ?: "")

    // الربط الجديد خلص: الموبايل بقى موبايل المحل لدرج معيّن، ومفيش أكونت متسجّل عليه
    fun useLinkedPhone(c: Context, dev: JSONObject): String? {
        prefs(c).edit().clear().putString("mode", "shop").putString("shopId", dev.optString("shopId")).putString("shopName", dev.optString("shopName"))
            .putString("deviceId", dev.optString("deviceId")).putString("deviceToken", dev.optString("token"))
            .putString("register", dev.optString("register")).putString("registerName", dev.optString("registerName")).apply()
        Store.saveConns(c, Store.conns(c).filter { !it.managed })   // المحافظ القديمة تتشال، وييجي اللي المدير علّم عليه
        return sync(c)
    }

    // ── sign in (same login as the shifts app: email + password, or username + PIN) ──
    fun signIn(c: Context, login: String, secret: String): String? {
        val isEmail = login.contains("@")
        val email = if (isEmail) login.trim() else cashierEmail(login)
        val pass = if (isEmail) secret else "mdq-${secret.trim()}-shift"
        val r = try {
            Net.call("https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=$KEY",
                JSONObject().put("email", email).put("password", pass).put("returnSecureToken", true).toString(), "application/json")
        } catch (e: Exception) { return "مفيش نت · جرّب تاني" }
        val j = runCatching { JSONObject(r.second) }.getOrNull() ?: return "حصلت مشكلة · جرّب تاني"
        if (r.first >= 400) {
            val m = j.optJSONObject("error")?.optString("message") ?: ""
            return when {
                m.contains("TOO_MANY") -> "محاولات كتير · استنى شوية وجرّب تاني"
                m.contains("DISABLED") -> "الأكونت ده متوقف"
                else -> "الإيميل أو الباسورد غلط"
            }
        }
        prefs(c).edit().putString("mode", "user").putString("email", email).putString("refresh", j.optString("refreshToken"))
            .putString("idToken", j.optString("idToken")).putLong("idExp", System.currentTimeMillis() + 50 * 60_000).apply()
        var err = sync(c)
        // الإيميل والباسورد صح بس السيرفر واقف (زي لما الحد اليومي بتاع جوجل يخلص): يدخل عادي، والمحافظ بتيجي لوحدها لما يرجع
        if (err != null && syncDown) err = profile(c)
        if (err != null) signOut(c)
        return err
    }

    // اسمه ودوره من قاعدة البيانات على طول بدخوله هو (من غير السيرفر). null = تمام
    private fun profile(c: Context): String? {
        val t = prefs(c).getString("idToken", null) ?: return "ادخل بأكونتك تاني"
        val id = uid(c) ?: return "ادخل بأكونتك تاني"
        val r = try { Net.authed(Home.FS + "/users/" + id, t, null) } catch (e: Exception) { return "مفيش نت · جرّب تاني" }
        if (r.first == 404) return NOT_OWNER
        val f = (if (r.first == 200) runCatching { JSONObject(r.second).optJSONObject("fields") }.getOrNull() else null) ?: return "حصلت مشكلة · جرّب تاني"
        val role = f.optJSONObject("role")?.optString("stringValue") ?: ""
        if (f.optJSONObject("disabled")?.optBoolean("booleanValue") == true || role !in listOf("owner", "manager", "admin", "support")) return NOT_OWNER
        prefs(c).edit().putString("name", f.optJSONObject("name")?.optString("stringValue") ?: "").putString("role", role).apply()
        schedule(c)
        InvoiceWatch.schedule(c)
        return null
    }

    fun role(c: Context) = prefs(c).getString("role", "") ?: ""
    // the account's id is inside the sign-in token itself
    fun uid(c: Context): String? {
        val t = idToken(c) ?: return null
        return runCatching { JSONObject(String(android.util.Base64.decode(t.split(".")[1], android.util.Base64.URL_SAFE or android.util.Base64.NO_WRAP or android.util.Base64.NO_PADDING))).optString("user_id") }.getOrNull()
    }

    fun idToken(c: Context): String? {
        val p = prefs(c)
        if (System.currentTimeMillis() < p.getLong("idExp", 0)) p.getString("idToken", null)?.let { return it }
        val refresh = p.getString("refresh", null) ?: return null
        val r = Net.call("https://securetoken.googleapis.com/v1/token?key=$KEY",
            "grant_type=refresh_token&refresh_token=" + URLEncoder.encode(refresh, "UTF-8"), "application/x-www-form-urlencoded")
        if (r.first >= 400) return null
        val j = JSONObject(r.second)
        p.edit().putString("idToken", j.optString("id_token")).putString("refresh", j.optString("refresh_token", refresh))
            .putLong("idExp", System.currentTimeMillis() + 50 * 60_000).apply()
        return j.optString("id_token")
    }

    // ── shop phone: the 6-digit code (or its QR) from Setup → «اربط موبايل المحل» ──
    fun pair(c: Context, code: String): String? {
        val j = try { JSONObject(Net.post(SERVER, JSONObject().put("action", "pair").put("code", code.trim()).toString())) }
        catch (e: Exception) { return "مفيش نت · جرّب تاني" }
        if (!j.optBoolean("ok")) return if (j.optString("error") == "expired") "الكود خلص · اعمل كود جديد من الإعدادات" else "الكود غلط أو اتستخدم قبل كده · اعمل كود جديد"
        prefs(c).edit().putString("mode", "shop").putString("shopId", j.optString("shopId")).putString("shopName", j.optString("shopName"))
            .putString("token", j.optString("token")).remove("deviceId").remove("deviceToken").remove("register").remove("registerName").apply()
        val err = sync(c)
        if (err != null) signOut(c)
        return err
    }

    // زرار «🧪 جرّب»: تجربة بتظهر على شاشة الكاشير في المحل (مش بتتحسب). على سيرفر «مدقق الورديات» الجديد.
    private const val TEST_SERVER = "https://script.google.com/macros/s/AKfycbyR23Yqm3vSyiGTD-d4Nn3CQ2NBM-N7xNxKlBIYqfsyVlI7bWVf9NvSAFrr2GxEiCCs/exec"
    fun sendTest(c: Context): String? {
        val p = prefs(c)
        val body = when (mode(c)) {
            "user" -> {
                val t = try { idToken(c) } catch (e: Exception) { return "مفيش نت · جرّب تاني" } ?: return "ادخل بأكونتك تاني"
                JSONObject().put("action", "phoneTest").put("idToken", t)
            }
            "shop" -> if (deviceId(c).isNotBlank()) JSONObject().put("action", "phoneTest").put("deviceId", deviceId(c)).put("token", deviceToken(c))
                else JSONObject().put("action", "phoneTest").put("shopId", p.getString("shopId", "")).put("token", p.getString("token", ""))
            else -> return "اربط الموبايل الأول"
        }
        val j = try { JSONObject(Net.post(TEST_SERVER, body.toString())) } catch (e: Exception) { return "مفيش نت · جرّب تاني" }
        if (j.optBoolean("ok")) return null
        return when (j.optString("error")) {
            "unknown action" -> "السيرفر لسه ما اتحدّثش · التجربة ظهرت هنا بس"
            "unpaired" -> "موبايل المحل مش مربوط · اربطه تاني"
            "nokeys" -> "مفيش محافظ على الموبايل ده لسه"
            "login" -> "ادخل بأكونتك تاني"
            else -> "مقدرناش نبعت التجربة · جرّب تاني"
        }
    }

    // ── bring the wallets from Modaqqeq ──
    private const val NOT_OWNER = "الأكونت ده مش أونر ولا مدير فرع · التطبيق ده لصاحب المحل والمدير بس"
    @Volatile private var syncDown = false   // آخر مرة السيرفر نفسه هو اللي ماردّش (مش رفض للأكونت)
    fun sync(c: Context): String? {
        syncDown = false
        val p = prefs(c)
        val body = when (mode(c)) {
            "user" -> {
                val t = try { idToken(c) } catch (e: Exception) { return "مفيش نت · هنحدّث لما النت يرجع" } ?: return "ادخل بأكونتك تاني"
                JSONObject().put("action", "mykeys").put("idToken", t)
            }
            "shop" -> if (deviceId(c).isNotBlank()) JSONObject().put("action", "shopkeys").put("deviceId", deviceId(c)).put("token", deviceToken(c))
                else JSONObject().put("action", "shopkeys").put("shopId", p.getString("shopId", "")).put("token", p.getString("token", ""))
            else -> return null
        }
        val j = try { JSONObject(Net.post(SERVER, body.toString())) } catch (e: Exception) { syncDown = true; return "مفيش نت · هنحدّث لما النت يرجع" }
        if (!j.optBoolean("ok")) {
            return when (j.optString("error")) {
                "role" -> NOT_OWNER
                "unpaired" -> { signOut(c); "موبايل المحل اتفك ربطه · اربطه تاني" }
                "login" -> "ادخل بأكونتك تاني"
                else -> { syncDown = true; "السيرفر مش بيرد دلوقتي · المحافظ هتيجي لوحدها لما يرجع" }
            }
        }
        val e = p.edit().putLong("syncAt", System.currentTimeMillis())
        if (mode(c) == "user") e.putString("name", j.optString("name")).putString("role", j.optString("role"))
        if (mode(c) == "shop" && j.optString("shopName").isNotBlank()) e.putString("shopName", j.optString("shopName"))
        if (mode(c) == "shop" && j.optString("registerName").isNotBlank()) e.putString("registerName", j.optString("registerName"))
        e.apply()
        val arr = j.optJSONArray("keys")
        Store.applyManaged(c, (0 until (arr?.length() ?: 0)).map { arr!!.getJSONObject(it) })
        if (mode(c) == "user") { Push.saveConfig(c, j.optJSONObject("push")); Push.register(c) }
        schedule(c)
        InvoiceWatch.schedule(c)
        return null
    }

    fun signOut(c: Context) {
        if (mode(c) == "user") {
            // من غير نت (ممكن نكون على الـ UI thread): الـ uid جوه التوكن المتحفوظ نفسه
            val p = prefs(c); val raw = p.getString("idToken", null)
            val uid = raw?.let { t -> runCatching { JSONObject(String(android.util.Base64.decode(t.split(".")[1], android.util.Base64.URL_SAFE or android.util.Base64.NO_WRAP or android.util.Base64.NO_PADDING))).optString("user_id") }.getOrNull() }
            val idt = raw?.takeIf { System.currentTimeMillis() < p.getLong("idExp", 0) }
            Thread { runCatching { Push.unregister(c.applicationContext, uid, idt) } }.start()
        }
        prefs(c).edit().clear().apply()
        Lock.clear(c); Photo.save(c, null); Store.setReadOff(c, false)
        Store.saveConns(c, Store.conns(c).filter { !it.managed })
        WorkManager.getInstance(c).cancelUniqueWork("sync")
        InvoiceWatch.cancel(c)
        AboReport.forget(c)
        Removed.forget(c)
    }

    // every 6 hours: a wallet added or moved in Setup shows up by itself
    fun schedule(c: Context) {
        val req = PeriodicWorkRequestBuilder<SyncWorker>(6, TimeUnit.HOURS)
            .setConstraints(Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build()).build()
        WorkManager.getInstance(c).enqueueUniquePeriodicWork("sync", ExistingPeriodicWorkPolicy.KEEP, req)
    }

    // نفس تحويل اسم المستخدم لإيميل اللي في تطبيق الورديات (src/lib.js: normUsername / cashierEmail)
    fun normUsername(u: String): String {
        var n = u.trim().lowercase()
        n = n.map { ch -> val i = "٠١٢٣٤٥٦٧٨٩".indexOf(ch); if (i >= 0) ('0' + i) else ch }.joinToString("")
        n = n.replace(Regex("[ً-ٰٟـ]"), "")
            .replace(Regex("[أإآٱ]"), "ا").replace("ى", "ي").replace("ة", "ه").replace("ؤ", "و").replace("ئ", "ي")
            .replace(Regex("\\s+"), "")
        return n
    }
    fun cashierEmail(u: String): String {
        val n = normUsername(u)
        if (Regex("^[a-z0-9._-]+$").matches(n)) return "$n@cashier.modaqqeq.app"
        return "ar-" + n.toByteArray(Charsets.UTF_8).joinToString("") { "%02x".format(it) } + "@cashier.modaqqeq.app"
    }
}

class SyncWorker(ctx: Context, params: WorkerParameters) : CoroutineWorker(ctx, params) {
    override suspend fun doWork(): Result = withContext(Dispatchers.IO) {
        if (Account.mode(applicationContext).isEmpty()) return@withContext Result.success()
        Account.sync(applicationContext)
        Result.success()
    }
}

// Where each kind of wallet's messages come from, so nobody has to choose apps or senders.
object Defaults {
    private val BANKS = listOf("ALEXBANK", "AlexBank", "CIB", "BanqueMisr", "Banque Misr", "QNB", "AAIB", "NBE", "HSBC", "ADIB", "EGBANK", "SAIB", "FAB", "BDC", "MIDBANK", "InstaPay")
    fun senders(wallet: String, nbeToo: Boolean): List<String> = when {
        wallet.startsWith("insta") -> BANKS.filter { !(nbeToo && it == "NBE") } // رسالة NBE تروح لمحفظة الأهلي فون كاش بس
        wallet == "nbe" -> listOf("NBE")
        wallet.startsWith("vf") -> listOf("VF-Cash", "VFCash", "VF Cash", "Vodafone")
        else -> emptyList()
    }
    private fun appRe(wallet: String) = Regex(when {
        wallet.startsWith("insta") -> "insta ?pay|انستا ?باي|إنستا ?باي"
        wallet == "nbe" -> "phone ?cash|فون ?كاش|الأهلي|الاهلي|\\bnbe\\b"
        wallet.startsWith("vf") -> "vodafone ?cash|فودافون ?كاش|ana vodafone|انا فودافون|أنا فودافون"
        else -> "^$"
    }, RegexOption.IGNORE_CASE)
    fun apps(c: Context, wallet: String): List<Pair<String, String>> {
        val pm = c.packageManager
        val i = Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER)
        val re = appRe(wallet)
        return pm.queryIntentActivities(i, 0).map { it.activityInfo.packageName to it.loadLabel(pm).toString() }
            .distinctBy { it.first }.filter { it.first != c.packageName && re.containsMatchIn(it.second + " " + it.first) }
    }
}
