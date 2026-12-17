package com.modaqqeq.owners

import android.content.Context
import org.json.JSONArray
import org.json.JSONObject
import java.text.SimpleDateFormat
import java.util.Locale

// «🗑️ الأصناف المحذوفة من الفواتير»: كل صنف الكاشير شاله من فاتورة بيع في البدر (تقرير «الأصناف المحذوفة من فواتير البيع»):
// الكاشير، الصنف، الكمية والوحدة، رقم الفاتورة، والوقت بالثانية، علشان صاحب المحل يراجع على الكاميرا.
// سيرفر مدقق (posRemoved في apps-script/Code.gs) بيدخل بدر كل محل بأكونت «ربط برامج البيع» ويقرا التقرير.
// الصفحة بتعرض كل حاجة دايمًا. الإشعار (شباك عايم) بيتشيّك كل ربع ساعة مع فواتير المشتريات، ويتقفل أو يتفتح من ☰ ← 🔔 الإشعارات.
object Removed {
    private const val SERVER = "https://script.google.com/macros/s/AKfycbyR23Yqm3vSyiGTD-d4Nn3CQ2NBM-N7xNxKlBIYqfsyVlI7bWVf9NvSAFrr2GxEiCCs/exec"
    private fun prefs(c: Context) = c.getSharedPreferences("removed", Context.MODE_PRIVATE)

    // ── الإعدادات ──
    fun notifyOn(c: Context) = prefs(c).getBoolean("notify", true)
    fun setNotify(c: Context, v: Boolean) { prefs(c).edit().putBoolean("notify", v).apply(); InvoiceWatch.schedule(c) }
    fun offShops(c: Context): Set<String> = prefs(c).getStringSet("off", null) ?: emptySet()
    fun setShop(c: Context, id: String, on: Boolean) {
        val s = offShops(c).toMutableSet(); if (on) s.remove(id) else s.add(id)
        prefs(c).edit().putStringSet("off", s).apply()
    }
    fun lastCheck(c: Context) = prefs(c).getLong("at", 0)
    fun forget(c: Context) = prefs(c).edit().clear().apply()

    // الفترة: t = النهارده · y = امبارح · 7 = آخر 7 أيام
    fun range(c: Context) = prefs(c).getString("range", "t") ?: "t"
    fun setRange(c: Context, r: String) = prefs(c).edit().putString("range", r).apply()
    fun period(r: String, now: Long = System.currentTimeMillis()): Pair<String, String> {
        val day = 86_400_000L
        return when (r) {
            "y" -> Home.dayKey(now - day) to Home.dayKey(now - day)
            "7" -> Home.dayKey(now - 6 * day) to Home.dayKey(now)
            else -> Home.dayKey(now) to Home.dayKey(now)
        }
    }

    fun cached(c: Context): JSONObject? = prefs(c).getString("last", null)?.let { runCatching { JSONObject(it) }.getOrNull() }
    // النهارده (للكارت في الرئيسية) متحفوظ لوحده
    fun today(c: Context): JSONObject? = prefs(c).getString("today", null)?.let { runCatching { JSONObject(it) }.getOrNull() }
        ?.takeIf { it.optString("to") == Home.dayKey(System.currentTimeMillis()) }

    private fun err(e: String) = when (e) {
        "login" -> "ادخل بأكونتك تاني"
        "role" -> "الأكونت ده مش أونر ولا مدير"
        "nosheet" -> "سيرفر مدقق مش واصل لـ«دليل الموظفين»"
        "noconn" -> "المحل ده مش مربوط بالبدر في «ربط برامج البيع»"
        "poslogin" -> "أكونت البدر بتاع المحل في «ربط برامج البيع» مش بيدخل"
        "noreport" -> "تقرير الأصناف المحذوفة مش موجود في بدر المحل ده"
        "format" -> "شكل تقرير البدر اتغيّر · بلّغ مدقق"
        "unknown action" -> "السيرفر لسه ما اتحدّثش · جرّب كمان 10 دقايق"
        else -> "مقدرناش نوصل للبدر · جرّب تاني"
    }
    fun errText(e: String) = err(e)

    private fun fetch(c: Context, from: String, to: String, fresh: Boolean): Pair<JSONObject?, String?> {
        val t = try { Account.idToken(c) } catch (e: Exception) { return null to "مفيش نت" } ?: return null to "ادخل بأكونتك تاني"
        val j = try { JSONObject(Net.post(SERVER, JSONObject().put("action", "posRemoved").put("idToken", t).put("from", from).put("to", to).put("fresh", fresh).toString())) }
            catch (e: Exception) { return null to "مفيش نت · جرّب تاني" }
        if (!j.optBoolean("ok")) return null to err(j.optString("error"))
        return j.put("at", System.currentTimeMillis()) to null
    }

    // الفترة المختارة (للصفحة)، ولو هي النهارده كمان للكارت
    fun load(c: Context, fresh: Boolean): String? {
        val r = range(c)
        val (from, to) = period(r)
        val (j, e) = fetch(c, from, to, fresh)
        if (j == null) return e
        j.put("range", r)
        prefs(c).edit().putString("last", j.toString()).apply { if (r == "t") putString("today", j.toString()) }.apply()
        return null
    }
    fun loadToday(c: Context): String? {
        val (from, to) = period("t")
        val (j, e) = fetch(c, from, to, false)
        if (j == null) return e
        prefs(c).edit().putString("today", j.put("range", "t").toString()).apply()
        return null
    }

    // كل الصفوف من كل المحلات في قايمة واحدة، الأحدث الأول (shopId فاضي = كل المحلات)
    fun rows(data: JSONObject?, shopId: String = ""): List<JSONObject> {
        val out = ArrayList<JSONObject>()
        val shops = data?.optJSONArray("shops") ?: return out
        for (i in 0 until shops.length()) {
            val s = shops.getJSONObject(i)
            if (shopId.isNotEmpty() && s.optString("shopId") != shopId) continue
            val rs = s.optJSONArray("rows") ?: continue
            for (k in 0 until rs.length()) out += JSONObject(rs.getJSONObject(k).toString()).put("shopId", s.optString("shopId")).put("shop", s.optString("shopName"))
        }
        return out.sortedByDescending { it.optString("at") }
    }
    // المحلات اللي فيها مشكلة (مش مربوطة، الدخول اترفض…)
    fun errors(data: JSONObject?, shopId: String = ""): List<Pair<String, String>> {
        val shops = data?.optJSONArray("shops") ?: return emptyList()
        return (0 until shops.length()).map { shops.getJSONObject(it) }.filter { it.optString("error").isNotBlank() && (shopId.isEmpty() || it.optString("shopId") == shopId) }.map { it.optString("shopName") to err(it.optString("error")) }
    }
    fun rowId(x: JSONObject) = listOf(x.optString("shopId"), x.optString("at"), x.optString("bill"), x.optString("item"), x.optDouble("qty", 0.0).toString()).joinToString("|")

    fun qty(x: JSONObject): String {
        val q = x.optDouble("qty", 0.0)
        val n = if (q == Math.floor(q)) q.toLong().toString() else java.text.DecimalFormat("0.###", java.text.DecimalFormatSymbols(Locale.US)).format(q)
        val u = x.optString("unit").trim()
        return if (u.isBlank() || u == "إفتراضي" || u == "افتراضي") n else "$n $u"
    }
    // «12:08:07 ص» من «2026-12-17 00:08:07»
    fun time(x: JSONObject, seconds: Boolean = true): String = runCatching {
        val d = SimpleDateFormat("yyyy-MM-dd HH:mm:ss", Locale.US).parse(x.optString("at").take(19))!!
        SimpleDateFormat(if (seconds) "h:mm:ss a" else "h:mm a", Locale.forLanguageTag("ar-EG-u-nu-latn")).format(d)
    }.getOrDefault(x.optString("at").drop(11))

    // ── الإشعار: كل ربع ساعة (امبارح والنهارده علشان اللي بعد 12 بالليل) ──
    fun watch(c: Context) {
        if (Account.mode(c) != "user" || !notifyOn(c)) return
        val now = System.currentTimeMillis()
        val (j, _) = fetch(c, Home.dayKey(now - 86_400_000L), Home.dayKey(now), false)
        if (j == null) return
        val l = rows(j)
        val p = prefs(c)
        // صفوف المحلات اللي التقرير بتاعها وقع المرة دي مبتتمسحش من اللي شفناه
        val bad = (0 until (j.optJSONArray("shops")?.length() ?: 0)).map { j.getJSONArray("shops").getJSONObject(it) }.filter { it.optString("error").isNotBlank() }.map { it.optString("shopId") }.toSet()
        val seen = p.getString("seen", null)?.let { s -> runCatching { JSONArray(s) }.getOrNull()?.let { a -> (0 until a.length()).map { a.getString(it) }.toSet() } }
        val keep = (seen ?: emptySet()).filter { it.substringBefore("|") in bad }
        p.edit().putString("seen", JSONArray(l.map { rowId(it) } + keep).toString()).putLong("at", now).apply()
        if (Home.dayKey(now) == j.optString("to")) p.edit().putString("today", JSONObject(j.toString()).put("from", j.optString("to")).put("range", "t").also { t ->
            val sh = t.optJSONArray("shops") ?: JSONArray()
            for (i in 0 until sh.length()) { val s = sh.getJSONObject(i); val rs = s.optJSONArray("rows") ?: continue
                val a = JSONArray(); for (k in 0 until rs.length()) rs.getJSONObject(k).let { if (it.optString("at").startsWith(j.optString("to"))) a.put(it) }; s.put("rows", a) }
        }.toString()).apply()
        if (seen == null) return   // أول مرة: بنحفظ اللي موجود من غير ما ننبّه
        val off = offShops(c)
        val fresh = l.filter { rowId(it) !in seen && it.optString("shopId") !in off }
        if (fresh.isEmpty()) return
        val multiShop = fresh.map { it.optString("shopId") }.distinct().size > 1 || (j.optJSONArray("shops")?.length() ?: 0) > 1
        if (fresh.size == 1) {
            val x = fresh[0]
            Popup.removed(c, "🗑️ ${x.optString("user").ifBlank { "الكاشير" }} حذف صنف من فاتورة ${x.optString("bill")}",
                "${x.optString("item")}\n${qty(x)} · الساعة ${time(x)}" + (if (multiShop) " · ${x.optString("shop")}" else ""),
                "راجع الكاميرا على الوقت ده")
        } else {
            val users = fresh.map { it.optString("user") }.filter { it.isNotBlank() }.distinct()
            Popup.removed(c, "🗑️ ${fresh.size} أصناف اتحذفت من الفواتير" + (if (users.size == 1) " · ${users[0]}" else ""),
                fresh.sortedBy { it.optString("at") }.take(5).joinToString("\n") { x ->
                    (if (users.size > 1) x.optString("user") + ": " else "") + "${x.optString("item").take(34)} (${qty(x)}) · ف ${x.optString("bill")} · ${time(x, false)}"
                } + (if (fresh.size > 5) "\n+ ${fresh.size - 5} كمان" else ""),
                "راجع الكاميرا على الأوقات دي")
        }
    }
}
