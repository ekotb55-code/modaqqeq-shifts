package com.modaqqeq.owners

import android.content.Context
import org.json.JSONObject

// «تقرير أبو سمرة اليومي» (التحصيل اليومي) لصاحب كل محل: محله هو بس، ومن غير أي تسجيل دخول.
// التقرير بيتعمل ويتحفظ في «إدارة أبو سمرة» (السحب الليلي 1:30 بيقفل امبارح). سيرفر مدقق (aboCol) بيقراه هناك
// وبيرجّع لكل أونر/مدير محلاته هو بس (بنفس دخوله في Owners): المبيعات، المرتجع، الصافي، النسبة،
// المفروض يتحصّل (صافي × النسبة)، واتحصّل فعلي.
object AboReport {
    // نفس سيرفر «حسابي في المحلات» (مشروع «مدقق الورديات»)
    private const val SERVER = "https://script.google.com/macros/s/AKfycbyR23Yqm3vSyiGTD-d4Nn3CQ2NBM-N7xNxKlBIYqfsyVlI7bWVf9NvSAFrr2GxEiCCs/exec"
    private fun prefs(c: Context) = c.getSharedPreferences("aboReport2", Context.MODE_PRIVATE)

    fun cached(c: Context): JSONObject? = prefs(c).getString("last", null)?.let { runCatching { JSONObject(it) }.getOrNull() }
    fun range(c: Context) = prefs(c).getString("range", "y") ?: "y"
    fun setRange(c: Context, r: String) = prefs(c).edit().putString("range", r).apply()
    fun forget(c: Context) { prefs(c).edit().clear().apply(); c.getSharedPreferences("aboReport", Context.MODE_PRIVATE).edit().clear().apply() }
    // محلاتك فيها فرع من فروع التقرير؟ (لو لأ الكارت والصفحة مبيظهروش)
    fun has(c: Context) = cached(c)?.optJSONArray("shops")?.length()?.let { it > 0 } == true
    // امبارح (الأساسي في الرئيسية) متحفوظ لوحده علشان الكارت يفضل ثابت مهما اخترت فترة في الصفحة
    fun yesterday(c: Context): JSONObject? = prefs(c).getString("y", null)?.let { runCatching { JSONObject(it) }.getOrNull() }

    private fun err(e: String) = when (e) {
        "login" -> "ادخل بأكونتك تاني"
        "role" -> "الأكونت ده مش أونر ولا مدير"
        "nosheet", "abouser" -> "سيرفر مدقق مش واصل لـ«دليل الموظفين»"
        "abologin" -> "أكونت إدارة أبو سمرة على السيرفر اتغيّر"
        "abooff" -> "التحصيل اليومي مش شغال في إدارة أبو سمرة دلوقتي"
        "unknown action" -> "السيرفر لسه ما اتحدّثش"
        else -> "مقدرناش نجيب التقرير · جرّب تاني"
    }

    // الفترة: y = امبارح · 7 = آخر 7 أيام · m = الشهر ده · 30 = آخر 30 يوم (لحد امبارح، لأن النهارده لسه ما اتقفلش)
    fun period(r: String, now: Long = System.currentTimeMillis()): Pair<String, String> {
        val day = 86_400_000L
        val to = Home.dayKey(now - day)
        return when (r) {
            "7" -> Home.dayKey(now - 7 * day) to to
            "14" -> Home.dayKey(now - 14 * day) to to
            "30" -> Home.dayKey(now - 30 * day) to to
            "m" -> Home.dayKey(now).substring(0, 8) + "01" to to
            else -> to to to
        }.let { (f, t) -> if (f > t) t to t else f to t }
    }

    private fun fetch(c: Context, r: String): Pair<JSONObject?, String?> {
        val t = try { Account.idToken(c) } catch (e: Exception) { return null to "مفيش نت" } ?: return null to "ادخل بأكونتك تاني"
        val (from, to) = period(r)
        val j = try { JSONObject(Net.post(SERVER, JSONObject().put("action", "aboCol").put("idToken", t).put("from", from).put("to", to).toString())) }
            catch (e: Exception) { return null to "مفيش نت · جرّب تاني" }
        if (!j.optBoolean("ok")) return null to err(j.optString("error"))
        return j.put("at", System.currentTimeMillis()).put("range", r) to null
    }
    // امبارح (للرئيسية) + الفترة المختارة (للصفحة)
    fun load(c: Context): String? {
        c.getSharedPreferences("aboReport", Context.MODE_PRIVATE).edit().clear().apply()   // النسخة الأولى كانت بتحفظ أكونت إدارة أبو سمرة: مش محتاجينه
        val (y, e) = fetch(c, "y")
        if (y == null) return e
        prefs(c).edit().putString("y", y.toString()).apply()
        val r = range(c)
        if (r == "y") { prefs(c).edit().putString("last", y.toString()).apply(); return null }
        val (d, e2) = fetch(c, r)
        if (d != null) prefs(c).edit().putString("last", d.toString()).apply()
        return e2
    }

    // للرسوم البيانية (📈): فترة لوحدها من غير ما تغيّر اختيار صفحة التقرير
    fun loadFor(c: Context, r: String): Pair<JSONObject?, String?> {
        prefs(c).getString("chart", null)?.let { runCatching { JSONObject(it) }.getOrNull() }
            ?.takeIf { it.optString("range") == r && System.currentTimeMillis() - it.optLong("at") < 30 * 60_000L }?.let { return it to null }
        val (d, e) = fetch(c, r)
        if (d != null) prefs(c).edit().putString("chart", d.toString()).apply()
        return d to e
    }
    fun chartCached(c: Context, r: String): JSONObject? = prefs(c).getString("chart", null)?.let { runCatching { JSONObject(it) }.getOrNull() }?.takeIf { it.optString("range") == r }

    // ── الحساب ──
    class Sum(val shopId: String, val name: String, val store: String, val pct: Double, val sales: Double, val ret: Double, val net: Double, val paid: Double, val saved: Int, val days: List<JSONObject>) {
        val exp get() = net * pct / 100
        val diff get() = paid - exp
    }
    fun sums(d: JSONObject?): List<Sum> {
        val a = d?.optJSONArray("shops") ?: return emptyList()
        return (0 until a.length()).map { i ->
            val s = a.getJSONObject(i)
            val rs = s.optJSONArray("rows")?.let { r -> (0 until r.length()).map { r.getJSONObject(it) } } ?: emptyList()
            Sum(s.optString("shopId"), s.optString("shopName"), s.optString("store"), s.optDouble("pct", 90.0), rs.sumOf { it.optDouble("sales", 0.0) }, rs.sumOf { it.optDouble("ret", 0.0) },
                rs.sumOf { it.optDouble("net", 0.0) }, rs.sumOf { it.optDouble("paid", 0.0) }, rs.size, rs.sortedByDescending { it.optString("date") })
        }
    }
    fun dayCount(d: JSONObject?) = d?.optJSONArray("days")?.length() ?: 0
    fun rangeName(r: String) = when (r) { "7" -> "آخر 7 أيام"; "30" -> "آخر 30 يوم"; "m" -> "الشهر ده"; else -> "امبارح" }
}
