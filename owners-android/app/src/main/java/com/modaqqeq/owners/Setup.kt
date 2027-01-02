package com.modaqqeq.owners

import android.Manifest
import android.app.Activity
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.PowerManager
import android.provider.Settings
import androidx.core.app.NotificationManagerCompat

// 🛠️ «تجهيز التطبيق»: كل صلاحية التطبيق محتاجها، حالتها، والصفحة اللي بتتفعّل منها (وبدايلها).
// الشاشة نفسها في MainActivity (setupPage)، والرسومات في SetupArt.kt.
object Setup {
    // صفحة إعدادات ممكن تتفتح: say = سطر بيقوله يعمل إيه فيها، art = الرسمة بتاعتها
    class Way(val intent: Intent, val say: String, val art: SetupArt.Scene)

    // must = من غيرها حاجة أساسية هتقف · perm = صلاحية رسالتها بتظهر جوه التطبيق · lockedFrom = أول أندرويد بيمنعها («إعداد مقيّد»)
    class Need(val key: String, val icon: String, val name: String, val why: String, val must: Boolean, val perm: String?, val lockedFrom: Int, val ok: Boolean) {
        val canBeBlocked get() = Build.VERSION.SDK_INT >= lockedFrom
    }

    private fun prefs(c: Context) = c.getSharedPreferences("setup", Context.MODE_PRIVATE)
    fun seen(c: Context) = prefs(c).getBoolean("seen", false)
    fun setSeen(c: Context) = prefs(c).edit().putBoolean("seen", true).apply()

    // الخطوة اللي واقف عليها: لو أندرويد قفل التطبيق وهو في الإعدادات، يرجع لنفس المكان
    class Step(val key: String, val phase: String, val way: Int, val wait: Boolean)
    fun save(c: Context, s: Step?) = prefs(c).edit().apply {
        if (s == null) remove("key") else putString("key", s.key).putString("phase", s.phase).putInt("way", s.way).putBoolean("wait", s.wait).putLong("at", System.currentTimeMillis())
    }.apply()
    fun saved(c: Context): Step? {
        val p = prefs(c)
        val k = p.getString("key", null) ?: return null
        if (System.currentTimeMillis() - p.getLong("at", 0) !in 0..15 * 60_000L) { save(c, null); return null }
        return Step(k, p.getString("phase", "go") ?: "go", p.getInt("way", 0), p.getBoolean("wait", false))
    }

    private fun has(c: Context, p: String) = c.checkSelfPermission(p) == PackageManager.PERMISSION_GRANTED
    fun notifAccess(c: Context): Boolean {
        val flat = Settings.Secure.getString(c.contentResolver, "enabled_notification_listeners") ?: return false
        return flat.split(":").any { ComponentName.unflattenFromString(it)?.packageName == c.packageName }
    }

    // الموبايل ده بيقرا محافظ؟ قبل الدخول لسه مش معروف، فبنعرضها ويقدر يعدّيها
    fun reads(c: Context) = Account.mode(c).isEmpty() || Account.isShopPhone(c) || Store.active(c).isNotEmpty()

    fun list(c: Context): List<Need> {
        val mode = Account.mode(c)
        val asst = Asst.on(c)
        return listOfNotNull(
            Need("notify", "🔔", "إظهار الإشعارات", "علشان يوصلك المصروفات وتقارير التقفيل أول بأول.", true,
                Manifest.permission.POST_NOTIFICATIONS.takeIf { Build.VERSION.SDK_INT >= 33 && !has(c, it) }, 999, NotificationManagerCompat.from(c).areNotificationsEnabled()),
            if (reads(c)) Need("access", "📥", "الوصول إلى الإشعارات", "بيقرا إشعار تحويل انستاباي والمحافظ ويسجّله في مدقق لوحده.", true, null, 33, notifAccess(c)) else null,
            if (reads(c)) Need("sms", "✉️", "رسايل البنك", "بيقرا رسالة التحويل من البنك أو المحفظة ويسجّلها لوحده.", true, Manifest.permission.RECEIVE_SMS, 35, has(c, Manifest.permission.RECEIVE_SMS)) else null,
            Need("overlay", "📌", "الظهور فوق التطبيقات", "الشباك العايم اللي بيطلعلك بالجديد وإنت فاتح أي تطبيق تاني.", true, null, 35, Settings.canDrawOverlays(c)),
            Need("battery", "🔋", "الشغل في الخلفية", "علشان توفير البطارية مايوقّفش التطبيق وتفوتك حاجة.", true, null, 999,
                c.getSystemService(PowerManager::class.java).isIgnoringBatteryOptimizations(c.packageName)),
            if (reads(c) && Brand.name() != null) Need("brand", "⚡", "التشغيل التلقائي (${Brand.name()})", "موبايلات ${Brand.name()} ليها قفل خاص بيوقّف التطبيق والشاشة مقفولة. فكّه علشان التحويلات توصل المحل في ساعتها.", true, null, 999, Brand.done(c)) else null,
            Need("install", "📲", "تسطيب التحديثات", "علشان تحدّث التطبيق من جواه بدوسة واحدة.", false, null, 999, c.packageManager.canRequestPackageInstalls()),
            // الكاميرا: كود ربط موبايل المحل، وتصوير صورة لفهيم أفندي
            if (mode != "user" || asst) Need("camera", "📷", "الكاميرا", if (asst) "علشان تصوّر صورة وتسأل فهيم أفندي عنها." else "علشان تصوّر كود ربط موبايل المحل.", false, Manifest.permission.CAMERA, 999, has(c, Manifest.permission.CAMERA)) else null,
            if (asst) Need("mic", "🎤", "المايك", "علشان تسأل فهيم أفندي بصوتك.", false, Manifest.permission.RECORD_AUDIO, 999, has(c, Manifest.permission.RECORD_AUDIO)) else null,
        )
    }
    fun ready(c: Context) = list(c).none { it.must && !it.ok }

    // ── الصفحات: الأولى هي صفحة الصلاحية نفسها، واللي بعدها بدايل لو الموبايل مافتحهاش ──
    private const val APP = "مدقق Owners"
    private fun pkg(c: Context) = Uri.parse("package:" + c.packageName)
    private fun details(c: Context) = Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, pkg(c))
    private fun last(name: String) = Way(Intent(Settings.ACTION_SETTINGS), "اكتب «$name» في خانة البحث اللي فوق، وبعدين فعّلها لـ «$APP».", SetupArt.Scene.Search(name))

    fun ways(c: Context, n: Need): List<Way> = when (n.key) {
        "access" -> {
            val me = ComponentName(c, NotifListener::class.java).flattenToString()
            listOfNotNull(
                if (Build.VERSION.SDK_INT >= 30) Way(Intent(Settings.ACTION_NOTIFICATION_LISTENER_DETAIL_SETTINGS).putExtra(Settings.EXTRA_NOTIFICATION_LISTENER_COMPONENT_NAME, me),
                    "دوس على المفتاح اللي جنب «السماح»، وبعدين «السماح» في الرسالة، وارجع.", SetupArt.Scene.Switch(n.name, "السماح بالوصول إلى الإشعارات")) else null,
                // تمييز التطبيق في القايمة: بعض الموبايلات بس بتعمله، فالكلام مايعتمدش عليه
                Way(Intent(Settings.ACTION_NOTIFICATION_LISTENER_SETTINGS).putExtra(":settings:fragment_args_key", me)
                    .putExtra(":settings:show_fragment_args", Bundle().apply { putString(":settings:fragment_args_key", me) }),
                    "دوّر على «$APP» في القايمة، فعّل المفتاح اللي جنبه، وارجع.", SetupArt.Scene.Pick(n.name)),
                last(n.name))
        }
        "overlay" -> listOf(
            // من أندرويد 11 النظام نفسه بيفتح القايمة حتى لو طلبنا صفحة التطبيق
            Way(Intent(Settings.ACTION_MANAGE_OVERLAY_PERMISSION, pkg(c)),
                if (Build.VERSION.SDK_INT >= 30) "دوّر على «$APP» في القايمة، فعّل المفتاح، وارجع." else "فعّل المفتاح اللي جنب «السماح»، وارجع.",
                if (Build.VERSION.SDK_INT >= 30) SetupArt.Scene.Pick(n.name) else SetupArt.Scene.Switch(n.name, "السماح بالظهور فوق التطبيقات")),
            Way(Intent(Settings.ACTION_MANAGE_OVERLAY_PERMISSION), "دوّر على «$APP» في القايمة، فعّل المفتاح، وارجع.", SetupArt.Scene.Pick(n.name)),
            Way(details(c), "انزل لحد «الظهور فوق التطبيقات»، فعّلها، وارجع.", SetupArt.Scene.AppInfo("الظهور فوق التطبيقات")),
            last(n.name))
        "battery" -> listOf(
            Way(Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS, pkg(c)), "هتطلعلك رسالة، دوس «السماح».", SetupArt.Scene.Allow("تشغيل «$APP» في الخلفية دايمًا؟")),
            Way(Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS), "اختار «كل التطبيقات» من فوق، دوس على «$APP»، واختار «بدون تحسين».", SetupArt.Scene.Pick("تحسين البطارية")),
            Way(details(c), "دوس على «البطارية»، واختار «غير مقيّد»، وارجع.", SetupArt.Scene.AppInfo("البطارية")),
            last("تحسين البطارية"))
        "brand" -> Brand.ways(details(c), Intent(Settings.ACTION_SETTINGS))
        "install" -> listOf(
            Way(Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, pkg(c)), "فعّل المفتاح اللي جنب «السماح من هذا المصدر»، وارجع.", SetupArt.Scene.Switch("تثبيت التطبيقات غير المعروفة", "السماح من هذا المصدر")),
            Way(Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES), "دوّر على «$APP» في القايمة، فعّل المفتاح، وارجع.", SetupArt.Scene.Pick("تثبيت التطبيقات غير المعروفة")),
            Way(details(c), "انزل لحد «تثبيت التطبيقات غير المعروفة»، فعّلها، وارجع.", SetupArt.Scene.AppInfo("تثبيت التطبيقات غير المعروفة")),
            last("تثبيت التطبيقات غير المعروفة"))
        // الإشعارات بعد ما تترفض نهائي أو على أندرويد 12 وأقدم: صفحة إشعارات التطبيق
        "notify" -> listOf(
            Way(Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).putExtra(Settings.EXTRA_APP_PACKAGE, c.packageName), "فعّل المفتاح اللي فوق، وارجع.", SetupArt.Scene.Switch("إشعارات التطبيق", "كل إشعارات $APP")),
            Way(details(c), "دوس على «الإشعارات»، فعّل المفتاح اللي فوق، وارجع.", SetupArt.Scene.AppInfo("الإشعارات")),
            last("الإشعارات"))
        // رسايل، كاميرا، مايك بعد الرفض النهائي: صفحة معلومات التطبيق
        else -> { val g = when (n.key) { "sms" -> "الرسائل القصيرة"; "camera" -> "الكاميرا"; else -> "الميكروفون" }
            listOf(Way(details(c), "دوس على «الأذونات»، وبعدين «$g»، واختار «السماح».", SetupArt.Scene.Perms(g)),
                last("التطبيقات")) }
    }
    // «تم منع التطبيق من الوصول»: ⋮ ← «السماح بالإعدادات المقيّدة»
    fun unblock(c: Context): List<Way> = listOf(
        Way(details(c), "دوس ⋮ فوق ← «السماح بالإعدادات المقيّدة» ← أكّد بالبصمة أو الرقم السري، وارجع.", SetupArt.Scene.Restricted),
        Way(Intent(Settings.ACTION_MANAGE_APPLICATIONS_SETTINGS), "افتح «$APP» من القايمة، دوس ⋮ فوق، وبعدين «السماح بالإعدادات المقيّدة»، وارجع.", SetupArt.Scene.Restricted),
        Way(Intent(Settings.ACTION_SETTINGS), "افتح «التطبيقات»، وبعدين «$APP»، دوس ⋮ فوق، وبعدين «السماح بالإعدادات المقيّدة»، وارجع.", SetupArt.Scene.Restricted))

    // يفتح أول صفحة تشتغل من أول from. بيرجّع رقمها، أو -1 لو ولا واحدة فتحت. مابيقفلش التطبيق أبدًا.
    fun open(a: Activity, ways: List<Way>, from: Int): Int {
        for (i in from.coerceAtLeast(0) until ways.size) if (runCatching { a.startActivity(ways[i].intent) }.isSuccess) return i
        return -1
    }
}
