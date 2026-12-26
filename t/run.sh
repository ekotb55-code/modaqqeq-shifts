set -x
A=com.modaqqeq.owners; mkdir -p out
python3 t/mock.py t/page.html > out/mock.log 2>&1 &
sleep 2
js(){ curl -s --data-binary "$1" http://127.0.0.1:8099/set; sleep "${2:-3}"; }
shot(){ adb exec-out screencap -p > out/$1.png; }
adb shell settings put global hide_error_dialogs 1; sleep 60; adb shell input keyevent HOME; sleep 5
adb logcat -G 16M; adb logcat -c
adb install -r app.apk
adb shell pm grant $A android.permission.CAMERA
tapt(){ adb shell uiautomator dump /sdcard/u.xml >/dev/null; B=$(adb shell cat /sdcard/u.xml | grep -o "text=\"$1\"[^>]*bounds=\"[^\"]*\"" | head -1 | grep -o '\[[0-9]*,[0-9]*\]' | tr -d '[]' | tr ',\n' '  '); set -- $B; adb shell input tap $((($1+$3)/2)) $((($2+$4)/2)); sleep 4; }
adb shell am start -W -n $A/.MainActivity; sleep 5; shot 20-main100
tapt 'بعدين'; shot 21-main100
tapt −; shot 22-main90; tapt '+'
for k in 1 2 3 4; do tapt '+'; done; shot 23-main140
tapt '📲 حدّث دلوقتي'; shot 24-x; adb shell input keyevent BACK; sleep 1
adb shell pm clear $A; adb shell wm density 490; sleep 3
adb shell am start -W -n $A/.MainActivity; sleep 6; tapt 'بعدين'; for k in 1 2 3 4; do tapt '+'; done; shot 25-small140
adb shell am force-stop $A; adb shell "run-as $A true" ; adb root; sleep 4; adb shell rm -f /data/data/$A/shared_prefs/update*.xml; adb shell ls /data/data/$A/shared_prefs > out/prefs.txt
adb shell am start -W -n $A/.MainActivity; sleep 8; shot 26-dlg140
adb logcat -b crash -d > out/crash.txt; adb logcat -d | grep -E 'modaqqeq|ActivityTaskManager|SpeechRecog|FATAL|Fatal' | tail -150 > out/diag2.txt
true
