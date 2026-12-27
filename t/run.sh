python3 t/mock.py > out/mock.log 2>&1 &
adb shell settings put global hide_error_dialogs 1; sleep 20
adb install -r app.apk
P=com.modaqqeq.owners
tap(){ python3 t/ui.py "$1" ${2:-0} | xargs adb shell input tap; sleep ${3:-2}; }
snap(){ adb exec-out screencap -p > out/$1.png; python3 t/ui.py DUMP 0 > out/$1.txt; }
open(){ adb shell monkey -p $P -c android.intent.category.LAUNCHER 1; sleep ${1:-6}; }
adb shell pm grant $P android.permission.POST_NOTIFICATIONS
open 8
tap EditText 0 1; adb shell input text own@x.com; adb shell input keyevent 4; sleep 1
tap EditText 1 1; adb shell input text 123456; adb shell input keyevent 4; sleep 1
tap ادخل 0 9
for r in 1 2; do for d in 1 2 3 4 5 6; do tap $d 0 0; done; sleep 3; done
snap 1-home
tap "وريني إزاي" 0 4; snap 2-guide-off
curl -s localhost:8099/on
adb shell input keyevent 3; sleep 22; open 7; snap 3-guide-after
adb shell input keyevent 4; sleep 3; snap 4-home-after
adb logcat -d -b crash > out/crash.txt; true
