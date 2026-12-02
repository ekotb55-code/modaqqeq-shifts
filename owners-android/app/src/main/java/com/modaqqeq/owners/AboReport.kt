package com.modaqqeq.owners

import android.content.Context
import org.json.JSONArray
import org.json.JSONObject

// «تقرير أبو سمرة اليومي» (التحصيل اليومي) من تطبيق «إدارة أبو سمرة» (داش بورد المرتجعات):
// كل فرع كل يوم: المبيعات، مرتجع المبيعات، صافي المبيعات، النسبة، المفروض يتحصّل (صافي × النسبة)، واتحصّل فعلي.
// التقرير بيتحفظ هناك على سيرفر «دليل الموظفين» (السحب الليلي 1:30 بيقفل امبارح لكل الفروع)، وهنا بنقرا المحفوظ بس
// (colInit + colSaved) من غير ما نسحب من برامج البيع ولا نغيّر أي حاجة.
// الدخول بنفس أكونت «إدارة أبو سمرة»، والجلسة هناك 6 ساعات، فبنحفظ الأكونت على الموبايل ده ونعيد الدخول لوحدنا.
object AboReport {
    private const val API = "https://script.google.com/macros/s/AKfycbxUjxuVtROKO7MrxHtmBfzOxsjgwgfvWMVodCHxUdxuFszmgTyWMQFavjt82iJ8U0s/exec"
    private fun prefs(c: Context) = c.getSharedPreferences("aboReport", Context.MODE_PRIVATE)

    fun linked(c: Context) = prefs(c).getString("email", null)?.isNotBlank() == true
    fun who(c: Context) = prefs(c).getString("name", "") ?: ""
    fun cached(c: Context): JSONObject? = prefs(c).getString("last", null)?.let { runCatching { JSONObject(it) }.getOrNull() }
    fun range(c: Context) = prefs(c).getString("range", "y") ?: "y"
    fun setRange(c: Context, r: String) = prefs(c).edit().putString("range", r).apply()
    fun forget(c: Context) = prefs(c).edit().clear().apply()

    private fun raw(action: String, body: JSONObject): JSONObject {
        val t = try { Net.post("$API?action=$action", body.toString()) } catch (e: Exception) { throw Exception("مفيش نت أو السيرفر مش بيرد · جرّب تاني") }
        val j = try { JSONObject(t) } catch (e: Exception) { throw Exception("رد غريب من السيرفر · جرّب تاني") }
        if (!j.optBoolean("ok")) {
            val e = j.optString("error")
            throw Exception(when {
                e == "action غير معروف" || e == "مفتاح غلط" -> "التحصيل اليومي لسه مش شغال على السيرفر"
                e.isBlank() -> "حصلت مشكلة · جرّب تاني"
                else -> e
            })
        }
        return j
    }

    // الدخول: نفس الاسم (أو الإيميل) والباسورد بتوع «إدارة أبو سمرة»
    fun login(c: Context, email: String, pass: String): String? = try {
        val j = raw("retDLogin", JSONObject().put("email", email.trim()).put("password", pass))
        prefs(c).edit().putString("email", email.trim()).putString("pass", pass).putString("token", j.optString("token"))
            .putString("name", j.optString("name")).remove("last").apply()
        null
    } catch (e: Exception) { e.message }

    private fun call(c: Context, action: String, data: JSONObject): JSONObject {
        val p = prefs(c)
        fun go() = raw(action, JSONObject(data.toString()).put("token", p.getString("token", "") ?: ""))
        return try { go() } catch (e: Exception) {
            if (e.message?.contains("انتهت الجلسة") != true) throw e
            // الجلسة خلصت (6 ساعات): ندخل تاني بالأكونت المتحفوظ
            login(c, p.getString("email", "") ?: "", p.getString("pass", "") ?: "")?.let { throw Exception("الأكونت اتغيّر · ادخل تاني ($it)") }
            go()
        }
    }

    // الفترة: y = امبارح · 7 = آخر 7 أيام · m = الشهر ده · 30 = آخر 30 يوم (لحد امبارح، لأن النهارده لسه ما اتقفلش)
    fun period(r: String, now: Long = System.currentTimeMillis()): Pair<String, String> {
        val day = 86_400_000L
        val to = Home.dayKey(now - day)
        return when (r) {
            "7" -> Home.dayKey(now - 7 * day) to to
            "30" -> Home.dayKey(now - 30 * day) to to
            "m" -> Home.dayKey(now).substring(0, 8) + "01" to to
            else -> to to to
        }.let { (f, t) -> if (f > t) t to t else f to t }   // أول يوم في الشهر: امبارح بس
    }

    // المحفوظ بس: الفروع ونسبها + أيام الفترة
    fun load(c: Context): String? = try {
        val (from, to) = period(range(c))
        val init = call(c, "colInit", JSONObject())
        val saved = call(c, "colSaved", JSONObject().put("from", from).put("to", to))
        val pcts = init.optJSONObject("pcts") ?: JSONObject()
        val def = init.optDouble("def", 90.0).takeIf { it > 0 } ?: 90.0
        val rows = saved.optJSONObject("rows") ?: JSONObject()
        val stores = JSONArray()
        val names = init.optJSONArray("stores") ?: JSONArray()
        for (i in 0 until names.length()) {
            val s = names.optString(i)
            stores.put(JSONObject().put("name", s).put("pct", pcts.optDouble(s, def).takeIf { it > 0 } ?: def).put("rows", rows.optJSONArray(s) ?: JSONArray()))
        }
        val out = JSONObject().put("at", System.currentTimeMillis()).put("from", from).put("to", to).put("range", range(c))
            .put("days", saved.optJSONArray("days") ?: JSONArray()).put("stores", stores)
        prefs(c).edit().putString("last", out.toString()).apply()
        null
    } catch (e: Exception) { e.message ?: "حصلت مشكلة · جرّب تاني" }

    // ── الحساب ──
    class Sum(val name: String, val pct: Double, val sales: Double, val ret: Double, val net: Double, val paid: Double, val saved: Int, val days: List<JSONObject>) {
        val exp get() = net * pct / 100
        val diff get() = paid - exp
    }
    fun sums(d: JSONObject?): List<Sum> {
        val a = d?.optJSONArray("stores") ?: return emptyList()
        return (0 until a.length()).map { i ->
            val s = a.getJSONObject(i)
            val rs = s.optJSONArray("rows")?.let { r -> (0 until r.length()).map { r.getJSONObject(it) } } ?: emptyList()
            Sum(s.optString("name"), s.optDouble("pct", 90.0), rs.sumOf { it.optDouble("sales", 0.0) }, rs.sumOf { it.optDouble("ret", 0.0) },
                rs.sumOf { it.optDouble("net", 0.0) }, rs.sumOf { it.optDouble("paid", 0.0) }, rs.size, rs.sortedByDescending { it.optString("date") })
        }
    }
    fun dayCount(d: JSONObject?) = d?.optJSONArray("days")?.length() ?: 0
    fun rangeName(r: String) = when (r) { "7" -> "آخر 7 أيام"; "30" -> "آخر 30 يوم"; "m" -> "الشهر ده"; else -> "امبارح" }
}
