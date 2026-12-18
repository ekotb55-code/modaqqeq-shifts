package com.modaqqeq.owners

import android.content.Context
import org.json.JSONArray
import org.json.JSONObject

// 🧾 تقرير المصروفات: كل مصروف الكاشير سجّله في تطبيق الورديات (النهارده / امبارح / آخر 7 أيام)،
// لكل فرع: الإجمالي، وكل مصروف بالوقت والكاشير والمبلغ والملاحظة.
// بيتقري من مدقق بأكونت صاحب الموبايل نفسه (نفس قواعد تطبيق الورديات)، من غير أي تعديل في السيرفر.
// النهارده بيتعرض لايف من بيانات الرئيسية (Home.load). امبارح و7 أيام من هنا.
object Expenses {
    private fun prefs(c: Context) = c.getSharedPreferences("expenses", Context.MODE_PRIVATE)

    // الفترة: t = النهارده · y = امبارح · 7 = آخر 7 أيام
    val RANGES = listOf("t" to "النهارده", "y" to "امبارح", "7" to "آخر 7 أيام")
    fun range(c: Context) = prefs(c).getString("range", "t")?.takeIf { r -> RANGES.any { it.first == r } } ?: "t"
    fun setRange(c: Context, r: String) = prefs(c).edit().putString("range", r).apply()

    fun days(r: String, now: Long = System.currentTimeMillis()): List<String> = when (r) {
        "y" -> listOf(Home.dayKey(now - 86_400_000L))
        "7" -> (0 until 7).map { Home.dayKey(now - it * 86_400_000L) }.distinct()
        else -> listOf(Home.dayKey(now))
    }

    // آخر نتيجة لنفس الفترة (ولنفس النهارده، علشان امبارح يتغيّر بعد 12 بالليل)
    fun cached(c: Context, r: String): JSONObject? = prefs(c).getString("last_$r", null)?.let { runCatching { JSONObject(it) }.getOrNull() }
        ?.takeIf { it.optString("today") == Home.dayKey(System.currentTimeMillis()) }

    private fun inDays(keys: List<String>) = JSONObject().put("fieldFilter", JSONObject().put("field", JSONObject().put("fieldPath", "day")).put("op", "IN")
        .put("value", JSONObject().put("arrayValue", JSONObject().put("values", JSONArray(keys.map { JSONObject().put("stringValue", it) })))))

    // مصروفات الوردية اللي اتقفلت مبتتغيّرش، فبتتحفظ ومبتتجابش تاني
    private fun closedGet(c: Context, sid: String): JSONArray? = prefs(c).getString("sh_$sid", null)?.let { runCatching { JSONArray(it) }.getOrNull() }

    // بيرجّع null لو تمام، أو سبب المشكلة
    fun load(c: Context, r: String): String? {
        val token = try { Account.idToken(c) } catch (e: Exception) { return "مفيش نت" } ?: return "ادخل بأكونتك تاني"
        if (Home.cached(c) == null) Home.load(c)?.let { return it }
        val shops = (Home.cached(c)?.optJSONArray("shops") ?: JSONArray()).let { a -> (0 until a.length()).map { a.getJSONObject(it) } }
        val now = System.currentTimeMillis()
        val keys = days(r, now)
        return try {
            val out = JSONArray()
            val ed = prefs(c).edit()
            shops.forEach { s ->
                val id = s.optString("id")
                Home.query(token, "shifts", Home.eq("shopId", id), inDays(keys)).forEach { sh ->
                    val sid = sh.optString("_id")
                    val closed = sh.optString("status") == "closed"
                    val list = (if (closed) closedGet(c, sid) else null) ?: run {
                        val es = Home.queryIn(token, "shifts/$sid", "entries", Home.eq("type", "expense")).filter { !it.optBoolean("deleted") }
                        JSONArray(es.map { e ->
                            JSONObject().put("amount", e.optDouble("amount", 0.0)).put("title", Home.entryTitle(e))
                                .put("kind", e.optString("kindLabel").ifBlank { "مصروف" }).put("note", e.optString("note"))
                                .put("at", e.optDouble("createdAt", 0.0))
                        }).also { if (closed) ed.putString("sh_$sid", it.toString()) }
                    }
                    for (i in 0 until list.length()) {
                        out.put(JSONObject(list.getJSONObject(i).toString()).put("cashier", sh.optString("cashierName")).put("sid", sid)
                            .put("day", sh.optString("day")).put("_shopId", id).put("_shop", s.optString("name")))
                    }
                }
            }
            ed.putString("last_$r", JSONObject().put("at", now).put("today", Home.dayKey(now)).put("list", out).toString()).apply()
            null
        } catch (e: Exception) { "مقدرناش نجيب المصروفات · جرّب تاني" }
    }
}
