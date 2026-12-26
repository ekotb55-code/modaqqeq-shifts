package com.modaqqeq.owners

import android.app.Activity
import android.app.AlertDialog
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.provider.Settings
import android.view.Gravity
import android.widget.LinearLayout
import android.widget.ProgressBar
import android.widget.TextView
import android.widget.Toast
import org.json.JSONObject
import java.io.File
import java.net.HttpURLConnection
import java.net.URL

// التحديث من جوه التطبيق: كل بناء على GitHub بيرفع مع الـAPK ملف صغير فيه رقم النسخة (owners-version.json).
// التطبيق بيبص عليه لما يتفتح، ولو فيه نسخة أحدث يطلّع «فيه تحديث جديد» → ينزّل الملف → يفتح شاشة التثبيت بتاعة أندرويد.
object Updater {
    private const val BASE = "https://github.com/ekotb55-code/modaqqeq-shifts/releases/download/owners-latest/"
    private const val INFO = BASE + "owners-version.json"
    private const val APK = BASE + "modaqqeq-owners.apk"
    private const val EVERY = 30 * 60_000L          // بيدوّر كل نص ساعة على الأكتر
    private const val LATER = 6 * 60 * 60_000L      // «بعدين» = يسأل تاني بعد ٦ ساعات

    private fun prefs(c: Context) = c.getSharedPreferences("update", Context.MODE_PRIVATE)
    private fun file(c: Context) = File(File(c.cacheDir, "share").apply { mkdirs() }, "update.apk")

    @Suppress("DEPRECATION")
    fun current(c: Context): Long = c.packageManager.getPackageInfo(c.packageName, 0).let { if (Build.VERSION.SDK_INT >= 28) it.longVersionCode else it.versionCode.toLong() }

    // آخر نسخة معروفة على GitHub (من آخر مرة دوّرنا)
    fun latest(c: Context) = prefs(c).getLong("code", 0)
    fun latestName(c: Context) = prefs(c).getString("name", "").orEmpty()
    fun available(c: Context) = latest(c) > current(c)
    // الحاجات اللي في النسخة الجديدة (assets/news.json بتاعها)
    fun newsJson(c: Context) = prefs(c).getString("news", "").orEmpty()

    private fun fetch(c: Context) = runCatching {
        val j = JSONObject(Net.get(INFO))
        prefs(c).edit().putLong("code", j.optLong("code")).putString("name", j.optString("name")).putString("news", j.optJSONArray("news")?.toString().orEmpty()).putLong("at", System.currentTimeMillis()).apply()
    }.isSuccess
    // من الخلفية: من غير أي شاشة
    fun refresh(c: Context, every: Long) { if (System.currentTimeMillis() - prefs(c).getLong("at", 0) > every) fetch(c) }

    private var checkingAt = 0L                     // وقت بداية آخر «بيدوّر» · لو علّق أكتر من دقيقة بنبدأ من جديد
    private var dlg: AlertDialog? = null
    private var loading = false
    @Volatile private var gen = 0                   // كل تحميل ليه رقم · تحميل جديد بيوقف اللي قبله
    // الرسالة ظاهرة فعلًا دلوقتي؟ (كانت متسجلة «مفتوحة» وهي اتقفلت مع الشاشة، فالزرار مكانش بيعمل حاجة)
    private fun showing() = runCatching { dlg?.isShowing == true && dlg?.window?.decorView?.isAttachedToWindow == true }.getOrDefault(false)
    private fun close() { runCatching { dlg?.dismiss() }; dlg = null }

    // زرار «حدّث دلوقتي» الكبير: ينزّل على طول من غير أسئلة
    fun start(a: Activity) {
        if (loading && showing()) return
        close(); download(a)
    }
    // المتصفح ينزّله لو التحميل من جوه التطبيق منفعش
    fun browser(a: Activity) { runCatching { a.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(APK))) }.onFailure { toast(a, "مفيش متصفح على الموبايل") } }

    // بيتنادى في onResume: يدوّر في الخلفية (لو عدّى نص ساعة)، ويكمّل تثبيت كان مستني إذن «مصادر غير معروفة»
    fun onResume(a: Activity) {
        val p = prefs(a)
        if (p.getBoolean("pending", false) && canInstall(a)) { p.edit().putBoolean("pending", false).apply(); if (file(a).exists()) { install(a); return } }
        if (System.currentTimeMillis() - p.getLong("at", 0) > EVERY) check(a, false)
        // اتسطّبت النسخة الجديدة؟ امسح الملف القديم
        if (!available(a) && file(a).exists()) file(a).delete()
    }

    // manual = من زرار «دوّر على تحديث»: يقول النتيجة حتى لو مفيش جديد
    fun check(a: Activity, manual: Boolean) {
        if (System.currentTimeMillis() - checkingAt < 60_000) { if (manual) toast(a, "بيدوّر · استنى ثواني…"); return }
        checkingAt = System.currentTimeMillis()
        if (manual) toast(a, "بيدوّر على تحديث…")
        Thread {
            val ok = fetch(a)
            a.runOnUiThread {
                checkingAt = 0L
                if (a.isFinishing) return@runOnUiThread
                when {
                    !ok -> if (manual) toast(a, "مقدرناش نوصل · اتأكد من النت وجرّب تاني")
                    available(a) -> if (manual) start(a) else prompt(a)
                    manual -> toast(a, "✓ عندك آخر نسخة")
                }
            }
        }.start()
    }

    // بيتنادى بعد كل رسم للشاشة (بعد القفل): يطلّع الرسالة لو فيه جديد ومش قال «بعدين» من قريب
    fun prompt(a: Activity) {
        if (showing() || loading || !available(a) || a.isFinishing) return
        val p = prefs(a)
        if (p.getLong("laterCode", 0) == latest(a) && System.currentTimeMillis() < p.getLong("laterUntil", 0)) return
        ask(a)
    }

    private fun ask(a: Activity) {
        if (showing()) return
        val name = latestName(a).ifBlank { latest(a).toString() }
        val news = News.comingText(a)
        dlg = AlertDialog.Builder(a).setTitle("🎉 تحديث جديد نزل")
            .setMessage((if (news.isBlank()) "" else "هيزيد عندك:\n$news\n\n") + "نسخة $name جاهزة.\nالتحديث بياخد دقيقة، وبياناتك والدخول بيفضلوا زي ما هم.")
            .setPositiveButton("حدّث دلوقتي") { _, _ -> dlg = null; download(a) }
            .setNegativeButton("بعدين") { _, _ -> prefs(a).edit().putLong("laterCode", latest(a)).putLong("laterUntil", System.currentTimeMillis() + LATER).apply() }
            .setCancelable(true).show()
    }

    private fun download(a: Activity) {
        val bar = ProgressBar(a, null, android.R.attr.progressBarStyleHorizontal).apply { max = 100; isIndeterminate = true }
        val pct = TextView(a).apply { text = "بيبدأ التحميل…"; gravity = Gravity.CENTER; setPadding(0, 24, 0, 0) }
        val box = LinearLayout(a).apply { orientation = LinearLayout.VERTICAL; setPadding(56, 32, 56, 8); addView(bar); addView(pct) }
        var stop = false
        val d = AlertDialog.Builder(a).setTitle("📥 بينزّل التحديث").setView(box).setCancelable(false)
            .setNegativeButton("إلغاء") { _, _ -> stop = true }.show()
        dlg = d; loading = true; val my = ++gen
        Thread {
            val out = file(a)
            val err = runCatching {
                val tmp = File(out.parentFile, "update$my.part")
                var url = APK
                var c: HttpURLConnection
                var hops = 0
                while (true) {
                    c = URL(url).openConnection() as HttpURLConnection
                    c.instanceFollowRedirects = false; c.connectTimeout = 20_000; c.readTimeout = 60_000
                    val code = c.responseCode
                    if (code in 300..399 && hops++ < 6) { url = c.getHeaderField("Location"); c.disconnect(); continue }
                    if (code >= 400) throw Exception("HTTP $code")
                    break
                }
                val total = c.contentLengthLong
                c.inputStream.use { i -> tmp.outputStream().use { o ->
                    val buf = ByteArray(64 * 1024); var got = 0L; var last = -1
                    while (true) {
                        if (stop || my != gen) throw InterruptedException()
                        val n = i.read(buf); if (n < 0) break
                        o.write(buf, 0, n); got += n
                        val p = if (total > 0) (got * 100 / total).toInt() else -1
                        if (p != last) { last = p; a.runOnUiThread { if (p >= 0) { bar.isIndeterminate = false; bar.progress = p; pct.text = "$p%" } } }
                    }
                } }
                c.disconnect()
                // اتأكد إنه فعلًا تطبيقنا ونسخة أحدث قبل ما نفتح التثبيت
                @Suppress("DEPRECATION")
                val info = a.packageManager.getPackageArchiveInfo(tmp.path, 0) ?: throw Exception("الملف مش سليم")
                @Suppress("DEPRECATION")
                val v = if (Build.VERSION.SDK_INT >= 28) info.longVersionCode else info.versionCode.toLong()
                if (info.packageName != a.packageName) throw Exception("الملف مش سليم")
                if (v <= current(a)) throw Exception("عندك آخر نسخة")
                if (my != gen) throw InterruptedException()
                out.delete(); tmp.renameTo(out)
            }.exceptionOrNull()
            a.runOnUiThread {
                runCatching { d.dismiss() }
                if (my != gen) return@runOnUiThread
                loading = false; if (dlg === d) dlg = null
                when {
                    stop -> {}
                    err != null -> if (!a.isFinishing) runCatching {
                        dlg = AlertDialog.Builder(a).setTitle("التحديث منزلش")
                            .setMessage((err.message?.takeIf { it.any { ch -> ch in 'ء'..'ي' } } ?: "النت قطع في النص") + "\nجرّب تاني، أو نزّله من المتصفح وافتح الملف بعد ما يخلص.")
                            .setPositiveButton("جرّب تاني") { _, _ -> dlg = null; download(a) }.setNegativeButton("نزّله من المتصفح") { _, _ -> browser(a) }.show()
                    }
                    else -> install(a)
                }
            }
        }.start()
    }

    private fun canInstall(c: Context) = Build.VERSION.SDK_INT < 26 || c.packageManager.canRequestPackageInstalls()

    private fun install(a: Activity) {
        if (!canInstall(a)) {
            // أول مرة بس: أندرويد لازم يسمح للتطبيق إنه يسطّب تحديثاته
            AlertDialog.Builder(a).setTitle("خطوة واحدة أول مرة")
                .setMessage("علشان التطبيق يقدر يسطّب التحديث، فعّل «السماح من هذا المصدر» في الشاشة اللي هتفتح، وبعدين ارجع بزرار الرجوع.")
                .setPositiveButton("تمام") { _, _ ->
                    prefs(a).edit().putBoolean("pending", true).apply()
                    runCatching { a.startActivity(Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:" + a.packageName))) }
                        .onFailure { toast(a, "افتح الإعدادات ← التطبيقات ← مدقق Owners ← تثبيت تطبيقات غير معروفة") }
                }.setNegativeButton("لأ", null).show()
            return
        }
        val uri = androidx.core.content.FileProvider.getUriForFile(a, a.packageName + ".share", file(a))
        val i = Intent(Intent.ACTION_VIEW).setDataAndType(uri, "application/vnd.android.package-archive")
            .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_ACTIVITY_NEW_TASK)
        runCatching { a.startActivity(i) }.onFailure { toast(a, "مقدرناش نفتح التثبيت · جرّب تاني") }
    }

    private fun toast(c: Context, t: String) = Toast.makeText(c, t, Toast.LENGTH_LONG).show()
}
