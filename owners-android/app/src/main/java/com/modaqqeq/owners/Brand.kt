package com.modaqqeq.owners

import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.os.Build

// كل شركة ليها قفل خاص بيها بيوقّف التطبيقات في الخلفية، غير «توفير البطارية» بتاع أندرويد.
// أندرويد مابيقولش الإعداد ده مفتوح ولا لأ، فصاحب الموبايل هو اللي بيأكد إنه عمله.
object Brand {
    private class B(val name: String, val re: Regex, val title: String, val say: String, val path: String, val pages: List<Pair<String, String>>)

    private const val APP = "مدقق Owners"
    private const val AUTO = "التشغيل التلقائي"
    private val all by lazy { listOf(
        B("سامسونج", Regex("samsung"), "تطبيقات لا تدخل في وضع السكون",
            "دوس «حدود الاستخدام في الخلفية»، وبعدين «تطبيقات لا تدخل في وضع السكون أبدًا»، دوس ＋، وضيف «$APP».",
            "افتح الإعدادات ← «البطارية» ← «حدود الاستخدام في الخلفية» ← «تطبيقات لا تدخل في وضع السكون أبدًا»، وضيف «$APP».",
            listOf("com.samsung.android.lool" to "com.samsung.android.sm.battery.ui.BatteryActivity", "com.samsung.android.lool" to "com.samsung.android.sm.ui.battery.BatteryActivity")),
        B("شاومي", Regex("xiaomi|redmi|poco"), AUTO, "دوّر على «$APP» في القايمة، وفعّل المفتاح اللي جنبه.",
            "افتح الإعدادات ← «التطبيقات» ← «الأذونات» ← «$AUTO»، وفعّل «$APP».",
            listOf("com.miui.securitycenter" to "com.miui.permcenter.autostart.AutoStartManagementActivity")),
        B("ريلمي", Regex("realme"), AUTO, "دوّر على «$APP» في القايمة، وفعّل المفتاح اللي جنبه.",
            "افتح الإعدادات ← «التطبيقات» ← «$AUTO»، وفعّل «$APP».", OPPO),
        B("أوبو", Regex("oppo"), AUTO, "دوّر على «$APP» في القايمة، وفعّل المفتاح اللي جنبه.",
            "افتح الإعدادات ← «التطبيقات» ← «$AUTO»، وفعّل «$APP».", OPPO),
        B("ون بلس", Regex("oneplus"), AUTO, "دوّر على «$APP» في القايمة، وفعّل المفتاح اللي جنبه.",
            "افتح الإعدادات ← «التطبيقات» ← «$AUTO»، وفعّل «$APP».", listOf("com.oneplus.security" to "com.oneplus.security.chainlaunch.view.ChainLaunchAppListActivity") + OPPO),
        B("فيفو", Regex("vivo|iqoo"), AUTO, "دوّر على «$APP» في القايمة، وفعّل المفتاح اللي جنبه.",
            "افتح الإعدادات ← «التطبيقات» ← «الأذونات» ← «$AUTO»، وفعّل «$APP».",
            listOf("com.vivo.permissionmanager" to "com.vivo.permissionmanager.activity.BgStartUpManagerActivity", "com.iqoo.secure" to "com.iqoo.secure.ui.phoneoptimize.BgStartUpManager")),
        B("هونر", Regex("honor"), "تشغيل التطبيقات", "دوّر على «$APP»، اقفل «الإدارة التلقائية»، وسيب التلات مفاتيح اللي يظهروا مفتوحين.",
            "افتح الإعدادات ← «البطارية» ← «تشغيل التطبيقات» ← «$APP»، اقفل «الإدارة التلقائية»، وسيب التلات مفاتيح مفتوحين.",
            listOf("com.hihonor.systemmanager" to "com.hihonor.systemmanager.startupmgr.ui.StartupNormalAppListActivity") + HUAWEI),
        B("هواوي", Regex("huawei"), "تشغيل التطبيقات", "دوّر على «$APP»، اقفل «الإدارة التلقائية»، وسيب التلات مفاتيح اللي يظهروا مفتوحين.",
            "افتح الإعدادات ← «البطارية» ← «تشغيل التطبيقات» ← «$APP»، اقفل «الإدارة التلقائية»، وسيب التلات مفاتيح مفتوحين.", HUAWEI),
        B("إنفينكس وتكنو", Regex("infinix|tecno|itel|transsion"), AUTO, "دوّر على «$APP» في القايمة، وفعّل المفتاح اللي جنبه.",
            "افتح تطبيق «Phone Master» ← «$AUTO»، وفعّل «$APP».", listOf("com.transsion.phonemaster" to "com.cyin.himgr.autostart.AutoStartActivity")),
    ) }
    private val OPPO get() = listOf("com.coloros.safecenter" to "com.coloros.safecenter.permission.startup.StartupAppListActivity",
        "com.coloros.safecenter" to "com.coloros.safecenter.startupapp.StartupAppListActivity", "com.oppo.safe" to "com.oppo.safe.permission.startup.StartupAppListActivity")
    private val HUAWEI get() = listOf("com.huawei.systemmanager" to "com.huawei.systemmanager.startupmgr.ui.StartupNormalAppListActivity",
        "com.huawei.systemmanager" to "com.huawei.systemmanager.appcontrol.activity.StartupAppControlActivity", "com.huawei.systemmanager" to "com.huawei.systemmanager.optimize.process.ProtectActivity")

    private val mine: B? by lazy { val b = "${Build.BRAND} ${Build.MANUFACTURER}".lowercase(); all.firstOrNull { it.re.containsMatchIn(b) } }
    fun name() = mine?.name
    private fun prefs(c: Context) = c.getSharedPreferences("setup", Context.MODE_PRIVATE)
    fun done(c: Context) = prefs(c).getBoolean("brandDone", false)
    fun setDone(c: Context) = prefs(c).edit().putBoolean("brandDone", true).apply()

    // صفحة الشركة الأول، ولو مافتحتش: صفحة التطبيق أو الإعدادات ومعاها الطريق بالكلام
    fun ways(details: Intent, settings: Intent): List<Setup.Way> {
        val b = mine ?: return emptyList()
        return b.pages.map { (p, a) -> Setup.Way(Intent().setComponent(ComponentName(p, a)), b.say, SetupArt.Scene.Pick(b.title)) } +
            Setup.Way(settings, b.path, SetupArt.Scene.Search(b.title)) +
            Setup.Way(details, "دوس على «البطارية»، واختار «غير مقيّد» أو «السماح بالنشاط في الخلفية»، وارجع.", SetupArt.Scene.AppInfo("البطارية"))
    }
}
