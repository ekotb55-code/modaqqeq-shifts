package com.modaqqeq.owners

import android.content.Context
import android.net.Uri
import org.json.JSONObject

// «🤖 مساعد مدقق»: شات وصوت بيسأل عن محلات صاحب الأكونت بس. بيبان للأونر أو مدير الفرع اللي مدقق فعّل له الخدمة.
// الدخول: السيرفر بيدي تذكرة لمرة واحدة (3 دقايق) بدخول الأونر الحالي، والشاشة بتفتح بيها جوه التطبيق نفسه (AsstActivity).
object Asst {
    private const val SERVER = "https://script.google.com/macros/s/AKfycbzTfKQPcQkHgpQlkRgPOdIWmkCazyErXBTdJATuekjzhsiiA4NmHvEXXec8KTjEvw_Wlw/exec"
    private const val PAGE = "https://ekotb55-code.github.io/modaqqeq-dashboard/assistant/?o=1"
    private fun prefs(c: Context) = c.getSharedPreferences("asst", Context.MODE_PRIVATE)

    private fun boss(c: Context) = Account.mode(c) == "user" && Account.role(c) in listOf("owner", "manager")
    fun on(c: Context) = boss(c) && prefs(c).getString("for", "") == Account.email(c) && prefs(c).getBoolean("on", false)

    // نعرّفه بالمساعد: اللي متفعّل عنده، والأونر اللي لسه (مدير الفرع مايقدرش يفعّله لنفسه)
    fun offer(c: Context) = on(c) || (Account.mode(c) == "user" && Account.role(c) == "owner")
    // كارت التعريف في الرئيسية: لحد ما يفتح الشرح أو يقفله. ولو المساعد اتفعّل بعدها يظهر مرة تانية
    private fun introKey(c: Context) = "intro_" + (if (on(c)) "on_" else "off_") + Account.email(c)
    fun intro(c: Context) = offer(c) && !prefs(c).getBoolean(introKey(c), false)
    fun introDone(c: Context) = prefs(c).edit().putBoolean(introKey(c), true).apply()

    // متفعّل ولا لأ: اللي شغال عنده مرة كل نص ساعة. واللي لسه، كل ما يفتح التطبيق (علشان يظهرله أول ما الإدارة تفعّله)
    fun stale(c: Context) = boss(c) &&
        (prefs(c).getString("for", "") != Account.email(c) || System.currentTimeMillis() - prefs(c).getLong("at", 0) > (if (on(c)) 30 * 60_000 else 20_000))

    // الشاشة المفتوحة دلوقتي (لو فيه) بتعرف إنه اتفعّل من غير ما تتقفل وتتفتح
    @Volatile var changed: (() -> Unit)? = null

    // إشعار من السيرفر لحظة ما الإدارة تفعّله. بنتأكد من سيرفر المساعد نفسه قبل ما نقول للأونر
    fun activated(c: Context) {
        if (!boss(c)) return
        check(c); if (!on(c)) return
        Popup.fahimOn(c); changed?.invoke()
    }

    fun check(c: Context): String? {
        val mail = Account.email(c)
        val uid = Account.uid(c) ?: return null
        val j = runCatching { JSONObject(Net.post(SERVER, JSONObject().put("action", "ownerHas").put("uid", uid).toString())) }.getOrNull() ?: return null
        if (j.optBoolean("ok")) prefs(c).edit().putString("for", mail).putBoolean("on", j.optBoolean("on")).putLong("at", System.currentTimeMillis()).apply()
        return null
    }

    // بترجّع اللينك جاهز للفتح، أو رسالة الخطأ
    fun link(c: Context): Pair<String?, String?> {
        val t = try { Account.idToken(c) } catch (e: Exception) { return null to "مفيش نت · جرّب تاني" } ?: return null to "ادخل بأكونتك تاني"
        val j = try { JSONObject(Net.post(SERVER, JSONObject().put("action", "ownerTicket").put("idToken", t).toString())) }
        catch (e: Exception) { return null to "فهيم أفندي مش بيرد دلوقتي · جرّب تاني" }
        if (!j.optBoolean("ok")) return null to j.optString("error").ifBlank { "فهيم أفندي مش بيرد دلوقتي · جرّب تاني" }
        return PAGE + "#t=" + j.optString("ticket") to null
    }

    // صفحة المساعد نفسها بس هي اللي بتفتح جوه التطبيق
    fun isPage(u: Uri): Boolean { val p = Uri.parse(PAGE); return u.scheme == "https" && u.host == p.host && u.path == p.path }
}
