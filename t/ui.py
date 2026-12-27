import subprocess,sys,re
import xml.etree.ElementTree as T
for _ in range(4):
    subprocess.run('adb shell uiautomator dump /sdcard/u.xml',shell=True,capture_output=True)
    x=subprocess.run('adb exec-out cat /sdcard/u.xml',shell=True,capture_output=True).stdout.decode()
    if '<hier' in x: break
L=list(T.fromstring(x).iter('node'))
if sys.argv[1]=='DUMP': print('\n'.join(n.get('text') for n in L if n.get('text')));sys.exit()
k=sys.argv[1];m=[n for n in L if n.get('class','').endswith(k) or n.get('text')==k][int(sys.argv[2])]
a=list(map(int,re.findall(r'\d+',m.get('bounds'))));print((a[0]+a[2])//2,(a[1]+a[3])//2)
