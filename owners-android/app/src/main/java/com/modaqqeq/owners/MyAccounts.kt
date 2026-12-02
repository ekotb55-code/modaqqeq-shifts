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

// «حسابي في المحلات»: صاحب الأكونت ليه حساب عميل في البدر (سيستم البيع) بتاع كل محل من محلاته
// (مثلًا «ابراهيم قطب» في مايو). بيختاره مرة من عملاء البدر نفسه، وسيرفر مدقق بيدخل البدر بأكونت المحل
// (من تاب «ربط برامج البيع» في «دليل الموظفين») ويجيب «كشف حساب العميل»: كل عملية، صادر له ومدفوع منه، والرصيد.
// الباسوردات على السيرفر بس. الربط متحفوظ على الأكونت (users/{uid}.posAccounts).
object MyAccounts {
    // سيرفر البدر: مشروع «مدقق الورديات» اللي فيه أكواد الـpos (السيرفر الأساسي Account.SERVER لسه نسخة قديمة)
    private const val POS_SERVER = "https://script.google.com/macros/s/AKfycbyR23Yqm3vSyiGTD-d4Nn3CQ2NBM-N7xNxKlBIYqfsyVlI7bWVf9NvSAFrr2GxEiCCs/exec"
    private fun prefs(c: Context) = c.getSharedPreferences("myAccounts", Context.MODE_PRIVATE)

    private fun err(e: String) = when (e) {
        "login" -> "ادخل بأكونتك تاني"
        "role" -> "الأكونت ده مش أونر ولا مدير"
        "nosheet" -> "شيت «دليل الموظفين» مش متشارك مع سيرفر مدقق"
        "noconn" -> "المحل ده مش مربوط بالبدر في تاب «ربط برامج البيع»"
        "poslogin" -> "البدر رفض الدخول · راجع الأكونت في «ربط برامج البيع»"
        "noclients" -> "مقدرناش نقرا عملاء البدر"
        "shop" -> "المحل ده مش من محلاتك"
        else -> "مقدرناش نوصل للبدر · جرّب تاني"
    }
    private fun call(c: Context, body: JSONObject): Pair<JSONObject?, String?> {
        val t = try { Account.idToken(c) } catch (e: Exception) { return null to "مفيش نت" } ?: return null to "ادخل بأكونتك تاني"
        val j = try { JSONObject(Net.post(POS_SERVER, body.put("idToken", t).toString())) } catch (e: Exception) { return null to "مفيش نت · جرّب تاني" }
        return if (j.optBoolean("ok")) j to null else null to err(j.optString("error"))
    }

    // ── المحلات والربط ──
    fun shopsCached(c: Context): JSONObject? = prefs(c).getString("shops", null)?.let { runCatching { JSONObject(it) }.getOrNull() }
    fun loadShops(c: Context): String? {
        val (j, e) = call(c, JSONObject().put("action", "posShops"))
        if (j == null) return e
        prefs(c).edit().putString("shops", j.toString()).apply()
        InvoiceWatch.schedule(c)
        return if (j.optString("error") == "nosheet") err("nosheet") else null
    }
    private fun shopList(c: Context): List<JSONObject> = shopsCached(c)?.optJSONArray("shops")?.let { a -> (0 until a.length()).map { a.getJSONObject(it) } } ?: emptyList()
    fun hasAny(c: Context) = shopList(c).any { it.optJSONObject("account")?.optString("id")?.isNotBlank() == true }
    fun find(c: Context, shopId: String, q: String): Pair<List<JSONObject>?, String?> {
        val (j, e) = call(c, JSONObject().put("action", "posFind").put("shopId", shopId).put("q", q))
        if (j == null) return null to e
        return (j.optJSONArray("list")?.let { a -> (0 until a.length()).map { a.getJSONObject(it) } } ?: emptyList()) to null
    }
    fun link(c: Context, shopId: String, clientId: String, name: String): String? {
        val (j, e) = call(c, JSONObject().put("action", "posLink").put("shopId", shopId).put("clientId", clientId).put("name", name))
        if (j == null) return e
        prefs(c).edit().remove("seen").remove("last").apply()
        return loadShops(c)
    }

    // أنهي صف في «ربط برامج البيع» هو بدر المحل ده (فاضي = بالاسم)
    fun pick(c: Context, shopId: String, posName: String): String? {
        val (j, e) = call(c, JSONObject().put("action", "posPick").put("shopId", shopId).put("posName", posName))
        if (j == null) return e
        prefs(c).edit().remove("seen").remove("last").apply()
        return loadShops(c)
    }
    fun choices(c: Context): List<String> = shopsCached(c)?.optJSONArray("choices")?.let { a -> (0 until a.length()).map { a.getString(it) } } ?: emptyList()

    // ── كشف الحساب ──
    fun days(c: Context) = prefs(c).getInt("days", 7)
    fun setDays(c: Context, d: Int) = prefs(c).edit().putInt("days", d).apply()
    fun notifyOn(c: Context) = prefs(c).getBoolean("notify", true)
    fun setNotify(c: Context, v: Boolean) { prefs(c).edit().putBoolean("notify", v).apply(); InvoiceWatch.schedule(c) }
    fun active(c: Context) = notifyOn(c) && hasAny(c)
    fun cached(c: Context): JSONObject? = prefs(c).getString("last", null)?.let { runCatching { JSONObject(it) }.getOrNull() }
    fun lastCheck(c: Context) = prefs(c).getLong("at", 0)

    fun sheet(c: Context, days: Int): Pair<JSONObject?, String?> = call(c, JSONObject().put("action", "posSheet").put("days", days))
    fun load(c: Context): String? {
        val d = days(c)
        val (j, e) = sheet(c, d)
        if (j == null) return e
        prefs(c).edit().putString("last", j.put("at", System.currentTimeMillis()).put("days", d).toString()).apply()
        return null
    }

    // كل العمليات من كل المحلات في قايمة واحدة، الأحدث الأول
    fun rows(data: JSONObject?): List<JSONObject> {
        val out = ArrayList<JSONObject>()
        val shops = data?.optJSONArray("shops") ?: return out
        for (i in 0 until shops.length()) {
            val s = shops.getJSONObject(i)
            val rs = s.optJSONArray("rows") ?: continue
            for (k in 0 until rs.length()) out += JSONObject(rs.getJSONObject(k).toString()).put("shopId", s.optString("shopId")).put("shop", s.optString("shopName"))
        }
        return out.sortedByDescending { it.optString("at") }
    }
    fun rowId(x: JSONObject) = listOf(x.optString("shopId"), x.optString("at"), x.optDouble("to", 0.0).toString(), x.optDouble("from", 0.0).toString(), x.optDouble("balance", 0.0).toString()).joinToString("|")
    // «صادر له» = اتضاف على حسابك · «مدفوع منه» = اتدفع منك
    fun verb(x: JSONObject) = if (x.optDouble("to", 0.0) > 0) "اتضاف على حسابك" else "اتدفع منك"
    fun amount(x: JSONObject) = x.optDouble("to", 0.0).takeIf { it > 0 } ?: x.optDouble("from", 0.0)

    // ── الإشعار: بيشيّك مع فواتير المشتريات كل ربع ساعة (النهارده وامبارح) ──
    fun watch(c: Context) {
        if (Account.mode(c) != "user" || !active(c)) return
        val (j, _) = sheet(c, 2)
        if (j == null) return
        val l = rows(j)
        val p = prefs(c)
        val seen = p.getString("seen", null)?.let { s -> runCatching { JSONArray(s) }.getOrNull()?.let { a -> (0 until a.length()).map { a.getString(it) }.toSet() } }
        p.edit().putString("seen", JSONArray(l.map { rowId(it) }).toString()).putLong("at", System.currentTimeMillis()).apply()
        if (seen == null) return   // أول مرة: بنحفظ اللي موجود من غير ما ننبّه
        val fresh = l.filter { rowId(it) !in seen }
        if (fresh.isEmpty()) return
        if (fresh.size == 1) {
            val x = fresh[0]
            notify(c, "💼 ${x.optString("shop")}: ${verb(x)} ${Transfers.money(amount(x))} ج",
                listOf(x.optString("what"), x.optString("safe"), x.optString("notes")).filter { it.isNotBlank() }.joinToString(" · ") + "\nرصيدك دلوقتي ${Transfers.money(x.optDouble("balance"))} ج")
        } else {
            notify(c, "💼 ${fresh.size} عمليات جديدة على حساباتك",
                fresh.take(5).joinToString("\n") { "${it.optString("shop")}: ${verb(it)} ${Transfers.money(amount(it))} ج · ${it.optString("what")}" })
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
