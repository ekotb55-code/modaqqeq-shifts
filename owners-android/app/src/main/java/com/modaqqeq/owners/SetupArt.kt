package com.modaqqeq.owners

import android.annotation.SuppressLint
import android.content.Context
import android.content.res.Resources
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.Path
import android.graphics.RectF
import android.graphics.Typeface
import android.text.TextPaint
import android.text.TextUtils
import android.view.View

// رسومات مبسّطة لصفحات الإعدادات، تنفع لكل الموبايلات. المكان اللي هيدوس عليه عليه دايرة برتقالي.
// لو جبنا صور حقيقية لنوع موبايل بعدين، تتحط بدل الرسمة من هنا.
// الرسم على عرض 320، ولو لغة الموبايل من الشمال لليمين الرسمة بتتقلب زي شاشة الموبايل نفسها (⋮ يمين).
@SuppressLint("ViewConstructor")
class SetupArt(c: Context, private val scene: Scene, private val reg: Typeface, private val bold: Typeface) : View(c) {
    sealed class Scene(val h: Float, val say: String) {
        class Switch(val title: String, val row: String) : Scene(190f, "صفحة $title، والمفتاح اللي جنب $row")
        class Pick(val title: String) : Scene(226f, "قايمة $title، وفيها مدقق Owners")
        class Allow(val ask: String) : Scene(190f, "رسالة: $ask، وتحتها زرار السماح")
        class AppInfo(val row: String) : Scene(226f, "صفحة معلومات التطبيق، وفيها $row")
        class Perms(val row: String) : Scene(300f, "الأذونات، وبعدين $row، وبعدين السماح")
        class Search(val q: String) : Scene(150f, "خانة البحث في الإعدادات مكتوب فيها $q")
        object Blocked : Scene(176f, "رسالة: تم منع التطبيق من الوصول")
        object Restricted : Scene(372f, "النقط التلاتة فوق، وبعدين السماح بالإعدادات المقيّدة، وبعدين البصمة أو الرقم السري")
    }

    private val rtl = Resources.getSystem().configuration.layoutDirection == LAYOUT_DIRECTION_RTL
    private val p = Paint(Paint.ANTI_ALIAS_FLAG)
    private val tp = TextPaint(Paint.ANTI_ALIAS_FLAG)
    private lateinit var cv: Canvas
    init { contentDescription = scene.say; importantForAccessibility = IMPORTANT_FOR_ACCESSIBILITY_YES }

    override fun onMeasure(w: Int, h: Int) { val ww = MeasureSpec.getSize(w); setMeasuredDimension(ww, (ww * scene.h / 320f).toInt()) }

    private val ink = Color.parseColor("#1D2433"); private val grey = Color.parseColor("#7A8194"); private val pale = Color.parseColor("#DFE3EC")
    private val page = Color.parseColor("#F4F6FA"); private val blue = Color.parseColor("#1565D8"); private val hot = Color.parseColor("#FF7A1A")

    // x بيتحسب من اليمين لليسار (زي الموبايل العربي): 0 = الحرف اللي الكلام بيبدأ منه
    private fun x(v: Float) = if (rtl) 320f - v else v
    private fun box(a: Float, t: Float, b: Float, bt: Float, r: Float, color: Int) { p.style = Paint.Style.FILL; p.color = color; cv.drawRoundRect(RectF(minOf(x(a), x(b)), t, maxOf(x(a), x(b)), bt), r, r, p) }
    private fun line(a: Float, t: Float, b: Float, bt: Float, r: Float, color: Int, w: Float) { p.style = Paint.Style.STROKE; p.strokeWidth = w; p.color = color; cv.drawRoundRect(RectF(minOf(x(a), x(b)), t, maxOf(x(a), x(b)), bt), r, r, p); p.style = Paint.Style.FILL }
    // الكلام بيصغر لحد ما يكفّي المكان، وبعدها بيتقص بنقط
    private fun say(t: String, at: Float, y: Float, size: Float, color: Int, b: Boolean, room: Float, center: Boolean = false) {
        tp.typeface = if (b) bold else reg; tp.color = color; tp.textSize = size
        while (tp.measureText(t) > room && tp.textSize > size * 0.72f) tp.textSize -= 0.5f
        val s = TextUtils.ellipsize(t, tp, room, TextUtils.TruncateAt.END).toString()
        tp.textAlign = if (center) Paint.Align.CENTER else if (rtl) Paint.Align.RIGHT else Paint.Align.LEFT
        cv.drawText(s, x(at), y, tp)
    }
    private fun phone(t: Float, b: Float) { box(8f, t, 312f, b, 18f, Color.WHITE); line(8f, t, 312f, b, 18f, pale, 2f) }
    private fun bar(title: String, y: Float) {
        p.color = ink; p.style = Paint.Style.STROKE; p.strokeWidth = 2.4f; p.strokeCap = Paint.Cap.ROUND
        cv.drawPath(Path().apply { moveTo(x(31f), y - 6f); lineTo(x(25f), y); lineTo(x(31f), y + 6f) }, p); p.style = Paint.Style.FILL
        say(title, 44f, y + 5f, 14f, ink, true, 210f)
    }
    private fun app(at: Float, y: Float, s: Float) { box(at, y - s / 2, at + s, y + s / 2, s / 4, blue); say("م", at + s / 2, y + s * 0.2f, s * 0.6f, Color.WHITE, true, s, true) }
    private fun switch(at: Float, y: Float) { box(at, y - 9f, at + 34f, y + 9f, 9f, blue); p.color = Color.WHITE; cv.drawCircle(x(at + 25f), y, 6.5f, p) }
    private fun fake(y: Float, w: Float, sw: Boolean) { p.color = pale; cv.drawCircle(x(38f), y, 11f, p); box(58f, y - 4f, 58f + w, y + 4f, 4f, pale); if (sw) { box(256f, y - 9f, 290f, y + 9f, 9f, pale); p.color = Color.WHITE; cv.drawCircle(x(265f), y, 6.5f, p) } }
    // «دوس هنا»: دايرة برتقالي حوالين المكان
    private fun tap(a: Float, t: Float, b: Float, bt: Float, r: Float) { line(a - 4f, t - 4f, b + 4f, bt + 4f, r + 4f, Color.argb(70, 255, 122, 26), 7f); line(a - 2f, t - 2f, b + 2f, bt + 2f, r + 2f, hot, 2.6f) }
    private fun num(n: Int, at: Float, y: Float) { p.color = hot; cv.drawCircle(x(at), y, 11f, p); say("$n", at, y + 5f, 13f, Color.WHITE, true, 20f, true) }
    private fun dots(at: Float, y: Float) { p.color = ink; for (i in -1..1) cv.drawCircle(x(at), y + i * 6f, 2.1f, p) }

    override fun onDraw(c: Canvas) {
        cv = c
        c.save(); val s = width / 320f; c.scale(s, s)
        when (val d = scene) {
            is Scene.Switch -> {
                phone(4f, 186f); bar(d.title, 30f)
                app(140f, 76f, 40f); say("مدقق Owners", 160f, 116f, 13f, ink, true, 200f, true)
                box(20f, 132f, 300f, 172f, 14f, page); say(d.row, 32f, 157f, 13f, ink, true, 200f); switch(254f, 152f)
                tap(250f, 139f, 292f, 165f, 13f)
            }
            is Scene.Pick -> {
                phone(4f, 222f); bar(d.title, 30f)
                fake(68f, 90f, true); fake(108f, 120f, true)
                box(18f, 130f, 302f, 170f, 14f, page); app(27f, 150f, 24f); say("مدقق Owners", 60f, 155f, 14f, ink, true, 180f); switch(256f, 150f)
                tap(18f, 130f, 302f, 170f, 14f); fake(194f, 104f, true)
            }
            is Scene.Allow -> {
                phone(4f, 186f); box(10f, 6f, 310f, 184f, 17f, Color.argb(60, 20, 26, 40))
                box(30f, 26f, 290f, 164f, 18f, Color.WHITE); app(148f, 52f, 24f)
                say(d.ask, 160f, 90f, 13.5f, ink, true, 236f, true)
                box(168f, 112f, 276f, 146f, 17f, blue); say("السماح", 222f, 134f, 13.5f, Color.WHITE, true, 90f, true)
                box(44f, 112f, 152f, 146f, 17f, page); say("عدم السماح", 98f, 134f, 13.5f, grey, false, 90f, true)
                tap(168f, 112f, 276f, 146f, 17f)
            }
            is Scene.AppInfo -> {
                phone(4f, 222f); bar("معلومات التطبيق", 30f)
                app(140f, 72f, 36f); say("مدقق Owners", 160f, 108f, 13f, ink, true, 200f, true)
                box(24f, 126f, 120f, 134f, 4f, pale)
                box(18f, 148f, 302f, 184f, 13f, page); say(d.row, 32f, 171f, 13.5f, ink, true, 250f); tap(18f, 148f, 302f, 184f, 13f)
                box(24f, 200f, 150f, 208f, 4f, pale)
            }
            is Scene.Perms -> {
                phone(4f, 92f); bar("معلومات التطبيق", 26f); box(48f, 44f, 302f, 80f, 13f, page); say("الأذونات", 62f, 67f, 13.5f, ink, true, 220f); tap(48f, 44f, 302f, 80f, 13f); num(1, 26f, 62f)
                phone(104f, 192f); bar("الأذونات", 126f); box(48f, 144f, 302f, 180f, 13f, page); say(d.row, 62f, 167f, 13.5f, ink, true, 220f); tap(48f, 144f, 302f, 180f, 13f); num(2, 26f, 162f)
                phone(204f, 296f); bar(d.row, 226f); box(48f, 246f, 302f, 282f, 13f, page)
                p.color = blue; c.drawCircle(x(68f), 264f, 8f, p); p.color = Color.WHITE; c.drawCircle(x(68f), 264f, 3.5f, p)
                say("السماح", 86f, 269f, 13.5f, ink, true, 190f); tap(48f, 246f, 302f, 282f, 13f); num(3, 26f, 264f)
            }
            is Scene.Search -> {
                phone(4f, 146f); say("الإعدادات", 26f, 38f, 16f, ink, true, 200f)
                box(20f, 56f, 300f, 92f, 18f, page); p.style = Paint.Style.STROKE; p.strokeWidth = 2.4f; p.color = grey; c.drawCircle(x(40f), 72f, 6f, p); c.drawLine(x(44.5f), 76.5f, x(49f), 81f, p); p.style = Paint.Style.FILL
                say(d.q, 60f, 79f, 13.5f, ink, true, 225f); tap(20f, 56f, 300f, 92f, 18f); fake(120f, 130f, false)
            }
            Scene.Blocked -> {
                phone(4f, 172f); box(10f, 6f, 310f, 170f, 17f, Color.argb(60, 20, 26, 40))
                box(30f, 24f, 290f, 152f, 18f, Color.WHITE)
                say("تم منع التطبيق من الوصول", 46f, 54f, 14f, ink, true, 228f)
                say("لحفظ أمانك، هذا الإعداد غير متوفّر حاليًا.", 46f, 84f, 11.5f, grey, false, 228f)
                say("إغلاق", 236f, 136f, 13.5f, blue, true, 60f)
            }
            Scene.Restricted -> {
                phone(4f, 104f); bar("معلومات التطبيق", 30f); dots(288f, 30f); tap(276f, 18f, 300f, 42f, 12f); num(1, 254f, 30f)
                app(26f, 74f, 32f); say("مدقق Owners", 68f, 79f, 13.5f, ink, true, 180f)
                phone(118f, 236f); bar("معلومات التطبيق", 142f); dots(288f, 142f)
                box(74f, 164f, 302f, 220f, 12f, Color.WHITE); line(74f, 164f, 302f, 220f, 12f, pale, 1.6f)
                box(82f, 172f, 294f, 212f, 10f, page); say("السماح بالإعدادات المقيّدة", 92f, 197f, 13.5f, ink, true, 194f); tap(82f, 172f, 294f, 212f, 10f); num(2, 48f, 192f)
                phone(250f, 368f); num(3, 48f, 309f)
                p.style = Paint.Style.STROKE; p.strokeWidth = 2.6f; p.color = blue
                for (i in 0..3) c.drawArc(RectF(160f - 6f - i * 6f, 286f - i * 6f, 160f + 6f + i * 6f, 304f + i * 5f), 200f - i * 6f, 140f + i * 12f + (if (i % 2 == 0) 40f else 0f), false, p)
                p.style = Paint.Style.FILL
                say("أكّد بالبصمة أو الرقم السري", 160f, 350f, 13.5f, ink, true, 200f, true)
            }
        }
        c.restore()
    }
}
