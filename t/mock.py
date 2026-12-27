import json,base64
from http.server import *
b=lambda o:base64.urlsafe_b64encode(json.dumps(o).encode()).decode().rstrip('=')
class H(BaseHTTPRequestHandler):
    on=False
    def go(s):
        n=int(s.headers.get('Content-Length') or 0);d=s.rfile.read(n).decode();p=s.path;c=200;o={}
        if 'signIn' in p:
            u=json.loads(d)['email'].split('@')[0];o={'idToken':'x.'+b({'user_id':u})+'.y','refreshToken':'r'}
        elif p in('/on','/off'): H.on=p=='/on'
        elif p.startswith('/exec') and 'ownerHas' in d: o={'ok':True,'on':H.on}
        elif p.startswith('/exec') and 'mykeys' in d: o={'ok':True,'name':'Mock','role':'owner','keys':[]}
        elif p.startswith('/exec'): o={'ok':False,'error':'Exception: Service invoked too many times for one day: urlfetch.'}
        elif '/users/' in p:
            u=p.split('/users/')[1].split('?')[0]
            f={'name':{'stringValue':'Mock '+u},'role':{'stringValue':'cashier' if u=='cash' else 'owner'},'shopIds':{'arrayValue':{'values':[{'stringValue':'s1'}]}}}
            if u=='off': f['disabled']={'booleanValue':True}
            o={'fields':f}
            if not s.headers.get('Authorization'): c=403
        else: o=[] if 'runQuery' in p else {}
        print(s.command,p,d[:60] if 'exec' in p else '',o if 'ownerHas' in d else '',flush=True)
        r=json.dumps(o).encode();s.send_response(c);s.send_header('Content-Length',str(len(r)));s.end_headers();s.wfile.write(r)
    do_GET=do_POST=go
    def log_message(s,*a):pass
ThreadingHTTPServer(('0.0.0.0',8099),H).serve_forever()
