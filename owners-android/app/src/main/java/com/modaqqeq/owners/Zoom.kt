package com.modaqqeq.owners

import android.content.Context
import android.content.res.Configuration
import kotlin.math.roundToInt

// التكبير والتصغير: رقم واحد للتطبيق كله ولمساعد مدقق، متحفوظ على الموبايل ده.
object Zoom {
    const val MIN = 80
    const val MAX = 140
    private fun prefs(c: Context) = c.getSharedPreferences("zoom", Context.MODE_PRIVATE)
    fun get(c: Context) = prefs(c).getInt("pct", 100).coerceIn(MIN, MAX)
    fun set(c: Context, pct: Int) = prefs(c).edit().putInt("pct", pct.coerceIn(MIN, MAX)).apply()

    // الشاشة كلها بتكبر (كلام وزراير وكروت) لحد ما العرض يضيق، وبعدها الكلام بس، علشان مفيش حاجة تتقص من الجنب
    fun config(base: Context): Configuration? {
        val s = get(base) / 100f
        if (s == 1f) return null
        val now = base.resources.configuration
        val d = if (s < 1f) s else minOf(s, maxOf(1f, now.smallestScreenWidthDp / 300f))
        return Configuration().apply {
            densityDpi = (now.densityDpi * d).roundToInt()
            // المقاس بالـdp لازم يتغيّر مع الكثافة، وإلا الرسايل (AlertDialog) بتطلع أعرض من الشاشة
            screenWidthDp = (now.screenWidthDp / d).roundToInt(); screenHeightDp = (now.screenHeightDp / d).roundToInt()
            smallestScreenWidthDp = (now.smallestScreenWidthDp / d).roundToInt()
            fontScale = minOf(now.fontScale * s / d, maxOf(2f, now.fontScale))
        }
    }
}
