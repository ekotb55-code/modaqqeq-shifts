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
adb shell am start -W -n $A/.AsstActivity; sleep 12; shot 1-open
adb logcat -d > /tmp/full.txt; grep -nE 'modaqqeq|DEBUG  |libc  |AndroidRuntime|WebViewFactory|cr_|lowmemory' /tmp/full.txt | tail -200 > out/diag.txt
# لو اتقفل في أول فتحة بعد تشغيل المحاكي، نفتحه تاني
if ! adb shell dumpsys activity activities | grep ResumedActivity | grep -q AsstActivity; then echo REOPENED >> out/diag.txt; adb shell am start -W -n $A/.AsstActivity; sleep 12; shot 1b-open; fi
js "document.documentElement.scrollWidth+'/'+innerWidth+' h='+innerHeight+' z='+document.documentElement.style.getPropertyValue('--z')+' mic='+MdqApp.canMic()+' speech='+!!self.webkitSpeechRecognition"
js "document.getElementById('t').value='مبيعات امبارح';document.getElementById('send').click()" 5; shot 2-answer
js "document.getElementById('zoom').hidden&&document.getElementById('aa').click();document.getElementById('zp').click()" 2; shot 3-zoom
adb shell input keyevent BACK; sleep 2; js "'zoomHidden='+document.getElementById('zoom').hidden"
js "document.getElementById('mic').click()" 4; shot 7-micperm
adb shell input tap 540 1230; sleep 3; shot 8-mic
for k in 1 2 3 4 5 6; do sleep 1; adb shell dumpsys activity activities | grep -m1 topResumed; done > out/focus.txt
js "document.getElementById('t').placeholder+' | on='+document.getElementById('mic').className" 6
js "document.getElementById('t').placeholder+' | on='+document.getElementById('mic').className" 2
js "document.getElementById('t').placeholder"
js "document.querySelector('#t').focus()" 1; adb shell wm size
W=$(adb shell wm size | grep -o '[0-9]*x[0-9]*' | tail -1); X=${W%x*}; Y=${W#*x}
adb shell input tap $((X/2)) $((Y*82/100)); sleep 3; shot 9-keyboard
adb shell input keyevent BACK; sleep 1
adb shell settings put system user_rotation 1; adb shell settings put system accelerometer_rotation 0; sleep 4; shot 10-rotate
js "'q='+document.querySelectorAll('.q').length"
adb shell settings put system user_rotation 0; sleep 3
adb shell input tap $((X/2)) $((Y*82/100)); sleep 1
js "location.href='https://example.com/'" 6; adb shell dumpsys activity activities | grep -m3 ResumedActivity | tee out/ext.txt; shot 11-ext
adb shell input keyevent BACK; sleep 5; shot 12-lock
adb shell input text 111111; adb shell input tap $((X/2)) $((Y*50/100)); sleep 1
adb shell uiautomator dump /sdcard/u.xml >/dev/null; adb shell cat /sdcard/u.xml | grep -o 'text="[^"]*"[^>]*bounds="[^"]*"' | sed 's/resource-id.*bounds/ bounds/' | tee out/lock-ui.txt
B=$(grep 'افتح' out/lock-ui.txt | head -1 | grep -o '\[[0-9]*,[0-9]*\]' | tr -d '[]' | tr ',\n' '  '); set -- $B
adb shell input tap $((($1+$3)/2)) $((($2+$4)/2)); sleep 3; shot 13-wrong
adb shell input text 123456; adb shell input tap $((($1+$3)/2)) $((($2+$4)/2)); sleep 3; shot 14-unlocked
js "'q='+document.querySelectorAll('.q').length"
adb shell input keyevent BACK; sleep 1; adb shell input keyevent BACK; sleep 3; adb shell dumpsys activity activities | grep -m3 ResumedActivity | tee out/after-back.txt
tapt(){ adb shell uiautomator dump /sdcard/u.xml >/dev/null; B=$(adb shell cat /sdcard/u.xml | grep -o "text=\"$1\"[^>]*bounds=\"[^\"]*\"" | head -1 | grep -o '\[[0-9]*,[0-9]*\]' | tr -d '[]' | tr ',\n' '  '); set -- $B; adb shell input tap $((($1+$3)/2)) $((($2+$4)/2)); sleep 4; }
adb shell am start -W -n $A/.MainActivity; sleep 5; shot 20-main110
tapt −; shot 21-main100
for k in 1 2 3 4; do tapt '+'; done; shot 22-main140
adb shell wm density 490; sleep 5; shot 23-main140-small; adb shell wm density reset
adb logcat -b crash -d > out/crash.txt; adb logcat -d | grep -E 'modaqqeq|ActivityTaskManager|SpeechRecog|FATAL|Fatal' | tail -150 > out/diag2.txt
true
