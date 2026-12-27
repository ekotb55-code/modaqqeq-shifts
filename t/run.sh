python3 t/mock.py > out/mock.log 2>&1 &
adb shell settings put global hide_error_dialogs 1; sleep 20
adb install -r app.apk
P=com.modaqqeq.owners
tap(){ python3 t/ui.py "$1" ${2:-0} | xargs adb shell input tap; sleep ${3:-2}; }
snap(){ adb exec-out screencap -p > out/$1.png; python3 t/ui.py DUMP 0 > out/$1.txt; }
open(){ adb shell monkey -p $P -c android.intent.category.LAUNCHER 1; sleep ${1:-6}; }
login(){ adb shell pm clear $P; adb shell pm grant $P android.permission.POST_NOTIFICATIONS; open 10
 tap EditText 0 4; adb shell input text own@x.com; sleep 1; adb shell input keyevent 4; sleep 2
 tap EditText 1 3; adb shell input text 123456; sleep 1; adb shell input keyevent 4; sleep 2
 tap ادخل 0 9; snap $1-login
 for r in 1 2; do for d in 1 2 3 4 5 6; do tap $d 0 0; done; sleep 4; done; snap $1-home; }
login a; login a
tap "وريني إزاي" 0 4; snap a-guide-off
adb shell am broadcast -a test.PUSH; sleep 5; snap a-push-while-off
curl -s localhost:8099/on; adb shell am broadcast -a test.PUSH; sleep 2; snap a-push-on; adb shell dumpsys notification --noredact | grep -a "android.title" > out/notif.txt
curl -s localhost:8099/off
login b; curl -s localhost:8099/on; adb shell input keyevent 3; sleep 22; open 7; snap b-reopen
adb logcat -d -b crash > out/crash.txt; true
