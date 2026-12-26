set -x
A=com.modaqqeq.owners; mkdir -p out
python3 t/mock.py t/page.html > out/mock.log 2>&1 &
shot(){ adb exec-out screencap -p > out/$1.png; }
dump(){ adb shell uiautomator dump /sdcard/u.xml >/dev/null; adb shell cat /sdcard/u.xml | grep -o 'text="[^"]*"' > out/$1.txt; }
tapt(){ adb shell uiautomator dump /sdcard/u.xml >/dev/null; B=$(adb shell cat /sdcard/u.xml | grep -o "text=\"[^\"]*$1[^\"]*\"[^>]*bounds=\"[^\"]*\"" | head -1 | grep -o '\[[0-9]*,[0-9]*\]' | tr -d '[]' | tr ',\n' '  '); set -- $B; adb shell input tap $((($1+$3)/2)) $((($2+$4)/2)); sleep 4; }
go(){ adb shell am force-stop $A; adb shell am start -W -n $A/.MainActivity "$@"; sleep 5; }
adb shell settings put global hide_error_dialogs 1; sleep 50; adb logcat -c
adb install v1.apk; go; shot 01-fresh-install; dump 01
adb uninstall $A; adb install v1.apk; sleep 2; adb install -r v2.apk
go; shot 02-news; dump 02
tapt 'تمام، يلا'; shot 03-home-intro; dump 03
tapt 'وريني إزاي'; shot 04-guide; dump 04
adb shell input swipe 500 1900 500 500 300; sleep 2; shot 05-guide2
adb shell input swipe 500 1900 500 500 300; sleep 2; shot 06-guide3
tapt 'مبيعات امبارح لمحل'; sleep 5; shot 07-asst
adb shell input keyevent BACK; sleep 2; adb shell input keyevent BACK; sleep 2; shot 08-home-after; dump 08
go; dump 09; shot 09-relaunch
go --es upd 1; sleep 3; shot 10-update-dialog; dump 10; tapt 'بعدين'; shot 11-update-card
adb shell pm grant $A android.permission.POST_NOTIFICATIONS
go --es watch 1 --es upd 1; sleep 3; adb shell input keyevent HOME; adb shell cmd statusbar expand-notifications; sleep 3; shot 12-notif; adb shell dumpsys notification --noredact | grep -A3 'android.title=\|android.bigText' | head -20 > out/notif.txt; adb shell cmd statusbar collapse
go --es on 0; dump 13; shot 13-off; tapt 'وريني إزاي'; shot 14-off-guide
go --es on 0 --es role manager; dump 15; tapt '☰'; dump 16; shot 16-manager-menu
go --es theme dark; tapt '☰'; adb shell input swipe 500 1900 500 300 300; sleep 2; tapt 'إيه الجديد'; shot 17-dark-news; dump 17
adb logcat -b crash -d > out/crash.txt
true
