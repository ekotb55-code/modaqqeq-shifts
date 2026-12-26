package com.modaqqeq.owners

import android.app.Activity
import android.content.Context
import android.net.Uri
import androidx.browser.customtabs.CustomTabColorSchemeParams
import androidx.browser.customtabs.CustomTabsIntent
import org.json.JSONObject

// «🤖 مساعد مدقق»: شات وصوت بيسأل عن محلات صاحب الأكونت بس. بيبان للأونر أو مدير الفرع اللي مدقق فعّل له الخدمة.
// الدخول: السيرفر بيدي تذكرة لمرة واحدة (3 دقايق) بدخول الأونر الحالي، والشاشة بتفتح بيها في المتصفح جوه التطبيق (علشان المايك يشتغل).
object Asst {
    private const val SERVER = "https://script.google.com/macros/s/AKfycbzTfKQPcQkHgpQlkRgPOdIWmkCazyErXBTdJATuekjzhsiiA4NmHvEXXec8KTjEvw_Wlw/exec"
    private const val PAGE = "https://ekotb55-code.github.io/modaqqeq-dashboard/assistant/?o=1"
    private fun prefs(c: Context) = c.getSharedPreferences("asst", Context.MODE_PRIVATE)

    private fun boss(c: Context) = Account.mode(c) == "user" && Account.role(c) in listOf("owner", "manager")
    fun on(c: Context) = boss(c) && prefs(c).getString("for", "") == Account.email(c) && prefs(c).getBoolean("on", false)

    // متفعّل ولا لأ: مرة كل نص ساعة بالكتير
    fun stale(c: Context) = boss(c) &&
        (prefs(c).getString("for", "") != Account.email(c) || System.currentTimeMillis() - prefs(c).getLong("at", 0) > 30 * 60_000)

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
        catch (e: Exception) { return null to "المساعد مش بيرد دلوقتي · جرّب تاني" }
        if (!j.optBoolean("ok")) return null to j.optString("error").ifBlank { "المساعد مش بيرد دلوقتي · جرّب تاني" }
        return PAGE + "#t=" + j.optString("ticket") to null
    }

    fun open(a: Activity, url: String): Boolean {
        val tab = CustomTabsIntent.Builder().setShowTitle(true)
            .setDefaultColorSchemeParams(CustomTabColorSchemeParams.Builder().setToolbarColor(0xFF0E2A47.toInt()).build()).build()
        // كروم الأول علشان الصوت، ولو مش موجود المتصفح الأساسي
        return runCatching { tab.intent.setPackage("com.android.chrome"); tab.launchUrl(a, Uri.parse(url)) }.isSuccess ||
            runCatching { tab.intent.setPackage(null); tab.launchUrl(a, Uri.parse(url)) }.isSuccess
    }
}
