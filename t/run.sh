set -x
A=com.modaqqeq.owners; mkdir -p out
python3 t/mock.py t/page.html > out/mock.log 2>&1 &
shot(){ adb exec-out screencap -p > out/$1.png; }
dump(){ adb shell uiautomator dump /sdcard/u.xml >/dev/null; adb shell cat /sdcard/u.xml | grep -o 'text="[^"]*"' > out/$1.txt; }
tapt(){ adb shell uiautomator dump /sdcard/u.xml >/dev/null; B=$(adb shell cat /sdcard/u.xml | grep -o "text=\"[^\"]*$1[^\"]*\"[^>]*bounds=\"[^\"]*\"" | head -1 | grep -o '\[[0-9]*,[0-9]*\]' | tr -d '[]' | tr ',\n' '  '); set -- $B; adb shell input tap $((($1+$3)/2)) $((($2+$4)/2)); sleep 4; }
go(){ adb shell am force-stop $A; adb shell am start -W -n $A/.MainActivity "$@"; sleep 5; }
adb shell settings put global hide_error_dialogs 1; sleep 50; adb logcat -c
adb install v1.apk
go --es theme dark; tapt '☰'; shot 17-dark-menu; dump 17; tapt 'إيه الجديد'; shot 18-dark-news; dump 18; tapt 'رجوع للرئيسية'; tapt 'وريني إزاي'; shot 19-dark-guide
go --es upd 1; shot 20-dark-dialog
adb logcat -b crash -d > out/crash.txt
true
