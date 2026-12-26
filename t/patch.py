J='owners-android/app/src/main/java/com/modaqqeq/owners/'
def sub(f,*prs):
    s=open(f).read()
    for a,b in prs: assert a in s,(f,a); s=s.replace(a,b)
    open(f,'w').write(s)
sub(J+'AsstActivity.kt',('val (url, err) = Asst.link(this)','val (url, err) = Pair<String?, String?>("http://10.0.2.2:8099/?o=1#t=aaaaaaaaaaaaaaaaaaaaaaaaaaaa", null)'),('if (Asst.isPage(r.url))','if (r.url.host == "10.0.2.2")'))
sub(J+'MainActivity.kt',('        super.onCreate(savedInstanceState)\n','''        super.onCreate(savedInstanceState)
        run { val n = System.currentTimeMillis(); val role = intent.getStringExtra("role") ?: "owner"
            fun p(k: String) = getSharedPreferences(k, MODE_PRIVATE).edit()
            p("account").putString("mode", "user").putString("email", "a@b.c").putString("name", "أحمد").putString("role", role).putLong("syncAt", n).commit()
            p("asst").putString("for", "a@b.c").putBoolean("on", intent.getStringExtra("on") != "0").putLong("at", n).commit()
            intent.getStringExtra("theme")?.let { p("theme").putString("id", it).commit() }
            p("home").putString("last", JSONObject().put("at", n + 3_600_000).put("shops", JSONArray().put(JSONObject().put("id", "s1").put("name", "النور"))).toString()).commit()
            if (!Lock.has(this)) Lock.set(this, "123456"); unlocked = true
            if (intent.getStringExtra("watch") != null) Thread { News.watch(applicationContext); News.watch(applicationContext) }.start()
            if (intent.getStringExtra("upd") == null) p("update").putLong("at", n).commit() else p("update").putLong("at", 0).commit() }
'''))
sub(J+'News.kt',('!in 10..21','!in 0..23'))
sub(J+'Updater.kt',('INFO = BASE + "owners-version.json"','INFO = "http://10.0.2.2:8099/owners-version.json"'))
sub('owners-android/app/src/main/AndroidManifest.xml',('android:allowBackup="false"','android:allowBackup="false" android:usesCleartextTraffic="true"'))
