package com.modaqqeq.owners

import android.content.Context
import org.json.JSONArray
import org.json.JSONObject

// 📜 سجل الورديات: كل ورديات فروعك في آخر أيام (7 / 14 / 30)، يوم بيوم، بالمبيعات والمصروفات والعجز والزيادة.
// بيتقري من مدقق بأكونت صاحب الموبايل نفسه (نفس قواعد تطبيق الورديات)، من غير السكريبت.
object ShiftHistory {
    private fun prefs(c: Context) = c.getSharedPreferences("history", Context.MODE_PRIVATE)
    val DAYS = listOf(7 to "آخر 7 أيام", 14 to "آخر أسبوعين", 30 to "آخر 30 يوم")

    fun days(c: Context) = prefs(c).getInt("days", 7).takeIf { d -> DAYS.any { it.first == d } } ?: 7
    fun setDays(c: Context, d: Int) = prefs(c).edit().putInt("days", d).apply()
    fun cashier(c: Context) = prefs(c).getString("cashier", "") ?: ""
    fun setCashier(c: Context, v: String) = prefs(c).edit().putString("cashier", v).apply()

    // آخر نتيجة (بتظهر على طول لحد ما الجديدة توصل) · لازم تكون لنفس عدد الأيام
    fun cached(c: Context): JSONObject? = prefs(c).getString("last", null)?.let { runCatching { JSONObject(it) }.getOrNull() }
        ?.takeIf { it.optInt("days") == days(c) }
    // نسخة الرسوم البيانية (📈) متحفوظة لوحدها بعدد أيامها
    fun cachedAs(c: Context, key: String, n: Int): JSONObject? = prefs(c).getString(key, null)?.let { runCatching { JSONObject(it) }.getOrNull() }?.takeIf { it.optInt("days") == n }

    private fun inDays(keys: List<String>) = JSONObject().put("fieldFilter", JSONObject().put("field", JSONObject().put("fieldPath", "day")).put("op", "IN")
        .put("value", JSONObject().put("arrayValue", JSONObject().put("values", JSONArray(keys.map { JSONObject().put("stringValue", it) })))))

    // بيرجّع null لو تمام، أو سبب المشكلة
    fun load(c: Context, n: Int = days(c), key: String = "last"): String? {
        val token = try { Account.idToken(c) } catch (e: Exception) { return "مفيش نت" } ?: return "ادخل بأكونتك تاني"
        if (Home.cached(c) == null) Home.load(c)?.let { return it }
        val shops = (Home.cached(c)?.optJSONArray("shops") ?: JSONArray()).let { a -> (0 until a.length()).map { a.getJSONObject(it) } }
        val now = System.currentTimeMillis()
        val keys = (0 until n).map { Home.dayKey(now - it * 86_400_000L) }.distinct().take(30)
        return try {
            val out = JSONArray()
            shops.forEach { s ->
                val id = s.optString("id")
                val shifts = Home.query(token, "shifts", Home.eq("shopId", id), inDays(keys))
                if (shifts.isEmpty()) return@forEach
                val reviews = Home.query(token, "reviews", Home.eq("shopId", id), inDays(keys)).associateBy { it.optString("_id") }
                val ledger = Home.query(token, "ledger", Home.eq("shopId", id), inDays(keys)).associateBy { it.optString("_id") }
                shifts.forEach { sh ->
                    val sid = sh.optString("_id")
                    val rv = reviews[sid]; val lg = ledger[sid]
                    // المصروفات: من المراجعة لو اتقفلت، وإلا من عمليات الوردية نفسها (لايف)
                    val closedExp = rv?.optJSONObject("totals")?.takeIf { it.has("expenses") }?.optDouble("expenses")
                    val exp = closedExp ?: runCatching { Home.queryIn(token, "shifts/$sid", "entries", Home.eq("type", "expense")) }.getOrDefault(emptyList())
                        .filter { !it.optBoolean("deleted") }.sumOf { it.optDouble("amount", 0.0) }
                    out.put(JSONObject().put("id", sid).put("shopId", id).put("shop", s.optString("name")).put("day", sh.optString("day"))
                        .put("cashier", sh.optString("cashierName")).put("status", sh.optString("status")).put("register", sh.optString("registerName"))
                        .put("openedAt", sh.optDouble("openedAt", 0.0)).put("submittedAt", sh.optDouble("submittedAt", 0.0)).put("closedAt", sh.optDouble("closedAt", 0.0))
                        .put("closedBy", rv?.optString("accountantName").orEmpty().ifBlank { sh.optString("closedBy") })
                        .put("sales", rv?.optDouble("sales", Double.NaN)?.takeIf { !it.isNaN() } ?: JSONObject.NULL)
                        .put("expenses", exp)
                        .put("diffKind", lg?.optString("kind") ?: "").put("diffAmount", lg?.optDouble("amount", 0.0) ?: 0.0)
                        .put("acked", lg?.optBoolean("acknowledged") ?: false))
                }
            }
            prefs(c).edit().putString(key, JSONObject().put("at", now).put("days", n).put("list", out).toString()).apply()
            null
        } catch (e: Exception) { "مقدرناش نجيب السجل · جرّب تاني" }
    }

    // 📋 تقارير التقفيل: كل وردية المحاسب راجعها/قفلها في يوم معيّن (نفس اللي في تقرير الإشعار)
    fun reports(c: Context, day: String): Pair<List<JSONObject>?, String?> {
        val token = try { Account.idToken(c) } catch (e: Exception) { return null to "مفيش نت" } ?: return null to "ادخل بأكونتك تاني"
        if (Home.cached(c) == null) Home.load(c)?.let { return null to it }
        val shops = (Home.cached(c)?.optJSONArray("shops") ?: JSONArray()).let { a -> (0 until a.length()).map { a.getJSONObject(it) } }
        return try {
            shops.flatMap { s ->
                Home.query(token, "reviews", Home.eq("shopId", s.optString("id")), Home.eq("day", day)).map { r ->
                    val t = r.optJSONObject("totals") ?: JSONObject()
                    fun n(o: JSONObject, k: String) = o.optDouble(k, Double.NaN).takeIf { !it.isNaN() } ?: JSONObject.NULL
                    JSONObject().put("id", r.optString("_id")).put("_shopId", s.optString("id")).put("_shop", s.optString("name"))
                        .put("cashier", r.optString("cashierName")).put("by", r.optString("accountantName"))
                        .put("closed", !r.isNull("closedAt") && r.has("closedAt")).put("closedAt", r.optDouble("closedAt", 0.0)).put("startedAt", r.optDouble("startedAt", 0.0))
                        .put("sales", n(r, "sales")).put("diff", n(r, "diff")).put("expenses", t.optDouble("expenses", 0.0))
                        .put("cash", n(t, "cash")).put("insta", n(t, "insta")).put("vf", n(t, "vf"))
                }
            }.sortedByDescending { it.optDouble("closedAt").takeIf { v -> v > 0 } ?: it.optDouble("startedAt") } to null
        } catch (e: Exception) { null to "مقدرناش نجيب التقارير · جرّب تاني" }
    }
}
