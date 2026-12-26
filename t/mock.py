# يقدّم صفحة المساعد مع سيرفر وهمي
import http.server,json,sys,time
src=open(sys.argv[1],encoding='utf-8').read()
i=src.index("const SERVER = '")+16; j=src.index("'",i); src=src[:i]+'/api'+src[j:]
src=src.replace('</body>','<script>setInterval(async()=>{const c=await(await fetch("/cmd")).text();if(c)try{fetch("/api",{method:"POST",body:JSON.stringify({action:"LOG",text:String(await eval(c))})})}catch(e){fetch("/api",{method:"POST",body:JSON.stringify({action:"LOG",text:"ERR "+e})})}},400)</script></body>')
cmd=['']
me=dict(role='owner',name='تجربة',branches=['محل تجريبي'],off=[],pics=True,past=True,balance=1234.5,today=0)
card=dict(title='مبيعات تجريبية',period='امبارح',big=dict(label='الإجمالي',value=15250.75),cols=['الوردية','المبيعات','العجز'],rows=[['صباحي',9000,-20],['مسائي',6250.75,0]],foot=['الإجمالي',15250.75,-20],notes=[],excel=True)
class H(http.server.BaseHTTPRequestHandler):
    def out(s,b,t):
        s.send_response(200); s.send_header('Content-Type',t); s.send_header('Content-Length',str(len(b))); s.end_headers(); s.wfile.write(b)
    def do_GET(s):
        if s.path=='/cmd':
            c=cmd[0]; cmd[0]=''; return s.out(c.encode(),'text/plain')
        if 'owners-version' in s.path:
            n=json.load(open('owners-android/app/src/main/assets/news.json'))['releases']
            n.insert(0,dict(id=4,items=[dict(icon='🧪',title='حاجة تجريبية نازلة في النسخة الجاية',text='تجربة')]))
            return s.out(json.dumps(dict(code=9,name='1.0.9',news=n),ensure_ascii=False).encode(),'application/json')
        s.out(src.encode(),'text/html; charset=utf-8')
    def do_POST(s):
        if s.path=='/set': cmd[0]=s.rfile.read(int(s.headers['Content-Length'])).decode(); return s.out(b'','text/plain')
        d=json.loads(s.rfile.read(int(s.headers['Content-Length']))); a=d.get('action'); r={'ok':True}
        print(a, d.get('ticket',''), d.get('text',''), len(d.get('pics',[]) or []), flush=True)
        if a=='ownerIn': r.update(token='t',me=me)
        elif a=='me': r.update(me=me)
        elif a=='prog': r.update(step='')
        elif a=='ask': r.update(answer='مبيعات امبارح 15,250.75 جنيه، والعجز 20 جنيه في وردية الصبح.',files=[],cards=[card],charge=1.5,balance=1233,today=1.5)
        else: r=dict(ok=False,error='تجربة')
        s.out(json.dumps(r).encode(),'application/json')
    def log_message(s,*a): pass
http.server.ThreadingHTTPServer(('0.0.0.0',8099),H).serve_forever()
