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

// «🎁 إيه الجديد»: كل نسخة ليها قايمة في assets/news.json، وبتظهر مرة واحدة بعد التحديث.
// نفس القايمة بتترفع مع رقم النسخة (owners-version.json)، فاللي لسه محدّثش بيشوف هيزيد إيه.
object News {
    class Item(val icon: String, val title: String, val text: String, val go: String, val btn: String)
    class Release(val id: Int, val items: List<Item>)

    private fun prefs(c: Context) = c.getSharedPreferences("news", Context.MODE_PRIVATE)

    private fun allowed(c: Context, who: String) = when (who) { "asst" -> Asst.on(c); "owner" -> Asst.offer(c); else -> true }
    private fun parse(c: Context, a: JSONArray?): List<Release> = (0 until (a?.length() ?: 0)).mapNotNull { a!!.optJSONObject(it) }.map { r ->
        val l = r.optJSONArray("items")
        Release(r.optInt("id"), (0 until (l?.length() ?: 0)).mapNotNull { l!!.optJSONObject(it) }.filter { allowed(c, it.optString("for")) }
            .map { Item(it.optString("icon"), it.optString("title"), it.optString("text"), it.optString("go"), it.optString("btn")) })
    }

    private var file: JSONArray? = null
    private fun json(c: Context) = file ?: runCatching { JSONObject(c.assets.open("news.json").bufferedReader().use { it.readText() }).getJSONArray("releases") }.getOrDefault(JSONArray()).also { file = it }
    fun all(c: Context) = parse(c, json(c)).filter { it.items.isNotEmpty() }
    private fun top(c: Context) = (0 until json(c).length()).maxOfOrNull { json(c).getJSONObject(it).optInt("id") } ?: 0

    // اللي زاد من آخر مرة شافها. أول تسطيب مالوش «جديد»، واللي محدّث من نسخة قبل الميزة دي يشوف كل اللي بعد رقم 1
    fun fresh(c: Context): List<Release> {
        val p = prefs(c)
        if (!p.contains("seen")) {
            val i = c.packageManager.getPackageInfo(c.packageName, 0)
            p.edit().putInt("seen", if (i.lastUpdateTime > i.firstInstallTime) 1 else top(c)).apply()
        }
        val seen = p.getInt("seen", 0)
        return if (seen >= top(c)) emptyList() else all(c).filter { it.id > seen }
    }
    fun seen(c: Context) = prefs(c).edit().putInt("seen", top(c)).apply()

    // ── التحديث اللي لسه ماتسطّبش ──
    fun coming(c: Context): List<Item> {
        val a = runCatching { JSONArray(Updater.newsJson(c)) }.getOrNull()
        return parse(c, a).filter { it.id > top(c) }.flatMap { it.items }
    }
    fun comingText(c: Context, max: Int = 4): String {
        val l = coming(c)
        return l.take(max).joinToString("\n") { "${it.icon} ${it.title}" } + if (l.size > max) "\nوحاجات تانية" else ""
    }

    // إشعار مرة واحدة لكل نسخة جديدة، والتطبيق مقفول (من شغل الخلفية بتاع InvoiceWatch)، ومن 10 الصبح لـ 10 بالليل بس
    private const val CH = "updates"
    fun watch(c: Context) {
        if (Account.mode(c) != "user") return
        if (java.util.Calendar.getInstance().get(java.util.Calendar.HOUR_OF_DAY) !in 10..21) return
        Updater.refresh(c, 3 * 60 * 60_000L)
        val code = Updater.latest(c)
        if (!Updater.available(c) || prefs(c).getLong("told", 0) >= code) return
        val nm = c.getSystemService(NotificationManager::class.java)
        if (nm.getNotificationChannel(CH) == null) nm.createNotificationChannel(NotificationChannel(CH, "تحديثات التطبيق", NotificationManager.IMPORTANCE_DEFAULT))
        if (!NotificationManagerCompat.from(c).areNotificationsEnabled()) return
        val body = comingText(c).ifBlank { "دوس وحدّث، بياخد دقيقة" }
        val open = Intent(c, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP)
        val pi = PendingIntent.getActivity(c, 7100, open, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
        val b = NotificationCompat.Builder(c, CH).setSmallIcon(R.drawable.ic_stat).setContentTitle("🎉 تحديث جديد لمدقق Owners نزل").setContentText(body.replace("\n", " · "))
            .setStyle(NotificationCompat.BigTextStyle().bigText(body)).setAutoCancel(true).setContentIntent(pi)
        runCatching { NotificationManagerCompat.from(c).notify(7100, b.build()); prefs(c).edit().putLong("told", code).apply() }
    }
}
