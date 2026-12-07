package com.modaqqeq.owners

import android.content.Context
import org.json.JSONObject
import java.util.Calendar
import java.util.TimeZone

// «💰 الموقف المالي»: صافي المحل زاد أو قل ليه، يوم بيوم. لمدير المحل وصاحبه، محله هو بس (نفس دخوله في Owners).
// البدر بياخد صورة «الموقف المالي» كل يوم 4 الفجر، فشغل يوم D = من 4 فجر D لـ 4 فجر D+1.
// سيرفر مدقق (finPos في apps-script/Code.gs) بيدخل بدر المحل بأكونت «ربط برامج البيع» وبيرجّع الصورتين وكل الحركات
// والحساب: المفروض الصافي يزيد كام (مجمل الربح + الإيرادات − المصروفات…)، وزاد فعلًا كام، والفرق اللي ملوش حركة.
object FinPos {
    private const val SERVER = "https://script.google.com/macros/s/AKfycbyR23Yqm3vSyiGTD-d4Nn3CQ2NBM-N7xNxKlBIYqfsyVlI7bWVf9NvSAFrr2GxEiCCs/exec"
    private fun prefs(c: Context) = c.getSharedPreferences("finPos", Context.MODE_PRIVATE)
    private val cairo = TimeZone.getTimeZone("Africa/Cairo")

    // آخر يوم اتقفل: قبل 5 الصبح = أول امبارح (صورة 4 الفجر لسه طازة)، بعدها = امبارح
    fun lastDay(now: Long = System.currentTimeMillis()): String {
        val h = Calendar.getInstance(cairo).apply { timeInMillis = now }.get(Calendar.HOUR_OF_DAY)
        return Home.dayKey(now - (if (h < 5) 2 else 1) * 86_400_000L)
    }
    // الأيام اللي ينفع تختارها (آخر 14 يوم اتقفلوا)
    fun days(now: Long = System.currentTimeMillis()): List<String> {
        val last = lastDay(now)
        return (0 until 21).map { Home.dayKey(now - it * 86_400_000L) }.filter { it <= last }.take(14)
    }

    fun shop(c: Context) = prefs(c).getString("shop", "") ?: ""
    fun setShop(c: Context, id: String) = prefs(c).edit().putString("shop", id).apply()
    fun day(c: Context) = prefs(c).getString("day", "") ?: ""          // "" = آخر يوم اتقفل
    fun setDay(c: Context, d: String) = prefs(c).edit().putString("day", d).apply()

    fun cached(c: Context, shopId: String, day: String): JSONObject? =
        prefs(c).getString("r_${shopId}_$day", null)?.let { runCatching { JSONObject(it) }.getOrNull() }
    // آخر نتيجة لأي محل (للكارت في الرئيسية)
    fun latest(c: Context, shopId: String): JSONObject? = cached(c, shopId, lastDay())
    fun forget(c: Context) = prefs(c).edit().clear().apply()

    private fun err(e: String) = when (e) {
        "login" -> "ادخل بأكونتك تاني"
        "role" -> "الأكونت ده مش أونر ولا مدير"
        "shop" -> "المحل ده مش من محلاتك"
        "noconn" -> "المحل ده مش مربوط بسيستم البدر في «ربط برامج البيع»"
        "nosheet" -> "سيرفر مدقق مش واصل لـ«دليل الموظفين»"
        "poslogin" -> "أكونت البدر بتاع المحل في «ربط برامج البيع» مش بيدخل"
        "notyet" -> "صورة الموقف المالي لليوم ده لسه ما اتاخدتش (بتتاخد 4 الفجر)"
        "nosnap" -> "مفيش موقف مالي متسجّل لليوم ده في السيستم"
        "future" -> "اليوم ده لسه مجاش"
        "unknown action" -> "السيرفر لسه ما اتحدّثش · جرّب كمان 10 دقايق"
        else -> "مقدرناش نجيب الموقف المالي · جرّب تاني"
    }

    // أثر تغيير أسعار الشراء (finPrices): بيتحسب على كذا نداء؛ onProgress بياخد (خلص كام، من كام)
    fun prices(c: Context, shopId: String, day: String): JSONObject? =
        prefs(c).getString("p_${shopId}_$day", null)?.let { runCatching { JSONObject(it) }.getOrNull() }
    fun loadPrices(c: Context, shopId: String, day: String, fresh: Boolean, onProgress: (Int, Int) -> Unit): String? {
        val t = try { Account.idToken(c) } catch (e: Exception) { return "مفيش نت" } ?: return "ادخل بأكونتك تاني"
        var first = fresh
        repeat(20) {
            val j = try {
                JSONObject(Net.post(SERVER, JSONObject().put("action", "finPrices").put("idToken", t).put("shopId", shopId).put("day", day).put("fresh", first).toString()))
            } catch (e: Exception) { return "مفيش نت · جرّب تاني" }
            first = false
            if (!j.optBoolean("ok")) return err(j.optString("error"))
            if (j.optBoolean("done")) { prefs(c).edit().putString("p_${shopId}_$day", j.toString()).apply(); return null }
            onProgress(j.optInt("progress"), j.optInt("of"))
        }
        return "الحسبة طوّلت · جرّب تاني"
    }

    fun load(c: Context, shopId: String, day: String, fresh: Boolean): String? {
        val t = try { Account.idToken(c) } catch (e: Exception) { return "مفيش نت" } ?: return "ادخل بأكونتك تاني"
        val j = try {
            JSONObject(Net.post(SERVER, JSONObject().put("action", "finPos").put("idToken", t).put("shopId", shopId).put("day", day).put("fresh", fresh).toString()))
        } catch (e: Exception) { return "مفيش نت · جرّب تاني" }
        if (!j.optBoolean("ok")) return err(j.optString("error"))
        // نحتفظ بآخر 30 نتيجة بس
        val p = prefs(c)
        val keys = p.all.keys.filter { it.startsWith("r_") }.sorted()
        p.edit().apply {
            if (keys.size > 30) keys.take(keys.size - 30).forEach { remove(it); remove("p_" + it.removePrefix("r_")) }
            putString("r_${shopId}_${j.optString("day")}", j.toString())
        }.apply()
        return null
    }
}
