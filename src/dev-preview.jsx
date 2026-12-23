import { createRoot } from 'react-dom/client';
import './index.css';
import { ToastProvider, ZoomImage, PhotoView } from './ui.jsx';
import { Topbar, MoreMenu } from './cashier/parts.jsx';
import Dash from './cashier/Dash.jsx';
import Receive from './cashier/Receive.jsx';
import Handover from './cashier/Handover.jsx';
import Statements from './staff/Statements.jsx';
import Login from './staff/StaffLogin.jsx';
import EntryModal from './cashier/EntryModal.jsx';
import { computeShift, shopForRegister } from './lib';
import { SendModal } from './cashier/Transfers.jsx';
import { ShiftDetail } from './staff/Review.jsx';
import { ShiftPopup } from './staff/Reports.jsx';
import { ShareShiftButton } from './shareShift.jsx';
import { ShopPicker, BranchChooser } from './staff/StaffApp.jsx';
import { AttentionBar } from './cashier/Attention.jsx';
import { NetStrip, Intro } from './theme.jsx';
import { captureDocument } from './DocCamera.jsx';
import ShiftChat from './ShiftChat.jsx';
import { TourHost } from './Tour.jsx';
import { NotifyBell, feed } from './notify.jsx';
import { openSandbox, useSandbox, SandboxApp } from './sandbox.jsx';
import { openViewer, useViewer, ViewerApp } from './viewer.jsx';
import { sandboxStart, sandboxNow } from './fs.js';
window.__feed = feed;

const shop = { id: 's1', name: 'مخبوزات لوفان', posUrl: 'https://x', wallets: ['insta', 'vf'], walletModes: { insta: 'shop', vf: 'owner' }, calcOn: true, machineList: [{ id: 'f', name: 'فوري', active: true, hasSubs: true, accounts: ['الحساب الرئيسي', 'كاش أوت'], svcPct: 2, ratePct: 2, rateOn: 'customer' }, { id: 'm', name: 'ممكن', active: true, svcPct: 8, accounts: [] }, { id: 'g', name: 'ماجيك', active: true, svcPct: 8, accounts: [] }], machines: [{ machine: 'فوري', account: 'الحساب الرئيسي', ratePct: 2 }, { machine: 'فوري', account: 'كاش أوت', svcPct: 2 }, { machine: 'فيزا', account: 'الرصيد', ratePct: 2, rateFrom: 'cashier' }, { machine: 'ماجيك', account: 'الرصيد' }],
  lastHandover: { cashierName: 'محمود سعيد', at: new Date().toISOString(), bills: { 200: 2, 100: 3, 50: 4, 20: 5, 10: 6, 5: 4, 1: 20 }, side: 5000, wallets: { insta: 300, vf: 0 }, machines: [{ machine: 'فوري', account: 'الحساب الرئيسي', value: 3250 }] },
  customExpenseTypes: [{ id: 'a', label: 'سحب المالك', q: 'مين سحب؟', subs: ['أ. سامح', 'أ. هشام'] }, { id: 'b', label: 'باقي لعميل', q: '', subs: [], needNote: true }], hiddenExpenseTypes: ['wage'],
  shopExpenses: ['مياه', 'كهربا'], incomeReasons: ['سداد آجل'], staff: ['أحمد'], suppliers: ['مطاحن النيل'] };
const pub = { name: 'مخبوزات لوفان', logo: './levain-logo.png' };
const profile = { id: 'u1', name: 'شوقي محمد', color: '#A07CFF' };
const shift = { id: 'sh1', status: 'open', cashierName: 'شوقي محمد', openedAtLocal: new Date(Date.now() - 4 * 3600e3).toISOString(), receive: { drawerTotal: 1500, side: 5000, wallets: { insta: 300, vf: 0 }, machines: [{ machine: 'فوري', account: 'الحساب الرئيسي', value: 3250 }, { machine: 'فوري', account: 'كاش أوت', value: 0 }, { machine: 'فيزا', account: 'الرصيد', value: 0, ratePct: 2, rateFrom: 'cashier' }], prevCashier: 'محمود سعيد' },
  handover: { drawerTotal: 2400, side: 2500, machines: [{ machine: 'فوري', account: 'الحساب الرئيسي', value: 2900 }, { machine: 'فوري', account: 'كاش أوت', value: 0 }, { machine: 'فيزا', account: 'الرصيد', value: 700 }] } };
const entries = [
  { id: 'e1', type: 'expense', src: 'side', amount: 2500, kindLabel: 'مورد', sub: 'مطاحن النيل', kind: 'supplier', invoice: 'invoice', createdAtLocal: new Date().toISOString() },
  { id: 'e2', type: 'transfer', wallet: 'vf', src: 'vf', amount: 240, createdAtLocal: new Date().toISOString() },
  { id: 'e3', type: 'liquidate', src: 'insta', to: 'out:owner', amount: 300, fromLabel: 'انستاباي', toLabel: 'صاحب المحل', createdAtLocal: new Date().toISOString() },
];
const v = new URLSearchParams(location.search).get('v') || 'dash';
// ?two=1: فودافون كاش تبع المحل برقمين
if (new URLSearchParams(location.search).get('two')) { shop.walletModes = { insta: 'shop', vf: 'shop' }; shop.vfLines = ['رقم المحل 0100', 'رقم المحل 0106']; shop.lastHandover.walletsTyped = { insta: 300, vf: 500 }; shop.lastHandover.walletsTypedParts = { vf: [300, 200] }; shift.receive.wallets.vf = 500; shift.receive.walletParts = { vf: [300, 200] }; shift.receive.walletModes = { insta: 'shop', vf: 'shop' }; }
const steps = [{ title: 'الاستلام', n: 1, state: 'done', go: () => {} }, { title: 'العمليات', n: 2, state: 'on' }, { title: 'التسليم', n: 3, state: '', go: () => {} }];
shop.registers = [{ id: 'r1', kind: 'delivery', name: 'درج الدليفري', active: true, hasSide: false, ops: false, wallets: [], machineIds: [] }, { id: 'r2', kind: 'sub', name: 'كاشير 2', active: true, hasSide: true, ops: true, wallets: ['insta'], machineIds: [] }];
shop.openShift = { id: 'sh1', cashierUid: 'u1', cashierName: 'شوقي محمد', openedAt: new Date().toISOString() };
shop.openShifts = { r1: { id: 'sh2', cashierUid: 'u2', cashierName: 'كريم الدليفري', openedAt: new Date().toISOString() } };
const dshop = shopForRegister(shop, 'r1');
const dshift = { ...shift, id: 'sh2', register: 'r1', registerName: 'درج الدليفري', receive: { drawerTotal: 300, side: 0, wallets: {}, machines: [] }, handover: null };
const inc = [{ id: 't1', fromName: 'كريم الدليفري', fromRegName: 'درج الدليفري', kind: 'handover', amount: 1850, createdAtLocal: new Date().toISOString() }];
document.documentElement.dataset.theme = new URLSearchParams(location.search).get('theme') || 'mdq';
let body;
if (v === 'sandbox' || v === 'sandbox2') {
  openSandbox({ shop: { ...shop, openShift: null, openShifts: {}, lastHandover: { ...shop.lastHandover, shiftId: 'old1', walletsTyped: shop.lastHandover.walletsTyped || { insta: 300 } } }, pub, start: v === 'sandbox2' ? 'middle' : 'receive', staff: { id: 'acc', name: 'المحاسب', role: 'accountant' } });
  const S = () => { const sb = useSandbox(); return sb ? <SandboxApp key={sb.key} sbx={sb} /> : <div className="wrap">اتقفلت</div>; };
  body = <S />;
} else if (v === 'viewer') {
  // «👁 شاشة الكاشير» على بيانات في الذاكرة
  const { id: sid, ...sd } = shift; const vshop = { ...shop, openShifts: {} }; delete vshop.id;
  const ed = Object.fromEntries(entries.map((e, i) => { const { id, ...d } = e; return [`shifts/sh1/entries/${id}`, { ...d, createdAt: sandboxNow(Date.now() - i * 60000) }]; }));
  sandboxStart({ 'shops/s1': vshop, 'shopsPublic/s1': pub, [`shifts/${sid}`]: { ...sd, shopId: 's1', cashierUid: 'u1', status: 'open', handover: null }, ...ed });
  openViewer({ ...shift, shopId: 's1', cashierUid: 'u1', status: 'open' }, { id: 'adm', name: 'إدارة مدقق', role: 'admin' });
  const S = () => { const x = useViewer(); return x ? <ViewerApp key={x.key} v={x} /> : <div className="wrap">اتقفلت</div>; };
  body = <S />;
} else if (v === 'login') body = <Login />;
else if (v === 'bell') body = <div style={{ padding: 40, display: 'flex', justifyContent: 'flex-end' }}><NotifyBell uid="t1" onOpen={() => {}} alarmable /></div>;
else if (v === 'ddash') body = <Dash shop={dshop} shift={dshift} entries={[{ id: 'x1', type: 'xfer_in', src: 'drawer', amount: 300, fromName: 'شوقي محمد (الكاشير الأساسي)', createdAtLocal: new Date().toISOString() }]} profile={{ ...profile, name: 'كريم الدليفري' }} onHandover={() => {}} onReceive={() => {}} />;
else if (v === 'dhand') body = <Handover shop={dshop} shift={dshift} entries={[]} profile={profile} onBack={() => {}} onDone={() => {}} />;
else if (v === 'send') body = <SendModal shop={shopForRegister(shop, 'main')} shift={shift} profile={profile} balances={{ side: 5000 }} onClose={() => {}} />;
else if (v === 'expense') body = <EntryModal type="expense" shop={shop} shift={shift} profile={profile} balances={{ side: 5000 }} onClose={() => {}} />;
else if (v === 'receive') body = <Receive shop={shop} profile={profile} onStarted={() => {}} />;
else if (v === 'handover') body = <Handover shop={shop} shift={{ ...shift, handover: null }} entries={entries} profile={profile} onBack={() => {}} onDone={() => {}} />;
else if (v === 'review') body = <div className="wrap"><ShiftDetail shift={{ ...shift, status: 'submitted', shopId: 's1', handover: { ...(shift.handover || {}), keepDrawer: 'stay', drawerTotal: 2400, bills: { 200: 10, 100: 4 }, walletsTyped: { insta: 100 }, walletModes: { insta: 'shop', vf: 'owner' } } }} shop={shop} profile={{ ...profile, role: 'accountant' }} canReview /></div>;
else if (v === 'reclosed') body = <div className="wrap"><ShiftDetail shift={{ ...shift, status: 'closed', diff: -2641.26, shopId: 's1', cashierName: 'ايمن' }} shop={shop} profile={{ ...profile, role: 'accountant', name: 'المحاسب' }} canReview={false} /></div>;
else if (v === 'staffhead') body = <><header className="topbar staff"><div className="topbar-in"><div style={{ display: 'flex', alignItems: 'center', gap: 14 }}><img className="logo-mdq" src="./modaqqeq-logo.png" alt="" /><ShopPicker shops={[{ id: 'a', name: 'ماركت عمو مصطفي فرعي' }, { id: 'b', name: 'ماركت عمو مصطفي' }]} value={null} onChange={() => {}} /></div><nav className="tabs" style={{ boxShadow: 'none', background: 'var(--bg)' }}><button type="button" className="on">التقارير</button><button type="button">العجز والزيادة</button></nav><div style={{ display: 'flex', alignItems: 'center', gap: 12 }}><span className="who"><span className="avatar" style={{ width: 46, height: 46, borderRadius: 99, background: '#A07CFF', display: 'inline-block' }} /><span className="stack"><strong>عمو مصطفي</strong><span className="tiny muted">أونر</span></span></span><span className="tb-wide"><button className="icon-btn">L</button><button className="icon-btn">P</button></span><button className="icon-btn">B</button><span className="tb-wide"><button className="icon-btn">S</button></span><button className="icon-btn">?</button><span className="tb-wide"><button className="icon-btn">X</button></span><MoreMenu items={[{ label: 'تسجيل خروج', el: <button className="icon-btn">X</button> }]} /></div></div></header><BranchChooser shops={[{ id: 'a', name: 'ماركت عمو مصطفي فرعي' }, { id: 'b', name: 'ماركت عمو مصطفي' }]} onPick={() => {}} /></>;
else if (v === 'picker') body = <header className="topbar"><div className="topbar-in"><div style={{ display: 'flex', alignItems: 'center', gap: 14 }}><img className="logo-mdq" src="./modaqqeq-logo.png" alt="" /><ShopPicker shops={[{ id: 'a', name: 'فرع مايو', openShift: { cashierName: 'ابراهيم' } }, { id: 'b', name: 'الدواجن' }]} value={location.hash ? 'a' : null} onChange={() => {}} onNew={() => {}} /></div><nav className="tabs"><button className="on">الإعداد</button></nav><span /></div></header>;
else if (v === 'branch') body = <BranchChooser shops={[{ id: 'a', name: 'فرع مايو', openShift: { cashierName: 'ابراهيم' } }, { id: 'b', name: 'الدواجن' }]} onPick={() => {}} onNew={() => {}} />;
else if (v === 'attn') body = <><AttentionBar list={[{ id: 'x', status: 'reopened', openedAtLocal: new Date().toISOString(), reopenNote: 'سجّل مصروف المواصلات' }, { id: 'y', status: 'submitted', cashierUnread: true, openedAtLocal: new Date().toISOString(), lastMsg: { text: 'التحويل 67 صورته مش واضحة' } }]} onOpen={() => {}} /><div className="wrap"><section className="card"><ShiftChat shift={{ id: 'sh1' }} profile={profile} side="staff" /></section></div></>;
else if (v === 'intro') body = <Intro onDone={() => {}} />;
else if (v === 'cam') body = <div className="wrap"><button id="go" className="btn" onClick={async () => { const d = await captureDocument({ title: 'تجربة', kind: new URLSearchParams(location.search).get('kind') || 'paper' }); window.__shot = d; const i = document.createElement('img'); i.id = 'res'; i.src = d || ''; i.style.maxWidth = '300px'; document.body.appendChild(i); }}>صوّر</button></div>;
else if (v === 'zoom') body = <div className="wrap"><div style={{ width: 320 }}><ZoomImage src="./modaqqeq-logo.png" height={340} /></div><PhotoView src={location.hash ? './modaqqeq-logo.png' : null} onClose={() => {}} /></div>;
else if (v === 'pop' || v === 'share') {
  const cs = { ...shift, no: 100012, day: '2026-12-01', status: 'closed', diff: -35.56, shopId: 's1', submittedAt: new Date().toISOString(), handover: { ...(shift.handover || {}), drawerTotal: 2400, bills: { 200: 10, 100: 4 }, walletsTyped: { insta: 100 } }, receive: { ...shift.receive, bills: { 200: 5, 100: 5, 50: 2 } } };
  body = v === 'pop'
    ? <div className="wrap"><ShiftPopup shift={cs} shop={shop} shopName={shop.name} profile={{ ...profile, role: 'admin', name: 'إدارة مدقق' }} onClose={() => {}} prev={() => {}} next={null} onDelete={() => {}} /></div>
    : <div className="wrap"><ShareShiftButton shift={cs} shop={shop} profile={{ ...profile, name: 'إسلام' }} className="btn" /></div>;
}
else if (v === 'statements') body = <div className="wrap"><Statements c={computeShift(shift, entries, shop, 4000)} shift={shift} shop={shop} /></div>;
else body = <Dash shop={shop} shift={shift} entries={entries} incoming={v === 'inc' ? inc : []} deleted={[{ id: 'd1', type: 'expense', kind: 'delivery', kindLabel: 'قبض دليفري', sub: 'أحمد', src: 'drawer', amount: 50, deleted: true, deletedByName: 'شوقي محمد', deleteReason: 'اتسجلت مرتين', createdAtLocal: new Date().toISOString(), deletedAtLocal: Date.now() }]} profile={profile} onHandover={() => {}} onReceive={() => {}} />;
createRoot(document.getElementById("root")).render(<ToastProvider><TourHost />{v !== 'login' && <NetStrip />}{v !== 'login' && <Topbar shopPub={pub} profile={profile} steps={steps} onLogout={() => {}} posUrl={shop.posUrl} onPin={() => {}} onPhoto={() => {}} onTheme={() => {}} />}{body}</ToastProvider>);
