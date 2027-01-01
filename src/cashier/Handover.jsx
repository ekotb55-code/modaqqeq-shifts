import { useTour } from '../Tour.jsx';
import { CASHIER_HANDOVER } from '../tours.js';
import { useState } from 'react';
import { collection, doc, serverTimestamp, writeBatch , SANDBOX } from '../fs.js';
import { db } from '../firebase';
import { Icon, useToast, WalletField, WalletMark, clearDraft, useDraft } from '../ui.jsx';
import { clearRemoteDraft, isDesktop, saveRemoteDraft, useRemoteDraft } from '../remoteDraft';
import { MAIN_REG, WALLETS, splitPhotoKey, walletPhotoFields, partKey, partsText, walletEntered, walletLinesOf, walletPartsOf, walletSum, colsFor, machineGroupsOf, machinePhotoLabel, walletModeOf, walletModesOf, billsTotal, computeShift, durationStr, emptyBills, fmt, lastKey, num, openKey, timeStr } from '../lib';
import { newTransfer } from './Transfers.jsx';
import { Bills, MachineRows, SideBox } from './parts.jsx';
import CameraNotice from './CameraNotice.jsx';
import { logAct } from '../activity.js';
import { saveHandover } from '../lastHand.js';
import { takePhoto } from '../phoneShot.jsx';
import { setPhoto as addPhotoDoc } from '../cloud.js';
import { pushEvent } from '../cloud.js';
import { shiftJardOn } from '../shiftJard.js';
import ShiftJard, { jardDraftKey } from './ShiftJard.jsx';
import { clearJardOnPhone } from '../phoneJard.jsx';
import CloseRules from './CloseRules.jsx';
import { closeRulesOf } from '../closeRules.js';

const WHERE = { stay: 'يفضل في الدرج', shop: 'يتسلّم للمحل', main: 'يتسلّم للأساسي' };
function Split({ title, mark, color, amount, value, set, options = ['stay', 'shop'] }) {
  return (
    <div className="spread" style={{ background: 'rgba(255,255,255,.8)', borderRadius: 24, padding: '14px 16px' }}>
      <span style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
        <span style={{ width: 46, height: 46, borderRadius: 16, background: color, display: 'flex', alignItems: 'center', justifyContent: 'center', fontWeight: 800 }}>{mark}</span>
        <span className="stack" style={{ gap: 0 }}><span style={{ fontSize: 16, fontWeight: 700 }}>{title}</span><span style={{ fontSize: 22, fontWeight: 800 }}>{fmt(amount)} ج</span></span>
      </span>
      <span style={{ display: 'flex', gap: 6, background: '#fff', borderRadius: 999, padding: 5 }}>
        {options.map((o) => <button key={o} type="button" className={'chip' + (value === o ? ' on' : '')} onClick={() => set(o)}>{WHERE[o]}</button>)}
      </span>
    </div>
  );
}

export default function Handover({ shop, shift, entries, incoming = [], profile, cashiers = [], onBack, onDone }) {
  useTour('c-handover', CASHIER_HANDOVER, { uid: profile.id });
  const toast = useToast();
  const reg = shift.register || MAIN_REG;
  const isSub = reg !== MAIN_REG;
  const noSide = !!shop.noSide;
  const machines = shop.machines || [];
  const dkey = `mdq-draft-hand-${shift.id}`;
  const [bills, setBills] = useDraft(dkey, 'bills', emptyBills());
  const [side, setSide] = useDraft(dkey, 'side', noSide ? '0' : '');
  const [mvals, setMvals] = useDraft(dkey, 'mvals', machines.map(() => ''));
  const [photos, setPhotos] = useDraft(dkey, 'photos', {});
  const [keepDrawer, setKeepDrawer] = useDraft(dkey, 'keepDrawer', isSub ? 'main' : 'stay');
  const [keepSide, setKeepSide] = useDraft(dkey, 'keepSide', 'stay');
  const opts = isSub ? ['main', 'stay'] : ['stay', 'shop'];
  // جرد الوردية: من مهام التقفيل في المحلات المفعّل فيها (الدرج الأساسي بس)
  const needJard = !isSub && shiftJardOn(shop);
  const [jard, setJard] = useDraft(dkey, 'jard', null);
  // أول ما يدخل على التسليم ولسه ماجردش: رسالة الجرد بتفتح لوحدها
  const [jardOpen, setJardOpen] = useState(() => needJard && !jard);
  // شروط القفل: الأوردرات المفتوحة ومعاد قفل الوردية الليلية (الدرج الأساسي بس)
  const rulesCfg = closeRulesOf(shop);
  const needRules = !isSub && (rulesCfg.orders || rulesCfg.nightOn);
  const [rules, setRules] = useState({ missing: [], data: {}, review: false });
  const [busy, setBusy] = useState(false);
  const [sideFix, setSideFix] = useState(null);

  const drawerTotal = billsTotal(bills);
  const calc = computeShift(shift, entries, shop);
  const filled = machines.some((_, i) => String(mvals[i]).trim() !== '');
  // تحويل بين حسابات نفس المكنة (كاش أوت ↔ رئيسي): لو المبلغين زي بعض بيتسجل لوحده، ولو مختلفين بنسأل الكاشير.
  // الإجابة مربوطة بالأرقام (sig): لو عدّل رصيد المكنة بنسأله تاني.
  const [moveAns, setMoveAns] = useDraft(dkey, 'moveAns', {});
  const machinesTyped = { moveRule: 1, machines: machines.map((m, i) => ({ ...m, value: String(mvals[i] ?? '').trim() === '' ? null : num(mvals[i]) })) };
  const moveAsks = filled ? computeShift({ ...shift, handover: machinesTyped }, entries, shop).machineMoves.filter((x) => x.pct && !x.exact) : [];
  const moveOk = (x) => {
    const a = moveAns[x.machine];
    if (!a || a.sig !== x.sig) return false;
    return a.yes === false || (a.yes === true && num(a.amt) > 0 && num(a.amt) <= x.cap);
  };
  const machineMoves = Object.fromEntries(moveAsks.filter(moveOk).map((x) => [x.machine, { amount: moveAns[x.machine].yes ? num(moveAns[x.machine].amt) : 0, by: 'cashier', name: profile.name }]));
  const preview = filled ? computeShift({ ...shift, handover: { moveRule: 1, machineMoves, machines: machines.map((m, i) => ({ ...m, value: String(mvals[i]).trim() === '' ? null : num(mvals[i]) })) } }, entries, shop) : null;
  const feeGroups = preview ? preview.machineGroups.filter((g) => g.affects && g.sales && g.rateFrom === 'cashier' && g.fee) : [];
  const expSide = calc.side.expected;
  
  const modeOf = (k) => walletModeOf(shop, k);
  const needsOpen = (k) => shift.receive?.walletModes?.[k] !== 'shop';
  const walletKeys = WALLETS.filter((w) => (shop.wallets || ['insta', 'vf']).includes(w.key) || num(shift.receive?.wallets?.[w.key]) || calc.safes[w.key]?.lines.length);
  const shopWallets = walletKeys.filter((w) => modeOf(w.key) === 'shop');
  const ownerWallets = walletKeys.filter((w) => modeOf(w.key) !== 'shop');
  
  // فودافون كاش برقمين: خانة لكل رقم ('vf#0' و'vf#1') والمجموع هو رصيد المحفظة
  const linesOf = (k) => walletLinesOf(shop, k);
  const [wtyped, setWtyped] = useDraft(dkey, 'wtyped', () => Object.fromEntries(shopWallets.flatMap((w) => (linesOf(w.key) ? linesOf(w.key).map((_, i) => [partKey(w.key, i), '']) : [[w.key, '']]))));
  const wSum = (k) => walletSum(wtyped, k, linesOf(k));
  const [wopen, setWopen] = useDraft(dkey, 'wopen', () => Object.fromEntries(shopWallets.filter((w) => needsOpen(w.key)).map((w) => [w.key, shift.receive?.wallets?.[w.key] !== undefined ? String(num(shift.receive.wallets[w.key])) : ''])));
  const walletsClose = Object.fromEntries(walletKeys.map((w) => [w.key, modeOf(w.key) === 'shop' ? wSum(w.key) : calc.safes[w.key].expected]));
  
  const sideDiff = side === '' ? 0 : Math.round((num(side) - expSide) * 100) / 100;
  const sideOk = side !== '' && Math.abs(sideDiff) < 0.01;
  const fixSide = () => {
    setSideFix({ diff: sideDiff, typed: num(side) });
    setSide(String(expSide));
    toast(sideDiff < 0 ? `حط ${fmt(-sideDiff)} ج من درجك في الجانبي، وبعدين عدّ الدرج تاني` : `رجّع ${fmt(sideDiff)} ج من الجانبي لدرجك، وبعدين عدّ الدرج تاني`);
  };
  
  const [wphotos, setWphotos] = useDraft(dkey, 'wphotos', {});
  const [sentToPhone, setSentToPhone] = useState(false);
  
  useRemoteDraft(profile.id, dkey, (v, ph) => {
    ['bills', 'side', 'mvals', 'keepDrawer', 'keepSide', 'wtyped', 'wopen', 'moveAns'].forEach((k) => { if (v[k] !== undefined) ({ bills: setBills, side: setSide, mvals: setMvals, keepDrawer: setKeepDrawer, keepSide: setKeepSide, wtyped: setWtyped, wopen: setWopen, moveAns: setMoveAns })[k](v[k]); });
    if (ph.photos) setPhotos((p) => ({ ...ph.photos, ...p }));
    if (ph.wphotos) setWphotos((p) => ({ ...ph.wphotos, ...p }));
    toast('الأرقام اللي اتكتبت على الكمبيوتر وصلت هنا · صوّر وسلّم');
  });
  
  const sendToPhone = async () => {
    try {
      await saveRemoteDraft(profile.id, dkey, { bills, side, mvals, keepDrawer, keepSide, wtyped, wopen, moveAns }, { photos, wphotos });
      logAct('to_phone', 'حفظ أرقام التسليم من الكمبيوتر علشان يكمّل الصور من الموبايل', { shopId: shop.id, shiftId: shift.id });
      setSentToPhone(true);
    } catch (e) { console.error(e); toast('مش قادرين نحفظ، اتأكد من النت', 'err'); }
  };
  
  const addWalletPhoto = async (k, src) => {
    const [wk, line] = splitPhotoKey(k);
    const data = await takePhoto(src, { maxSide: 1100, quality: 0.7, kind: 'phone', title: line !== null && linesOf(wk) ? `صوّر شاشة ${linesOf(wk)[line]}` : 'صوّر شاشة المحفظة' });
    if (data) { setWphotos((p) => ({ ...p, [k]: data })); toast('الصورة اترفعت · كمّل عادي'); }
  };
  const addPhoto = async (i, src) => {
    const data = await takePhoto(src, { maxSide: 1100, quality: 0.7, kind: 'machine', title: `صوّر شاشة ${machines[i]?.name || 'المكنة'}` });
    if (data) { setPhotos((p) => ({ ...p, [i]: data })); toast('الصورة اترفعت · كمّل عادي'); }
  };

  // --- تجميع النواقص ---
  const missingItems = [];
  if (needJard && !jard) missingItems.push('جرد الوردية');
  if (needRules) missingItems.push(...rules.missing);
  if (side === '') missingItems.push('اكتب مبلغ الجانبي');
  else if (!sideOk) missingItems.push('ظبط الجانبي');

  shopWallets.forEach((w) => {
    if (needsOpen(w.key) && String(wopen[w.key] ?? '').trim() === '') missingItems.push(`رصيد ${w.label} الأول`);
    if (!walletEntered(wtyped, w.key, linesOf(w.key))) missingItems.push(linesOf(w.key) ? `رصيد الرقمين في ${w.label}` : `رصيد ${w.label}`);
    if (linesOf(w.key)) linesOf(w.key).forEach((l, i) => { if (!wphotos[partKey(w.key, i)]) missingItems.push(`صوّر ${w.label} · ${l}`); });
    else if (!wphotos[w.key]) missingItems.push(`صوّر ${w.label}`);
  });

  // فحص أرصدة المكن
  machines.forEach((m, i) => {
    if (String(mvals[i] ?? '').trim() === '') missingItems.push(`رصيد ${m.machine}`);
  });

  moveAsks.forEach((x) => { if (!moveOk(x)) missingItems.push(`جاوب على سؤال التحويل في ${x.machine}`); });

  // فحص صور المكن بطريقة ذكية بالعدد بدل الأسماء
  if (machines.length > 0) {
    const uploadedPhotosCount = Object.values(photos).filter(Boolean).length;
    const requiredPhotosGroups = machineGroupsOf(machines).length;
    // لو عدد الصور المرفوعة أقل من المطلوب، هيطلب يكمل الصور
    if (uploadedPhotosCount < requiredPhotosGroups && uploadedPhotosCount < machines.length) {
      missingItems.push('صوّر المكن');
    }
  }
  // ---------------------

  const send = async () => {
    if (missingItems.length > 0) return;

    setBusy(true);
    const now = new Date();
    
    // بناء الأوبجيكت بتاع التسليم
    const handover = {
      bills: Object.fromEntries(Object.entries(bills).map(([k, v]) => [k, num(v)])),
      drawerTotal, side: num(side),
      machines: machines.map((m, i) => ({ 
        ...m, 
        value: num(mvals[i]), 
        // طالما وصل هنا يبقى رفع صور، فبنديها true عشان تتسجل صح عند المحاسب
        photo: Object.values(photos).filter(Boolean).length > 0 
      })),
      keepDrawer, keepSide, sideExpected: expSide, sideFix: sideFix || null, wallets: walletsClose,
      walletsTyped: Object.fromEntries(shopWallets.map((w) => [w.key, wSum(w.key)])),
      walletsTypedParts: Object.fromEntries(shopWallets.filter((w) => linesOf(w.key)).map((w) => [w.key, walletPartsOf(wtyped, w.key, linesOf(w.key))])),
      walletModes: walletModesOf(shop),
      moveRule: 1,
      ...(Object.keys(machineMoves).length ? { machineMoves } : {}),
      ...(needJard && jard ? { jard } : {}),
      ...(needRules ? { closeRules: { ...rules.data, review: !!rules.review } } : {}),
      walletsOpenFix: Object.fromEntries(shopWallets.filter((w) => needsOpen(w.key)).map((w) => [w.key, num(wopen[w.key])])),
    };
    
    const lastRec = { shiftId: shift.id, cashierName: profile.name, cashierUid: profile.id, at: now.toISOString(), ...handover };
    try {
      const b = writeBatch(db);
      Object.entries(photos).forEach(([i, data]) => {
        addPhotoDoc(b, shift.id, { kind: 'machine', stage: 'handover', label: machinePhotoLabel(machines, i), data, check: 'pending', createdAt: serverTimestamp() });
      });
      Object.entries(wphotos).forEach(([pk, data]) => {
        const [k, line] = splitPhotoKey(pk);
        const w = shopWallets.find((x) => x.key === k);
        if (!w || (line !== null) !== !!linesOf(k)) return; // صورة قديمة من إعداد اتغيّر
        addPhotoDoc(b, shift.id, { kind: 'wallet', stage: 'handover', ...walletPhotoFields(pk, w.label, linesOf(k), wtyped), data, check: 'pending', createdAt: serverTimestamp() });
      });
      b.update(doc(db, 'shifts', shift.id), { status: 'submitted', submittedAt: serverTimestamp(), submittedAtLocal: now.toISOString(), handover, entryCount: entries.length });
      b.update(doc(db, 'shops', shop.id), {
        [openKey(reg)]: null,
        [lastKey(reg)]: lastRec,
      });
      const toMain = (keepDrawer === 'main' ? drawerTotal : 0) + (keepSide === 'main' ? num(side) : 0);
      if (isSub && toMain > 0) b.set(doc(collection(db, 'transfers')), newTransfer({ shop, shift, profile, toReg: MAIN_REG, amount: toMain, kind: 'handover' }));
      // الكمبيوتر يفتكر آخر تسليم لكل الكاشيرية، ولو السيرفر رفضه يرجع للي قبله
      const undoLast = saveHandover(shop.id, reg, lastRec);
      const p = b.commit();
      p.catch(undoLast);
      logAct('handover', `سلّم الوردية · الدرج ${fmt(drawerTotal)} ج · ${entries.length} عملية`, { shopId: shop.id, shiftId: shift.id });
      pushEvent({ type: 'handover', shopId: shop.id, shiftId: shift.id, to: 'staff', title: `${profile.name} سلّم الوردية`, body: `${shop.name || ''} · مستنية مراجعتك` });
      const offline = !navigator.onLine;
      if (offline) p.catch(() => {}); else await p;
      clearDraft(dkey);
      clearDraft(jardDraftKey(shift.id));
      clearJardOnPhone(profile.id);
      clearRemoteDraft(profile.id, dkey);
      onDone({
        offline,
        stats: [
          { label: `من ${timeStr(shift.openedAt || shift.openedAtLocal)} لـ ${timeStr(now)}`, value: `اشتغلت ${durationStr(shift.openedAt || shift.openedAtLocal, now)}` },
          { label: 'عملياتك', value: `${entries.length} عملية` },
          { label: `درج الكاشير · ${fmt(drawerTotal)} ج`, value: keepDrawer === 'stay' ? 'فضل في الدرج' : keepDrawer === 'main' ? 'اتسلّم للأساسي · مستني تأكيده' : 'اتسلّم للمحل' },
          ...(noSide ? [] : [{ label: `الجانبي · ${fmt(side)} ج`, value: keepSide === 'stay' ? 'فضل في الدرج' : keepSide === 'main' ? 'اتسلّم للأساسي · مستني تأكيده' : 'اتسلّم للمحل' }]),
        ],
      });
    } catch (e) {
      console.error(e);
      toast('حصلت مشكلة في التسليم، جرّب تاني', 'err');
      setBusy(false);
    }
  };

  return (
    <div className="wrap">
      <CameraNotice what="handover" id={`h:${shift.id}`} shopId={shop.id} shiftId={shift.id} />
      <div className="spread" style={{ alignItems: 'flex-end' }}>
        <div className="stack" style={{ gap: 4 }}>
          <h1 className="title">سلّم الوردية</h1>
          <span className="sub">{isSub ? 'عدّ فلوسك كلها، وقول هتتسلّم للكاشير الأساسي ولا هتفضل في الدرج' : 'عدّ الدرج، اكتب الجانبي وقراية المكن، وقول كل درج هيفضل ولا هيتسلّم للمحل'}</span>
        </div>
        <button type="button" className="btn soft sm" onClick={onBack}>رجوع للعمليات</button>
      </div>
      {jardOpen && <ShiftJard shop={shop} shift={shift} profile={profile} cashiers={cashiers} onClose={() => setJardOpen(false)} onDone={(s) => { setJard(s); setJardOpen(false); toast('جرد الوردية اتسجل · كمّل التسليم'); }} />}
      {needRules && <CloseRules shop={shop} shift={shift} profile={profile} cashiers={cashiers} dkey={dkey} onState={setRules} />}
      {needJard && (
        <section className="card" style={{ gap: 10, background: jard ? '#E2FAB0' : '#FFE3A3' }}>
          <div className="spread" style={{ gap: 12, flexWrap: 'wrap' }}>
            <span className="stack" style={{ gap: 2, flex: '1 1 240px' }}>
              <h2 className="h2">📋 جرد الوردية</h2>
              <span className="small" style={{ lineHeight: 1.7 }}>
                {jard
                  ? `✓ اتجرد ${jard.count} صنف مع ${jard.inName}${jard.shortCount ? ` · نواقص ${fmt(jard.shortValue)} ج فاتورة ${jard.saleNo || ''} (عجز وردية)` : ''}${jard.overCount ? ` · ${jard.overCount} صنف زيادة مرتجع` : ''}${!jard.shortCount && !jard.overCount ? ' · مفيش فروقات' : ''}`
                  : 'لازم تجرد الأصناف الثابتة مع الكاشير اللي هيستلم منك قبل ما تسلّم.'}
              </span>
            </span>
            {!jard && <button type="button" className="btn" style={{ height: 56 }} onClick={() => setJardOpen(true)}>ابدأ الجرد</button>}
          </div>
        </section>
      )}
      <div className="row">
        <div className="grow" style={{ flex: '3 1 520px' }}>
          <section className="card tint-orange" style={{ gap: 16 }} data-tour="h-bills">
            <div className="spread">
              <h2 className="h2"><span className="dot" style={{ background: 'var(--orange)' }} />عدّ درج الكاشير</h2>
              <span className="big-num">{fmt(drawerTotal)}<small> ج</small></span>
            </div>
            <Bills bills={bills} setBills={setBills} noSteppers />
          </section>
          <section className="card tint-violet" style={{ gap: 14 }} data-tour="split">
            <h2 className="h2">الفلوس هتروح فين؟</h2>
            <Split title="درج الكاشير" mark="د" color="#FFD3B5" amount={drawerTotal} value={keepDrawer} set={setKeepDrawer} options={opts} />
            {!noSide && <Split title="الدرج الجانبي" mark="ج" color="var(--lime)" amount={num(side)} value={keepSide} set={setKeepSide} options={opts} />}
            {isSub && (keepDrawer === 'main' || keepSide === 'main') && <span className="small muted">الكاشير الأساسي هيأكد إنه استلم المبلغ.</span>}
          </section>
        </div>
        <div className="side" style={{ flex: '2 1 380px' }}>
          {incoming.length > 0 && <div className="alert warn small">فيه {incoming.length} مبلغ جاي ليك من كاشير تاني لسه ما أكدتهوش ({incoming.map((t) => `${t.fromName}: ${fmt(t.amount)} ج`).join('، ')}). أكّده من شاشة العمليات قبل ما تعدّ، أو هيفضل للوردية اللي بعدك.</div>}
          {!noSide && <SideBox value={side} setValue={(v) => { setSide(v); }} hint={`المفروض يبقى فيه ${fmt(expSide)} ج`} />}
          {side !== '' && !sideOk && (
            <div className="alert bad" role="alert">
              <strong style={{ fontSize: 16 }}>الجانبي {sideDiff < 0 ? 'ناقص' : 'زيادة'} {fmt(Math.abs(sideDiff))} ج</strong>
              <span className="small" style={{ lineHeight: 1.7 }}>
                استلمت {fmt(shift.receive?.side)} ج، والمفروض يبقى فيه دلوقتي {fmt(expSide)} ج بعد اللي دخل وطلع منه.
                {sideDiff < 0 ? ` كمّل الناقص من درج الكاشير.` : ` رجّع الزيادة لدرج الكاشير.`}
              </span>
              <button type="button" className="btn dark full" style={{ height: 52, fontSize: 16 }} onClick={fixSide}>
                {sideDiff < 0 ? `كمّلت ${fmt(-sideDiff)} ج من درجي` : `رجّعت ${fmt(sideDiff)} ج لدرجي`}
              </button>
              <span className="tiny">لو شايف إن الحسبة مش مظبوطة، كمّل التسليم وكلّم المحاسب.</span>
            </div>
          )}
          {sideFix && sideOk && <div className="alert ok small">✓ الجانبي اتظبط · افتكر تعدّ درج الكاشير تاني بعد ما {sideFix.diff < 0 ? 'طلّعت منه' : 'حطيت فيه'} {fmt(Math.abs(sideFix.diff))} ج</div>}
          {ownerWallets.length > 0 && ownerWallets.some((w) => calc.safes[w.key]?.inn) && (
            <section className="card tint-violet" style={{ gap: 8 }}>
              <h2 className="h2"><span className="dot" style={{ background: 'var(--violet)' }} />تحويلات المحافظ</h2>
              {ownerWallets.filter((w) => calc.safes[w.key]?.inn).map((w) => {
                const x = calc.safes[w.key];
                return (
                  <div key={w.key} className="m-row" style={{ padding: '8px 14px 8px 8px' }}>
                    <WalletMark k={w.key} size={40} />
                    <span className="lbl"><span className="small"><b>{w.label}</b></span><span className="tiny muted">{x.lines.length} تحويل · بتروح لصاحب المحل</span></span>
                    <strong style={{ fontSize: 18 }}>{fmt(x.inn)}</strong>
                  </div>
                );
              })}
            </section>
          )}
        </div>
      </div>
      {(shopWallets.length > 0 || machines.length > 0) && (
        <section className="card" style={{ gap: 12 }} data-tour="assets">
          <div className="spread" style={{ gap: 10, alignItems: 'flex-start' }}>
          <div className="stack" style={{ gap: 2 }}>
            <h2 className="h2"><span className="dot" style={{ background: 'var(--violet)' }} />المحافظ والمكن دلوقتي</h2>
            <span className="tiny muted">اكتب رصيد كل واحدة وصوّر شاشتها. المحاسب هيراجع الصور.</span>
          </div>
          </div>
          <div className="assets-grid" style={{ '--cols': colsFor(shopWallets.length + shopWallets.filter((w) => needsOpen(w.key)).length + machineGroupsOf(machines).length) }}>
            {shopWallets.map((w) => [
              needsOpen(w.key) && <WalletField key={w.key + ':o'} k={w.key} label={`${w.label} · أول الوردية`} hint="كان فيها كام لما استلمت؟" value={wopen[w.key] ?? ''} onChange={(v) => setWopen({ ...wopen, [w.key]: v })} ariaLabel={`رصيد ${w.label} أول الوردية`} />,
              <WalletField key={w.key} k={w.key} label={w.label} hint={needsOpen(w.key) ? 'الرصيد اللي فيها دلوقتي' : `استلمت ${fmt(calc.safes[w.key].open)}${linesOf(w.key) && shift.receive?.walletParts?.[w.key] ? ` (${partsText(linesOf(w.key), shift.receive.walletParts[w.key])})` : ''} · اكتب اللي فيها دلوقتي`} value={wtyped[w.key] ?? ''} onChange={(v) => setWtyped({ ...wtyped, [w.key]: v })} ariaLabel={`رصيد ${w.label} دلوقتي`}
                parts={linesOf(w.key) ? linesOf(w.key).map((l, i) => ({ label: l, value: wtyped[partKey(w.key, i)], onChange: (v) => setWtyped((o) => ({ ...o, [partKey(w.key, i)]: v })), photo: wphotos[partKey(w.key, i)], onPhoto: (src) => addWalletPhoto(partKey(w.key, i), src) })) : null}
                onPhoto={(src) => addWalletPhoto(w.key, src)} photo={wphotos[w.key]} />,
            ])}
            <MachineRows inline machines={machines} values={mvals} setValues={setMvals} photos={photos} onPhoto={addPhoto} />
          </div>
        </section>
      )}
      {moveAsks.map((x) => {
        const a = moveAns[x.machine]?.sig === x.sig ? moveAns[x.machine] : {};
        const set = (p) => setMoveAns({ ...moveAns, [x.machine]: { ...a, ...p, sig: x.sig } });
        const over = a.yes && num(a.amt) > x.cap;
        return (
          <section key={x.machine} className="card" style={{ gap: 12, background: moveOk(x) ? '#E2FAB0' : '#FFE3A3' }}>
            <h2 className="h2">🔁 حوّلت رصيد من {x.from} لـ {x.to} في {x.machine}؟</h2>
            <div className="chips">
              <button type="button" className={'chip' + (a.yes === true ? ' on' : '')} onClick={() => set({ yes: true })}>أيوه، حوّلت</button>
              <button type="button" className={'chip' + (a.yes === false ? ' on' : '')} onClick={() => set({ yes: false })}>لأ، محوّلتش</button>
            </div>
            {a.yes === true && (
              <label className="field" style={{ maxWidth: 320 }}>حوّلت كام؟
                <input className="input" inputMode="decimal" style={{ height: 56, fontSize: 22, fontWeight: 700 }} value={a.amt ?? ''} onChange={(e) => set({ amt: e.target.value })} placeholder="المبلغ" />
              </label>
            )}
            {over && <span className="small" style={{ color: '#9B1C1C', fontWeight: 700 }}>المبلغ أكبر من اللي اتحرك على المكنة · آخره {fmt(x.cap)} ج</span>}
          </section>
        );
      })}
      {feeGroups.length > 0 && (
        <section className="card" style={{ background: '#FFE4E4', gap: 8 }}>
          <h2 className="h2">مصاريف المكن</h2>
          {feeGroups.map((g) => (
            <div key={g.machine} className="m-row" style={{ padding: '10px 14px', background: '#fff' }}>
              <span className="lbl">
                <span className="small"><b>مصاريف {g.machine}</b> ({fmt(g.rate)}%)</span>
                <span className="tiny muted">استلمت {fmt(g.open)} · بتسلّم {fmt(g.close ?? 0)} · {g.sales > 0 ? 'مبيعات' : 'خدمات'} {fmt(Math.abs(g.sales))}</span>
              </span>
              <strong style={{ fontSize: 18, color: '#9B1C1C' }}>{fmt(g.fee)} ج</strong>
            </div>
          ))}
          <span className="tiny muted">المصاريف دي بتتحسب من درجك كبند لوحده، مش عجز عليك.</span>
        </section>
      )}
      <div className="recv-done">
          {isDesktop() && shop.phoneShift && !SANDBOX.on && (machines.length > 0 || shopWallets.length > 0) && (sentToPhone ? (
            <div className="phone-hand">
              <span className="ph-ic">📲</span>
              <span className="stack" style={{ gap: 2 }}>
                <strong>اتحفظ · كمّل من الموبايل</strong>
                <span className="small">افتح التطبيق على الموبايل بنفس الحساب ودوس «التسليم»، هتلاقي الأرقام متكتبة. صوّر الشاشات وسلّم من هناك.</span>
              </span>
            </div>
          ) : (
            <button type="button" className="btn soft full" style={{ maxWidth: 520 }} onClick={sendToPhone} data-tour="to-phone">📲 احفظ وكمّل الصور من الموبايل</button>
          ))}

          {missingItems.length > 0 && (
            <div className="alert warn small" style={{ marginBottom: 8, textAlign: 'center' }}>
              <strong>فاضل: </strong> 
              {missingItems.length > 4 ? missingItems.slice(0, 4).join(' • ') + '...' : missingItems.join(' • ')}
            </div>
          )}

          <button type="button" className="btn full" style={{ height: 66, fontSize: 20 }} data-tour="send" onClick={send} disabled={busy || missingItems.length > 0}>
            <span className="ic"><Icon d="send" size={18} /></span>{busy ? 'لحظة…' : 'سلّم وابعت للمحاسب'}
          </button>
          <span className="small muted" style={{ textAlign: 'center' }}>العجز أو الزيادة بيطلعوا عند المحاسب</span>
      </div>
    </div>
  );
}
