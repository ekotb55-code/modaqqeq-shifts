// مشاركة الوردية كصورة أو PDF: تفاصيل الوردية كلها (الاستلام بالفئات، الدرج والجانبي، المحافظ والمكن،
// العمليات، الجرد، والصور) في ملف واحد عليه لوجو مدقق ورقم الوردية، يتبعت على واتساب أو أي تطبيق.
// الورقة بتترسم برّه الشاشة بعرض ثابت، فالملف شكله واحد من الكمبيوتر أو الموبايل.
import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Icon, Modal, PhotoDataOnly, useToast } from './ui.jsx';
import { ShiftDetail } from './staff/Review.jsx';
import { dateStr, timeStr } from './lib';
import { logAct } from './activity.js';

const SHEET_W = 920;
const BLANK = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// اسم الملف: وردية-100012-ابوسمرة-فرع-مايو-2026-12-01
const fileBase = (shift, shopName) => ['وردية', shift.no || '', shopName || '', shift.day || ''].filter(Boolean).join('-').replace(/[\\/:*?"<>|\s]+/g, '-');
export const shareTitle = (shift, shopName) => `وردية${shift.no ? ` رقم ${shift.no}` : ''}${shopName ? ` · ${shopName}` : ''} · ${shift.cashierName || ''} · ${dateStr(shift.openedAt || shift.openedAtLocal)}`;

// مستني الصور تخلص تحميل (أو تفشل) — بحد أقصى 45 ثانية (الصور بتتحمّل اتنين اتنين)
async function waitReady(node) {
  const until = Date.now() + 45000;
  while (Date.now() < until) {
    const dataReady = node.querySelector('[data-share-ready="1"]');
    const loading = [...node.querySelectorAll('.img-wait')].some((x) => !x.textContent)
      || [...node.querySelectorAll('.zoom-wait')].some((x) => x.textContent.includes('بنحمّل'))
      || [...node.querySelectorAll('img')].some((im) => !im.complete);
    if (dataReady && !loading) { await sleep(400); return; }
    await sleep(300);
  }
}

async function capture(node) {
  const { toCanvas } = await import('html-to-image');
  const w = node.scrollWidth;
  const h = node.scrollHeight;
  // الموبايلات مش بتقدر ترسم صورة طويلة أوي: الدقة بتقل لو الوردية طويلة
  const ratio = Math.max(0.6, Math.min(1.5, 30000 / h, Math.sqrt(14e6 / (w * h))));
  const opts = {
    pixelRatio: ratio, backgroundColor: '#EEF2FA', width: w, height: h, imagePlaceholder: BLANK, cacheBust: false,
    style: { position: 'static', left: '0', top: '0', margin: '0', transform: 'none' },
  };
  // أماكن القطع بين الصفحات (في الـ PDF): بين الكروت، علشان مفيش كارت يتقسم في النص لو ينفع
  const top = node.getBoundingClientRect().top;
  const breaks = [...node.querySelectorAll('.card, .share-foot')].map((el) => Math.round((el.getBoundingClientRect().top - top - 8) * ratio)).filter((y) => y > 0).sort((a, b) => a - b);
  let canvas;
  try { canvas = await toCanvas(node, opts); } catch { canvas = await toCanvas(node, { ...opts, skipFonts: true }); }
  canvas.breaks = breaks;
  return canvas;
}

const toBlob = (canvas, type, q) => new Promise((res) => canvas.toBlob(res, type, q));

async function makeFile(canvas, kind, base) {
  if (kind === 'image') {
    const blob = await toBlob(canvas, 'image/jpeg', 0.9);
    return new File([blob], `${base}.jpg`, { type: 'image/jpeg' });
  }
  const { jsPDF } = await import('jspdf');
  const pdf = new jsPDF({ orientation: 'p', unit: 'pt', format: 'a4', compress: true });
  const pw = pdf.internal.pageSize.getWidth();
  const ph = pdf.internal.pageSize.getHeight();
  const margin = 18;
  const iw = pw - margin * 2;
  const sliceH = Math.floor(((ph - margin * 2) * canvas.width) / iw); // ارتفاع كل صفحة بوحدات الصورة
  const part = document.createElement('canvas');
  part.width = canvas.width;
  const ctx = part.getContext('2d');
  const breaks = canvas.breaks || [];
  for (let y = 0, page = 0; y < canvas.height; page += 1) {
    let hh = Math.min(sliceH, canvas.height - y);
    if (y + hh < canvas.height) {
      // آخر فاصل بين كارتين جوه الصفحة (لو مش قريب أوي من أولها)
      const cut = breaks.filter((b) => b > y + sliceH * 0.35 && b <= y + sliceH).pop();
      if (cut) hh = cut - y;
    }
    part.height = hh;
    ctx.fillStyle = '#EEF2FA';
    ctx.fillRect(0, 0, part.width, hh);
    ctx.drawImage(canvas, 0, y, canvas.width, hh, 0, 0, canvas.width, hh);
    if (page) pdf.addPage();
    pdf.addImage(part.toDataURL('image/jpeg', 0.88), 'JPEG', margin, margin, iw, (hh * iw) / canvas.width);
    y += hh;
  }
  const blob = pdf.output('blob');
  return new File([blob], `${base}.pdf`, { type: 'application/pdf' });
}

function download(file) {
  const url = URL.createObjectURL(file);
  const a = document.createElement('a');
  a.href = url;
  a.download = file.name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}

// الورقة اللي بتتصوّر: لوجو مدقق + رقم الوردية فوق، والتفاصيل كلها تحت
function Sheet({ shift, shop, profile, innerRef }) {
  const now = new Date();
  return (
    <div ref={innerRef} className="share-sheet" dir="rtl" style={{ width: SHEET_W }}>
      <div className="share-head">
        <img src="./modaqqeq-logo.png" alt="مدقق" />
        <div className="stack" style={{ gap: 2, alignItems: 'flex-end', textAlign: 'left' }}>
          <span className="share-no">{shift.no ? <>وردية رقم <b>{shift.no}</b></> : 'تقرير وردية'}</span>
          <span className="tiny muted">اتطلع {dateStr(now)} · {timeStr(now)}{profile?.name ? ` · بواسطة ${profile.name}` : ''}</span>
        </div>
      </div>
      <PhotoDataOnly><ShiftDetail shift={shift} shop={shop} profile={profile} canReview={false} shareMode /></PhotoDataOnly>
      <div className="share-foot">مدقق · modaqqeq.com · تقرير من تطبيق الورديات</div>
    </div>
  );
}

// زرار «مشاركة» → اختيار صورة أو PDF → بنجهّز الملف → «ابعت» (المشاركة لازم تبقى من دوسة جديدة)
export function ShareShiftButton({ shift, shop, profile, label = 'مشاركة', className = 'btn soft sm', extra = null }) {
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [job, setJob] = useState(null); // 'image' | 'pdf'
  const [file, setFile] = useState(null);
  const [preview, setPreview] = useState(null);
  const ref = useRef(null);
  const shopName = shop?.name || '';

  useEffect(() => {
    if (!job) return undefined;
    let alive = true;
    (async () => {
      try {
        await sleep(200);
        const node = ref.current;
        if (!node) throw new Error('no sheet');
        await waitReady(node);
        const canvas = await capture(node);
        if (!alive) return;
        const f = await makeFile(canvas, job, fileBase(shift, shopName));
        if (!alive) return;
        setPreview(job === 'image' ? URL.createObjectURL(f) : null);
        setFile(f);
        logAct('share_shift', `جهّز ${job === 'image' ? 'صورة' : 'PDF'} لوردية ${shift.no || ''} · ${shift.cashierName || ''}${shopName ? ` (${shopName})` : ''}`, { shopId: shift.shopId, shiftId: shift.id });
      } catch (e) {
        console.error(e);
        if (alive) toast('معرفناش نجهّز الملف، جرّب تاني', 'err');
      } finally {
        if (alive) setJob(null);
      }
    })();
    return () => { alive = false; };
  }, [job]); // eslint-disable-line react-hooks/exhaustive-deps

  const close = () => {
    if (preview) URL.revokeObjectURL(preview);
    setOpen(false); setJob(null); setFile(null); setPreview(null);
  };

  const send = async () => {
    if (!file) return;
    const data = { files: [file], title: shareTitle(shift, shopName), text: shareTitle(shift, shopName) };
    try {
      if (navigator.canShare?.(data)) { await navigator.share(data); close(); return; }
    } catch (e) {
      if (e?.name === 'AbortError') return;
    }
    download(file);
    toast('الملف نزل على الجهاز · ابعته من واتساب');
  };

  return (
    <>
      <button type="button" className={className} onClick={() => setOpen(true)}><Icon d="share" size={16} />{label}</button>
      {open && (
        <Modal title={`مشاركة الوردية${shift.no ? ` رقم ${shift.no}` : ''}`} icon="share" color="var(--blue-soft)" onClose={close} width={520}>
          {!file && !job && (
            <>
              <span className="small muted" style={{ lineHeight: 1.7 }}>هنجهّز تفاصيل الوردية كلها في ملف: الاستلام والتسليم بالفئات، الدرج والجانبي، المحافظ والمكن، العمليات، والصور.</span>
              <div className="row" style={{ gap: 10 }}>
                <button type="button" className="btn" style={{ flex: '1 1 180px' }} onClick={() => setJob('image')}>🖼️ صورة</button>
                <button type="button" className="btn" style={{ flex: '1 1 180px', background: '#C0392B' }} onClick={() => setJob('pdf')}>📄 ملف PDF</button>
              </div>
              {extra}
            </>
          )}
          {job && <div className="empty" style={{ minHeight: 120 }}>بنجهّز {job === 'image' ? 'الصورة' : 'الـ PDF'}… استنى ثواني (لحد ما الصور تتحمّل)</div>}
          {file && (
            <>
              {preview && <img src={preview} alt="معاينة" style={{ width: '100%', maxHeight: 340, objectFit: 'contain', objectPosition: 'top', borderRadius: 16, border: '2px solid #DCE3F5', background: '#EEF2FA' }} />}
              {!preview && <div className="alert info small">الـ PDF جاهز · {(file.size / 1024 / 1024).toFixed(1)} ميجا</div>}
              <div className="row" style={{ gap: 10 }}>
                <button type="button" className="btn" style={{ flex: '1 1 180px' }} onClick={send}><Icon d="share" size={16} />ابعت</button>
                <button type="button" className="btn soft" style={{ flex: '1 1 140px' }} onClick={() => download(file)}>تنزيل</button>
              </div>
            </>
          )}
        </Modal>
      )}
      {job && createPortal(
        <div className="share-stage" aria-hidden="true">
          <Sheet shift={shift} shop={shop} profile={profile} innerRef={ref} />
        </div>,
        document.body,
      )}
    </>
  );
}
