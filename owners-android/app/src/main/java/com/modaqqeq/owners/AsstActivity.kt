package com.modaqqeq.owners

import android.Manifest
import android.annotation.SuppressLint
import android.app.Activity
import android.app.AlertDialog
import android.content.ActivityNotFoundException
import android.content.ContentValues
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Color
import android.graphics.drawable.GradientDrawable
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Environment
import android.os.Handler
import android.os.Looper
import android.print.PrintAttributes
import android.print.PrintManager
import android.provider.MediaStore
import android.speech.RecognitionListener
import android.speech.RecognizerIntent
import android.speech.SpeechRecognizer
import android.speech.tts.TextToSpeech
import android.speech.tts.UtteranceProgressListener
import android.text.InputType
import android.util.Base64
import android.view.Gravity
import android.view.View
import android.webkit.JavascriptInterface
import android.webkit.RenderProcessGoneDetail
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.Button
import android.widget.EditText
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.ProgressBar
import android.widget.TextView
import android.widget.Toast
import androidx.core.content.FileProvider
import org.json.JSONObject
import java.io.File
import java.util.Locale

// «مساعد مدقق» جوه التطبيق نفسه، على الشاشة كلها ومن غير متصفح.
// الـWebView مفيهوش مايك ولا نطق ولا تنزيل ملفات ولا طباعة، فالصفحة بتطلبهم من هنا (MdqApp في assistant/index.html).
class AsstActivity : Activity() {
    private lateinit var box: FrameLayout
    private var web: WebView? = null
    private var printing: WebView? = null
    private var cover: View? = null
    private var lockView: View? = null
    private val ui = Handler(Looper.getMainLooper())
    private var stoppedAt = 0L
    private var question: String? = null   // سؤال جاهز من صفحة الشرح: بيتكتب في الخانة، وهو اللي يدوس «اسأل»

    private fun dp(v: Int) = (v * resources.displayMetrics.density).toInt()
    private fun toast(t: String) = Toast.makeText(this, t, Toast.LENGTH_LONG).show()
    private fun alive() = !isFinishing && !isDestroyed

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        window.statusBarColor = NAVY; window.navigationBarColor = BG
        @Suppress("DEPRECATION") run { window.decorView.systemUiVisibility = View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR }
        box = FrameLayout(this).apply { setBackgroundColor(BG); layoutDirection = View.LAYOUT_DIRECTION_RTL }
        setContentView(box)
        // أندرويد قفل التطبيق في الخلفية ورجّعه: نرجع للرئيسية علشان القفل
        if (savedInstanceState != null || !Asst.on(this)) { finish(); return }
        question = intent.getStringExtra("q")
        start()
    }

    // ── التحميل والدخول ──
    // التذكرة لمرة واحدة، فكل فتحة بتجيب واحدة جديدة
    private fun start() {
        showCover(null)
        Thread {
            val (url, err) = Asst.link(this)
            ui.post { if (alive()) { if (url == null) showCover(err ?: "جرّب تاني") else load(url) } }
        }.start()
    }

    @SuppressLint("SetJavaScriptEnabled")
    private fun load(url: String) {
        dropWeb()
        val w = try { WebView(this) } catch (e: Exception) { showCover("حدّث «Android System WebView» من متجر جوجل وجرّب تاني"); return }
        w.settings.apply {
            javaScriptEnabled = true; domStorageEnabled = true
            textZoom = 100   // الحجم بتظبطه الصفحة: إعداد التطبيق (Zoom.kt) × حجم خط الموبايل
            allowFileAccess = false; allowContentAccess = false
            setSupportZoom(false)
        }
        w.setBackgroundColor(BG)
        w.webViewClient = object : WebViewClient() {
            private var failed = false
            override fun shouldOverrideUrlLoading(v: WebView, r: WebResourceRequest): Boolean {
                if (Asst.isPage(r.url)) return false
                // أي لينك تاني (المصادر) يفتح برة: الصفحات التانية ماتوصلش لأدوات التطبيق
                if (r.isForMainFrame && r.url.scheme in listOf("https", "http")) runCatching { startActivity(Intent(Intent.ACTION_VIEW, r.url)) }.onFailure { toast("مفيش متصفح على الموبايل") }
                return true
            }
            override fun onReceivedError(v: WebView, r: WebResourceRequest, e: WebResourceError) {
                if (r.isForMainFrame) { failed = true; showCover("مفيش نت · جرّب تاني") }
            }
            override fun onReceivedHttpError(v: WebView, r: WebResourceRequest, e: android.webkit.WebResourceResponse) {
                if (r.isForMainFrame) { failed = true; showCover("فهيم أفندي مش بيرد دلوقتي · جرّب تاني") }
            }
            // الصفحة بتقول «جاهزة» بعد الدخول، وده احتياطي لو ماقالتش
            override fun onPageFinished(v: WebView, u: String) { if (!failed) ui.postDelayed({ if (web === v) hideCover() }, 15_000) }
            override fun onRenderProcessGone(v: WebView, d: RenderProcessGoneDetail): Boolean {
                if (v === web) { dropWeb(); if (alive()) showCover("فهيم أفندي وقف فجأة · افتحه تاني") }
                return true
            }
        }
        w.webChromeClient = object : WebChromeClient() {
            override fun onShowFileChooser(v: WebView, cb: ValueCallback<Array<Uri>>, p: FileChooserParams): Boolean { pickFiles(cb); return true }
        }
        w.addJavascriptInterface(Bridge(), "MdqApp")
        web = w
        box.addView(w, 0, FrameLayout.LayoutParams(-1, -1))
        w.loadUrl(url)
    }
    private fun dropWeb() { micStop(); web?.let { box.removeView(it); it.destroy() }; web = null }

    // بينادي الصفحة: __mdq(النوع، البيانات)
    private fun tell(kind: String, data: Any) {
        val arg = if (data is JSONObject) data.toString() else JSONObject.quote(data.toString())
        ui.post { web?.evaluateJavascript("self.__mdq&&__mdq(${JSONObject.quote(kind)},$arg)", null) }
    }

    private fun showCover(err: String?) {
        hideCover()
        val l = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL; gravity = Gravity.CENTER; setBackgroundColor(BG); setPadding(dp(28), 0, dp(28), 0); isClickable = true }
        if (err == null) l.addView(ProgressBar(this))
        l.addView(label(err ?: "بيفتح فهيم أفندي…", 17f))
        if (err != null) { l.addView(btn("جرّب تاني", true) { start() }); l.addView(btn("رجوع", false) { finish() }) }
        cover = l; box.addView(l, FrameLayout.LayoutParams(-1, -1)); lockView?.bringToFront()
    }
    private fun hideCover() { cover?.let { box.removeView(it) }; cover = null }
    private fun label(t: String, size: Float) = TextView(this).apply { text = t; textSize = size; setTextColor(NAVY); gravity = Gravity.CENTER; setPadding(0, dp(16), 0, dp(10)) }
    private fun btn(t: String, main: Boolean, go: () -> Unit) = Button(this).apply {
        text = t; isAllCaps = false; textSize = 16f; stateListAnimator = null; setTextColor(if (main) Color.WHITE else NAVY)
        background = GradientDrawable().apply { cornerRadius = dp(14).toFloat(); setColor(if (main) BLUE else 0xFFDDE3EB.toInt()) }
        layoutParams = LinearLayout.LayoutParams(-1, dp(52)).apply { topMargin = dp(10) }
        setOnClickListener { go() }
    }

    // ── القفل: زي التطبيق، بعد دقيقتين في الخلفية يطلب الرقم السري، والمحادثة بتفضل مكانها ──
    override fun onStart() {
        super.onStart()
        if (Account.mode(this) != "user") { finish(); return }
        if (stoppedAt > 0 && System.currentTimeMillis() - stoppedAt > 2 * 60_000 && Lock.has(this)) showLock()
    }
    override fun onPause() { super.onPause(); lastSeen = if (lockView == null) System.currentTimeMillis() else 0 }
    override fun onStop() { super.onStop(); if (lockView == null) stoppedAt = System.currentTimeMillis(); micStop(); tts?.stop() }

    private fun showLock() {
        if (lockView != null) return
        web?.visibility = View.INVISIBLE
        val l = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL; gravity = Gravity.CENTER; setBackgroundColor(BG); setPadding(dp(28), 0, dp(28), 0); isClickable = true }
        val msg = label("اكتب الرقم السري بتاع التطبيق", 17f)
        val pin = EditText(this).apply { inputType = InputType.TYPE_CLASS_NUMBER or InputType.TYPE_NUMBER_VARIATION_PASSWORD; gravity = Gravity.CENTER; textSize = 24f; setTextColor(NAVY); layoutParams = LinearLayout.LayoutParams(-1, dp(60)) }
        var checking = false
        val open = btn("افتح", true) {
            val p = pin.text.toString(); val wait = Lock.waitSec(this)
            if (wait > 0) { msg.text = "محاولات كتير غلط · استنى $wait ثانية"; return@btn }
            if (p.isEmpty() || checking) return@btn
            checking = true
            Thread {
                val ok = runCatching { Lock.check(this, p) }.getOrDefault(false)
                ui.post {
                    checking = false; pin.setText("")
                    if (ok) { box.removeView(l); lockView = null; stoppedAt = 0; web?.visibility = View.VISIBLE; hideKeys(pin) } else msg.text = "الرقم غلط"
                }
            }.start()
        }
        l.addView(msg); l.addView(pin); l.addView(open); l.addView(btn("اقفل المحادثة", false) { finish() })
        lockView = l; box.addView(l, FrameLayout.LayoutParams(-1, -1)); pin.requestFocus()
    }
    private fun hideKeys(v: View) = getSystemService(android.view.inputmethod.InputMethodManager::class.java).hideSoftInputFromWindow(v.windowToken, 0)

    @Deprecated("back")
    override fun onBackPressed() {
        val w = web
        if (lockView != null) { finish(); return }
        if (w == null || cover != null) { finish(); return }
        w.evaluateJavascript("!!(self.__mdqBack&&__mdqBack())") { if (it != "true" && alive()) finish() }
    }

    override fun onDestroy() {
        ui.removeCallbacksAndMessages(null); picking?.onReceiveValue(null); picking = null
        dropWeb(); printing?.destroy(); printing = null
        tts?.shutdown(); tts = null
        super.onDestroy()
    }

    // ── اللي الصفحة بتطلبه من التطبيق (بينادوا من خيط تاني، فكله بيرجع لخيط الشاشة) ──
    private inner class Bridge {
        @JavascriptInterface fun ready() { ui.post { hideCover(); question?.let { tell("ask", it) }; question = null } }
        @JavascriptInterface fun close() { ui.post { finish() } }
        // صورة الأكونت جنب رسايله في المحادثة
        @JavascriptInterface fun photo(): String = Photo.raw(this@AsstActivity)
        @JavascriptInterface fun fontScale(): Float = resources.configuration.fontScale
        // نفس حجم التطبيق (Zoom.kt)
        @JavascriptInterface fun zoom(): Int = Zoom.get(this@AsstActivity)
        @JavascriptInterface fun setZoom(pct: Int) = Zoom.set(this@AsstActivity, pct)
        @JavascriptInterface fun canMic(): Boolean = SpeechRecognizer.isRecognitionAvailable(this@AsstActivity)
        @JavascriptInterface fun micStart(id: String, lang: String) { ui.post { micAsk(id, lang) } }
        @JavascriptInterface fun micStop() { ui.post { this@AsstActivity.micStop() } }
        @JavascriptInterface fun speak(t: String) { ui.post { say(t) } }
        @JavascriptInterface fun hush() { ui.post { sayId++; tts?.stop() } }
        @JavascriptInterface fun save(name: String, mime: String, b64: String) { saveFile(name, mime, b64) }
        @JavascriptInterface fun print(html: String, title: String) { ui.post { printHtml(html, title) } }
        // الجلسة خلصت: تذكرة جديدة من غير ما يكتب باسورد
        @JavascriptInterface fun again() { Thread { val (url, err) = Asst.link(this@AsstActivity); if (url != null) tell("ticket", url.substringAfter("#t=")) else tell("ticketErr", err ?: "جرّب تاني") }.start() }
    }

    // ── المايك ──
    private var mic: SpeechRecognizer? = null
    private var micId = ""
    private var micWait: Pair<String, String>? = null
    private fun micTell(id: String, t: String, v: String = "") = tell("mic", JSONObject().put("id", id).put("t", t).put("v", v))

    private fun micAsk(id: String, lang: String) {
        if (checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED) micStart(id, lang)
        else { micWait = id to lang; requestPermissions(arrayOf(Manifest.permission.RECORD_AUDIO), REQ_MIC) }
    }
    private fun micStart(id: String, lang: String) {
        micStop()
        micId = id
        val r = SpeechRecognizer.createSpeechRecognizer(this); mic = r
        fun mine() = mic === r
        fun over() { if (!mine()) return; micStop(); micTell(id, "end") }
        r.setRecognitionListener(object : RecognitionListener {
            private fun send(b: Bundle?) { val t = b?.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)?.firstOrNull().orEmpty(); if (mine() && t.isNotBlank()) micTell(id, "text", t) }
            override fun onPartialResults(b: Bundle?) = send(b)
            override fun onResults(b: Bundle?) { send(b); over() }
            override fun onError(code: Int) {
                if (!mine()) return
                val e = when (code) {
                    SpeechRecognizer.ERROR_INSUFFICIENT_PERMISSIONS -> "not-allowed"
                    SpeechRecognizer.ERROR_AUDIO -> "audio-capture"
                    SpeechRecognizer.ERROR_NETWORK, SpeechRecognizer.ERROR_NETWORK_TIMEOUT, SpeechRecognizer.ERROR_SERVER -> "network"
                    12, 13 -> "language-not-supported"   // ERROR_LANGUAGE_NOT_SUPPORTED / UNAVAILABLE (أندرويد 12+)
                    else -> "no-speech"
                }
                micTell(id, "error", e)
                if (code == SpeechRecognizer.ERROR_RECOGNIZER_BUSY) ui.postDelayed({ over() }, 500) else over()
            }
            override fun onReadyForSpeech(b: Bundle?) {}
            override fun onBeginningOfSpeech() {}
            override fun onRmsChanged(v: Float) {}
            override fun onBufferReceived(b: ByteArray?) {}
            override fun onEndOfSpeech() {}
            override fun onEvent(t: Int, b: Bundle?) {}
        })
        val i = Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH)
            .putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
            .putExtra(RecognizerIntent.EXTRA_LANGUAGE, lang).putExtra(RecognizerIntent.EXTRA_CALLING_PACKAGE, packageName)
            .putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, true)
            .putExtra(RecognizerIntent.EXTRA_SPEECH_INPUT_COMPLETE_SILENCE_LENGTH_MILLIS, 3000L)
            .putExtra(RecognizerIntent.EXTRA_SPEECH_INPUT_POSSIBLY_COMPLETE_SILENCE_LENGTH_MILLIS, 3000L)
        runCatching { r.startListening(i) }.onFailure { micTell(id, "error", "audio-capture"); over() }
    }
    private fun micStop() { val r = mic; mic = null; micWait = null; if (r != null) runCatching { r.cancel(); r.destroy() } }

    // ── «اسمع الرد» ──
    private var tts: TextToSpeech? = null
    private var ttsReady = false
    private var sayId = 0
    private fun say(t: String) {
        sayId++
        if (tts != null && ttsReady) { speakNow(t); return }
        val mine = sayId
        tts?.shutdown(); ttsReady = false
        tts = TextToSpeech(this) { st -> ui.post {
            if (!alive()) return@post
            if (st != TextToSpeech.SUCCESS) { if (mine == sayId) tell("tts", "no"); return@post }
            ttsReady = true
            tts?.setOnUtteranceProgressListener(object : UtteranceProgressListener() {
                override fun onStart(id: String?) {}
                override fun onDone(id: String?) = done(id)
                @Deprecated("tts") override fun onError(id: String?) = done(id)
                override fun onError(id: String?, code: Int) = done(id)
                private fun done(id: String?) { ui.post { if (id == "end$sayId") tell("tts", "end") } }
            })
            if (mine == sayId) speakNow(t)
        } }
    }
    private fun speakNow(t: String) {
        val s = tts ?: return
        val ok = listOf(Locale("ar", "EG"), Locale("ar")).any { s.setLanguage(it) >= TextToSpeech.LANG_AVAILABLE }
        if (!ok) { tell("tts", "no"); return }
        s.stop()
        val parts = t.chunked(minOf(3000, TextToSpeech.getMaxSpeechInputLength() - 1)).ifEmpty { listOf(" ") }
        parts.forEachIndexed { i, p -> s.speak(p, TextToSpeech.QUEUE_ADD, null, if (i == parts.lastIndex) "end$sayId" else "part") }
    }

    // ── إرفاق صورة أو ملف ──
    private var picking: ValueCallback<Array<Uri>>? = null
    private var shot: Uri? = null
    private fun pickFiles(cb: ValueCallback<Array<Uri>>) {
        picking?.onReceiveValue(null); picking = cb
        if (checkSelfPermission(Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED) openPicker(true) else requestPermissions(arrayOf(Manifest.permission.CAMERA), REQ_CAM)
    }
    private fun openPicker(camera: Boolean) {
        val get = Intent(Intent.ACTION_GET_CONTENT).addCategory(Intent.CATEGORY_OPENABLE).setType("*/*").putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true)
            .putExtra(Intent.EXTRA_MIME_TYPES, arrayOf("image/*", XLSX, "application/vnd.ms-excel", "text/csv", "text/comma-separated-values", "text/plain", "application/pdf"))
        val pick = Intent.createChooser(get, "ارفق صورة أو ملف")
        shot = null
        if (camera) runCatching {
            val f = File(File(cacheDir, "share").apply { mkdirs() }, "صورة-${System.currentTimeMillis()}.jpg")
            val u = FileProvider.getUriForFile(this, "$packageName.share", f); shot = u
            val cam = Intent(MediaStore.ACTION_IMAGE_CAPTURE).putExtra(MediaStore.EXTRA_OUTPUT, u).addFlags(Intent.FLAG_GRANT_WRITE_URI_PERMISSION or Intent.FLAG_GRANT_READ_URI_PERMISSION)
            cam.clipData = android.content.ClipData.newRawUri("", u)
            pick.putExtra(Intent.EXTRA_INITIAL_INTENTS, arrayOf(cam))
        }
        try { @Suppress("DEPRECATION") startActivityForResult(pick, REQ_PICK) } catch (e: ActivityNotFoundException) { picking?.onReceiveValue(null); picking = null; toast("مفيش تطبيق ملفات على الموبايل") }
    }
    @Deprecated("Activity result")
    override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
        if (requestCode != REQ_PICK) { @Suppress("DEPRECATION") super.onActivityResult(requestCode, resultCode, data); return }
        val cb = picking ?: return; picking = null
        val out = mutableListOf<Uri>()
        if (resultCode == RESULT_OK) {
            data?.clipData?.let { c -> for (i in 0 until c.itemCount) c.getItemAt(i).uri?.let { out += it } }
            if (out.isEmpty()) data?.data?.let { out += it }
            if (out.isEmpty()) shot?.let { out += it }
        }
        // ملفات من برة بس، أو صورة الكاميرا اللي لسه متصورة: مش أي ملف من جوه التطبيق
        val ok = out.filter { it == shot || (it.scheme == "content" && it.authority != "$packageName.share") }
        cb.onReceiveValue(if (ok.isEmpty()) null else ok.toTypedArray())
    }
    override fun onRequestPermissionsResult(requestCode: Int, permissions: Array<out String>, grantResults: IntArray) {
        val yes = grantResults.firstOrNull() == PackageManager.PERMISSION_GRANTED
        if (requestCode == REQ_CAM && picking != null) openPicker(yes)
        if (requestCode == REQ_MIC) micWait?.let { (id, lang) ->
            micWait = null
            if (yes) micStart(id, lang) else { micTell(id, "error", "not-allowed"); micTell(id, "end") }
        }
    }

    // ── الإكسل والملفات: بيتحفظ في «التنزيلات» ويسأله يفتحه ولا يبعته ──
    private fun saveFile(name0: String, mime: String, b64: String) {
        val name = name0.replace(Regex("[\\\\/:*?\"<>|\\p{Cntrl}]"), "-").trimStart('.').ifBlank { "ملف" }
        val r = runCatching {
            val bytes = Base64.decode(b64, Base64.DEFAULT)
            // نسخة للفتح والمشاركة، والقديم (أكتر من يوم) بيتمسح
            val dir = File(cacheDir, "share/asst").apply { mkdirs() }
            dir.listFiles()?.forEach { if (System.currentTimeMillis() - it.lastModified() > 86_400_000) it.delete() }
            val f = File(dir, name); f.writeBytes(bytes)
            val kept = Build.VERSION.SDK_INT >= 29 && runCatching {
                val u = contentResolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, ContentValues().apply {
                    put(MediaStore.MediaColumns.DISPLAY_NAME, name); put(MediaStore.MediaColumns.MIME_TYPE, mime); put(MediaStore.MediaColumns.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS)
                })!!
                contentResolver.openOutputStream(u)!!.use { it.write(bytes) }
            }.isSuccess
            FileProvider.getUriForFile(this, "$packageName.share", f) to kept
        }.getOrNull()
        ui.post {
            if (!alive()) return@post
            if (r == null) { toast("مقدرناش نجهّز الملف · جرّب تاني"); return@post }
            val (uri, kept) = r
            AlertDialog.Builder(this).setTitle("الملف جاهز ✓").setMessage(name + if (kept) "\n\nاتحفظ في «التنزيلات» على الموبايل." else "")
                .setPositiveButton("افتحه") { _, _ ->
                    runCatching { startActivity(Intent(Intent.ACTION_VIEW).setDataAndType(uri, mime).addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)) }.onFailure { toast("مفيش تطبيق بيفتح الملف ده · دوس «ابعته»") }
                }
                .setNeutralButton("ابعته") { _, _ ->
                    val s = Intent(Intent.ACTION_SEND).setType(mime).putExtra(Intent.EXTRA_STREAM, uri).addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
                    s.clipData = android.content.ClipData.newRawUri("", uri)
                    runCatching { startActivity(Intent.createChooser(s, "ابعت الملف بـ…")) }.onFailure { toast("مفيش تطبيق للمشاركة على الموبايل") }
                }
                .setNegativeButton("تمام", null).show()
        }
    }

    // ── الطباعة أو PDF ──
    private fun printHtml(html: String, title: String) {
        printing?.destroy()
        val w = WebView(this); printing = w   // لازم يفضل ممسوك لحد ما الطباعة تخلص
        w.settings.javaScriptEnabled = false
        var sent = false
        w.webViewClient = object : WebViewClient() {
            override fun shouldOverrideUrlLoading(v: WebView, r: WebResourceRequest) = true
            override fun onPageFinished(v: WebView, u: String) {
                if (sent || !alive()) return
                sent = true
                val name = title.ifBlank { "مدقق" }
                runCatching { getSystemService(PrintManager::class.java).print(name, v.createPrintDocumentAdapter(name), PrintAttributes.Builder().setMediaSize(if (html.contains("A4 landscape")) PrintAttributes.MediaSize.ISO_A4.asLandscape() else PrintAttributes.MediaSize.ISO_A4).build()) }
                    .onFailure { toast("الطباعة مش متاحة على الموبايل ده") }
            }
        }
        w.loadDataWithBaseURL(null, html, "text/html", "utf-8", null)
    }

    companion object {
        // آخر مرة المساعد كان على الشاشة: الرجوع منه مايطلبش الرقم السري كأن التطبيق كان مقفول
        @Volatile var lastSeen = 0L
        private const val NAVY = 0xFF0E2A47.toInt()
        private const val BLUE = 0xFF1769C4.toInt()
        private const val BG = 0xFFF4F6F9.toInt()
        private const val REQ_MIC = 31
        private const val REQ_CAM = 32
        private const val REQ_PICK = 33
        private const val XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
        fun open(c: Context, q: String? = null) = c.startActivity(Intent(c, AsstActivity::class.java).putExtra("q", q))
    }
}
