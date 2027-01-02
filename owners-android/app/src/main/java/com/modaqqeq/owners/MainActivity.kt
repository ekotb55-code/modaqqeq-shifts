package com.modaqqeq.owners

import android.Manifest
import android.app.Activity
import android.app.AlertDialog
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Looper
import android.os.Handler
import android.provider.Settings
import android.text.InputType
import android.view.Gravity
import android.view.View
import android.widget.Button
import android.widget.ImageView
import android.widget.CheckBox
import android.widget.EditText
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import android.widget.Toast
import com.google.zxing.integration.android.IntentIntegrator
import org.json.JSONArray
import org.json.JSONObject
import java.text.DecimalFormat
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.UUID

// One screen: what's allowed on this phone, which wallets are linked, and what was sent lately.
class MainActivity : Activity() {
    private lateinit var root: LinearLayout
    private var swipe: androidx.swiperefreshlayout.widget.SwipeRefreshLayout? = null
    // الألوان كلها من الثيم المختار (Themes.kt)
    private var T = Themes.ALL[0]
    private val INK get() = T.ink; private val BLUE get() = T.main; private val BG get() = T.bg; private val CARD get() = T.card
    private val MUTED get() = T.muted; private val FAINT get() = T.faint; private val LINE get() = T.line; private val CHIP get() = T.chip; private val SOFT get() = T.soft
    private val ON_LIGHT = Themes.ON_LIGHT; private val ON_LIGHT2 = Themes.ON_LIGHT2
    private fun col(h: String) = Themes.adapt(T, h)

    // 🔎 التكبير والتصغير (Zoom.kt): بيتطبّق على الشاشة كلها وهي بتتفتح
    private var zoomNow = 100
    override fun attachBaseContext(base: Context) {
        super.attachBaseContext(base)
        zoomNow = Zoom.get(base)
        Zoom.config(base)?.let { applyOverrideConfiguration(it) }
    }
    private fun rezoom() { carry = if (unlocked) page else null; recreate() }
    private fun zoomCard() = card().apply {
        orientation = LinearLayout.HORIZONTAL; layoutDirection = View.LAYOUT_DIRECTION_RTL; gravity = Gravity.CENTER_VERTICAL
        addView(LinearLayout(this@MainActivity).apply { orientation = LinearLayout.VERTICAL; layoutParams = LinearLayout.LayoutParams(0, -2, 1f)
            addView(text("🔎 حجم الشاشة", 16f, INK, true)); addView(text("بيكبّر ويصغّر التطبيق وفهيم أفندي", 12f, MUTED)) })
        fun step(t: String, say: String, by: Int) = button(t, false) { Zoom.set(this@MainActivity, zoomNow + by); if (Zoom.get(this@MainActivity) != zoomNow) rezoom() }.apply {
            textSize = 20f; contentDescription = say; isEnabled = zoomNow + by in Zoom.MIN..Zoom.MAX; alpha = if (isEnabled) 1f else 0.4f
            minWidth = 0; minimumWidth = 0; setPadding(0, 0, 0, 0); layoutParams = LinearLayout.LayoutParams(dp(48), dp(48)) }
        addView(step("−", "صغّر", -5))
        addView(text("$zoomNow%", 15f, INK, true).apply { gravity = Gravity.CENTER; layoutParams = LinearLayout.LayoutParams(dp(56), -2) })
        addView(step("+", "كبّر", 5))
    }
    companion object {
        // الصفحة اللي كان واقف عليها وهو بيغيّر الحجم (والقفل مفتوح)، علشان مايطلبش الرقم السري تاني
        private var carry: String? = null
        private const val SETUP_REQ = 41
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        carry?.let { unlocked = true; page = it }; carry = null
        Popup.channel(this)
        root = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL; layoutDirection = View.LAYOUT_DIRECTION_RTL; setPadding(dp(16), dp(6), dp(16), dp(32)) }
        bar = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL; layoutDirection = View.LAYOUT_DIRECTION_RTL }
        // اسحب لتحت علشان تحدّث
        swipe = androidx.swiperefreshlayout.widget.SwipeRefreshLayout(this).apply {
            setColorSchemeColors(col(BLUE), col("#C2549A"), col("#1B7F3B"))
            addView(ScrollView(this@MainActivity).apply { addView(root) })
            setOnRefreshListener {
                when {
                    Account.mode(this@MainActivity) != "user" -> bg({ Account.sync(this@MainActivity) }) { render() }
                    page == "transfers" -> refreshTransfers(true)
                    page == "purchases" -> refreshPurchases(true)
                    page == "purchase" -> { purDetail = null; render() }
                    page == "loads" || page == "load" -> refreshLoads(true)
                    page == "history" -> refreshHistory(true)
                    page == "reviews" -> { repList = null; swipe?.isRefreshing = false; render() }
                    page == "mine" -> refreshMine(true)
                    page == "abo" -> refreshAbo(true)
                    page == "charts" -> refreshCharts(true)
                    page == "fin" -> refreshFin(true)
                    page == "removed" -> refreshRemoved(true)
                    page == "expenses" -> refreshExp(true)
                    else -> refreshHome(true)
                }
            }
        }
        frame = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL; addView(bar, LinearLayout.LayoutParams(-1, -2)); addView(swipe, LinearLayout.LayoutParams(-1, 0, 1f)) }
        setContentView(frame)
        if (page == "home") suRestore()
        openFrom(intent)
    }
    // الشباك العايم أو إشعار فاتورة المشتريات: يفتح الفاتورة (أو صفحة المشتريات)، بعد القفل لو التطبيق مقفول
    override fun onNewIntent(i: Intent) { super.onNewIntent(i); openFrom(i); render() }
    private fun openFrom(i: Intent?) {
        // إشعار «مصروف جديد»: يفتح الوردية (بعد القفل لو التطبيق مقفول)
        i?.getStringExtra("openShift")?.let { sid ->
            val shopId = i.getStringExtra("openShop").orEmpty()
            i.removeExtra("openShift"); i.removeExtra("openShop")
            if (Account.mode(this) != "user" || sid.isBlank()) return
            val name = objs(j(Home.cached(this), "shops")).firstOrNull { it.optString("id") == shopId }?.optString("name").orEmpty()
            shiftSel = JSONObject().put("id", sid).put("shopId", shopId).put("_shop", name); shiftFull = null; shiftErr = null; shiftBack = "home"; page = "shift"
            return
        }
        // إشعار «عملية على حسابك في محل»
        if (i?.getBooleanExtra("openMine", false) == true) {
            i.removeExtra("openMine")
            if (Account.mode(this) != "user") return
            page = "mine"; refreshMine(false); return
        }
        // شباك/إشعار «الكاشير حذف صنف من فاتورة»: صفحة المحذوفات على النهارده
        if (i?.getBooleanExtra("openRemoved", false) == true) {
            i.removeExtra("openRemoved")
            if (Account.mode(this) != "user") return
            Removed.setRange(this, "t"); page = "removed"; refreshRemoved(false); return
        }
        // إشعار «طلب تحميل/تفريغ اتعتمد»
        i?.getStringExtra("openLoad")?.let { lid ->
            i.removeExtra("openLoad")
            if (Account.mode(this) != "user") return
            if (lid == "*") page = "loads" else { luId = lid; page = "load" }
            refreshLoads(false); return
        }
        val id = i?.getStringExtra("openPurchase") ?: return
        i.removeExtra("openPurchase")
        if (Account.mode(this) != "user") return
        if (id == "*") { page = "purchases"; refreshPurchases(false) }
        else { purId = id; purDetail = null; purDetailErr = null; page = "purchase" }
    }
    private lateinit var bar: LinearLayout
    private lateinit var frame: LinearLayout

    // القفل: كل مرة التطبيق يتفتح من الأول، أو بعد دقيقتين في الخلفية
    private var unlocked = false
    private var stoppedAt = 0L
    override fun onStop() { super.onStop(); stoppedAt = System.currentTimeMillis() }

    override fun onPause() { super.onPause(); Asst.changed = null }

    override fun onResume() {
        super.onResume()
        if (stoppedAt > 0 && System.currentTimeMillis() - maxOf(stoppedAt, AsstActivity.lastSeen) > 2 * 60_000) { unlocked = false; bioAsked = false }
        if (zoomNow != Zoom.get(this)) { rezoom(); return }   // اتغيّر من جوه المساعد
        suReturn()
        render()
        bg({ SendWorker.kick(this); null }) {}   // رسايل متأخرة لسه متبعتتش؟
        // المحافظ بتتحدّث لوحدها كل ما التطبيق يتفتح (لو عدّى عشر دقايق)
        if (Account.mode(this).isNotEmpty() && System.currentTimeMillis() - Account.lastSync(this) > 10 * 60_000) bg({ Account.sync(this) }) { render() }
        // أرقام الصفحة الرئيسية: لو آخر تحديث أقدم من دقيقتين
        if (Account.mode(this) == "user" && System.currentTimeMillis() - (Home.cached(this)?.optLong("at") ?: 0) > 2 * 60_000) refreshHome(false)
        if (Account.mode(this) == "user" && page == "transfers" && System.currentTimeMillis() - (Transfers.cached(this)?.optLong("at") ?: 0) > 60_000) refreshTransfers(false)
        if (Asst.stale(this)) { val was = Asst.on(this); bg({ Asst.check(this) }) { if (Asst.on(this) != was) render() } }
        Asst.changed = { runOnUiThread { if (page == "home" || page == "asst_guide") render() } }
        Updater.onResume(this)
    }

    // ── 🤖 مساعد مدقق (للي مدقق فعّله له) ──
    private fun openAsst(q: String? = null) = AsstActivity.open(this, q)

    private fun fill(c: LinearLayout, title: String, sub: String, btn: String, go: () -> Unit) = c.apply {
        addView(text(title, 20f, "#FFFFFF", true)); addView(text(sub, 14f, "#F2FFFFFF").apply { setPadding(0, dp(4), 0, 0) })
        if (btn.isNotEmpty()) addView(Button(this@MainActivity).apply {
            text = btn; isAllCaps = false; textSize = 16f; stateListAnimator = null; setTypeface(typeface, Typeface.BOLD); setTextColor(Color.parseColor("#0E2A47"))
            background = GradientDrawable().apply { cornerRadius = dp(99).toFloat(); setColor(Color.WHITE) }
            layoutParams = LinearLayout.LayoutParams(-1, dp(52)).apply { topMargin = dp(12) }; setOnClickListener { go() }
        })
    }
    private fun banner(a: String, b: String) = card().apply {
        layoutDirection = View.LAYOUT_DIRECTION_RTL; setPadding(dp(18), dp(16), dp(18), dp(16))
        background = GradientDrawable(GradientDrawable.Orientation.RIGHT_LEFT, intArrayOf(Color.parseColor(a), Color.parseColor(b))).apply { cornerRadius = dp(24).toFloat() }
    }

    // كارت الرئيسية: لحد ما يشوف الشرح أو يقول «مش دلوقتي»
    private fun asstIntro() = fill(banner("#0E2A47", "#1769C4"), if (Asst.on(this)) "👓 فهيم أفندي بيرد على أسئلتك" else "👓 تعرف «فهيم أفندي»؟", "اسأله بصوتك أو بالكتابة: مين عنده عجز؟ محلي باع كام امبارح؟ ويرد عليك بالأرقام.", "وريني إزاي") { go("asst_guide") }.apply {
        addView(text("مش دلوقتي", 14f, "#FFFFFF", true).apply { gravity = Gravity.CENTER; setPadding(0, dp(14), 0, dp(6)); setOnClickListener { Asst.introDone(this@MainActivity); render() } })
    }

    // ── 🤖 إزاي تسأل المساعد ──
    private fun asstGuide() {
        val on = Asst.on(this); Asst.introDone(this)
        if (!on && Asst.stale(this)) bg({ Asst.check(this) }) { if (Asst.on(this)) render() }
        root.addView(fill(banner("#0E2A47", "#1769C4"), "👓 اسأل عن محلك زي ما بتكلم حد", "فهيم أفندي مساعد ذكاء اصطناعي من مدقق، بيدوّر في أرقام محلاتك ويرد عليك بالكلام. بيقرا بس، ومابيغيّرش حاجة في محلك.",
            if (on) "افتح فهيم أفندي" else "") { openAsst() })
        if (!on) root.addView(card().apply {
            background = round("#FFF4E0", 24)
            addView(text("لسه مش متفعّل على أكونتك", 16f, "#8A5A00", true))
            addView(text("كلم إدارة مدقق تفعّله وتشحن لك رصيد. أول ما يتفعّل هتلاقي كارت «فهيم أفندي» في الرئيسية.", 14f, "#8A5A00").apply { setPadding(0, dp(4), 0, 0) })
        })
        section("إزاي تسأل")
        root.addView(card().apply {
            listOf("افتح «فهيم أفندي» من الرئيسية" to "بيدخل بأكونتك على طول، من غير باسورد.",
                "اكتب سؤالك، أو دوس المايك واتكلم" to "اتكلم عادي زي ما بتكلم حد، وبعدين دوس «اسأل».",
                "كمّل على نفس الكلام" to "قول «طب وأول امبارح؟» وهو فاكر إنت بتسأل عن إيه.").forEachIndexed { i, (t, d) ->
                addView(LinearLayout(this@MainActivity).apply { orientation = LinearLayout.HORIZONTAL; layoutDirection = View.LAYOUT_DIRECTION_RTL; setPadding(0, dp(if (i == 0) 0 else 14), 0, 0)
                    addView(TextView(this@MainActivity).apply { text = "${i + 1}"; textSize = 15f; gravity = Gravity.CENTER; setTypeface(typeface, Typeface.BOLD); setTextColor(Color.WHITE); background = round(BLUE, 99)
                        layoutParams = LinearLayout.LayoutParams(dp(32), dp(32)).apply { marginEnd = dp(12) } })
                    addView(LinearLayout(this@MainActivity).apply { orientation = LinearLayout.VERTICAL; layoutParams = LinearLayout.LayoutParams(0, -2, 1f)
                        addView(text(t, 15f, INK, true)); addView(text(d, 13f, MUTED)) })
                })
            }
        })
        val shop = objs(j(Home.cached(this), "shops")).firstOrNull()?.optString("name").orEmpty()
        val at = if (shop.isBlank()) "المحل" else "محل $shop"
        section("السؤال الواضح رده أحسن")
        root.addView(card().apply {
            addView(text("قول اسم المحل والمدة", 15f, INK, true))
            addView(text("✗ المبيعات كام؟", 14.5f, "#B3261E").apply { setPadding(0, dp(8), 0, 0) })
            addView(text("✓ مبيعات $at امبارح كام؟", 14.5f, "#1B7F3B", true).apply { setPadding(0, dp(4), 0, 0) })
        })
        fun examples(t: String, l: List<String>) {
            section(t)
            l.forEach { q -> root.addView(LinearLayout(this).apply {
                orientation = LinearLayout.HORIZONTAL; layoutDirection = View.LAYOUT_DIRECTION_RTL; gravity = Gravity.CENTER_VERTICAL; setPadding(dp(16), dp(14), dp(16), dp(14)); background = round(CARD, 20)
                layoutParams = LinearLayout.LayoutParams(-1, -2).apply { topMargin = dp(8) }
                addView(text(q, 15f, INK).apply { layoutParams = LinearLayout.LayoutParams(0, -2, 1f) })
                if (on) { addView(text("جرّبه", 13.5f, BLUE, true).apply { setPadding(0, 0, dp(12), 0) }); setOnClickListener { openAsst(q) } }
            }) }
        }
        if (on) root.addView(text("دوس على أي سؤال من دول يتكتب لك عند فهيم أفندي، وإنت دوس «اسأل».", 13.5f, MUTED).apply { setPadding(dp(6), dp(18), dp(6), 0) })
        examples("عن الورديات والكاشيرية", listOf("هات ورديات امبارح لكل محلاتي، والعجز والزيادة في كل وردية", "مين الكاشيرية اللي عندهم عجز آخر 7 أيام؟ رتبهم من الأكبر", "مصروفات الورديات آخر 7 أيام"))
        examples("عن البيع والأرباح (لو سيستم البيع بتاع محلك مربوط بمدقق)", listOf("مبيعات امبارح ل$at", "مجمل الربح ل$at من أول الشهر للنهارده", "ليه الموقف المالي ل$at اتغير عن امبارح؟"))
        section("قبل ما تبدأ")
        root.addView(card().apply {
            listOf("💬 بيرد بالكلام. لو عايز ملف قوله «ابعتهالي إكسل».", "💳 كل سؤال بيتخصم من رصيدك، والرصيد ظاهر فوق في المحادثة.", "🕘 أسئلتك القديمة في زرار «السجل».", "🔍 ممكن يغلط. راجع أي رقم مهم من السيستم قبل ما تعتمد عليه.")
                .forEachIndexed { i, t -> addView(text(t, 14f, INK).apply { setPadding(0, dp(if (i == 0) 0 else 10), 0, 0) }) }
        })
    }

    // ── 🎁 إيه الجديد: لوحدها بعد التحديث (اللي زاد بس)، ومن ☰ (كله) ──
    private var newsFresh: List<News.Release> = emptyList()
    private fun newsPage() {
        val hot = newsFresh.isNotEmpty()
        val ver = packageManager.getPackageInfo(packageName, 0).versionName
        root.addView(if (hot) fill(banner("#0F7B4F", "#1B9C67"), "🎉 التطبيق اتحدّث", "إنت دلوقتي على نسخة $ver. دي الحاجات اللي زادت:", "") {} else text("إنت على نسخة $ver", 13.5f, MUTED).apply { setPadding(dp(6), dp(14), dp(6), 0) })
        (if (hot) newsFresh else News.all(this)).flatMap { it.items }.forEach { n ->
            root.addView(card().apply {
                orientation = LinearLayout.HORIZONTAL; layoutDirection = View.LAYOUT_DIRECTION_RTL
                addView(TextView(this@MainActivity).apply { text = n.icon; textSize = 22f; gravity = Gravity.CENTER; background = round(CHIP, 16); layoutParams = LinearLayout.LayoutParams(dp(48), dp(48)).apply { marginEnd = dp(12) } })
                addView(LinearLayout(this@MainActivity).apply { orientation = LinearLayout.VERTICAL; layoutParams = LinearLayout.LayoutParams(0, -2, 1f)
                    addView(text(n.title, 16f, INK, true)); addView(text(n.text, 14f, MUTED).apply { setPadding(0, dp(2), 0, 0) })
                    if (n.go in SUB_TITLE) addView(button(n.btn.ifBlank { "افتح" }, false) { go(n.go) }.apply { minHeight = 0; minimumHeight = 0; layoutParams = LinearLayout.LayoutParams(-2, dp(46)).apply { topMargin = dp(10) }; setPadding(dp(22), 0, dp(22), 0) }) })
            })
        }
        root.addView(button(if (hot) "تمام، يلا" else "رجوع للرئيسية", hot) { go("home") }.apply { textSize = 16f; layoutParams = LinearLayout.LayoutParams(-1, dp(56)).apply { topMargin = dp(16) } })
    }

    private var loadingHome = false
    private var homeErr: String? = null
    private fun refreshHome(say: Boolean) {
        if (loadingHome) return
        loadingHome = true; render()
        bg({ Home.load(this).also { if ("purchases" in Home.cards(this)) runCatching { Purchases.load(this) }; if ("loads" in Home.cards(this)) runCatching { Loads.load(this) }; if ("mine" in Home.cards(this)) runCatching { if (MyAccounts.shopsCached(this) == null) MyAccounts.loadShops(this); if (MyAccounts.hasAny(this)) MyAccounts.load(this) }; if ("abo" in Home.cards(this)) runCatching { AboReport.load(this) }; if ("fin" in Home.cards(this)) runCatching { val sid = finShopId(); if (sid.isNotEmpty() && FinPos.latest(this, sid) == null) FinPos.load(this, sid, FinPos.lastDay(), false) }; if ("removed" in Home.cards(this)) runCatching { Removed.loadToday(this) } } }) { e -> loadingHome = false; homeErr = e; if (say && e == null) toast("اتحدّثت ✓"); render() }
    }

    private fun bg(work: () -> String?, done: (String?) -> Unit) {
        Thread { val r = runCatching { work() }.getOrElse { "حصلت مشكلة · جرّب تاني" }; runOnUiThread { done(r) } }.start()
    }
    private fun toast(t: String) = Toast.makeText(this, t, Toast.LENGTH_LONG).show()

    private fun dp(v: Int) = (v * resources.displayMetrics.density).toInt()
    private fun text(t: String, size: Float = 15f, color: String = INK, bold: Boolean = false) = TextView(this).apply {
        text = t; textSize = size; setTextColor(col(color)); if (bold) setTypeface(typeface, Typeface.BOLD)
        textDirection = View.TEXT_DIRECTION_RTL; gravity = Gravity.START; setLineSpacing(0f, 1.15f)
    }
    private fun card() = LinearLayout(this).apply {
        orientation = LinearLayout.VERTICAL; setPadding(dp(16), dp(14), dp(16), dp(14))
        background = GradientDrawable().apply { cornerRadius = dp(24).toFloat(); setColor(col(CARD)) }
        layoutParams = LinearLayout.LayoutParams(-1, -2).apply { topMargin = dp(12) }
    }
    private fun button(t: String, primary: Boolean = true, onClick: () -> Unit) = Button(this).apply {
        text = t; isAllCaps = false; textSize = 14.5f; stateListAnimator = null; minHeight = dp(50); setTypeface(typeface, Typeface.BOLD)
        setTextColor(col(if (primary) "#FFFFFF" else INK))
        background = GradientDrawable().apply { cornerRadius = dp(99).toFloat(); setColor(col(if (primary) BLUE else CHIP)) }
        setOnClickListener { onClick() }
    }

    // الصفحات: الرئيسية / التحويلات، و ☰ فيها كل الإعدادات
    private var page = "home"
    private fun go(p: String) {
        if (p == "set_mine" && page != "set_mine") mineSugAsked = false   // كل مرة تفتح الربط يبدأ من الأسماء المتحفوظة
        if (p == "home" || p == "menu") newsFresh = emptyList()
        if (page == "setup" && p != "setup") { Setup.setSeen(this); suSet(null) }
        page = p; render(); (root.parent as? ScrollView)?.scrollTo(0, 0)
        root.alpha = 0.3f; root.animate().alpha(1f).setDuration(180).start()
    }
    @Deprecated("back")
    private val SUB = mapOf("menu" to "home", "purchase" to "purchases", "loads" to "home", "load" to "loads", "shift" to "shifts", "shifts" to "home", "history" to "shifts", "expenses" to "home", "diffs" to "home", "reviews" to "home", "wallets" to "home",
        "shoplink" to "home", "set_account" to "menu", "set_link" to "menu", "set_screen" to "menu", "set_users" to "menu", "mine" to "home", "set_mine" to "mine", "abo" to "home", "charts" to "home", "fin" to "home", "removed" to "home", "set_notify" to "menu", "setup" to "menu", "news" to "home", "asst_guide" to "home")
    private var shiftBack = "shifts"
    private val SUB_TITLE = mapOf("menu" to ("الإعدادات" to "اختار القسم"), "shoplink" to ("📱 ربط موبايل المحل" to "مرة واحدة · المدير أو الأونر بس"), "purchase" to ("فاتورة مشتريات" to "كل اللي متسجّل عليها"),
        "loads" to ("🚚 التحميل والتفريغ" to "طلبات المناديب وحالتها"), "load" to ("طلب تحميل / تفريغ" to "الشيت وصورة السيستم جنب بعض"),
        "shift" to ("الوردية" to "استلم كام، دلوقتي فيها كام، وكل عملياتها"), "shifts" to ("الورديات" to "النهارده والمفتوحة"), "history" to ("📜 سجل الورديات" to "كل الورديات يوم بيوم"), "expenses" to ("🧾 تقرير المصروفات" to "النهارده وامبارح وآخر 7 أيام، لكل فرع وكاشير"),
        "diffs" to ("العجز والزيادة" to "ورديات الشهر ده"), "reviews" to ("📋 تقارير التقفيل" to "تقرير كل وردية المحاسب قفلها، يوم بيوم"), "wallets" to ("رصيد المحافظ" to "رسايل كل محفظة النهارده"),
        "set_account" to ("👤 الأكونت" to "الصورة والقفل والخروج"), "set_link" to ("🔗 الربط" to "الصلاحيات والمحافظ والسجل"), "set_screen" to ("🎨 الشاشة" to "الشكل والكروت والتنبيهات"), "set_users" to ("👥 الأكونتات" to "مديرين لفروعك"),
        "mine" to ("💼 حسابي في المحلات" to "كل اللي اتسجّل على حسابك في الورديات"), "set_mine" to ("💼 اربط حسابك" to "اسمك في عملاء كل محل"),
        "abo" to ("📊 تقرير أبو سمرة اليومي" to "المبيعات والمفروض يتحصّل لكل فرع"), "charts" to ("📈 الرسوم البيانية" to "المبيعات والعجز والمصروفات بالرسم"), "fin" to ("💰 الموقف المالي" to "الصافي زاد أو قل ليه، يوم بيوم"),
        "removed" to ("🗑️ الأصناف المحذوفة" to "اللي الكاشير شاله من فواتير البيع"), "set_notify" to ("🔔 الإشعارات" to "إيه اللي يطلعلك شباك وإيه لأ"),
        "setup" to ("🛠️ تجهيز التطبيق" to "الصلاحيات اللي التطبيق محتاجها"),
        "news" to ("🎁 إيه الجديد" to "الحاجات اللي زادت في التطبيق"), "asst_guide" to ("👓 إزاي تسأل فهيم أفندي" to "شرح سريع وأسئلة جاهزة"))
    override fun onBackPressed() { if (page == "setup") { if (suNeed()?.ok == false) { suSet(null); suTop() } else setupLeave(); return }; if (Account.mode(this).isEmpty() && page == "set_link") { go("home"); return }; (if (page == "shift") shiftBack else SUB[page])?.let { go(it) } ?: if (page != "home") go("home") else super.onBackPressed() }

    // الموبايل ده محتاج صلاحيات القراية؟ لأ لو «مش بيقرا محافظ» أو مفيش ولا محفظة شغالة عليه (أونر أو مدير مش موصّل)
    private fun needsPerms() = Account.isShopPhone(this) || Store.active(this).isNotEmpty()

    // نفس خط تطبيق الورديات (Alexandria) على كل الكلام
    private val fReg by lazy { runCatching { Typeface.createFromAsset(assets, "fonts/alexandria-regular.ttf") }.getOrDefault(Typeface.DEFAULT) }
    private val fBold by lazy { runCatching { Typeface.createFromAsset(assets, "fonts/alexandria-bold.ttf") }.getOrDefault(Typeface.DEFAULT_BOLD) }
    private fun applyFont(v: View) {
        if (v is TextView) { val b = v.typeface?.isBold == true; v.typeface = if (b) fBold else fReg }
        if (v is android.view.ViewGroup) for (i in 0 until v.childCount) applyFont(v.getChildAt(i))
    }
    private fun render() {
        T = Themes.cur(this)
        // فوق خالص: ظل بلون الثيم، والساعة والإشعارات بيض وباينين
        window.statusBarColor = Color.parseColor(T.hero[0])
        @Suppress("DEPRECATION") run { window.decorView.systemUiVisibility = window.decorView.systemUiVisibility and View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR.inv() }
        frame.setBackgroundColor(Color.parseColor(T.bg)); (root.parent as? View)?.setBackgroundColor(Color.parseColor(T.bg))
        swipe?.setColorSchemeColors(Color.parseColor(T.main), Color.parseColor(T.pink), Color.parseColor(T.green))
        bar.removeAllViews()
        renderInner(); applyFont(root); applyFont(bar)
        // فيه تحديث جديد؟ (بعد ما يفتح القفل)
        if (Account.mode(this) != "user" || unlocked) Updater.prompt(this)
    }

    private fun renderInner() {
        swipe?.isRefreshing = loadingHome || loadingTr || loadingPur || loadingLu || loadingMine || loadingHist || loadingAbo || loadingCharts || loadingFin
        root.removeAllViews()
        val mode0 = Account.mode(this)
        swipe?.isEnabled = mode0 != "user" || (unlocked && Lock.has(this))
        // مش داخل: صفحة دخول كاملة · داخل ومفيش رقم سري: يختار رقم · مقفول: شاشة الأرقام
        if (mode0.isEmpty()) setupFirst()
        if (mode0.isEmpty() && page != "setup" && page != "set_link" && page != "shoplink") { loginPage(); return }
        if (page == "shoplink" && mode0 != "user") { appBar(); shopLinkPage(); return }
        if (mode0 == "user" && !Lock.has(this)) { pinPage("set"); return }
        if (mode0 == "user" && !unlocked) { pinPage("unlock"); return }
        val mode = Account.mode(this)
        // أول فتحة بعد التحديث: إيه اللي زاد. مش بتقطع عليه لو فاتح من إشعار على صفحة تانية
        if (mode == "user" && page == "home") News.fresh(this).let { if (it.isNotEmpty()) { newsFresh = it; page = "news"; News.seen(this) } }
        setupFirst()
        appBar()
        // 📲 فيه نسخة أحدث: كارت كبير فوق الصفحة لحد ما يحدّث
        if (Updater.available(this) && page in listOf("home", "menu", "transfers", "purchases")) root.addView(updateCard())
        when (page) { "menu" -> { menuPage(); return }; "set_account" -> { setAccount(); return }; "set_link" -> { setLink(); return }; "set_screen" -> { setScreen(); return }; "set_users" -> { setUsers(); return }; "set_mine" -> { setMine(); return }; "set_notify" -> { setNotify(); return }; "news" -> { newsPage(); return }; "asst_guide" -> { asstGuide(); return }; "setup" -> { setupPage(); return } }

        // صلاحية مقفولة؟ تنبيه صغير يفتح ☰ · بس لو الموبايل ده فعلًا بيقرا محافظ
        if (needsPerms() && !Setup.ready(this)) root.addView(card().apply {
            background = GradientDrawable().apply { cornerRadius = dp(20).toFloat(); setColor(col("#FFF4E0")) }
            addView(text("⚠️ فيه صلاحية مقفولة على الموبايل ده · التحويلات ممكن متوصلش. دوس هنا وفعّلها", 14f, "#8A5A00", true))
            setOnClickListener { openSetup() }
        })
        when (mode) {
            "shop" -> {
                root.addView(card().apply {
                    addView(text("📱 موبايل محل ${Account.shopLabel(this@MainActivity)}", 18f, bold = true))
                    addView(text("شغال · بيقرا محافظ المحل ويبعتها لمدقق ساكت، من غير شباك ولا أرقام.", 13f, MUTED))
                    addView(text("${Store.active(this@MainActivity).size} محفظة شغالة على الموبايل ده", 13f, "#2E7D32", true).apply { setPadding(0, dp(6), 0, 0) })
                    Store.active(this@MainActivity).forEach { cn -> addView(text("• " + cn.name, 13f, MUTED)) }
                    addView(button("🔄 غيّر المحافظ أو اربطه بكاشير تاني", false) { startShopLink() }.apply { layoutParams = LinearLayout.LayoutParams(-1, dp(48)).apply { topMargin = dp(12) } })
                })
                return
            }
        }
        // الصفحتين
        val tabs = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL; layoutDirection = View.LAYOUT_DIRECTION_RTL; background = round(CARD, 99); setPadding(dp(5), dp(5), dp(5), dp(5))
            layoutParams = LinearLayout.LayoutParams(-1, -2).apply { topMargin = dp(12) } }
        if (SUB_TITLE[page] == null) listOf("home" to "🏠 الرئيسية", "transfers" to "📲 التحويلات", "purchases" to "🛒 المشتريات").forEach { (k, l) ->
            val on = page == k
            tabs.addView(TextView(this).apply {
                text = l; textSize = 13.5f; gravity = Gravity.CENTER; setTypeface(typeface, if (on) Typeface.BOLD else Typeface.NORMAL)
                setTextColor(col(if (on) "#FFFFFF" else MUTED))
                background = if (on) round(BLUE, 99) else null
                setPadding(0, dp(11), 0, dp(11)); setOnClickListener { if (!on) { showAllDone = false; go(k) } }
            }, LinearLayout.LayoutParams(0, -2, 1f))
        }
        if (SUB_TITLE[page] == null) root.addView(tabs)
        when (page) { "transfers" -> transfers(); "purchases" -> purchasesPage(); "purchase" -> purchaseDetail(); "loads" -> loadsPage(); "load" -> loadDetail(); "mine" -> minePage(); "abo" -> aboPage(); "charts" -> chartsPage(); "fin" -> finPage(); "removed" -> removedPage(); "shifts" -> shiftsPage(); "history" -> historyPage(); "shift" -> shiftDetail(); "expenses" -> expensesPage(); "diffs" -> diffsPage(); "reviews" -> reviewsPage(); "wallets" -> walletsPage(); else -> home() }
    }

    // ── الهيدر الثابت فوق: بلون الثيم، العلامة واسم التطبيق، وفلتر الفروع ──
    private fun appBar() {
        val sub = SUB_TITLE[page]
        val r = dp(26).toFloat()
        bar.background = GradientDrawable(GradientDrawable.Orientation.TOP_BOTTOM, intArrayOf(Color.parseColor(T.hero[0]), Color.parseColor(T.hero[1])))
            .apply { cornerRadii = floatArrayOf(0f, 0f, 0f, 0f, r, r, r, r) }
        bar.elevation = dp(6).toFloat()
        bar.setPadding(dp(12), dp(6), dp(12), dp(14))
        val top = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL; layoutDirection = View.LAYOUT_DIRECTION_RTL; gravity = Gravity.CENTER_VERTICAL }
        if (sub != null) top.addView(iconBtn("→") { onBackPressed() }.apply { setTextColor(Color.WHITE) })
        else top.addView(ImageView(this).apply {
            setImageResource(R.mipmap.ic_launcher); clipToOutline = true; background = round("#FFFFFF", 12)
            layoutParams = LinearLayout.LayoutParams(dp(38), dp(38)).apply { marginEnd = dp(10); marginStart = dp(4) }
        })
        top.addView(LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL; layoutParams = LinearLayout.LayoutParams(0, -2, 1f)
            addView(text(sub?.first ?: "مدقق Owners", if (sub != null) 18f else 19f, "#FFFFFF", true))
            // فلتر الفروع: كل اللي تحته بيبقى للفرع ده بس
            val shopsK = objs(j(Home.cached(this@MainActivity), "shops"))
            if (Account.mode(this@MainActivity) == "user" && !page.startsWith("set_") && page != "menu" && shopsK.size > 1) {
                val sel = Home.shop(this@MainActivity).takeIf { id -> shopsK.any { it.optString("id") == id } } ?: ""
                addView(dropChip(listOf("" to "📍 كل الفروع") + shopsK.map { it.optString("id") to "📍 " + it.optString("name") }, sel) { Home.setShop(this@MainActivity, it); showAllDone = false; render() }
                    .apply { textSize = 12f; setTextColor(Color.WHITE); background = round("#33FFFFFF", 99); setPadding(dp(12), dp(5), dp(12), dp(5))
                        (layoutParams as LinearLayout.LayoutParams).apply { topMargin = dp(4); gravity = Gravity.START } })
            } else addView(text(sub?.second ?: when (Account.mode(this@MainActivity)) {
                "user" -> shopsK.singleOrNull()?.optString("name")?.let { "📍 $it" } ?: Account.name(this@MainActivity); "shop" -> "موبايل محل ${Account.shopName(this@MainActivity)}"; else -> "لصاحب المحل والمدير" }, 11.5f, "#E6FFFFFF"))
        })
        if (Account.mode(this) == "user" && sub == null) top.addView(avatar(36) { go("set_account") }.apply {
            (layoutParams as LinearLayout.LayoutParams).marginEnd = dp(6)
            foreground = GradientDrawable().apply { shape = GradientDrawable.OVAL; setStroke(dp(2), Color.WHITE) } })
        if (sub == null && Account.mode(this).isNotEmpty()) top.addView(iconBtn("☰") { go("menu") }.apply { setTextColor(Color.WHITE) })
        bar.addView(top)
    }

    private fun updateCard() = LinearLayout(this).apply {
        orientation = LinearLayout.VERTICAL; layoutDirection = View.LAYOUT_DIRECTION_RTL; setPadding(dp(18), dp(16), dp(18), dp(16))
        background = GradientDrawable(GradientDrawable.Orientation.RIGHT_LEFT, intArrayOf(Color.parseColor("#0F7B4F"), Color.parseColor("#1B9C67"))).apply { cornerRadius = dp(24).toFloat() }
        layoutParams = LinearLayout.LayoutParams(-1, -2).apply { topMargin = dp(12) }
        addView(text("🎉 تحديث جديد نزل", 20f, "#FFFFFF", true))
        News.comingText(this@MainActivity).let { if (it.isNotBlank()) addView(text("هيزيد عندك:\n$it", 14.5f, "#FFFFFF", true).apply { setPadding(0, dp(6), 0, dp(6)) }) }
        addView(text("نسخة ${Updater.latestName(this@MainActivity)} جاهزة · بياخد دقيقة، وبياناتك والدخول زي ما هم", 13f, "#E6FFFFFF"))
        addView(Button(this@MainActivity).apply {
            text = "حدّث دلوقتي"; isAllCaps = false; textSize = 18f; stateListAnimator = null; setTypeface(typeface, Typeface.BOLD); setTextColor(Color.parseColor("#0B5E3C"))
            background = GradientDrawable().apply { cornerRadius = dp(99).toFloat(); setColor(Color.WHITE) }
            layoutParams = LinearLayout.LayoutParams(-1, dp(58)).apply { topMargin = dp(12) }
            setOnClickListener { Updater.start(this@MainActivity) }
        })
        setOnClickListener { Updater.start(this@MainActivity) }
    }

    // ☰ الإعدادات: ٤ أقسام
    private fun menuPage() {
        val mode = Account.mode(this)
        val items = listOfNotNull(
            if (Asst.offer(this)) Triple("asst_guide", "👓 إزاي تسأل فهيم أفندي", "شرح سريع وأسئلة جاهزة تجرّبها") else null,
            if (mode == "user") Triple("news", "🎁 إيه الجديد", "الحاجات اللي زادت في التطبيق") else null,
            Triple("set_account", "👤 الأكونت", if (mode == "shop") "موبايل المحل · فك الربط" else "الصورة، الرقم السري، البصمة، والخروج"),
            Triple("setup", "🛠️ تجهيز التطبيق", if (Setup.ready(this)) "✅ كل الصلاحيات المهمة متفعّلة" else "⚠️ فيه صلاحيات محتاجة تفعيل"),
            Triple("set_link", "🔗 الربط", "الصلاحيات، المحافظ، موبايل المحل، والسجل"),
            if (mode == "user") Triple("set_screen", "🎨 الشاشة", "الشكل والألوان، الكروت، وحدود التنبيهات") else null,
            if (mode == "user") Triple("set_notify", "🔔 الإشعارات", "إيه اللي يطلعلك شباك وإيه لأ: الأصناف المحذوفة، المشتريات، المصروفات…") else null,
            if (mode == "user") Triple("set_mine", "💼 حسابي في المحلات", "اسمك في عملاء كل محل، وكل اللي بيتسجّل عليه يبانلك") else null,
            if (mode == "user") Triple("charts", "📈 الرسوم البيانية", "المبيعات طالعة ولا نازلة، عجوزات الكاشيرية، المصروفات، والفروع") else null,
            if (mode == "user") Triple("expenses", "🧾 تقرير المصروفات", "كل مصروف: النهارده وامبارح وآخر 7 أيام، لكل فرع وكاشير") else null,
            if (mode == "user") Triple("removed", "🗑️ الأصناف المحذوفة", "كل صنف الكاشير شاله من فاتورة: مين، إمتى بالثانية، والفاتورة") else null,
            if (mode == "user") Triple("fin", "💰 الموقف المالي", "الصافي زاد أو قل ليه: المفروض كان يزيد كام، والمصروفات خدت كام") else null,
            if (mode == "user" && AboReport.has(this)) Triple("abo", "📊 تقرير أبو سمرة اليومي", "مبيعات كل فرع والمفروض يتحصّل واتحصّل كام") else null,
            if (mode == "user" && Account.role(this) in listOf("owner", "manager")) Triple("set_users", "👥 الأكونتات", "اعمل أكونت مدير لفرع من فروعك") else null,
        )
        root.addView(zoomCard())
        val tints = listOf(T.main, T.violet, T.orange, T.green)
        items.forEachIndexed { i, (k, t, d) ->
            root.addView(LinearLayout(this).apply {
                orientation = LinearLayout.HORIZONTAL; layoutDirection = View.LAYOUT_DIRECTION_RTL; gravity = Gravity.CENTER_VERTICAL
                setPadding(dp(14), dp(14), dp(14), dp(14)); background = round(CARD, 22)
                layoutParams = LinearLayout.LayoutParams(-1, -2).apply { topMargin = dp(if (i == 0) 14 else 10) }
                addView(TextView(this@MainActivity).apply { text = t.substringBefore(" "); textSize = 22f; gravity = Gravity.CENTER
                    background = GradientDrawable().apply { cornerRadius = dp(16).toFloat(); setColor(Color.parseColor(tints[i % 4])); alpha = 60 }
                    layoutParams = LinearLayout.LayoutParams(dp(50), dp(50)).apply { marginEnd = dp(12) } })
                addView(LinearLayout(this@MainActivity).apply { orientation = LinearLayout.VERTICAL; layoutParams = LinearLayout.LayoutParams(0, -2, 1f)
                    addView(text(t.substringAfter(" "), 16f, INK, true)); addView(text(d, 12f, MUTED)) })
                addView(text("‹", 24f, FAINT, true))
                setOnClickListener { if (k == "setup") openSetup() else go(k) }
            })
        }
        // 📤 شارك التطبيق
        root.addView(LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL; layoutDirection = View.LAYOUT_DIRECTION_RTL; gravity = Gravity.CENTER_VERTICAL
            setPadding(dp(14), dp(14), dp(14), dp(14))
            background = GradientDrawable(GradientDrawable.Orientation.RIGHT_LEFT, intArrayOf(Color.parseColor(T.hero[1]), Color.parseColor(T.hero[2]))).apply { cornerRadius = dp(22).toFloat() }
            layoutParams = LinearLayout.LayoutParams(-1, -2).apply { topMargin = dp(16) }
            addView(TextView(this@MainActivity).apply { text = "📤"; textSize = 22f; gravity = Gravity.CENTER
                background = GradientDrawable().apply { cornerRadius = dp(16).toFloat(); setColor(0x33FFFFFF) }; layoutParams = LinearLayout.LayoutParams(dp(50), dp(50)).apply { marginEnd = dp(12) } })
            addView(LinearLayout(this@MainActivity).apply { orientation = LinearLayout.VERTICAL; layoutParams = LinearLayout.LayoutParams(0, -2, 1f)
                addView(text("شارك التطبيق", 16f, "#FFFFFF", true)); addView(text("بيبعت ملف التطبيق نفسه · واتساب، بلوتوث، المشاركة القريبة", 12f, "#E6FFFFFF")) })
            addView(text("‹", 24f, "#FFFFFF", true))
            setOnClickListener { shareApp() }
        })
        root.addView(text("مدقق Owners · نسخة ${packageManager.getPackageInfo(packageName, 0).versionName}", 11f, FAINT).apply { gravity = Gravity.CENTER; setPadding(0, dp(18), 0, 0) })
        // 🔄 دوّر على تحديث بإيدك
        root.addView((if (Updater.available(this)) button("📲 حدّث دلوقتي") { Updater.start(this) } else button("🔄 دوّر على تحديث", false) { Updater.check(this, true) })
            .apply { textSize = 16f; layoutParams = LinearLayout.LayoutParams(-1, dp(56)).apply { topMargin = dp(12) } })
    }

    // المشاركة: الرابط (واتساب والكلام) أو ملف التطبيق نفسه (بلوتوث والمشاركة القريبة، من غير نت)
    private val APK_LINK = "https://github.com/ekotb55-code/modaqqeq-shifts/releases/download/owners-latest/modaqqeq-owners.apk"
    // الزرار بيبعت ملف التطبيق نفسه (APK) على طول
    private fun shareApp() = shareApk()
    private fun shareLink() {
        val msg = "📲 مدقق Owners · تطبيق صاحب المحل والمدير من مدقق\nالمبيعات والورديات والتحويلات والمشتريات على موبايلك.\n\nنزّله من هنا:\n$APK_LINK\n\nبعد ما يخلص التحميل افتح الملف ودوس «تثبيت»، وادخل بنفس أكونت تطبيق الورديات."
        runCatching { startActivity(Intent.createChooser(Intent(Intent.ACTION_SEND).setType("text/plain").putExtra(Intent.EXTRA_TEXT, msg).putExtra(Intent.EXTRA_SUBJECT, "مدقق Owners"), "ابعت الرابط بـ…")) }
            .onFailure { toast("مفيش تطبيق للمشاركة على الموبايل") }
    }
    private fun shareApk() {
        toast("بيجهّز الملف…")
        bg({
            val dir = java.io.File(cacheDir, "share").apply { mkdirs() }
            val out = java.io.File(dir, "مدقق-Owners.apk")
            java.io.File(applicationInfo.sourceDir).inputStream().use { i -> out.outputStream().use { o -> i.copyTo(o) } }
            null
        }) { e ->
            if (e != null) { toast("مقدرناش نجهّز الملف · هنبعت الرابط بداله"); shareLink(); return@bg }
            val f = java.io.File(java.io.File(cacheDir, "share"), "مدقق-Owners.apk")
            val uri = androidx.core.content.FileProvider.getUriForFile(this, "$packageName.share", f)
            val send = Intent(Intent.ACTION_SEND).setType("application/vnd.android.package-archive").putExtra(Intent.EXTRA_STREAM, uri)
                .putExtra(Intent.EXTRA_TEXT, "مدقق Owners · افتح الملف ودوس «تثبيت»").addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
            runCatching { startActivity(Intent.createChooser(send, "ابعت التطبيق بـ…").addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)) }
                .onFailure { toast("مفيش تطبيق للمشاركة على الموبايل") }
        }
    }

    private fun section(t: String) = root.addView(text(t, 13f, MUTED, true).apply { setPadding(dp(6), dp(18), dp(6), 0) })
    private fun toggleRow(parent: LinearLayout, label: String, sub: String, on: Boolean, change: (Boolean) -> Unit) {
        parent.addView(LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL; layoutDirection = View.LAYOUT_DIRECTION_RTL; gravity = Gravity.CENTER_VERTICAL; setPadding(0, dp(10), 0, dp(4))
            addView(LinearLayout(this@MainActivity).apply { orientation = LinearLayout.VERTICAL; layoutParams = LinearLayout.LayoutParams(0, -2, 1f)
                addView(text(label, 15f, INK, true)); if (sub.isNotBlank()) addView(text(sub, 12f, MUTED)) })
            addView(android.widget.Switch(this@MainActivity).apply {
                isChecked = on
                thumbTintList = android.content.res.ColorStateList(arrayOf(intArrayOf(android.R.attr.state_checked), intArrayOf()), intArrayOf(Color.parseColor(T.main), Color.parseColor("#FFFFFF")))
                trackTintList = android.content.res.ColorStateList(arrayOf(intArrayOf(android.R.attr.state_checked), intArrayOf()), intArrayOf(Color.parseColor(T.mainSoft), Color.parseColor(T.line)))
                setOnCheckedChangeListener { _, v -> change(v) }
            })
        })
    }
    private fun check(label: String, on: Boolean, change: (Boolean) -> Unit) = CheckBox(this).apply {
        text = label; isChecked = on; layoutDirection = View.LAYOUT_DIRECTION_RTL; textSize = 14.5f; setTextColor(col(INK))
        buttonTintList = android.content.res.ColorStateList.valueOf(Color.parseColor(T.main)); setPadding(dp(4), dp(6), dp(4), dp(6))
        setOnCheckedChangeListener { _, v -> change(v) }
    }

    // 👤 الأكونت
    private fun setAccount() {
        val acc = card()
        when (Account.mode(this)) {
            "user" -> {
                acc.addView(LinearLayout(this).apply {
                    orientation = LinearLayout.HORIZONTAL; layoutDirection = View.LAYOUT_DIRECTION_RTL; gravity = Gravity.CENTER_VERTICAL
                    addView(avatar(70) { pickPhoto() })
                    addView(LinearLayout(this@MainActivity).apply { orientation = LinearLayout.VERTICAL; setPadding(dp(14), 0, 0, 0); layoutParams = LinearLayout.LayoutParams(0, -2, 1f)
                        addView(text(Account.name(this@MainActivity).ifBlank { "الأكونت" }, 18f, INK, true))
                        addView(text(Account.email(this@MainActivity), 12f, MUTED).apply { textDirection = View.TEXT_DIRECTION_LTR; gravity = Gravity.START })
                        addView(pill(when (Account.role(this@MainActivity)) { "owner" -> "صاحب المحل"; "manager" -> "مدير"; else -> Account.role(this@MainActivity) }, T.mainSoft, T.main, 11f))
                    })
                })
                acc.addView(button("🖼 غيّر الصورة", false) { pickPhoto() }.apply { layoutParams = LinearLayout.LayoutParams(-1, dp(48)).apply { topMargin = dp(12) } })
                acc.addView(text("الصورة دي بتتغيّر على الأكونت كله · بتبان في تطبيق الورديات كمان", 11.5f, FAINT).apply { setPadding(dp(4), dp(6), dp(4), 0) })
            }
            "shop" -> {
                acc.addView(text("📱 موبايل محل ${Account.shopLabel(this)}", 17f, bold = true))
                acc.addView(text("بيقرا محافظ المحل اللي «مع موبايل المحل» ويبعتها ساكت، من غير شباك ولا أرقام.", 13f, MUTED))
            }
        }
        root.addView(acc)
        if (Account.mode(this) == "user") {
            section("🔒 القفل")
            val lock = card()
            toggleRow(lock, "☝ افتح بالبصمة", if (bioReady0()) "بدل ما تكتب الرقم السري كل مرة" else "الموبايل ده مفيهوش بصمة متسجلة", Lock.bioOn(this) && bioReady0()) { v -> Lock.setBio(this, v); if (v && !bioReady0()) toast("سجّل بصمتك في إعدادات الموبايل الأول") }
            lock.addView(button("🔢 غيّر الرقم السري", false) { Lock.clear(this); pinStage = ""; go("home") }.apply { layoutParams = LinearLayout.LayoutParams(-1, dp(48)).apply { topMargin = dp(10) } })
            lock.addView(text("التطبيق بيتقفل لوحده لو فضل في الخلفية أكتر من دقيقتين.", 11.5f, FAINT).apply { setPadding(dp(4), dp(8), dp(4), 0) })
            root.addView(lock)
        }
        section("🚪 الخروج")
        root.addView(card().apply {
            addView(text(if (Account.isShopPhone(this@MainActivity)) "لو فكّيت الربط، محافظ المحل هتبطل تتبعت من الموبايل ده." else "لو خرجت، المحافظ اللي معاك هتبطل تتبعت من الموبايل ده لحد ما تدخل تاني.", 13f, MUTED))
            addView(button(if (Account.isShopPhone(this@MainActivity)) "فك ربط موبايل المحل" else "تسجيل الخروج", false) {
                AlertDialog.Builder(this@MainActivity).setMessage(if (Account.isShopPhone(this@MainActivity)) "تفك ربط موبايل المحل؟" else "تخرج من الأكونت؟")
                    .setPositiveButton("أيوه") { _, _ -> Account.signOut(this@MainActivity); unlocked = false; page = "home"; render() }.setNegativeButton("لأ", null).show()
            }.apply { setTextColor(col("#B3261E")); layoutParams = LinearLayout.LayoutParams(-1, dp(48)).apply { topMargin = dp(10) } })
        })
    }

    // 🔗 الربط: الصلاحيات، المحافظ، موبايل المحل، السجل
    private fun setLink() {
        if (Account.mode(this).isEmpty()) root.addView(card().apply {
            addView(text("الموبايل ده بتاع مين؟", 17f, bold = true))
            addView(text("ادخل بأكونتك (صاحب المحل أو المدير) والمحافظ هتتظبط لوحدها. ولو ده موبايل المحل دوس «ده موبايل المحل» والمدير يربطه بشاشة الكاشير.", 13f, MUTED))
            addView(button("👤 ادخل بأكونتك") { page = "home"; render() }.apply { layoutParams = LinearLayout.LayoutParams(-1, dp(52)).apply { topMargin = dp(10) } })
            addView(button("📱 ده موبايل المحل", false) { startShopLink() }.apply { layoutParams = LinearLayout.LayoutParams(-1, dp(52)).apply { topMargin = dp(8) } })
        })
        if (Account.mode(this) == "user") {
            val off = Store.readOff(this)
            root.addView(card().apply {
                val head = LinearLayout(this@MainActivity).apply { orientation = LinearLayout.HORIZONTAL; layoutDirection = View.LAYOUT_DIRECTION_RTL; gravity = Gravity.CENTER_VERTICAL }
                head.addView(text("📲 الموبايل ده بيقرا المحافظ (انستا وغيرها)", 15.5f, bold = true).apply { layoutParams = LinearLayout.LayoutParams(0, -2, 1f) })
                head.addView(android.widget.Switch(this@MainActivity).apply {
                    isChecked = !off
                    thumbTintList = android.content.res.ColorStateList(arrayOf(intArrayOf(android.R.attr.state_checked), intArrayOf()), intArrayOf(Color.parseColor(T.main), Color.parseColor("#FFFFFF")))
                    trackTintList = android.content.res.ColorStateList(arrayOf(intArrayOf(android.R.attr.state_checked), intArrayOf()), intArrayOf(Color.parseColor(T.mainSoft), Color.parseColor(T.line)))
                    setOnCheckedChangeListener { _, v -> Store.setReadOff(this@MainActivity, !v); render() }
                })
                addView(head)
                addView(text(if (off) "مقفول · الموبايل ده مش موصّل بانستا ولا أي محفظة، فمش هيقرا حاجة ومش هيطلب صلاحيات ولا يطلّع تنبيهات. فعّله لو المحفظة اتنقلت عليه."
                    else "لو الموبايل ده مش عليه انستا ولا أي محفظة اقفله، والصلاحيات والتنبيهات هتختفي من عليه.", 12.5f, MUTED).apply { setPadding(0, dp(4), 0, 0) })
            })
            if (off) return
        }
        section("✅ الصلاحيات على التليفون ده")
        val perms = card()
        Setup.list(this).forEach { n -> permRow(perms, n.name + if (n.must) "" else " (اختياري)", n.ok) { openSetup(n.key) } }
        val b2 = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL; layoutDirection = View.LAYOUT_DIRECTION_RTL; setPadding(0, dp(8), 0, 0) }
        b2.addView(button("🧪 جرّب الشباك", false) { Popup.show(this, 1.0, "تجربة", "انستاباي", false, ""); Handler(Looper.getMainLooper()).postDelayed({ render() }, 800) }, LinearLayout.LayoutParams(0, dp(48), 1f))
        b2.addView(button("🛠️ تجهيز التطبيق", false) { openSetup() }, LinearLayout.LayoutParams(0, dp(48), 1f).apply { marginStart = dp(8) })
        perms.addView(b2)
        root.addView(perms)

        // 💳 المحافظ اللي على الموبايل ده
        section("💳 المحافظ اللي على الموبايل ده")
        val links = card()
        val conns = Store.conns(this)
        if (conns.isEmpty()) links.addView(text(if (Account.mode(this).isEmpty()) "ادخل بأكونتك أو اربط موبايل المحل، والمحافظ هتيجي لوحدها." else "مفيش محافظ «مع ${if (Account.isShopPhone(this)) "موبايل المحل" else "الأكونت ده"}» في إعدادات المحل لسه. من تطبيق الورديات: الإعداد ← المحل ← كارت «📩 رسايل البنك» ← تحت المحفظة دوس «${if (Account.isShopPhone(this)) "📱 موبايل المحل" else "👤 اسمك"}»، وبعدها «🔄 حدّث المحافظ».", 13f, MUTED))
        val on = conns.filter { it.on }
        listOf("insta" to "انستاباي", "vf" to "فودافون كاش").forEach { (k, l) ->
            if (on.count { it.wallet.startsWith(k) } > 1) links.addView(text("⚠️ فيه أكتر من محفظة $l شغالين على الموبايل ده · نفس الإشعار هيتبعت للاتنين. اقفل اللي مش على الموبايل ده.", 12f, "#B3261E").apply { setPadding(0, dp(6), 0, 0) })
        }
        conns.forEachIndexed { i, cn ->
            if (i > 0) links.addView(View(this).apply { setBackgroundColor(col(LINE)); layoutParams = LinearLayout.LayoutParams(-1, dp(1)).apply { topMargin = dp(8) } })
            val box = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL; setPadding(0, dp(8), 0, dp(2)); alpha = if (cn.on) 1f else 0.55f }
            val head = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL; layoutDirection = View.LAYOUT_DIRECTION_RTL; gravity = Gravity.CENTER_VERTICAL }
            walletIcon(cn.wallet)?.let { d -> head.addView(ImageView(this).apply { setImageDrawable(d); layoutParams = LinearLayout.LayoutParams(dp(34), dp(34)).apply { marginEnd = dp(10) } }) }
            head.addView(text(cn.name.ifBlank { "محفظة" } + (if (cn.shopName.isNotBlank()) " · ${cn.shopName}" else ""), 15.5f, bold = true).apply { layoutParams = LinearLayout.LayoutParams(0, -2, 1f) })
            if (cn.managed) head.addView(android.widget.Switch(this).apply {
                isChecked = cn.on
                thumbTintList = android.content.res.ColorStateList(arrayOf(intArrayOf(android.R.attr.state_checked), intArrayOf()), intArrayOf(Color.parseColor(T.main), Color.parseColor("#FFFFFF")))
                trackTintList = android.content.res.ColorStateList(arrayOf(intArrayOf(android.R.attr.state_checked), intArrayOf()), intArrayOf(Color.parseColor(T.mainSoft), Color.parseColor(T.line)))
                setOnCheckedChangeListener { _, v -> Store.saveConns(this@MainActivity, Store.conns(this@MainActivity).map { if (it.id == cn.id) it.copy(on = v) else it }); render() }
            })
            box.addView(head)
            val from = (cn.appNames.map { "إشعارات $it" } + cn.senders.filter { it.isNotBlank() }.take(4).map { "رسايل $it" }).joinToString("، ") + if (cn.senders.size > 4) " و${cn.senders.size - 4} بنوك تانية" else ""
            box.addView(text(if (from.isBlank()) "⚠️ مش متحدد بيقرا منين" else "بيقرا: $from", 12.5f, MUTED).apply { setPadding(0, dp(4), 0, 0) })
            if (cn.managed && cn.appNames.isEmpty()) box.addView(text("⚠️ ملقيناش تطبيق المحفظة على الموبايل ده · لو متسطب دوس «عدّل» واختاره", 12f, "#8A5A00"))
            val row = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL; layoutDirection = View.LAYOUT_DIRECTION_RTL; setPadding(0, dp(6), 0, 0) }
            row.addView(pill("✏️ عدّل", CHIP, INK, 12f).apply { setPadding(dp(14), dp(6), dp(14), dp(6)); setOnClickListener { editConn(cn) } })
            if (!cn.managed) row.addView(pill("🗑 امسح", CHIP, "#B3261E", 12f).apply { setPadding(dp(14), dp(6), dp(14), dp(6)); setOnClickListener {
                AlertDialog.Builder(this@MainActivity).setMessage("تمسح ربط «${cn.name}» من التليفون ده؟").setPositiveButton("امسح") { _, _ ->
                    Store.saveConns(this@MainActivity, Store.conns(this@MainActivity).filter { it.id != cn.id }); render()
                }.setNegativeButton("لأ", null).show() } })
            box.addView(row)
            links.addView(box)
        }
        if (Account.mode(this).isNotEmpty()) {
            val last = Account.lastSync(this)
            if (last > 0) links.addView(text("آخر تحديث للمحافظ: " + SimpleDateFormat("d/M h:mm a", Locale.forLanguageTag("ar-EG-u-nu-latn")).format(Date(last)), 11.5f, FAINT).apply { setPadding(0, dp(10), 0, 0) })
            links.addView(button("🔄 حدّث المحافظ", false) { bg({ Account.sync(this) }) { e -> toast(e ?: "اتحدّثت ✓"); render() } }.apply { layoutParams = LinearLayout.LayoutParams(-1, dp(48)).apply { topMargin = dp(8) } })
        }
        links.addView(TextView(this).apply { text = "+ اربط محفظة برابط (للمتقدمين)"; textSize = 12.5f; setTextColor(col(MUTED)); gravity = Gravity.CENTER; setPadding(0, dp(12), 0, dp(2)); setOnClickListener { editConn(null) } })
        root.addView(links)
        if (Account.mode(this) == "user") {
            section("📱 موبايل المحل")
            root.addView(card().apply {
                addView(text("لو المحفظة على موبايل في المحل: من تطبيق الورديات ← الإعدادات ← المحل ← رسايل البنك ← «📱 اربط موبايل المحل» ← اعمل كود، وعلى موبايل المحل نزّل التطبيق ودوس «ده موبايل المحل».", 12.5f, MUTED))
                addView(button("افتح إعدادات المحل في تطبيق الورديات", false) { runCatching { startActivity(Intent(Intent.ACTION_VIEW, Uri.parse("https://ekotb55-code.github.io/modaqqeq-shifts/#setup"))) } }.apply { layoutParams = LinearLayout.LayoutParams(-1, dp(48)).apply { topMargin = dp(10) } })
            })
        }

        section("🧾 آخر حاجات اتبعتت لمدقق")
        val log = card()
        val arr = Store.log(this)
        if (arr.length() == 0) log.addView(text("لسه مفيش", 13f, MUTED))
        val tf = SimpleDateFormat("d/M h:mm a", Locale.forLanguageTag("ar-EG-u-nu-latn"))
        for (i in 0 until arr.length()) {
            val o = arr.getJSONObject(i)
            log.addView(text("${o.optString("res")}  ·  ${tf.format(Date(o.optLong("at")))}  ·  ${o.optString("src")}", 13f, bold = true).apply { setPadding(0, dp(8), 0, 0) })
            log.addView(text(o.optString("text"), 12f, MUTED))
        }
        root.addView(log)
    }

    // 🔔 الإشعارات: كل نوع يطلعلك شباك ولا لأ. اللي بتقفله بيفضل ظاهر عادي في صفحته كتقرير
    private fun setNotify() {
        root.addView(text("اختار إيه اللي يطلعلك عليه شباك عايم (أو إشعار). اللي بتقفله مبيختفيش: بيفضل ظاهر عادي في صفحته في التطبيق.", 12.5f, MUTED).apply { setPadding(dp(6), dp(14), dp(6), 0) })
        if (!Settings.canDrawOverlays(this)) root.addView(text("⚠️ إذن «الشباك العايم» مقفول على الموبايل ده، فهينزلك إشعار عادي بداله. دوس هنا وفعّله.", 12f, "#B3261E", true).apply { setPadding(dp(6), dp(10), dp(6), 0); setOnClickListener { openSetup("overlay") } })

        section("🗑️ الكاشير حذف صنف من فاتورة بيع")
        val rm = card()
        rm.addView(text("بيقولك الكاشير مين، حذف أنهي صنف، الكمية، رقم الفاتورة، والوقت بالثانية، علشان تراجع على الكاميرا. التطبيق بيشيّك كل ربع ساعة تقريبًا.", 12.5f, MUTED))
        rm.addView(check("🗑️ اعرضلي شباك لما صنف يتحذف من فاتورة", Removed.notifyOn(this)) { v -> Removed.setNotify(this, v); render() })
        val rmShops = objs(j(Home.cached(this), "shops"))
        if (Removed.notifyOn(this) && rmShops.size > 1) {
            rm.addView(text("الفروع", 13.5f, INK, true).apply { setPadding(dp(4), dp(12), 0, dp(2)) })
            val offR = Removed.offShops(this)
            rmShops.forEach { s -> val id = s.optString("id"); rm.addView(check("📍 " + s.optString("name"), id !in offR) { v -> Removed.setShop(this, id, v) }) }
        }
        val rat = Removed.lastCheck(this)
        rm.addView(text(if (rat == 0L) "لسه مشيّكش · أول مرة بيحفظ المحذوف اللي موجود من غير ما ينبّه" else "آخر مرة شيّك من " + ago(rat.toDouble()), 11.5f, FAINT).apply { setPadding(dp(4), dp(10), dp(4), 0) })
        rm.addView(button("افتح الأصناف المحذوفة", false) { go("removed") }.apply { layoutParams = LinearLayout.LayoutParams(-1, dp(46)).apply { topMargin = dp(10) } })
        root.addView(rm)

        section("🧾 إشعار فواتير المشتريات")
        val inv = card()
        inv.addView(text("التطبيق بيشوف فواتير فروعك كل ربع ساعة تقريباً، ولو فيه جديد يطلعلك شباك عايم زي بتاع التحويلات، ولما تدوس «افتح الفاتورة» تفتح على طول.", 12.5f, MUTED))
        inv.addView(check("🆕 فاتورة جديدة اتسجلت", InvoiceWatch.newOn(this)) { v -> InvoiceWatch.setNew(this, v) })
        inv.addView(check("🏷️ أسعار اتغيرت في فاتورة (زيادة أو نقص)", InvoiceWatch.priceOn(this)) { v -> InvoiceWatch.setPrice(this, v) })
        val invShops = objs(j(Home.cached(this), "shops"))
        if (invShops.size > 1) {
            inv.addView(text("الفروع", 13.5f, INK, true).apply { setPadding(dp(4), dp(12), 0, dp(2)) })
            val offS = InvoiceWatch.offShops(this)
            invShops.forEach { s -> val id = s.optString("id"); inv.addView(check("📍 " + s.optString("name"), id !in offS) { v -> InvoiceWatch.setShop(this, id, v) }) }
        }
        inv.addView(check("🚚 طلب تحميل أو تفريغ اتعتمد (الشيت وصورة السيستم)", Loads.notifyOn(this)) { v -> Loads.setNotify(this, v) })
        inv.addView(check("💼 عملية جديدة على حسابك في محل (ضاف، شال، حوّل)", MyAccounts.notifyOn(this)) { v -> MyAccounts.setNotify(this, v) })
        val at = InvoiceWatch.lastCheck(this)
        inv.addView(text(if (at == 0L) "لسه مشيّكش · أول مرة بيحفظ الفواتير اللي موجودة من غير ما ينبّه" else "آخر مرة شيّك من " + ago(at.toDouble()), 11.5f, FAINT).apply { setPadding(dp(4), dp(10), dp(4), 0) })
        root.addView(inv)

        section("⚡ إشعارات فورية")
        val pu = card()
        pu.addView(text("بيوصلك على طول (في خلال دقيقة)، حتى لو التطبيق مقفول، بنفس الشباك العايم. «افتح الوردية» بيفتحها هنا.", 12.5f, MUTED))
        pu.addView(check("🧾 الكاشير سجّل مصروف", Push.expenseOn(this)) { v -> Push.setExpense(this, v) })
        pu.addView(check("📋 تقرير التقفيل (المحاسب قفل وردية: المبيعات والعجز والمصروفات)", Push.closeOn(this)) { v -> Push.setClose(this, v) })
        pu.addView(text(if (Push.ready(this)) "✓ الموبايل ده متسجّل للإشعارات الفورية" else "⏳ الموبايل ده لسه بيتسجّل · افتح التطبيق وهو على النت", 11.5f, if (Push.ready(this)) "#1B7F3B" else FAINT).apply { setPadding(dp(4), dp(10), dp(4), 0) })
        pu.addView(text("الاختيار متحفوظ على أكونتك، فبيتطبّق على كل أجهزتك (وهو نفسه اللي في الجرس 🔔 في تطبيق الورديات).", 11.5f, FAINT).apply { setPadding(dp(4), dp(4), dp(4), 0) })
        root.addView(pu)

    }

    // 🎨 الشاشة: الثيم، الكروت، التنبيهات
    private fun setScreen() {
        section("🎨 شكل التطبيق · بيتحفظ على أكونتك (ويبان في تطبيق الورديات كمان)")
        val grid = card().apply { setPadding(dp(10), dp(6), dp(10), dp(12)) }
        Themes.ALL.chunked(3).forEach { r ->
            val line = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL; layoutDirection = View.LAYOUT_DIRECTION_RTL; setPadding(0, dp(8), 0, 0) }
            r.forEachIndexed { i, th ->
                val sel = th.id == T.id
                line.addView(LinearLayout(this).apply {
                    orientation = LinearLayout.VERTICAL; gravity = Gravity.CENTER_HORIZONTAL
                    addView(android.widget.FrameLayout(this@MainActivity).apply {
                        background = GradientDrawable(GradientDrawable.Orientation.TL_BR, th.hero.map { Color.parseColor(it) }.toIntArray()).apply {
                            cornerRadius = dp(18).toFloat(); if (sel) setStroke(dp(3), Color.parseColor(T.ink)) }
                        addView(LinearLayout(this@MainActivity).apply { orientation = LinearLayout.HORIZONTAL; layoutDirection = View.LAYOUT_DIRECTION_RTL
                            listOf(th.lime, th.violet, th.orange).forEach { c -> addView(View(this@MainActivity).apply { background = GradientDrawable().apply { shape = GradientDrawable.OVAL; setColor(Color.parseColor(c)); setStroke(dp(1), Color.WHITE) }
                                layoutParams = LinearLayout.LayoutParams(dp(14), dp(14)).apply { marginEnd = dp(3) } }) } },
                            android.widget.FrameLayout.LayoutParams(-2, -2, Gravity.BOTTOM or Gravity.START).apply { setMargins(dp(8), dp(8), dp(8), dp(8)) })
                        if (sel) addView(text("✓", 16f, "#FFFFFF", true), android.widget.FrameLayout.LayoutParams(-2, -2, Gravity.TOP or Gravity.END).apply { setMargins(dp(8), dp(4), dp(8), dp(4)) })
                    }, LinearLayout.LayoutParams(-1, dp(70)))
                    addView(text(th.name, 12f, if (sel) INK else MUTED, sel).apply { gravity = Gravity.CENTER; setPadding(0, dp(5), 0, 0) })
                    setOnClickListener {
                        if (sel) return@setOnClickListener
                        Themes.set(this@MainActivity, th.id); render()
                        bg({ Themes.upload(this@MainActivity, th.id) }) { e -> if (e != null) toast(e) }
                    }
                }, LinearLayout.LayoutParams(0, -2, 1f).apply { if (i > 0) marginStart = dp(8) })
            }
            repeat(3 - r.size) { line.addView(View(this), LinearLayout.LayoutParams(0, 1, 1f).apply { marginStart = dp(8) }) }
            grid.addView(line)
        }
        root.addView(grid)

        section("📊 الكروت اللي تظهر في الرئيسية")
        val cards = card()
        val chosen = Home.cards(this).toMutableSet()
        Home.CARDS.forEach { (k, l) -> cards.addView(check(l, k in chosen) { v -> if (v) chosen.add(k) else chosen.remove(k); Home.setCards(this, chosen.toSet()) }) }
        root.addView(cards)

        root.addView(button("🔔 الإشعارات: إيه اللي يطلعلك شباك وإيه لأ", false) { go("set_notify") }.apply { layoutParams = LinearLayout.LayoutParams(-1, dp(48)).apply { topMargin = dp(14) } })

        section("🔔 التنبيهات")
        val al = card()
        al.addView(text("نبّهني لو العجز في وردية أكبر من (جنيه)", 13f, MUTED))
        var sm = Home.shortageMin(this).toString(); var lh = Home.longHours(this).toString()
        al.addView(field("50", sm, false) { sm = it }.apply { inputType = InputType.TYPE_CLASS_NUMBER })
        al.addView(text("نبّهني لو وردية فضلت مفتوحة أكتر من (ساعة)", 13f, MUTED).apply { setPadding(0, dp(12), 0, 0) })
        al.addView(field("12", lh, false) { lh = it }.apply { inputType = InputType.TYPE_CLASS_NUMBER })
        al.addView(button("احفظ") {
            Home.setLimits(this, sm.toIntOrNull()?.coerceAtLeast(0) ?: 50, lh.toIntOrNull()?.coerceIn(1, 72) ?: 12); toast("اتحفظ ✓"); render()
        }.apply { layoutParams = LinearLayout.LayoutParams(-1, dp(50)).apply { topMargin = dp(14) } })
        root.addView(al)
    }

    // 👥 الأكونتات: مدير جديد لفروع من فروعي + اللي عملتهم
    private var nuName = ""; private var nuEmail = ""; private var nuPass = ""
    private val nuShops = HashSet<String>()
    private var nuBusy = false; private var nuErr = ""
    private var usersLoading = false; private var usersAt = 0L
    private fun loadUsers() {
        if (usersLoading) return
        usersLoading = true; render()
        bg({ Users.load(this) }) { e -> usersLoading = false; usersAt = System.currentTimeMillis(); if (e != null) toast(e); render() }
    }
    private fun setUsers() {
        if (usersAt == 0L && !usersLoading) root.post { loadUsers() }
        val shops = objs(j(Home.cached(this), "shops"))
        val names = shops.associate { it.optString("id") to it.optString("name") }
        section("➕ أكونت مدير جديد")
        val f = card()
        f.addView(text("المدير الجديد بيدخل بنفس الإيميل والباسورد في تطبيق الورديات وفي مدقق Owners، وبيشوف بس الفروع اللي تختارها.", 12.5f, MUTED))
        f.addView(field("الاسم", nuName, false) { nuName = it }.apply { inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_FLAG_CAP_WORDS; textDirection = View.TEXT_DIRECTION_RTL })
        f.addView(field("الإيميل", nuEmail, false) { nuEmail = it })
        f.addView(field("الباسورد (٦ على الأقل)", nuPass, true) { nuPass = it })
        f.addView(text("الفروع اللي يشوفها", 13.5f, INK, true).apply { setPadding(dp(4), dp(14), 0, dp(2)) })
        if (shops.isEmpty()) f.addView(text("مفيش فروع · ارجع الرئيسية واسحب لتحت تحدّث", 12.5f, MUTED))
        if (shops.size == 1 && nuShops.isEmpty()) nuShops.add(shops[0].optString("id"))
        shops.forEach { s -> val id = s.optString("id"); f.addView(check("📍 " + s.optString("name"), id in nuShops) { v -> if (v) nuShops.add(id) else nuShops.remove(id) }) }
        if (nuErr.isNotBlank()) f.addView(text("⚠️ $nuErr", 13f, "#B3261E", true).apply { setPadding(dp(4), dp(8), dp(4), 0) })
        f.addView(button(if (nuBusy) "بيعمل الأكونت…" else "اعمل الأكونت") {
            if (nuBusy) return@button
            nuBusy = true; nuErr = ""; render()
            val n = nuName; val em = nuEmail; val pw = nuPass; val sh = nuShops.toList()
            bg({ Users.create(this, n, em, pw, sh) }) { e ->
                nuBusy = false
                if (e != null) { nuErr = e; render(); return@bg }
                toast("✓ اتعمل أكونت $n · ابعتله الإيميل والباسورد"); nuName = ""; nuEmail = ""; nuPass = ""; nuShops.clear(); usersAt = System.currentTimeMillis(); render()
            }
        }.apply { layoutParams = LinearLayout.LayoutParams(-1, dp(52)).apply { topMargin = dp(14) } })
        root.addView(f)

        section(if (usersLoading) "👥 الأكونتات اللي عملتها · بيتحدّث…" else "👥 الأكونتات اللي عملتها")
        val list = objs(Users.cached(this))
        val box = card()
        if (list.isEmpty()) box.addView(text(if (usersLoading) "بنجيبهم…" else "لسه معملتش أكونتات من هنا", 13f, MUTED))
        list.forEachIndexed { i, u ->
            if (i > 0) box.addView(View(this).apply { setBackgroundColor(col(LINE)); layoutParams = LinearLayout.LayoutParams(-1, dp(1)).apply { topMargin = dp(8) } })
            val off = u.optBoolean("disabled")
            box.addView(LinearLayout(this).apply {
                orientation = LinearLayout.HORIZONTAL; layoutDirection = View.LAYOUT_DIRECTION_RTL; gravity = Gravity.CENTER_VERTICAL; setPadding(0, dp(8), 0, 0); alpha = if (off) 0.6f else 1f
                addView(TextView(this@MainActivity).apply { text = u.optString("name").trim().take(1).ifBlank { "👤" }; textSize = 16f; gravity = Gravity.CENTER; setTypeface(typeface, Typeface.BOLD); setTextColor(Color.parseColor(T.main))
                    background = GradientDrawable().apply { shape = GradientDrawable.OVAL; setColor(Color.parseColor(T.mainSoft)) }; layoutParams = LinearLayout.LayoutParams(dp(42), dp(42)).apply { marginEnd = dp(10) } })
                addView(LinearLayout(this@MainActivity).apply { orientation = LinearLayout.VERTICAL; layoutParams = LinearLayout.LayoutParams(0, -2, 1f)
                    addView(text(u.optString("name") + if (off) "  · متوقف" else "", 15f, if (off) "#B3261E" else INK, true))
                    addView(text(u.optString("email"), 11.5f, MUTED).apply { textDirection = View.TEXT_DIRECTION_LTR; gravity = Gravity.START })
                    val br = u.optJSONArray("shopIds")?.let { a -> (0 until a.length()).map { names[a.getString(it)] ?: "فرع تاني" } } ?: emptyList()
                    addView(text("📍 " + br.joinToString("، ") + if (!u.optBoolean("mine")) " · عمله ${u.optString("by")}" else "", 11.5f, MUTED))
                })
                addView(pill(if (off) "▶ رجّعه" else "⏸ وقّفه", if (off) T.mainSoft else "#FDE7E7", if (off) T.main else "#B3261E", 12f).apply { setPadding(dp(12), dp(6), dp(12), dp(6))
                    setOnClickListener {
                        AlertDialog.Builder(this@MainActivity).setMessage(if (off) "ترجّع أكونت ${u.optString("name")}؟" else "توقّف أكونت ${u.optString("name")}؟ مش هيقدر يدخل تطبيق الورديات ولا مدقق Owners.")
                            .setPositiveButton("أيوه") { _, _ -> toast("بيحفظ…"); bg({ Users.setDisabled(this@MainActivity, u.optString("id"), !off) }) { e -> toast(e ?: if (off) "✓ رجع" else "✓ اتوقف"); render() } }
                            .setNegativeButton("لأ", null).show()
                    } })
            })
        }
        box.addView(TextView(this).apply { text = "↻ حدّث القايمة"; textSize = 12.5f; setTextColor(col(BLUE)); gravity = Gravity.CENTER; setPadding(0, dp(14), 0, dp(2)); setOnClickListener { loadUsers() } })
        root.addView(box)
        root.addView(text("تقدر تعمل مديرين بس (مش أونر ولا إدارة). لو عاوز تغيّر فروع حد أو باسورده كلّم دعم مدقق.", 11.5f, FAINT).apply { setPadding(dp(6), dp(12), dp(6), 0) })
    }

    private var showPerms = false
    private val money = DecimalFormat("#,##0.##", java.text.DecimalFormatSymbols(Locale.US))
    private fun j(o: JSONObject?, k: String) = o?.optJSONArray(k) ?: JSONArray()
    private fun objs(a: JSONArray) = (0 until a.length()).map { a.getJSONObject(it) }
    private fun ago(ms: Double): String {
        val m = ((System.currentTimeMillis() - ms) / 60_000).toInt().coerceAtLeast(0)
        return if (m < 60) "$m د" else "${m / 60} س ${m % 60} د"
    }
    private fun openShifts() = runCatching { startActivity(Intent(Intent.ACTION_VIEW, Uri.parse("https://ekotb55-code.github.io/modaqqeq-shifts/#wallet"))) }

    // ── الصفحة الرئيسية: التنبيهات + الملخصات ──
    private fun home() {
        val data = Home.cached(this)
        val all = objs(j(data, "shops"))
        val sel = Home.shop(this).takeIf { id -> all.any { it.optString("id") == id } } ?: ""
        val shops = if (sel.isEmpty()) all else all.filter { it.optString("id") == sel }
        val multi = sel.isEmpty() && all.size > 1
        val tag = { s: JSONObject -> if (multi) " · ${s.optString("name")}" else "" }

        val at = data?.optLong("at") ?: 0
        hero(at, shops)
        if (Asst.intro(this)) root.addView(asstIntro())
        if (data == null) return
        if (all.isEmpty()) { root.addView(text("مفيش محلات على الأكونت ده", 13f, MUTED)); return }
        if ("abo" in Home.cards(this)) aboHome()

        // نفس التحويل ممكن يكون له نسخة في كل فرع على نفس الحساب: نعدّه مرة واحدة
        val seen = HashSet<String>()
        val wall = shops.flatMap { s -> objs(j(s, "wallet")).map { it to s } }.filter { (x, _) -> val g = x.optString("group"); g.isEmpty() || seen.add(g) }

        // 🔔 التنبيهات
        val alerts = mutableListOf<String>()
        val min = Home.shortageMin(this); val hrs = Home.longHours(this)
        val today = data.optString("today"); val yest = data.optString("yesterday")
        wall.filter { it.first.optString("status") == "big" }.forEach { (x, s) -> alerts += "⚠️ تحويل كبير ${money.format(x.optDouble("amount"))} ج${x.optString("from").let { if (it.isNotBlank()) " من $it" else "" }} مستني قرارك${tag(s)}" }
        wall.filter { it.first.optString("status") == "claimed" && !it.first.optBoolean("bankOk", true) }.forEach { (x, s) -> alerts += "❓ الكاشير أكّد تحويل ${money.format(x.optDouble("amount"))} ج ومفيش رسالة بنك${tag(s)}" }
        shops.forEach { s ->
            objs(j(s, "ledger")).filter { it.optString("kind") == "shortage" && it.optDouble("amount") >= min && it.optString("day") in listOf(today, yest) }
                .forEach { alerts += "🔴 عجز ${money.format(it.optDouble("amount"))} ج في وردية ${it.optString("cashier")}${if (it.optString("day") == yest) " (امبارح)" else ""}${tag(s)}" }
            objs(j(s, "open")).filter { it.optDouble("at") > 0 && System.currentTimeMillis() - it.optDouble("at") > hrs * 3_600_000.0 }
                .forEach { alerts += "⏰ وردية ${it.optString("cashier")} مفتوحة من ${ago(it.optDouble("at"))}${tag(s)}" }
        }
        if (alerts.isNotEmpty()) {
            val box = card().apply { background = GradientDrawable().apply { cornerRadius = dp(24).toFloat(); setColor(col("#FFF1F0")); setStroke(dp(2), col("#FFC9C4")) } }
            box.addView(text("🔔 تنبيهات (${alerts.size})", 16f, "#B3261E", true))
            alerts.forEach { a -> box.addView(text(a, 14f, INK).apply { setPadding(0, dp(8), 0, 0) }) }
            box.addView(text("دوس هنا تفتح تطبيق الورديات", 11f, FAINT).apply { setPadding(0, dp(6), 0, 0) })
            box.setOnClickListener { openShifts() }
            root.addView(box)
        }

        // 📊 الملخصات
        val chosen = Home.cards(this)
        val tiles = mutableListOf<View>()
        if (Asst.on(this)) tiles += fahimTile().apply { setOnClickListener { openAsst() } }
        val rev = shops.flatMap { objs(j(it, "reviews")) }
        if ("sales" in chosen) {
            val known = rev.filter { !it.isNull("sales") }
            tiles += tile("💰 مبيعات النهارده", if (known.isEmpty()) "—" else money.format(known.sumOf { it.optDouble("sales") }) + " ج",
                if (known.isEmpty()) "لسه مفيش وردية اتراجعت النهارده" else "من ${known.size} وردية اتراجعت", "#B6F000", "").apply { setOnClickListener { go("reviews") } }
        }
        val todayShifts = shops.flatMap { s -> objs(j(s, "shifts")).map { it to s } }
        if ("expenses" in chosen) {
            val exps = todayShifts.flatMap { (sh, _) -> objs(j(sh, "expenses")) }
            val byKind = exps.groupBy { it.optString("kind") }.map { (k, l) -> k to l.sumOf { it.optDouble("amount") } }.sortedByDescending { it.second }.take(3)
            // مصروفات كل وردية النهارده: «وردية فلان: كذا ج»
            val byShift = todayShifts.map { (sh, s) -> Triple(sh.optString("cashier").ifBlank { "كاشير" } + tag(s), objs(j(sh, "expenses")).sumOf { it.optDouble("amount") }, objs(j(sh, "expenses")).size) }
                .filter { it.third > 0 }.sortedByDescending { it.second }
            tiles += tile("🧾 المصروفات", money.format(exps.sumOf { it.optDouble("amount") }) + " ج",
                if (exps.isEmpty()) "لسه مفيش مصروفات النهارده" else "النهارده · ${exps.size} مصروف\n" + byShift.take(4).joinToString("\n") { "وردية ${it.first}: ${money.format(it.second)}" } +
                    (if (byShift.size > 4) "\n+ ${byShift.size - 4} وردية كمان" else "") +
                    (if (byKind.isNotEmpty()) "\nأكبرها: " + byKind.first().let { "${it.first} ${money.format(it.second)}" } else ""), "#FF7A1A", "")
                .apply { setOnClickListener { Expenses.setRange(this@MainActivity, "t"); go("expenses") } }
        }
        if ("diff" in chosen) {
            val led = shops.flatMap { objs(j(it, "ledger")) }
            val sh = led.filter { it.optString("kind") == "shortage" }.sumOf { it.optDouble("amount") }
            val ov = led.filter { it.optString("kind") == "overage" }.sumOf { it.optDouble("amount") }
            // أكبر عجز ظاهر علشان لو فيه رقم غلط (مبيعات اتكتبت غلط مثلًا) يبان على طول
            val top = led.filter { it.optString("kind") == "shortage" }.maxByOrNull { it.optDouble("amount") }
            val topTxt = top?.let { "\nأكبرهم: ${money.format(it.optDouble("amount"))} ج · ${it.optString("cashier")} ${it.optString("day").takeLast(5).split("-").reversed().joinToString("/")}" } ?: ""
            tiles += tile("⚖️ عجز الشهر ده", money.format(sh) + " ج", "زيادة ${money.format(ov)} ج · ${led.size} وردية$topTxt", "#FF7EB0", "").apply { setOnClickListener { go("diffs") } }
        }
        if ("transfers" in chosen) {
            // كل اللي وصل محافظ صاحب المحل (حتى الشخصي) — من غير محافظ المحل اللي بتتسجل لوحدها ومن غير المرفوض
            val got = wall.filter { it.first.optString("dir") != "out" && it.first.optString("status") !in listOf("auto", "rejected") }.map { it.first }
            val sum = { l: List<JSONObject> -> money.format(l.sumOf { it.optDouble("amount") }) }
            val shopSide = got.filter { it.optString("status") in listOf("approved", "claimed") }
            val pers = got.filter { it.optString("status") == "personal" }
            val rest = got.filter { it.optString("status") !in listOf("approved", "claimed", "personal") }
            val by = got.groupBy { it.optString("w") }.map { (w, l) -> "${Home.walletName(w)}: ${sum(l)}" }
            tiles += tile("📲 وصل للمالك النهارده", sum(got) + " ج",
                if (got.isEmpty()) "لسه مفيش" else "تبع المحل ${sum(shopSide)} · شخصي ${sum(pers)}" + (if (rest.isNotEmpty()) " · لسه ${sum(rest)}" else "") + "\n" + by.joinToString("\n"), "#A07CFF", "")
                .apply { setOnClickListener { go("transfers") } }
        }
        if ("open" in chosen) {
            val o = shops.flatMap { s -> objs(j(s, "open")).map { it to s } }
            val closedN = todayShifts.count { it.first.optString("status") == "closed" }
            val waitN = todayShifts.count { it.first.optString("status") in listOf("submitted", "reviewing", "disputed", "reopened") }
            tiles += tile("🧾 الورديات", "${o.size} مفتوحة", (listOfNotNull(if (waitN > 0) "$waitN مستنية المحاسب" else null, if (closedN > 0) "$closedN اتقفلت" else null).joinToString(" · ").ifBlank { "النهارده" }) + "\n" +
                o.joinToString("\n") { (x, s) -> "${x.optString("cashier")} · من ${ago(x.optDouble("at"))}${tag(s)}" }, "#1565D8", "")
                .apply { setOnClickListener { go("shifts") } }
        }
        if ("balances" in chosen) {
            val last = HashMap<String, JSONObject>()
            shops.forEach { s -> objs(j(s, "wallet")).filter { !it.isNull("bal") }.forEach { x ->
                val k = x.optString("w") + (if (multi) "|" + s.optString("name") else "")
                if ((last[k]?.optDouble("atMs") ?: -1.0) < x.optDouble("atMs")) last[k] = JSONObject(x.toString()).put("_shop", s.optString("name"))
            } }
            val tf = SimpleDateFormat("h:mm a", Locale.forLanguageTag("ar-EG-u-nu-latn"))
            tiles += tile("🏦 رصيد المحافظ", if (last.isEmpty()) "—" else "${last.size} محفظة",
                if (last.isEmpty()) "مفيش رسايل فيها رصيد النهارده" else last.values.joinToString("\n") { "${Home.walletName(it.optString("w"))}${if (multi) " · " + it.optString("_shop") else ""}: ${money.format(it.optDouble("bal"))} ج · ${tf.format(Date(it.optDouble("atMs").toLong()))}" },
                "#1B7F3B", "").apply { setOnClickListener { go("wallets") } }
        }
        if ("purchases" in chosen) {
            val pd = Purchases.cached(this)
            val today = Home.dayKey(System.currentTimeMillis())
            val ids = shops.map { it.optString("id") }.toSet()
            val pl = objs(j(pd, "list")).filter { Purchases.dayOf(it.optString("createdAt")) == today && (it.optString("shopId") in ids || (sel.isEmpty() && it.optString("shopId").isEmpty())) }
            val wait = pl.count { Purchases.pending(it.optString("status")) }
            tiles += tile("🛒 مشتريات النهارده", if (pd == null) "—" else money.format(pl.sumOf { it.optDouble("total") }) + " ج",
                if (pd == null) "دوس ↻ علشان تتجاب" else if (pl.isEmpty()) "مفيش فواتير اترفعت النهارده" else "${pl.size} فاتورة" + if (wait > 0) " · $wait لسه مدخلتش السيستم" else " · كلها اتدخلت ✓",
                "#FFC400", "").apply { setOnClickListener { go("purchases") } }
        }
        if ("loads" in chosen && Loads.ever(this)) {
            val ld = Loads.cached(this)
            val today = Home.dayKey(System.currentTimeMillis())
            val ll = objs(j(ld, "list")).filter { it.optString("date") == today }
            val open = ll.count { it.optString("status") != "done" }
            tiles += tile("🚚 التحميل والتفريغ", if (ld == null) "—" else "${ll.size} طلب",
                if (ld == null) "دوس ↻ علشان تتجاب" else if (ll.isEmpty()) "مفيش طلبات النهارده" else if (open > 0) "$open لسه ما اتعتمدتش" else "كلها اتعتمدت ✓",
                "#1565D8", "").apply { setOnClickListener { go("loads") } }
        }
        if ("mine" in chosen && MyAccounts.hasAny(this)) {
            val md = MyAccounts.cached(this)
            val ids = shops.map { it.optString("id") }.toSet()
            val accs = objs(j(md, "shops")).filter { it.optString("shopId") in ids }
            val last = MyAccounts.rows(md).firstOrNull { it.optString("shopId") in ids }
            tiles += tile("💼 حسابي في المحلات", if (md == null) "—" else if (accs.size == 1 && !accs[0].isNull("balance")) money.format(accs[0].optDouble("balance")) + " ج" else "${accs.size} حساب",
                if (md == null) "دوس ↻ علشان يتجاب" else (if (accs.size > 1) accs.joinToString("\n") { "${it.optString("shopName")}: ${if (it.isNull("balance")) "—" else money.format(it.optDouble("balance"))}" } + "\n" else "رصيدك في البدر\n") +
                    (last?.let { "آخرها: ${MyAccounts.verb(it)} ${money.format(MyAccounts.amount(it))}" } ?: "مفيش عمليات آخر ${MyAccounts.days(this)} أيام"),
                "#A07CFF", "").apply { setOnClickListener { go("mine") } }
        } else if ("mine" in chosen && Account.role(this) == "owner") {
            tiles += tile("💼 حسابي في المحلات", "اربطه", "ليك حساب عميل في البدر بتاع محلاتك؟ اربطه وأي عملية عليه هتبانلك", "#A07CFF", "")
                .apply { setOnClickListener { go("set_mine") } }
        }
        if ("fin" in chosen) finTile()?.let { tiles += it }
        if ("removed" in chosen) tiles += removedTile()
        if ("charts" in chosen) tiles += tile("📈 الرسوم البيانية", Charts.DAYS.firstOrNull { it.first == Charts.days(this) }?.second ?: "",
            "المبيعات طالعة ولا نازلة، عجوزات الكاشيرية، والمصروفات · دوس تشوف", "#A07CFF", "").apply { setOnClickListener { go("charts") } }
        root.clipChildren = false   // فهيم أفندي طالع برا إطار الكارت بتاعه
        tiles.chunked(2).forEach { pair ->
            val row = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL; layoutDirection = View.LAYOUT_DIRECTION_RTL; setPadding(0, dp(10), 0, 0); clipChildren = false; clipToPadding = false }
            pair.forEachIndexed { i, v -> row.addView(v, LinearLayout.LayoutParams(0, -1, 1f).apply { if (i == 1) marginStart = dp(10) }) }
            if (pair.size == 1) row.addView(View(this), LinearLayout.LayoutParams(0, 1, 1f).apply { marginStart = dp(10) })
            root.addView(row)
        }
        if (tiles.isEmpty()) root.addView(text("مفيش ملخصات مختارة · ☰ ← 🎨 الشاشة واختار", 13f, MUTED))
    }

    // ── 📲 التحويلات ──
    private var loadingTr = false
    private var trErr: String? = null
    private var undo: Pair<String, () -> String?>? = null   // آخر قرار، علشان «تراجع»
    private fun refreshTransfers(say: Boolean) {
        if (loadingTr) return
        loadingTr = true; if (page == "transfers") render()
        bg({ Transfers.load(this) }) { e -> loadingTr = false; trErr = e; if (say && e == null) toast("اتحدّثت ✓"); render() }
    }
    // يعمل القرار، يحدّث القايمة، ويطلّع «تراجع» لمدة 8 ثواني
    private fun act(work: () -> String?, done: String, back: (() -> String?)?) {
        toast("بيحفظ…")
        bg(work) { e ->
            if (e != null) { toast(e); return@bg }
            undo = if (back != null) done to back else null
            val mine = undo
            Handler(Looper.getMainLooper()).postDelayed({ if (undo === mine) { undo = null; render() } }, 8000)
            refreshTransfers(false)
        }
    }

    // ── شكل الصفحة: كروت بيضا ناعمة، وألوان كل محفظة ──
    private fun round(color: String, r: Int = 20) = GradientDrawable().apply { cornerRadius = dp(r).toFloat(); setColor(col(color)) }
    private fun pill(t: String, bg: String, fg: String, size: Float = 11.5f) = TextView(this).apply {
        text = t; textSize = size; setTextColor(col(fg)); setTypeface(typeface, Typeface.BOLD)
        background = round(bg, 99); setPadding(dp(9), dp(3), dp(9), dp(3))
        layoutParams = LinearLayout.LayoutParams(-2, -2).apply { marginEnd = dp(6); topMargin = dp(5) }
    }
    private fun walletLook(w: String): Triple<IntArray, String, String> = when {   // ألوان، اختصار، لون فاتح
        w == "insta2" -> Triple(intArrayOf(Color.parseColor("#2B1650"), Color.parseColor("#C2549A")), "IP", "#F0E6FF")
        w.startsWith("insta") -> Triple(intArrayOf(Color.parseColor("#4A1F7A"), Color.parseColor("#F0653A")), "IP", "#F3E8FF")
        w == "vf2" -> Triple(intArrayOf(Color.parseColor("#5C0010"), Color.parseColor("#F0567A")), "VF", "#FFE3EA")
        w.startsWith("vf") -> Triple(intArrayOf(Color.parseColor("#B30000"), Color.parseColor("#FF4D4D")), "VF", "#FFE5E5")
        w == "nbe" -> Triple(intArrayOf(Color.parseColor("#0B4F2E"), Color.parseColor("#8CC63F")), "NBE", "#E3F5E8")
        else -> Triple(intArrayOf(Color.parseColor("#1565D8"), Color.parseColor("#42A5F5")), "₤", "#E3F0FF")
    }
    // اختيارات صغيرة جنب بعض (بتتزحلق لو كتير)
    private fun chipRow(opts: List<Pair<String, String>>, sel: String, pick: (String) -> Unit) {
        val sc = android.widget.HorizontalScrollView(this).apply { isHorizontalScrollBarEnabled = false; layoutDirection = View.LAYOUT_DIRECTION_RTL }
        val row = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL; layoutDirection = View.LAYOUT_DIRECTION_RTL; setPadding(0, dp(8), 0, 0) }
        opts.forEach { (k, l) ->
            val on = k == sel
            row.addView(TextView(this).apply {
                text = l; textSize = 13.5f; gravity = Gravity.CENTER; setTypeface(typeface, if (on) Typeface.BOLD else Typeface.NORMAL)
                setTextColor(col(if (on) "#FFFFFF" else INK)); background = round(if (on) BLUE else CARD, 99)
                setPadding(dp(16), dp(8), dp(16), dp(8)); setOnClickListener { pick(k) }
                layoutParams = LinearLayout.LayoutParams(-2, -2).apply { marginEnd = dp(6) }
            })
        }
        sc.addView(row); root.addView(sc)
    }
    private var showAllDone = false
    private var trCat = ""
    // أيقونة تطبيق المحفظة نفسه (InstaPay / الأهلي / فودافون كاش) من الموبايل — لو مش متسطب، الدايرة الملونة
    private val iconCache = HashMap<String, android.graphics.drawable.Drawable?>()
    private fun walletIcon(w: String): android.graphics.drawable.Drawable? = iconCache.getOrPut(w) {
        val want = if (w.startsWith("insta")) "insta" else if (w.startsWith("vf")) "vf" else w
        val pkg = Store.conns(this).firstOrNull { it.wallet.startsWith(want) && it.apps.isNotEmpty() }?.apps?.firstOrNull()
            ?: Defaults.apps(this, w).firstOrNull()?.first
        pkg?.let { runCatching { packageManager.getApplicationIcon(it) }.getOrNull() }
    }
    // أيقونة من غير خلفية (القايمة، التحديث…)
    private fun iconBtn(t: String, onClick: () -> Unit) = TextView(this).apply {
        text = t; textSize = 22f; gravity = Gravity.CENTER; setTextColor(col(INK))
        val tv = android.util.TypedValue(); context.theme.resolveAttribute(android.R.attr.selectableItemBackgroundBorderless, tv, true); setBackgroundResource(tv.resourceId)
        layoutParams = LinearLayout.LayoutParams(dp(44), dp(44)); setOnClickListener { onClick() }
    }
    // فلتر في سطر واحد: «النهارده ▾» ولما تدوس عليه تختار
    private fun dropChip(opts: List<Pair<String, String>>, sel: String, pick: (String) -> Unit) = TextView(this).apply {
        val cur = opts.firstOrNull { it.first == sel } ?: opts.first()
        val active = cur.first != opts.first().first
        text = cur.second + "  ▾"; textSize = 13f; setTypeface(typeface, Typeface.BOLD); gravity = Gravity.CENTER
        setTextColor(col(if (active) "#FFFFFF" else INK)); background = round(if (active) BLUE else CARD, 99)
        setPadding(dp(14), dp(8), dp(14), dp(8))
        layoutParams = LinearLayout.LayoutParams(-2, -2).apply { marginEnd = dp(6) }
        setOnClickListener { v ->
            val m = android.widget.PopupMenu(this@MainActivity, v)
            opts.forEachIndexed { i, (_, l) -> m.menu.add(0, i, i, (if (opts[i].first == cur.first) "✓  " else "") + l) }
            m.setOnMenuItemClickListener { pick(opts[it.itemId].first); true }
            m.show()
        }
    }
    private fun filterRow(views: List<View>) {
        val sc = android.widget.HorizontalScrollView(this).apply { isHorizontalScrollBarEnabled = false; layoutDirection = View.LAYOUT_DIRECTION_RTL }
        val row = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL; layoutDirection = View.LAYOUT_DIRECTION_RTL; setPadding(0, dp(10), 0, 0) }
        views.forEach { row.addView(it) }
        sc.addView(row); root.addView(sc)
    }
    private fun title(t: String, sub: String, onRefresh: () -> Unit, loading: Boolean) {
        val head = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL; layoutDirection = View.LAYOUT_DIRECTION_RTL; gravity = Gravity.CENTER_VERTICAL; setPadding(dp(2), dp(14), 0, 0) }
        head.addView(LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL; layoutParams = LinearLayout.LayoutParams(0, -2, 1f)
            addView(text(t, 21f, INK, true)); if (sub.isNotBlank()) addView(text(sub, 11.5f, MUTED))
        })
        head.addView(iconBtn(if (loading) "⏳" else "↻") { onRefresh() }.apply { setTextColor(col(BLUE)) })
        root.addView(head)
    }

    private fun transfers() {
        val data = Transfers.cached(this)
        val at = data?.optLong("at") ?: 0
        title("التحويلات", when {
            loadingTr -> "بيتحدّث…"
            at > 0 -> "آخر تحديث " + SimpleDateFormat("h:mm a", Locale.forLanguageTag("ar-EG-u-nu-latn")).format(Date(at)) + (trErr?.let { " · ⚠️ $it" } ?: "")
            else -> trErr ?: ""
        }, { refreshTransfers(true) }, loadingTr)
        val shopsAll = objs(j(data, "shops"))
        val raw = objs(j(data, "list"))
        val wallets = raw.map { it.optString("wallet") }.distinct()
        val selShop = Home.shop(this).takeIf { id -> shopsAll.any { it.optString("id") == id } } ?: ""
        // الفلاتر كلها في سطر واحد
        filterRow(listOfNotNull(
            dropChip(listOf("1" to "النهارده", "2" to "من امبارح", "7" to "آخر 7 أيام"), Transfers.days(this).toString()) { Transfers.setDays(this, it.toInt()); refreshTransfers(false) },
            if (wallets.size > 1) dropChip(listOf("" to "كل المحافظ") + wallets.map { it to Home.walletName(it) }, Transfers.wallet(this)) { Transfers.setWallet(this, it); render() } else null,
        ))

        undo?.let { (t, back) ->
            val bar = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL; gravity = Gravity.CENTER_VERTICAL; background = round(INK, 18); setPadding(dp(16), dp(8), dp(8), dp(8))
                layoutParams = LinearLayout.LayoutParams(-1, -2).apply { topMargin = dp(12) } }
            bar.addView(text("✓ $t", 14f, "#FFFFFF", true).apply { layoutParams = LinearLayout.LayoutParams(0, -2, 1f) })
            bar.addView(TextView(this).apply { text = "تراجع"; textSize = 14f; setTypeface(typeface, Typeface.BOLD); setTextColor(col("#C6FF1A")); setPadding(dp(14), dp(8), dp(14), dp(8))
                setOnClickListener { undo = null; act(back, "رجع زي ما كان", null) } })
            root.addView(bar)
        }
        if (data == null) { if (!loadingTr) refreshTransfers(false); return }

        val shopName = shopsAll.associate { it.optString("id") to it.optString("name") }
        val wf = Transfers.wallet(this)
        val filtered = raw.filter { (wf.isEmpty() || it.optString("wallet") == wf) && (selShop.isEmpty() || it.optString("shopId") == selShop) }
        val groups = filtered.groupBy { it.optString("group").ifBlank { it.optString("_id") } }.values.map { copies ->
            (copies.firstOrNull { it.optString("status") in listOf("claimed", "rejected", "approved") } ?: copies.first()) to copies
        }
        val now = System.currentTimeMillis().toDouble()
        fun tm(x: JSONObject, k: String) = x.optDouble(k, 0.0).takeIf { it > 0 } ?: x.optDouble("atMs", 0.0)
        fun win(x: JSONObject): Double { val m = x.optDouble("windowMin", 60.0); return if (m == 0.0) 36 * 3_600_000.0 else (if (m > 0) m else 60.0) * 60_000 }
        fun live(x: JSONObject) = x.optString("status") == "new" && tm(x, "releasedAtMs") > now - win(x)
        val newest = { k: String -> compareByDescending<Pair<JSONObject, List<JSONObject>>> { tm(it.first, k) } }
        val lLive = groups.filter { live(it.first) }.sortedWith(newest("releasedAtMs"))
        val lBig = groups.filter { it.first.optString("status") == "big" }.sortedWith(newest("atMs"))
        val lClaim = groups.filter { it.first.optString("status") == "claimed" }.sortedWith(newest("claimedAtMs"))
        val lDone = groups.filter { it.first.optString("status") in listOf("approved", "rejected", "personal", "expired") || (it.first.optString("status") == "new" && !live(it.first)) }.sortedWith(newest("atMs"))

        // ملخص الفترة: اللي وصل، تبع المحل، شخصي
        val got = groups.map { it.first }.filter { it.optString("status") != "rejected" }
        val sumOf = { l: List<JSONObject> -> l.sumOf { it.optDouble("amount") } }
        val shopSide = got.filter { it.optString("status") in listOf("approved", "claimed") }
        val pers = got.filter { it.optString("status") == "personal" }
        val stats = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL; layoutDirection = View.LAYOUT_DIRECTION_RTL; setPadding(0, dp(12), 0, 0) }
        listOf(Triple("وصل", got, intArrayOf(Color.parseColor("#1565D8"), Color.parseColor("#5B8CFF"))),
            Triple("تبع المحل", shopSide, intArrayOf(Color.parseColor("#1B7F3B"), Color.parseColor("#4CC37A"))),
            Triple("شخصي", pers, intArrayOf(Color.parseColor("#5B2A9E"), Color.parseColor("#C2549A")))).forEachIndexed { i, (l, list, cols) ->
            val key = listOf("all", "shop", "pers")[i]; val on = trCat == key
            stats.addView(LinearLayout(this).apply {
                orientation = LinearLayout.VERTICAL; setPadding(dp(12), dp(10), dp(12), dp(10))
                background = GradientDrawable(GradientDrawable.Orientation.TL_BR, cols).apply { cornerRadius = dp(20).toFloat(); if (on) setStroke(dp(3), col("#C6FF1A")) }
                addView(text((if (on) "✓ " else "") + l, 12f, "#E6FFFFFF", true))
                addView(text(Transfers.money(sumOf(list)), 19f, "#FFFFFF", true))
                addView(text("${list.size} تحويل · اعرضهم", 11f, "#E6FFFFFF"))
                setOnClickListener { trCat = if (on) "" else key; showAllDone = false; render() }
            }, LinearLayout.LayoutParams(0, -2, 1f).apply { if (i > 0) marginStart = dp(8) })
        }
        root.addView(stats)
        // 📅 كل يوم: وصل كام، منهم تبع المحل كام وشخصي كام
        if (Transfers.days(this) > 1) {
            val byDay = groups.map { it.first }.filter { it.optString("status") != "rejected" }.groupBy { it.optString("day") }.toSortedMap(compareByDescending { it })
            if (byDay.isNotEmpty()) root.addView(card().apply {
                addView(text("📅 كل يوم", 15f, INK, true))
                val dayF = SimpleDateFormat("EEEE d/M", Locale.forLanguageTag("ar-EG-u-nu-latn"))
                val today = Home.dayKey(System.currentTimeMillis()); val yest = Home.dayKey(System.currentTimeMillis() - 86_400_000)
                byDay.forEach { (d, l) ->
                    val label = when (d) { today -> "النهارده"; yest -> "امبارح"; else -> runCatching { dayF.format(SimpleDateFormat("yyyy-MM-dd", Locale.US).parse(d)!!) }.getOrDefault(d) }
                    val shopN = l.filter { it.optString("status") in listOf("approved", "claimed") }.sumOf { it.optDouble("amount") }
                    val persN = l.filter { it.optString("status") == "personal" }.sumOf { it.optDouble("amount") }
                    addView(LinearLayout(this@MainActivity).apply { orientation = LinearLayout.HORIZONTAL; layoutDirection = View.LAYOUT_DIRECTION_RTL; gravity = Gravity.CENTER_VERTICAL; setPadding(0, dp(9), 0, dp(9))
                        addView(LinearLayout(this@MainActivity).apply { orientation = LinearLayout.VERTICAL; layoutParams = LinearLayout.LayoutParams(0, -2, 1f)
                            addView(text(label, 14f, INK, true))
                            addView(text("تبع المحل ${Transfers.money(shopN)} · شخصي ${Transfers.money(persN)} · ${l.size} تحويل", 11.5f, MUTED)) })
                        addView(text(Transfers.money(l.sumOf { it.optDouble("amount") }) + " ج", 16f, BLUE, true)) })
                    addView(View(this@MainActivity).apply { setBackgroundColor(col(LINE)); layoutParams = LinearLayout.LayoutParams(-1, dp(1)) })
                }
            })
        }

        val tf = SimpleDateFormat("h:mm a", Locale.forLanguageTag("ar-EG-u-nu-latn"))
        fun twin(x: JSONObject) = groups.any { (y, _) -> y !== x && y.optString("wallet") == x.optString("wallet") && y.optDouble("amount") == x.optDouble("amount") &&
            y.optString("status") !in listOf("rejected", "personal") && Math.abs(y.optDouble("atMs") - x.optDouble("atMs")) < 45 * 60_000 }

        // سطر التحويل: دايرة بلون المحفظة، الاسم والوقت، المبلغ كبير، والحالة شارة ملونة
        fun row(x: JSONObject, copies: List<JSONObject>, btns: List<Triple<String, String, () -> Unit>>, fresh: Boolean = false) {
            val w = x.optString("wallet"); val (cols, abbr, soft) = walletLook(w)
            val box = LinearLayout(this).apply {
                orientation = LinearLayout.VERTICAL; setPadding(dp(12), dp(10), dp(12), dp(10))
                background = GradientDrawable().apply { cornerRadius = dp(18).toFloat(); setColor(col(CARD)); if (fresh) setStroke(dp(2), col("#C6FF1A")) }
                layoutParams = LinearLayout.LayoutParams(-1, -2).apply { topMargin = dp(6) }
            }
            // سطر ١: الدايرة · الاسم · المبلغ
            val line = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL; layoutDirection = View.LAYOUT_DIRECTION_RTL; gravity = Gravity.CENTER_VERTICAL }
            val ic = walletIcon(w)
            line.addView(if (ic != null) ImageView(this).apply { setImageDrawable(ic); layoutParams = LinearLayout.LayoutParams(dp(38), dp(38)).apply { marginEnd = dp(10) } }
            else TextView(this).apply {
                text = abbr; textSize = if (abbr.length > 2) 9.5f else 11.5f; setTypeface(typeface, Typeface.BOLD); setTextColor(Color.WHITE); gravity = Gravity.CENTER
                background = GradientDrawable(GradientDrawable.Orientation.TL_BR, cols).apply { shape = GradientDrawable.OVAL }
                layoutParams = LinearLayout.LayoutParams(dp(36), dp(36)).apply { marginEnd = dp(10) }
            })
            val mid = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL; layoutParams = LinearLayout.LayoutParams(0, -2, 1f) }
            mid.addView(text(x.optString("fromName").ifBlank { "عميل" }, 14.5f, INK, true).apply { maxLines = 1; ellipsize = android.text.TextUtils.TruncateAt.END })
            val shopTxt = if (shopsAll.size > 1) " · " + copies.mapNotNull { shopName[it.optString("shopId")] }.distinct().joinToString("، ") else ""
            mid.addView(text("${Home.walletName(w)} · ${tf.format(Date(x.optDouble("atMs").toLong()))}$shopTxt", 11.5f, MUTED).apply { maxLines = 1; ellipsize = android.text.TextUtils.TruncateAt.END })
            line.addView(mid)
            line.addView(text(Transfers.money(x.optDouble("amount")) + " ج", 16.5f, INK, true).apply { setPadding(dp(8), 0, 0, 0) })
            box.addView(line)
            // سطر ٢: الحالة والشارات، والزرار في نفس السطر
            val st = x.optString("status")
            val by = x.optString("decidedByName").let { if (it.contains("الإشعار")) "من الإشعار" else it }
            val tags = mutableListOf<View>()
            fun tag(t: String, bg: String, fg: String) { tags += pill(t, bg, fg, 10.5f).apply { setPadding(dp(8), dp(2), dp(8), dp(2)) } }
            when {
                live(x) -> tag("⏳ ظاهر للكاشير", "#FFF3D6", "#8A5A00")
                st == "big" -> tag("⚠️ مستني قرارك", "#FFE3E3", "#B3261E")
                st == "claimed" -> tag("✋ ${x.optString("claimedByName")} · فاتورة ${x.optString("claimInvoice").ifBlank { "—" }}", "#E3F0FF", "#1565D8")
                st == "approved" -> tag("✓ تبع المحل" + (x.optString("claimedByName").takeIf { it.isNotBlank() }?.let { " · $it" } ?: ""), "#E3F7E8", "#1B7F3B")
                st == "rejected" -> tag("✗ مرفوض", "#FDE7E7", "#B3261E")
                st == "personal" -> tag("👤 شخصي" + (by.takeIf { it.isNotBlank() }?.let { " · $it" } ?: ""), soft, "#5B2A9E")
                else -> tag("عدّى وقته", CHIP, MUTED)
            }
            if (x.optString("src") == "note" && st !in listOf("personal", "rejected")) {
                if (x.optBoolean("bankOk")) tag("✓ البنك", "#E3F7E8", "#1B7F3B")
                else if (now - x.optDouble("atMs") > 30 * 60_000) tag("⚠️ من غير رسالة بنك", "#FFF3D6", "#8A5A00")
            }
            if (x.optBoolean("late")) tag("⏰ وصل متأخر · تحويل ${Store.hm(x.optDouble("lateMs").toLong())}", "#FFF3D6", "#8A5A00")
            if (twin(x) && st !in listOf("rejected", "personal")) tag("⚠️ ممكن متكرر", "#FFE3E3", "#B3261E")
            val l2 = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL; layoutDirection = View.LAYOUT_DIRECTION_RTL; gravity = Gravity.CENTER_VERTICAL; setPadding(dp(46), dp(4), 0, 0) }
            val tagBox = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL; layoutDirection = View.LAYOUT_DIRECTION_RTL }
            tags.forEach { tagBox.addView(it) }
            l2.addView(android.widget.HorizontalScrollView(this).apply { isHorizontalScrollBarEnabled = false; layoutDirection = View.LAYOUT_DIRECTION_RTL; addView(tagBox) }, LinearLayout.LayoutParams(0, -2, 1f))
            btns.forEach { (l, kind, f) ->
                val (bgc, fg) = when (kind) { "ok" -> "#1B7F3B" to "#FFFFFF"; "no" -> "#FDE7E7" to "#B3261E"; "lime" -> "#C6FF1A" to INK; else -> CHIP to BLUE }
                l2.addView(TextView(this).apply { text = l; textSize = 12.5f; setTypeface(typeface, Typeface.BOLD); setTextColor(col(fg)); gravity = Gravity.CENTER
                    background = round(bgc, 99); setPadding(dp(12), dp(6), dp(12), dp(6)); setOnClickListener { f() }
                    layoutParams = LinearLayout.LayoutParams(-2, -2).apply { marginStart = dp(6); topMargin = dp(4) } })
            }
            box.addView(l2)
            box.alpha = 0f; box.translationY = dp(6).toFloat()
            box.animate().alpha(1f).translationY(0f).setDuration(200).start()
            root.addView(box)
        }
        fun header(t: String, n: Int, hint: String, color: String) {
            val h = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL; layoutDirection = View.LAYOUT_DIRECTION_RTL; gravity = Gravity.CENTER_VERTICAL; setPadding(dp(4), dp(18), dp(4), 0) }
            h.addView(text(t, 16f, color, true))
            h.addView(pill("$n", color, "#FFFFFF", 11f).apply { (layoutParams as LinearLayout.LayoutParams).apply { marginStart = dp(8); topMargin = 0 } })
            if (hint.isNotBlank()) h.addView(text("  $hint", 11.5f, MUTED))
            root.addView(h)
        }
        val personalBtn = { x: JSONObject, cp: List<JSONObject>, from: String -> Triple("👤 شخصي", "", { act({ Transfers.setAll(this, cp, "personal", "اتعلّم شخصي") }, "اتعلّم شخصي") { Transfers.setAll(this, cp, from, "رجع زي ما كان") } }) }

        // دوست على «وصل» / «تبع المحل» / «شخصي»: نعرض التحويلات دي بس
        if (trCat.isNotEmpty()) {
            val pick = groups.filter { g -> val st = g.first.optString("status"); st != "rejected" && when (trCat) { "shop" -> st in listOf("approved", "claimed"); "pers" -> st == "personal"; else -> true } }.sortedWith(newest("atMs"))
            header(when (trCat) { "shop" -> "تبع المحل"; "pers" -> "👤 شخصي"; else -> "كل اللي وصل" }, pick.size, "دوس على الكارت تاني علشان ترجع", BLUE)
            if (pick.isEmpty()) emptyCard("مفيش تحويلات هنا")
            pick.forEach { (x, cp) -> row(x, cp, emptyList()) }
            return
        }
        if (lLive.isEmpty() && lBig.isEmpty() && lClaim.isEmpty()) root.addView(LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL; gravity = Gravity.CENTER; background = round(CARD, 22); setPadding(dp(16), dp(18), dp(16), dp(18))
            layoutParams = LinearLayout.LayoutParams(-1, -2).apply { topMargin = dp(14) }
            addView(text("✓  مفيش حاجة مستنياك دلوقتي", 15f, "#1B7F3B", true).apply { gravity = Gravity.CENTER })
        })
        if (lBig.isNotEmpty()) { header("⚠️ مستنية قرارك", lBig.size, "أكبر من الحد", "#B3261E")
            lBig.forEach { (x, cp) -> row(x, cp, listOfNotNull(Triple("للكاشير", "ok", { act({ Transfers.setAll(this, cp, "new", "اتبعت للكاشيرية", release = true) }, "اتبعت للكاشيرية") { Transfers.setAll(this, cp, "big", "رجع زي ما كان") } }),
                if (x.optBoolean("allowPersonal", true)) personalBtn(x, cp, "big") else null)) } }
        if (lClaim.isNotEmpty()) { header("✋ أكّدها الكاشير", lClaim.size, "طابقها بالفاتورة", "#1565D8")
            lClaim.forEach { (x, cp) -> row(x, cp, listOf(
                Triple("✓ تبع المحل", "ok", { act({ Transfers.setOne(this, x, "approved", "اتعلّم تبع المحل") }, "اتعلّم تبع المحل") { Transfers.setOne(this, x, "claimed", "رجع زي ما كان") } }),
                Triple("✗ مش بتاعه", "no", {
                    AlertDialog.Builder(this).setMessage("ترفض ${Transfers.money(x.optDouble("amount"))} ج اللي ${x.optString("claimedByName")} أكّده؟ المبلغ هيبقى على الكاشير.")
                        .setPositiveButton("أيوه ارفضه") { _, _ -> act({ Transfers.refuse(this, x, false) }, "اترفض · المبلغ بقى على الكاشير") { Transfers.refuse(this, x, true) } }
                        .setNegativeButton("لأ", null).show()
                }))) } }
        if (lLive.isNotEmpty()) { header("⏳ وصلت دلوقتي", lLive.size, "ظاهرة للكاشيرية", "#8A5A00")
            lLive.forEach { (x, cp) -> row(x, cp, if (x.optBoolean("allowPersonal", true)) listOf(personalBtn(x, cp, "new").copy(second = "lime")) else emptyList(), fresh = now - tm(x, "releasedAtMs") < 5 * 60_000) } }

        // اللي خلص: متقسم بالأيام، وأول 15 بس لحد ما تطلب الباقي
        if (lDone.isNotEmpty()) {
            header("اللي خلص", lDone.size, "", MUTED)
            val dayF = SimpleDateFormat("EEEE d/M", Locale.forLanguageTag("ar-EG-u-nu-latn"))
            val today = Home.dayKey(System.currentTimeMillis()); val yest = Home.dayKey(System.currentTimeMillis() - 86_400_000)
            var lastDay = ""
            (if (showAllDone) lDone else lDone.take(15)).forEach { (x, cp) ->
                val d = x.optString("day")
                if (d != lastDay) { lastDay = d
                    root.addView(text(when (d) { today -> "النهارده"; yest -> "امبارح"; else -> dayF.format(Date(x.optDouble("atMs").toLong())) }, 12.5f, MUTED, true).apply { setPadding(dp(6), dp(12), dp(6), 0) }) }
                val st = x.optString("status")
                val b: Triple<String, String, () -> Unit>? = when (st) {
                    "approved" -> Triple("↩ رجّعه", "", { act({ Transfers.setOne(this, x, "claimed", "رجع لـ«أكّدها الكاشير»") }, "رجع لـ«أكّدها الكاشير»", null) })
                    "rejected" -> Triple("↩ رجّعه", "", { act({ Transfers.refuse(this, x, true) }, "رجع · المبلغ رجع في حساب الكاشير", null) })
                    "personal" -> Triple("للكاشير", "", { act({ Transfers.setAll(this, cp, "new", "اتبعت للكاشيرية", release = true) }, "اتبعت للكاشيرية") { Transfers.setAll(this, cp, "personal", "رجع زي ما كان") } })
                    else -> Triple("اظهره تاني", "", { act({ Transfers.setAll(this, cp, "new", "ظهر تاني للكاشيرية", release = true) }, "ظهر تاني للكاشيرية", null) })
                }
                row(x, cp, listOfNotNull(b))
            }
            if (!showAllDone && lDone.size > 15) root.addView(TextView(this).apply {
                text = "اعرض الباقي (${lDone.size - 15})"; textSize = 14f; setTypeface(typeface, Typeface.BOLD); setTextColor(col(BLUE)); gravity = Gravity.CENTER
                background = round(CARD, 99); setPadding(0, dp(12), 0, dp(12)); layoutParams = LinearLayout.LayoutParams(-1, -2).apply { topMargin = dp(12) }
                setOnClickListener { showAllDone = true; render() }
            })
        }
    }

    // ── 🛒 المشتريات ──
    private var loadingPur = false
    private var purErr: String? = null
    private var purId = ""
    private var purDetail: JSONObject? = null
    private var purDetailErr: String? = null
    private val purImgs = HashMap<String, android.graphics.Bitmap?>()
    private val purOpen = HashSet<String>()
    private val purBad = HashSet<String>()
    private var purLoading = false
    private fun refreshPurchases(say: Boolean) {
        if (loadingPur) return
        loadingPur = true; if (page == "purchases") render()
        bg({ Purchases.load(this) }) { e -> loadingPur = false; purErr = e; if (say && e == null) toast("اتحدّثت ✓"); render() }
    }
    private fun supColor(name: String): IntArray {
        val pal = listOf("#1565D8" to "#5B8CFF", "#00695C" to "#26A69A", "#E65100" to "#FFA040", "#6A1B9A" to "#BA68C8", "#AD1457" to "#F06292", "#2E7D32" to "#81C784", "#37474F" to "#78909C")
        val (a, b) = pal[(name.hashCode() and 0x7fffffff) % pal.size]
        return intArrayOf(Color.parseColor(a), Color.parseColor(b))
    }
    private fun timeOf(iso: String, withDay: Boolean = false): String {
        val ms = Purchases.ms(iso); if (ms == 0L) return ""
        return SimpleDateFormat(if (withDay) "EEEE d/M · h:mm a" else "h:mm a", Locale.forLanguageTag("ar-EG-u-nu-latn")).format(Date(ms))
    }

    // تطبيق «مدقق» الكامل (جرد + مشتريات + دعم + استلام) على الويب — لو متثبّت على الشاشة الرئيسية بيفتح هو على طول
    private val MODAQQEQ_WEB = "https://ekotb55-code.github.io/modaqqeq-dashboard/modaqqeq/"
    private fun openPurchasesApp() {
        val ok = runCatching { startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(MODAQQEQ_WEB))) }.isSuccess
        toast(if (ok) "بعد ما ترفع الفاتورة ارجع هنا واسحب لتحت علشان تظهر" else "مقدرناش نفتح مدقق · افتح $MODAQQEQ_WEB من المتصفح")
    }
    private fun purchasesPage() {
        val data = Purchases.cached(this)
        val at = data?.optLong("at") ?: 0
        title("المشتريات", when {
            loadingPur -> "بيتحدّث…"
            at > 0 -> "آخر تحديث " + SimpleDateFormat("h:mm a", Locale.forLanguageTag("ar-EG-u-nu-latn")).format(Date(at)) + (purErr?.let { " · ⚠️ $it" } ?: "")
            else -> purErr ?: ""
        }, { refreshPurchases(true) }, loadingPur)
        // ➕ فاتورة جديدة: يفتح تطبيق «مدقق» الكامل
        root.addView(LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL; layoutDirection = View.LAYOUT_DIRECTION_RTL; gravity = Gravity.CENTER_VERTICAL
            setPadding(dp(16), dp(12), dp(14), dp(12))
            background = GradientDrawable(GradientDrawable.Orientation.RIGHT_LEFT, intArrayOf(Color.parseColor(T.hero[1]), Color.parseColor(T.hero[2]))).apply { cornerRadius = dp(22).toFloat() }
            layoutParams = LinearLayout.LayoutParams(-1, -2).apply { topMargin = dp(10) }
            addView(TextView(this@MainActivity).apply { text = "➕"; textSize = 20f; gravity = Gravity.CENTER
                background = GradientDrawable().apply { shape = GradientDrawable.OVAL; setColor(0x33FFFFFF) }; layoutParams = LinearLayout.LayoutParams(dp(42), dp(42)).apply { marginEnd = dp(12) } })
            addView(LinearLayout(this@MainActivity).apply { orientation = LinearLayout.VERTICAL; layoutParams = LinearLayout.LayoutParams(0, -2, 1f)
                addView(text("ضيف فاتورة مشتريات", 16f, "#FFFFFF", true))
                addView(text("يفتح تطبيق «مدقق» ← المشتريات", 11.5f, "#E6FFFFFF")) })
            addView(text("‹", 24f, "#FFFFFF", true))
            setOnClickListener { openPurchasesApp() }
        })
        if (data == null) { if (!loadingPur && purErr == null) refreshPurchases(false); return }

        val all = objs(j(data, "list"))
        val now = System.currentTimeMillis()
        val days = Purchases.days(this)
        val okDays = (0 until days).map { Home.dayKey(now - it * 86_400_000L) }.toSet()
        val inPeriod = all.filter { Purchases.dayOf(it.optString("createdAt")) in okDays }
        // الفرع المختار بيتأكد من قايمة فروع الأكونت (زي فلتر الفروع اللي فوق)، مش من الفواتير:
        // لو الفرع ملوش فواتير في الفترة دي يبان فاضي، مش يرجع يعرض كل الفروع
        val selShop = Home.shop(this).takeIf { id -> objs(j(Home.cached(this), "shops")).any { it.optString("id") == id } } ?: ""
        val shops = inPeriod.map { it.optString("shopId") }.distinct()   // لاسم الفرع على الفاتورة لو فيه أكتر من فرع
        val sups = inPeriod.filter { selShop.isEmpty() || it.optString("shopId") == selShop }.map { it.optString("supplier") }.filter { it.isNotBlank() }.distinct().sorted()
        val sup = Purchases.supplier(this).takeIf { it in sups } ?: ""
        val st = Purchases.status(this)
        filterRow(listOfNotNull(
            dropChip(listOf("1" to "النهارده", "2" to "من امبارح", "7" to "آخر 7 أيام", "30" to "آخر 30 يوم"), days.toString()) { val d = it.toInt(); Purchases.setDays(this, d); if (d > (data.optInt("days", 2) - 1)) refreshPurchases(false) else render() },
            if (sups.size > 1) dropChip(listOf("" to "كل الموردين") + sups.map { it to it }, sup) { Purchases.setSupplier(this, it); render() } else null,
            dropChip(listOf("" to "كل الحالات", "wait" to "لسه مدخلتش", "done" to "تم الإدخال", "rej" to "مرفوضة"), st) { Purchases.setStatus(this, it); render() },
        ))
        val un = data.optJSONArray("unmatched")
        if (un != null && un.length() > 0) root.addView(text("⚠️ ${(0 until un.length()).joinToString("، ") { un.getString(it) }} مش مربوط بالمشتريات لسه (مفيش فواتير بالاسم ده)", 12f, "#8A5A00").apply { setPadding(dp(4), dp(8), dp(4), 0) })

        val base = inPeriod.filter { (selShop.isEmpty() || it.optString("shopId") == selShop) && (sup.isEmpty() || it.optString("supplier") == sup) }
        val list = inPeriod.filter {
            (selShop.isEmpty() || it.optString("shopId") == selShop) && (sup.isEmpty() || it.optString("supplier") == sup) && when (st) {
                "wait" -> Purchases.pending(it.optString("status")); "done" -> it.optString("status").contains("تم"); "rej" -> it.optString("status").contains("مرفوض"); else -> true
            }
        }
        // ملخص
        val sumOf = { l: List<JSONObject> -> l.sumOf { it.optDouble("total") } }
        val done = base.filter { it.optString("status").contains("تم") }
        val wait = base.filter { Purchases.pending(it.optString("status")) }
        val stats = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL; layoutDirection = View.LAYOUT_DIRECTION_RTL; setPadding(0, dp(12), 0, 0) }
        listOf(Triple("الإجمالي", base, intArrayOf(Color.parseColor("#00695C"), Color.parseColor("#26A69A"))),
            Triple("تم الإدخال", done, intArrayOf(Color.parseColor("#1B7F3B"), Color.parseColor("#4CC37A"))),
            Triple("لسه", wait, intArrayOf(Color.parseColor("#E65100"), Color.parseColor("#FFA040")))).forEachIndexed { i, (l, li, cols) ->
            val key = listOf("", "done", "wait")[i]; val on = st == key && (i > 0 || st.isEmpty())
            stats.addView(LinearLayout(this).apply {
                orientation = LinearLayout.VERTICAL; setPadding(dp(12), dp(10), dp(12), dp(10))
                background = GradientDrawable(GradientDrawable.Orientation.TL_BR, cols).apply { cornerRadius = dp(20).toFloat(); if (on && i > 0) setStroke(dp(3), col("#C6FF1A")) }
                addView(text((if (on && i > 0) "✓ " else "") + l, 12f, "#E6FFFFFF", true)); addView(text(Transfers.money(sumOf(li)), 19f, "#FFFFFF", true)); addView(text("${li.size} فاتورة · اعرضهم", 11f, "#E6FFFFFF"))
                setOnClickListener { Purchases.setStatus(this@MainActivity, if (on && i > 0) "" else key); render() }
            }, LinearLayout.LayoutParams(0, -2, 1f).apply { if (i > 0) marginStart = dp(8) })
        }
        root.addView(stats)
        if (list.isEmpty()) {
            root.addView(LinearLayout(this).apply { orientation = LinearLayout.VERTICAL; gravity = Gravity.CENTER; background = round(CARD, 22); setPadding(dp(16), dp(18), dp(16), dp(18))
                layoutParams = LinearLayout.LayoutParams(-1, -2).apply { topMargin = dp(14) }
                addView(text("مفيش فواتير في الفترة دي", 15f, MUTED, true).apply { gravity = Gravity.CENTER }) })
            return
        }
        val dayF = SimpleDateFormat("EEEE d/M", Locale.forLanguageTag("ar-EG-u-nu-latn"))
        val today = Home.dayKey(now); val yest = Home.dayKey(now - 86_400_000)
        var lastDay = ""
        list.forEach { x ->
            val d = Purchases.dayOf(x.optString("createdAt"))
            if (days > 1 && d != lastDay) { lastDay = d
                root.addView(text(when (d) { today -> "النهارده"; yest -> "امبارح"; else -> dayF.format(Date(Purchases.ms(x.optString("createdAt")))) }, 12.5f, MUTED, true).apply { setPadding(dp(6), dp(12), dp(6), 0) }) }
            val box = LinearLayout(this).apply {
                orientation = LinearLayout.VERTICAL; setPadding(dp(12), dp(10), dp(12), dp(10)); background = round(CARD, 18)
                layoutParams = LinearLayout.LayoutParams(-1, -2).apply { topMargin = dp(6) }
                setOnClickListener { purId = x.optString("id"); purDetail = null; purDetailErr = null; go("purchase") }
            }
            val line = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL; layoutDirection = View.LAYOUT_DIRECTION_RTL; gravity = Gravity.CENTER_VERTICAL }
            val supName = x.optString("supplier").ifBlank { "مورد" }
            line.addView(TextView(this).apply {
                text = supName.trim().take(1); textSize = 15f; setTypeface(typeface, Typeface.BOLD); setTextColor(Color.WHITE); gravity = Gravity.CENTER
                background = GradientDrawable(GradientDrawable.Orientation.TL_BR, supColor(supName)).apply { shape = GradientDrawable.OVAL }
                layoutParams = LinearLayout.LayoutParams(dp(36), dp(36)).apply { marginEnd = dp(10) }
            })
            val mid = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL; layoutParams = LinearLayout.LayoutParams(0, -2, 1f) }
            mid.addView(text(supName, 14.5f, INK, true).apply { maxLines = 1; ellipsize = android.text.TextUtils.TruncateAt.END })
            val meta = listOfNotNull(timeOf(x.optString("createdAt")), "${x.optInt("count")} صنف",
                x.optString("number").takeIf { it.isNotBlank() }?.let { "فاتورة $it" }, if (shops.size > 1) x.optString("shopName") else null).joinToString(" · ")
            mid.addView(text(meta, 11.5f, MUTED).apply { maxLines = 1; ellipsize = android.text.TextUtils.TruncateAt.END })
            line.addView(mid)
            line.addView(text(Transfers.money(x.optDouble("total")) + " ج", 16.5f, INK, true).apply { setPadding(dp(8), 0, 0, 0) })
            box.addView(line)
            val tags = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL; layoutDirection = View.LAYOUT_DIRECTION_RTL }
            fun tag(t: String, bg: String, fg: String) = tags.addView(pill(t, bg, fg, 10.5f).apply { setPadding(dp(8), dp(2), dp(8), dp(2)) })
            val (sl, sb, sf) = Purchases.look(x.optString("status")); tag(sl, sb, sf)
            x.optString("systemNo").takeIf { it.isNotBlank() }?.let { tag("سيستم #$it", CHIP, "#1565D8") }
            if (x.optInt("priceUps") > 0) tag("⬆ ${x.optInt("priceUps")} سعر زاد", "#FFE3E3", "#B3261E")
            if (x.optInt("priceDowns") > 0) tag("⬇ ${x.optInt("priceDowns")} سعر قلّ", "#E3F7E8", "#1B7F3B")
            if (x.optInt("urgeCount") > 0) tag("🔔 استعجلوها ${x.optInt("urgeCount")}", "#FFF3D6", "#8A5A00")
            if (x.optInt("rejectCount") > 0 && !x.optString("status").contains("مرفوض")) tag("اترفضت قبل كده ${x.optInt("rejectCount")}", "#FDE7E7", "#B3261E")
            box.addView(android.widget.HorizontalScrollView(this).apply { isHorizontalScrollBarEnabled = false; layoutDirection = View.LAYOUT_DIRECTION_RTL; setPadding(dp(46), dp(4), 0, 0); addView(tags) })
            box.alpha = 0f; box.animate().alpha(1f).setDuration(180).start()
            root.addView(box)
        }
    }

    // ── التحميل والتفريغ (مناديب التوزيع) ──
    private var loadingLu = false
    private var luErr: String? = null
    private var luId = ""
    private val luImgs = HashMap<String, android.graphics.Bitmap?>()
    private val luBad = HashSet<String>()
    private fun refreshLoads(say: Boolean) {
        if (loadingLu) return
        loadingLu = true; if (page == "loads" || page == "load") render()
        bg({ Loads.load(this) }) { e -> loadingLu = false; luErr = e; if (say && e == null) toast("اتحدّثت ✓"); render() }
    }
    private fun luTime(t: String): String {
        val m = Regex("^(\\d{1,2}):(\\d{2})").find(t) ?: return t
        val h = m.groupValues[1].toInt(); return "${if (h % 12 == 0) 12 else h % 12}:${m.groupValues[2]} ${if (h < 12) "ص" else "م"}"
    }
    private fun luDay(d: String): String {
        val now = System.currentTimeMillis()
        return when (d) { Home.dayKey(now) -> "النهارده"; Home.dayKey(now - 86_400_000) -> "امبارح"; else -> Regex("^\\d{4}-(\\d{2})-(\\d{2})$").find(d)?.let { "${it.groupValues[2].toInt()}/${it.groupValues[1].toInt()}" } ?: d }
    }
    // ── 📊 تقرير أبو سمرة اليومي (التحصيل اليومي) · محلاتك بس ومن غير دخول ──
    private var loadingAbo = false
    private var aboErr: String? = null
    private var aboOpen = HashSet<String>()
    private fun refreshAbo(say: Boolean) {
        if (loadingAbo) { swipe?.isRefreshing = false; return }
        loadingAbo = true; if (page == "abo") render()
        bg({ AboReport.load(this) }) { e -> loadingAbo = false; aboErr = e; if (say && e == null) toast("اتحدّث ✓"); render() }
    }
    // فلتر الفرع اللي فوق
    private fun aboFilter(list: List<AboReport.Sum>): List<AboReport.Sum> {
        val sel = Home.shop(this)
        return if (sel.isEmpty() || list.none { it.shopId == sel }) list else list.filter { it.shopId == sel }
    }
    private fun aboState(d: Double) = if (Math.abs(d) < 1) "تمام ✓" else if (d < 0) "عجز" else "زيادة"
    private fun aboColor(d: Double) = if (Math.abs(d) < 1) INK else if (d < 0) "#C62828" else "#1B7F3B"

    // على الوش في الرئيسية: امبارح، لكل محل من محلاتك اللي في التقرير
    private fun aboHome() {
        val yd = AboReport.yesterday(this) ?: return
        val list = aboFilter(AboReport.sums(yd))
        if (list.isEmpty()) return
        val box = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL; layoutDirection = View.LAYOUT_DIRECTION_RTL; setPadding(dp(16), dp(14), dp(16), dp(14))
            background = GradientDrawable(GradientDrawable.Orientation.RIGHT_LEFT, intArrayOf(Color.parseColor(T.hero[0]), Color.parseColor(T.hero[1]))).apply { cornerRadius = dp(24).toFloat() }
            layoutParams = LinearLayout.LayoutParams(-1, -2).apply { topMargin = dp(12) }
            setOnClickListener { go("abo") }
        }
        box.addView(text("📊 تقرير أبو سمرة · ${luDay(yd.optString("to"))}", 14f, "#FFFFFF", true))
        list.forEach { s ->
            if (list.size > 1) box.addView(text("📍 " + s.name, 13f, "#E6FFFFFF", true).apply { setPadding(0, dp(10), 0, 0) })
            if (s.saved == 0) { box.addView(text("لسه التقرير ما اتقفلش", 13f, "#E6FFFFFF").apply { setPadding(0, dp(4), 0, 0) }); return@forEach }
            val nums = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL; layoutDirection = View.LAYOUT_DIRECTION_RTL; setPadding(0, dp(8), 0, 0) }
            listOf("المبيعات" to money.format(s.sales), "المفروض" to money.format(s.exp), "اتحصّل" to money.format(s.paid)).forEachIndexed { i, (l, v) ->
                nums.addView(LinearLayout(this).apply { orientation = LinearLayout.VERTICAL; setPadding(dp(10), dp(8), dp(10), dp(8)); background = round("#26FFFFFF", 14)
                    addView(text(l, 11f, "#E6FFFFFF")); addView(text(v, 16f, "#FFFFFF", true)) }, LinearLayout.LayoutParams(0, -2, 1f).apply { if (i > 0) marginStart = dp(6) })
            }
            box.addView(nums)
            val d = s.diff
            box.addView(text(if (Math.abs(d) < 1) "✓ تمام · اتحصّل كله" else if (d < 0) "🔴 عجز ${money.format(-d)} ج" else "🟢 زيادة ${money.format(d)} ج", 17f, "#FFFFFF", true).apply { setPadding(0, dp(8), 0, 0) })
        }
        box.addView(text("دوس للتفاصيل والأيام اللي فاتت ‹", 11.5f, "#E6FFFFFF").apply { setPadding(0, dp(8), 0, 0) })
        root.addView(box)
    }

    private fun aboPage() {
        val data = AboReport.cached(this)
        filterRow(listOf(
            dropChip(listOf("y" to "امبارح", "7" to "آخر 7 أيام", "m" to "الشهر ده", "30" to "آخر 30 يوم"), AboReport.range(this)) { AboReport.setRange(this, it); refreshAbo(false) },
            iconBtn(if (loadingAbo) "⏳" else "↻") { refreshAbo(true) },
        ))
        if (data == null || data.optString("range") != AboReport.range(this)) {
            emptyCard(aboErr?.let { "⚠️ $it" } ?: "بنجيب التقرير…")
            if (!loadingAbo && aboErr == null) refreshAbo(false)
            if (aboErr != null) root.addView(button("جرّب تاني", false) { aboErr = null; refreshAbo(true) })
            return
        }
        val all = aboFilter(AboReport.sums(data))
        if (all.isEmpty()) { emptyCard("محلاتك مش من فروع تقرير أبو سمرة"); return }
        val from = data.optString("from"); val to = data.optString("to")
        root.addView(text((if (from == to) "يوم ${luDay(from)}" else "من ${luDay(from)} لحد ${luDay(to)}") + " · آخر تحديث " +
            SimpleDateFormat("h:mm a", Locale.forLanguageTag("ar-EG-u-nu-latn")).format(Date(data.optLong("at"))) + (aboErr?.let { " · ⚠️ $it" } ?: ""), 11.5f, MUTED).apply { setPadding(dp(4), dp(10), dp(4), 0) })
        val nDays = AboReport.dayCount(data)
        all.forEach { s ->
            val box = card()
            box.addView(LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL; layoutDirection = View.LAYOUT_DIRECTION_RTL; gravity = Gravity.CENTER_VERTICAL
                addView(LinearLayout(this@MainActivity).apply { orientation = LinearLayout.VERTICAL; layoutParams = LinearLayout.LayoutParams(0, -2, 1f)
                    addView(text("📍 " + s.name, 16f, INK, true))
                    addView(text(if (s.saved == 0) "لسه التقرير ما اتقفلش للفترة دي" else "نسبة الفرع ${money.format(s.pct)}%" + if (nDays > 1 && s.saved < nDays) " · ${s.saved} من $nDays يوم" else "", 12f, MUTED)) })
                if (s.saved > 0) addView(pill(aboState(s.diff), if (Math.abs(s.diff) < 1 || s.diff > 0) "#E3F4E7" else "#FDE7E6", aboColor(s.diff), 12f).apply { setPadding(dp(10), dp(3), dp(10), dp(3)) })
            })
            if (s.saved > 0) {
                fun line(k: String, v: String, color: String = INK, big: Boolean = false) = box.addView(LinearLayout(this).apply {
                    orientation = LinearLayout.HORIZONTAL; layoutDirection = View.LAYOUT_DIRECTION_RTL; setPadding(0, dp(7), 0, 0)
                    addView(text(k, 13.5f, MUTED), LinearLayout.LayoutParams(0, -2, 1f)); addView(text(v, if (big) 17f else 14.5f, color, true)) })
                line("المبيعات", money.format(s.sales) + " ج")
                line("مرتجع المبيعات", money.format(s.ret) + " ج")
                line("صافي المبيعات", money.format(s.net) + " ج")
                line("المفروض يتحصّل", money.format(s.exp) + " ج", INK, true)
                line("اتحصّل فعلي", money.format(s.paid) + " ج", INK, true)
                line(aboState(s.diff), money.format(s.diff) + " ج", aboColor(s.diff), true)
                if (s.days.size > 1) {
                    val open = s.shopId in aboOpen
                    box.addView(text(if (open) "▴ اقفل الأيام" else "▾ يوم بيوم (${s.days.size})", 12.5f, BLUE, true).apply { setPadding(0, dp(12), 0, 0) })
                    if (open) s.days.forEach { x ->
                        val e = x.optDouble("net", 0.0) * s.pct / 100; val d = x.optDouble("paid", 0.0) - e
                        box.addView(LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL; layoutDirection = View.LAYOUT_DIRECTION_RTL; setPadding(0, dp(6), 0, 0)
                            addView(text(luDay(x.optString("date")), 12.5f, INK), LinearLayout.LayoutParams(0, -2, 1f))
                            addView(text("${money.format(e)} / ${money.format(x.optDouble("paid", 0.0))}  ", 12f, MUTED))
                            addView(text(money.format(d), 12.5f, aboColor(d), true)) })
                    }
                    box.setOnClickListener { if (!aboOpen.add(s.shopId)) aboOpen.remove(s.shopId); render() }
                }
            }
            root.addView(box)
        }
        root.addView(text("المفروض يتحصّل = صافي المبيعات (المبيعات − المرتجع) × نسبة الفرع · اتحصّل فعلي = اللي اتدفع لأبو سمرة من برنامج الفرع. التقرير بيتقفل كل ليلة 1:30 لليوم اللي فات.", 11f, FAINT).apply { setPadding(dp(4), dp(16), dp(4), dp(10)) })
    }

    // ── 🗑️ الأصناف المحذوفة من فواتير البيع (Removed.kt + posRemoved على السيرفر) ──
    private var loadingRem = false
    private var remErr: String? = null
    private fun refreshRemoved(fresh: Boolean) {
        if (loadingRem) { swipe?.isRefreshing = false; return }
        loadingRem = true; remErr = null; if (page == "removed") render()
        bg({ Removed.load(this, fresh) }) { e -> loadingRem = false; remErr = e; if (fresh && e == null) toast("اتحدّث ✓"); render() }
    }
    // فلتر الفرع اللي فوق
    private fun remShop(data: JSONObject?): String {
        val sel = Home.shop(this)
        val ids = objs(j(data, "shops")).map { it.optString("shopId") }
        return if (sel.isNotEmpty() && sel in ids) sel else ""
    }
    private fun remMulti(data: JSONObject?) = remShop(data).isEmpty() && objs(j(data, "shops")).size > 1

    // كارت في الرئيسية: النهارده
    private fun removedTile(): View {
        val d = Removed.today(this)
        val l = Removed.rows(d, remShop(d))
        return tile("🗑️ الأصناف المحذوفة", if (d == null) "—" else "${l.size} صنف",
            when {
                d == null -> "اللي الكاشير شاله من فواتير البيع · دوس تشوف"
                l.isEmpty() -> "النهارده: مفيش حاجة اتحذفت ✓"
                else -> l[0].let { x -> "النهارده\nآخرهم: ${x.optString("user")} · ${x.optString("item").take(30)} · ${Removed.time(x, false)}" }
            }, if (l.isEmpty()) "#1B7F3B" else "#E53935", "")
            .apply { setOnClickListener { Removed.setRange(this@MainActivity, "t"); go("removed"); refreshRemoved(false) } }
    }

    private fun removedPage() {
        filterRow(listOf(
            dropChip(listOf("t" to "النهارده", "y" to "امبارح", "7" to "آخر 7 أيام"), Removed.range(this)) { Removed.setRange(this, it); refreshRemoved(false) },
            iconBtn(if (loadingRem) "⏳" else "↻") { refreshRemoved(true) },
        ))
        val data = Removed.cached(this)?.takeIf { it.optString("range") == Removed.range(this) && it.optString("to") == Removed.period(Removed.range(this)).second }
        if (data == null) {
            emptyCard(remErr?.let { "⚠️ $it" } ?: "بنجيب التقرير من البدر…")
            if (!loadingRem && remErr == null) refreshRemoved(false)
            if (remErr != null) root.addView(button("جرّب تاني", false) { remErr = null; refreshRemoved(true) })
            return
        }
        val sid = remShop(data); val multi = remMulti(data)
        val l = Removed.rows(data, sid)
        root.addView(text("آخر تحديث " + SimpleDateFormat("h:mm a", Locale.forLanguageTag("ar-EG-u-nu-latn")).format(Date(data.optLong("at"))) + (remErr?.let { " · ⚠️ $it" } ?: ""), 11.5f, MUTED).apply { setPadding(dp(4), dp(10), dp(4), 0) })
        Removed.errors(data, sid).forEach { (n, e) ->
            root.addView(text("⚠️ $n: $e", 12.5f, "#B3261E", true).apply { setPadding(dp(4), dp(8), dp(4), 0) })
        }
        // الملخص: كام صنف، ومين حذف كام
        val sum = card()
        sum.addView(text(if (l.isEmpty()) "مفيش أصناف اتحذفت ✓" else "${l.size} صنف اتحذف من ${l.map { it.optString("shopId") + it.optString("bill") }.distinct().size} فاتورة", 16f, if (l.isEmpty()) "#1B7F3B" else "#C62828", true))
        if (l.isNotEmpty()) {
            val by = l.groupBy { it.optString("user").ifBlank { "؟" } }.toList().sortedByDescending { it.second.size }
            val row = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL; setPadding(0, dp(6), 0, 0) }
            by.forEach { (u, xs) -> row.addView(LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL; layoutDirection = View.LAYOUT_DIRECTION_RTL; setPadding(0, dp(4), 0, 0)
                addView(text("👤 $u", 13.5f, INK), LinearLayout.LayoutParams(0, -2, 1f)); addView(text("${xs.size} صنف", 13.5f, INK, true)) }) }
            sum.addView(row)
        }
        root.addView(sum)
        // الصفوف يوم بيوم، الأحدث الأول
        var lastDay = ""
        l.forEach { x ->
            val day = x.optString("at").take(10)
            if (day != lastDay && Removed.range(this) == "7") { section(finDayName(day).let { if (day == Home.dayKey(System.currentTimeMillis())) "النهارده · " + it else it }); lastDay = day }
            root.addView(card().apply {
                addView(LinearLayout(this@MainActivity).apply { orientation = LinearLayout.HORIZONTAL; layoutDirection = View.LAYOUT_DIRECTION_RTL; gravity = Gravity.CENTER_VERTICAL
                    addView(text(x.optString("item"), 15f, INK, true), LinearLayout.LayoutParams(0, -2, 1f))
                    addView(pill(Removed.qty(x), "#FDE7E6", "#C62828", 12.5f).apply { setPadding(dp(10), dp(3), dp(10), dp(3)) }) })
                addView(text("👤 ${x.optString("user")}  ·  🧾 فاتورة ${x.optString("bill")}", 13f, MUTED).apply { setPadding(0, dp(4), 0, 0) })
                addView(text("🕒 " + Removed.time(x) + (if (multi) "  ·  📍 " + x.optString("shop") else ""), 13f, INK, true).apply { setPadding(0, dp(2), 0, 0) })
            })
        }
        root.addView(text("من تقرير «الأصناف المحذوفة من فواتير البيع» في البدر: كل صنف الكاشير شاله من فاتورة. الوقت بالثانية علشان تراجع على الكاميرا. الشباك بيتظبط من ☰ ← 🔔 الإشعارات، والتقرير هنا بيفضل ظاهر دايمًا.", 11f, FAINT).apply { setPadding(dp(4), dp(16), dp(4), dp(10)) })
    }

    // ── 💰 الموقف المالي: الصافي زاد أو قل ليه · محلك بس (FinPos.kt + finPos على السيرفر) ──
    private var loadingFin = false
    private var finErr: String? = null
    private val finOpen = HashSet<String>()
    private fun finShops(): List<JSONObject> = objs(j(Home.cached(this), "shops"))
    private fun finShopId(): String {
        val ids = finShops().map { it.optString("id") }
        return listOf(Home.shop(this), FinPos.shop(this)).firstOrNull { it.isNotEmpty() && it in ids } ?: ids.firstOrNull().orEmpty()
    }
    private var loadingPrices = false
    private var pricesProg = ""
    private var pricesErr: String? = null
    private fun refreshFinPrices(sid: String, day: String, fresh: Boolean) {
        if (loadingPrices) return
        loadingPrices = true; pricesErr = null; pricesProg = ""
        bg({ FinPos.loadPrices(this, sid, day, fresh) { a, b -> runOnUiThread { pricesProg = "$a من $b صنف"; if (page == "fin") render() } } }) { e ->
            loadingPrices = false; pricesErr = e; if (page == "fin") render()
        }
    }
    private fun finDayKey(): String = FinPos.day(this).takeIf { it.isNotEmpty() && it <= FinPos.lastDay() } ?: FinPos.lastDay()
    private fun refreshFin(fresh: Boolean) {
        val sid = finShopId()
        if (sid.isEmpty() || loadingFin) { swipe?.isRefreshing = false; return }
        loadingFin = true; finErr = null; if (page == "fin") render()
        val day = finDayKey()
        bg({ FinPos.load(this, sid, day, fresh) }) { e -> loadingFin = false; finErr = e; if (fresh && e == null) toast("اتحدّث ✓")
            val d = FinPos.cached(this, sid, day)
            if (e == null && d != null && objs(j(d, "purchases")).isNotEmpty() && (fresh || FinPos.prices(this, sid, day) == null)) refreshFinPrices(sid, day, fresh)
            render() }
    }
    private fun finDayName(d: String): String {
        val now = System.currentTimeMillis()
        val tz = java.util.TimeZone.getTimeZone("Africa/Cairo")
        val dn = runCatching {
            SimpleDateFormat("EEEE d/M", Locale.forLanguageTag("ar-EG-u-nu-latn")).apply { timeZone = tz }
                .format(SimpleDateFormat("yyyy-MM-dd", Locale.US).apply { timeZone = tz }.parse(d)!!)
        }.getOrDefault(d)
        return when (d) { Home.dayKey(now - 86_400_000L) -> "امبارح · $dn"; Home.dayKey(now - 2 * 86_400_000L) -> "أول امبارح · $dn"; else -> dn }
    }
    private fun finSigned(v: Double) = (if (v > 0.004) "+" else if (v < -0.004) "−" else "") + money.format(Math.abs(v)) + " ج"

    // كارت في الرئيسية: آخر يوم اتقفل
    private fun finTile(): View? {
        val sid = finShopId(); if (sid.isEmpty()) return null
        val d = FinPos.latest(this, sid)
        val net = d?.optJSONObject("change")?.optDouble("net", 0.0) ?: 0.0
        val should = (d?.optJSONObject("profit")?.optDouble("should", 0.0) ?: 0.0) +
            (d?.let { FinPos.prices(this, sid, it.optString("day"))?.optDouble("total", 0.0) } ?: 0.0)
        return tile("💰 الموقف المالي", if (d == null) "—" else (if (net >= 0) "+" else "-") + money.format(Math.abs(net)) + " ج",
            if (d == null) "الصافي زاد أو قل ليه، يوم بيوم · دوس تشوف"
            else finDayName(d.optString("day")).substringBefore(" ·") + "\n" + (if (net >= 0) "الصافي زاد" else "الصافي قلّ") +
                "\nالمفروض كان " + (if (should >= 0) "يزيد " else "يقل ") + money.format(Math.abs(should)) + " ج",
            if (net >= 0) "#1B7F3B" else "#E53935", "")
            .apply { setOnClickListener { go("fin"); if (FinPos.cached(this@MainActivity, finShopId(), finDayKey()) == null) refreshFin(false) } }
    }

    private fun finPage() {
        val shops = finShops()
        if (shops.isEmpty()) { emptyCard("مفيش محلات على الأكونت ده"); return }
        val sid = finShopId(); val day = finDayKey()
        filterRow(listOfNotNull(
            if (shops.size > 1) dropChip(shops.map { it.optString("id") to "📍 " + it.optString("name") }, sid) { FinPos.setShop(this, it); Home.setShop(this, it); finErr = null; refreshFin(false) } else null,
            dropChip(FinPos.days().map { it to finDayName(it) }, day) { FinPos.setDay(this, if (it == FinPos.lastDay()) "" else it); finErr = null; refreshFin(false) },
            iconBtn(if (loadingFin) "⏳" else "↻") { refreshFin(true) },
        ))
        val d = FinPos.cached(this, sid, day)
        if (d == null) {
            emptyCard(if (loadingFin) "بنحسب الموقف المالي من السيستم… (ممكن ياخد نص دقيقة)" else finErr?.let { "⚠️ $it" } ?: "بنحسب الموقف المالي…")
            if (!loadingFin && finErr == null) refreshFin(false)
            else if (!loadingFin) root.addView(button("جرّب تاني", false) { finErr = null; refreshFin(false) }.apply { layoutParams = LinearLayout.LayoutParams(-1, dp(50)).apply { topMargin = dp(12) } })
            return
        }
        if (finErr != null) root.addView(text("⚠️ $finErr", 12f, "#8A5A00").apply { setPadding(dp(4), dp(8), dp(4), 0) })
        val ch = d.optJSONObject("change") ?: JSONObject()
        val pr = d.optJSONObject("profit") ?: JSONObject()
        val sales = d.optJSONObject("sales") ?: JSONObject()
        val res = d.optJSONObject("residual") ?: JSONObject()
        val snap = d.optJSONObject("snap") ?: JSONObject()
        val a = snap.optJSONObject("from") ?: JSONObject(); val b = snap.optJSONObject("to") ?: JSONObject()
        val net = ch.optDouble("net", 0.0)
        val GREEN = "#1B7F3B"; val RED = "#C62828"

        // ── الخلاصة فوق ──
        root.addView(LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL; layoutDirection = View.LAYOUT_DIRECTION_RTL; setPadding(dp(16), dp(14), dp(16), dp(16))
            background = GradientDrawable(GradientDrawable.Orientation.RIGHT_LEFT, intArrayOf(Color.parseColor(T.hero[0]), Color.parseColor(T.hero[1]))).apply { cornerRadius = dp(24).toFloat() }
            layoutParams = LinearLayout.LayoutParams(-1, -2).apply { topMargin = dp(12) }
            addView(text("💰 ${d.optString("shopName")} · شغل ${finDayName(d.optString("day"))}", 13f, "#E6FFFFFF", true))
            addView(text((if (net >= 0) "الصافي زاد " else "الصافي قلّ ") + money.format(Math.abs(net)) + " ج", 25f, "#FFFFFF", true).apply { setPadding(0, dp(6), 0, 0) })
            addView(text("من ${money.format(a.optDouble("net", 0.0))} لـ ${money.format(b.optDouble("net", 0.0))} ج · من 4 الفجر لـ 4 الفجر", 11.5f, "#E6FFFFFF"))
        })

        // ── ليه؟ ──
        val addIn = pr.optBoolean("addInExp", false)
        val gross = pr.optDouble("gross", 0.0); val income = pr.optDouble("income", 0.0) - (if (addIn) pr.optDouble("addInc", 0.0) else 0.0)
        val disc = pr.optDouble("purDisc", 0.0) + pr.optDouble("supDisc", 0.0)
        val exp = pr.optDouble("expenses", 0.0) - (if (addIn) pr.optDouble("addExp", 0.0) else 0.0); val perish = pr.optDouble("perish", 0.0); val cliDisc = pr.optDouble("cliDisc", 0.0)
        val should0 = pr.optDouble("should", 0.0)
        val edV = pr.optDouble("edits", 0.0); val edUnknown = pr.optInt("editUnknown", 0)
        val edL = objs(j(d, "edits"))
        val edSub = "${edL.size} تعديل، بسعر الشراء" + (if (edUnknown > 0) " · $edUnknown صنف سعره مش ظاهر ومتحسبش" else "")
        // أثر تغيير أسعار الشراء على البضاعة اللي كانت موجودة (finPrices، بيتحسب بعد الحسبة الأساسية)
        val purL0 = objs(j(d, "purchases"))
        val prc = FinPos.prices(this, sid, day)
        if (purL0.isNotEmpty() && prc == null && !loadingPrices && pricesErr == null) refreshFinPrices(sid, day, false)
        val pv = prc?.optDouble("total", 0.0) ?: 0.0
        val prSub = prc?.let { "${it.optInt("changed")} صنف سعره اتغيّر في فاتورة " + objs(j(it, "invoices")).joinToString(" و") { v -> v.optString("no") } + " · على البضاعة اللي كانت عندك قبلها" } ?: ""
        // إضافة المورد على الفاتورة (أبو سمرة +4%): على المشتريات بتنقّص الصافي، وعلى المرتجعات بتزوّده
        val addPur = pr.optDouble("addPur", 0.0); val addBack = pr.optDouble("addBack", 0.0)
        val purLd = objs(j(d, "purchases")); val backLd = objs(j(d, "backs"))
        // «نسبة المخزن»: نسبتها من قيمة الأصناف (أبو سمرة 4%)
        fun pctOf(l: List<JSONObject>): String {
            val it0 = l.sumOf { it.optDouble("items", 0.0) }; val ex = l.sumOf { it.optDouble("extra", 0.0) }
            return if (it0 > 0.01) " (" + DecimalFormat("0.#", java.text.DecimalFormatSymbols(Locale.US)).format(ex * 100 / it0) + "%)" else ""
        }
        fun addSub(l: List<JSONObject>) = l.filter { Math.abs(it.optDouble("extra", 0.0)) >= 0.01 }.joinToString(" · ") {
            "فاتورة ${it.optString("no")}: الأصناف ${money.format(it.optDouble("items", 0.0))} والفاتورة ${money.format(it.optDouble("total", 0.0))}" }
        val should = should0 + pv
        val earned = gross + income + disc + Math.max(edV, 0.0) + Math.max(pv, 0.0) + Math.max(addBack, 0.0)
        val minus = exp + perish + cliDisc + Math.max(-edV, 0.0) + Math.max(-pv, 0.0) + Math.max(addPur, 0.0)
        val box = card()
        fun row(k: String, v: String, color: String = INK, size: Float = 14.5f, sub: String = "") = box.addView(LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL; layoutDirection = View.LAYOUT_DIRECTION_RTL; gravity = Gravity.CENTER_VERTICAL; setPadding(0, dp(7), 0, 0)
            addView(LinearLayout(this@MainActivity).apply { orientation = LinearLayout.VERTICAL
                addView(text(k, 13.5f, INK)); if (sub.isNotBlank()) addView(text(sub, 11.5f, MUTED)) }, LinearLayout.LayoutParams(0, -2, 1f))
            addView(text(v, size, color, true))
        })
        fun head(t: String, color: String) = box.addView(text(t, 14.5f, color, true).apply { setPadding(0, dp(12), 0, 0) })
        box.addView(text("ليه؟", 18f, INK, true))
        head("✅ كسبت من البيع", GREEN)
        row("مجمل الربح", "+" + money.format(gross) + " ج", GREEN, sub = "بعت بـ ${money.format(sales.optDouble("net", 0.0))} ج، وتمنها عليك ${money.format(sales.optDouble("cogs", 0.0))} ج")
        // إيرادات اتسجلت قبل 4 الفجر: بتتحسب على الليلة اللي قبلها
        val incB = d.optJSONObject("night")?.optJSONObject("incBefore"); val incA = d.optJSONObject("night")?.optJSONObject("incAfter")
        val dShort = { x: String -> x.split("-").let { if (it.size == 3) "${it[2].toInt()}/${it[1].toInt()}" else x } }
        val incSub = listOfNotNull(
            incB?.takeIf { it.optDouble("sum", 0.0) > 0.004 }?.let { "${money.format(it.optDouble("sum", 0.0))} ج اتسجلت قبل 4 الفجر يوم ${dShort(d.optString("day"))} (" + (0 until (it.optJSONArray("items")?.length() ?: 0)).mapNotNull { k -> it.optJSONArray("items")?.optJSONObject(k)?.optString("item") }.distinct().joinToString("، ") + ")، محسوبة على اليوم اللي قبله" },
            incA?.takeIf { it.optDouble("sum", 0.0) > 0.004 }?.let { "فيها ${money.format(it.optDouble("sum", 0.0))} ج اتسجلت قبل 4 الفجر يوم ${dShort(d.optString("next"))}، تبع اليوم ده" }
        ).joinToString("\n")
        if (income > 0.004 || incSub.isNotEmpty()) row("إيرادات", "+" + money.format(income) + " ج", GREEN, sub = incSub)
        if (disc > 0.004) row("خصم من الموردين", "+" + money.format(disc) + " ج", GREEN)
        if (edV > 0.004) row("تعديل مباشر زوّد كميات", "+" + money.format(edV) + " ج", GREEN, sub = edSub)
        if (pv > 0.004) row("أسعار الشراء غليت", "+" + money.format(pv) + " ج", GREEN, sub = prSub)
        if (addBack > 0.004) row("نسبة المخزن على المرتجعات" + pctOf(backLd), "+" + money.format(addBack) + " ج", GREEN, sub = addSub(backLd) + " · نسبة المخزن اتشالت من حسابك للمورد مع البضاعة اللي رجعت")
        val groups = objs(j(d, "expenses")).filter { it.optString("kind") != "add" }.groupBy { it.optString("item").ifBlank { "مصروف" } }
            .map { (k, v) -> Triple(k, v.sumOf { it.optDouble("amount", 0.0) }, v) }.sortedByDescending { it.second }
        if (minus > 0.004) {
            head("❌ واتخصم منه", RED)
            groups.forEachIndexed { i, (k, sum, list) ->
                row("${i + 1}. $k", "−" + money.format(sum) + " ج", RED, sub = if (list.size > 1) "${list.size} مرات" else list[0].optString("note").take(50))
            }
            if (perish > 0.004) row("${groups.size + 1}. توالف", "−" + money.format(perish) + " ج", RED)
            if (cliDisc > 0.004) row("رصيد عميل معدوم", "−" + money.format(cliDisc) + " ج", RED)
            if (edV < -0.004) row("تعديل مباشر نقّص كميات", "−" + money.format(-edV) + " ج", RED, sub = edSub)
            if (pv < -0.004) row("أسعار الشراء رخصت", "−" + money.format(-pv) + " ج", RED, sub = prSub)
            if (addPur > 0.004) row("نسبة المخزن" + pctOf(purLd), "−" + money.format(addPur) + " ج", RED, sub = addSub(purLd) + " · نسبة المخزن بتتضاف على حسابك للمورد ومبتدخلش المخزون")
        }
        box.addView(View(this).apply { setBackgroundColor(col(LINE)); layoutParams = LinearLayout.LayoutParams(-1, dp(1)).apply { topMargin = dp(12) } })
        row("كان المفروض الصافي " + (if (should >= 0) "يزيد" else "يقل"), money.format(Math.abs(should)) + " ج", INK, 16.5f)
        row((if (net >= 0) "زاد" else "قلّ") + " فعلًا", money.format(Math.abs(net)) + " ج", if (net >= 0) GREEN else RED, 16.5f)
        // الجملة بالبلدي: كل حاجة اتخصمت باسمها (المصروفات لوحدها، والتعديل والأسعار لوحدهم)
        val cuts = mutableListOf<String>()
        if (exp > 0.004) cuts.add("المصروفات ${money.format(exp)} ج (" + groups.take(3).joinToString("، ") { it.first } + (if (groups.size > 3) "…" else "") + ")")
        if (perish > 0.004) cuts.add("التوالف ${money.format(perish)} ج")
        if (cliDisc > 0.004) cuts.add("رصيد عميل معدوم ${money.format(cliDisc)} ج")
        if (edV < -0.004) cuts.add("تعديل مباشر نقّص كميات ${money.format(-edV)} ج")
        if (pv < -0.004) cuts.add("أسعار الشراء رخصت ${money.format(-pv)} ج")
        if (addPur > 0.004) cuts.add("نسبة المخزن ${money.format(addPur)} ج")
        val story = buildString {
            append("كسبت ${money.format(earned)} ج")
            if (cuts.isNotEmpty()) append("، واتخصم منهم: " + cuts.joinToString(" + ") + " = ${money.format(minus)} ج")
            append("، فالمفروض الصافي " + (if (should >= 0) "يزيد" else "يقل") + " ${money.format(Math.abs(should))} ج")
            append(" · و" + (if (net >= 0) "زاد" else "قلّ") + " فعلًا ${money.format(Math.abs(net))} ج.")
        }
        box.addView(text("💡 $story", 13.5f, INK).apply { setPadding(dp(12), dp(10), dp(12), dp(10)); background = round(SOFT, 16)
            layoutParams = LinearLayout.LayoutParams(-1, -2).apply { topMargin = dp(12) } })
        if (purL0.isNotEmpty() && prc == null) box.addView(text(if (loadingPrices) "⏳ بنحسب أثر تغيير أسعار الشراء صنف صنف… $pricesProg" else "⚠️ أثر تغيير أسعار الشراء متحسبش: ${pricesErr ?: ""}", 12f, MUTED).apply { setPadding(0, dp(8), 0, 0); if (!loadingPrices) setOnClickListener { pricesErr = null; refreshFinPrices(sid, day, false) } })
        val diff = res.optDouble("net", 0.0) - pv
        // الفرق أغلبه فين؟ (المخزون / الموردين / الخزن والعملاء)
        val rStock = res.optDouble("stock", 0.0) - pv; val rSup = -res.optDouble("sup", 0.0); val rCash = res.optDouble("cash", 0.0)
        val purL = objs(j(d, "purchases"))
        val hint = when (listOf("s" to rStock, "v" to rSup, "k" to rCash).maxByOrNull { Math.abs(it.second) }?.first) {
            "s" -> if (purL.isNotEmpty() && prc == null) "أغلبه في قيمة المخزون: غالبًا أسعار الشراء في فاتورة " + purL.joinToString(" و") { "${it.optString("no")} من ${it.optString("supplier")}" } + " مختلفة عن الأسعار القديمة، فقيمة البضاعة اللي كانت عندك اتغيرت معاها."
                else if (purL.isNotEmpty()) "أغلبه في قيمة المخزون، ومش من أسعار فاتورة المشتريات (اتحسبت فوق). محتاج مراجعة على السيستم."
                else if (edUnknown > 0) "أغلبه في المخزون: فيه $edUnknown صنف اتعدّلت كميته مباشرة وسعر شرائه مش ظاهر، فمتحسبش."
                else "أغلبه في قيمة المخزون: غالبًا تعديل سعر شراء صنف، أو تسوية جرد، أو مرتجع بسعر غير سعر الصنف."
            "v" -> "أغلبه في حساب الموردين: غالبًا فاتورة أو مرتجع اتسجّل قبل 4 الفجر بتاريخ يوم تاني، أو فاتورة قديمة اتعدّلت."
            else -> "أغلبه في الخزن والعملاء: غالبًا عجز أو زيادة في درج، أو فلوس اتحركت من غير سند."
        }
        box.addView(if (Math.abs(diff) >= 1)
            text("⚠️ فرق محتاج مراجعة: الصافي " + (if (diff > 0) "زاد" else "قلّ") + " ${money.format(Math.abs(diff))} ج " + (if (diff > 0) "أكتر" else "أقل") + " من المفروض، ومفيش حركة في السيستم تفسّره.\n$hint", 13f, "#8A5A00", true)
                .apply { setPadding(dp(12), dp(10), dp(12), dp(10)); background = round("#FFF4E0", 16); layoutParams = LinearLayout.LayoutParams(-1, -2).apply { topMargin = dp(8) } }
        else text("✓ كل الفرق متفسّر بحركات السيستم", 13f, GREEN, true).apply { setPadding(0, dp(10), 0, 0) })
        root.addView(box)

        // ── حركات ما أثّرتش على الصافي (فلوس اتنقلت من مكان لمكان) ──
        val supV = objs(j(d, "supV")); val cliV = objs(j(d, "cliV"))
        val pur = objs(j(d, "purchases")); val backs = objs(j(d, "backs"))
        val moves = mutableListOf<Triple<String, String, String>>()
        supV.groupBy { it.optString("name") }.forEach { (n, l) ->
            val v = l.sumOf { it.optDouble("out", 0.0) - it.optDouble("inn", 0.0) }
            if (v >= 1) moves.add(Triple("💸 دفعت للمورد $n", money.format(v) + " ج", "الخزنة نقصت، واللي عليك للمورد نقص بنفس المبلغ"))
            else if (v <= -1) moves.add(Triple("💵 قبضت من المورد $n", money.format(-v) + " ج", "الخزنة زادت، واللي عليك للمورد زاد بنفس المبلغ"))
        }
        pur.forEach { val ex = it.optDouble("extra", 0.0); moves.add(Triple("🛒 مشتريات من ${it.optString("supplier")} · فاتورة ${it.optString("no")}", money.format(it.optDouble("total", 0.0)) + " ج",
            if (Math.abs(ex) >= 0.01) "البضاعة زادت ${money.format(it.optDouble("items", 0.0))} ج، واللي عليك للمورد زاد ${money.format(it.optDouble("total", 0.0))} ج (الفرق ${money.format(ex)} ج نسبة المخزن، محسوبة فوق)" else "البضاعة زادت، واللي عليك للمورد زاد بنفس المبلغ")) }
        backs.forEach { val ex = it.optDouble("extra", 0.0); moves.add(Triple("↩️ مرتجع لـ${it.optString("supplier")} · فاتورة ${it.optString("no")}", money.format(it.optDouble("total", 0.0)) + " ج",
            if (Math.abs(ex) >= 0.01) "البضاعة نقصت ${money.format(it.optDouble("items", 0.0))} ج، واللي عليك للمورد نقص ${money.format(it.optDouble("total", 0.0))} ج (الفرق ${money.format(ex)} ج نسبة المخزن، محسوبة فوق)" else "البضاعة نقصت، واللي عليك للمورد نقص بنفس المبلغ")) }
        cliV.groupBy { it.optString("name") }.forEach { (n, l) ->
            val v = l.sumOf { it.optDouble("out", 0.0) - it.optDouble("inn", 0.0) }
            if (v >= 1) moves.add(Triple("🤝 صرفت لحساب $n", money.format(v) + " ج", "الخزنة نقصت، وحسابه عندك اتحرك بنفس المبلغ (${l.size} سند)"))
            else if (v <= -1) moves.add(Triple("🤝 قبضت من $n", money.format(-v) + " ج", "الخزنة زادت، وحسابه عندك اتحرك بنفس المبلغ (${l.size} سند)"))
        }
        if (moves.isNotEmpty()) {
            val mv = card()
            mv.addView(text("🔁 حركات ما أثّرتش على الصافي", 16f, INK, true))
            mv.addView(text("فلوس اتنقلت من مكان لمكان: حاجة زادت وحاجة نقصت بنفس المبلغ", 11.5f, MUTED))
            moves.forEach { (k, v, s) -> mv.addView(LinearLayout(this).apply {
                orientation = LinearLayout.HORIZONTAL; layoutDirection = View.LAYOUT_DIRECTION_RTL; setPadding(0, dp(9), 0, 0)
                addView(LinearLayout(this@MainActivity).apply { orientation = LinearLayout.VERTICAL; addView(text(k, 13.5f, INK)); addView(text(s, 11f, MUTED)) }, LinearLayout.LayoutParams(0, -2, 1f))
                addView(text(v, 14f, INK, true)) }) }
            root.addView(mv)
        }

        // ── فين الفرق بالظبط؟ البنود الأربعة، وكل بند بيتفتح على اللي عمله ──
        val supOut = supV.sumOf { it.optDouble("out", 0.0) }; val supIn = supV.sumOf { it.optDouble("inn", 0.0) }
        val cliOut = cliV.sumOf { it.optDouble("out", 0.0) }; val cliIn = cliV.sumOf { it.optDouble("inn", 0.0) }
        val purT = pur.sumOf { it.optDouble("total", 0.0) }; val backT = backs.sumOf { it.optDouble("total", 0.0) }
        val purI = pur.sumOf { it.optDouble("items", it.optDouble("total", 0.0)) }; val backI = backs.sumOf { it.optDouble("items", it.optDouble("total", 0.0)) }
        val netSales = sales.optDouble("net", 0.0); val cogs = sales.optDouble("cogs", 0.0)
        val bx = card()
        bx.addView(text("🔎 فين الفرق بالظبط؟", 16f, INK, true))
        bx.addView(text("دوس على أي بند يفتحلك اللي عمله", 11.5f, MUTED))
        fun bucket(key: String, name: String, change: Double, lines: List<Pair<String, Double>>, restName: String, note: String = "") {
            val open = key in finOpen
            val known = lines.sumOf { it.second }
            val rest = change - known
            bx.addView(LinearLayout(this).apply {
                orientation = LinearLayout.HORIZONTAL; layoutDirection = View.LAYOUT_DIRECTION_RTL; gravity = Gravity.CENTER_VERTICAL; setPadding(0, dp(12), 0, dp(4))
                addView(text((if (open) "▴ " else "▾ ") + name, 14.5f, INK, true), LinearLayout.LayoutParams(0, -2, 1f))
                addView(text(finSigned(change), 15f, if (change >= 0) GREEN else RED, true))
                setOnClickListener { if (!finOpen.add(key)) finOpen.remove(key); render() }
            })
            if (!open) return
            lines.filter { Math.abs(it.second) >= 0.01 }.forEach { (k, v) -> bx.addView(LinearLayout(this).apply {
                orientation = LinearLayout.HORIZONTAL; layoutDirection = View.LAYOUT_DIRECTION_RTL; setPadding(dp(14), dp(4), 0, 0)
                addView(text(k, 12.5f, MUTED), LinearLayout.LayoutParams(0, -2, 1f)); addView(text(finSigned(v), 12.5f, INK, true)) }) }
            bx.addView(LinearLayout(this).apply {
                orientation = LinearLayout.HORIZONTAL; layoutDirection = View.LAYOUT_DIRECTION_RTL; setPadding(dp(14), dp(4), 0, 0)
                addView(text(restName, 12.5f, if (Math.abs(rest) >= 1) "#8A5A00" else MUTED, Math.abs(rest) >= 1), LinearLayout.LayoutParams(0, -2, 1f))
                addView(text(if (Math.abs(rest) < 1) "✓ 0" else finSigned(rest), 12.5f, if (Math.abs(rest) >= 1) "#8A5A00" else GREEN, true)) })
            if (note.isNotBlank()) bx.addView(text(note, 11f, FAINT).apply { setPadding(dp(14), dp(2), 0, 0) })
        }
        bucket("k", "🏦 الخزن", ch.optDouble("khazn", 0.0), listOf("صافي البيع" to netSales, "إيرادات" to income, "مصروفات" to -exp, "دفع للموردين" to -supOut, "قبض من موردين" to supIn, "صرف لحسابات عملاء" to -cliOut, "قبض من عملاء" to cliIn),
            "الباقي (غالبًا بيع آجل أو فروق)", "البيع الآجل بيروح على حساب العميل مش الخزنة، فبيبان هنا ناقص وعند العملاء زايد بنفس المبلغ.")
        bucket("c", "👥 أرصدة العملاء", ch.optDouble("clients", 0.0), listOf("صرف لحساباتهم" to cliOut, "قبض منهم" to -cliIn, "رصيد معدوم" to -cliDisc),
            "الباقي (غالبًا بيع آجل)")
        bucket("s", "📦 المخزون بسعر الشراء", ch.optDouble("stock", 0.0), listOf("مشتريات (الأصناف)" to purI, "مرتجع للموردين (الأصناف)" to -backI, "تمن البضاعة اللي اتباعت" to -cogs, "توالف" to -perish, "تعديل مباشر على الكميات" to edV, "تغيير أسعار الشراء" to pv),
            "الباقي (فرق مش متفسّر)", "لو فيه باقي: غالبًا مرتجع أو مشتريات بسعر غير سعر الصنف المتسجّل، أو تعديل سعر شراء، أو تعديل كميات.")
        bucket("v", "🧾 اللي عليك للموردين", ch.optDouble("sup", 0.0), listOf("مشتريات" to purT, "مرتجع" to -backT, "دفعت" to -supOut, "قبضت" to supIn, "خصم" to -disc),
            "الباقي (فرق مش متفسّر)", "الرقم ده عليك: لو زاد، الصافي بيقل.")
        val cash = res.optDouble("cash", 0.0)
        if (Math.abs(cash) >= 1) bx.addView(text("الخزن والعملاء مع بعض: فرق ${finSigned(cash)} مش متفسّر (البيع الآجل بيلغي بعضه بين الاتنين).", 11.5f, "#8A5A00").apply { setPadding(0, dp(10), 0, 0) })
        if (edL.isNotEmpty()) {
            bx.addView(text("✏️ تعديل مباشر على الكميات (${edL.size}) · ${finSigned(edV)} · اتحسب في المفروض", 12.5f, INK, true).apply { setPadding(0, dp(12), 0, 0) })
            edL.take(30).forEach { e ->
                val dl = e.optDouble("delta", 0.0)
                val v = if (e.isNull("value")) "سعره مش ظاهر" else "${if (dl > 0) "+" else "−"}${money.format(Math.abs(dl))} × ${money.format(e.optDouble("price", 0.0))} = ${finSigned(e.optDouble("value", 0.0))}"
                bx.addView(text("• ${e.optString("item")}: ${money.format(e.optDouble("before", 0.0))} ← ${money.format(e.optDouble("after", 0.0))} ($v) · ${e.optString("by")} ${e.optString("at").takeLast(5)}", 11.5f, MUTED))
            }
            if (edL.size > 30) bx.addView(text("… و${edL.size - 30} تعديل كمان", 11.5f, FAINT))
        }
        if (prc != null && prc.optInt("changed") > 0) {
            bx.addView(text("🏷️ أسعار الشراء اتغيرت في ${prc.optInt("changed")} صنف · ${finSigned(pv)} (غلي ${finSigned(prc.optDouble("upSum", 0.0))} · رخص ${finSigned(prc.optDouble("downSum", 0.0))})", 12.5f, INK, true).apply { setPadding(0, dp(12), 0, 0) })
            bx.addView(text("الأثر = الكمية اللي كانت عندك قبل الفاتورة × (السعر الجديد − القديم)", 11f, FAINT))
            val lst = (objs(j(prc, "up")) + objs(j(prc, "down"))).sortedByDescending { Math.abs(it.optDouble("value", 0.0)) }
            lst.take(20).forEach { x -> bx.addView(text("• ${x.optString("n")}: ${money.format(x.optDouble("old", 0.0))} ← ${money.format(x.optDouble("neu", 0.0))} × ${money.format(x.optDouble("before", 0.0))} = ${finSigned(x.optDouble("value", 0.0))}", 11.5f, MUTED)) }
            if (prc.optInt("changed") > 20) bx.addView(text("… و${prc.optInt("changed") - 20} صنف كمان", 11.5f, FAINT))
        }
        root.addView(bx)

        // بيع بعد نص الليل: اتحسب في يومه
        val nb = d.optJSONObject("night")?.optJSONObject("before"); val na = d.optJSONObject("night")?.optJSONObject("after")
        val nNotes = listOfNotNull(
            na?.takeIf { it.optInt("n") > 0 }?.let { "${it.optInt("n")} فاتورة بيع بعد 12 بالليل (${money.format(it.optDouble("net", 0.0))} ج) اتحسبوا في اليوم ده" },
            nb?.takeIf { it.optInt("n") > 0 }?.let { "${it.optInt("n")} فاتورة قبل 4 الفجر (${money.format(it.optDouble("net", 0.0))} ج) اتشالوا لأنهم تبع الليلة اللي قبله" })
        val note = "🕓 الموقف المالي بيتصوّر كل يوم 4 الفجر، فشغل اليوم = من 4 الفجر لـ 4 الفجر اللي بعده." + (if (nNotes.isNotEmpty()) "\n" + nNotes.joinToString("\n") else "") +
            "\nالأرقام من سيستم المحل نفسه (${d.optString("pos")}) · آخر حساب " + SimpleDateFormat("h:mm a", Locale.forLanguageTag("ar-EG-u-nu-latn")).format(Date(d.optLong("at")))
        root.addView(text(note, 11f, FAINT).apply { setPadding(dp(4), dp(16), dp(4), dp(10)) })
    }

    // ── 📈 الرسوم البيانية ──
    private var loadingCharts = false
    private var chartsErr: String? = null
    private fun refreshCharts(say: Boolean) {
        if (loadingCharts) { swipe?.isRefreshing = false; return }
        loadingCharts = true; if (page == "charts") render()
        bg({ Charts.load(this) }) { e -> loadingCharts = false; chartsErr = e; if (say && e == null) toast("اتحدّثت ✓"); render() }
    }
    // كارت في الرئيسية بيفتح الرسوم
    private fun chartCard(title: String, sub: String, chart: View?, notes: List<Pair<String, String>> = emptyList(), legend: List<Pair<String, Int>> = emptyList()) {
        val box = card()
        box.addView(text(title, 16f, INK, true))
        if (sub.isNotBlank()) box.addView(text(sub, 11.5f, MUTED))
        if (legend.isNotEmpty()) box.addView(LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL; layoutDirection = View.LAYOUT_DIRECTION_RTL; setPadding(0, dp(6), 0, 0)
            legend.forEach { (l, c) -> addView(TextView(this@MainActivity).apply { text = "● $l"; textSize = 11.5f; setTextColor(c); setTypeface(typeface, Typeface.BOLD); setPadding(0, 0, 0, 0)
                layoutParams = LinearLayout.LayoutParams(-2, -2).apply { marginEnd = dp(14) } }) } })
        if (chart != null) box.addView(chart, LinearLayout.LayoutParams(-1, -2).apply { topMargin = dp(10) })
        notes.forEach { (t, c) -> box.addView(text(t, 13f, c, true).apply { setPadding(0, dp(6), 0, 0) }) }
        root.addView(box)
    }
    private fun chartsPage() {
        val n = Charts.days(this)
        filterRow(listOf(
            dropChip(Charts.DAYS.map { it.first.toString() to it.second }, n.toString()) { Charts.setDays(this, it.toInt()); render(); refreshCharts(false) },
            iconBtn(if (loadingCharts) "⏳" else "↻") { refreshCharts(true) },
        ))
        val data = Charts.shifts(this)
        if (data == null) {
            emptyCard(chartsErr?.let { "⚠️ $it" } ?: "بنجهّز الرسوم…")
            if (chartsErr != null) root.addView(button("جرّب تاني", false) { chartsErr = null; refreshCharts(true) })
            else if (!loadingCharts) refreshCharts(false)
            return
        }
        root.addView(text("آخر تحديث " + SimpleDateFormat("h:mm a", Locale.forLanguageTag("ar-EG-u-nu-latn")).format(Date(data.optLong("at"))) + (chartsErr?.let { " · ⚠️ $it" } ?: "") + " · دوس على الرسمة تشوف الرقم", 11.5f, FAINT).apply { setPadding(dp(4), dp(8), 0, 0) })
        val shops = branchShops()
        val ids = shops.map { it.optString("id") }.toSet()
        val list = objs(j(data, "list")).filter { it.optString("shopId") in ids }
        val keys = Charts.dayKeys(n)
        val labels = keys.map { Charts.short(it) }
        val tips = keys.map { k -> Charts.WEEK[Charts.weekday(k)] + " " + Charts.short(k) }
        val ink = col(INK); val muted = col(MUTED); val grid = col(LINE); val cardC = col(CARD)
        val cMain = col(T.main); val cRed = col("#D93A3A"); val cGreen = col("#1B9E4B"); val cOrange = col(T.orange); val cViolet = col(T.violet)
        val jm = { v: Double -> money.format(v) + " ج" }
        fun chart(kind: String, lb: List<String>, s: List<Series>, bar: ((Int, Int) -> Int)? = null, tip: List<String>? = null) =
            ChartView(this, kind, lb, s, fReg, ink, muted, grid, cardC, jm, bar, tip)
        val byDay = list.groupBy { it.optString("day") }
        if (list.isEmpty()) { emptyCard("مفيش ورديات في الفترة دي"); return }

        // 1) المبيعات يوم بيوم
        val sales = keys.map { k -> byDay[k]?.filter { !it.isNull("sales") }?.takeIf { it.isNotEmpty() }?.sumOf { it.optDouble("sales") } }
        val known = sales.filterNotNull()
        if (known.isNotEmpty()) {
            val avg = known.average()
            val notes = mutableListOf("الإجمالي ${jm(known.sum())} · متوسط اليوم ${jm(avg)}" to INK)
            if (known.size > 1) {
                val hi = sales.indexOf(known.max()); val lo = sales.indexOf(known.min())
                notes += "⬆ أعلى يوم: ${tips[hi]} · ${jm(known.max())}" to "#1B7F3B"
                notes += "⬇ أقل يوم: ${tips[lo]} · ${jm(known.min())}" to "#C62828"
            }
            if (n >= 14) {
                val last = sales.takeLast(7).filterNotNull(); val prev = sales.dropLast(7).takeLast(7).filterNotNull()
                if (last.isNotEmpty() && prev.isNotEmpty() && prev.average() > 0) {
                    val ch = (last.average() - prev.average()) / prev.average() * 100
                    notes += (if (ch >= 0) "📈 آخر أسبوع أعلى من اللي قبله بـ ${money.format(Math.round(ch).toDouble())}%" else "📉 آخر أسبوع أقل من اللي قبله بـ ${money.format(Math.round(-ch).toDouble())}%") to (if (ch >= 0) "#1B7F3B" else "#C62828")
                }
            }
            chartCard("📈 المبيعات يوم بيوم", "من تقفيل المحاسب · الخط المتقطّع هو المتوسط", chart("line", labels, listOf(
                Series("المبيعات", sales, cMain, fill = true), Series("المتوسط", keys.map { avg }, muted, dashed = true)), tip = tips), notes)
        } else chartCard("📈 المبيعات يوم بيوم", "لسه مفيش ورديات اتقفلت في الفترة دي", null)

        // 2) عجوزات الكاشيرية
        val cash = list.filter { it.optString("cashier").isNotBlank() }.groupBy { it.optString("cashier").trim() }.map { (name, l) ->
            Triple(name, l.filter { it.optString("diffKind") == "shortage" }.sumOf { it.optDouble("diffAmount") }, l.filter { it.optString("diffKind") == "overage" }.sumOf { it.optDouble("diffAmount") }) to l
        }.sortedWith(compareByDescending<Pair<Triple<String, Double, Double>, List<JSONObject>>> { it.first.second }.thenByDescending { it.first.third }).take(15)
        if (cash.isNotEmpty()) {
            val top = cash.first()
            val notes = mutableListOf<Pair<String, String>>()
            if (top.first.second > 0) notes += "🔴 أكتر عجز: ${top.first.first} · ${jm(top.first.second)} في ${top.second.count { it.optString("diffKind") == "shortage" && it.optDouble("diffAmount") > 0 }} وردية" to "#C62828"
            val clean = cash.filter { it.first.second == 0.0 && it.second.any { x -> x.optString("status") == "closed" } }.map { it.first.first }
            if (clean.isNotEmpty()) notes += "✓ من غير عجز: ${clean.joinToString("، ")}" to "#1B7F3B"
            chartCard("🔻 عجوزات الكاشيرية", "مجموع العجز والزيادة لكل كاشير في الفترة", chart("hbars", cash.map { it.first.first }, listOf(
                Series("عجز", cash.map { it.first.second }, cRed), Series("زيادة", cash.map { it.first.third }, cGreen))), notes, listOf("عجز" to cRed, "زيادة" to cGreen))
        }

        // 3) العجز يوم بيوم
        val shortD = keys.map { k -> byDay[k]?.filter { it.optString("diffKind") == "shortage" }?.sumOf { it.optDouble("diffAmount") } ?: 0.0 }
        val overD = keys.map { k -> byDay[k]?.filter { it.optString("diffKind") == "overage" }?.sumOf { it.optDouble("diffAmount") } ?: 0.0 }
        if (shortD.any { it > 0 } || overD.any { it > 0 }) {
            val notes = mutableListOf("إجمالي العجز ${jm(shortD.sum())} · الزيادة ${jm(overD.sum())}" to INK)
            if (n >= 14) {
                val a = shortD.takeLast(7).sum(); val b = shortD.dropLast(7).takeLast(7).sum()
                if (a != b) notes += (if (a < b) "👍 العجز في آخر أسبوع أقل من اللي قبله (${jm(a)} قصاد ${jm(b)})" to "#1B7F3B" else "⚠️ العجز في آخر أسبوع أكتر من اللي قبله (${jm(a)} قصاد ${jm(b)})" to "#C62828")
            }
            chartCard("📉 العجز يوم بيوم", "العجز بيزيد ولا بيقل؟", chart("bars", labels, listOf(Series("عجز", shortD, cRed), Series("زيادة", overD, cGreen)), tip = tips), notes, listOf("عجز" to cRed, "زيادة" to cGreen))
        }

        // 4) المصروفات يوم بيوم
        val expD = keys.map { k -> byDay[k]?.sumOf { it.optDouble("expenses") } ?: 0.0 }
        if (expD.any { it > 0 }) {
            val notes = mutableListOf("الإجمالي ${jm(expD.sum())} · متوسط اليوم ${jm(expD.sum() / keys.size)}" to INK)
            // النسبة من الورديات اللي اتقفلت بس (اللي ليها مبيعات)
            val closed = list.filter { !it.isNull("sales") }
            val cs = closed.sumOf { it.optDouble("sales") }
            if (cs > 0) notes += "المصروفات = ${String.format(Locale.US, "%.1f", closed.sumOf { it.optDouble("expenses") } / cs * 100)}% من المبيعات" to "#7A3300"
            val hi = expD.indexOf(expD.max()); notes += "أكتر يوم: ${tips[hi]} · ${jm(expD.max())}" to MUTED
            chartCard("💸 المصروفات يوم بيوم", "كل مصروفات الورديات", chart("bars", labels, listOf(Series("المصروفات", expD, cOrange)), tip = tips), notes)
        }

        // 5) أحسن يوم في الأسبوع
        val wk = (0..6).map { w -> keys.indices.filter { Charts.weekday(keys[it]) == w }.mapNotNull { sales[it] }.takeIf { it.isNotEmpty() }?.average() }
        if (wk.count { it != null } >= 3) {
            val vals = wk.map { it ?: 0.0 }
            val best = vals.indexOf(vals.max())
            val worst = wk.indices.filter { wk[it] != null }.minByOrNull { vals[it] }!!
            val soft = col(T.mainSoft)
            chartCard("📅 أحسن يوم في الأسبوع", "متوسط مبيعات كل يوم في الفترة", chart("bars", Charts.WEEK, listOf(Series("متوسط المبيعات", vals, cMain)), bar = { _, i -> if (i == best) cMain else soft }),
                listOf("⭐ أحسن يوم: ${Charts.WEEK[best]} · متوسط ${jm(vals[best])}" to "#1B7F3B", "أضعف يوم: ${Charts.WEEK[worst]} · متوسط ${jm(vals[worst])}" to MUTED))
        }

        // 6) مقارنة الفروع
        if (shops.size > 1) {
            val rows = shops.map { s -> val l = list.filter { it.optString("shopId") == s.optString("id") }
                Triple(s.optString("name"), l.filter { !it.isNull("sales") }.sumOf { it.optDouble("sales") }, l.filter { it.optString("diffKind") == "shortage" }.sumOf { it.optDouble("diffAmount") }) }
                .sortedByDescending { it.second }
            chartCard("🏪 مقارنة الفروع", "المبيعات والعجز لكل فرع في الفترة", chart("hbars", rows.map { it.first }, listOf(Series("المبيعات", rows.map { it.second }, cMain), Series("العجز", rows.map { it.third }, cRed))),
                listOf("🥇 الأعلى مبيعات: ${rows.first().first}" to "#1B7F3B"), listOf("المبيعات" to cMain, "العجز" to cRed))
        }

        // 7) تحصيل أبو سمرة
        val abo = Charts.abo(this)
        val sums = aboFilter(AboReport.sums(abo)).filter { it.saved > 0 }
        if (sums.isNotEmpty()) {
            val dates = sums.flatMap { s -> s.days.map { it.optString("date") } }.filter { it.isNotBlank() }.distinct().sorted()
            fun per(f: (AboReport.Sum, JSONObject) -> Double) = dates.map { d -> sums.sumOf { s -> s.days.filter { it.optString("date") == d }.sumOf { f(s, it) } } }
            val exp = per { s, x -> x.optDouble("net", 0.0) * s.pct / 100 }
            val paid = per { _, x -> x.optDouble("paid", 0.0) }
            val diff = paid.sum() - exp.sum()
            chartCard("💰 تحصيل أبو سمرة", "المفروض يتحصّل قصاد اللي اتحصّل فعلًا", chart("line", dates.map { Charts.short(it) }, listOf(Series("المفروض", exp, cViolet), Series("اتحصّل", paid, cGreen)),
                tip = dates.map { Charts.WEEK[Charts.weekday(it)] + " " + Charts.short(it) }),
                listOf("المفروض ${jm(exp.sum())} · اتحصّل ${jm(paid.sum())}" to INK,
                    (if (Math.abs(diff) < 1) "✓ تمام · اتحصّل كله" else if (diff < 0) "🔴 عجز ${jm(-diff)}" else "🟢 زيادة ${jm(diff)}") to (if (diff < -1) "#C62828" else "#1B7F3B")),
                listOf("المفروض" to cViolet, "اتحصّل" to cGreen))
        }
        root.addView(text("المبيعات من تقفيل المحاسب، فالنهارده بيبان بعد ما الورديات تتقفل. فلتر الفرع اللي فوق شغال على كل الرسوم.", 11f, FAINT).apply { setPadding(dp(4), dp(16), dp(4), dp(10)) })
    }

    // ── 💼 حسابي في المحلات ──
    private var loadingMine = false
    private var mineErr: String? = null
    private fun refreshMine(say: Boolean) {
        if (loadingMine) return
        loadingMine = true; if (page == "mine") render()
        bg({ MyAccounts.load(this) }) { e -> loadingMine = false; mineErr = e; if (say && e == null) toast("اتحدّثت ✓"); render() }
    }
    private fun minePage() {
        val sc = MyAccounts.shopsCached(this)
        if (sc == null || !MyAccounts.hasAny(this)) {
            if (sc == null && !loadingMine) { loadingMine = true; bg({ MyAccounts.loadShops(this) }) { e -> loadingMine = false; mineErr = e; render() } }
            root.addView(card().apply {
                addView(text("💼 لسه مربطتش حسابك", 17f, INK, true))
                addView(text("لو ليك حساب عميل في البدر بتاع أي محل من محلاتك (زي «ابراهيم قطب» في مايو)، اختاره مرة، وهتشوف رصيدك وكشف حسابك: كل حاجة اتضافت عليك أو اتدفعت منك، من أنهي درج، وإمتى. وييجيلك إشعار بأي عملية جديدة.", 13f, MUTED).apply { setPadding(0, dp(6), 0, 0) })
                addView(button("اربط حساباتك") { go("set_mine") }.apply { layoutParams = LinearLayout.LayoutParams(-1, dp(50)).apply { topMargin = dp(14) } })
            })
            return
        }
        val data = MyAccounts.cached(this)
        if (data == null) { emptyCard(mineErr ?: "بنجيب كشف حسابك من البدر…"); if (!loadingMine && mineErr == null) refreshMine(false); if (mineErr != null) root.addView(button("جرّب تاني", false) { mineErr = null; refreshMine(true) }); return }
        root.addView(text("آخر تحديث " + SimpleDateFormat("h:mm a", Locale.forLanguageTag("ar-EG-u-nu-latn")).format(Date(data.optLong("at"))) + (mineErr?.let { " · ⚠️ $it" } ?: "") + " · اسحب لتحت علشان تحدّث", 11.5f, MUTED).apply { setPadding(dp(4), dp(10), dp(4), 0) })
        filterRow(listOf(
            dropChip(listOf("1" to "النهارده", "2" to "من امبارح", "7" to "آخر 7 أيام", "30" to "آخر 30 يوم", "62" to "آخر شهرين"), MyAccounts.days(this).toString()) { MyAccounts.setDays(this, it.toInt()); refreshMine(false) },
            iconBtn("✏️") { go("set_mine") },
        ))
        val sel = Home.shop(this)
        val accs = objs(j(data, "shops")).filter { sel.isEmpty() || it.optString("shopId") == sel }
        // الرصيد في كل محل
        root.addView(card().apply {
            addView(text("رصيدك في البدر", 14f, INK, true))
            accs.forEach { s ->
                val rs = objs(j(s, "rows"))
                val added = rs.sumOf { it.optDouble("to", 0.0) }; val paid = rs.sumOf { it.optDouble("from", 0.0) }
                addView(LinearLayout(this@MainActivity).apply {
                    orientation = LinearLayout.HORIZONTAL; layoutDirection = View.LAYOUT_DIRECTION_RTL; gravity = Gravity.CENTER_VERTICAL; setPadding(0, dp(10), 0, 0)
                    addView(LinearLayout(this@MainActivity).apply { orientation = LinearLayout.VERTICAL; layoutParams = LinearLayout.LayoutParams(0, -2, 1f)
                        addView(text("📍 " + s.optString("shopName"), 14f, INK, true))
                        addView(text("باسم: " + s.optString("client") + (s.optString("error").takeIf { it.isNotBlank() }?.let { " · ⚠️ " + mineErrText(it) } ?: ""), 12f, if (s.optString("error").isNotBlank()) "#B3261E" else MUTED))
                        if (rs.isNotEmpty()) addView(text("في الفترة دي: اتضاف عليك ${money.format(added)} · اتدفع منك ${money.format(paid)}", 11.5f, MUTED)) })
                    addView(text(if (s.isNull("balance")) "—" else money.format(s.optDouble("balance")) + " ج", 17f, INK, true))
                })
            }
        })
        val list = MyAccounts.rows(data).filter { sel.isEmpty() || it.optString("shopId") == sel }
        if (list.isEmpty()) { emptyCard("مفيش عمليات على حسابك في الفترة دي"); return }
        val multiShop = accs.size > 1
        var lastDay = ""
        list.forEach { x ->
            val d = x.optString("day")
            if (d != lastDay) { lastDay = d; root.addView(text(luDay(d), 12.5f, MUTED, true).apply { setPadding(dp(6), dp(12), dp(6), 0) }) }
            val add = x.optDouble("to", 0.0) > 0
            val box = LinearLayout(this).apply {
                orientation = LinearLayout.HORIZONTAL; layoutDirection = View.LAYOUT_DIRECTION_RTL; gravity = Gravity.CENTER_VERTICAL
                setPadding(dp(12), dp(10), dp(12), dp(10)); background = round(CARD, 18)
                layoutParams = LinearLayout.LayoutParams(-1, -2).apply { topMargin = dp(6) }
            }
            box.addView(TextView(this).apply {
                text = if (add) "＋" else "−"; textSize = 15f; setTypeface(typeface, Typeface.BOLD); setTextColor(Color.WHITE); gravity = Gravity.CENTER
                background = GradientDrawable().apply { shape = GradientDrawable.OVAL; setColor(Color.parseColor(if (add) "#E65100" else "#2E7D32")) }
                layoutParams = LinearLayout.LayoutParams(dp(36), dp(36)).apply { marginEnd = dp(10) }
            })
            val mid = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL; layoutParams = LinearLayout.LayoutParams(0, -2, 1f) }
            mid.addView(text(MyAccounts.verb(x) + (if (multiShop) " · " + x.optString("shop") else ""), 14.5f, INK, true))
            mid.addView(text(listOf(x.optString("what"), x.optString("notes")).filter { it.isNotBlank() }.joinToString(" · "), 12.5f, INK))
            mid.addView(text(listOfNotNull(x.optString("at").takeIf { it.length >= 16 }?.substring(11, 16)?.let { luTime(it) }, x.optString("safe").takeIf { it.isNotBlank() }?.let { "من: $it" },
                "الرصيد بعدها ${money.format(x.optDouble("balance"))}").joinToString(" · "), 11.5f, MUTED))
            box.addView(mid)
            box.addView(text(money.format(MyAccounts.amount(x)) + " ج", 15f, if (add) "#B4441B" else "#1B7F3B", true))
            root.addView(box)
        }
    }
    private fun mineErrText(e: String) = when (e) { "noconn" -> "المحل مش مربوط بالبدر"; "poslogin" -> "البدر رفض الدخول"; else -> "مقدرناش نوصل للبدر" }

    // ربط الحساب: لكل محل، دوّر على اسمك في عملاء البدر واختاره
    private val mineQ = HashMap<String, String>()
    private val mineRes = HashMap<String, List<JSONObject>>()
    private val mineBusy = HashSet<String>()
    private var mineSugAsked = false
    private fun setMine() {
        if (!mineSugAsked) {
            mineSugAsked = true; mineRes.clear()
            loadingMine = true
            bg({ MyAccounts.loadShops(this) }) { e -> loadingMine = false; mineErr = e; if (page == "set_mine") render() }
        }
        val sc = MyAccounts.shopsCached(this)
        if (sc == null) { emptyCard(if (loadingMine) "بنجيب محلاتك…" else (mineErr ?: "مقدرناش نجيب محلاتك")); return }
        root.addView(card().apply {
            background = round("#F0E6FF", 22)
            addView(text("اكتب جزء من اسمك زي ما هو متسجل في عملاء البدر بتاع كل محل، ودوس «دوّر»، وبعدين اختار حسابك من النتايج. المحل اللي ملكش فيه حساب سيبه.", 13f, "#4A2A80"))
            if (mineErr != null) addView(text("⚠️ $mineErr", 12.5f, "#B3261E", true).apply { setPadding(0, dp(6), 0, 0) })
        })
        objs(j(sc, "shops")).forEach { s ->
            val id = s.optString("shopId")
            val box = card()
            val acc = s.optJSONObject("account")
            box.addView(text("📍 حسابك في ${s.optString("shopName")} اسمه إيه؟", 15f, INK, true))
            // أنهي بدر: بيتعرف لوحده بالاسم، ولو غلط أو ملقاهوش صاحب المحل يختار من صفوف «ربط برامج البيع»
            val ch = MyAccounts.choices(this)
            val canPick = Account.role(this) in listOf("owner", "admin", "support") && ch.isNotEmpty()
            val posLine = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL; layoutDirection = View.LAYOUT_DIRECTION_RTL; gravity = Gravity.CENTER_VERTICAL; setPadding(0, dp(4), 0, 0) }
            posLine.addView(text(if (s.optBoolean("connected")) "البدر: ${s.optString("posName")}" else "⚠️ ملقيناش البدر بتاع المحل ده بالاسم", 12.5f, if (s.optBoolean("connected")) MUTED else "#B3261E").apply { layoutParams = LinearLayout.LayoutParams(0, -2, 1f) })
            if (canPick) posLine.addView(dropChip(listOf("" to (if (s.optBoolean("connected")) "غيّر" else "اختار البدر")) + ch.map { it to it } + (if (s.optBoolean("picked")) listOf("__auto" to "↺ بالاسم لوحده") else emptyList()), "") { v ->
                if (v.isEmpty()) return@dropChip
                toast("بيتحفظ…")
                bg({ MyAccounts.pick(this, id, if (v == "__auto") "" else v) }) { e -> toast(e ?: "اتحفظ ✓"); mineRes.remove(id); render() }
            })
            box.addView(posLine)
            if (!s.optBoolean("connected")) {
                box.addView(text(if (canPick) "اختار اسم المحل من صفوف تاب «ربط برامج البيع» في «دليل الموظفين»." else "صاحب المحل يختار البدر بتاع المحل ده من هنا.", 12f, MUTED).apply { setPadding(0, dp(4), 0, 0) })
                root.addView(box); return@forEach
            }
            if (acc != null && acc.optString("id").isNotBlank()) {
                box.addView(LinearLayout(this).apply {
                    orientation = LinearLayout.HORIZONTAL; layoutDirection = View.LAYOUT_DIRECTION_RTL; gravity = Gravity.CENTER_VERTICAL; setPadding(0, dp(8), 0, 0)
                    addView(text("✅ " + acc.optString("name"), 14.5f, "#1B7F3B", true).apply { layoutParams = LinearLayout.LayoutParams(0, -2, 1f) })
                    addView(pill("فك الربط", CHIP, INK, 12f).apply { setPadding(dp(12), dp(6), dp(12), dp(6)); setOnClickListener {
                        bg({ MyAccounts.link(this@MainActivity, id, "", "") }) { e -> toast(e ?: "اتفك ✓"); render() } } })
                })
            }
            val row = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL; layoutDirection = View.LAYOUT_DIRECTION_RTL; gravity = Gravity.CENTER_VERTICAL }
            row.addView(EditText(this).apply {
                setText(mineQ[id] ?: ""); hint = if (acc != null) "دوّر على اسم تاني" else "مثلًا: ابراهيم قطب"; textSize = 16f; textDirection = View.TEXT_DIRECTION_RTL; setSingleLine()
                inputType = InputType.TYPE_CLASS_TEXT
                background = round(SOFT, 18); setTextColor(col(INK)); setHintTextColor(col(FAINT)); setPadding(dp(18), dp(12), dp(18), dp(12))
                addTextChangedListener(object : android.text.TextWatcher {
                    override fun beforeTextChanged(t: CharSequence?, a: Int, b: Int, c: Int) {}
                    override fun onTextChanged(t: CharSequence?, a: Int, b: Int, c: Int) {}
                    override fun afterTextChanged(t: android.text.Editable?) { mineQ[id] = t?.toString() ?: "" }
                })
            }, LinearLayout.LayoutParams(0, -2, 1f))
            row.addView(button(if (id in mineBusy) "…" else "دوّر") {
                val q = (mineQ[id] ?: "").trim()
                if (q.length < 2) { toast("اكتب حرفين على الأقل"); return@button }
                if (id in mineBusy) return@button
                mineBusy.add(id); render()
                bg({ val (l, e) = MyAccounts.find(this, id, q); if (l != null) mineRes[id] = l; e }) { e -> mineBusy.remove(id); if (e != null) toast(e); render() }
            }.apply { layoutParams = LinearLayout.LayoutParams(dp(90), dp(48)).apply { marginStart = dp(8) } })
            box.addView(row.apply { setPadding(0, dp(10), 0, 0) })
            mineRes[id]?.let { res ->
                if (res.isEmpty()) box.addView(text("مفيش عميل بالاسم ده · جرّب جزء تاني من الاسم", 12f, MUTED).apply { setPadding(dp(4), dp(8), 0, 0) })
                res.forEach { r ->
                    box.addView(LinearLayout(this).apply {
                        orientation = LinearLayout.HORIZONTAL; layoutDirection = View.LAYOUT_DIRECTION_RTL; gravity = Gravity.CENTER_VERTICAL
                        setPadding(dp(12), dp(10), dp(12), dp(10)); background = round(SOFT, 14)
                        layoutParams = LinearLayout.LayoutParams(-1, -2).apply { topMargin = dp(6) }
                        addView(text(r.optString("name"), 14f, INK, true).apply { layoutParams = LinearLayout.LayoutParams(0, -2, 1f) })
                        addView(text("رصيد " + money.format(r.optDouble("balance")), 12f, MUTED))
                        setOnClickListener {
                            toast("بيتربط…")
                            bg({ MyAccounts.link(this@MainActivity, id, r.optString("id"), r.optString("name")) }) { e ->
                                toast(e ?: "اتربط ✓ ${r.optString("name")}"); mineRes.remove(id); mineQ.remove(id); render()
                                if (e == null) refreshMine(false)
                            }
                        }
                    })
                }
            }
            root.addView(box)
        }
        if (MyAccounts.hasAny(this)) root.addView(button("خلصت · اعرض كشف حسابي") { go("mine"); refreshMine(false) }.apply { layoutParams = LinearLayout.LayoutParams(-1, dp(52)).apply { topMargin = dp(16) } })
        root.addView(check("🔔 ابعتلي إشعار بأي عملية جديدة على حسابي", MyAccounts.notifyOn(this)) { v -> MyAccounts.setNotify(this, v) })
    }
    private fun loadsPage() {
        val data = Loads.cached(this)
        if (data == null) { emptyCard(luErr ?: "بنجيب طلبات التحميل والتفريغ…"); if (!loadingLu && luErr == null) refreshLoads(false); if (luErr != null) root.addView(button("جرّب تاني", false) { luErr = null; refreshLoads(true) }); return }
        val at = data.optLong("at")
        root.addView(text("آخر تحديث " + SimpleDateFormat("h:mm a", Locale.forLanguageTag("ar-EG-u-nu-latn")).format(Date(at)) + (luErr?.let { " · ⚠️ $it" } ?: "") + " · اسحب لتحت علشان تحدّث", 11.5f, MUTED).apply { setPadding(dp(4), dp(10), dp(4), 0) })
        val days = Loads.days(this)
        filterRow(listOf(dropChip(listOf("1" to "النهارده", "2" to "من امبارح", "7" to "آخر 7 أيام", "30" to "آخر 30 يوم"), days.toString()) { val d = it.toInt(); Loads.setDays(this, d); refreshLoads(false) }))
        val list = objs(j(data, "list"))
        if (list.isEmpty()) { emptyCard("مفيش طلبات تحميل ولا تفريغ في الفترة دي"); return }
        val multiShop = list.map { it.optString("shop") }.distinct().size > 1
        var lastDay = ""
        list.forEach { x ->
            val d = x.optString("date")
            if (d != lastDay) { lastDay = d; root.addView(text(luDay(d), 12.5f, MUTED, true).apply { setPadding(dp(6), dp(12), dp(6), 0) }) }
            val isL = x.optString("type") == "load"
            val box = LinearLayout(this).apply {
                orientation = LinearLayout.VERTICAL; setPadding(dp(12), dp(10), dp(12), dp(10)); background = round(CARD, 18)
                layoutParams = LinearLayout.LayoutParams(-1, -2).apply { topMargin = dp(6) }
                setOnClickListener { luId = x.optString("id"); go("load") }
            }
            val line = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL; layoutDirection = View.LAYOUT_DIRECTION_RTL; gravity = Gravity.CENTER_VERTICAL }
            line.addView(TextView(this).apply {
                text = if (isL) "⬆" else "⬇"; textSize = 15f; setTypeface(typeface, Typeface.BOLD); setTextColor(Color.WHITE); gravity = Gravity.CENTER
                background = GradientDrawable().apply { shape = GradientDrawable.OVAL; setColor(Color.parseColor(if (isL) "#2E7D32" else "#E65100")) }
                layoutParams = LinearLayout.LayoutParams(dp(36), dp(36)).apply { marginEnd = dp(10) }
            })
            val mid = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL; layoutParams = LinearLayout.LayoutParams(0, -2, 1f) }
            mid.addView(text(Loads.typeName(x) + " · " + x.optString("driver"), 14.5f, INK, true).apply { maxLines = 1; ellipsize = android.text.TextUtils.TruncateAt.END })
            mid.addView(text(listOfNotNull(x.optString("truck").takeIf { it.isNotBlank() }, luTime(x.optString("t")), "${x.optJSONArray("lines")?.length() ?: 0} صنف",
                if (multiShop) x.optString("shop") else null).joinToString(" · "), 11.5f, MUTED).apply { maxLines = 1; ellipsize = android.text.TextUtils.TruncateAt.END })
            line.addView(mid)
            val (sl, sb, sf) = Loads.look(x.optString("status"))
            line.addView(pill(sl, sb, sf, 10.5f))
            box.addView(line)
            root.addView(box)
        }
    }
    private fun loadDetail() {
        val x = objs(j(Loads.cached(this), "list")).firstOrNull { it.optString("id") == luId }
        if (x == null) { emptyCard(if (loadingLu) "بنجيب الطلب…" else "الطلب ده مش موجود في الفترة المختارة"); return }
        val isL = x.optString("type") == "load"
        root.addView(LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL; setPadding(dp(16), dp(14), dp(16), dp(14))
            background = GradientDrawable(GradientDrawable.Orientation.TL_BR, intArrayOf(Color.parseColor(if (isL) "#1B5E20" else "#BF360C"), Color.parseColor(if (isL) "#43A047" else "#FF8A3D"))).apply { cornerRadius = dp(24).toFloat() }
            layoutParams = LinearLayout.LayoutParams(-1, -2).apply { topMargin = dp(12) }
            addView(text("🚚 " + Loads.typeName(x) + " · " + x.optString("driver"), 20f, "#FFFFFF", true))
            addView(text(listOfNotNull(x.optString("truck").takeIf { it.isNotBlank() }, x.optString("shop").takeIf { it.isNotBlank() }, luDay(x.optString("date")) + " " + luTime(x.optString("t")),
                "طلب ${x.optString("no")}").joinToString(" · "), 12.5f, "#E6FFFFFF"))
            val (sl, _, _) = Loads.look(x.optString("status"))
            addView(pill(sl, "#FFFFFF", ON_LIGHT, 12f).apply { (layoutParams as LinearLayout.LayoutParams).topMargin = dp(8) })
        })
        // المراحل
        val info = card()
        fun kv(k: String, v: String) { if (v.isBlank()) return
            info.addView(LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL; layoutDirection = View.LAYOUT_DIRECTION_RTL; setPadding(0, dp(5), 0, dp(5))
                addView(text(k, 13f, MUTED).apply { layoutParams = LinearLayout.LayoutParams(dp(130), -2) })
                addView(text(v, 13.5f, INK, true).apply { layoutParams = LinearLayout.LayoutParams(0, -2, 1f) }) }) }
        fun who(n: String, t: String) = listOf(n, luTime(t)).filter { it.isNotBlank() }.joinToString(" · ")
        kv("بعته المندوب", luTime(x.optString("t")))
        kv("استلمه الدعم", who(x.optString("recvBy"), x.optString("recvT")))
        kv(if (isL) "رفع الكمية" else "سجّل التفريغ", who(x.optString("upBy"), x.optString("upT")))
        if (x.optString("status") == "done") kv("اعتمدته الجودة", who(x.optString("qaBy"), x.optString("doneT")))
        if (info.childCount > 0) root.addView(info)
        // الشيت وصورة السيستم جنب بعض
        val lines = objs(x.optJSONArray("lines") ?: JSONArray())
        val sheet = card().apply {
            addView(text((if (isL) "📋 شيت التحميل" else "📋 شيت التفريغ") + " (${lines.size})", 15f, INK, true))
            lines.forEachIndexed { i, l ->
                val r = LinearLayout(this@MainActivity).apply { orientation = LinearLayout.HORIZONTAL; layoutDirection = View.LAYOUT_DIRECTION_RTL; setPadding(0, dp(7), 0, dp(7)) }
                r.addView(text("${i + 1}", 12f, MUTED).apply { layoutParams = LinearLayout.LayoutParams(dp(24), -2) })
                r.addView(text(l.optString("n") + if (l.optBoolean("extra")) "  (رجع زيادة)" else "", 13.5f, INK, true).apply { layoutParams = LinearLayout.LayoutParams(0, -2, 1f) })
                val q = if (isL) money.format(l.optDouble("qty")) + " " + l.optString("u")
                    else (if (l.optBoolean("extra")) "" else "حمّل ${money.format(l.optDouble("loaded"))} · ") + "رجع ${money.format(l.optDouble("ret"))}" +
                        (if (l.optBoolean("extra")) "" else " · اتباع ${money.format(l.optDouble("loaded") - l.optDouble("ret"))}")
                r.addView(text(q, 12.5f, if (isL) INK else MUTED, isL))
                addView(r)
                addView(View(this@MainActivity).apply { setBackgroundColor(col(LINE)); layoutParams = LinearLayout.LayoutParams(-1, dp(1)) })
            }
        }
        val shotId = x.optString("shot")
        val sys = card().apply {
            addView(text("🖥 فاتورة السيستم", 15f, INK, true))
            when {
                shotId.isBlank() -> addView(text("الدعم لسه مرفعش صورة السيستم", 12.5f, MUTED))
                shotId in luBad -> addView(text("مقدرناش نجيب الصورة · اسحب لتحت وجرّب تاني", 12f, "#B3261E"))
                !luImgs.containsKey(shotId) -> {
                    luImgs[shotId] = null; addView(text("بتتحمّل…", 12f, MUTED))
                    bg({ val b = runCatching { Loads.image(this@MainActivity, shotId) }.getOrNull(); luImgs[shotId] = b; if (b == null) luBad.add(shotId); null }) { if (page == "load") render() }
                }
                else -> luImgs[shotId]?.let { bmp ->
                    addView(ImageView(this@MainActivity).apply { setImageBitmap(bmp); adjustViewBounds = true; clipToOutline = true; background = round(SOFT, 14)
                        layoutParams = LinearLayout.LayoutParams(-1, -2).apply { topMargin = dp(6) } })
                } ?: addView(text("بتتحمّل…", 12f, MUTED))
            }
            if (x.optString("status") == "qa") addView(text("الصورة دي لسه عند الجودة بتتراجع", 11.5f, "#5B2A9E").apply { setPadding(0, dp(6), 0, 0) })
        }
        // الموبايل بالعرض أو تابلت: جنب بعض، والموبايل العادي: تحت بعض
        if (resources.configuration.screenWidthDp >= 600) {
            root.addView(LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL; layoutDirection = View.LAYOUT_DIRECTION_RTL
                addView(sheet, LinearLayout.LayoutParams(0, -2, 1f).apply { topMargin = dp(12) })
                addView(sys, LinearLayout.LayoutParams(0, -2, 1f).apply { topMargin = dp(12); marginStart = dp(10) }) })
        } else { root.addView(sheet); root.addView(sys) }
    }

    // تقرير الفاتورة: كل اللي متسجّل عليها
    private fun purchaseDetail() {
        val d = purDetail
        if (d == null) {
            root.addView(text(purDetailErr ?: "بنجيب الفاتورة…", 14f, if (purDetailErr != null) "#B3261E" else MUTED).apply { setPadding(dp(4), dp(20), dp(4), 0) })
            if (purDetailErr == null && !purLoading) { purLoading = true; bg({ val (j, e) = Purchases.detail(this, purId); purDetail = j; purDetailErr = e; null }) { purLoading = false; if (page == "purchase") render() } }
            else root.addView(button("جرّب تاني", false) { purDetailErr = null; render() })
            return
        }
        val v = d.optJSONObject("invoice") ?: JSONObject()
        val lines = objs(d.optJSONArray("lines") ?: JSONArray())
        val supName = v.optString("supplier").ifBlank { "مورد" }
        // الكارت الأساسي
        root.addView(LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL; setPadding(dp(16), dp(14), dp(16), dp(14))
            background = GradientDrawable(GradientDrawable.Orientation.TL_BR, supColor(supName)).apply { cornerRadius = dp(24).toFloat() }
            layoutParams = LinearLayout.LayoutParams(-1, -2).apply { topMargin = dp(12) }
            addView(text(supName, 20f, "#FFFFFF", true))
            addView(text(Transfers.money(v.optDouble("total")) + " ج", 30f, "#FFFFFF", true))
            addView(text(listOfNotNull(v.optString("shopName"), "${v.optInt("count")} صنف", timeOf(v.optString("createdAt"), true)).joinToString(" · "), 12.5f, "#E6FFFFFF"))
            val (sl, _, _) = Purchases.look(v.optString("status"))
            addView(pill(sl, "#FFFFFF", ON_LIGHT, 12f).apply { (layoutParams as LinearLayout.LayoutParams).topMargin = dp(8) })
        })
        // البيانات: اللي مكتوب بس
        val info = card()
        fun kv(k: String, value: String?) {
            if (value.isNullOrBlank() || value == "null") return
            val r = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL; layoutDirection = View.LAYOUT_DIRECTION_RTL; setPadding(0, dp(5), 0, dp(5)) }
            r.addView(text(k, 13f, MUTED).apply { layoutParams = LinearLayout.LayoutParams(dp(130), -2) })
            r.addView(text(value, 13.5f, INK, true).apply { layoutParams = LinearLayout.LayoutParams(0, -2, 1f) })
            info.addView(r)
        }
        fun who(n: String, t: String) = listOf(n, timeOf(t, true)).filter { it.isNotBlank() }.joinToString(" · ")
        kv("رقم فاتورة المورد", v.optString("number"))
        kv("رقمها على السيستم", v.optString("systemNo"))
        kv("رصيد المورد", v.optString("balance").let { b -> b.toDoubleOrNull()?.let { Transfers.money(it) + " ج" } ?: b })
        if (!v.isNull("typedTotal")) kv("الإجمالي المكتوب", Transfers.money(v.optDouble("typedTotal")) + " ج")
        kv("ملاحظة الإجمالي", v.optString("totalNote"))
        kv("رفعها", who(v.optString("user"), v.optString("createdAt")))
        kv("استلمها الدعم", who(v.optString("receivedBy"), v.optString("receivedAt")))
        kv("أدخلها", who(v.optString("doneBy"), v.optString("doneAt")))
        if (v.optInt("priceChanges") > 0 || v.optString("pricesBy").isNotBlank()) kv("أسعار البيع", "${v.optInt("priceChanges")} تعديل" + (v.optString("pricesBy").takeIf { it.isNotBlank() }?.let { " · $it" } ?: ""))
        kv("الجودة", who(v.optString("qaBy"), v.optString("qaAt")))
        if (v.optInt("qaRejects") > 0) kv("رجّعتها الجودة", "${v.optInt("qaRejects")} مرة")
        kv("ملاحظات الجودة", v.optString("qaNotes"))
        kv("راجعها الفرع", who(v.optString("reviewedBy"), v.optString("reviewedAt")))
        kv("ملاحظات المراجعة", v.optString("reviewNotes"))
        kv("سبب الرفض", v.optString("rejectReason"))
        kv("رفضها", who(v.optString("rejectedBy"), v.optString("rejectedAt")))
        if (v.optInt("rejectCount") > 0) kv("مرات الرفض", "${v.optInt("rejectCount")}")
        if (v.optInt("urgeCount") > 0) kv("الاستعجال", "${v.optInt("urgeCount")} مرة · آخرها ${timeOf(v.optString("urgedAt"), true)}")
        kv("ملاحظات", v.optString("notes"))
        if (info.childCount > 0) root.addView(info)

        // تقرير المدير
        v.optString("report").takeIf { it.isNotBlank() }?.let { rep ->
            root.addView(card().apply { addView(text("📋 تقرير الفاتورة", 15f, INK, true)); addView(text(rep, 13f, "#3A3950").apply { setPadding(0, dp(6), 0, 0); setTextIsSelectable(true) }) })
        }
        // الأسعار اللي اتغيّرت: مترتبة من الفرق الكبير للصغير (فرق سعر الشراء للقطعة، ولو مفيش يبقى فرق البيع)
        fun buyDiff(l: JSONObject): Double? = if (!l.isNull("oldPrice") && l.optDouble("oldPrice") > 0 && Math.abs(l.optDouble("oldPrice") - l.optDouble("piecePrice")) > 0.009) l.optDouble("piecePrice") - l.optDouble("oldPrice") else null
        fun saleDiff(l: JSONObject): Double? = if (!l.isNull("newSale") && !l.isNull("oldSale") && l.optDouble("newSale") != l.optDouble("oldSale")) l.optDouble("newSale") - l.optDouble("oldSale") else null
        val changed = lines.filter { buyDiff(it) != null || saleDiff(it) != null }
            .sortedByDescending { Math.abs(buyDiff(it) ?: saleDiff(it) ?: 0.0) }
        if (changed.isNotEmpty()) root.addView(card().apply {
            addView(text("💲 أسعار اتغيّرت (${changed.size})", 15f, INK, true))
            addView(text("مترتبة من الفرق الأكبر للأصغر", 11.5f, MUTED))
            changed.forEach { l ->
                val bd = buyDiff(l); val sd = saleDiff(l)
                val diff = bd ?: sd ?: 0.0
                val base = if (bd != null) l.optDouble("oldPrice") else l.optDouble("oldSale")
                val up = diff > 0
                val clr = if (up) "#B3261E" else "#1B7F3B"
                val parts = mutableListOf<String>()
                if (bd != null) parts += "شراء ${Transfers.money(l.optDouble("oldPrice"))} ← ${Transfers.money(l.optDouble("piecePrice"))}"
                if (sd != null) parts += "بيع ${Transfers.money(l.optDouble("oldSale"))} ← ${Transfers.money(l.optDouble("newSale"))}"
                val r = LinearLayout(this@MainActivity).apply { orientation = LinearLayout.HORIZONTAL; layoutDirection = View.LAYOUT_DIRECTION_RTL; gravity = Gravity.CENTER_VERTICAL; setPadding(0, dp(8), 0, 0) }
                val c = LinearLayout(this@MainActivity).apply { orientation = LinearLayout.VERTICAL; layoutParams = LinearLayout.LayoutParams(0, -2, 1f) }
                c.addView(text((if (up) "⬆ " else "⬇ ") + l.optString("name"), 13.5f, clr, true))
                c.addView(text(parts.joinToString(" · ") + (l.optString("saleAction").takeIf { it.isNotBlank() }?.let { " · $it" } ?: ""), 12f, MUTED))
                r.addView(c)
                val sign = if (up) "+" else "−"
                val pct = if (base > 0) " (${sign}${java.text.DecimalFormat("0.#", java.text.DecimalFormatSymbols(java.util.Locale.US)).format(Math.abs(diff) / base * 100)}%)" else ""
                r.addView(LinearLayout(this@MainActivity).apply { orientation = LinearLayout.VERTICAL; gravity = Gravity.CENTER_HORIZONTAL; setPadding(dp(8), 0, 0, 0)
                    addView(pill("$sign${java.text.DecimalFormat("#,##0.00", java.text.DecimalFormatSymbols(java.util.Locale.US)).format(Math.abs(diff))} ج", if (up) "#26B3261E" else "#261B7F3B", clr, 13.5f).apply { (layoutParams as LinearLayout.LayoutParams).marginEnd = 0 })
                    if (pct.isNotEmpty()) addView(text(pct.trim(), 10.5f, clr))
                    if (bd == null) addView(text("فرق البيع", 10f, MUTED))
                })
                addView(r)
            }
        })
        // الأصناف
        if (lines.isNotEmpty()) root.addView(card().apply {
            addView(text("📦 الأصناف (${lines.size})", 15f, INK, true))
            lines.forEach { l ->
                val r = LinearLayout(this@MainActivity).apply { orientation = LinearLayout.HORIZONTAL; layoutDirection = View.LAYOUT_DIRECTION_RTL; setPadding(0, dp(8), 0, dp(8)) }
                val c = LinearLayout(this@MainActivity).apply { orientation = LinearLayout.VERTICAL; layoutParams = LinearLayout.LayoutParams(0, -2, 1f) }
                c.addView(text(l.optString("name") + if (l.optBoolean("isNew")) "  🆕" else "", 13.5f, INK, true))
                val q = Transfers.money(l.optDouble("qty")) + " " + l.optString("unit").ifBlank { "" } +
                    (if (l.optInt("pieces") > 0 && l.optString("unit").contains("كرت")) " (${l.optInt("pieces")} قطعة)" else "") + " × " + Transfers.money(l.optDouble("piecePrice"))
                c.addView(text(q + (l.optString("barcode").takeIf { it.isNotBlank() }?.let { " · $it" } ?: ""), 11.5f, MUTED))
                r.addView(c)
                r.addView(text(Transfers.money(l.optDouble("total")), 14f, INK, true))
                addView(r)
                addView(View(this@MainActivity).apply { setBackgroundColor(col(LINE)); layoutParams = LinearLayout.LayoutParams(-1, dp(1)) })
            }
            addView(LinearLayout(this@MainActivity).apply { orientation = LinearLayout.HORIZONTAL; layoutDirection = View.LAYOUT_DIRECTION_RTL; setPadding(0, dp(10), 0, 0)
                addView(text("الإجمالي", 14f, INK, true).apply { layoutParams = LinearLayout.LayoutParams(0, -2, 1f) })
                addView(text(Transfers.money(lines.sumOf { it.optDouble("total") }) + " ج", 16f, INK, true)) })
        })
        // الصور: بتتجاب لما تدوس
        fun ids(k: String) = v.optJSONArray(k)?.let { a -> (0 until a.length()).map { a.getString(it) } } ?: emptyList()
        val groups = listOf("🧩 الصورة المدمجة" to listOfNotNull(v.optString("merged").takeIf { it.isNotBlank() }), "📷 صور الفرع" to ids("photos"), "🖥 سكرين السيستم" to ids("screens")).filter { it.second.isNotEmpty() }
        if (groups.isNotEmpty()) root.addView(card().apply {
            addView(text("🖼 الصور", 15f, INK, true))
            groups.forEach { (l, files) ->
                val open = l in purOpen
                addView(TextView(this@MainActivity).apply {
                    text = (if (open) "▾ " else "◂ ") + "$l (${files.size})"; textSize = 14f; setTypeface(typeface, Typeface.BOLD); setTextColor(col(BLUE)); setPadding(0, dp(10), 0, dp(4))
                    setOnClickListener { if (open) purOpen.remove(l) else purOpen.add(l); render() }
                })
                if (open) files.forEach { f ->
                    if (!purImgs.containsKey(f)) {
                        purImgs[f] = null
                        addView(text("بتتحمّل…", 12f, MUTED))
                        bg({ val b = runCatching { Purchases.image(this@MainActivity, purId, f) }.getOrNull(); purImgs[f] = b; if (b == null) purBad.add(f); null }) { if (page == "purchase") render() }
                    } else if (f in purBad) addView(text("مقدرناش نجيب الصورة دي", 12f, "#B3261E"))
                    else purImgs[f]?.let { bmp ->
                        addView(ImageView(this@MainActivity).apply { setImageBitmap(bmp); adjustViewBounds = true; clipToOutline = true; background = round(SOFT, 14)
                            layoutParams = LinearLayout.LayoutParams(-1, -2).apply { topMargin = dp(6) } })
                    } ?: addView(text("بتتحمّل…", 12f, MUTED))
                }
            }
        })
        // السجلات
        listOf("سجل الاستعجال" to v.optString("urgeLog"), "سجل الجودة" to v.optString("qaLog")).filter { it.second.isNotBlank() }.forEach { (k, t) ->
            root.addView(card().apply { addView(text(k, 14f, INK, true)); addView(text(t, 12f, MUTED).apply { setPadding(0, dp(4), 0, 0) }) })
        }
    }

    // ── صورة الأكونت (دايرة) ──
    private val PHOTO_REQ = 7711
    private fun avatar(size: Int, onClick: (() -> Unit)? = null): View {
        val b = Photo.get(this)
        val v: View = if (b != null) ImageView(this).apply {
            setImageBitmap(b); scaleType = ImageView.ScaleType.CENTER_CROP; clipToOutline = true
            background = GradientDrawable().apply { shape = GradientDrawable.OVAL; setColor(Color.WHITE) }
        } else TextView(this).apply {
            text = Account.name(this@MainActivity).trim().take(1).ifBlank { "👤" }; textSize = size / 2.6f; gravity = Gravity.CENTER; setTypeface(typeface, Typeface.BOLD)
            setTextColor(col(ON_LIGHT)); background = GradientDrawable().apply { shape = GradientDrawable.OVAL; setColor(col(T.lime)) }
        }
        v.layoutParams = LinearLayout.LayoutParams(dp(size), dp(size))
        onClick?.let { f -> v.setOnClickListener { f() } }
        return v
    }
    private fun pickPhoto() {
        val pick = Intent(Intent.ACTION_GET_CONTENT).setType("image/*").addCategory(Intent.CATEGORY_OPENABLE)
        val cam = Intent(android.provider.MediaStore.ACTION_IMAGE_CAPTURE)
        runCatching { startActivityForResult(Intent.createChooser(pick, "صورتك").putExtra(Intent.EXTRA_INITIAL_INTENTS, arrayOf(cam)), PHOTO_REQ) }
            .onFailure { toast("مفيش تطبيق صور على الموبايل") }
    }

    // ── الكارت الأزرق الكبير: «صباح الفل يا …» (زي تطبيق الورديات) ──
    private fun hero(at: Long, shops: List<JSONObject>) {
        val h = java.util.Calendar.getInstance(java.util.TimeZone.getTimeZone("Africa/Cairo")).get(java.util.Calendar.HOUR_OF_DAY)
        val first = Account.name(this).trim().split(" ").firstOrNull().orEmpty()
        val box = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL; setPadding(dp(18), dp(18), dp(18), dp(16)); background = GradientDrawable(GradientDrawable.Orientation.TL_BR, T.hero.drop(1).map { Color.parseColor(it) }.toIntArray()).apply { cornerRadius = dp(30).toFloat() }
            layoutParams = LinearLayout.LayoutParams(-1, -2).apply { topMargin = dp(12) }
        }
        val top = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL; layoutDirection = View.LAYOUT_DIRECTION_RTL; gravity = Gravity.CENTER_VERTICAL }
        top.addView(avatar(58) { go("set_account") }.apply { (layoutParams as LinearLayout.LayoutParams).marginEnd = dp(12)
            foreground = GradientDrawable().apply { shape = GradientDrawable.OVAL; setStroke(dp(3), Color.WHITE) } })
        top.addView(LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL; layoutParams = LinearLayout.LayoutParams(0, -2, 1f)
            addView(text((if (h < 12) "صباح الفل" else "مساء الفل") + if (first.isNotBlank()) " يا $first" else "", 24f, "#FFFFFF", true))
            addView(text(SimpleDateFormat("EEEE d/M", Locale.forLanguageTag("ar-EG-u-nu-latn")).format(Date()) + when {
                loadingHome -> " · بيتحدّث…"
                at > 0 -> " · آخر تحديث " + SimpleDateFormat("h:mm a", Locale.forLanguageTag("ar-EG-u-nu-latn")).format(Date(at))
                else -> "" } + (homeErr?.let { " · ⚠️ $it" } ?: ""), 12f, "#E6FFFFFF"))
        })
        top.addView(iconBtn(if (loadingHome) "⏳" else "↻") { refreshHome(true) }.apply { setTextColor(Color.WHITE) })
        box.addView(top)
        // أهم رقمين
        val known = shops.flatMap { objs(j(it, "reviews")) }.filter { !it.isNull("sales") }
        val open = shops.sumOf { j(it, "open").length() }
        val row = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL; layoutDirection = View.LAYOUT_DIRECTION_RTL; setPadding(0, dp(14), 0, 0) }
        listOf("مبيعات النهارده" to (if (known.isEmpty()) "—" else money.format(known.sumOf { it.optDouble("sales") }) + " ج"),
            "ورديات مفتوحة" to "$open").forEachIndexed { i, (l, v) ->
            row.addView(LinearLayout(this).apply {
                orientation = LinearLayout.VERTICAL; setPadding(dp(14), dp(10), dp(14), dp(10))
                background = GradientDrawable().apply { cornerRadius = dp(20).toFloat(); setColor(0x2EFFFFFF) }
                addView(text(l, 12f, "#E6FFFFFF")); addView(text(v, 21f, "#FFFFFF", true))
            }, LinearLayout.LayoutParams(0, -2, 1f).apply { if (i > 0) marginStart = dp(8) })
        }
        box.addView(row)
        root.addView(box)
    }

    // ── صفحة الدخول (كاملة) ──
    private var loginUser = ""
    private var loginPass = ""
    private var loginBusy = false
    private var loginErr = ""
    private fun field(hint: String, value: String, pass: Boolean, onChange: (String) -> Unit) = EditText(this).apply {
        setText(value); this.hint = hint; textSize = 16f; textDirection = View.TEXT_DIRECTION_LTR; setSingleLine()
        inputType = if (pass) InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_PASSWORD else InputType.TYPE_TEXT_VARIATION_EMAIL_ADDRESS
        background = round(SOFT, 18); setTextColor(col(INK)); setHintTextColor(col(FAINT)); setPadding(dp(18), dp(14), dp(18), dp(14))
        layoutParams = LinearLayout.LayoutParams(-1, -2).apply { topMargin = dp(10) }
        addTextChangedListener(object : android.text.TextWatcher {
            override fun beforeTextChanged(s: CharSequence?, a: Int, b: Int, c: Int) {}
            override fun onTextChanged(s: CharSequence?, a: Int, b: Int, c: Int) {}
            override fun afterTextChanged(s: android.text.Editable?) { onChange(s?.toString() ?: "") }
        })
    }
    private fun loginPage() {
        root.addView(LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL; gravity = Gravity.CENTER_HORIZONTAL; setPadding(0, dp(36), 0, 0)
            addView(ImageView(this@MainActivity).apply { setImageResource(R.mipmap.ic_launcher); clipToOutline = true; background = round("#FFFFFF", 28); layoutParams = LinearLayout.LayoutParams(dp(96), dp(96)) })
            addView(text("مدقق Owners", 28f, BLUE, true).apply { gravity = Gravity.CENTER; setPadding(0, dp(14), 0, 0) })
            addView(text("أهلًا بيك 👋 ادخل بنفس الإيميل والباسورد بتوع تطبيق الورديات", 14f, MUTED).apply { gravity = Gravity.CENTER; setPadding(dp(12), dp(4), dp(12), dp(10)) })
        })
        val box = card().apply { setPadding(dp(16), dp(10), dp(16), dp(18)) }
        box.addView(field("الإيميل أو اسم المستخدم", loginUser, false) { loginUser = it })
        box.addView(field("الباسورد", loginPass, true) { loginPass = it })
        if (loginErr.isNotBlank()) box.addView(text("⚠️ $loginErr", 13f, "#B3261E", true).apply { setPadding(dp(4), dp(10), dp(4), 0) })
        box.addView(button(if (loginBusy) "بيدخل…" else "ادخل") {
            if (loginBusy) return@button
            if (loginUser.isBlank() || loginPass.isBlank()) { loginErr = "اكتب الإيميل والباسورد"; render(); return@button }
            loginBusy = true; loginErr = ""; render()
            bg({ Account.signIn(this, loginUser, loginPass) }) { e ->
                loginBusy = false
                if (e != null) { loginErr = e; render(); return@bg }
                loginPass = ""; unlocked = true; page = "home"; render(); refreshHome(false)
            }
        }.apply { textSize = 17f; layoutParams = LinearLayout.LayoutParams(-1, dp(58)).apply { topMargin = dp(16) } })
        root.addView(box)
        root.addView(TextView(this).apply {
            text = "📱 ده موبايل المحل"; textSize = 15f; setTypeface(typeface, Typeface.BOLD); setTextColor(col(BLUE)); gravity = Gravity.CENTER
            setPadding(0, dp(18), 0, dp(8)); setOnClickListener { startShopLink() }
        })
        root.addView(TextView(this).apply {
            text = "⚙️ الصلاحيات والإعدادات"; textSize = 13f; setTextColor(col(MUTED)); gravity = Gravity.CENTER
            setPadding(0, dp(4), 0, dp(8)); setOnClickListener { go("set_link") }
        })
        root.addView(TextView(this).apply {
            text = "📤 شارك التطبيق"; textSize = 13f; setTextColor(col(MUTED)); gravity = Gravity.CENTER
            setPadding(0, dp(4), 0, dp(8)); setOnClickListener { shareApp() }
        })
    }

    // ── شاشة الأرقام (زي دخول الكاشير) ──
    private var pinBuf = ""
    private var pinStage = ""      // set1 / set2 لما بيختار رقم
    private var pinFirst = ""
    private var pinMsg = ""
    private var bioAsked = false
    private fun bioReady() = Lock.bioOn(this) && bioHw()
    private fun bioHw(): Boolean {
        if (Build.VERSION.SDK_INT < 29) return false
        val bm = getSystemService(android.hardware.biometrics.BiometricManager::class.java) ?: return false
        return if (Build.VERSION.SDK_INT >= 30) bm.canAuthenticate(android.hardware.biometrics.BiometricManager.Authenticators.BIOMETRIC_WEAK) == android.hardware.biometrics.BiometricManager.BIOMETRIC_SUCCESS
        else @Suppress("DEPRECATION") (bm.canAuthenticate() == android.hardware.biometrics.BiometricManager.BIOMETRIC_SUCCESS)
    }
    private fun bioReady0() = bioHw()
    private fun askBio() {
        if (Build.VERSION.SDK_INT < 29 || !bioReady()) return
        runCatching {
            val b = android.hardware.biometrics.BiometricPrompt.Builder(this).setTitle("افتح مدقق Owners").setSubtitle(Account.name(this))
                .setNegativeButton("الرقم السري", mainExecutor) { _, _ -> }
            if (Build.VERSION.SDK_INT >= 30) b.setAllowedAuthenticators(android.hardware.biometrics.BiometricManager.Authenticators.BIOMETRIC_WEAK)
            b.build().authenticate(android.os.CancellationSignal(), mainExecutor, object : android.hardware.biometrics.BiometricPrompt.AuthenticationCallback() {
                override fun onAuthenticationSucceeded(result: android.hardware.biometrics.BiometricPrompt.AuthenticationResult?) { unlocked = true; pinBuf = ""; render() }
            })
        }
    }
    private fun pinPage(kind: String) {
        if (kind == "set" && pinStage.isEmpty()) pinStage = "set1"
        val setting = kind == "set"
        val pinLen = if (setting) Lock.LEN else Lock.len(this)
        val col = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL; gravity = Gravity.CENTER_HORIZONTAL; setPadding(0, dp(30), 0, 0) }
        col.addView(avatar(92))
        col.addView(text(Account.name(this).ifBlank { "مدقق Owners" }, 22f, INK, true).apply { gravity = Gravity.CENTER; setPadding(0, dp(12), 0, 0) })
        col.addView(text(when {
            pinMsg.isNotBlank() -> pinMsg
            setting && pinStage == "set1" -> "اختار رقم سري من ٦ أرقام تفتح بيه التطبيق"
            setting -> "اكتب الرقم تاني علشان نتأكد"
            else -> "اكتب الرقم السري"
        }, 14f, if (pinMsg.isNotBlank()) "#B3261E" else MUTED).apply { gravity = Gravity.CENTER; setPadding(dp(12), dp(4), dp(12), dp(18)) })
        // النقط
        val dots = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL; layoutDirection = View.LAYOUT_DIRECTION_LTR; gravity = Gravity.CENTER }
        repeat(pinLen) { i ->
            dots.addView(View(this).apply {
                background = GradientDrawable().apply { shape = GradientDrawable.OVAL; setStroke(dp(2), col(if (pinMsg.isNotBlank()) "#B3261E" else INK)); if (i < pinBuf.length) setColor(col(INK)) }
                layoutParams = LinearLayout.LayoutParams(dp(20), dp(20)).apply { marginStart = dp(6); marginEnd = dp(6) }
            })
        }
        col.addView(dots)
        if (pinMsg.isNotBlank()) dots.post { dots.animate().translationX(dp(10).toFloat()).setDuration(50).withEndAction { dots.animate().translationX(-dp(10).toFloat()).setDuration(80).withEndAction { dots.animate().translationX(0f).setDuration(60).start() }.start() }.start() }
        root.addView(col)
        val wait = if (setting) 0 else Lock.waitSec(this)
        if (wait > 0) root.addView(text("محاولات كتير غلط · استنى $wait ثانية", 13f, "#B3261E", true).apply { gravity = Gravity.CENTER; setPadding(0, dp(10), 0, 0) })
        // الأرقام
        val pad = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL; setPadding(dp(18), dp(22), dp(18), 0) }
        val keys = listOf(listOf("1", "2", "3"), listOf("4", "5", "6"), listOf("7", "8", "9"), listOf(if (!setting && bioReady()) "bio" else "", "0", "del"))
        keys.forEach { r ->
            val line = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL; layoutDirection = View.LAYOUT_DIRECTION_LTR }
            r.forEachIndexed { i, k ->
                line.addView(TextView(this).apply {
                    text = when (k) { "del" -> "⌫"; "bio" -> "☝"; else -> k }; textSize = if (k == "bio") 26f else 26f; gravity = Gravity.CENTER; setTypeface(typeface, Typeface.BOLD)
                    setTextColor(col(INK)); background = if (k.isEmpty() || k == "del") null else round(if (k == "bio") "#E2FAB0" else CARD, 22)
                    isEnabled = k.isNotEmpty() && wait == 0
                    setOnClickListener {
                        when (k) {
                            "del" -> { pinBuf = pinBuf.dropLast(1); pinMsg = ""; render() }
                            "bio" -> askBio()
                            else -> { if (pinBuf.length < pinLen) { pinBuf += k; pinMsg = ""; render(); if (pinBuf.length == pinLen) Handler(Looper.getMainLooper()).postDelayed({ pinDone(setting) }, 120) } }
                        }
                    }
                }, LinearLayout.LayoutParams(0, dp(66), 1f).apply { if (i > 0) marginStart = dp(12) })
            }
            pad.addView(line, LinearLayout.LayoutParams(-1, -2).apply { topMargin = dp(12) })
        }
        root.addView(pad)
        if (!setting) root.addView(TextView(this).apply {
            text = "نسيت الرقم؟ ادخل بالإيميل تاني"; textSize = 13.5f; setTypeface(typeface, Typeface.BOLD); setTextColor(col(BLUE)); gravity = Gravity.CENTER; setPadding(0, dp(22), 0, dp(8))
            setOnClickListener {
                AlertDialog.Builder(this@MainActivity).setMessage("هتخرج من الأكونت وتدخل تاني بالإيميل والباسورد، وتختار رقم جديد. المحافظ هترجع لوحدها.")
                    .setPositiveButton("تمام") { _, _ -> Account.signOut(this@MainActivity); unlocked = false; pinBuf = ""; render() }.setNegativeButton("لأ", null).show()
            }
        })
        if (!setting && !bioAsked && wait == 0 && bioReady()) { bioAsked = true; root.post { askBio() } }
    }
    private fun pinDone(setting: Boolean) {
        val p = pinBuf; pinBuf = ""
        if (setting) {
            if (pinStage == "set1") { pinFirst = p; pinStage = "set2"; pinMsg = ""; render(); return }
            if (p != pinFirst) { pinStage = "set1"; pinFirst = ""; pinMsg = "الرقمين مش زي بعض · اختار تاني"; render(); return }
            Lock.set(this, p); pinStage = ""; pinFirst = ""; pinMsg = ""; unlocked = true; toast("✓ الرقم السري اتحفظ"); render(); return
        }
        bg({ if (Lock.check(this, p)) null else "x" }) { e ->
            if (e == null) {
                unlocked = true; pinMsg = ""
                // رقم قديم من ٤: يختار رقم جديد من ٦ دلوقتي
                if (Lock.len(this) != Lock.LEN) { Lock.clear(this); pinStage = ""; toast("الرقم السري بقى ٦ أرقام · اختار رقم جديد") }
                render(); refreshHome(false)
            }
            else { pinMsg = if (Lock.waitSec(this) > 0) "محاولات كتير غلط" else "الرقم غلط"; render() }
        }
    }

    // كارت ملخص بألوان تطبيق الورديات (لون صريح + دايرة فيها الأيقونة)
    // ── 🧾 الورديات / الوردية / المصروفات ──
    private var shiftSel: JSONObject? = null
    private var shiftEntries: List<JSONObject>? = null
    private var shiftErr: String? = null
    private var shiftLoading = false
    private fun branchShops(): List<JSONObject> {
        val all = objs(j(Home.cached(this), "shops"))
        val sel = Home.shop(this).takeIf { id -> all.any { it.optString("id") == id } } ?: ""
        return if (sel.isEmpty()) all else all.filter { it.optString("id") == sel }
    }
    private fun fmtT(ms: Double, day: Boolean = false) = if (ms <= 0) "" else SimpleDateFormat(if (day) "EEEE d/M · h:mm a" else "h:mm a", Locale.forLanguageTag("ar-EG-u-nu-latn")).format(Date(ms.toLong()))
    private fun shiftLook(st: String): Triple<String, String, String> = when (st) {
        "open" -> Triple("🟢 مفتوحة", "#E3F7E8", "#1B7F3B")
        "submitted" -> Triple("📨 اتسلّمت · مستنية المحاسب", "#FFF3D6", "#8A5A00")
        "reviewing" -> Triple("🔎 المحاسب بيراجعها", "#E3F0FF", "#1565D8")
        "reopened" -> Triple("↩ اتفتحت تاني", "#F0E6FF", "#5B2A9E")
        "disputed" -> Triple("⚠️ الكاشير اعترض", "#FFE3E3", "#B3261E")
        "closed" -> Triple("✓ اتقفلت", CHIP, "#3A3950")
        else -> Triple(st, CHIP, MUTED)
    }
    private fun emptyCard(t: String) = root.addView(LinearLayout(this).apply {
        orientation = LinearLayout.VERTICAL; gravity = Gravity.CENTER; background = round(CARD, 22); setPadding(dp(16), dp(18), dp(16), dp(18))
        layoutParams = LinearLayout.LayoutParams(-1, -2).apply { topMargin = dp(14) }
        addView(text(t, 15f, MUTED, true).apply { gravity = Gravity.CENTER })
    })

    private fun shiftsPage() {
        val shops = branchShops()
        root.addView(button("📜 سجل الورديات (الأيام اللي فاتت)", false) { go("history"); if (ShiftHistory.cached(this) == null) refreshHistory(false) }
            .apply { layoutParams = LinearLayout.LayoutParams(-1, dp(50)).apply { topMargin = dp(12) } })
        root.addView(button("📋 تقارير التقفيل اليومية", false) { go("reviews") }
            .apply { layoutParams = LinearLayout.LayoutParams(-1, dp(50)).apply { topMargin = dp(8) } })
        val list = shops.flatMap { s -> objs(j(s, "shifts")).map { it to s } }.sortedByDescending { it.first.optDouble("openedAt") }
        if (list.isEmpty()) { emptyCard(if (Home.cached(this) == null) "بنجيب الورديات…" else "مفيش ورديات النهارده"); return }
        val multi = shops.size > 1
        list.forEach { (x, s) ->
            val box = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL; setPadding(dp(14), dp(12), dp(14), dp(12)); background = round(CARD, 22)
                layoutParams = LinearLayout.LayoutParams(-1, -2).apply { topMargin = dp(10) }
                setOnClickListener { openShift(x.optString("id"), s.optString("id"), s.optString("name"), "shifts") } }
            val line = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL; layoutDirection = View.LAYOUT_DIRECTION_RTL; gravity = Gravity.CENTER_VERTICAL }
            line.addView(TextView(this).apply { text = x.optString("cashier").trim().take(1).ifBlank { "؟" }; textSize = 16f; setTypeface(typeface, Typeface.BOLD); gravity = Gravity.CENTER; setTextColor(col(INK))
                background = GradientDrawable().apply { shape = GradientDrawable.OVAL; setColor(col("#B6F000")) }; layoutParams = LinearLayout.LayoutParams(dp(40), dp(40)).apply { marginEnd = dp(10) } })
            line.addView(LinearLayout(this).apply { orientation = LinearLayout.VERTICAL; layoutParams = LinearLayout.LayoutParams(0, -2, 1f)
                addView(text(x.optString("cashier").ifBlank { "كاشير" }, 15.5f, INK, true))
                addView(text(listOfNotNull("من ${fmtT(x.optDouble("openedAt"))}", fmtT(x.optDouble("submittedAt")).takeIf { it.isNotBlank() }?.let { "سلّم $it" },
                    if (multi) s.optString("name") else null).joinToString(" · "), 11.5f, MUTED)) })
            val (sl, sb, sf) = shiftLook(x.optString("status"))
            line.addView(pill(sl, sb, sf, 10.5f))
            box.addView(line)
            // الأرقام
            val exp = objs(j(x, "expenses")).sumOf { it.optDouble("amount") }
            val nums = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL; layoutDirection = View.LAYOUT_DIRECTION_RTL; setPadding(0, dp(10), 0, 0) }
            fun num(l: String, v: String, bg: String, fg: String) = nums.addView(LinearLayout(this).apply { orientation = LinearLayout.VERTICAL; setPadding(dp(10), dp(8), dp(10), dp(8)); background = round(bg, 16)
                addView(text(l, 11f, fg)); addView(text(v, 15f, fg, true)) }, LinearLayout.LayoutParams(0, -2, 1f).apply { marginStart = dp(6) })
            num("المبيعات", if (x.isNull("sales")) "—" else money.format(x.optDouble("sales")), "#E2FAB0", "#2B3A00")
            num("المصروفات", money.format(exp), "#FFE8D6", "#7A3300")
            val dk = x.optString("diffKind"); val da = x.optDouble("diffAmount")
            num(if (dk == "overage") "زيادة" else "عجز", if (dk.isBlank() || da == 0.0) (if (x.optString("status") == "closed") "0" else "—") else money.format(da), if (dk == "overage") "#E3F7E8" else "#FFE3EA", if (dk == "overage") "#1B7F3B" else "#9A0036")
            box.addView(nums)
            root.addView(box)
        }
    }

    // ── 📜 سجل الورديات ──
    private var loadingHist = false
    private var histErr: String? = null
    private fun refreshHistory(say: Boolean) {
        if (loadingHist) return
        loadingHist = true; if (page == "history") render()
        bg({ ShiftHistory.load(this) }) { e -> loadingHist = false; histErr = e; if (say && e == null) toast("اتحدّثت ✓"); render() }
    }
    private fun historyPage() {
        val data = ShiftHistory.cached(this)
        val ids = branchShops().map { it.optString("id") }.toSet()
        val all = objs(j(data, "list")).filter { it.optString("shopId") in ids }
        val cashiers = all.map { it.optString("cashier") }.filter { it.isNotBlank() }.distinct().sorted()
        val who = ShiftHistory.cashier(this).takeIf { it in cashiers } ?: ""
        filterRow(listOf(
            dropChip(ShiftHistory.DAYS.map { it.first.toString() to it.second }, ShiftHistory.days(this).toString()) { ShiftHistory.setDays(this, it.toInt()); render(); refreshHistory(false) },
            dropChip(listOf("" to "👤 كل الكاشيرية") + cashiers.map { it to "👤 $it" }, who) { ShiftHistory.setCashier(this, it); render() },
        ))
        if (data == null) {
            emptyCard(histErr ?: "بنجيب سجل الورديات…")
            if (histErr != null) root.addView(button("جرّب تاني", false) { histErr = null; refreshHistory(false) })
            else if (!loadingHist) refreshHistory(false)
            return
        }
        root.addView(text("آخر تحديث " + SimpleDateFormat("h:mm a", Locale.forLanguageTag("ar-EG-u-nu-latn")).format(Date(data.optLong("at"))) + (histErr?.let { " · ⚠️ $it" } ?: "") + " · اسحب لتحت علشان تحدّث", 11.5f, FAINT).apply { setPadding(dp(4), dp(8), 0, 0) })
        val list = all.filter { who.isEmpty() || it.optString("cashier") == who }
        if (list.isEmpty()) { emptyCard("مفيش ورديات في الفترة دي"); return }
        // الإجمالي
        val sales = list.filter { !it.isNull("sales") }.sumOf { it.optDouble("sales") }
        val exp = list.sumOf { it.optDouble("expenses") }
        val short = list.filter { it.optString("diffKind") == "shortage" }.sumOf { it.optDouble("diffAmount") }
        val over = list.filter { it.optString("diffKind") == "overage" }.sumOf { it.optDouble("diffAmount") }
        root.addView(LinearLayout(this).apply { orientation = LinearLayout.VERTICAL; setPadding(dp(16), dp(14), dp(16), dp(14))
            background = GradientDrawable(GradientDrawable.Orientation.TL_BR, T.hero.map { Color.parseColor(it) }.toIntArray()).apply { cornerRadius = dp(28).toFloat() }
            layoutParams = LinearLayout.LayoutParams(-1, -2).apply { topMargin = dp(10) }
            addView(text("${list.size} وردية · ${list.map { it.optString("day") }.distinct().size} يوم", 13f, "#E6FFFFFF", true))
            addView(text("المبيعات " + money.format(sales) + " ج", 24f, "#FFFFFF", true))
            addView(text("المصروفات ${money.format(exp)} · عجز ${money.format(short)} · زيادة ${money.format(over)}", 12.5f, "#FFFFFF").apply { setPadding(0, dp(4), 0, 0) })
        })
        val multi = branchShops().size > 1
        val dayFmt = SimpleDateFormat("EEEE d/M", Locale.forLanguageTag("ar-EG-u-nu-latn"))
        val parse = SimpleDateFormat("yyyy-MM-dd", Locale.US)
        list.groupBy { it.optString("day") }.toSortedMap(compareByDescending { it }).forEach { (day, l) ->
            val label = runCatching { dayFmt.format(parse.parse(day)!!) }.getOrDefault(day)
            val daySales = l.filter { !it.isNull("sales") }.sumOf { it.optDouble("sales") }
            root.addView(LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL; layoutDirection = View.LAYOUT_DIRECTION_RTL; gravity = Gravity.CENTER_VERTICAL; setPadding(dp(4), dp(16), dp(4), dp(2))
                addView(text(if (day == Home.dayKey(System.currentTimeMillis())) "النهارده · $label" else label, 15f, INK, true).apply { layoutParams = LinearLayout.LayoutParams(0, -2, 1f) })
                addView(text("${l.size} وردية · ${money.format(daySales)} ج", 12f, MUTED, true)) })
            l.sortedByDescending { it.optDouble("openedAt") }.forEach { x ->
                val box = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL; setPadding(dp(14), dp(10), dp(14), dp(10)); background = round(CARD, 20)
                    layoutParams = LinearLayout.LayoutParams(-1, -2).apply { topMargin = dp(6) }
                    setOnClickListener { openShift(x.optString("id"), x.optString("shopId"), x.optString("shop"), "history") } }
                val line = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL; layoutDirection = View.LAYOUT_DIRECTION_RTL; gravity = Gravity.CENTER_VERTICAL }
                line.addView(LinearLayout(this).apply { orientation = LinearLayout.VERTICAL; layoutParams = LinearLayout.LayoutParams(0, -2, 1f)
                    addView(text(x.optString("cashier").ifBlank { "كاشير" }, 15f, INK, true))
                    addView(text(listOfNotNull(
                        fmtT(x.optDouble("openedAt")).takeIf { it.isNotBlank() }?.let { "من $it" },
                        fmtT(x.optDouble("submittedAt")).takeIf { it.isNotBlank() }?.let { "لـ $it" },
                        x.optString("closedBy").takeIf { it.isNotBlank() && x.optString("status") == "closed" }?.let { "قفلها $it" },
                        if (multi) x.optString("shop") else null).joinToString(" · "), 11.5f, MUTED)) })
                val (sl, sb, sf) = shiftLook(x.optString("status"))
                line.addView(pill(sl, sb, sf, 10.5f))
                box.addView(line)
                val nums = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL; layoutDirection = View.LAYOUT_DIRECTION_RTL; setPadding(0, dp(8), 0, 0) }
                fun num(lb: String, v: String, bg: String, fg: String) = nums.addView(LinearLayout(this).apply { orientation = LinearLayout.VERTICAL; setPadding(dp(10), dp(6), dp(10), dp(6)); background = round(bg, 14)
                    addView(text(lb, 10.5f, fg)); addView(text(v, 14f, fg, true)) }, LinearLayout.LayoutParams(0, -2, 1f).apply { marginStart = dp(6) })
                num("المبيعات", if (x.isNull("sales")) "—" else money.format(x.optDouble("sales")), "#E2FAB0", "#2B3A00")
                num("المصروفات", money.format(x.optDouble("expenses")), "#FFE8D6", "#7A3300")
                val dk = x.optString("diffKind"); val da = x.optDouble("diffAmount")
                num(if (dk == "overage") "زيادة" else "عجز", if (dk.isBlank() || da == 0.0) (if (x.optString("status") == "closed") "0" else "—") else money.format(da) + if (dk == "shortage" && x.optBoolean("acked")) " ✓" else "",
                    if (dk == "overage") "#E3F7E8" else "#FFE3EA", if (dk == "overage") "#1B7F3B" else "#9A0036")
                box.addView(nums)
                root.addView(box)
            }
        }
    }

    private var shiftFull: JSONObject? = null
    private fun openShift(id: String, shopId: String, shopName: String, back: String) {
        if (id.isBlank()) return
        shiftSel = JSONObject().put("id", id).put("shopId", shopId).put("_shop", shopName); shiftFull = null; shiftErr = null; shiftBack = back; go("shift")
    }
    private fun shiftDetail() {
        val sel = shiftSel ?: run { go("shifts"); return }
        val full = shiftFull
        if (full == null) {
            root.addView(text(shiftErr ?: "بنجيب الوردية…", 14f, if (shiftErr != null) "#B3261E" else MUTED).apply { setPadding(dp(4), dp(20), dp(4), 0) })
            if (shiftErr != null) root.addView(button("جرّب تاني", false) { shiftErr = null; render() })
            else if (!shiftLoading) { shiftLoading = true; bg({ val (f, e) = Home.shiftFull(this, sel.optString("id"), sel.optString("shopId")); shiftFull = f; shiftErr = e; null }) { shiftLoading = false; if (page == "shift") render() } }
            return
        }
        val x = full.optJSONObject("shift") ?: JSONObject()
        val shop = full.optJSONObject("shop") ?: JSONObject()
        val es = objs(full.optJSONArray("entries") ?: JSONArray())
        val (sl, _, _) = shiftLook(x.optString("status"))
        root.addView(LinearLayout(this).apply { orientation = LinearLayout.VERTICAL; setPadding(dp(16), dp(14), dp(16), dp(14)); background = GradientDrawable(GradientDrawable.Orientation.TL_BR, T.hero.map { Color.parseColor(it) }.toIntArray()).apply { cornerRadius = dp(28).toFloat() }
            layoutParams = LinearLayout.LayoutParams(-1, -2).apply { topMargin = dp(12) }
            addView(text(x.optString("cashierName").ifBlank { "كاشير" }, 22f, "#FFFFFF", true))
            addView(text(listOfNotNull(sel.optString("_shop").ifBlank { shop.optString("name") }, x.optString("registerName").takeIf { it.isNotBlank() }).joinToString(" · "), 12.5f, "#D6E6FF"))
            addView(text("فتح ${fmtT(x.optDouble("openedAt"), true)}" + (fmtT(x.optDouble("submittedAt")).takeIf { it.isNotBlank() }?.let { "\nسلّم $it" } ?: "") +
                (fmtT(x.optDouble("closedAt")).takeIf { it.isNotBlank() }?.let { "\nاتقفلت $it" + (x.optString("closedBy").takeIf { b -> b.isNotBlank() }?.let { b -> " · $b" } ?: "") } ?: ""), 12.5f, "#FFFFFF").apply { setPadding(0, dp(6), 0, 0) })
            addView(pill(sl, "#FFFFFF", ON_LIGHT, 12f).apply { (layoutParams as LinearLayout.LayoutParams).topMargin = dp(8) })
        })
        // 💰 كل خزنة: استلم كام، دخل كام، طلع كام، ودلوقتي فيها كام
        val safes = Home.safes(x, es, shop)
        val hnd = x.optJSONObject("handover")
        val modes = shop.optJSONObject("walletModes") ?: JSONObject()
        val box = card()
        box.addView(text("💰 الفلوس في الوردية", 16f, INK, true))
        safes.filter { it.open != 0.0 || it.inn != 0.0 || it.out != 0.0 }.forEach { sf ->
            val isWallet = sf.key in listOf("insta", "insta2", "insta3", "vf", "vf2", "vf3", "nbe")
            val ownerW = isWallet && modes.optString(sf.key) == "owner"
            val now = sf.open + sf.inn - sf.out
            val colr = when { sf.key == "drawer" -> "#FF7A1A"; sf.key == "side" -> "#7DB000"; sf.key.startsWith("vault:") -> "#2FBF9B"; sf.key.startsWith("m:") -> "#E0A800"; else -> "#A07CFF" }
            val c = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL; setPadding(dp(12), dp(10), dp(12), dp(10)); background = round(SOFT, 18)
                layoutParams = LinearLayout.LayoutParams(-1, -2).apply { topMargin = dp(8) } }
            c.addView(LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL; layoutDirection = View.LAYOUT_DIRECTION_RTL; gravity = Gravity.CENTER_VERTICAL
                addView(View(this@MainActivity).apply { background = round(colr, 6); layoutParams = LinearLayout.LayoutParams(dp(6), dp(26)).apply { marginEnd = dp(8) } })
                addView(text(sf.label, 14.5f, INK, true).apply { layoutParams = LinearLayout.LayoutParams(0, -2, 1f) })
                if (sf.key != "drawer" && !ownerW) addView(LinearLayout(this@MainActivity).apply { orientation = LinearLayout.VERTICAL; gravity = Gravity.END
                    addView(text("دلوقتي فيه", 10.5f, MUTED).apply { gravity = Gravity.END }); addView(text(money.format(now) + " ج", 17f, INK, true)) }) })
            val parts = mutableListOf<String>()
            if (!ownerW) parts += "استلم ${money.format(sf.open)}"
            if (sf.inn != 0.0) parts += (if (ownerW) "اتحوّل عليها " else "دخل ") + money.format(sf.inn)
            if (sf.out != 0.0) parts += "طلع ${money.format(sf.out)}"
            c.addView(text(parts.joinToString(" · "), 12f, MUTED).apply { setPadding(dp(14), dp(4), 0, 0) })
            if (sf.key == "drawer") c.addView(text(if (hnd != null) "سلّم في الدرج ${money.format(hnd.optDouble("drawerTotal", 0.0))} ج" else "رصيد الدرج الحقيقي بيبان مع التسليم (المبيعات بتتعرف ساعتها)", 11.5f, if (hnd != null) "#1B7F3B" else MUTED).apply { setPadding(dp(14), dp(2), 0, 0) })
            if (sf.key == "side" && hnd != null) c.addView(text("سلّم في الجانبي ${money.format(hnd.optDouble("side", 0.0))} ج", 11.5f, "#1B7F3B").apply { setPadding(dp(14), dp(2), 0, 0) })
            // حركة الخزنة (للجانبي والخزن والمكن)
            if (sf.key != "drawer" && !isWallet && sf.lines.isNotEmpty()) sf.lines.forEach { (t, a) ->
                c.addView(LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL; layoutDirection = View.LAYOUT_DIRECTION_RTL; setPadding(dp(14), dp(4), 0, 0)
                    addView(text(t, 11.5f, "#3A3950").apply { layoutParams = LinearLayout.LayoutParams(0, -2, 1f) })
                    addView(text((if (a >= 0) "+" else "−") + money.format(Math.abs(a)), 12f, if (a >= 0) "#1B7F3B" else "#B3261E", true)) })
            }
            box.addView(c)
        }
        root.addView(box)
        // النتيجة لو اتقفلت
        val diff = x.optDouble("diff", Double.NaN)
        if (!diff.isNaN() && x.optString("status") == "closed") root.addView(card().apply {
            background = round(if (diff < 0) "#FFE3EA" else "#E3F7E8", 24)
            addView(text(if (diff < 0) "🔴 عجز ${money.format(-diff)} ج" else if (diff > 0) "🟢 زيادة ${money.format(diff)} ج" else "✓ مضبوطة", 17f, if (diff < 0) "#9A0036" else "#1B7F3B", true))
            x.optString("shortageState").takeIf { it.isNotBlank() }?.let { addView(text(when (it) { "acked" -> "الكاشير أقرّ بالعجز"; "disputed" -> "الكاشير اعترض"; else -> it }, 12.5f, "#3A3950")) }
        })
        // كل العمليات
        val groups = es.groupBy { it.optString("type") }
        val names = mapOf("expense" to "🧾 المصروفات", "income" to "💵 الإيرادات", "transfer" to "📲 تحويلات المحافظ", "topup" to "📶 شحن رصيد", "repPay" to "🤝 سداد مندوبين",
            "withdraw" to "👤 سحب لصاحب المحل", "move" to "↔️ نقل بين الدرجين", "liquidate" to "🔁 تسييل", "xfer_out" to "➡️ فلوس لكاشير تاني", "xfer_in" to "⬅️ استلام من كاشير")
        if (es.isEmpty()) { emptyCard("مفيش عمليات في الوردية دي"); return }
        groups.entries.sortedByDescending { e -> e.value.sumOf { it.optDouble("amount") } }.forEach { (t, l) ->
            root.addView(card().apply {
                addView(LinearLayout(this@MainActivity).apply { orientation = LinearLayout.HORIZONTAL; layoutDirection = View.LAYOUT_DIRECTION_RTL
                    addView(text("${names[t] ?: t} · ${l.size}", 15f, INK, true).apply { layoutParams = LinearLayout.LayoutParams(0, -2, 1f) })
                    addView(text(money.format(l.sumOf { it.optDouble("amount") }) + " ج", 15f, INK, true)) })
                l.forEach { e ->
                    addView(LinearLayout(this@MainActivity).apply { orientation = LinearLayout.HORIZONTAL; layoutDirection = View.LAYOUT_DIRECTION_RTL; setPadding(0, dp(8), 0, dp(8))
                        addView(LinearLayout(this@MainActivity).apply { orientation = LinearLayout.VERTICAL; layoutParams = LinearLayout.LayoutParams(0, -2, 1f)
                            addView(text(Home.entryTitle(e), 13.5f, INK))
                            addView(text(fmtT(e.optDouble("createdAt")), 11f, MUTED)) })
                        addView(text(money.format(e.optDouble("amount")), 14f, INK, true)) })
                    addView(View(this@MainActivity).apply { setBackgroundColor(col(LINE)); layoutParams = LinearLayout.LayoutParams(-1, dp(1)) })
                }
            })
        }
    }

    // ── ⚖️ العجز والزيادة (الشهر) ──
    private var diffSort = "new"
    private fun diffsPage() {
        val shops = branchShops()
        val all = shops.flatMap { s -> objs(j(s, "ledger")).map { JSONObject(it.toString()).put("_shop", s.optString("name")).put("_shopId", s.optString("id")) } }
        if (all.isEmpty()) { emptyCard(if (Home.cached(this) == null) "بنجيب السجل…" else "مفيش عجز ولا زيادة الشهر ده ✓"); return }
        val sh = all.filter { it.optString("kind") == "shortage" }; val ov = all.filter { it.optString("kind") == "overage" }
        root.addView(LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL; layoutDirection = View.LAYOUT_DIRECTION_RTL; setPadding(0, dp(12), 0, 0)
            listOf(Triple("عجز", sh, T.pink), Triple("زيادة", ov, T.lime)).forEachIndexed { i, (l, li, c) ->
                addView(LinearLayout(this@MainActivity).apply { orientation = LinearLayout.VERTICAL; setPadding(dp(14), dp(12), dp(14), dp(12)); background = round(c, 24)
                    addView(text(l + " الشهر ده", 12.5f, ON_LIGHT, true)); addView(text(money.format(li.sumOf { it.optDouble("amount") }) + " ج", 22f, ON_LIGHT, true)); addView(text("${li.size} وردية", 11.5f, ON_LIGHT2)) },
                    LinearLayout.LayoutParams(0, -2, 1f).apply { if (i > 0) marginStart = dp(8) })
            } })
        // كل كاشير
        root.addView(card().apply {
            addView(text("👤 كل كاشير", 15f, INK, true))
            all.groupBy { it.optString("cashier") }.map { (c, l) -> Triple(c, l.filter { it.optString("kind") == "shortage" }.sumOf { it.optDouble("amount") }, l.filter { it.optString("kind") == "overage" }.sumOf { it.optDouble("amount") }) }
                .sortedByDescending { it.second }.forEach { (c, a, b) ->
                    addView(LinearLayout(this@MainActivity).apply { orientation = LinearLayout.HORIZONTAL; layoutDirection = View.LAYOUT_DIRECTION_RTL; setPadding(0, dp(7), 0, dp(7))
                        addView(text(c.ifBlank { "—" }, 14f, INK, true).apply { layoutParams = LinearLayout.LayoutParams(0, -2, 1f) })
                        addView(text("عجز ${money.format(a)}", 13f, "#9A0036", true).apply { setPadding(dp(10), 0, 0, 0) })
                        addView(text("زيادة ${money.format(b)}", 13f, "#1B7F3B", true).apply { setPadding(dp(10), 0, 0, 0) }) })
                }
        })
        filterRow(listOf(dropChip(listOf("new" to "الأحدث الأول", "big" to "الأكبر الأول"), diffSort) { diffSort = it; render() }))
        val sorted = if (diffSort == "big") all.sortedByDescending { it.optDouble("amount") } else all.sortedByDescending { it.optString("day") + String.format(Locale.US, "%015.0f", it.optDouble("at")) }
        val multi = shops.size > 1
        sorted.forEach { l ->
            val short = l.optString("kind") == "shortage"
            root.addView(LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL; layoutDirection = View.LAYOUT_DIRECTION_RTL; gravity = Gravity.CENTER_VERTICAL
                setPadding(dp(14), dp(10), dp(14), dp(10)); background = round(CARD, 18); layoutParams = LinearLayout.LayoutParams(-1, -2).apply { topMargin = dp(6) }
                setOnClickListener { openShift(l.optString("id"), l.optString("_shopId"), l.optString("_shop"), "diffs") }
                addView(LinearLayout(this@MainActivity).apply { orientation = LinearLayout.VERTICAL; layoutParams = LinearLayout.LayoutParams(0, -2, 1f)
                    addView(text(l.optString("cashier").ifBlank { "كاشير" }, 14.5f, INK, true))
                    addView(text(listOfNotNull(l.optString("day").takeLast(5).split("-").reversed().joinToString("/"), l.optString("by").takeIf { it.isNotBlank() }?.let { "قفلها $it" },
                        if (short) (if (l.optBoolean("acked")) "✓ أقرّ" else "لسه مأقرّش") else null, if (multi) l.optString("_shop") else null).joinToString(" · "), 11.5f, MUTED)) })
                addView(text((if (short) "عجز " else "زيادة ") + money.format(l.optDouble("amount")), 15.5f, if (short) "#9A0036" else "#1B7F3B", true)) })
        }
    }

    // ── 📋 مراجعات النهارده ──
    // ── 📋 تقارير التقفيل: يوم بيوم ──
    private var repDay = ""
    private var repList: List<JSONObject>? = null
    private var repFor = ""
    private var repErr: String? = null
    private var repLoading = false
    private var repAt = 0L
    private fun loadReports() {
        if (repLoading) return
        val day = repDay.ifBlank { Home.dayKey(System.currentTimeMillis()) }
        repLoading = true
        bg({ val (l, e) = ShiftHistory.reports(this, day); if (l != null) { repList = l; repFor = day; repAt = System.currentTimeMillis() }; repErr = e; null }) { repLoading = false; if (page == "reviews") render() }
    }
    private fun reviewsPage() {
        val now = System.currentTimeMillis()
        val today = Home.dayKey(now)
        val day = repDay.ifBlank { today }
        val dayFmt = SimpleDateFormat("EEEE d/M", Locale.forLanguageTag("ar-EG-u-nu-latn"))
        val opts = (0 until 14).map { i -> val k = Home.dayKey(now - i * 86_400_000L); k to when (i) { 0 -> "النهارده"; 1 -> "امبارح"; else -> dayFmt.format(Date(now - i * 86_400_000L)) } }
        filterRow(listOf(dropChip(opts, day) { repDay = if (it == today) "" else it; repList = null; render() }))
        val ids = branchShops().map { it.optString("id") }.toSet()
        val all = if (repFor == day) repList?.filter { it.optString("_shopId") in ids } else null
        if (all == null) {
            emptyCard(repErr ?: "بنجيب تقارير التقفيل…")
            if (repErr != null) root.addView(button("جرّب تاني", false) { repErr = null; loadReports() }) else loadReports()
            return
        }
        // النهارده: بيتحدّث لوحده لو آخر مرة أقدم من دقيقتين
        if (day == today && System.currentTimeMillis() - repAt > 2 * 60_000) loadReports()
        if (all.isEmpty()) { emptyCard(if (day == today) "لسه المحاسب مقفلش ورديات النهارده" else "مفيش ورديات اتقفلت اليوم ده"); return }
        val closed = all.filter { it.optBoolean("closed") }
        val known = all.filter { !it.isNull("sales") }
        val dsum = closed.filter { !it.isNull("diff") }.sumOf { it.optDouble("diff") }
        root.addView(LinearLayout(this).apply { orientation = LinearLayout.VERTICAL; setPadding(dp(16), dp(14), dp(16), dp(14)); background = round(T.lime, 28)
            layoutParams = LinearLayout.LayoutParams(-1, -2).apply { topMargin = dp(12) }
            addView(text("مبيعات الورديات اللي اتقفلت", 13f, ON_LIGHT, true))
            addView(text(money.format(known.sumOf { it.optDouble("sales") }) + " ج", 30f, ON_LIGHT, true))
            addView(text("${closed.size} وردية اتقفلت" + (if (all.size > closed.size) " · ${all.size - closed.size} بيتراجعوا" else "") +
                " · المصروفات ${money.format(all.sumOf { it.optDouble("expenses") })}" + " · " + (if (dsum < 0) "عجز ${money.format(-dsum)}" else if (dsum > 0) "زيادة ${money.format(dsum)}" else "مظبوطة ✓"), 12f, ON_LIGHT2)) })
        val multi = branchShops().size > 1
        all.forEach { r ->
            root.addView(LinearLayout(this).apply { orientation = LinearLayout.VERTICAL; setPadding(dp(14), dp(12), dp(14), dp(12)); background = round(CARD, 20)
                layoutParams = LinearLayout.LayoutParams(-1, -2).apply { topMargin = dp(8) }
                setOnClickListener { openShift(r.optString("id"), r.optString("_shopId"), r.optString("_shop"), "reviews") }
                addView(LinearLayout(this@MainActivity).apply { orientation = LinearLayout.HORIZONTAL; layoutDirection = View.LAYOUT_DIRECTION_RTL; gravity = Gravity.CENTER_VERTICAL
                    addView(LinearLayout(this@MainActivity).apply { orientation = LinearLayout.VERTICAL; layoutParams = LinearLayout.LayoutParams(0, -2, 1f)
                        addView(text(r.optString("cashier").ifBlank { "كاشير" }, 15f, INK, true))
                        addView(text(listOfNotNull(r.optString("by").takeIf { it.isNotBlank() }?.let { "المحاسب $it" }, fmtT(r.optDouble("closedAt")).takeIf { it.isNotBlank() }?.let { "قفلها $it" },
                            if (multi) r.optString("_shop") else null).joinToString(" · "), 11.5f, MUTED)) })
                    addView(pill(if (r.optBoolean("closed")) "✓ اتقفلت" else "🔎 بيراجعها", if (r.optBoolean("closed")) CHIP else "#E3F0FF", if (r.optBoolean("closed")) "#3A3950" else "#1565D8", 10.5f)) })
                val nums = LinearLayout(this@MainActivity).apply { orientation = LinearLayout.HORIZONTAL; layoutDirection = View.LAYOUT_DIRECTION_RTL; setPadding(0, dp(8), 0, 0) }
                fun num(l: String, v: String, bg: String, fg: String) = nums.addView(LinearLayout(this@MainActivity).apply { orientation = LinearLayout.VERTICAL; setPadding(dp(10), dp(8), dp(10), dp(8)); background = round(bg, 16)
                    addView(text(l, 11f, fg)); addView(text(v, 15f, fg, true)) }, LinearLayout.LayoutParams(0, -2, 1f).apply { marginStart = dp(6) })
                num("المبيعات", if (r.isNull("sales")) "—" else money.format(r.optDouble("sales")), "#E2FAB0", "#2B3A00")
                num("المصروفات", money.format(r.optDouble("expenses")), "#FFE8D6", "#7A3300")
                val d = if (r.isNull("diff")) Double.NaN else r.optDouble("diff")
                num(if (!d.isNaN() && d > 0) "زيادة" else "عجز", if (d.isNaN()) "—" else if (d == 0.0) "0 ✓" else money.format(Math.abs(d)), if (!d.isNaN() && d > 0) "#E3F7E8" else "#FFE3EA", if (!d.isNaN() && d > 0) "#1B7F3B" else "#9A0036")
                addView(nums)
                // الكاش والمحافظ اللي اتسلّموا
                val extra = listOfNotNull(
                    r.takeIf { !it.isNull("cash") }?.let { "الكاش المتسلّم ${money.format(it.optDouble("cash"))}" },
                    r.takeIf { !it.isNull("insta") && it.optDouble("insta") != 0.0 }?.let { "انستاباي ${money.format(it.optDouble("insta"))}" },
                    r.takeIf { !it.isNull("vf") && it.optDouble("vf") != 0.0 }?.let { "فودافون كاش ${money.format(it.optDouble("vf"))}" })
                if (extra.isNotEmpty()) addView(text(extra.joinToString(" · "), 12f, MUTED).apply { setPadding(dp(4), dp(8), dp(4), 0) }) })
        }
    }

    // ── 🏦 المحافظ: الرصيد وكل رسايلها النهارده ──
    private fun walletsPage() {
        val shops = branchShops()
        val seen = HashSet<String>()
        val all = shops.flatMap { s -> objs(j(s, "wallet")).map { JSONObject(it.toString()).put("_shop", s.optString("name")) } }
            .filter { val g = it.optString("group"); g.isEmpty() || seen.add(g) }.sortedByDescending { it.optDouble("atMs") }
        if (all.isEmpty()) { emptyCard(if (Home.cached(this) == null) "بنجيب المحافظ…" else "مفيش رسايل محافظ النهارده"); return }
        val tf = SimpleDateFormat("h:mm a", Locale.forLanguageTag("ar-EG-u-nu-latn"))
        val multi = shops.size > 1
        all.groupBy { it.optString("w") + if (multi) "|" + it.optString("_shop") else "" }.forEach { (_, l) ->
            val w = l.first().optString("w")
            val last = l.firstOrNull { !it.isNull("bal") }
            val inn = l.filter { it.optString("dir") != "out" && it.optString("status") != "rejected" }.sumOf { it.optDouble("amount") }
            val out = l.filter { it.optString("dir") == "out" }.sumOf { it.optDouble("amount") }
            val c = card()
            c.addView(LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL; layoutDirection = View.LAYOUT_DIRECTION_RTL; gravity = Gravity.CENTER_VERTICAL
                val ic = walletIcon(w)
                addView(if (ic != null) ImageView(this@MainActivity).apply { setImageDrawable(ic); layoutParams = LinearLayout.LayoutParams(dp(42), dp(42)).apply { marginEnd = dp(10) } }
                    else TextView(this@MainActivity).apply { val (cols, abbr, _) = walletLook(w); text = abbr; textSize = 12f; setTypeface(typeface, Typeface.BOLD); setTextColor(Color.WHITE); gravity = Gravity.CENTER
                        background = GradientDrawable(GradientDrawable.Orientation.TL_BR, cols).apply { shape = GradientDrawable.OVAL }; layoutParams = LinearLayout.LayoutParams(dp(42), dp(42)).apply { marginEnd = dp(10) } })
                addView(LinearLayout(this@MainActivity).apply { orientation = LinearLayout.VERTICAL; layoutParams = LinearLayout.LayoutParams(0, -2, 1f)
                    addView(text(Home.walletName(w) + if (multi) " · " + l.first().optString("_shop") else "", 15.5f, INK, true))
                    addView(text("دخل ${money.format(inn)}" + (if (out > 0) " · طلع ${money.format(out)}" else "") + " · ${l.size} رسالة", 11.5f, MUTED)) })
                addView(LinearLayout(this@MainActivity).apply { orientation = LinearLayout.VERTICAL; gravity = Gravity.END
                    addView(text("الرصيد", 10.5f, MUTED).apply { gravity = Gravity.END })
                    addView(text(last?.let { money.format(it.optDouble("bal")) + " ج" } ?: "—", 18f, BLUE, true))
                    last?.let { addView(text(tf.format(Date(it.optDouble("atMs").toLong())), 10.5f, MUTED).apply { gravity = Gravity.END }) } }) })
            l.forEach { m ->
                val o = m.optString("dir") == "out"
                val st = when (m.optString("status")) { "personal" -> "👤 شخصي"; "approved" -> "✓ تبع المحل"; "claimed" -> "✋ أكّده كاشير"; "big" -> "⚠️ مستني قرارك"; "rejected" -> "✗ مرفوض"; "auto" -> "اتسجل للمحل"; "new" -> "⏳ ظاهر للكاشير"; else -> "" }
                c.addView(LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL; layoutDirection = View.LAYOUT_DIRECTION_RTL; setPadding(0, dp(8), 0, dp(8))
                    addView(LinearLayout(this@MainActivity).apply { orientation = LinearLayout.VERTICAL; layoutParams = LinearLayout.LayoutParams(0, -2, 1f)
                        addView(text((if (o) "⬆ طالع" else "⬇ داخل") + (m.optString("from").takeIf { it.isNotBlank() }?.let { " · $it" } ?: ""), 13.5f, INK))
                        addView(text(listOfNotNull(tf.format(Date(m.optDouble("atMs").toLong())), st.ifBlank { null }, if (!m.isNull("bal")) "الرصيد بعدها ${money.format(m.optDouble("bal"))}" else null).joinToString(" · "), 11f, MUTED)) })
                    addView(text((if (o) "−" else "+") + money.format(m.optDouble("amount")), 14.5f, if (o) "#B3261E" else "#1B7F3B", true)) })
                c.addView(View(this).apply { setBackgroundColor(col(LINE)); layoutParams = LinearLayout.LayoutParams(-1, dp(1)) })
            }
            root.addView(c)
        }
    }

    // ── 🧾 تقرير المصروفات: النهارده (لايف من الرئيسية) / امبارح / آخر 7 أيام (Expenses.kt) ──
    private var loadingExp = false
    private var expErr: String? = null
    private fun refreshExp(fresh: Boolean) {
        val r = Expenses.range(this)
        if (r == "t") { refreshHome(fresh); return }
        if (loadingExp) { swipe?.isRefreshing = false; return }
        loadingExp = true; expErr = null; if (page == "expenses") render()
        bg({ Expenses.load(this, r) }) { e -> loadingExp = false; expErr = e; swipe?.isRefreshing = false; if (fresh && e == null) toast("اتحدّث ✓"); if (page == "expenses") render() }
    }
    private fun expensesPage() {
        val r = Expenses.range(this)
        filterRow(listOf(
            dropChip(Expenses.RANGES, r) { Expenses.setRange(this, it); expErr = null; render(); if (it != "t" && Expenses.cached(this, it) == null) refreshExp(false) },
            iconBtn(if (loadingExp) "⏳" else "↻") { refreshExp(true) },
        ))
        val shops = branchShops()
        val ids = shops.map { it.optString("id") }.toSet()
        val all: List<JSONObject> = if (r == "t") {
            shops.flatMap { s -> objs(j(s, "shifts")).flatMap { sh -> objs(j(sh, "expenses")).map { JSONObject(it.toString()).put("_shop", s.optString("name")).put("_shopId", s.optString("id")).put("sid", sh.optString("id")).put("day", sh.optString("day")) } } }
        } else {
            val d = Expenses.cached(this, r)
            if (d == null) {
                emptyCard(expErr?.let { "⚠️ $it" } ?: "بنجيب المصروفات…")
                if (!loadingExp && expErr == null) refreshExp(false)
                if (expErr != null) root.addView(button("جرّب تاني", false) { expErr = null; refreshExp(true) })
                return
            }
            if (expErr != null) root.addView(text("⚠️ $expErr", 12.5f, "#B3261E", true).apply { setPadding(dp(4), dp(8), dp(4), 0) })
            objs(j(d, "list")).filter { it.optString("_shopId") in ids }
        }.sortedByDescending { it.optDouble("at") }
        val label = Expenses.RANGES.first { it.first == r }.second
        if (all.isEmpty()) { emptyCard(if (r == "t" && Home.cached(this) == null) "بنجيب المصروفات…" else "مفيش مصروفات $label"); return }
        val total = all.sumOf { it.optDouble("amount") }
        // الإجمالي والأنواع
        root.addView(LinearLayout(this).apply { orientation = LinearLayout.VERTICAL; setPadding(dp(16), dp(14), dp(16), dp(14)); background = round(T.orange, 28)
            layoutParams = LinearLayout.LayoutParams(-1, -2).apply { topMargin = dp(12) }
            addView(text("مصروفات $label", 13f, ON_LIGHT, true))
            addView(text(money.format(total) + " ج", 30f, ON_LIGHT, true))
            addView(text("${all.size} مصروف" + (if (r == "7") " · متوسط اليوم ${money.format(total / 7)} ج" else ""), 12f, ON_LIGHT2))
            val kinds = LinearLayout(this@MainActivity).apply { orientation = LinearLayout.HORIZONTAL; layoutDirection = View.LAYOUT_DIRECTION_RTL; setPadding(0, dp(6), 0, 0) }
            all.groupBy { it.optString("kind") }.map { it.key to it.value.sumOf { x -> x.optDouble("amount") } }.sortedByDescending { it.second }
                .forEach { (k, v) -> kinds.addView(pill("$k ${money.format(v)}", "#FFFFFF", ON_LIGHT, 11.5f)) }
            addView(android.widget.HorizontalScrollView(this@MainActivity).apply { isHorizontalScrollBarEnabled = false; layoutDirection = View.LAYOUT_DIRECTION_RTL; addView(kinds) })
        })
        val multi = all.map { it.optString("_shopId") }.distinct().size > 1
        // لكل فرع، ولكل كاشير
        fun sumCard(t: String, rows: List<Pair<String, List<JSONObject>>>) = root.addView(card().apply {
            addView(text(t, 14f, MUTED, true))
            rows.forEach { (n, xs) -> addView(LinearLayout(this@MainActivity).apply { orientation = LinearLayout.HORIZONTAL; layoutDirection = View.LAYOUT_DIRECTION_RTL; setPadding(0, dp(6), 0, 0)
                addView(text(n, 14f, INK), LinearLayout.LayoutParams(0, -2, 1f))
                addView(text("${xs.size} · ", 12.5f, MUTED))
                addView(text(money.format(xs.sumOf { it.optDouble("amount") }) + " ج", 14f, INK, true)) }) }
        })
        fun grouped(k: String) = all.groupBy { it.optString(k).ifBlank { "؟" } }.toList().sortedByDescending { p -> p.second.sumOf { it.optDouble("amount") } }
        if (multi) sumCard("📍 كل فرع", grouped("_shop"))
        sumCard("👤 كل كاشير", grouped("cashier"))
        // كل مصروف، يوم بيوم في آخر 7 أيام
        val today = Home.dayKey(System.currentTimeMillis())
        var lastDay = ""
        all.forEach { e ->
            val day = e.optString("day").ifBlank { Home.dayKey(e.optDouble("at").toLong()) }
            if (r == "7" && day != lastDay) {
                val dsum = all.filter { (it.optString("day").ifBlank { Home.dayKey(it.optDouble("at").toLong()) }) == day }.sumOf { it.optDouble("amount") }
                section((if (day == today) "النهارده · " + finDayName(day) else finDayName(day)) + " · " + money.format(dsum) + " ج"); lastDay = day
            }
            root.addView(LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL; layoutDirection = View.LAYOUT_DIRECTION_RTL; gravity = Gravity.CENTER_VERTICAL
                setPadding(dp(14), dp(10), dp(14), dp(10)); background = round(CARD, 18); layoutParams = LinearLayout.LayoutParams(-1, -2).apply { topMargin = dp(6) }
                setOnClickListener { openShift(e.optString("sid"), e.optString("_shopId"), e.optString("_shop"), "expenses") }
                addView(LinearLayout(this@MainActivity).apply { orientation = LinearLayout.VERTICAL; layoutParams = LinearLayout.LayoutParams(0, -2, 1f)
                    addView(text(e.optString("title"), 14f, INK, true))
                    addView(text(listOfNotNull("👤 " + e.optString("cashier"), "🕒 " + fmtT(e.optDouble("at"), r == "7" && e.optDouble("at") > 0 && Home.dayKey(e.optDouble("at").toLong()) != day), if (multi) "📍 " + e.optString("_shop") else null)
                        .filter { it.length > 3 }.joinToString(" · "), 11.5f, MUTED)) })
                addView(text(money.format(e.optDouble("amount")) + " ج", 16f, INK, true)) })
        }
        root.addView(text("كل مصروف الكاشير سجّله في تطبيق الورديات (المتمسوح مش محسوب). دوسة على أي مصروف بتفتح ورديته. فلتر الفرع اللي فوق شغال.", 11f, FAINT).apply { setPadding(dp(4), dp(16), dp(4), dp(10)) })
    }

    // كارت فهيم أفندي: صورته كبيرة على الشمال وطالعة من فوق الإطار، وبيشاور على «اسأل»
    private fun fahimTile() = FrameLayout(this).apply {
        val c = col(T.main); val dark = (0.299 * Color.red(c) + 0.587 * Color.green(c) + 0.114 * Color.blue(c)) > 150
        val fg = if (dark) ON_LIGHT else "#FFFFFF"; val soft = if (dark) ON_LIGHT2 else "#E6FFFFFF"
        layoutDirection = View.LAYOUT_DIRECTION_RTL; background = round(T.main, 28); minimumHeight = dp(136); clipChildren = false; clipToPadding = false
        contentDescription = "فهيم أفندي، المساعد الذكي من مدقق. دوس علشان تسأله"
        addView(FahimPic(this@MainActivity, dp(24).toFloat(), dp(28).toFloat()), FrameLayout.LayoutParams(-1, -1))
        addView(LinearLayout(this@MainActivity).apply { orientation = LinearLayout.VERTICAL; layoutDirection = View.LAYOUT_DIRECTION_RTL
            addView(text("فهيم", 17f, fg, true)); addView(text("أفندي", 17f, fg, true)); addView(text("مساعدك الذكي", 10.5f, soft)) },
            FrameLayout.LayoutParams(-2, -2, Gravity.TOP or Gravity.RIGHT).apply { topMargin = dp(12); rightMargin = dp(14) })
        addView(text("اسأل", 15f, T.main, true).apply { gravity = Gravity.CENTER; background = round("#FFFFFF", 99); setPadding(dp(16), dp(5), dp(16), dp(5)); if (dark) setTextColor(col(ON_LIGHT)) },
            FrameLayout.LayoutParams(-2, -2, Gravity.BOTTOM or Gravity.RIGHT).apply { bottomMargin = dp(12); rightMargin = dp(12) })
    }

    private fun tile(title: String, big: String, sub: String, c0: String, @Suppress("UNUSED_PARAMETER") c2: String) = LinearLayout(this).apply {
        // نفس ألوان الثيم اللي مختاره
        val c1 = when (c0) { "#B6F000" -> T.lime; "#FF7A1A" -> T.orange; "#FF7EB0" -> T.pink; "#A07CFF" -> T.violet; "#1565D8" -> T.main; "#1B7F3B" -> T.green; "#FFC400" -> T.yellow; else -> c0 }
        val dark = run { val c = col(c1); (0.299 * Color.red(c) + 0.587 * Color.green(c) + 0.114 * Color.blue(c)) > 150 }
        val fg = if (dark) ON_LIGHT else "#FFFFFF"; val soft = if (dark) ON_LIGHT2 else "#E6FFFFFF"
        orientation = LinearLayout.VERTICAL; layoutDirection = View.LAYOUT_DIRECTION_RTL; setPadding(dp(14), dp(14), dp(14), dp(14))
        background = round(c1, 28)
        val icon = title.substringBefore(" "); val name = title.substringAfter(" ")
        addView(TextView(this@MainActivity).apply { text = icon; textSize = 18f; gravity = Gravity.CENTER
            background = GradientDrawable().apply { shape = GradientDrawable.OVAL; setColor(if (dark) 0x40FFFFFF else 0x33FFFFFF) }
            layoutParams = LinearLayout.LayoutParams(dp(40), dp(40)) })
        addView(text(name, 13f, fg, true).apply { setPadding(0, dp(10), 0, 0) })
        addView(text(big, 23f, fg, true).apply { setPadding(0, dp(2), 0, dp(2)) })
        addView(text(sub, 11.5f, soft))
    }

    private fun permRow(parent: LinearLayout, label: String, ok: Boolean, fix: () -> Unit) {
        val row = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL; gravity = Gravity.CENTER_VERTICAL; setPadding(0, dp(8), 0, 0) }
        row.addView(text((if (ok) "✅ " else "⬜ ") + label, 14f).apply { layoutParams = LinearLayout.LayoutParams(0, -2, 1f) })
        if (!ok) row.addView(button("فعّل") { fix() })
        parent.addView(row)
    }

    override fun onRequestPermissionsResult(requestCode: Int, permissions: Array<out String>, grantResults: IntArray) {
        if (requestCode == SETUP_REQ && page == "setup") suAnswer(grantResults.firstOrNull() == PackageManager.PERMISSION_GRANTED) else render()
    }
    // ── 🛠️ تجهيز التطبيق: صلاحية صلاحية (Setup.kt، والرسومات في SetupArt.kt) ──
    // المرحلة: go = افتح الصفحة · retry = رجع ولسه · ask = ظهرتلك رسالة المنع؟ · unblock = ⋮ والسماح بالإعدادات المقيّدة · again = فعّله تاني · denied = مرفوضة نهائي
    private var suKey: String? = null
    private var suPhase = "go"
    private var suWay = 0
    private var suWait = false          // فتحنا له صفحة إعدادات ومستنيين يرجع
    private var suAt = 0L
    private var suRationale = false
    private var suBack = "home"
    private val suH = Handler(Looper.getMainLooper())
    private fun suNeed(k: String? = suKey) = Setup.list(this).firstOrNull { it.key == k }
    private fun suSet(key: String?, phase: String = "go", way: Int = 0, wait: Boolean = false) {
        suKey = key; suPhase = phase; suWay = way; suWait = wait
        Setup.save(this, key?.let { Setup.Step(it, phase, way, wait) })
    }
    private fun suRestore() { Setup.saved(this)?.let { suKey = it.key; suPhase = it.phase; suWay = it.way; suWait = it.wait; page = "setup" } }
    // من أي مكان في التطبيق: يفتح التجهيز (أو صلاحية معيّنة على طول)
    private fun openSetup(key: String? = null) { suBack = if (page == "setup") suBack else page; suSet(key); go("setup") }
    // أول مرة يفتح التطبيق: تظهر لوحدها. لو كل حاجة متفعّلة مفيش داعي
    private fun setupFirst() { if (page == "home" && !Setup.seen(this)) { if (Setup.ready(this)) Setup.setSeen(this) else { suBack = "home"; page = "setup" } } }
    private fun suTop() { render(); (root.parent as? ScrollView)?.scrollTo(0, 0) }

    // اللي بعدها: أول واحدة مش متفعّلة بعد دي، ولو مفيش يرجع للكشف
    private fun suNext() {
        val l = Setup.list(this)
        suSet(l.drop(l.indexOfFirst { it.key == suKey } + 1).firstOrNull { !it.ok }?.key)
        suTop()
    }
    private fun suWays(n: Setup.Need) = if (suPhase == "unblock") Setup.unblock(this) else Setup.ways(this, n)
    private fun suOpen(from: Int = suWay) {
        val n = suNeed() ?: return
        if (n.ok) { suNext(); return }
        // رسالة السماح جوه التطبيق
        if (n.perm != null && suPhase != "unblock" && suPhase != "denied") {
            suRationale = shouldShowRequestPermissionRationale(n.perm); suAt = android.os.SystemClock.elapsedRealtime(); suWait = false
            if (runCatching { requestPermissions(arrayOf(n.perm), SETUP_REQ) }.isFailure) { suSet(n.key, "denied"); suTop() }
            return
        }
        val ways = suWays(n)
        val i = Setup.open(this, ways, from)
        if (i < 0) { suSet(n.key, suPhase, 0); toast("الصفحة مافتحتش على الموبايل ده · افتح إعدادات الموبايل بإيدك، وابحث عن «${n.name}»"); suTop(); return }
        suAt = android.os.SystemClock.elapsedRealtime()
        suSet(n.key, suPhase, i, true)
        if (i != from) toast(ways[i].say)   // فتح البديل: السطر اللي قراه كان لصفحة تانية
    }
    // رجع من الإعدادات: نفحص لوحدنا
    private fun suReturn() {
        if (page != "setup" || suKey == null || !suWait) return
        val n = suNeed() ?: run { suSet(null); return }
        suWait = false
        val quick = android.os.SystemClock.elapsedRealtime() - suAt in 0..700
        when {
            n.ok -> suDone(n)
            // الصفحة فتحت وقفلت في ساعتها = الموبايل مش بيدعمها، نجرّب البديل
            quick && suWay + 1 < suWays(n).size -> { val next = suWay + 1; suSet(n.key, suPhase, next); suOpen(next) }
            suPhase == "unblock" -> suSet(n.key, "again")
            n.key == "brand" -> suSet(n.key, "sure", suWay)   // أندرويد مابيقولش اتفعّل ولا لأ: نسأله
            else -> {
                suSet(n.key, if (n.canBeBlocked) "ask" else if (suPhase == "denied") "denied" else "retry", suWay)
                // بعض الموبايلات بتسجّل التفعيل بعد لحظة
                val was = suPhase
                listOf(500L, 1500L).forEach { suH.postDelayed({ if (!isDestroyed && page == "setup" && suKey == n.key && suPhase == was && !suWait) suNeed()?.let { if (it.ok) suDone(it) } }, it) }
            }
        }
    }
    private fun suDone(n: Setup.Need) { toast("✅ ${n.name}: اتفعّلت"); suNext() }
    private fun suAnswer(ok: Boolean) {
        val n = suNeed() ?: return
        when {
            ok || n.ok -> suDone(n)
            n.canBeBlocked -> { suSet(n.key, "ask"); suTop() }
            // مرفوضة نهائي: أندرويد رفض من غير ما يعرض الرسالة، أو كانت بتتعرض وبطلت
            !shouldShowRequestPermissionRationale(n.perm ?: "") && (suRationale || android.os.SystemClock.elapsedRealtime() - suAt < 500) -> { suSet(n.key, "denied"); suTop() }
            else -> { suSet(n.key, "retry"); suTop() }
        }
    }

    private fun setupPage() {
        val n = suNeed()
        if (n == null || n.ok) { if (suKey != null) suSet(null); setupList() } else setupStep(n)
    }
    private fun setupLink(t: String, f: () -> Unit) = root.addView(TextView(this).apply {
        text = t; textSize = 14.5f; setTypeface(typeface, Typeface.BOLD); setTextColor(col(BLUE)); gravity = Gravity.CENTER; minHeight = dp(48); setPadding(dp(8), dp(10), dp(8), dp(10)); setOnClickListener { f() }
        layoutParams = LinearLayout.LayoutParams(-1, -2).apply { topMargin = dp(6) } })
    private fun setupLeave() { suSet(null); go(suBack) }

    private fun setupList() {
        val l = Setup.list(this)
        val left = l.filter { !it.ok }
        val first = left.firstOrNull()
        root.addView(when {
            first == null -> fill(banner("#0F7B4F", "#1B9C67"), "🎉 كله تمام، التطبيق جاهز", "كل الصلاحيات متفعّلة، ومفيش حاجة تانية مطلوبة منك.", "يلا نبدأ") { setupLeave() }
            left.none { it.must } -> fill(banner("#0F7B4F", "#1B9C67"), "🎉 كله تمام، التطبيق جاهز", "فاضل حاجات اختيارية، فعّلها دلوقتي أو وقت ما تحتاجها.", "يلا نبدأ") { setupLeave() }
            else -> fill(banner("#0E2A47", "#1769C4"), "🛠️ يلا نجهّز التطبيق", "هنمشي مع بعض صلاحية صلاحية. متفعّل ${l.size - left.size} من ${l.size}.", if (left.size == l.size) "ابدأ" else "كمّل") { suSet(first.key); suTop() }
        })
        l.forEach { n ->
            root.addView(LinearLayout(this).apply {
                orientation = LinearLayout.HORIZONTAL; layoutDirection = View.LAYOUT_DIRECTION_RTL; gravity = Gravity.CENTER_VERTICAL; setPadding(dp(14), dp(14), dp(14), dp(14)); background = round(CARD, 22)
                layoutParams = LinearLayout.LayoutParams(-1, -2).apply { topMargin = dp(10) }
                addView(TextView(this@MainActivity).apply { text = n.icon; textSize = 22f; gravity = Gravity.CENTER; background = round(CHIP, 16); layoutParams = LinearLayout.LayoutParams(dp(48), dp(48)).apply { marginEnd = dp(12) } })
                addView(LinearLayout(this@MainActivity).apply { orientation = LinearLayout.VERTICAL; layoutParams = LinearLayout.LayoutParams(0, -2, 1f)
                    addView(text(n.name + if (n.must) "" else " (اختياري)", 16f, INK, true)); addView(text(n.why, 13f, MUTED))
                    addView(if (n.ok) pill("✅ متفعّلة", "#E3F5E8", "#1B7F3B", 12f) else pill("⚠️ محتاجة تفعيل", "#FFF4E0", "#8A5A00", 12f)) })
                if (!n.ok) { addView(text("‹", 24f, FAINT, true)); setOnClickListener { suSet(n.key); suTop() } }
            })
        }
        if (!Setup.reads(this)) root.addView(text("الموبايل ده مش بيقرا محافظ، فمش محتاج صلاحية الوصول إلى الإشعارات ولا رسايل البنك. لو عليه محفظة فعّلها من ☰ ← 🔗 الربط، وهتظهر هنا.", 12.5f, MUTED).apply { setPadding(dp(6), dp(14), dp(6), 0) })
        if (left.any { it.must }) setupLink(if (Account.mode(this).isEmpty()) "بعدين، دخّلني التطبيق" else "بعدين") { setupLeave() }
    }

    private fun setupStep(n: Setup.Need) {
        val l = Setup.list(this)
        val blockedAsk = suPhase == "ask"
        val sure = suPhase == "sure"
        val ways = suWays(n)
        val way = ways[suWay.coerceIn(0, ways.lastIndex)]
        val inApp = n.perm != null && suPhase !in listOf("unblock", "denied", "ask")
        root.addView(text("الخطوة ${l.indexOfFirst { it.key == n.key } + 1} من ${l.size}", 13f, MUTED, true).apply { setPadding(dp(6), dp(14), dp(6), 0) })
        fun big(t: String, primary: Boolean, f: () -> Unit) = button(t, primary, f).apply { textSize = 17f; layoutParams = LinearLayout.LayoutParams(-1, dp(56)).apply { topMargin = dp(12) } }
        root.addView(card().apply {
            addView(text("${n.icon} ${n.name}", 20f, INK, true))
            val (note, line, art) = when {
                blockedAsk -> Triple("", "ظهرتلك رسالة: «تم منع التطبيق من الوصول»؟", SetupArt.Scene.Blocked)
                sure -> Triple("", "فعّلتها لـ «مدقق Owners»؟", way.art)
                suPhase == "unblock" -> Triple("دي حماية من أندرويد، وبتتفتح مرة واحدة بس.", way.say, way.art)
                inApp -> Triple(when (suPhase) { "go" -> n.why; "again" -> "تمام، دلوقتي فعّل الإذن تاني وهيشتغل."; else -> "لسه مش متفعّلة، جرّب تاني." }, "هتطلعلك رسالة، دوس «السماح».",
                    SetupArt.Scene.Allow(when (n.key) { "sms" -> "السماح للتطبيق بقراية الرسايل؟"; "camera" -> "السماح للتطبيق بالكاميرا؟"; "mic" -> "السماح للتطبيق بتسجيل الصوت؟"; else -> "السماح للتطبيق بإرسال إشعارات؟" }))
                else -> Triple(when (suPhase) { "again" -> "تمام، دلوقتي فعّل الإذن تاني وهيشتغل."; "retry" -> "لسه مش متفعّلة، جرّب تاني."; "denied" -> "الصلاحية دي مرفوضة، وهتتفتح من صفحة التطبيق."; else -> n.why }, way.say, way.art)
            }
            if (note.isNotEmpty()) addView(text(note, 13.5f, if (suPhase == "go") MUTED else "#8A5A00", suPhase != "go").apply { setPadding(0, dp(2), 0, 0) })
            addView(text(line, 16f, INK, true).apply { setPadding(0, dp(12), 0, dp(12)) })
            addView(SetupArt(this@MainActivity, art, fReg, fBold), LinearLayout.LayoutParams(-1, -2))
            if (blockedAsk) {
                addView(big("آه، ظهرت", true) { suSet(n.key, "unblock"); suTop() })
                addView(big("لأ، ماظهرتش", false) { suSet(n.key, if (n.perm != null) "denied" else "retry"); suTop() })
            } else if (sure) {
                addView(big("آه، فعّلتها", true) { Brand.setDone(this@MainActivity); suDone(n) })
                addView(big("لأ، لسه", false) { suSet(n.key, "retry", suWay); suTop() })
            } else {
                addView(big("افتح", true) { suOpen() })
                if (suPhase == "unblock") addView(text("مش لاقي ⋮ أو الاختيار ده؟ غالبًا بيظهر بعد ما رسالة المنع تطلع مرة. ارجع فعّل الإذن الأول، ولما الرسالة تظهر تعالى هنا تاني.", 12.5f, MUTED).apply { setPadding(dp(4), dp(12), dp(4), 0) })
            }
        })
        if (!blockedAsk && !sure && !inApp && suWay + 1 < ways.size) setupLink("الصفحة مافتحتش؟ جرّب طريقة تانية") { suSet(n.key, suPhase, suWay + 1); suTop() }
        if (suPhase == "unblock") setupLink("ارجع فعّل الإذن الأول") { suSet(n.key, "again"); suTop() }
        setupLink("عدّي الخطوة دي") { suNext() }
    }

    // ربط محفظة: الرابط + الاسم + التطبيقات اللي نقرا إشعاراتها + أسماء مرسلين الرسايل
    private fun editConn(old: Conn?) {
        val box = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL; layoutDirection = View.LAYOUT_DIRECTION_RTL; setPadding(dp(20), dp(8), dp(20), 0) }
        val clip = (getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager).primaryClip?.getItemAt(0)?.text?.toString()?.trim() ?: ""
        val managed = old?.managed == true
        val url = EditText(this).apply { setText(old?.url ?: if (clip.startsWith("https://script.google.com/")) clip else ""); hint = "https://script.google.com/…"; inputType = InputType.TYPE_TEXT_VARIATION_URI; textDirection = View.TEXT_DIRECTION_LTR }
        val name = EditText(this).apply { setText(old?.name ?: ""); hint = "مثلًا: انستاباي شخصي" }
        if (!managed) {
            box.addView(text("رابط رسايل البنك من مدقق", 13f, MUTED))
            box.addView(url)
            box.addView(text("اسم المحفظة (علشان تعرفها)", 13f, MUTED))
            box.addView(name)
        }
        box.addView(text("أسماء مرسلين رسايل البنك (مفصولة بفاصلة)", 13f, MUTED))
        val senders = EditText(this).apply { setText(old?.senders?.joinToString(", ") ?: ""); hint = "مثلًا: ALEXBANK, NBE"; textDirection = View.TEXT_DIRECTION_LTR }
        box.addView(senders)
        box.addView(text("إشعارات التطبيقات اللي نقراها", 13f, MUTED).apply { setPadding(0, dp(8), 0, 0) })
        val apps = launchableApps()
        val chosen = (old?.apps ?: emptyList()).toMutableSet()
        apps.forEach { (pkg, label) ->
            box.addView(CheckBox(this).apply {
                text = label; isChecked = pkg in chosen; layoutDirection = View.LAYOUT_DIRECTION_RTL
                setOnCheckedChangeListener { _, on -> if (on) chosen.add(pkg) else chosen.remove(pkg) }
            })
        }
        AlertDialog.Builder(this).setTitle(if (old == null) "اربط محفظة" else if (managed) "${old.name} · بيقرا منين" else "عدّل الربط")
            .setView(ScrollView(this).apply { addView(box) })
            .setPositiveButton("احفظ") { _, _ ->
                val u = url.text.toString().trim()
                if (!managed && !u.startsWith("https://script.google.com/") || !u.contains("k=")) { Toast.makeText(this, "الرابط مش مظبوط · انسخه تاني من مدقق", Toast.LENGTH_LONG).show(); return@setPositiveButton }
                val names = apps.filter { it.first in chosen }.map { it.second }
                val sl = senders.text.toString().split(",", "،").map { it.trim() }.filter { it.isNotEmpty() }
                val c = if (managed) old!!.copy(apps = chosen.toList(), appNames = names, senders = sl, edited = true)
                    else Conn(old?.id ?: UUID.randomUUID().toString(), name.text.toString().trim(), u, chosen.toList(), names, sl)
                Store.saveConns(this, Store.conns(this).filter { it.id != c.id } + c)
                render()
            }.setNegativeButton("إلغاء", null).show()
    }

    // الدخول بنفس أكونت تطبيق الورديات
    private fun login() {
        val box = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL; layoutDirection = View.LAYOUT_DIRECTION_RTL; setPadding(dp(20), dp(8), dp(20), 0) }
        box.addView(text("نفس الإيميل والباسورد بتوع تطبيق الورديات", 13f, MUTED))
        val user = EditText(this).apply { hint = "الإيميل أو اسم المستخدم"; inputType = InputType.TYPE_TEXT_VARIATION_EMAIL_ADDRESS; textDirection = View.TEXT_DIRECTION_LTR }
        val pass = EditText(this).apply { hint = "الباسورد"; inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_PASSWORD; textDirection = View.TEXT_DIRECTION_LTR }
        box.addView(user); box.addView(pass)
        AlertDialog.Builder(this).setTitle("👤 ادخل بأكونتك").setView(box)
            .setPositiveButton("ادخل") { _, _ ->
                val u = user.text.toString(); val p = pass.text.toString()
                if (u.isBlank() || p.isBlank()) { toast("اكتب الإيميل والباسورد"); return@setPositiveButton }
                toast("بيدخل…")
                bg({ Account.signIn(this, u, p) }) { e -> toast(e ?: "أهلًا ${Account.name(this)} ✓ المحافظ اتظبطت"); render(); if (e == null) refreshHome(false) }
            }.setNegativeButton("إلغاء", null).show()
    }

    // ── 📱 ربط موبايل المحل بالـQR ──
    // المدير أو الأونر بيدخل مرة (من غير ما الأكونت يفضل على الموبايل) ← يختار الفرع ← يختار الشاشة (الكاشير الأساسي أو الفرعي)
    // ← QR يظهر على شاشة الكاشير ده في تطبيق الورديات ← الموبايل يصوّره ← يعلّم على المحافظ اللي على الموبايل.
    private var slStep = "login"     // login · shop · reg · wait · wallets
    private var slUser = ""; private var slPass = ""; private var slErr = ""; private var slBusy = false
    private var slShops: List<JSONObject> = emptyList()
    private var slShop: JSONObject? = null
    private var slReg: JSONObject? = null
    private var slReq: JSONObject? = null
    private var slState = ""; private var slAt = 0L; private var slLate = false; private var slScanned = false
    private var slDev: JSONObject? = null
    private val slPick = mutableSetOf<String>()
    private val slH = Handler(Looper.getMainLooper())

    private fun startShopLink() {
        PhoneLink.clear(); slH.removeCallbacksAndMessages(null)
        slStep = "login"; slErr = ""; slPass = ""; slBusy = false; slShops = emptyList(); slShop = null; slReg = null; slReq = null; slDev = null; slPick.clear()
        go("shoplink")
    }

    private fun shopLinkPage() {
        val box = card()
        fun big(t: String, primary: Boolean = true, f: () -> Unit) = button(t, primary, f).apply { layoutParams = LinearLayout.LayoutParams(-1, dp(54)).apply { topMargin = dp(10) } }
        fun err() { if (slErr.isNotBlank()) box.addView(text("⚠️ $slErr", 13.5f, "#B3261E", true).apply { setPadding(dp(4), dp(10), dp(4), 0) }) }
        fun link(t: String, f: () -> Unit) = root.addView(TextView(this).apply {
            text = t; textSize = 13.5f; setTextColor(col(BLUE)); gravity = Gravity.CENTER; setPadding(0, dp(16), 0, dp(6)); setOnClickListener { f() } })
        val shopName = slShop?.optString("name").orEmpty()
        when (slStep) {
            "login" -> {
                box.addView(text("١) دخول المدير أو الأونر", 17f, bold = true))
                box.addView(text("مرة واحدة بس علشان نربط الموبايل ده بالمحل. الأكونت مش هيفضل على الموبايل بعد الربط.", 13f, MUTED))
                box.addView(field("الإيميل أو اسم المستخدم", slUser, false) { slUser = it })
                box.addView(field("الباسورد", slPass, true) { slPass = it })
                err()
                box.addView(big(if (slBusy) "لحظة…" else "كمّل") {
                    if (slBusy) return@big
                    if (slUser.isBlank() || slPass.isBlank()) { slErr = "اكتب الإيميل والباسورد"; render(); return@big }
                    slBusy = true; slErr = ""; render()
                    var shops: List<JSONObject> = emptyList()
                    bg({ val r = PhoneLink.signIn(slUser, slPass); shops = r.second; r.first }) { e ->
                        slBusy = false
                        if (e != null) { slErr = e; render(); return@bg }
                        slPass = ""; slShops = shops
                        if (shops.size == 1) { slShop = shops[0]; slStep = "reg" } else slStep = "shop"
                        render()
                    }
                })
                root.addView(box)
                link("عندك كود من ٦ أرقام من الإعدادات؟ اكتبه") { pairDialog() }
            }
            "shop" -> {
                box.addView(text("أهلًا ${PhoneLink.who} 👋", 17f, bold = true))
                box.addView(text("الموبايل ده في أنهي فرع؟", 14f, MUTED))
                slShops.forEach { sh -> box.addView(big("📍 " + sh.optString("name"), false) { slShop = sh; slErr = ""; slStep = "reg"; render() }) }
                err()
                root.addView(box)
            }
            "reg" -> {
                box.addView(text("٢) الـQR يظهر فين؟", 17f, bold = true))
                box.addView(text("اختار الشاشة اللي الموبايل ده هيتربط بيها في $shopName. المحافظ اللي عليه هتتحسب للكاشير ده.", 13f, MUTED))
                objs(slShop?.optJSONArray("regs") ?: JSONArray()).forEachIndexed { i, r ->
                    box.addView(big("🖥 " + r.optString("name"), i == 0) {
                        if (slBusy) return@big
                        slReg = r; slRequest()
                    })
                }
                if (slBusy) box.addView(text("بنطلب الـQR…", 13f, MUTED).apply { setPadding(dp(4), dp(10), dp(4), 0) })
                err()
                root.addView(box)
                if (slShops.size > 1) link("اختار فرع تاني") { slStep = "shop"; slErr = ""; render() }
            }
            "wait" -> {
                val rn = slReq?.optString("registerName").orEmpty()
                box.addView(text("٣) صوّر الـQR اللي على شاشة $rn", 17f, bold = true))
                box.addView(text("طلبنا QR على شاشة «$rn» في $shopName (تطبيق الورديات).", 13f, MUTED))
                val (msg, color) = when {
                    slState == "shown" -> "✅ الـQR ظاهر على الشاشة دلوقتي · صوّره بالموبايل" to "#2E7D32"
                    slState == "expired" -> "⌛ الكود خلص وقته · اطلب QR جديد" to "#B3261E"
                    slState == "gone" -> "الطلب ده اتلغى (اتطلب QR أحدث) · اطلب QR جديد" to "#B3261E"
                    slState == "done" -> "الكود ده اتستخدم · اطلب QR جديد" to "#B3261E"
                    slLate -> "⚠️ الـQR مظهرش لسه.\n• افتح شاشة «$rn» في تطبيق الورديات على الكمبيوتر (لازم يكون فيه كاشير داخل عليها).\n• ولو الشاشة مفتوحة ومش ظاهر الـQR اعمل Refresh للصفحة (F5)." to "#8A5A00"
                    else -> "⏳ مستنيين الشاشة تعرض الـQR…" to MUTED
                }
                box.addView(text(msg, 14f, color, true).apply { setPadding(dp(4), dp(12), dp(4), dp(4)) })
                err()
                if (slBusy) box.addView(text("بيربط…", 13f, MUTED).apply { setPadding(dp(4), dp(8), dp(4), 0) })
                box.addView(big("📷 صوّر الـQR") { if (!slBusy) scanLink() })
                box.addView(big("🔁 اطلب QR جديد", false) { if (!slBusy) slRequest() })
                root.addView(box)
                link("اختار شاشة تانية") { slH.removeCallbacksAndMessages(null); slStep = "reg"; slErr = ""; render() }
            }
            "wallets" -> {
                val d = slDev ?: return
                box.addView(text("✓ اتربط بـ${d.optString("registerName")} · ${d.optString("shopName")}", 15f, "#2E7D32", true))
                box.addView(text("٤) علّم على المحافظ اللي على الموبايل ده", 17f, bold = true).apply { setPadding(0, dp(10), 0, 0) })
                val keys = objs(d.optJSONArray("keys") ?: JSONArray())
                if (keys.isEmpty()) box.addView(text("مفيش محافظ «مع موبايل المحل» في إعدادات المحل لسه. من تطبيق الورديات: الإعداد ← المحل ← كارت «📩 رسايل البنك» ← تحت المحفظة (زي فودافون كاش) دوس «📱 موبايل المحل». بعدها دوس «🔄 حدّث المحافظ» هنا.", 13f, "#8A5A00"))
                else box.addView(text("دي محافظ المحل. علّمنا على اللي تبع «${d.optString("registerName")}»، وإنت عدّل لو فيه حاجة غلط. الموبايل هيقرا اللي متعلّم عليه بس.", 13f, MUTED))
                keys.forEach { k ->
                    val id = k.optString("k")
                    val row = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL; layoutDirection = View.LAYOUT_DIRECTION_RTL; gravity = Gravity.CENTER_VERTICAL; setPadding(0, dp(6), 0, 0) }
                    walletIcon(k.optString("wallet"))?.let { ic -> row.addView(ImageView(this).apply { setImageDrawable(ic); layoutParams = LinearLayout.LayoutParams(dp(30), dp(30)).apply { marginEnd = dp(8) } }) }
                    row.addView(check(k.optString("label"), id in slPick) { v -> if (v) slPick.add(id) else slPick.remove(id) }, LinearLayout.LayoutParams(0, -2, 1f))
                    box.addView(row)
                    if (k.optString("also").isNotBlank()) box.addView(text("شغالة كمان على موبايل ${k.optString("also")} · لو اتنقلت للموبايل ده شيلها من هناك", 11.5f, "#8A5A00").apply { setPadding(dp(40), 0, dp(4), dp(4)) })
                }
                err()
                box.addView(big(if (slBusy) "لحظة…" else "خلّصت ✓") {
                    if (slBusy) return@big
                    if (keys.isNotEmpty() && slPick.isEmpty()) { slErr = "علّم على محفظة واحدة على الأقل"; render(); return@big }
                    slBusy = true; slErr = ""; render()
                    val pick = keys.map { it.optString("k") }.filter { it in slPick }
                    bg({ PhoneLink.finish(this, d, pick) }) { e ->
                        slBusy = false
                        if (Account.isShopPhone(this) && Account.deviceId(this) == d.optString("deviceId")) {
                            toast(if (e == null) "اتربط ✓ موبايل ${Account.shopLabel(this)}" else "اتربط ✓ · المحافظ هتتحدّث أول ما النت يرجع")
                            slStep = "login"; page = "home"; render()
                        } else { slErr = e ?: "حصلت مشكلة · جرّب تاني"; render() }
                    }
                })
                root.addView(box)
            }
        }
    }

    private fun slRequest() {
        val sh = slShop ?: return; val rg = slReg ?: return
        slH.removeCallbacksAndMessages(null)
        slBusy = true; slErr = ""; render()
        var res: JSONObject? = null
        bg({ val r = PhoneLink.start(sh.optString("id"), rg.optString("id")); res = r.second; r.first }) { e ->
            slBusy = false
            if (e != null) { slErr = e; render(); return@bg }
            slReq = res; slState = "wait"; slAt = System.currentTimeMillis(); slLate = false; slScanned = false; slStep = "wait"; render(); slPoll()
        }
    }
    // كل شوية: الشاشة عرضت الـQR؟ أول ما يظهر الكاميرا بتفتح لوحدها
    private fun slPoll() {
        slH.postDelayed(object : Runnable {
            override fun run() {
                val req = slReq ?: return
                val shopId = slShop?.optString("id") ?: return
                if (page != "shoplink" || slStep != "wait") return
                val tick = this
                Thread {
                    val st = runCatching { PhoneLink.status(shopId, req.optString("id")) }.getOrDefault("")
                    runOnUiThread {
                        if (page != "shoplink" || slStep != "wait" || slReq !== req) return@runOnUiThread
                        val was = slState; val wasLate = slLate
                        if (st == "shown" || st == "gone" || (st == "done" && !slBusy) || st == "wait") slState = st
                        if (slState == "wait" && System.currentTimeMillis() > req.optLong("expMs", Long.MAX_VALUE)) slState = "expired"
                        slLate = slState == "wait" && System.currentTimeMillis() - slAt > 15_000
                        if (slState == "shown" && !slScanned && !slBusy) { slScanned = true; scanLink() }
                        if (slState != was || slLate != wasLate) render()
                        if (slState == "wait" || slState == "shown") slH.postDelayed(tick, 2500)
                    }
                }.start()
            }
        }, 1500)
    }
    private fun scanLink() {
        IntentIntegrator(this).apply {
            setDesiredBarcodeFormats(IntentIntegrator.QR_CODE)
            setPrompt("صوّر الـQR اللي ظاهر على شاشة الكاشير")
            setBeepEnabled(false); setOrientationLocked(false)
        }.initiateScan()
    }
    private fun slOnScan(t: String) {
        if (PhoneLink.idToken == null) { toast("ابدأ من «📱 ده موبايل المحل» والمدير يدخل الأول"); startShopLink(); return }
        if (page != "shoplink") go("shoplink")
        slBusy = true; slErr = ""; render()
        var dev: JSONObject? = null
        bg({ val r = PhoneLink.done(this, t); dev = r.second; r.first }) { e ->
            slBusy = false
            val d = dev
            if (e != null || d == null) { slErr = e ?: "حصلت مشكلة · جرّب تاني"; slScanned = false; render(); return@bg }
            slH.removeCallbacksAndMessages(null)
            slDev = d; slPick.clear()
            objs(d.optJSONArray("keys") ?: JSONArray()).forEach { if (it.optBoolean("suggest")) slPick.add(it.optString("k")) }
            slStep = "wallets"; render()
        }
    }

    // موبايل المحل: كود من ٦ أرقام أو QR من الإعدادات ← رسايل البنك ← «اربط موبايل المحل»
    private fun pairDialog() {
        val box = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL; layoutDirection = View.LAYOUT_DIRECTION_RTL; setPadding(dp(20), dp(8), dp(20), 0) }
        box.addView(text("من تطبيق الورديات: الإعدادات ← المحل ← رسايل البنك ← «📱 اربط موبايل المحل» ← «اعمل كود».", 13f, MUTED))
        val code = EditText(this).apply { hint = "الكود (٦ أرقام)"; inputType = InputType.TYPE_CLASS_NUMBER; textDirection = View.TEXT_DIRECTION_LTR; textSize = 22f }
        box.addView(code)
        val d = AlertDialog.Builder(this).setTitle("📱 اربط موبايل المحل").setView(box)
            .setPositiveButton("اربط") { _, _ -> doPair(code.text.toString()) }
            .setNeutralButton("📷 صوّر الكود") { _, _ -> scan() }
            .setNegativeButton("إلغاء", null).create()
        d.show()
    }
    private fun doPair(raw: String) {
        val c = Account.normUsername(raw).filter { it.isDigit() }
        if (c.length != 6) { toast("الكود ٦ أرقام"); return }
        toast("بيربط…")
        bg({ Account.pair(this, c) }) { e -> toast(e ?: "اتربط ✓ موبايل محل ${Account.shopName(this)}"); render() }
    }
    private fun scan() {
        IntentIntegrator(this).apply {
            setDesiredBarcodeFormats(IntentIntegrator.QR_CODE)
            setPrompt("صوّر كود الربط اللي على شاشة الإعدادات")
            setBeepEnabled(false); setOrientationLocked(false)
        }.initiateScan()
    }
    @Deprecated("Activity result")
    override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
        if (requestCode == PHOTO_REQ) {
            if (resultCode != RESULT_OK || data == null) return
            val bmp: android.graphics.Bitmap? = runCatching {
                data.data?.let { u -> contentResolver.openInputStream(u)?.use { android.graphics.BitmapFactory.decodeStream(it) } }
                    ?: @Suppress("DEPRECATION") (data.extras?.get("data") as? android.graphics.Bitmap)
            }.getOrNull()
            if (bmp == null) { toast("مقدرناش نفتح الصورة"); return }
            toast("بيحفظ الصورة…")
            val d = Photo.square(bmp)
            bg({ Photo.upload(this, d) }) { e -> toast(e ?: "اتغيّرت الصورة ✓ · هتظهر في تطبيق الورديات كمان"); render() }
            return
        }
        val r = IntentIntegrator.parseActivityResult(requestCode, resultCode, data)
        if (r == null) { super.onActivityResult(requestCode, resultCode, data); return }
        val t = r.contents ?: return
        when {
            t.startsWith("MDQLINK:") -> slOnScan(t)
            t.startsWith("MDQPAIR:") -> doPair(t.removePrefix("MDQPAIR:"))
            else -> { toast("ده مش كود ربط مدقق"); if (page == "shoplink" && slStep == "wait") slScanned = false }
        }
    }

    // التطبيقات اللي على التليفون، والمحافظ والبنوك الأول
    private fun launchableApps(): List<Pair<String, String>> {
        val i = Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER)
        val list = packageManager.queryIntentActivities(i, 0).map { it.activityInfo.packageName to it.loadLabel(packageManager).toString() }
            .distinctBy { it.first }.filter { it.first != packageName }
        val likely = Regex("insta|انستا|إنستا|cash|كاش|bank|بنك|nbe|الأهلي|اهلي|wallet|محفظ|vodafone|فودافون|misr|مصر|cib|alex", RegexOption.IGNORE_CASE)
        return list.sortedWith(compareBy({ !likely.containsMatchIn(it.second + " " + it.first) }, { it.second }))
    }
}
