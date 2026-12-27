// بيطلّع سيرفر بيانات «فهيم أفندي» (Code.gs هنا) من apps-script/Code.gs: دالة asst_ وكل اللي بتحتاجه بس.
// التشغيل: node apps-script/fahim/build.cjs   بعد أي تعديل في دوال asst في السيرفر الأساسي
const fs = require('fs'), path = require('path');
const src = fs.readFileSync(path.join(__dirname, '../Code.gs'), 'utf8').split('\n');
const by = Object.create(null), items = [];
for (let i = 0; i < src.length;) {
  const m = src[i].match(/^(?:function\s+([\w$]+)|(?:const|let|var)\s+([\w$]+))/);
  if (!m) { i++; continue; }
  let j = i;
  for (;; j++) {
    if (j >= src.length) throw new Error('مش قادر أقرا: ' + src[i].slice(0, 80));
    let ok = true; try { new Function(src.slice(i, j + 1).join('\n')); } catch (e) { ok = false; }
    if (ok && /[;}]\s*(\/\/.*)?$/.test(src[j])) break;
  }
  const x = { n: m[1] || m[2], t: src.slice(i, j + 1).join('\n') }; items.push(x); by[x.n] = x; i = j + 1;
}
const need = new Set(), q = ['asst_'];
while (q.length) {
  const n = q.pop(); if (need.has(n)) continue; need.add(n);
  new Set(by[n].t.match(/[A-Za-z_$][\w$]*/g)).forEach(function (k) { if (by[k]) q.push(k); });
}
const body = items.filter(function (x) { return need.has(x.n); }).map(function (x) { return x.t; }).join('\n').replace(/UrlFetchApp\.fetch(All)?\(/g, 'net$1_(');
fs.writeFileSync(path.join(__dirname, 'Code.gs'), '// متولّد من apps-script/Code.gs بـ apps-script/fahim/build.cjs: عدّل هناك وشغّله، مش هنا\n' + fs.readFileSync(path.join(__dirname, 'head.gs'), 'utf8') + body + '\n');
console.log(need.size + ' تعريف');
