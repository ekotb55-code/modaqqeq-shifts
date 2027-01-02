import { useTour } from '../Tour.jsx';
import { CASHIER_RECEIVE } from '../tours.js';
import { useEffect, useMemo, useRef, useState } from 'react';
import { getDoc, collection, doc, onSnapshot, query, serverTimestamp, updateDoc, where, writeBatch , SANDBOX } from '../fs.js';
import { db } from '../firebase';
import * as RF from 'firebase/firestore';
import { ensureShiftNo } from '../shiftNo.js';
import { Icon, useToast, WalletField, WALLET_LOOK, ZoomImage, clearDraft, useDraft } from '../ui.jsx';
import { clearRemoteDraft, isDesktop, saveRemoteDraft, useRemoteDraft } from '../remoteDraft';
import { MAIN_REG, WALLETS, splitPhotoKey, walletPhotoFields, inquiryFeeOf, sameAsHanded, partKey, partsText, walletEntered, walletLinesOf, walletPartsOf, walletSum, vaultsOf, colsFor, machineGroupsOf, machinePhotoLabel, walletModeOf, walletModesOf, billsTotal, dateStr, emptyBills, fmt, lastOf, machineKey, num, openKey, regName, timeStr, todayKey } from '../lib';
import { Bills, MachineRows, SideBox } from './parts.jsx';
import CameraNotice from './CameraNotice.jsx';
import { logAct } from '../activity.js';
import { rememberOpen } from '../lastHand.js';
import { receiveGapItems } from '../staff/ReceiveGaps.jsx';
import { buildEditGap, canReportSide, closedHours, gapCash, sideStays, topupsOf } from '../receiveGap.js';
import { pushEvent } from '../cloud.js';
import { takePhoto } from '../phoneShot.jsx';
import { photoSrc, setPhoto as addPhotoDoc } from '../cloud.js';
import { addDebtChange } from '../repDebt.js';

// إشعار فرق الاستلام: للمحاسب وللإدارة
function pushGap({ shopId, shiftId, to, from, items, after }) {
  const cash = gapCash(items);
  const list = items.length ? items.map((x) => `${x.label}: ${fmt(x.from)} ← ${fmt(x.to)}`).join(' · ') : 'رجّع الأرقام زي ما اتسلّمت';
  pushEvent({ type: 'recv_gap', shopId, shiftId, to: 'staff', title: `🔁 فرق في استلام ${to} من ${from}`,
    body: `${after ? 'عدّل بعد ما بدأ · ' : ''}${list}${cash ? ` · ${cash > 0 ? '+' : ''}${fmt(cash)} ج` : ''} · مستني موافقتك` });
}

// وصل تسليم أحدث والشاشة مفتوحة: الشاشة بتبدأ من جديد بأرقامه، واللي الكاشير كتبه بإيده بس هو اللي بيتنقل معاه.
export default function Receive(props) {
  const last = lastOf(props.shop, props.reg || MAIN_REG);
  const typed = useRef(null);
  const k = props.editShift ? `e:${props.editShift.id}` : `${last?.shiftId || 'first'}:${last?.at || ''}`;
  return <ReceiveForm key={k} {...props} typedRef={typed} baseKey={k} />;
}

function ReceiveForm({ shop, reg = MAIN_REG, profile, onStarted, editShift, entries = [], onCancel, offline = false, typedRef, baseKey }) {
  useTour('c-receive', CASHIER_RECEIVE, { uid: profile.id, enabled: !editShift });
  const toast = useToast();
  const last = lastOf(shop, reg);
  const isSub = reg !== MAIN_REG;
  const machines = shop.machines || [];
  // Machines that always start a shift at 0 (e.g. Geidea) are not shown here: no balance, no photo.
  // They are saved with 0 and only appear at handover.
  const vis = machines.map((m, i) => i).filter((i) => !machines[i].startZero);

  const prevBills = useMemo(() => (last && last.keepDrawer !== 'shop' ? { ...emptyBills(), ...last.bills } : emptyBills()), [last]);
  const prevSide = last && last.keepSide !== 'shop' ? num(last.side) : 0;
  const prevMachines = machines.map((m) => {
    if (m.startZero) return '';
    const f = (last?.machines || []).find((x) => x.machine === m.machine && x.account === m.account);
    return f ? String(f.value ?? '') : '';
  });

  const er = editShift?.receive;
  const unknown = !editShift && !last && !!shop.lastUnknown?.[reg]; // النت قاطع ومفيش آخر تسليم على الكمبيوتر
  const [moved] = useState(() => (!editShift && typedRef.current && typedRef.current.k !== baseKey ? typedRef.current : null));
  const dkey = `mdq-draft-recv2-${shop.id}-${reg}-${profile.id}-${editShift ? editShift.id : last?.shiftId || 'first'}`;
  const [newer] = useDraft(dkey, 'newer', !!moved?.any);
  const [bills, setBills] = useDraft(dkey, 'bills', er ? { ...emptyBills(), ...er.bills } : moved?.bills || prevBills);
  // الجانبي رقم ثابت من آخر تسليم (مابيتغيّرش غير بتحويل أو توريد جوه الوردية). بيتكتب بالإيد بس لو مفيش تسليم قبله أو الجانبي كان اتسلّم للمحل.
  const lockSide = !shop.noSide && (editShift ? !!er?.prevShiftId && (last?.shiftId !== er.prevShiftId || sideStays(last)) : !!last?.shiftId && sideStays(last));
  const [sideTypedVal, setSide] = useDraft(dkey, 'side', er ? String(num(er.side)) : moved?.side ?? (unknown ? '' : String(prevSide)));
  const side = lockSide ? String(er ? num(er.side) : prevSide) : sideTypedVal;
  // «لقيته مختلف»: بلاغ للمحاسب، والرقم يفضل زي ما هو. للمحل اللي كان قافل بين التسليم والاستلام بس.
  const [, tick] = useState(0);
  useEffect(() => { const t = setInterval(() => tick((n) => n + 1), 60000); return () => clearInterval(t); }, []);
  const mayReport = lockSide && !editShift && canReportSide(last);
  const [sideRep, setSideRep] = useDraft(dkey, 'sideRep', { on: false, val: '' });
  const repOn = mayReport && !!sideRep?.on;
  const reported = repOn && String(sideRep.val).trim() !== '' && num(sideRep.val) !== prevSide;
  const [mvals, setMvals] = useDraft(dkey, 'mvals', er ? machines.map((m) => { const f = (er.machines || []).find((x) => x.machine === m.machine && x.account === m.account); return f ? String(f.value ?? '') : ''; }) : machines.map((m) => moved?.mvals?.[machineKey(m)] ?? ''));
  const [photos, setPhotos] = useDraft(dkey, 'photos', moved?.photos || {});
  const [wphotos, setWphotos] = useDraft(dkey, 'wphotos', moved?.wphotos || {});
  const [busy, setBusy] = useState(false);
  // الاستلام بالموافقة: كل كارت فيه رقم وصورة تسليم اللي قبله، والكاشير يدوس «✓ تمام» (هو المسؤول عن الرقم) أو «✏️ غيّر».
  // oks: 'bills' | 'side' | 'w:<محفظة>' | 'm:<أول مكنة في المجموعة>' → 'ok' أو 'edit'
  const carry = !editShift && !!last?.shiftId;
  const [oks, setOks] = useDraft(dkey, 'oks', moved?.oks || {});
  const groups = machineGroupsOf(machines).filter((g) => !machines[g.items[0]].startZero);
  const groupOf = (i) => groups.find((g) => g.items.includes(i));
  // صور تسليم اللي قبله (مش بتترفع تاني: الوردية الجديدة بتشاور عليها)
  const [hp, setHp] = useState({ m: {}, w: {} });
  useEffect(() => {
    if (!carry) return undefined;
    // في «🧪 جرّب شاشة الكاشير» الوردية اللي قبل حقيقية، فصورها بتتقري من قاعدة البيانات الحقيقية (قراية بس)
    const F = SANDBOX.on ? RF : { collection, query, where, onSnapshot };
    const q = F.query(F.collection(db, 'shifts', last.shiftId, 'photos'), F.where('stage', '==', 'handover'), F.where('kind', 'in', ['machine', 'wallet']));
    return F.onSnapshot(q, (snap) => {
      const m = {};
      const w = {};
      snap.docs.map((d) => ({ id: d.id, ...d.data() }))
        .sort((a, b) => (a.createdAt?.seconds || 0) - (b.createdAt?.seconds || 0))
        .forEach((ph) => {
          const src = photoSrc(last.shiftId, ph);
          if (!src) return;
          const it = { id: ph.id, src };
          if (ph.kind === 'wallet') { w[ph.line !== undefined && ph.line !== null ? partKey(ph.wallet, ph.line) : ph.wallet] = it; return; }
          const g = groups.find((x) => machinePhotoLabel(machines, x.items[0]) === ph.label);
          if (g) m[g.items[0]] = it;
        });
      setHp({ m, w });
    }, () => setHp({ m: {}, w: {} }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [carry, last?.shiftId]);

  // Edit mode: load the receive photos that were already saved with this shift,
  // so they show up in the boxes. They are kept apart from the newly taken photos
  // so saving the edit doesn't upload them a second time.
  const [oldM, setOldM] = useState({});
  const [oldW, setOldW] = useState({});
  useEffect(() => {
    if (!editShift) return undefined;
    return onSnapshot(collection(db, 'shifts', editShift.id, 'photos'), (q) => {
      const list = q.docs.map((d) => ({ id: d.id, ...d.data() }))
        .map((p) => ({ ...p, data: photoSrc(editShift.id, p) }))
        .filter((p) => p.stage === 'receive' && p.data)
        .sort((a, b) => (a.createdAt?.seconds || 0) - (b.createdAt?.seconds || 0));
      const m = {};
      const w = {};
      list.forEach((p) => {
        if (p.kind === 'wallet') { w[p.line !== undefined && p.line !== null ? partKey(p.wallet, p.line) : p.wallet] = p.data; return; }
        if (p.kind !== 'machine') return;
        for (let i = 0; i < machines.length; i += 1) {
          if (machinePhotoLabel(machines, i) === p.label) { m[i] = p.data; break; }
        }
      });
      setOldM(m);
      setOldW(w);
    }, (e) => console.warn('receive photos', e.code));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editShift?.id]);
  const shownPhotos = { ...oldM, ...photos };
  const shownWPhotos = { ...oldW, ...wphotos };

  const changed = Object.keys(bills).filter((f) => num(bills[f]) !== num(prevBills[f])).length;
  const sideChanged = lockSide ? reported : num(side) !== prevSide;
  const walletKeys = WALLETS.filter((w) => (shop.wallets || ['insta', 'vf']).includes(w.key) && walletModeOf(shop, w.key) === 'shop');
  const prevWallets = Object.fromEntries(walletKeys.map((w) => [w.key, num(last?.walletsTyped?.[w.key] ?? last?.wallets?.[w.key])]));
  // فودافون كاش برقمين: كل رقم ليه خانة ('vf#0' و'vf#1') والمجموع هو اللي بيتحسب
  const linesOf = (k) => walletLinesOf(shop, k);
  const prevParts = Object.fromEntries(walletKeys.map((w) => [w.key, last?.walletsTypedParts?.[w.key] || null]));
  const [wallets, setWallets] = useDraft(dkey, 'wallets', () => Object.fromEntries(walletKeys.flatMap((w) => {
    const lines = linesOf(w.key);
    if (!lines) return [[w.key, er ? String(num(er.wallets?.[w.key])) : moved?.wallets?.[w.key] ?? '']];
    const old = er?.walletParts?.[w.key];
    return lines.map((_, i) => [partKey(w.key, i), er ? String(num(old ? old[i] : i === 0 ? er.wallets?.[w.key] : 0)) : moved?.wallets?.[partKey(w.key, i)] ?? '']);
  })));
  const wSum = (k) => walletSum(wallets, k, linesOf(k));
  // انستاباي: نص جنيه رسوم الاستعلام اللي اتخصم بعد التسليم مش فرق
  const feeOf = (k) => inquiryFeeOf(shop, k);
  const wDiff = (k) => walletEntered(wallets, k, linesOf(k)) && !sameAsHanded(wSum(k), prevWallets[k], last ? feeOf(k) : 0);
  const wChanged = walletKeys.filter((w) => wDiff(w.key)).length;
  const walletsOut = () => Object.fromEntries(walletKeys.map((w) => [w.key, wSum(w.key)]));
  const walletPartsOut = () => Object.fromEntries(walletKeys.filter((w) => linesOf(w.key)).map((w) => [w.key, walletPartsOf(wallets, w.key, linesOf(w.key))]));
  // للمقارنة بتسليم اللي قبل: المجموع بس (فاضي لو لسه متكتبش)
  const walletTotals = () => Object.fromEntries(walletKeys.map((w) => [w.key, walletEntered(wallets, w.key, linesOf(w.key)) ? String(wSum(w.key)) : '']));
  const mChanged = mvals.filter((v, i) => vis.includes(i) && String(v).trim() !== '' && num(v) !== num(prevMachines[i])).length;
  // الموافقة: «تمام» تفضل سارية طول ما الرقم زي اللي اتسلّم؛ لو اتغيّر يبقى «غيّر» ومحتاج صورة جديدة
  const wOk = (k) => carry && oks[`w:${k}`] === 'ok' && walletEntered(wallets, k, linesOf(k)) && !wDiff(k);
  const mOk = (g) => carry && oks[`m:${g.items[0]}`] === 'ok' && g.items.every((i) => String(mvals[i] ?? '').trim() !== '' && num(mvals[i]) === num(prevMachines[i]));
  const wTyping = (k) => !carry || (oks[`w:${k}`] && !wOk(k));
  const mTyping = (g) => !carry || (oks[`m:${g.items[0]}`] && !mOk(g));
  const billsOk = carry && oks.bills === 'ok' && changed === 0;
  const sideOk = carry && oks.side === 'ok' && !sideChanged;
  const typedW = walletKeys.filter((w) => wTyping(w.key));
  const typedG = groups.filter((g) => mTyping(g));
  // اللي اتكتب بإيده لحد دلوقتي (مش اللي جاي من التسليم ولا اللي وافق عليه): يتنقل لو وصل تسليم أحدث
  useEffect(() => {
    if (editShift) return;
    const wk = typedW.flatMap((w) => (linesOf(w.key) ? linesOf(w.key).map((_, i) => partKey(w.key, i)) : [w.key])).filter((x) => String(wallets[x] ?? '').trim() !== '' || wphotos[x]);
    const mi = typedG.flatMap((g) => g.items).filter((i) => String(mvals[i] ?? '').trim() !== '' || photos[i]);
    const sideTyped = lockSide ? false : unknown ? String(side).trim() !== '' : sideChanged;
    const pick = (o, ks) => Object.fromEntries(ks.filter((x) => o[x] !== undefined).map((x) => [x, o[x]]));
    typedRef.current = {
      k: baseKey, any: changed > 0 || sideTyped || wk.length > 0 || mi.length > 0,
      bills: changed > 0 ? bills : null, side: sideTyped ? side : undefined,
      mvals: Object.fromEntries(mi.map((i) => [machineKey(machines[i]), mvals[i]])), wallets: pick(wallets, wk),
      photos: pick(photos, mi), wphotos: pick(wphotos, wk),
      oks: { ...Object.fromEntries(wk.map((x) => [`w:${splitPhotoKey(x)[0]}`, 'edit'])), ...Object.fromEntries(groups.filter((g) => g.items.some((i) => mi.includes(i))).map((g) => [`m:${g.items[0]}`, 'edit'])) },
    };
  });
  const gridVis = carry ? vis.filter((i) => typedG.includes(groupOf(i))) : vis;
  const undecided = !carry ? [] : [
    ...(changed === 0 && oks.bills !== 'ok' ? ['أكّد الدرج («✓ تمام» أو عدّل الفئات)'] : []),
    ...(repOn && !reported ? ['اكتب اللي لقيته في الجانبي (لو زي اللي اتسلّم دوس «مظبوط»)'] : []),
    ...(!shop.noSide && !repOn && !sideChanged && oks.side !== 'ok' ? ['أكّد الدرج الجانبي'] : []),
    ...walletKeys.filter((w) => !oks[`w:${w.key}`]).map((w) => `أكّد ${w.label}`),
    ...groups.filter((g) => !oks[`m:${g.items[0]}`]).map((g) => `أكّد ${g.name}`),
  ];
  // New receive: every wallet and machine number typed by hand, each with its photo (except what was approved as handed over).
  const missingNums = editShift ? [] : [
    ...(unknown && !shop.noSide && String(side).trim() === '' ? ['اكتب مبلغ الجانبي'] : []),
    ...typedW.filter((w) => !walletEntered(wallets, w.key, linesOf(w.key))).map((w) => (linesOf(w.key) ? `اكتب رصيد الرقمين في ${w.label}` : `اكتب رصيد ${w.label}`)),
    ...(carry ? gridVis : vis).map((i) => (String(mvals[i] ?? '').trim() === '' ? `اكتب رصيد ${machines[i].machine} · ${machines[i].account}` : null)).filter(Boolean),
  ];
  const missingPhotos = editShift ? [] : [
    ...typedW.flatMap((w) => (linesOf(w.key)
      ? linesOf(w.key).map((l, i) => (wphotos[partKey(w.key, i)] ? null : `صوّر ${w.label} · ${l}`)).filter(Boolean)
      : wphotos[w.key] ? [] : [`صوّر ${w.label}`])),
    ...typedG.filter((g) => !photos[g.items[0]]).map((g) => `صوّر ${g.name}`),
  ];
  const missing = [...undecided, ...missingNums, ...missingPhotos];
  const approveW = (w) => {
    const k = w.key;
    const lines = linesOf(k);
    const pp = prevParts[k];
    const fee = feeOf(k);
    const total = Math.round((prevWallets[k] - (fee || 0)) * 100) / 100;
    if (lines) setWallets((o) => ({ ...o, ...Object.fromEntries(lines.map((_, i) => [partKey(k, i), String(pp ? num(pp[i]) - (i === 0 ? fee || 0 : 0) : i === 0 ? total : 0)])) }));
    else setWallets((o) => ({ ...o, [k]: String(total) }));
    setOks((o) => ({ ...o, [`w:${k}`]: 'ok' }));
  };
  const editW = (w) => {
    const lines = linesOf(w.key);
    setWallets((o) => ({ ...o, ...(lines ? Object.fromEntries(lines.map((_, i) => [partKey(w.key, i), ''])) : { [w.key]: '' }) }));
    setOks((o) => ({ ...o, [`w:${w.key}`]: 'edit' }));
  };
  const approveG = (g) => {
    setMvals((old) => { const n = [...old]; g.items.forEach((i) => { n[i] = String(num(prevMachines[i])); }); return n; });
    setOks((o) => ({ ...o, [`m:${g.items[0]}`]: 'ok' }));
  };
  const editG = (g) => {
    setMvals((old) => { const n = [...old]; g.items.forEach((i) => { n[i] = ''; }); return n; });
    setOks((o) => ({ ...o, [`m:${g.items[0]}`]: 'edit' }));
  };
  // مكنة رصيدها زايد عن اللي اتسلّم: «المندوب شحنها آجل» قبل الاستلام؟ → شحن آجل بيتسجل لوحده بعلامة «كان في رصيد الاستلام»
  const [pre, setPre] = useDraft(dkey, 'preTopup', {});
  const rising = !last || editShift ? [] : (carry ? gridVis : vis).filter((i) => String(mvals[i] ?? '').trim() !== '' && num(mvals[i]) - num(prevMachines[i]) > 1);
  const preAmt = (i) => (pre[i]?.on && rising.includes(i) ? num(pre[i].amt) : 0);
  const preMissing = rising.filter((i) => pre[i]?.on && !(num(pre[i].amt) > 0)).map((i) => `اكتب مبلغ شحنة المندوب على ${machines[i].machine}`);
  missing.push(...preMissing);
  const approvedOut = () => (carry ? {
    by: profile.name, byUid: profile.id, atMs: Date.now(),
    bills: billsOk, side: sideOk,
    wallets: walletKeys.filter((w) => wOk(w.key)).map((w) => w.key),
    machines: groups.filter((g) => mOk(g)).map((g) => g.name),
  } : null);
  // صور التسليم بتتنقل للوردية الجديدة كإشارة (مش بتترفع تاني)
  const carriedDocs = (pb, shiftId) => {
    if (!carry) return 0;
    let n = 0;
    const extra = { stage: 'receive', carried: true, carriedFrom: last.cashierName || '', check: 'ok', createdAt: serverTimestamp() };
    walletKeys.filter((w) => wOk(w.key)).forEach((w) => {
      const lines = linesOf(w.key);
      (lines ? lines.map((_, i) => partKey(w.key, i)) : [w.key]).forEach((pk) => {
        const h = hp.w[pk];
        if (!h) return;
        addPhotoDoc(pb, shiftId, { kind: 'wallet', ...walletPhotoFields(pk, w.label, lines, wallets), ref: `shifts/${last.shiftId}/photos/${h.id}`, ...extra });
        n += 1;
      });
    });
    groups.filter((g) => mOk(g)).forEach((g) => {
      const h = hp.m[g.items[0]];
      if (!h) return;
      addPhotoDoc(pb, shiftId, { kind: 'machine', label: machinePhotoLabel(machines, g.items[0]), ref: `shifts/${last.shiftId}/photos/${h.id}`, ...extra });
      n += 1;
    });
    return n;
  };
  const shownCards = walletKeys.length + machineGroupsOf(machines).filter((g) => !machines[g.items[0]].startZero).length;
  const [sentToPhone, setSentToPhone] = useState(false);
  const remote = useRemoteDraft(editShift ? null : profile.id, dkey, (v, ph) => {
    if (v.bills) setBills(v.bills);
    if (v.side !== undefined) setSide(v.side);
    if (v.sideRep) setSideRep(v.sideRep);
    if (v.mvals) setMvals(v.mvals);
    if (v.wallets) setWallets(v.wallets);
    if (v.oks) setOks(v.oks);
    if (ph.photos) setPhotos((p) => ({ ...ph.photos, ...p }));
    if (ph.wphotos) setWphotos((p) => ({ ...ph.wphotos, ...p }));
    toast('الأرقام اللي اتكتبت على الكمبيوتر وصلت هنا · صوّر وكمّل');
  });
  const sendToPhone = async () => {
    try {
      await saveRemoteDraft(profile.id, dkey, { bills, side, sideRep, mvals, wallets, oks }, { photos, wphotos });
      logAct('to_phone', 'حفظ أرقام الاستلام من الكمبيوتر علشان يكمّل الصور من الموبايل', { shopId: shop.id });
      setSentToPhone(true);
    } catch (e) { console.error(e); toast('مش قادرين نحفظ، اتأكد من النت', 'err'); }
  };

  const addWalletPhoto = async (k, src) => {
    const [wk, line] = splitPhotoKey(k);
    const data = await takePhoto(src, { maxSide: 1100, quality: 0.7, kind: 'phone', title: `صوّر شاشة ${walletKeys.find((x) => x.key === wk)?.label || 'المحفظة'}${line !== null && linesOf(wk) ? ` · ${linesOf(wk)[line]}` : ''}` });
    if (data) { setWphotos((p) => ({ ...p, [k]: data })); toast('الصورة اترفعت · كمّل عادي'); }
  };
  const walletPhotoDocs = (pb, shiftId) => Object.entries(wphotos).forEach(([pk, data]) => {
    const [k, line] = splitPhotoKey(pk);
    const w = walletKeys.find((x) => x.key === k);
    if (!w || (line !== null) !== !!linesOf(k)) return; // صورة قديمة من إعداد اتغيّر
    addPhotoDoc(pb, shiftId, { kind: 'wallet', stage: 'receive', ...walletPhotoFields(pk, w.label, linesOf(k), wallets), data, check: 'pending', createdAt: serverTimestamp() });
  });
  const addPhoto = async (i, src) => {
    const data = await takePhoto(src, { maxSide: 1100, quality: 0.7, kind: 'machine', title: `صوّر شاشة ${machines[i]?.name || 'المكنة'}` });
    if (data) { setPhotos((p) => ({ ...p, [i]: data })); toast('الصورة اترفعت · كمّل عادي'); }
  };

  // Hidden (start-at-zero) machines are always saved with 0.
  const machineValue = (m, i) => (m.startZero ? 0 : num(mvals[i]));

  const saveEdit = async () => {
    setBusy(true);
    try {
      const receive = {
        ...er,
        bills: Object.fromEntries(Object.entries(bills).map(([k, v]) => [k, num(v)])),
        drawerTotal: billsTotal(bills), side: num(side),
        machines: machines.map((m, i) => ({ ...m, value: machineValue(m, i), photo: !!photos[i] || !!oldM[i] || !!(er.machines || [])[i]?.photo })),
        wallets: walletsOut(), walletParts: walletPartsOut(), walletModes: er.walletModes || walletModesOf(shop),
        diffFromPrev: er.diffFromPrev || changed > 0 || sideChanged || mChanged > 0 || wChanged > 0,
        editedAtLocal: new Date().toISOString(),
      };
      // تعديل بعد ما الوردية بدأت: طلب فرق للمحاسب زي الاستلام الأول بالظبط (متسجل على الوردية نفسها)
      const gapDoc = await getDoc(doc(db, 'receiveGaps', editShift.id)).then((s) => (s.exists() ? s.data() : null)).catch(() => null);
      const editGap = buildEditGap({ last, receive, shop, topups: topupsOf(entries), gapDoc, old: editShift.editGap, shift: editShift });
      const p = updateDoc(doc(db, 'shifts', editShift.id), { receive, receiveEdits: (editShift.receiveEdits || 0) + 1, ...(editGap ? { editGap } : {}) });
      if (editGap) p.then(() => pushGap({ shopId: shop.id, shiftId: editShift.id, to: profile.name, from: editGap.fromCashier, items: editGap.items, after: true })).catch(() => {});
      p.then(() => Promise.all([...Object.entries(photos).map(([i, data]) => {
        const pb = writeBatch(db);
        addPhotoDoc(pb, editShift.id, { kind: 'machine', stage: 'receive', label: machinePhotoLabel(machines, i), data, check: 'pending', createdAt: serverTimestamp() });
        return pb.commit();
      }), (() => { const pb = writeBatch(db); walletPhotoDocs(pb, editShift.id); return pb.commit(); })()])).catch(() => {});
      if (navigator.onLine) await p; else p.catch(() => {});
      logAct('receive_edit', `عدّل أرقام الاستلام · الدرج ${fmt(billsTotal(bills))} ج`, { shopId: shop.id, shiftId: editShift.id });
      toast(editGap ? 'الاستلام اتعدّل · طلب الفرق راح للمحاسب' : 'الاستلام اتعدّل');
      clearDraft(dkey);
      clearRemoteDraft(profile.id, dkey);
      onStarted();
    } catch (e) { console.error(e); toast('حصلت مشكلة، جرّب تاني', 'err'); }
    setBusy(false);
  };

  const confirm = async () => {
    if (editShift) { saveEdit(); return; }
    if (missing.length) { toast(missing[0], 'err'); return; }
    setBusy(true);
    try {
      const shiftRef = doc(collection(db, 'shifts'));
      const now = new Date();
      const receive = {
        bills: Object.fromEntries(Object.entries(bills).map(([k, v]) => [k, num(v)])),
        drawerTotal: billsTotal(bills),
        side: num(side),
        machines: machines.map((m, i) => ({ ...m, value: machineValue(m, i), photo: !!photos[i] || (carry && !!groupOf(i) && mOk(groupOf(i)) && !!hp.m[groupOf(i).items[0]]) })),
        ...(carry ? { approved: approvedOut() } : {}),
        prevShiftId: last?.shiftId || null,
        ...(offline ? { offline: true, lastUnknown: unknown } : {}),
        prevCashier: last?.cashierName || null,
        prevDrawerTotal: billsTotal(prevBills),
        prevSide,
        ...(reported ? { sideReport: { status: 'pending', found: num(sideRep.val), hours: Math.round(closedHours(last, now.getTime()) * 10) / 10, atMs: now.getTime() } } : {}),
        wallets: walletsOut(), walletParts: walletPartsOut(), prevWallets, walletModes: walletModesOf(shop),
        // رصيد كل خزنة رئيسية وقت بداية الوردية (بيتراكم من الورديات اللي قبلها)
        vaults: Object.fromEntries(vaultsOf(shop).map((v) => [v.id, num(shop.vaultBalances?.[v.id])])),
        diffFromPrev: changed > 0 || sideChanged || mChanged > 0 || wChanged > 0,
      };
      const b = writeBatch(db);
      b.set(shiftRef, {
        shopId: shop.id, cashierUid: profile.id, cashierName: profile.name, status: 'open',
        register: reg, registerName: regName(shop, reg), registerKind: shop.register?.kind || 'main',
        day: todayKey(now), month: todayKey(now).slice(0, 7), openedAt: serverTimestamp(), openedAtLocal: now.toISOString(), receive,
      });
      b.update(doc(db, 'shops', shop.id), { [openKey(reg)]: { id: shiftRef.id, cashierUid: profile.id, cashierName: profile.name, openedAt: now.toISOString() } });
      // عدّ غير اللي اتسلّم؟ طلب «فرق استلام» للمحاسب: لو اعتمده، تسليم الوردية اللي قبل يتعدّل ونتيجتها تتحسب من جديد
      const gap = receiveGapItems({ last, bills, prevBills, side: reported ? sideRep.val : side, prevSide, machines, vis, mvals, prevMachines, walletKeys, wallets: walletTotals(), prevWallets })
        .map((x) => (x.kind === 'side' && reported ? { ...x, report: true, hours: receive.sideReport.hours } : x))
        .filter((x) => !(x.kind === 'wallet' && !wDiff(x.key)))
        .map((x) => (x.kind === 'wallet' && linesOf(x.key) ? { ...x, parts: walletPartsOf(wallets, x.key, linesOf(x.key)) } : x))
        // الجزء اللي اتفسّر بشحنة المندوب مش فرق على اللي قبله
        .map((x) => { if (x.kind !== 'machine') return x; const i = machines.findIndex((m) => machineKey(m) === x.key); const t = i >= 0 ? preAmt(i) : 0; return t ? { ...x, to: Math.round((num(x.to) - t) * 1000) / 1000, money: Math.round((num(x.money) - t) * 100) / 100, explained: t } : x; })
        .filter((x) => !(x.kind === 'machine' && x.explained && Math.abs(num(x.money)) < 0.01));
      if (gap.length) {
        b.set(doc(db, 'receiveGaps', shiftRef.id), {
          shopId: shop.id, status: 'pending', items: gap, fromShiftId: last.shiftId, fromCashier: last.cashierName || '', fromUid: last.cashierUid || '',
          toShiftId: shiftRef.id, toCashier: profile.name, toUid: profile.id, atMs: now.getTime(), createdAt: serverTimestamp(),
        });
      }
      rememberOpen(shop.id, profile.id, reg, { id: shiftRef.id, cashierUid: profile.id, cashierName: profile.name, openedAt: now.toISOString() }, last?.shiftId);
      const p = b.commit();
      p.then(() => ensureShiftNo(shiftRef.id)).catch(() => {});
      if (gap.length) {
        p.then(() => pushGap({ shopId: shop.id, shiftId: shiftRef.id, to: profile.name, from: last.cashierName || '', items: gap })).catch(() => {});
      }
      // شحنات المندوب اللي وصلت قبل الاستلام: بتتسجل «شحن آجل» في الوردية الجديدة (بعد ما الوردية تتحفظ علشان قواعد الأمان)
      const preList = rising.filter((i) => preAmt(i) > 0);
      if (preList.length) {
        p.then(() => {
          const eb = writeBatch(db);
          preList.forEach((i) => {
            const m = machines[i];
            const eref = doc(collection(db, 'shifts', shiftRef.id, 'entries'));
            const amount = preAmt(i);
            eb.set(eref, { type: 'topup', amount, by: profile.id, byName: profile.name, createdAt: serverTimestamp(), createdAtLocal: now.toISOString(), posted: false,
              src: 'credit', credit: true, inOpen: true, fromReceive: true, machineKey: machineKey(m), machine: m.machine || '', account: m.account || '' });
            addDebtChange(eb, { shopId: shop.id, machine: m.machine, delta: amount, shiftId: shiftRef.id, entryId: eref.id, by: profile.id, byName: profile.name, note: 'شحن آجل · وصل قبل الاستلام' });
          });
          return eb.commit();
        }).catch(() => {});
      }
      // Photos go after the shift so the security rules can see who owns it.
      p.then(() => Promise.all([...Object.entries(photos).map(([i, data]) => {
        const pb = writeBatch(db);
        addPhotoDoc(pb, shiftRef.id, { kind: 'machine', stage: 'receive', label: machinePhotoLabel(machines, i), data, check: 'pending', createdAt: serverTimestamp() });
        return pb.commit();
      }), (() => { const pb = writeBatch(db); walletPhotoDocs(pb, shiftRef.id); carriedDocs(pb, shiftRef.id); return pb.commit(); })()])).catch(() => {});
      logAct('receive', `استلم الوردية${last ? ` من ${last.cashierName}` : ''} · الدرج ${fmt(billsTotal(bills))} ج${changed || sideChanged || mChanged || wChanged ? ' · عدّل في الأرقام' : ''}${offline ? ` · والنت قاطع${unknown ? ' ومن غير آخر تسليم' : ''}` : ''}`, { shopId: shop.id, shiftId: shiftRef.id });
      if (!navigator.onLine) toast('اتحفظ على الجهاز وهيترفع لما النت يرجع');
      else { await p; toast('اتأكد الاستلام · الوردية بدأت'); }
      clearDraft(dkey);
      clearRemoteDraft(profile.id, dkey);
      onStarted();
    } catch (e) {
      console.error(e);
      toast('حصلت مشكلة، جرّب تاني', 'err');
    } finally { setBusy(false); }
  };

  // MachineRows only sees the visible machines; map its indexes back to the full list.
  const setVisValues = (arr) => setMvals((old) => {
    const next = [...old];
    const a = typeof arr === 'function' ? arr(gridVis.map((i) => old[i])) : arr;
    gridVis.forEach((i, j) => { next[i] = a[j]; });
    return next;
  });
  const okBtn = (on, onOk, onEdit, okText = '✓ تمام', editOn = false) => (
    <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
      <button type="button" className={'chip' + (on ? ' on' : '')} aria-pressed={!!on} style={on ? { background: '#1F8A4C', color: '#fff' } : { background: '#fff' }} onClick={onOk}>{on ? '✓ موافق' : okText}</button>
      {onEdit && <button type="button" className={'chip' + (editOn ? ' on' : '')} aria-pressed={!!editOn} style={editOn ? undefined : { background: '#fff' }} onClick={onEdit}>✏️ غيّر</button>}
    </div>
  );

  return (
    <div className="wrap">
      <CameraNotice what="receive" id={`r:${shop.id}:${reg}:${profile.id}:${last?.shiftId || todayKey()}`} shopId={shop.id} shiftId={editShift?.id || null} ask={!editShift} />
      <div className="stack" style={{ gap: 4 }}>
        <div className="spread"><h1 className="title">{editShift ? 'تعديل الاستلام' : 'استلم الوردية'}{isSub ? ` · ${regName(shop, reg)}` : ''}</h1>{onCancel && <button type="button" className="btn soft sm" onClick={onCancel}>{editShift ? 'رجوع للعمليات' : 'اختار درج تاني'}</button>}</div>
        <span className="sub">
          {last ? <>الأرقام دي من تسليم {last.cashierName} الساعة {timeStr(last.at)}. لو تمام دوس «تمام، استلمت»، ولو في فرق عدّله وهيتسجل.</> : isSub ? 'اكتب اللي في درجك دلوقتي قبل فكة الأساسي (غالبًا صفر). الفكة اللي الأساسي هيديهالك هتظهرلك بعد ما تستلم وتأكدها.' : unknown ? 'عدّ الدرج والجانبي واكتب كل الأرقام بإيدك.' : 'دي أول وردية في المحل. عدّ الدرج واكتب الأرقام.'}
        </span>
      </div>
      {!editShift && offline && (
        <div className="alert small" role="status" style={{ background: '#FFF1D6', color: '#7A4B00', fontWeight: 700, lineHeight: 1.8 }}>
          {last ? <>📡 مش واصلين للسيرفر. دي أرقام آخر تسليم على الكمبيوتر ده: {last.cashierName} · {dateStr(last.at)} الساعة {timeStr(last.at)}. راجع الأرقام قبل ما تستلم.</>
            : '📡 مش واصلين للسيرفر، وآخر تسليم مش محفوظ على الكمبيوتر ده. عدّ واكتب الأرقام بإيدك، أو استنى النت يرجع.'}
        </div>
      )}
      {!editShift && newer && last && (
        <div className="alert small" role="status" style={{ background: '#E3F0FF', color: '#0B3A75', fontWeight: 700, lineHeight: 1.8 }}>
          🔄 وصل تسليم أحدث من {last.cashierName} الساعة {timeStr(last.at)}. الأرقام اتحدّثت، واللي كتبته بإيدك فضل زي ما هو. راجعه.
        </div>
      )}
      <section className="card tint-orange" style={{ gap: 12 }} data-tour="bills">
        <div className="spread">
          <h2 className="h2"><span className="dot" style={{ background: 'var(--orange)' }} />درج الكاشير</h2>
          <span className="big-num">{fmt(billsTotal(bills))}<small> ج</small></span>
        </div>
        <Bills bills={bills} setBills={setBills} orig={last ? prevBills : null} noSteppers />
        {carry && (changed > 0
          ? <span className="small" style={{ fontWeight: 700, color: '#8A5A00' }}>✏️ عدّلت {changed} فئة · هيروح فرق للمحاسب</span>
          : <div className="spread" style={{ gap: 8 }}><span className="small">الدرج زي ما {last.cashierName} سلّمه؟ لو في فرق عدّل الفئات.</span>{okBtn(oks.bills === 'ok', () => setOks((o) => ({ ...o, bills: o.bills === 'ok' ? undefined : 'ok' })))}</div>)}
      </section>
      {lockSide && (
        <section className="card" data-tour="side" style={{ gap: 10, background: '#EEFBD0' }}>
          <div className="spread"><h2 className="h2"><span className="dot" style={{ background: 'var(--lime)' }} />الدرج الجانبي</h2><span className="big-num">{fmt(num(side))}<small> ج</small></span></div>
          {editShift ? (
            <span className="small" style={{ lineHeight: 1.8 }}>{er.sideReport?.status === 'pending' ? `بلّغت إنك لقيته ${fmt(er.sideReport.found)} ج · مستني قرار المحاسب` : 'رقم الجانبي مابيتعدلش من هنا. لو فيه غلطة كلّم المحاسب.'}</span>
          ) : (
            <>
              <span className="small" style={{ lineHeight: 1.8 }}>{mayReport
                ? <>ده اللي {last.cashierName} سلّمه. عدّه قبل ما تبدأ. لو لقيته مختلف بلّغ المحاسب، والرقم هيفضل {fmt(prevSide)} ج لحد ما يقرر.</>
                : <>ده اللي {last.cashierName} سلّمه، ومابيتعدلش. عدّه معاه دلوقتي. لو مش مظبوط ارجعله قبل ما يمشي أو كلّم المحاسب.</>}</span>
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                <button type="button" className={'chip' + (!repOn && oks.side === 'ok' ? ' on' : '')} aria-pressed={!repOn && oks.side === 'ok'} style={!repOn && oks.side === 'ok' ? { background: '#1F8A4C', color: '#fff' } : { background: '#fff' }}
                  onClick={() => { setSideRep({ on: false, val: '' }); setOks((o) => ({ ...o, side: !repOn && o.side === 'ok' ? undefined : 'ok' })); }}>{!repOn && oks.side === 'ok' ? `✓ عدّيته ولقيته ${fmt(prevSide)} ج` : `عدّيته ولقيته ${fmt(prevSide)} ج`}</button>
                {mayReport && <button type="button" className={'chip' + (repOn ? ' on' : '')} aria-pressed={repOn} style={repOn ? undefined : { background: '#fff' }} onClick={() => { setSideRep((o) => ({ on: true, val: o?.val || '' })); setOks((o) => ({ ...o, side: undefined })); }}>لقيته مختلف</button>}
              </div>
              {repOn && (
                <label className="stack" style={{ gap: 4 }}>
                  <span className="small">لقيت فيه كام؟</span>
                  <input className="input" inputMode="decimal" aria-label="اللي لقيته في الجانبي" value={sideRep.val} onChange={(e) => setSideRep({ on: true, val: e.target.value })} style={{ maxWidth: 200 }} />
                  {reported && <span className="small" style={{ fontWeight: 700, color: '#8A5A00', lineHeight: 1.8 }}>{num(sideRep.val) < prevSide ? 'ناقص' : 'زيادة'} {fmt(Math.abs(num(sideRep.val) - prevSide))} ج · هيروح بلاغ للمحاسب، وتقدر تبدأ شغلك عادي</span>}
                </label>
              )}
            </>
          )}
        </section>
      )}
      {!shop.noSide && !lockSide && <SideBox value={side} setValue={setSide} hint={sideChanged && last ? `اتعدّل · كان ${fmt(prevSide)} ج` : 'المبلغ كله · من غير فئات'} />}
      {!shop.noSide && !lockSide && carry && !sideChanged && (
        <div className="spread" style={{ gap: 8, marginTop: -6 }}><span className="small">الجانبي {fmt(prevSide)} ج زي ما اتسلّم؟ لو مختلف اكتب الرقم الصح.</span>{okBtn(oks.side === 'ok', () => setOks((o) => ({ ...o, side: o.side === 'ok' ? undefined : 'ok' })))}</div>
      )}
      {carry && (walletKeys.length > 0 || groups.length > 0) && (
        <section className="card" style={{ gap: 12 }} data-tour="carry">
          <div className="stack" style={{ gap: 2 }}>
            <h2 className="h2"><span className="dot" style={{ background: 'var(--lime)' }} />المحافظ والمكن من تسليم {last.cashierName}</h2>
            <span className="tiny muted" style={{ lineHeight: 1.7 }}>بص على الرقم والصورة: لو زي اللي قدامك دوس «✓ تمام» من غير تصوير، ولو مختلف دوس «✏️ غيّر» واكتب الرقم وصوّره. اللي بيدوس «تمام» بيبقى مسؤول عن الرقم.</span>
          </div>
          <div className="assets-grid" style={{ '--cols': colsFor(walletKeys.length + groups.length) }}>
            {walletKeys.map((w) => {
              const lines = linesOf(w.key);
              const pp = prevParts[w.key];
              const st = wOk(w.key) ? 'ok' : oks[`w:${w.key}`] ? 'edit' : '';
              const shots = (lines ? lines.map((_, i) => hp.w[partKey(w.key, i)]) : [hp.w[w.key]]).filter(Boolean);
              const look = WALLET_LOOK[w.key] || WALLET_LOOK.insta;
              return (
                <div key={w.key} className="stack" style={{ gap: 8, borderRadius: 20, padding: 12, background: st === 'ok' ? '#EAF8E1' : look.soft, border: `2px solid ${st === 'ok' ? '#7BC74D' : 'transparent'}` }}>
                  <b style={{ color: look.ink }}>{w.label}</b>
                  <span className="small">{last.cashierName} سلّم <b>{fmt(prevWallets[w.key])} ج</b>{lines && pp ? <span className="tiny muted"> ({partsText(lines, pp)})</span> : null}{feeOf(w.key) ? <span className="tiny muted"> · بعد رسوم الاستعلام {fmt(prevWallets[w.key] - feeOf(w.key))}</span> : null}</span>
                  {shots.length ? <div style={{ display: 'flex', gap: 6 }}>{shots.map((h) => <div key={h.id} style={{ flex: 1, minWidth: 0 }}><ZoomImage src={h.src} alt={w.label} height={190} /></div>)}</div>
                    : <span className="tiny muted">مفيش صورة في التسليم</span>}
                  {okBtn(st === 'ok', () => approveW(w), () => editW(w), '✓ تمام', st === 'edit')}
                </div>
              );
            })}
            {groups.map((g) => {
              const st = mOk(g) ? 'ok' : oks[`m:${g.items[0]}`] ? 'edit' : '';
              const h = hp.m[g.items[0]];
              return (
                <div key={g.name} className="stack" style={{ gap: 8, borderRadius: 20, padding: 12, background: st === 'ok' ? '#EAF8E1' : '#FFF4C2', border: `2px solid ${st === 'ok' ? '#7BC74D' : 'transparent'}` }}>
                  <b>{g.name}</b>
                  <span className="small" style={{ lineHeight: 1.7 }}>{g.items.map((i) => <span key={i} style={{ display: 'block' }}>{machines[i].account}: <b>{fmt(num(prevMachines[i]))} ج</b></span>)}</span>
                  {h ? <ZoomImage src={h.src} alt={g.name} height={190} /> : <span className="tiny muted">مفيش صورة في التسليم</span>}
                  {okBtn(st === 'ok', () => approveG(g), () => editG(g), '✓ تمام', st === 'edit')}
                </div>
              );
            })}
          </div>
        </section>
      )}
      {(typedW.length > 0 || gridVis.length > 0) && (
        <section className="card" style={{ gap: 12 }} data-tour="assets">
          <div className="spread" style={{ gap: 10, alignItems: 'flex-start' }}>
          <div className="stack" style={{ gap: 2 }}>
            <h2 className="h2"><span className="dot" style={{ background: 'var(--violet)' }} />المحافظ والمكن</h2>
            <span className="tiny muted">{carry ? 'اللي دوست عليه «✏️ غيّر»: اكتب الرصيد اللي لقيته وصوّر الشاشة. الفرق هيروح للمحاسب.' : 'اكتب رصيد كل واحدة بإيدك وصوّر شاشتها. المحاسب هيراجع الصور.'}</span>
          </div>
          </div>
          <div className="assets-grid" style={{ '--cols': colsFor(carry ? typedW.length + typedG.length : shownCards) }}>
            {typedW.map((w) => {
              const lines = linesOf(w.key);
              const pp = prevParts[w.key];
              const fee = feeOf(w.key);
              const prevHint = last ? `${last.cashierName} سلّم ${fmt(prevWallets[w.key])}${lines && pp ? ` (${partsText(lines, pp)})` : ''}${fee ? ` · هتلاقيه ${fmt(prevWallets[w.key] - fee)} بعد رسوم الاستعلام` : ''}` : lines ? 'اكتب رصيد كل رقم لوحده' : 'الرصيد اللي في المحفظة دلوقتي';
              return (
                <WalletField key={w.key} k={w.key} label={w.label} value={wallets[w.key]} onChange={(v) => setWallets({ ...wallets, [w.key]: v })}
                  parts={lines ? lines.map((l, i) => ({ label: l, value: wallets[partKey(w.key, i)], onChange: (v) => setWallets((o) => ({ ...o, [partKey(w.key, i)]: v })), photo: shownWPhotos[partKey(w.key, i)], onPhoto: (src) => addWalletPhoto(partKey(w.key, i), src) })) : null}
                  hint={prevHint} warn={last && wDiff(w.key) ? `${lines ? 'المجموع ' : ''}مختلف عن اللي اتسلّم (${fmt(prevWallets[w.key])})` : null}
                  onPhoto={(src) => addWalletPhoto(w.key, src)} photo={shownWPhotos[w.key]} />
              );
            })}
            {gridVis.length > 0 && <MachineRows inline machines={gridVis.map((i) => machines[i])} values={gridVis.map((i) => mvals[i])} setValues={setVisValues}
              photos={Object.fromEntries(gridVis.map((i, j) => [j, shownPhotos[i]]))} onPhoto={(j, src) => addPhoto(gridVis[j], src)}
              prev={last ? gridVis.map((i) => prevMachines[i]) : null} prevName={last?.cashierName} />}
          </div>
          {rising.map((i) => {
            const m = machines[i];
            const up = Math.round((num(mvals[i]) - num(prevMachines[i])) * 100) / 100;
            const on = !!pre[i]?.on;
            return (
              <div key={i} className="stack" style={{ gap: 8, background: '#FFF6D6', borderRadius: 16, padding: 12 }}>
                <span className="small" style={{ fontWeight: 800, lineHeight: 1.7 }}>{m.machine}{m.account && m.account !== 'الرصيد' ? ` · ${m.account}` : ''} زايدة {fmt(up)} ج عن تسليم {last.cashierName}. ليه؟</span>
                <div className="chips">
                  <button type="button" className={'chip' + (on ? ' on' : '')} aria-pressed={on} onClick={() => setPre((o) => ({ ...o, [i]: { on: true, amt: o[i]?.amt || String(Math.round(up)) } }))}>🚚 المندوب شحنها آجل</button>
                  <button type="button" className={'chip' + (pre[i] && !on ? ' on' : '')} aria-pressed={!!pre[i] && !on} onClick={() => setPre((o) => ({ ...o, [i]: { on: false, amt: '' } }))}>مش عارف</button>
                </div>
                {on && (
                  <label className="stack" style={{ gap: 4 }}>
                    <span className="tiny muted">مبلغ الشحنة (هتتسجل «شحن آجل» دين للمندوب، والفرق الباقي بس يروح للمحاسب)</span>
                    <input className="input" inputMode="decimal" value={pre[i]?.amt || ''} onChange={(ev) => setPre((o) => ({ ...o, [i]: { on: true, amt: ev.target.value } }))} aria-label="مبلغ شحنة المندوب" style={{ maxWidth: 220 }} />
                  </label>
                )}
              </div>
            );
          })}
        </section>
      )}
      <div className="recv-done">
        {remote && remote.device && !sentToPhone && missingPhotos.length > 0 && !isDesktop() && <span className="badge info" style={{ whiteSpace: 'normal', textAlign: 'center' }}>📲 الأرقام جت من الكمبيوتر · فاضل الصور بس</span>}
        {isDesktop() && shop.phoneShift && !SANDBOX.on && (gridVis.length > 0 || typedW.length > 0) && (
          sentToPhone ? (
            <div className="phone-hand">
              <span className="ph-ic">📲</span>
              <span className="stack" style={{ gap: 2 }}>
                <strong>اتحفظ · كمّل من الموبايل</strong>
                <span className="small">افتح التطبيق على الموبايل بنفس الحساب، هتلاقي الأرقام متكتبة. صوّر الشاشات ودوس «تمام، استلمت» من هناك.</span>
              </span>
            </div>
          ) : (
            <button type="button" className="btn soft full" style={{ maxWidth: 520 }} onClick={sendToPhone} data-tour="to-phone">📲 احفظ وكمّل الصور من الموبايل</button>
          )
        )}
        {missing.length > 0 && (
          <span className="badge warn" style={{ whiteSpace: 'normal', textAlign: 'center', lineHeight: 1.7, padding: '8px 14px' }}>
            فاضل: {missing.slice(0, 4).join(' · ')}{missing.length > 4 ? ` و${missing.length - 4} كمان` : ''}
          </span>
        )}
        <button type="button" className="btn full" style={{ height: 66, fontSize: 20 }} data-tour="done" onClick={confirm} disabled={busy || missing.length > 0}>
          <span className="ic"><Icon d="check" size={18} stroke={3} /></span>{busy ? 'لحظة…' : editShift ? 'حفظ التعديل' : 'تمام، استلمت'}
        </button>
        <span className="small muted" style={{ textAlign: 'center' }}>
          {changed || sideChanged || mChanged || wChanged ? `عدّلت ${changed + (sideChanged ? 1 : 0) + mChanged + wChanged} رقم · هيتسجل فرق في الاستلام ويروح طلب للمحاسب يعدّل تسليم اللي قبلك` : last ? `كل الأرقام زي ما ${last.cashierName} سلّمها` : ''}
        </span>
      </div>
    </div>
  );
}
