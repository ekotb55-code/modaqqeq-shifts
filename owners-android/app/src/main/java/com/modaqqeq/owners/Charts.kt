package com.modaqqeq.owners

import android.annotation.SuppressLint
import android.content.Context
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.DashPathEffect
import android.graphics.LinearGradient
import android.graphics.Paint
import android.graphics.Path
import android.graphics.RectF
import android.graphics.Shader
import android.graphics.Typeface
import android.view.MotionEvent
import android.view.View
import org.json.JSONObject
import java.text.SimpleDateFormat
import java.util.Calendar
import java.util.Locale
import java.util.TimeZone

// 📈 الرسوم البيانية للمدير: من نفس بيانات «سجل الورديات» و«تقرير أبو سمرة» (من غير أي تعديل في السيرفر).
object Charts {
    val DAYS = listOf(7 to "آخر 7 أيام", 14 to "آخر أسبوعين", 30 to "آخر 30 يوم")
    private fun prefs(c: Context) = c.getSharedPreferences("charts", Context.MODE_PRIVATE)
    fun days(c: Context) = prefs(c).getInt("days", 30).takeIf { d -> DAYS.any { it.first == d } } ?: 30
    fun setDays(c: Context, d: Int) = prefs(c).edit().putInt("days", d).apply()

    fun shifts(c: Context) = ShiftHistory.cachedAs(c, "chart", days(c))
    fun abo(c: Context) = AboReport.chartCached(c, days(c).toString())

    // بيرجّع null لو تمام، أو سبب المشكلة
    fun load(c: Context): String? {
        val n = days(c)
        val e = ShiftHistory.load(c, n, "chart")
        if (AboReport.has(c)) runCatching { AboReport.loadFor(c, n.toString()) }
        return e
    }

    // الأيام من الأقدم للأحدث (النهارده آخر واحد)
    fun dayKeys(n: Int, now: Long = System.currentTimeMillis()) = (n - 1 downTo 0).map { Home.dayKey(now - it * 86_400_000L) }.distinct()

    private val cairo = TimeZone.getTimeZone("Africa/Cairo")
    private val parse = SimpleDateFormat("yyyy-MM-dd", Locale.US).apply { timeZone = cairo }
    fun short(day: String) = Regex("^\\d{4}-(\\d{2})-(\\d{2})$").find(day)?.let { "${it.groupValues[2].toInt()}/${it.groupValues[1].toInt()}" } ?: day
    // 0 = السبت … 6 = الجمعة
    fun weekday(day: String): Int = runCatching { Calendar.getInstance(cairo).apply { time = parse.parse(day)!! }.get(Calendar.DAY_OF_WEEK) % 7 }.getOrDefault(0)
    val WEEK = listOf("السبت", "الحد", "الاتنين", "التلات", "الأربع", "الخميس", "الجمعة")

    // أرقام قصيرة للمحاور: 12.5 ألف · 1.2 مليون
    fun compact(v: Double): String {
        val a = Math.abs(v)
        fun f(x: Double) = if (x >= 100 || x == Math.floor(x)) String.format(Locale.US, "%.0f", x) else String.format(Locale.US, "%.1f", x)
        return (if (v < 0) "-" else "") + when { a >= 1e6 -> f(a / 1e6) + " مليون"; a >= 1e3 -> f(a / 1e3) + " ألف"; else -> f(a) }
    }
}

class Series(val name: String, val values: List<Double?>, val color: Int, val dashed: Boolean = false, val fill: Boolean = false)

// رسمة واحدة: خطي (line) أو أعمدة (bars) أو أعمدة بالعرض بأسامي (hbars). دوسة على الرسمة بتوري الرقم.
@SuppressLint("ViewConstructor")
class ChartView(ctx: Context, private val kind: String, private val labels: List<String>, private val series: List<Series>,
                private val font: Typeface, private val ink: Int, private val muted: Int, private val grid: Int, private val card: Int,
                private val fmt: (Double) -> String, private val barColor: ((Int, Int) -> Int)? = null, private val tipLabels: List<String>? = null) : View(ctx) {
    private val d = resources.displayMetrics.density
    private fun dp(v: Float) = v * d
    private val p = Paint(Paint.ANTI_ALIAS_FLAG).apply { typeface = font }
    private var sel = -1
    private var downX = 0f; private var downY = 0f

    private val rowH get() = dp(if (series.size > 1) 44f else 30f)
    override fun onMeasure(w: Int, h: Int) {
        val width = MeasureSpec.getSize(w)
        val height = if (kind == "hbars") (labels.size * rowH + dp(6f)).toInt() else dp(210f).toInt()
        setMeasuredDimension(width, height)
    }

    @SuppressLint("ClickableViewAccessibility")
    override fun onTouchEvent(e: MotionEvent): Boolean {
        if (kind == "hbars") return false
        when (e.action) {
            MotionEvent.ACTION_DOWN -> { downX = e.x; downY = e.y; return true }
            MotionEvent.ACTION_UP -> if (Math.abs(e.x - downX) < dp(12f) && Math.abs(e.y - downY) < dp(12f)) {
                val i = indexAt(e.x); sel = if (i == sel) -1 else i; invalidate(); performClick()
            }
        }
        return true
    }
    override fun performClick(): Boolean { super.performClick(); return true }

    // مساحة الرسمة: المحور الرأسي على اليمين (عربي)
    private val left get() = dp(6f)
    private val right get() = width - dp(54f)
    private val top get() = dp(40f)
    private val bottom get() = height - dp(26f)
    private val n get() = labels.size
    private fun xAt(i: Int) = if (kind == "line") left + if (n <= 1) (right - left) / 2 else (right - left) * i / (n - 1) else left + (right - left) * (i + 0.5f) / n
    private fun indexAt(x: Float): Int = if (n == 0) -1 else if (kind == "line") ((x - left) / (right - left) * (n - 1) + 0.5f).toInt().coerceIn(0, n - 1)
        else ((x - left) / (right - left) * n).toInt().coerceIn(0, n - 1)

    private fun niceMax(v: Double): Double {
        if (v <= 0) return 1.0
        val e = Math.pow(10.0, Math.floor(Math.log10(v)))
        val m = v / e
        return e * when { m <= 1 -> 1.0; m <= 2 -> 2.0; m <= 2.5 -> 2.5; m <= 5 -> 5.0; else -> 10.0 }
    }

    override fun onDraw(c: Canvas) {
        if (kind == "hbars") { drawH(c); return }
        val all = series.flatMap { it.values.filterNotNull() }
        val max = niceMax((all.maxOrNull() ?: 0.0) * 1.08)
        fun yAt(v: Double) = bottom - ((v / max) * (bottom - top)).toFloat()
        // الخطوط الأفقية وأرقامها
        p.style = Paint.Style.STROKE; p.strokeWidth = dp(1f); p.pathEffect = null
        p.textSize = dp(10f); p.textAlign = Paint.Align.LEFT
        for (k in 0..4) {
            val v = max * k / 4; val y = yAt(v)
            p.color = grid; p.style = Paint.Style.STROKE; c.drawLine(left, y, right, y, p)
            p.style = Paint.Style.FILL; p.color = muted; c.drawText(Charts.compact(v), right + dp(6f), y + dp(3.5f), p)
        }
        // التواريخ تحت (كام واحد بس علشان ميزحمش)
        p.textAlign = Paint.Align.CENTER; p.color = muted
        val step = if (n <= 7) 1 else Math.max(1, Math.ceil(n / 6.0).toInt())
        for (i in 0 until n) if ((n - 1 - i) % step == 0) c.drawText(labels[i], xAt(i), height - dp(8f), p)

        if (kind == "line") series.forEach { s ->
            val pts = s.values.mapIndexedNotNull { i, v -> v?.let { xAt(i) to yAt(it) } }
            if (pts.isEmpty()) return@forEach
            val path = Path(); pts.forEachIndexed { i, (x, y) -> if (i == 0) path.moveTo(x, y) else path.lineTo(x, y) }
            if (s.fill && pts.size > 1) {
                val f = Path(path); f.lineTo(pts.last().first, bottom); f.lineTo(pts.first().first, bottom); f.close()
                p.style = Paint.Style.FILL; p.pathEffect = null
                p.shader = LinearGradient(0f, top, 0f, bottom, (s.color and 0x00FFFFFF) or 0x55000000, s.color and 0x00FFFFFF, Shader.TileMode.CLAMP)
                c.drawPath(f, p); p.shader = null
            }
            p.style = Paint.Style.STROKE; p.color = s.color; p.strokeWidth = dp(if (s.dashed) 1.6f else 2.6f); p.strokeJoin = Paint.Join.ROUND; p.strokeCap = Paint.Cap.ROUND
            p.pathEffect = if (s.dashed) DashPathEffect(floatArrayOf(dp(6f), dp(5f)), 0f) else null
            c.drawPath(path, p); p.pathEffect = null
            if (!s.dashed && pts.size <= 31) { p.style = Paint.Style.FILL; pts.forEach { (x, y) -> p.color = card; c.drawCircle(x, y, dp(3.6f), p); p.color = s.color; c.drawCircle(x, y, dp(2.4f), p) } }
        } else {
            val groupW = (right - left) / Math.max(1, n)
            val gap = groupW * 0.22f
            val bw = (groupW - gap) / series.size
            series.forEachIndexed { si, s ->
                s.values.forEachIndexed { i, v ->
                    if (v == null || v <= 0) return@forEachIndexed
                    val x0 = left + groupW * i + gap / 2 + bw * si
                    p.style = Paint.Style.FILL; p.pathEffect = null
                    p.color = barColor?.invoke(si, i) ?: s.color
                    if (sel >= 0 && sel != i) p.alpha = 110
                    val r = Math.min(dp(5f), bw / 2)
                    c.drawRoundRect(RectF(x0 + dp(0.8f), yAt(v), x0 + bw - dp(0.8f), bottom), r, r, p)
                    c.drawRect(x0 + dp(0.8f), Math.max(yAt(v), bottom - r), x0 + bw - dp(0.8f), bottom, p)
                    p.alpha = 255
                }
            }
        }
        // اللي اتداس عليه
        if (sel in 0 until n) {
            val x = xAt(sel)
            if (kind == "line") {
                p.style = Paint.Style.STROKE; p.color = muted; p.strokeWidth = dp(1f); p.pathEffect = DashPathEffect(floatArrayOf(dp(3f), dp(3f)), 0f)
                c.drawLine(x, top, x, bottom, p); p.pathEffect = null
                series.forEach { s -> s.values.getOrNull(sel)?.let { v -> p.style = Paint.Style.FILL; p.color = s.color; c.drawCircle(x, yAt(v), dp(5f), p) } }
            }
            val lines = listOf((tipLabels ?: labels)[sel]) + series.mapNotNull { s -> s.values.getOrNull(sel)?.let { (if (series.size > 1) s.name + ": " else "") + fmt(it) } }
            p.textSize = dp(11.5f); p.textAlign = Paint.Align.CENTER
            val tw = lines.maxOf { p.measureText(it) } + dp(16f)
            val th = dp(16f) * lines.size + dp(6f)
            val bx = (x - tw / 2).coerceIn(0f, width - tw)
            p.style = Paint.Style.FILL; p.color = ink
            c.drawRoundRect(RectF(bx, dp(2f), bx + tw, dp(2f) + th), dp(8f), dp(8f), p)
            p.color = card
            lines.forEachIndexed { i, t -> p.isFakeBoldText = i == 0; c.drawText(t, bx + tw / 2, dp(2f) + dp(16f) * (i + 1) - dp(2f), p) }
            p.isFakeBoldText = false
        }
    }

    // أعمدة بالعرض: الاسم على اليمين والعمود طالع شمال، ورقمه جنبه
    private fun drawH(c: Canvas) {
        val max = series.flatMap { it.values.filterNotNull() }.maxOrNull()?.takeIf { it > 0 } ?: 1.0
        p.textSize = dp(12.5f)
        val nameW = Math.min(width * 0.32f, (labels.maxOfOrNull { p.measureText(it) } ?: 0f) + dp(10f))
        val barR = width - nameW
        p.textSize = dp(11f)
        val numW = series.flatMap { it.values.filterNotNull() }.maxOfOrNull { p.measureText(fmt(it)) }?.plus(dp(8f)) ?: dp(40f)
        val barMax = barR - numW - dp(4f)
        labels.forEachIndexed { i, name ->
            val y0 = i * rowH + dp(3f)
            p.style = Paint.Style.FILL; p.color = ink; p.textSize = dp(12.5f); p.textAlign = Paint.Align.RIGHT; p.isFakeBoldText = true
            var nm = name
            if (p.measureText(nm) > nameW - dp(4f)) { while (nm.length > 1 && p.measureText("$nm…") > nameW - dp(4f)) nm = nm.dropLast(1); nm = "$nm…" }
            c.drawText(nm, width.toFloat(), y0 + rowH / 2 + dp(4.5f), p); p.isFakeBoldText = false
            val bh = (rowH - dp(10f)) / series.size
            series.forEachIndexed { si, s ->
                val v = s.values.getOrNull(i) ?: 0.0
                val by = y0 + dp(5f) + bh * si
                val w = (v / max * barMax).toFloat()
                p.color = grid; c.drawRoundRect(RectF(barR - barMax - dp(2f), by + dp(1f), barR - dp(2f), by + bh - dp(1f)), dp(5f), dp(5f), p)
                p.color = barColor?.invoke(si, i) ?: s.color
                if (w > 0) c.drawRoundRect(RectF(barR - dp(2f) - Math.max(w, dp(6f)), by + dp(1f), barR - dp(2f), by + bh - dp(1f)), dp(5f), dp(5f), p)
                p.color = if (v > 0) (barColor?.invoke(si, i) ?: s.color) else muted; p.textSize = dp(11f); p.textAlign = Paint.Align.RIGHT; p.isFakeBoldText = true
                c.drawText(fmt(v), barR - barMax - dp(6f), by + bh / 2 + dp(4f), p); p.isFakeBoldText = false
            }
        }
    }
}
