package com.modaqqeq.owners

import android.app.NotificationChannel
import android.app.NotificationManager
import android.content.Context
import androidx.core.app.NotificationCompat
import androidx.work.BackoffPolicy
import androidx.work.Constraints
import androidx.work.CoroutineWorker
import androidx.work.ExistingPeriodicWorkPolicy
import androidx.work.ForegroundInfo
import androidx.work.NetworkType
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.OutOfQuotaPolicy
import androidx.work.PeriodicWorkRequestBuilder
import androidx.work.WorkManager
import androidx.work.WorkerParameters
import androidx.work.workDataOf
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONObject
import java.util.UUID
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.TimeUnit

// طابور الرسايل اللي لسه متبعتتش: كل رسالة بتفضل هنا لحد ما مدقق يرد إنها وصلت.
object Outbox {
    // at = الساعة اللي الرسالة جت فيها على الموبايل (0 = مش معروفة) · added = دخلت الطابور إمتى
    class Item(val id: String, val url: String, val text: String, val src: String, val at: Long, val added: Long = System.currentTimeMillis())

    private const val KEEP = 3 * 24 * 3600_000L
    private fun prefs(c: Context) = c.getSharedPreferences("outbox", Context.MODE_PRIVATE)

    @Synchronized fun all(c: Context): List<Item> {
        val a = JSONArray(prefs(c).getString("q", "[]"))
        val now = System.currentTimeMillis()
        return (0 until a.length()).map { a.getJSONObject(it) }
            .map { Item(it.getString("id"), it.getString("url"), it.getString("text"), it.optString("src"), it.optLong("at"), it.optLong("added", now)) }
    }

    private fun save(c: Context, l: List<Item>) {
        val a = JSONArray()
        l.forEach { a.put(JSONObject().put("id", it.id).put("url", it.url).put("text", it.text).put("src", it.src).put("at", it.at).put("added", it.added)) }
        prefs(c).edit().putString("q", a.toString()).commit()
    }

    @Synchronized fun add(c: Context, x: Item) { val l = all(c); if (l.none { it.id == x.id }) save(c, l + x) }
    @Synchronized fun remove(c: Context, id: String) { save(c, all(c).filter { it.id != id }) }
    fun expired(x: Item) = System.currentTimeMillis() - x.added > KEEP
}

// بيبعت رسايل البنك والإشعارات لمدقق.
// شغل «مستعجل»: الأندرويد بيشغّله على طول حتى والشاشة مقفولة، بدل ما يأجّله مع توفير البطارية.
// أي رسالة جديدة بتاخد معاها كل اللي متأخر، ولو الإرسال فشل بنحاول كل كام دقيقة (مش كل كام ساعة) لمدة 3 أيام.
// مفيش نت → بيستنى، وبيتبعت أول ما يرجع.
class SendWorker(ctx: Context, params: WorkerParameters) : CoroutineWorker(ctx, params) {
    private val c get() = applicationContext

    override suspend fun doWork(): Result = withContext(Dispatchers.IO) {
        var mine = inputData.getString("id") ?: ""
        // رسالة كانت مستنية من النسخة القديمة (قبل الطابور): ندخّلها الطابور
        val oldUrl = inputData.getString("url"); val oldText = inputData.getString("text")
        if (oldUrl != null && oldText != null) {
            mine = id.toString()
            if (!Store.sentBefore(c, "old|$mine")) Outbox.add(c, Outbox.Item(mine, oldUrl, oldText, inputData.getString("src") ?: "", 0L))
        }
        val until = System.currentTimeMillis() + 90_000
        // رسالتي الأول، وبعدها المتأخر من الأقدم للأحدث
        for (x in Outbox.all(c).sortedBy { if (it.id == mine) 0L else it.added }) {
            if (isStopped || System.currentTimeMillis() > until) break
            if (!flying.add(x.id)) continue // شغل تاني بيبعتها دلوقتي
            val ok = try {
                if (Outbox.all(c).none { it.id == x.id }) true else send(x)
            } finally { flying.remove(x.id) }
            if (!ok) break // النت أو السيرفر واقع: منضيّعش وقت على الباقي
        }
        val left = Outbox.all(c)
        if (tags.contains(SWEEP)) {
            if (left.isEmpty()) WorkManager.getInstance(c).cancelUniqueWork(SWEEP)
            return@withContext Result.success()
        }
        if (left.isNotEmpty()) sweep(c)
        if (left.any { it.id == mine }) Result.retry() else Result.success()
    }

    // true = خلصنا منها (وصلت، أو مالهاش لازمة) · false = نحاول تاني بعدين
    private fun send(x: Outbox.Item): Boolean {
        fun done(res: String): Boolean { Outbox.remove(c, x.id); Store.addLog(c, x.src, x.text, res); return true }
        fun later(why: String): Boolean {
            if (Outbox.expired(x)) return done("✗ مقدرناش نبعته")
            if (runAttemptCount == 0 && x.id == inputData.getString("id")) Store.addLog(c, x.src, x.text, why)
            return false
        }
        val url = if (x.at > 0) x.url + (if (x.url.contains("?")) "&" else "?") + "at=" + x.at else x.url
        val reply = try { Net.post(url, x.text) } catch (e: Exception) { return later("⏳ لسه متبعتش · بنحاول تاني لوحدنا") }
        // رد مش مفهوم (صفحة خطأ من جوجل): منعتبرهاش وصلت
        val j = runCatching { JSONObject(reply) }.getOrNull() ?: return later("⏳ رد غريب من مدقق · بنحاول تاني لوحدنا")
        if (!j.optBoolean("ok")) {
            val e = j.optString("error")
            return when {
                e == "bad key" -> done("✗ الرابط غلط أو اتلغى")
                busy(e) -> later("⏳ سيرفر مدقق وصل لحد جوجل اليومي · هتتبعت لوحدها بعدين")
                else -> later("⏳ مدقق مقدرش يسجّلها · بنحاول تاني لوحدنا")
            }
        }
        if (j.optBoolean("dup")) return done("✓ وصل قبل كده")
        if (j.optBoolean("matched")) return done("✓ اتربط بنفس التحويل")
        if (j.optBoolean("skipped")) return done("• مش رسالة تحويل")
        val lateMin = if (x.at > 0) (System.currentTimeMillis() - x.at) / 60_000 else 0
        done("✓ وصل لمدقق" + if (lateMin >= 10) " · ⏰ متأخر $lateMin دقيقة" else "")
        // موبايل المحل: من غير شباك ولا أرقام قدام الكاشير
        if (!Account.isShopPhone(c)) j.optJSONObject("popup")?.let { p ->
            Popup.show(c, p.optDouble("amount"), p.optString("from"), p.optString("wallet"), p.optBoolean("big"), p.optString("actUrl"), p.optString("late"))
        }
        return true
    }

    private fun busy(e: String) = Regex("urlfetch|too many|كثيرة جد|Service invoked", RegexOption.IGNORE_CASE).containsMatchIn(e)

    // أندرويد 11 وأقل: الشغل المستعجل محتاج إشعار صغير ثواني وهو بيبعت
    override suspend fun getForegroundInfo(): ForegroundInfo {
        val nm = c.getSystemService(NotificationManager::class.java)
        if (nm.getNotificationChannel(CH) == null) nm.createNotificationChannel(NotificationChannel(CH, "إرسال التحويلات", NotificationManager.IMPORTANCE_MIN))
        return ForegroundInfo(7301, NotificationCompat.Builder(c, CH).setSmallIcon(R.drawable.ic_stat).setContentTitle("بنبعت التحويل لمدقق…").setPriority(NotificationCompat.PRIORITY_MIN).build())
    }

    companion object {
        private const val CH = "sending"
        private const val SWEEP = "send-sweep"
        private val flying: MutableSet<String> = ConcurrentHashMap.newKeySet()
        private val net = Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build()

        fun enqueue(c: Context, url: String, text: String, src: String, at: Long) {
            val x = Outbox.Item(UUID.randomUUID().toString(), url, text, src, at)
            Outbox.add(c, x)
            start(c, x.id)
        }

        // التطبيق اتفتح أو قراية الإشعارات رجعت: لو فيه متأخر ابعته دلوقتي
        fun kick(c: Context) { if (Outbox.all(c).isNotEmpty()) start(c, "") }

        private fun start(c: Context, id: String) {
            val req = OneTimeWorkRequestBuilder<SendWorker>()
                .setInputData(workDataOf("id" to id))
                .setConstraints(net)
                .setExpedited(OutOfQuotaPolicy.RUN_AS_NON_EXPEDITED_WORK_REQUEST)
                .setBackoffCriteria(BackoffPolicy.LINEAR, 30, TimeUnit.SECONDS)
                .build()
            WorkManager.getInstance(c).enqueue(req)
        }

        // فيه رسايل واقفة: لفّة كل ربع ساعة لحد ما الطابور يفضى
        private fun sweep(c: Context) {
            val req = PeriodicWorkRequestBuilder<SendWorker>(15, TimeUnit.MINUTES).addTag(SWEEP).setConstraints(net).build()
            WorkManager.getInstance(c).enqueueUniquePeriodicWork(SWEEP, ExistingPeriodicWorkPolicy.KEEP, req)
        }
    }
}
