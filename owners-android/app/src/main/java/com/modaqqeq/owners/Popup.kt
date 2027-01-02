package com.modaqqeq.owners

import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.graphics.Color
import android.graphics.PixelFormat
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.hardware.display.DisplayManager
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.provider.Settings
import android.view.Display
import android.view.Gravity
import android.view.View
import android.view.WindowManager
import android.widget.Button
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.TextView
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import org.json.JSONObject
import java.text.DecimalFormat
import java.util.Locale

// The floating window (like Truecaller): amount, who sent it, «شخصي» and «تمام».
// No "show over other apps" permission → a notification with the same buttons.
object Popup {
    private val main = Handler(Looper.getMainLooper())
    private const val CH = "transfers"
    private val fmt = DecimalFormat("#,##0.##", java.text.DecimalFormatSymbols(Locale.US))

    fun show(c: Context, amount: Double, from: String, wallet: String, big: Boolean, actUrl: String, late: String = "") {
        val title = (if (big) "⚠️ تحويل كبير " else if (late.isNotBlank()) "⏰ تحويل متأخر " else "💰 وصل ") + fmt.format(amount) + " ج"
        val line = listOf(if (from.isNotBlank()) "من $from" else "", wallet).filter { it.isNotBlank() }.joinToString(" · ")
        val hint = if (from == "تجربة") "🧪 تجربة للشكل بس · مش بتتبعت للكاشير" else if (late.isNotBlank()) "التحويل الساعة $late ووصل متأخر" + (if (big) " · مش ظاهر للكاشير" else " · ظاهر للكاشيرية") else if (big) "أكبر من الحد · مش ظاهر للكاشير" else "ظاهر للكاشيرية دلوقتي"
        val app = c.applicationContext
        if (!Settings.canDrawOverlays(app)) {
            Store.addLog(app, "الشباك العايم", title, "✗ مظهرش: إذن «الشباك العايم فوق التطبيقات» مقفول · طلع إشعار بداله")
            notify(app, title, "$line · $hint", actUrl); return
        }
        val buttons = ArrayList<Btn>()
        if (actUrl.isNotBlank()) buttons += Btn("شخصي", "#C6FF1A", "#1E1B3A") { Personal.mark(app, actUrl) }
        buttons += Btn("تمام", "#33FFFFFF", "#FFFFFF") {}
        val look = Look("Owners · تحويل جديد",
            if (big) intArrayOf(Color.parseColor("#FF8A00"), Color.parseColor("#FF4D6D"), Color.parseColor("#E0218A"))
            else intArrayOf(Color.parseColor("#1E6BFF"), Color.parseColor("#7B3FF2"), Color.parseColor("#E040A0")),
            if (big) "#FFE08A" else "#D9F99D")
        main.post {
            try { overlay(app, title, line, hint, look, buttons) }
            catch (e: Throwable) {
                // ميضيعش التحويل من غير ما صاحب المحل يعرف: إشعار بداله + السبب في السجل
                Store.addLog(app, "الشباك العايم", title, "✗ مظهرش (" + (e.javaClass.simpleName + " " + (e.message ?: "")).trim().take(120) + ") · طلع إشعار بداله")
                notify(app, title, "$line · $hint", actUrl)
            }
        }
    }

    private fun dp(c: Context, v: Int) = (v * c.resources.displayMetrics.density).toInt()

    class Btn(val label: String, val bg: String, val fg: String, val onClick: () -> Unit)
    class Look(val sub: String, val colors: IntArray, val hintBg: String)

    // فاتورة مشتريات جديدة أو أسعار اتغيرت: نفس الشباك بألوان تانية، و«افتح الفاتورة» بيفتحها في التطبيق
    fun invoice(c: Context, title: String, line: String, hint: String, invoiceId: String, up: Boolean) {
        val app = c.applicationContext
        val open = { openApp(app, invoiceId) }
        if (!Settings.canDrawOverlays(app)) { notifyInvoice(app, title, listOf(line, hint).filter { it.isNotBlank() }.joinToString("\n"), invoiceId); return }
        val look = Look("Owners · فاتورة مشتريات",
            if (up) intArrayOf(Color.parseColor("#FF8A00"), Color.parseColor("#F4511E"), Color.parseColor("#C2185B"))
            else intArrayOf(Color.parseColor("#0F9D7A"), Color.parseColor("#0E7FA8"), Color.parseColor("#2F5BEA")),
            if (up) "#FFE08A" else "#D9F99D")
        val buttons = listOf(
            Btn(if (invoiceId.isBlank()) "افتح المشتريات" else "افتح الفاتورة", "#C6FF1A", "#1E1B3A") { open() },
            Btn("بعدين", "#33FFFFFF", "#FFFFFF") {},
        )
        main.post {
            try { overlay(app, title, line, hint, look, buttons) }
            catch (e: Throwable) { notifyInvoice(app, title, listOf(line, hint).filter { it.isNotBlank() }.joinToString("\n"), invoiceId) }
        }
    }

    // الكاشير حذف صنف من فاتورة بيع (تقرير «الأصناف المحذوفة»): شباك أحمر، و«افتح المحذوفات» بيفتح الصفحة
    fun removed(c: Context, title: String, line: String, hint: String) {
        val app = c.applicationContext
        if (!Settings.canDrawOverlays(app)) { notifyRemoved(app, title, listOf(line, hint).filter { it.isNotBlank() }.joinToString("\n")); return }
        val look = Look("Owners · صنف اتحذف من فاتورة",
            intArrayOf(Color.parseColor("#E53935"), Color.parseColor("#C2185B"), Color.parseColor("#7B1FA2")), "#FFE08A")
        val buttons = listOf(
            Btn("افتح المحذوفات", "#C6FF1A", "#1E1B3A") { runCatching { app.startActivity(removedIntent(app)) } },
            Btn("تمام", "#33FFFFFF", "#FFFFFF") {},
        )
        main.post {
            try { overlay(app, title, line, hint, look, buttons) }
            catch (e: Throwable) { notifyRemoved(app, title, listOf(line, hint).filter { it.isNotBlank() }.joinToString("\n")) }
        }
    }
    private fun removedIntent(c: Context) = Intent(c, MainActivity::class.java)
        .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP)
        .putExtra("openRemoved", true)
    private const val CH_REM = "removedItems"
    private fun notifyRemoved(c: Context, title: String, body: String) {
        val nm = c.getSystemService(NotificationManager::class.java)
        if (nm.getNotificationChannel(CH_REM) == null) nm.createNotificationChannel(NotificationChannel(CH_REM, "الأصناف المحذوفة من الفواتير", NotificationManager.IMPORTANCE_HIGH))
        val id = (System.currentTimeMillis() % 100000).toInt()
        val pi = PendingIntent.getActivity(c, id, removedIntent(c), PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
        val b = NotificationCompat.Builder(c, CH_REM).setSmallIcon(R.drawable.ic_stat).setContentTitle(title).setContentText(body)
            .setStyle(NotificationCompat.BigTextStyle().bigText(body)).setPriority(NotificationCompat.PRIORITY_HIGH).setAutoCancel(true).setContentIntent(pi)
        runCatching { NotificationManagerCompat.from(c).notify(id, b.build()) }
    }

    // مصروف جديد سجّله الكاشير (إشعار فوري من مدقق): شباك برتقالي، و«افتح الوردية» بيفتحها في التطبيق
    fun expense(c: Context, title: String, body: String, shiftId: String, shopId: String) = shiftAlert(c, false, title, body, shiftId, shopId)
    // تقرير التقفيل (المحاسب قفل وردية): نفس الشباك بألوان خضرا/زرقا
    fun closeReport(c: Context, title: String, body: String, shiftId: String, shopId: String) = shiftAlert(c, true, title, body, shiftId, shopId)
    private fun shiftAlert(c: Context, report: Boolean, title: String, body: String, shiftId: String, shopId: String) {
        val app = c.applicationContext
        val parts = body.split(" · ", limit = 2)
        val line = if (report) body.replace(" · ", "\n") else parts.getOrNull(1)?.ifBlank { null } ?: body
        val hint = if (report) "" else if (parts.size > 1) parts[0] else ""
        val open = { runCatching { app.startActivity(shiftIntent(app, shiftId, shopId)) } }
        if (!Settings.canDrawOverlays(app)) { notifyExpense(app, title, body, shiftId, shopId, report); return }
        val look = if (report) Look("Owners · تقرير التقفيل",
            intArrayOf(Color.parseColor("#0F9D7A"), Color.parseColor("#0E7FA8"), Color.parseColor("#2F5BEA")), "#D9F99D")
        else Look("Owners · مصروف جديد",
            intArrayOf(Color.parseColor("#FF9A1F"), Color.parseColor("#FF6A3D"), Color.parseColor("#E0407A")), "#FFE08A")
        val buttons = listOf(Btn("افتح الوردية", "#C6FF1A", "#1E1B3A") { open() }, Btn("تمام", "#33FFFFFF", "#FFFFFF") {})
        main.post {
            try { overlay(app, title, line, hint, look, buttons) }
            catch (e: Throwable) { notifyExpense(app, title, body, shiftId, shopId, report) }
        }
    }
    private fun shiftIntent(c: Context, shiftId: String, shopId: String) = Intent(c, MainActivity::class.java)
        .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP)
        .putExtra("openShift", shiftId).putExtra("openShop", shopId)
    private const val CH_EXP = "expenses"
    private fun notifyExpense(c: Context, title: String, body: String, shiftId: String, shopId: String, report: Boolean = false) {
        val nm = c.getSystemService(NotificationManager::class.java)
        val ch = if (report) "closeReports" else CH_EXP
        if (nm.getNotificationChannel(ch) == null) nm.createNotificationChannel(NotificationChannel(ch, if (report) "تقارير التقفيل" else "المصروفات", NotificationManager.IMPORTANCE_HIGH))
        val id = (System.currentTimeMillis() % 100000).toInt()
        val pi = PendingIntent.getActivity(c, id, shiftIntent(c, shiftId, shopId), PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
        val b = NotificationCompat.Builder(c, ch).setSmallIcon(R.drawable.ic_stat).setContentTitle(title).setContentText(body)
            .setStyle(NotificationCompat.BigTextStyle().bigText(body)).setPriority(NotificationCompat.PRIORITY_HIGH).setAutoCancel(true).setContentIntent(pi)
        runCatching { NotificationManagerCompat.from(c).notify(id, b.build()) }
    }

    private fun openIntent(c: Context, invoiceId: String) = Intent(c, MainActivity::class.java)
        .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP)
        .putExtra("openPurchase", invoiceId.ifBlank { "*" })
    private fun openApp(c: Context, invoiceId: String) { runCatching { c.startActivity(openIntent(c, invoiceId)) } }

    private const val CH_PUR = "purchases"
    private fun notifyInvoice(c: Context, title: String, body: String, invoiceId: String) {
        val nm = c.getSystemService(NotificationManager::class.java)
        if (nm.getNotificationChannel(CH_PUR) == null) nm.createNotificationChannel(NotificationChannel(CH_PUR, "فواتير المشتريات", NotificationManager.IMPORTANCE_HIGH))
        val id = (System.currentTimeMillis() % 100000).toInt()
        val pi = PendingIntent.getActivity(c, id, openIntent(c, invoiceId), PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
        val b = NotificationCompat.Builder(c, CH_PUR).setSmallIcon(R.drawable.ic_stat).setContentTitle(title).setContentText(body)
            .setStyle(NotificationCompat.BigTextStyle().bigText(body)).setPriority(NotificationCompat.PRIORITY_HIGH).setAutoCancel(true).setContentIntent(pi)
        runCatching { NotificationManagerCompat.from(c).notify(id, b.build()) }
    }

    private fun overlay(app: Context, title: String, line: String, hint: String, look: Look, buttons: List<Btn>) {
        // أندرويد 11+: الشباك لازم يتعمل من "سياق شباك" مش من التطبيق نفسه، وإلا ممكن ميظهرش
        val c: Context = if (Build.VERSION.SDK_INT >= 30) {
            val screen = app.getSystemService(DisplayManager::class.java).getDisplay(Display.DEFAULT_DISPLAY)
            app.createDisplayContext(screen).createWindowContext(WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY, null)
        } else app
        val wm = c.getSystemService(WindowManager::class.java)
        // ألوان فرحانة: أزرق ← بنفسجي ← وردي، والتحويل الكبير برتقالي ← أحمر (بتيجي في look)
        val card = LinearLayout(c).apply {
            orientation = LinearLayout.VERTICAL
            layoutDirection = View.LAYOUT_DIRECTION_RTL
            setPadding(dp(c, 18), dp(c, 14), dp(c, 18), dp(c, 14))
            background = GradientDrawable(GradientDrawable.Orientation.TL_BR, look.colors).apply {
                cornerRadius = dp(c, 26).toFloat(); setStroke(dp(c, 2), Color.parseColor("#55FFFFFF"))
            }
            elevation = dp(c, 10).toFloat()
        }
        fun text(t: String, size: Float, color: String, bold: Boolean = false) = TextView(c).apply {
            this.text = t; textSize = size; setTextColor(Color.parseColor(color)); if (bold) setTypeface(typeface, Typeface.BOLD)
            textDirection = View.TEXT_DIRECTION_RTL; gravity = Gravity.START
        }
        // علامة مدقق + اسم التطبيق
        val head = LinearLayout(c).apply { orientation = LinearLayout.HORIZONTAL; layoutDirection = View.LAYOUT_DIRECTION_RTL; gravity = Gravity.CENTER_VERTICAL }
        head.addView(ImageView(c).apply {
            setImageResource(R.mipmap.ic_launcher)
            background = GradientDrawable().apply { cornerRadius = dp(c, 14).toFloat(); setColor(Color.WHITE) }
            setPadding(dp(c, 3), dp(c, 3), dp(c, 3), dp(c, 3))
            layoutParams = LinearLayout.LayoutParams(dp(c, 44), dp(c, 44)).apply { marginEnd = dp(c, 10) }
        })
        head.addView(LinearLayout(c).apply {
            orientation = LinearLayout.VERTICAL
            addView(text("مدقق", 17f, "#FFFFFF", true))
            addView(text(look.sub, 12f, "#E8E4FF"))
        })
        card.addView(head)
        card.addView(text(title, 28f, "#FFFFFF", true).apply { setPadding(0, dp(c, 10), 0, 0) })
        if (line.isNotBlank()) card.addView(text(line, 15f, "#FFFFFF"))
        if (hint.isNotBlank()) card.addView(text(hint, 12f, "#1E1B3A", true).apply {
            background = GradientDrawable().apply { cornerRadius = dp(c, 99).toFloat(); setColor(Color.parseColor(look.hintBg)) }
            setPadding(dp(c, 10), dp(c, 3), dp(c, 10), dp(c, 3))
            layoutParams = LinearLayout.LayoutParams(-2, -2).apply { topMargin = dp(c, 6) }
        })
        val row = LinearLayout(c).apply { orientation = LinearLayout.HORIZONTAL; layoutDirection = View.LAYOUT_DIRECTION_RTL; setPadding(0, dp(c, 12), 0, 0) }
        var removed = false
        val remove = { if (!removed) { removed = true; runCatching { wm.removeView(card) } } }
        fun btn(t: String, bg: String, fg: String, onClick: () -> Unit) = Button(c).apply {
            text = t; textSize = 16f; isAllCaps = false; setTextColor(Color.parseColor(fg)); setTypeface(typeface, Typeface.BOLD)
            background = GradientDrawable().apply { cornerRadius = dp(c, 99).toFloat(); setColor(Color.parseColor(bg)) }
            stateListAnimator = null
            setOnClickListener { onClick() }
            layoutParams = LinearLayout.LayoutParams(0, dp(c, 48), 1f).apply { marginStart = dp(c, 4); marginEnd = dp(c, 4) }
        }
        buttons.forEach { b -> row.addView(btn(b.label, b.bg, b.fg) { remove(); b.onClick() }) }
        card.addView(row)
        // نفس خط التطبيق
        runCatching {
            val reg = android.graphics.Typeface.createFromAsset(app.assets, "fonts/alexandria-regular.ttf")
            val bold = android.graphics.Typeface.createFromAsset(app.assets, "fonts/alexandria-bold.ttf")
            fun walk(v: View) { if (v is TextView) v.typeface = if (v.typeface?.isBold == true) bold else reg; if (v is android.view.ViewGroup) for (i in 0 until v.childCount) walk(v.getChildAt(i)) }
            walk(card)
        }
        val lp = WindowManager.LayoutParams(
            WindowManager.LayoutParams.MATCH_PARENT, WindowManager.LayoutParams.WRAP_CONTENT,
            WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY,
            WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN,
            PixelFormat.TRANSLUCENT,
        ).apply { gravity = Gravity.TOP; x = 0; y = dp(c, 36); horizontalMargin = 0.03f }
        wm.addView(card, lp)
        main.postDelayed({ remove() }, 3 * 60_000L) // ميفضلش على الشاشة للأبد
    }

    fun channel(c: Context) {
        val nm = c.getSystemService(NotificationManager::class.java)
        if (nm.getNotificationChannel(CH) == null) nm.createNotificationChannel(NotificationChannel(CH, "التحويلات", NotificationManager.IMPORTANCE_HIGH))
    }

    // الإدارة فعّلت فهيم أفندي: دوسة على الإشعار بتفتح التطبيق
    fun fahimOn(c: Context) {
        channel(c)
        val body = "افتح مدقق Owners واسأله عن محلاتك بصوتك أو بالكتابة."
        val pi = PendingIntent.getActivity(c, 7200, Intent(c, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP),
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
        val b = NotificationCompat.Builder(c, CH).setSmallIcon(R.drawable.ic_stat).setContentTitle("👓 فهيم أفندي اتفعّل عندك").setContentText(body)
            .setStyle(NotificationCompat.BigTextStyle().bigText(body)).setPriority(NotificationCompat.PRIORITY_HIGH).setAutoCancel(true).setContentIntent(pi)
        runCatching { NotificationManagerCompat.from(c).notify(7200, b.build()) }
    }

    fun notify(c: Context, title: String, body: String, actUrl: String) {
        channel(c)
        val id = (System.currentTimeMillis() % 100000).toInt()
        val b = NotificationCompat.Builder(c, CH).setSmallIcon(R.drawable.ic_stat).setContentTitle(title).setContentText(body)
            .setStyle(NotificationCompat.BigTextStyle().bigText(body)).setPriority(NotificationCompat.PRIORITY_HIGH).setAutoCancel(true)
        if (actUrl.isNotBlank()) {
            val pi = PendingIntent.getBroadcast(c, id, Intent(c, ActionReceiver::class.java).putExtra("url", actUrl).putExtra("id", id),
                PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
            b.addAction(0, "شخصي", pi)
        }
        runCatching { NotificationManagerCompat.from(c).notify(id, b.build()) }
    }
}

// «شخصي»: the transfer disappears from the cashiers (same link as the button in Modaqqeq's own notification).
object Personal {
    fun mark(c: Context, url: String) {
        Thread {
            val msg = try {
                val j = JSONObject(Net.get(url))
                when {
                    j.optBoolean("ok") -> if (j.optBoolean("already")) "كان متعلّم شخصي قبل كده" else "اتعلّم شخصي ✓ · اختفى من عند الكاشيرية"
                    j.optBoolean("claimed") -> "الكاشير ${j.optString("by")} أكّده خلاص · لو مش بتاع المحل ارفضه من «التحويلات»"
                    else -> "مقدرناش نعلّمه شخصي · جرّب من تطبيق الورديات"
                }
            } catch (e: Exception) { "مفيش نت · علّمه شخصي من «التحويلات» في تطبيق الورديات" }
            Popup.notify(c, "مدقق Owners", msg, "")
        }.start()
    }
}

class ActionReceiver : BroadcastReceiver() {
    override fun onReceive(c: Context, i: Intent) {
        NotificationManagerCompat.from(c).cancel(i.getIntExtra("id", 0))
        i.getStringExtra("url")?.let { Personal.mark(c, it) }
    }
}
