package com.modaqqeq.owners

import android.Manifest
import android.app.NotificationManager
import android.content.Context
import android.content.pm.PackageManager
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.work.CoroutineWorker
import androidx.work.ExistingPeriodicWorkPolicy
import androidx.work.PeriodicWorkRequestBuilder
import androidx.work.WorkManager
import androidx.work.WorkerParameters
import com.google.android.gms.tasks.Tasks
import com.google.firebase.messaging.FirebaseMessaging
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONObject
import java.util.concurrent.TimeUnit

// «أنا شغال»: الموبايل اللي بيقرا محافظ بيقول لمدقق كل شوية إنه صاحي.
// لو سكت، السيرفر بيصحّيه بإشعار صامت (wake)، ولو ماردّش بيبعت لصاحب المحل. (السيرفر: watchPhones_)
object Beat {
    private fun prefs(c: Context) = c.getSharedPreferences("beat", Context.MODE_PRIVATE)
    private fun docName(uid: String) = "projects/modaqqeq-shifts/databases/(default)/documents/pushTokens/${uid}_reader"

    // بيقرا فعلًا؟ عليه محافظ، والإذن اللي محتاجه مفتوح. لو الإذن اتقفل مبيقولش «شغال»، فصاحب المحل يتنبّه.
    private fun reading(c: Context): Boolean {
        val l = Store.active(c)
        if (Account.mode(c).isEmpty() || l.isEmpty()) return false
        return (l.any { it.apps.isNotEmpty() } && Setup.notifAccess(c)) ||
            (l.any { it.senders.isNotEmpty() } && l.none { it.apps.isNotEmpty() } && c.checkSelfPermission(Manifest.permission.RECEIVE_SMS) == PackageManager.PERMISSION_GRANTED)
    }

    // من خلفية (شبكة). force = السيرفر سأل
    fun send(c: Context, force: Boolean = false) {
        runCatching {
            if (Account.mode(c) == "user" && Store.active(c).isEmpty()) { if (prefs(c).getBoolean("doc", false)) stop(c, Account.uid(c), Account.idToken(c)); return }
            if (!reading(c)) return
            val now = System.currentTimeMillis()
            if (now - prefs(c).getLong("at", 0) in 0 until (if (force) 60_000L else 14 * 60_000L)) return
            if (!Push.init(c.applicationContext)) return
            val token = Tasks.await(FirebaseMessaging.getInstance().token, 15, TimeUnit.SECONDS)
            if (token.isNullOrBlank()) return
            val ok = if (Account.isShopPhone(c)) {
                if (Account.deviceId(c).isBlank()) return
                JSONObject(Net.post(Account.SERVER, JSONObject().put("action", "alive").put("deviceId", Account.deviceId(c)).put("token", Account.deviceToken(c)).put("fcm", token).toString())).optBoolean("ok")
            } else {
                val uid = Account.uid(c) ?: return
                val idt = Account.idToken(c) ?: return
                fun s(v: String) = JSONObject().put("stringValue", v)
                val f = JSONObject().put("uid", s(uid)).put("token", s(token)).put("device", s("owners-reader")).put("atMs", JSONObject().put("integerValue", now.toString()))
                val w = JSONObject().put("writes", JSONArray().put(JSONObject().put("update", JSONObject().put("name", docName(uid)).put("fields", f))))
                (Net.authed("${Home.FS}:commit", idt, w.toString()).first == 200).also { if (it) prefs(c).edit().putBoolean("doc", true).apply() }
            }
            if (ok) prefs(c).edit().putLong("at", now).apply()
        }
    }

    // خرج من الأكونت أو مبقاش عليه محافظ: مدقق يبطّل يستنى منه
    fun stop(c: Context, uid: String?, idt: String?) {
        if (!prefs(c).getBoolean("doc", false) || uid == null || idt == null) return
        val r = runCatching { Net.authed("${Home.FS}:commit", idt, JSONObject().put("writes", JSONArray().put(JSONObject().put("delete", docName(uid)))).toString()) }.getOrNull()
        if (r?.first == 200) prefs(c).edit().clear().apply()
    }

    // فيه تحويلات واقفة على الموبايل نفسه (غالبًا مفيش نت): إشعار هنا، لأن مدقق مش هيعرف يوصله. مرة كل ساعة بالكتير.
    fun stuck(c: Context) {
        val now = System.currentTimeMillis()
        val n = Outbox.all(c).count { now - it.added > 15 * 60_000 }
        val nm = c.getSystemService(NotificationManager::class.java)
        if (n == 0) { nm.cancel(7302); return }
        if (now - prefs(c).getLong("stuckAt", 0) in 0 until 3600_000L) return
        prefs(c).edit().putLong("stuckAt", now).apply()
        Popup.channel(c)
        val body = "الموبايل ده مش عارف يوصل لمدقق. اتأكد إن النت شغال، وهيتبعتوا لوحدهم أول ما يرجع."
        runCatching { NotificationManagerCompat.from(c).notify(7302, NotificationCompat.Builder(c, "transfers").setSmallIcon(R.drawable.ic_stat).setContentTitle("⏳ فيه تحويلات لسه ماوصلتش المحل ($n)")
            .setContentText(body).setStyle(NotificationCompat.BigTextStyle().bigText(body)).setPriority(NotificationCompat.PRIORITY_HIGH).setAutoCancel(true).build()) }
    }

    fun schedule(c: Context) = WorkManager.getInstance(c).enqueueUniquePeriodicWork("pulse", ExistingPeriodicWorkPolicy.KEEP, PeriodicWorkRequestBuilder<PulseWorker>(15, TimeUnit.MINUTES).build())
}

class PulseWorker(ctx: Context, params: WorkerParameters) : CoroutineWorker(ctx, params) {
    override suspend fun doWork(): Result = withContext(Dispatchers.IO) {
        if (Account.mode(applicationContext).isNotEmpty()) Beat.send(applicationContext)
        SendWorker.kick(applicationContext)
        Beat.stuck(applicationContext)
        Result.success()
    }
}
