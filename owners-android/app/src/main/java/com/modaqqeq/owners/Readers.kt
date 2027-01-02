package com.modaqqeq.owners

import android.app.Notification
import android.content.ComponentName
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.provider.Telephony
import android.service.notification.NotificationListenerService
import android.service.notification.StatusBarNotification

// Notifications of the chosen apps (InstaPay, الأهلي فون كاش…)
// الإشعار بيتبعت للمحل حتى لو الموبايل كان مقفول أو التطبيق اتقفل: أول ما القراية ترجع تشتغل
// (بعد ما الموبايل يفتح، أو الأندرويد يرجّعها) بنلف على الإشعارات اللي لسه في الشريط ونبعت اللي متبعتش.
// ومع كل إشعار بنكتب «وقت الإشعار» = الساعة اللي جه فيها على الموبايل، علشان يظهر في المحل حتى لو وصل متأخر.
class NotifListener : NotificationListenerService() {
    override fun onNotificationPosted(sbn: StatusBarNotification) = handle(sbn, live = true)

    override fun onListenerConnected() {
        runCatching { activeNotifications?.forEach { handle(it, live = false) } }
        runCatching { SendWorker.kick(this) }
    }

    // الأندرويد فصل القراية (التطبيق اتقفل في الخلفية مثلًا): نطلب نرجع على طول
    override fun onListenerDisconnected() {
        runCatching { NotificationListenerService.requestRebind(ComponentName(this, NotifListener::class.java)) }
    }

    private fun installedAt(): Long = runCatching { packageManager.getPackageInfo(packageName, 0).lastUpdateTime }.getOrDefault(0L)

    private fun handle(sbn: StatusBarNotification, live: Boolean) {
        val conns = Store.active(this).filter { sbn.packageName in it.apps }
        if (conns.isEmpty()) return
        val ex = sbn.notification.extras
        val big = ex.getCharSequence(Notification.EXTRA_BIG_TEXT)?.toString()
        val text = (big ?: ex.getCharSequence(Notification.EXTRA_TEXT)?.toString() ?: "").trim()
        if (text.isEmpty() || !Filter.money(text)) return
        val now = System.currentTimeMillis()
        val w = sbn.notification.`when`
        val at = if (w in 1..(now + 60_000)) w else sbn.postTime
        // اللي كان في الشريط قبل ما النسخة دي تتثبّت اتبعت بالنسخة القديمة: منبعتهوش تاني
        if (!live && at < installedAt()) return
        // نفس الإشعار (نفس النص ونفس الوقت) مبيتبعتش مرتين، حتى لو لفّينا على الشريط تاني
        if (Store.sentBefore(this, sbn.packageName + "|" + at + "|" + text)) return
        if (live && Store.seenRecently(this, sbn.packageName + "|" + text)) return
        val appName = runCatching { packageManager.getApplicationLabel(packageManager.getApplicationInfo(sbn.packageName, 0)).toString() }.getOrDefault(sbn.packageName)
        val hm = Store.hm(at)
        conns.forEach { SendWorker.enqueue(this, it.url, Store.withTime(text, at), "إشعار $appName · جه $hm", at) }
    }
}

// الموبايل لسه فاتح أو التطبيق اتحدّث: نطلب من الأندرويد يشغّل قراية الإشعارات تاني
class BootReceiver : BroadcastReceiver() {
    override fun onReceive(c: Context, intent: Intent) {
        runCatching { NotificationListenerService.requestRebind(ComponentName(c, NotifListener::class.java)) }
    }
}

// SMS from the chosen senders (ALEXBANK, NBE…)
class SmsReceiver : BroadcastReceiver() {
    override fun onReceive(c: Context, intent: Intent) {
        if (intent.action != Telephony.Sms.Intents.SMS_RECEIVED_ACTION) return
        val msgs = Telephony.Sms.Intents.getMessagesFromIntent(intent) ?: return
        if (msgs.isEmpty()) return
        val from = msgs[0].displayOriginatingAddress ?: msgs[0].originatingAddress ?: ""
        val text = msgs.joinToString("") { it.displayMessageBody ?: "" }.trim()
        val conns = Store.active(c).filter { conn -> conn.senders.any { s -> s.isNotBlank() && from.contains(s.trim(), ignoreCase = true) } }
        if (conns.isEmpty() || !Filter.money(text)) return
        if (Store.seenRecently(c, "sms|$text")) return
        // وقت الرسالة من الشبكة (لو الموبايل كان مقفول بتبقى أقدم من دلوقتي)
        val now = System.currentTimeMillis()
        val at = msgs[0].timestampMillis.takeIf { it in (now - 7 * 86_400_000L)..now } ?: now
        conns.forEach { SendWorker.enqueue(c, it.url, text, "رسالة $from", at) }
    }
}
