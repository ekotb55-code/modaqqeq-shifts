package com.modaqqeq.owners

import android.annotation.SuppressLint
import android.content.Context
import android.graphics.Canvas
import android.graphics.Path
import android.graphics.RectF
import android.view.View

// صورة فهيم أفندي جوه الكارت: راسه طالعة من فوق الإطار، ومن تحت ماشية مع دوران الكارت.
// اللي بيحطها لازم يقفل clipChildren على الكارت والصف والصفحة.
@SuppressLint("ViewConstructor")
class FahimPic(c: Context, private val over: Float, private val radius: Float) : View(c) {
    private val pic = c.resources.getDrawable(R.drawable.fahim_home, null)
    private val shape = Path()

    override fun onSizeChanged(w: Int, h: Int, ow: Int, oh: Int) {
        shape.reset()
        shape.addRoundRect(RectF(0f, 0f, w.toFloat(), h.toFloat()), radius, radius, Path.Direction.CW)
        shape.op(Path().apply { addRect(0f, -over, w.toFloat(), h / 2f, Path.Direction.CW) }, Path.Op.UNION)
        val ph = h + over
        val pw = ph * pic.intrinsicWidth / pic.intrinsicHeight
        val left = w * 0.29f - pw * HEAD
        pic.setBounds(left.toInt(), -over.toInt(), (left + pw).toInt(), h)
    }

    override fun onDraw(canvas: Canvas) {
        canvas.save(); canvas.clipPath(shape); pic.draw(canvas); canvas.restore()
    }

    private companion object { const val HEAD = 0.523f }   // مكان نص الراس من عرض الصورة
}
