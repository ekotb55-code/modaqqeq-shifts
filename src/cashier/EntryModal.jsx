import { useEffect, useMemo, useState } from 'react';
import { collection, doc, serverTimestamp, writeBatch, updateDoc, setDoc, onSnapshot, deleteDoc } from '../fs.js';
import { db } from '../firebase';
import { Icon, Modal, useToast, WALLET_LOOK, WalletMark } from '../ui.jsx';
import { captureDocument } from '../DocCamera.jsx';
import { ENTRY_TYPES, OWNER, SRC_LABEL, WALLETS, WEEKDAYS, walletModeOf, fmt, num, repTopupOf, safeLabel, shopSafes } from '../lib';
import { logAct } from '../activity.js';
import { requestFromPhone } from '../phoneShot.jsx';
import { setPhoto as addPhotoDoc, pushEvent } from '../cloud.js';
import { WalletInPick } from './WalletIn.jsx';
import { addDebtChange, useRepDebts } from '../repDebt.js';
import { delivPayOf } from '../delivPay.js';
import DeliveryPay, { delivStateOf, useDelivDue } from './DeliveryPay.jsx';

const META = {
  expense: { title: 'مصروف جديد', icon: 'up' },
  income: { title: 'إيراد جديد', icon: 'down' },
  transfer: { title: 'تحويل محفظة', icon: 'phone' },
  topup: { title: 'شحن رصيد مكنة', icon: 'bolt' },
  repPay: { title: 'سداد لمندوب مكنة', icon: 'up' },
  move: { title: 'نقل بين الدرجين', icon: 'swap' },
  liquidate: { title: 'تسييل وتحويل', icon: 'swap' },
  withdraw: { title: 'سحب لصاحب المحل', icon: 'person' },
};

export function SafePick({ safes, value, onPick, balances, exclude }) {
  return (
    <div className="chips">
      {safes.filter((x) => x.key !== exclude).map((x) => {
        const b = x.kind === 'vault' ? null : balances?.[x.key]; // الخزن المضافة: الكاشير مايشوفش رصيدها
        return (
          <button key={x.key} type="button" className={'chip' + (value === x.key ? ' on' : '')} onClick={() => onPick(x.key)} style={{ height: 'auto', minHeight: 46, padding: '6px 16px', display: 'inline-flex', flexDirection: 'column', alignItems: 'center', lineHeight: 1.35 }}>
            <span>{x.label}</span>
            {b !== undefined && b !== null && <span style={{ fontSize: 12, fontWeight: 500, opacity: 0.85 }}>رصيد {fmt(b)}</span>}
          </button>
        );
      })}
    </div>
  );
}

function Chip({ on, onClick, children }) {
  return <button type="button" className={'chip' + (on ? ' on' : '')} onClick={onClick}>{children}</button>;
}

export default function EntryModal({ type, shop, shift, profile, onClose, balances, smsList = [], onSms }) {
  const toast = useToast();
  const kinds = useMemo(() => { const staff = shop.staff || []; return [
    { id: 'supplier', label: 'مورد', icon: 'truck', q: 'مين المورد؟', subs: shop.suppliers || [], allowNew: 'مورد جديد' },
    { id: 'advance', label: 'سلفة موظف', icon: 'person', q: 'لمين السلفة؟', subs: staff, allowNew: 'اسم تاني' },
    { id: 'shop', label: 'مصروف محل', icon: 'shop', q: 'المصروف ده على إيه؟', subs: shop.shopExpenses || [], allowNew: 'نوع جديد' },
    { id: 'wage', label: 'يومية / مرتب', icon: 'cash', q: 'لمين؟', subs: staff, allowNew: 'اسم تاني' },
    // قبض الدليفري المحسوب (إعداد المحل): التطبيق بيقول «اديله كذا» ومفيش سؤال عن الاسم
    shop.deliveryPay?.on ? { id: 'delivery', label: 'قبض دليفري', icon: 'truck', q: '', subs: [] } : { id: 'delivery', label: 'قبض دليفري', icon: 'truck', q: 'مين الدليفري؟', subs: staff, allowNew: 'اسم تاني' },
    { id: 'refund', label: 'مرتجع لعميل', icon: 'undo', q: '', subs: [] },
    { id: 'other', label: 'حاجة تانية', icon: 'dots', q: '', subs: [] },
  ].filter((k) => !(shop.hiddenExpenseTypes || []).includes(k.id)).concat((shop.customExpenseTypes || []).filter((c) => c.label).map((c) => ({
    id: 'c:' + c.id, label: c.label, icon: 'cash', q: c.q || '', subs: c.subs || [], allowNew: c.q ? 'تاني' : null, custom: true, needNote: !!c.needNote, needPhoto: !!c.needPhoto,
  }))); }, [shop]);

  const [src, setSrc] = useState('');
  const [kind, setKind] = useState('');
  const [sub, setSub] = useState('');
  const [custom, setCustom] = useState('');
  const [invoice, setInvoice] = useState('invoice');
  const [reason, setReason] = useState('');
  const enabledWallets = WALLETS.filter((w) => (shop.wallets || ['insta', 'vf']).includes(w.key) && walletModeOf(shop, w.key) === 'owner');
  const [wallet, setWallet] = useState(enabledWallets[0]?.key || 'insta');
  const [machine, setMachine] = useState('');
  const [moveTo, setMoveTo] = useState('side');
  const [liqTo, setLiqTo] = useState('');
  const [feeTxt, setFeeTxt] = useState(null);
  const allSafes = shopSafes(shop).filter((x) => !(x.kind === 'wallet' && x.mode === 'owner'));
  const cashSafes = allSafes.filter((x) => x.kind === 'cash');
  const machineSafes = allSafes.filter((x) => x.kind === 'machine');
  // الخزن المضافة (زي «خزنة البيت»): الكاشير بيحوّل لها بس، مايطلّعش منها
  const fromSafes = allSafes.filter((x) => x.kind !== 'vault');
  // Machines by name (the rep is per machine, not per account) and what the shop owes each rep.
  // شحن الرصيد والسداد: المكن اللي «بتستقبل رصيد من مندوب» بس
  const repSafes = machineSafes.filter((x) => repTopupOf(x.m));
  const machineNames = [...new Set(repSafes.map((x) => x.m?.machine).filter(Boolean))];
  const debts = useRepDebts(shop.id);
  const [repMachine, setRepMachine] = useState(machineNames.length === 1 ? machineNames[0] : '');
  const topupSafes = [...cashSafes, { key: 'credit', label: 'آجل · المندوب هيتحاسب بعدين' }];
  const liqTargets = [...allSafes, { key: OWNER, label: 'صاحب المحل / المحفظة' }];
  const [note, setNote] = useState('');
  const [amount, setAmount] = useState('');
  const srcMachine = type === 'liquidate' ? machineSafes.find((x) => x.key === src)?.m : null;
  const liqPct = srcMachine && srcMachine.settle === 'liquidate' ? num(srcMachine.liqFeePct) : 0;
  const autoFee = Math.round(num(amount) * liqPct) / 100;
  const fee = type !== 'liquidate' || !srcMachine ? 0 : feeTxt === null ? autoFee : num(feeTxt);
  const [photo, setPhoto] = useState(null);
  const [busy, setBusy] = useState(false);
  const [inOpen, setInOpen] = useState(false); // شحن آجل وصل قبل ما يستلم (جوه رصيد الاستلام)

  const kd = kinds.find((k) => k.id === kind) || { id: '', label: '', q: '', subs: [] };
  const delivOn = type === 'expense' && kind === 'delivery' && delivPayOf(shop).on;
  const dd = useDelivDue(shop, shift, delivOn);
  const reasons = shop.incomeReasons || [];
  const today = new Date().getDay();
  const advanceDays = shop.advanceDays || [];
  const advanceBlocked = type === 'expense' && kind === 'advance' && advanceDays.length > 0 && !advanceDays.includes(today);
  const needsPhoto = type === 'transfer' || (type === 'expense' && ((kind === 'supplier' && invoice === 'invoice') || kd.needPhoto));

  const subValue = sub === '__new' ? custom.trim() : sub;
  const reasonValue = reason === '__new' ? custom.trim() : reason;


  const takePhoto = async () => {
    const data = await captureDocument(type === 'transfer'
      ? { maxSide: 1200, quality: 0.7, kind: 'phone', title: 'صوّر شاشة التحويل' }
      : { maxSide: 1200, quality: 0.7, kind: 'paper', title: kind === 'supplier' ? 'صوّر الفاتورة' : 'صوّر الإيصال' });
    if (data) setPhoto(data);
  };

  // The phone (same account, app open) takes the picture and it comes back here.
  const takePhotoFromPhone = async () => {
    const data = await requestFromPhone(type === 'transfer'
      ? { maxSide: 1200, quality: 0.7, kind: 'phone', title: 'صوّر شاشة التحويل' }
      : { maxSide: 1200, quality: 0.7, kind: 'paper', title: kind === 'supplier' ? 'صوّر الفاتورة' : 'صوّر الإيصال' });
    if (data) setPhoto(data);
  };

  const validate = () => {
    if (['expense', 'income', 'topup', 'withdraw', 'liquidate', 'repPay'].includes(type) && !src) return type === 'income' ? 'اختار الفلوس داخلة فين' : 'اختار الفلوس طالعة منين';
    if (type === 'expense' && !kind) return 'اختار نوع المصروف';
    if (num(amount) <= 0) return 'اكتب المبلغ';
    if (advanceBlocked) return 'النهارده مش يوم سلف';
    if (delivOn) {
      const st = delivStateOf(dd);
      if (st.block) return st.block;
      if (st.wait) return 'استنى لما حساب الدليفري يخلص';
      if (!st.unmatched && st.due <= 0) return 'مفيش حساب للدليفري دلوقتي';
      if (!st.unmatched && num(amount) > st.due + 0.009) return `مينفعش تصرف أكتر من ${fmt(st.due)} ج`;
    }
    if (type === 'expense' && kd.subs !== undefined && kd.q && !subValue) return kd.q;
    if (type === 'expense' && ['refund', 'other'].includes(kind) && !note.trim()) return kind === 'refund' ? 'اكتب رقم فاتورة البيع' : 'اكتب المصروف ده إيه';
    if (type === 'expense' && kd.needNote && !note.trim()) return 'اكتب ملاحظة';
    if (type === 'income' && !reasonValue) return 'اختار سبب الإيراد';
    if (type === 'withdraw' && !subValue) return 'اختار مين اللي سحب';
    if (type === 'topup' && !machine) return 'اختار المكنة';
    if (type === 'repPay' && !repMachine) return 'اختار المكنة';
    if (type === 'liquidate' && !liqTo) return 'اختار الفلوس رايحة فين';
    if (type === 'liquidate' && liqTo === src) return 'اختار خزنة تانية';
    if (type === 'liquidate' && fee >= num(amount) && fee > 0) return 'مصاريف التسييل أكبر من المبلغ';
    if (needsPhoto && !photo) return type === 'transfer' ? 'لازم ترفع صورة التحويل' : kind === 'supplier' ? 'صوّر الفاتورة' : 'صوّر الإيصال';
    return null;
  };

  const save = async (print) => {
    const err = validate();
    if (err) { toast(err, 'err'); return; }
    setBusy(true);
    const now = new Date();
    const entry = {
      type, amount: num(amount), by: profile.id, byName: profile.name,
      createdAt: serverTimestamp(), createdAtLocal: now.toISOString(), posted: false,
    };
    
    let shopUpdate = null; // لتخزين الإعدادات الجديدة لو الكاشير كتب اسم جديد

    if (type === 'expense') {
      Object.assign(entry, { src, kind, kindLabel: kd.label, sub: subValue || '', note: note.trim(), invoice: kind === 'supplier' ? invoice : null, newItem: sub === '__new' });
      if (delivOn) {
        // البرنامج مش بيرد: بيتصرف عادي ويتعلّم «لسه متطابقش» (السيرفر بيطابقه بعدين، والزيادة بتتخصم من اللي بعده)
        const st = delivStateOf(dd);
        Object.assign(entry, { sub: (st.names || []).join(' و ') || 'الدليفري', delivDue: st.unmatched ? null : st.due, delivUnmatched: !!st.unmatched,
          note: [note.trim(), st.unmatched ? 'البرنامج مكانش بيرد · لسه متطابقش' : ''].filter(Boolean).join(' · ') });
      }
      // لو كتب مورد/موظف جديد، بنجهزه يتحفظ في إعدادات المحل
      if (sub === '__new' && custom.trim()) {
        const val = custom.trim();
        if (kind === 'supplier') shopUpdate = { suppliers: [...(shop.suppliers || []), val] };
        else if (['advance', 'wage', 'delivery'].includes(kind)) shopUpdate = { staff: [...(shop.staff || []), val] };
        else if (kind === 'shop') shopUpdate = { shopExpenses: [...(shop.shopExpenses || []), val] };
      }
    }
    if (type === 'income') {
      Object.assign(entry, { src, reason: reasonValue, note: note.trim(), newItem: reason === '__new' });
      // لو كتب سبب إيراد جديد
      if (reason === '__new' && custom.trim()) {
        shopUpdate = { incomeReasons: [...(shop.incomeReasons || []), custom.trim()] };
      }
    }
    if (type === 'transfer') Object.assign(entry, { wallet, src: wallet });
    if (type === 'topup') { const mm = repSafes.find((x) => x.key === machine); Object.assign(entry, { src, machineKey: machine, machine: mm?.m?.machine || '', account: mm?.m?.account || '', ...(src === 'credit' ? { credit: true, ...(inOpen ? { inOpen: true } : {}) } : {}) }); }
    if (type === 'repPay') Object.assign(entry, { src, machine: repMachine, note: note.trim() });
    if (type === 'liquidate') Object.assign(entry, { src, to: liqTo, note: note.trim(), fromLabel: safeLabel(src, shop), toLabel: safeLabel(liqTo, shop), fee: fee > 0 ? fee : 0, net: Math.round((num(amount) - fee) * 100) / 100 });
    if (type === 'move') Object.assign(entry, { src: moveTo === 'side' ? 'drawer' : 'side', to: moveTo });
    if (type === 'withdraw') {
      Object.assign(entry, { src, note: note.trim(), sub: subValue, newItem: sub === '__new' });
      // لو كتب اسم شريك جديد في سحب المالك
      if (sub === '__new' && custom.trim()) {
        shopUpdate = { partners: [...(shop.partners || []), custom.trim()] };
      }
    }
    
    try {
      const b = writeBatch(db);
      const eref = doc(collection(db, 'shifts', shift.id, 'entries'));
      if (photo) {
        const pref = addPhotoDoc(b, shift.id, { kind: type === 'transfer' ? 'transfer' : 'invoice', entryId: eref.id, label: type === 'transfer' ? SRC_LABEL[wallet] : subValue, amount: num(amount), data: photo, check: 'pending', createdAt: serverTimestamp() });
        entry.photoId = pref.id;
      }
      b.set(eref, entry);
      // «شحن آجل» → the shop owes the rep more; «سداد» → less.
      if (entry.credit || type === 'repPay') addDebtChange(b, { shopId: shop.id, machine: entry.machine, delta: entry.credit ? entry.amount : -entry.amount, shiftId: shift.id, entryId: eref.id, by: profile.id, byName: profile.name, note: entry.credit ? 'شحن آجل' : 'سداد' });
      
      const p = b.commit();
      if (navigator.onLine) await p; else p.catch(() => {});
      
      if (shopUpdate) {
        updateDoc(doc(db, 'shops', shop.id), shopUpdate).catch((e) => console.log('Shop update silently failed:', e));
      }

      // مصروف جديد: إشعار فوري للأونر والمدير (السكريبت بيبعته في خلال دقيقة لتطبيق الورديات و Owners)
      if (type === 'expense') pushEvent({ type: 'expense', shopId: shop.id, shiftId: shift.id, to: 'staff',
        title: `🧾 ${profile.name} سجّل مصروف ${fmt(entry.amount)} ج`,
        body: [shop.name, [entry.kindLabel, entry.sub, entry.note].filter(Boolean).join(' · ')].filter(Boolean).join(' · ') });
      logAct('entry', `سجّل ${META[type].title}${entry.kindLabel ? ` (${entry.kindLabel}${entry.sub ? ` · ${entry.sub}` : ''})` : ''} · ${fmt(entry.amount)} ج`, { shopId: shop.id, shiftId: shift.id });
      if (print) printReceipt({ shop, profile, entry, title: META[type].title });
      toast(navigator.onLine ? (print ? 'اتسجل والإيصال بيتطبع' : 'اتسجل') : 'اتحفظ وهيترفع لما النت يرجع');
      onClose();
    } catch (e) {
      console.error(e);
      toast('حصلت مشكلة، جرّب تاني', 'err');
      setBusy(false);
    }
  };

  return (
    <Modal title={META[type].title} icon={META[type].icon} color={ENTRY_TYPES[type].color} onClose={onClose}>
      {['income', 'topup', 'withdraw', 'repPay'].includes(type) && (
        <div className="stack">
          <span className="small muted">{type === 'income' ? 'الفلوس داخلة فين؟' : type === 'repPay' ? 'دفعت للمندوب من أنهي درج؟' : 'الفلوس طالعة منين؟'}</span>
          <SafePick safes={type === 'topup' ? topupSafes : cashSafes} value={src} onPick={setSrc} balances={balances} />
          {type === 'topup' && src === 'credit' && <span className="small" style={{ background: '#FFF6C9', borderRadius: 14, padding: '8px 12px', lineHeight: 1.7 }}>رصيد المكنة هيزيد والدرج <b>مش هيتأثر</b>. المبلغ هيتسجل <b>دين على المحل للمندوب</b>، ولما ييجي ياخده دوس «سداد لمندوب مكنة».</span>}
          {type === 'topup' && src === 'credit' && (
            <label style={{ display: 'flex', alignItems: 'center', gap: 10, background: '#EAF3FF', borderRadius: 14, padding: '10px 12px', fontWeight: 700, lineHeight: 1.6, cursor: 'pointer' }}>
              <input type="checkbox" checked={inOpen} onChange={(ev) => setInOpen(ev.target.checked)} style={{ width: 20, height: 20, flex: 'none' }} />
              <span>الشحنة دي كانت في الرصيد وقت ما استلمت<span className="tiny muted" style={{ display: 'block', fontWeight: 500 }}>علّم هنا لو المندوب شحن قبل ما تستلم الوردية، علشان ماتتحسبش مرتين</span></span>
            </label>
          )}
        </div>
      )}

      {type === 'repPay' && (
        <div className="stack">
          <span className="small muted">مندوب أنهي مكنة؟</span>
          <div className="chips">
            {machineNames.map((n) => (
              <button key={n} type="button" className={'chip' + (repMachine === n ? ' on' : '')} onClick={() => setRepMachine(n)} style={{ height: 'auto', minHeight: 46, padding: '6px 16px', display: 'inline-flex', flexDirection: 'column', alignItems: 'center', lineHeight: 1.35 }}>
                <span>{n}</span><span style={{ fontSize: 12, fontWeight: 500, opacity: 0.85 }}>عليكم {fmt(debts[n] || 0)}</span>
              </button>
            ))}
          </div>
          {repMachine && <span className="small" style={{ background: num(debts[repMachine]) > 0 ? '#FFF6C9' : '#F1F0F7', borderRadius: 14, padding: '8px 12px', lineHeight: 1.7 }}>
            {num(debts[repMachine]) > 0 ? <>عليكم لمندوب {repMachine} <b>{fmt(debts[repMachine])} ج</b></> : <>مفيش دين مسجّل لمندوب {repMachine}</>}
            {num(amount) > 0 && num(amount) > num(debts[repMachine]) + 0.01 ? <><br /><b style={{ color: '#B42318' }}>المبلغ أكبر من الدين المسجّل · اتأكد قبل ما تحفظ</b></> : null}
          </span>}
        </div>
      )}
      {type === 'expense' && (
        <div className="stack">
          <span className="small muted">الفلوس طالعة منين؟</span>
          <SafePick safes={cashSafes} value={src} onPick={setSrc} balances={balances} />
        </div>
      )}
      {type === 'liquidate' && (
        <div className="stack">
          <span className="small muted">الفلوس طالعة من أنهي خزنة؟</span>
          <SafePick safes={fromSafes} value={src} onPick={(k) => { setSrc(k); if (k === liqTo) setLiqTo(''); }} balances={balances} />
        </div>
      )}
      {type === 'liquidate' && (
        <div className="stack" style={{ background: '#F7F6FB', borderRadius: 22, padding: '12px 14px' }}>
          <span className="small muted">رايحة فين؟</span>
          <SafePick safes={liqTargets} value={liqTo} onPick={setLiqTo} balances={balances} exclude={src} />
          <input className="input white" placeholder="ملاحظة (اختياري): مثلًا صاحب المحل طلب تسييل انستاباي" value={note} onChange={(e) => setNote(e.target.value)} />
          {srcMachine && (
            <label className="field">مصاريف التسييل{liqPct ? ` (${liqPct}%)` : ''}
              <input className="input white" inputMode="decimal" value={feeTxt === null ? (autoFee ? String(autoFee) : '') : feeTxt} onChange={(e) => setFeeTxt(e.target.value)} placeholder="0 لو مفيش مصاريف" />
              {fee > 0 && num(amount) > 0 && <span className="tiny" style={{ fontWeight: 600 }}>هيطلع {fmt(amount)} من {safeLabel(src, shop)} · يوصل {fmt(num(amount) - fee)} · مصاريف {fmt(fee)}</span>}
            </label>
          )}
          {balances?.[src] !== undefined && balances?.[src] !== null && num(amount) > num(balances[src]) && <span className="badge warn">المبلغ أكبر من رصيد {safeLabel(src, shop)} ({fmt(balances[src])})</span>}
        </div>
      )}

      {type === 'expense' && (
        <>
          <div className="stack">
            <span className="small muted">نوع المصروف</span>
            <div className="grid3">
              {kinds.map((k) => (
                <button key={k.id} type="button" className={'tile-opt' + (kind === k.id ? ' on' : '')} onClick={() => { setKind(k.id); setSub(''); setCustom(''); setNote(''); setPhoto(null); }}>
                  <Icon d={k.icon} />{k.label}
                </button>
              ))}
            </div>
          </div>
          {delivOn && <DeliveryPay d={dd} amount={num(amount)} />}
          {kd.q && (
            <div className="stack" style={{ background: '#F7F6FB', borderRadius: 22, padding: '12px 14px' }}>
              <span className="spread"><span className="small muted">{kd.q}</span>
                {kind === 'advance' && advanceDays.length > 0 && <span className={'badge ' + (advanceBlocked ? 'bad' : 'ok')}>{advanceBlocked ? `السلف أيام: ${advanceDays.map((d) => WEEKDAYS[d]).join('، ')}` : 'النهارده يوم سلف'}</span>}
              </span>
              <div className="chips">
                {kd.subs.map((x) => <button key={x} type="button" className={'chip sm' + (sub === x ? ' on' : '')} onClick={() => setSub(x)}>{x}</button>)}
                {kd.allowNew && <button type="button" className={'chip sm' + (sub === '__new' ? ' on' : '')} onClick={() => setSub('__new')}>+ {kd.allowNew}</button>}
              </div>
              {sub === '__new' && <input className="input white" placeholder="اكتب الاسم" value={custom} onChange={(e) => setCustom(e.target.value)} autoFocus />}
            </div>
          )}
          {kind === 'supplier' && (
            <div className="chips">
              <button type="button" className={'chip' + (invoice === 'invoice' ? ' on' : '')} style={{ flex: '1 1 200px', height: 58 }} onClick={() => setInvoice('invoice')}>فاتورة · هتصورها وتتبعت للدعم</button>
              <button type="button" className={'chip' + (invoice === 'supply' ? ' on' : '')} style={{ flex: '1 1 200px', height: 58 }} onClick={() => { setInvoice('supply'); setPhoto(null); }}>توريد من غير فاتورة</button>
            </div>
          )}
          {kd.custom && (
            <label className="field">{kd.needNote ? 'ملاحظة' : 'ملاحظة (اختياري)'}
              <input className="input" value={note} onChange={(e) => setNote(e.target.value)} placeholder="اكتب تفاصيل لو فيه" />
            </label>
          )}
          {['refund', 'other'].includes(kind) && (
            <label className="field">{kind === 'refund' ? 'رقم فاتورة البيع' : 'اكتب المصروف ده إيه'}
              <input className="input" value={note} onChange={(e) => setNote(e.target.value)} placeholder={kind === 'refund' ? 'مثلًا 10452' : 'مثلًا تصليح التلاجة'} />
            </label>
          )}
        </>
      )}

      {type === 'income' && (
        <div className="stack" style={{ background: '#F7F6FB', borderRadius: 22, padding: '12px 14px' }}>
          <span className="small muted">سبب الإيراد</span>
          <div className="chips">
            {reasons.map((x) => <button key={x} type="button" className={'chip sm' + (reason === x ? ' on' : '')} onClick={() => setReason(x)}>{x}</button>)}
            <button type="button" className={'chip sm' + (reason === '__new' ? ' on' : '')} onClick={() => setReason('__new')}>+ سبب تاني</button>
          </div>
          {reason === '__new' && <input className="input white" placeholder="اكتب السبب" value={custom} onChange={(e) => setCustom(e.target.value)} autoFocus />}
        </div>
      )}

      {type === 'transfer' && onSms && <WalletInPick list={smsList} onPick={onSms} />}
      {type === 'transfer' && (
        <div className="stack">
          <span className="small muted">العميل حوّل على</span>
          <div className="chips">
            {enabledWallets.map((w) => {
              const on = wallet === w.key;
              return (
                <button key={w.key} type="button" className={'wallet-chip' + (on ? ' on' : '')} aria-pressed={on} onClick={() => setWallet(w.key)}
                  style={{ background: on ? WALLET_LOOK[w.key]?.bg : WALLET_LOOK[w.key]?.soft, color: on ? '#fff' : WALLET_LOOK[w.key]?.ink }}>
                  <WalletMark k={w.key} size={36} />{w.label}{on ? ' ✓' : ''}
                </button>
              );
            })}
          </div>
        </div>
      )}

      {type === 'topup' && (
        <div className="stack">
          <span className="small muted">شحنت أنهي مكنة؟ (المبلغ اللي دفعته للمندوب)</span>
          <SafePick safes={repSafes} value={machine} onPick={setMachine} balances={balances} />
          {repSafes.length === 0 && <span className="tiny muted">مفيش مكن بتستقبل رصيد من مندوب</span>}
        </div>
      )}

      {type === 'move' && (
        <div className="stack">
          <div className="chips">
            <Chip on={moveTo === 'side'} onClick={() => setMoveTo('side')}>من درج الكاشير للجانبي</Chip>
            <Chip on={moveTo === 'drawer'} onClick={() => setMoveTo('drawer')}>من الجانبي لدرج الكاشير</Chip>
          </div>
          <span className="small muted">ده مش بيأثر على إجمالي الفلوس، بس بيظبط حساب كل درج.</span>
        </div>
      )}
      
      {type === 'withdraw' && (
        <div className="stack" style={{ gap: 12 }}>
          <div className="stack" style={{ background: '#F7F6FB', borderRadius: 22, padding: '12px 14px' }}>
            <span className="small muted">لمين؟</span>
            <div className="chips">
              {(shop.partners || []).map((x) => <button key={x} type="button" className={'chip sm' + (sub === x ? ' on' : '')} onClick={() => setSub(x)}>{x}</button>)}
              <button type="button" className={'chip sm' + (sub === '__new' ? ' on' : '')} onClick={() => setSub('__new')}>+ شريك تاني</button>
            </div>
            {sub === '__new' && <input className="input white" placeholder="اكتب اسم الشريك" value={custom} onChange={(e) => setCustom(e.target.value)} autoFocus />}
          </div>
          <label className="field">ملاحظة (اختياري)<input className="input" value={note} onChange={(e) => setNote(e.target.value)} placeholder="مثلًا إيراد الضهر" /></label>
        </div>
      )}

      {needsPhoto && (
        <div className="stack">
          {photo ? (
            <div style={{ display: 'flex', gap: 12, alignItems: 'center' }}>
              <img src={photo} alt="الصورة" style={{ width: 84, height: 110, objectFit: 'cover', borderRadius: 14 }} />
              <div className="stack">
                <span className="badge ok">✓ الصورة اترفعت</span>
                <span className="tiny muted">{type === 'transfer' ? 'المحاسب هيراجعها على المبلغ' : 'هتوصل للدعم مع المصروف'}</span>
                <button type="button" className="link" style={{ alignSelf: 'flex-start', padding: 0 }} onClick={takePhoto}>غيّر الصورة</button>
              </div>
            </div>
          ) : (
            <div style={{ display: 'flex', gap: 10 }}>
              <button type="button" onClick={takePhoto} style={{ flex: 1, height: 80, borderRadius: 24, border: '2px dashed var(--violet)', background: '#F7F3FF', fontSize: 15, fontWeight: 600, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 6 }}>
                <Icon d="cam" size={24} stroke={2} />صوّر من هنا
              </button>
              <button type="button" onClick={takePhotoFromPhone} style={{ flex: 1, height: 80, borderRadius: 24, border: '2px dashed #4F8CFF', background: '#F0F6FF', color: '#4F8CFF', fontSize: 15, fontWeight: 600, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 6 }}>
                <Icon d="phone" size={24} stroke={2} />صوّر بالموبايل
              </button>
            </div>
          )}
        </div>
      )}

      <label className="amount-box">
        <span className="small muted">المبلغ</span>
        <span style={{ display: 'flex', alignItems: 'baseline', gap: 8 }}>
          <input inputMode="decimal" placeholder="0" value={amount} onChange={(e) => setAmount(e.target.value)} autoFocus={type !== 'expense'} />
          <span className="muted" style={{ fontSize: 17 }}>جنيه</span>
        </span>
      </label>

      {type === 'expense' ? (
        <>
          <button type="button" className="btn full" onClick={() => save(true)} disabled={busy}><Icon d="print" />حفظ وطباعة إيصال</button>
          <button type="button" className="link" onClick={() => save(false)} disabled={busy}>حفظ من غير طباعة</button>
        </>
      ) : (
        <button type="button" className="btn full" onClick={() => save(false)} disabled={busy}>{busy ? 'لحظة…' : 'حفظ'}</button>
      )}
    </Modal>
  );
}

function printReceipt({ shop, profile, entry, title }) {
  let el = document.getElementById('receipt');
  if (!el) { el = document.createElement('div'); el.id = 'receipt'; el.className = 'receipt'; document.body.appendChild(el); }
  const now = new Date();
  const line = [entry.kindLabel, entry.sub, entry.note].filter(Boolean).join(' · ');
  const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  el.innerHTML = `
    <div style="text-align:center;font-family:Alexandria,sans-serif">
      <img src="./modaqqeq-logo.png" alt="" />
      <div style="font-weight:700;margin:4px 0">${esc(shop.name || '')}</div>
      <div>${esc(title)}</div>
      <hr />
      <div style="font-size:16pt;font-weight:800">${fmt(entry.amount)} ج</div>
      <div>${esc(line)}</div>
      <div>من: ${esc(SRC_LABEL[entry.src] || safeLabel(entry.src, shop))}</div>
      <hr />
      <div>الكاشير: ${esc(profile.name)}</div>
      <div>${now.toLocaleString('ar-EG')}</div>
      <div style="margin-top:10mm">توقيع المستلم: ..................</div>
    </div>`;
  document.body.classList.add('print-receipt');
  const done = () => { document.body.classList.remove('print-receipt'); window.removeEventListener('afterprint', done); };
  window.addEventListener('afterprint', done);
  setTimeout(() => { window.print(); setTimeout(done, 1000); }, 50);
}
