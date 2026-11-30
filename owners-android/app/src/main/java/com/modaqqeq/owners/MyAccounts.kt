package com.modaqqeq.owners

import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import org.json.JSONArray
import org.json.JSONObject

// «حسابي في المحلات»: صاحب الأكونت ليه حساب كعميل في كل محل (مثلًا «أ. إبراهيم» في مايو والدواجن والحوامدية).
// بيكتب اسمه زي ما هو مكتوب في كل محل، والتطبيق يدوّر في عمليات ورديات المحل ده (المصروف/السحب/الإيراد/التحويل
// وتصحيحات المحاسب) على أي عملية فيها الاسم ده، ويعرضها له وينبّهه بالجديد.
// الأسماء متحفوظة على الموبايل وعلى الأكونت (users/{uid}.myAccounts = { shopId: "الاسم" }).
object MyAccounts {
    private fun prefs(c: Context) = c.getSharedPreferences("myAccounts", Context.MODE_PRIVATE)

    // ── الأسماء ──
    fun names(c: Context): JSONObject = runCatching { JSONObject(prefs(c).getString("names", null) ?: "{}") }.getOrDefault(JSONObject())
    fun nameOf(c: Context, shopId: String) = names(c).optString(shopId)
    // كل محل ممكن يكون له أكتر من اسم مفصولين بفاصلة (مثلًا «أ. إبراهيم، ابو خليل»)
    fun linked(c: Context): Map<String, List<String>> {
        val n = names(c); val out = LinkedHashMap<String, List<String>>()
        n.keys().forEach { k -> val l = split(n.optString(k)); if (l.isNotEmpty()) out[k] = l }
        return out
    }
    fun split(s: String) = s.split(',', '،', '\n').map { it.trim() }.filter { norm(it).isNotBlank() }
    fun hasAny(c: Context) = linked(c).isNotEmpty()

    // يحفظ على الموبايل ويحاول يحفظ على الأكونت. بيرجّع null لو اتحفظ على الأكونت كمان.
    fun save(c: Context, map: Map<String, String>): String? {
        val o = JSONObject(); map.forEach { (k, v) -> if (v.trim().isNotEmpty()) o.put(k, v.trim()) }
        prefs(c).edit().putString("names", o.toString()).putBoolean("pending", true).remove("seen").remove("last").apply()
        InvoiceWatch.schedule(c)
        return upload(c)
    }
    private fun upload(c: Context): String? {
        val token = runCatching { Account.idToken(c) }.getOrNull() ?: return "اتحفظ على الموبايل ده · مفيش نت دلوقتي"
        val uid = Account.uid(c) ?: return "ادخل بأكونتك تاني"
        val n = names(c); val f = JSONObject()
        n.keys().forEach { k -> f.put(k, JSONObject().put("stringValue", n.optString(k))) }
        val body = JSONObject().put("writes", JSONArray().put(JSONObject()
            .put("update", JSONObject().put("name", "projects/modaqqeq-shifts/databases/(default)/documents/users/$uid")
                .put("fields", JSONObject().put("myAccounts", JSONObject().put("mapValue", JSONObject().put("fields", f)))))
            .put("updateMask", JSONObject().put("fieldPaths", JSONArray().put("myAccounts")))))
        val r = runCatching { Net.authed("${Home.FS.substringBefore("/documents")}/documents:commit", token, body.toString()) }.getOrNull()
            ?: return "اتحفظ على الموبايل ده · مفيش نت دلوقتي"
        if (r.first !in 200..299) return "اتحفظ على الموبايل ده بس · مقدرناش نحفظه على الأكونت"
        prefs(c).edit().putBoolean("pending", false).apply()
        return null
    }
    // من الأكونت (Home.load): لو فيه تعديل على الموبايل لسه متحفظش نرفعه، غير كده ناخد اللي على الأكونت
    fun syncFrom(c: Context, server: JSONObject?) {
        val p = prefs(c)
        if (p.getBoolean("pending", false)) { runCatching { upload(c) }; return }
        if (server == null) return
        if (server.toString() == names(c).toString()) return
        val o = JSONObject(); server.keys().forEach { k -> server.optString(k).takeIf { it.isNotBlank() }?.let { o.put(k, it) } }
        p.edit().putString("names", o.toString()).remove("seen").remove("last").apply()
        InvoiceWatch.schedule(c)
    }

    fun days(c: Context) = prefs(c).getInt("days", 7)
    fun setDays(c: Context, d: Int) = prefs(c).edit().putInt("days", d).apply()
    fun notifyOn(c: Context) = prefs(c).getBoolean("notify", true)
    fun setNotify(c: Context, v: Boolean) { prefs(c).edit().putBoolean("notify", v).apply(); InvoiceWatch.schedule(c) }
    fun active(c: Context) = notifyOn(c) && hasAny(c)
    fun cached(c: Context): JSONObject? = prefs(c).getString("last", null)?.let { runCatching { JSONObject(it) }.getOrNull() }
    fun lastCheck(c: Context) = prefs(c).getLong("at", 0)

    // ── مطابقة الاسم ──
    // من غير تشكيل، أ/إ/آ = ا، ة = ه، ى = ي، والعلامات (. - / …) مسافات
    fun norm(s: String): String {
        val b = StringBuilder()
        s.lowercase().forEach { ch ->
            when {
                ch in 'ً'..'ْ' || ch == 'ـ' || ch == 'ٰ' -> {}
                ch in "أإآٱ" -> b.append('ا')
                ch == 'ة' -> b.append('ه')
                ch == 'ى' -> b.append('ي')
                ch == 'ؤ' -> b.append('و')
                ch == 'ئ' -> b.append('ي')
                ch in '٠'..'٩' -> b.append('0' + (ch - '٠'))
                ch.isLetterOrDigit() -> b.append(ch)
                else -> b.append(' ')
            }
        }
        return b.toString().split(' ').filter { it.isNotBlank() }.joinToString(" ")
    }
    private val TEXT = listOf("sub", "note", "reason", "smsName", "kindLabel", "fromName", "toName", "deleteReason")
    // الألقاب في أول الاسم مش لازم تتكتب في الوردية: «أ. إبراهيم» تطلع في «إبراهيم - تحويلات انستاباي»
    private val TITLES = setOf("ا", "م", "د", "استاذ", "الاستاذ", "حاج", "الحاج", "مستر", "المعلم", "معلم", "باشمهندس", "المهندس", "مهندس", "دكتور", "الدكتور")
    fun key(n: String): String {
        val t = norm(n).split(' ').toMutableList()
        while (t.size > 1 && t[0] in TITLES) t.removeAt(0)
        return t.joinToString(" ")
    }
    // الاسم لازم يبقى كلمات كاملة جوه الكلام (علشان «علي» متطلعش في «عليه»)
    fun matches(e: JSONObject, names: List<String>): Boolean {
        val hay = " " + TEXT.joinToString(" | ") { norm(e.optString(it)) } + " "
        return names.any { n -> val k = key(n); k.isNotBlank() && hay.contains(" $k ") }
    }

    // +1 فلوس دخلت درج المحل، -1 خرجت، 0 متحركتش (نفس entrySign في src/lib.js)
    fun dir(e: JSONObject): Int = when (e.optString("type")) {
        "income", "transfer", "xfer_in" -> 1
        "expense", "withdraw", "repPay", "xfer_out" -> -1
        "topup" -> if (e.optBoolean("credit")) 0 else -1
        else -> 0
    }
    // مين عمل إيه بكلام صاحب الحساب: «المحاسب أحمد ضاف»، «محمد شال»، «حوّل»
    fun who(x: JSONObject): String {
        val by = x.optString("by").ifBlank { x.optString("cashier") }
        val p = if (x.optBoolean("acc")) "المحاسب ${by}".trim() else by.ifBlank { "الكاشير" }
        val v = when {
            x.optString("type") == "transfer" -> "سجّل تحويل"
            x.optInt("dir") > 0 -> "ضاف"
            x.optInt("dir") < 0 -> "شال"
            else -> "سجّل"
        }
        return "$p $v"
    }

    // ── العمليات ──
    private fun inDays(field: String, list: List<String>) = JSONObject().put("fieldFilter", JSONObject().put("field", JSONObject().put("fieldPath", field)).put("op", "IN")
        .put("value", JSONObject().put("arrayValue", JSONObject().put("values", JSONArray(list.map { JSONObject().put("stringValue", it) })))))

    // كل العمليات على الحسابات المربوطة في آخر [days] يوم، الأحدث الأول
    fun scan(c: Context, days: Int): Pair<List<JSONObject>?, String?> {
        val token = try { Account.idToken(c) } catch (e: Exception) { return null to "مفيش نت" } ?: return null to "ادخل بأكونتك تاني"
        val links = linked(c)
        if (links.isEmpty()) return emptyList<JSONObject>() to null
        val now = System.currentTimeMillis()
        val dayList = (0 until days.coerceIn(1, 30)).map { Home.dayKey(now - it * 86_400_000L) }
        val shopNames = Home.cached(c)?.optJSONArray("shops")?.let { a -> (0 until a.length()).associate { a.getJSONObject(it).optString("id") to a.getJSONObject(it).optString("name") } } ?: emptyMap()
        val out = ArrayList<JSONObject>()
        try {
            links.forEach { (shopId, names) ->
                val shifts = runCatching { Home.query(token, "shifts", Home.eq("shopId", shopId), inDays("day", dayList)) }
                    .getOrElse { dayList.flatMap { d -> Home.query(token, "shifts", Home.eq("shopId", shopId), Home.eq("day", d)) } }
                shifts.forEach { sh ->
                    val sid = sh.optString("_id")
                    val (es, err) = Home.shiftEntries(c, sid)
                    if (es == null) throw Exception(err)
                    es.filter { matches(it, names) }.forEach { e ->
                        val at = e.optDouble("createdAt", 0.0).takeIf { it > 0 } ?: runCatching {
                            java.text.SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss", java.util.Locale.US).apply { timeZone = java.util.TimeZone.getTimeZone("UTC") }.parse(e.optString("createdAtLocal").take(19))!!.time.toDouble()
                        }.getOrDefault(0.0)
                        out += JSONObject().put("id", "$sid/${e.optString("_id")}").put("sid", sid).put("shopId", shopId)
                            .put("shop", shopNames[shopId] ?: "").put("day", sh.optString("day")).put("at", at)
                            .put("amount", e.optDouble("amount", 0.0)).put("type", e.optString("type")).put("dir", dir(e))
                            .put("title", Home.entryTitle(e)).put("by", e.optString("byName")).put("acc", e.optBoolean("byAccountant"))
                            .put("cashier", sh.optString("cashierName")).put("rejected", e.optBoolean("smsRejected"))
                    }
                }
            }
        } catch (e: Exception) { return null to (e.message?.takeIf { it.any { ch -> ch in 'ء'..'ي' } } ?: "مقدرناش نجيب العمليات · جرّب تاني") }
        return out.sortedByDescending { it.optDouble("at") } to null
    }

    fun load(c: Context): String? {
        val d = days(c)
        val (l, e) = scan(c, d)
        if (l == null) return e
        prefs(c).edit().putString("last", JSONObject().put("at", System.currentTimeMillis()).put("days", d).put("list", JSONArray(l)).toString()).apply()
        return null
    }

    // أسماء ممكن تكون اسمك في المحل: الشركاء (سحب المالك)، أنواع المصروفات الخاصة، الموظفين، والموردين
    fun suggest(c: Context, shopId: String): List<String> {
        val token = runCatching { Account.idToken(c) }.getOrNull() ?: return emptyList()
        val s = runCatching { Home.get(token, "shops/$shopId") }.getOrNull() ?: return emptyList()
        fun list(a: JSONArray?) = (0 until (a?.length() ?: 0)).mapNotNull { a!!.opt(it) as? String }
        val custom = s.optJSONArray("customExpenseTypes")?.let { a -> (0 until a.length()).flatMap { list(a.optJSONObject(it)?.optJSONArray("subs")) } } ?: emptyList()
        return (list(s.optJSONArray("partners")) + custom + list(s.optJSONArray("staff")) + list(s.optJSONArray("suppliers")))
            .map { it.trim() }.filter { it.isNotBlank() }.distinct().take(30)
    }

    // ── الإشعار: بيشيّك مع فواتير المشتريات كل ربع ساعة (النهارده وامبارح) ──
    fun watch(c: Context) {
        if (Account.mode(c) != "user" || !active(c)) return
        val (l, _) = scan(c, 2)
        if (l == null) return
        val p = prefs(c)
        val seen = p.getString("seen", null)?.let { s -> runCatching { JSONArray(s) }.getOrNull()?.let { a -> (0 until a.length()).map { a.getString(it) }.toSet() } }
        p.edit().putString("seen", JSONArray(l.map { it.optString("id") }).toString()).putLong("at", System.currentTimeMillis()).apply()
        if (seen == null) return   // أول مرة: بنحفظ اللي موجود من غير ما ننبّه
        val fresh = l.filter { it.optString("id") !in seen }
        if (fresh.isEmpty()) return
        if (fresh.size == 1) {
            val x = fresh[0]
            notify(c, "💼 حسابك في ${x.optString("shop").ifBlank { "المحل" }}: ${who(x)} ${Transfers.money(x.optDouble("amount"))} ج",
                x.optString("title") + (x.optString("cashier").takeIf { it.isNotBlank() }?.let { "\nوردية $it" } ?: ""))
        } else {
            notify(c, "💼 ${fresh.size} عمليات جديدة على حساباتك",
                fresh.take(4).joinToString("\n") { "${it.optString("shop")}: ${who(it)} ${Transfers.money(it.optDouble("amount"))} ج" })
        }
    }

    private const val CH = "myAccounts"
    private fun notify(c: Context, title: String, body: String) {
        val nm = c.getSystemService(NotificationManager::class.java)
        if (nm.getNotificationChannel(CH) == null) nm.createNotificationChannel(NotificationChannel(CH, "حسابي في المحلات", NotificationManager.IMPORTANCE_HIGH))
        val n = (System.currentTimeMillis() % 100000).toInt()
        val open = Intent(c, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP)
            .putExtra("openMine", true)
        val pi = PendingIntent.getActivity(c, n, open, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
        val b = NotificationCompat.Builder(c, CH).setSmallIcon(R.drawable.ic_stat).setContentTitle(title).setContentText(body)
            .setStyle(NotificationCompat.BigTextStyle().bigText(body)).setPriority(NotificationCompat.PRIORITY_HIGH).setAutoCancel(true).setContentIntent(pi)
        runCatching { NotificationManagerCompat.from(c).notify(n, b.build()) }
    }
}
