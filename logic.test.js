const test = require('node:test'), assert = require('node:assert');
const L = require('./logic.js');
const base = () => {
  const s = L.empty();
  L.apply(s, { t: 'client', id: 'a', patch: { name: 'أ' } });
  L.apply(s, { t: 'rule', r: 'a.post', c: 'a', kind: 'post', days: [0, 2, 4], from: '2026-12-20' });
  return s;
};
const W = '2026-12-23'; // أربعاء
test('أيام النشر', () => {
  const s = base();
  assert.deepEqual(['2026-12-20', '2026-12-21', '2026-12-22', W, '2026-12-24'].map(d => L.dayTasks(s, d).length), [1, 0, 1, 0, 1]);
});
test('المتأخر يبقى حتى يُنجز أو يُتخطى', () => {
  const s = base();
  assert.deepEqual(L.overdue(s, W).map(t => t.date), ['2026-12-20', '2026-12-22']);
  L.apply(s, { t: 'mark', d: '2026-12-20', r: 'a.post', s: 'd' });
  L.apply(s, { t: 'mark', d: '2026-12-22', r: 'a.post', s: 's' });
  assert.equal(L.overdue(s, W).length, 0);
  L.apply(s, { t: 'mark', d: '2026-12-22', r: 'a.post', s: null });
  assert.equal(L.overdue(s, W).length, 1);
});
test('تغيير الأيام لا يصنع متأخرات وهمية ولا يخفي الحقيقية', () => {
  const s = base();
  L.apply(s, { t: 'rule', r: 'a.post', c: 'a', kind: 'post', days: [1, 3], from: W });
  assert.deepEqual(L.overdue(s, W).map(t => t.date), ['2026-12-20', '2026-12-22']);
  assert.equal(L.dayTasks(s, W).length, 1);
});
test('المتابعة الأسبوعية: الأحدث فقط، واليومية لا تتراكم', () => {
  const s = base();
  L.apply(s, { t: 'rule', r: 'a.ads', c: 'a', kind: 'ads', days: [1], from: '2026-12-01' });
  L.apply(s, { t: 'rule', r: 'a.reply', c: 'a', kind: 'reply', days: [0, 1, 2, 3, 4, 5, 6], from: '2026-12-01' });
  assert.deepEqual(L.overdue(s, W).filter(t => t.kind === 'ads').map(t => t.date), ['2026-12-21']);
  assert.equal(L.overdue(s, W).filter(t => t.kind === 'reply').length, 0);
  assert.equal(L.overdue(s, '2026-12-28').filter(t => t.kind === 'ads').length, 0);
});
test('شهري: يوم 31 في شهر قصير', () => {
  const s = base();
  L.apply(s, { t: 'rule', r: 'a.shoot', c: 'a', kind: 'shoot', md: 31, from: '2027-01-01' });
  assert.equal(L.occurs(s, s.rules['a.shoot'], '2027-02-28'), true);
  assert.equal(L.occurs(s, s.rules['a.shoot'], '2027-01-30'), false);
});
test('مهمة بتاريخ، وزبون موقوف', () => {
  const s = base();
  L.apply(s, { t: 'once', id: 'o1', c: 'a', title: 'اتصال', date: '2026-12-22' });
  assert.ok(L.overdue(s, W).some(t => t.id === 'o1'));
  L.apply(s, { t: 'onceMark', id: 'o1', s: 'd', on: W });
  assert.ok(L.tasksFor(s, W).some(t => t.id === 'o1' && t.s === 'd'));
  L.apply(s, { t: 'client', id: 'a', patch: { active: false } });
  assert.equal(L.overdue(s, W).length, 0);
});
test('الحذف من السجل القديم فقط', () => {
  const s = base();
  L.apply(s, { t: 'mark', d: '2026-01-01', r: 'a.post', s: 'd' });
  L.apply(s, { t: 'mark', d: W, r: 'a.post', s: 'd' });
  assert.deepEqual(Object.keys(L.prune(s, W).log), [W]);
});
test('حذف نهائي وتراجع، وحذف يوم واحد، وأنواع ملغاة', () => {
  const s = base(), rule = L.clone(s.rules['a.post']);
  L.apply(s, { t: 'ruleDel', r: 'a.post' });
  assert.equal(L.overdue(s, W).length, 0);
  L.apply(s, { t: 'ruleSet', r: 'a.post', rule });
  assert.equal(L.overdue(s, W).length, 2);
  L.apply(s, { t: 'mark', d: '2026-12-24', r: 'a.post', s: 's' });
  assert.deepEqual([L.tasksFor(s, '2026-12-24').length, L.tasksFor(s, '2026-12-27').length], [0, 1]);
  s.rules['a.shots'] = { c: 'a', kind: 'shots', h: [{ from: '2026-12-01', days: [4] }] };
  L.clean(s);
  assert.deepEqual(Object.keys(s.rules), ['a.post']);
});
test('الحسابات: الأجر يستمر، والمجموع لكل عملة', () => {
  const s = base();
  L.apply(s, { t: 'client', id: 'b', patch: { name: 'ب' } });
  const m = (mo, c, patch) => L.apply(s, { t: 'money', m: mo, c, patch });
  m('2026-12', 'a', { fee: 150, paid: true });
  m('2026-12', 'b', { fee: 100 });
  assert.deepEqual(L.moneySum(s, '2026-12'), { JOD: { fee: 250, paid: 150, debt: 0, due: 0 } });
  assert.deepEqual(L.moneyOf(s, '2027-01', 'a'), { fc: 'JOD', fee: 150, paid: false });
  assert.equal(L.moneyOf(s, '2026-11', 'a').fee, undefined);
  m('2027-01', 'a', { fee: 0 });
  assert.equal(L.moneyOf(s, '2027-02', 'a').fee, 0);
  m('2027-01', 'a', { fee: null });
  assert.equal(s.money['2027-01'], undefined);
  assert.deepEqual(['١٥٠٫٥', '1,500', '12.345', '', 'abc', '-5', '1,5'].map(L.num), [150.5, 1500, 12.35, null, NaN, NaN, NaN]);
  assert.equal(L.addMonth('2026-12', 1), '2027-01');
});
test('الدين: رصيد مستمر، والدفعات تنقص منه', () => {
  const s = base(), e = (id, d, k, a) => L.apply(s, { t: 'debt', c: 'a', id, e: a === undefined ? null : { d, k, a } });
  e('1', '2026-12-01', 'in', 100); e('2', '2026-12-05', 'out', 30); e('3', '2027-01-05', 'out', 20.5);
  assert.equal(L.debtOf(s, 'a').left, 49.5);
  assert.deepEqual(L.debtOf(s, 'a').list.map(x => x.id), ['3', '2', '1']);
  assert.equal(L.debtOf(s, 'a').due, 50.5);
  e('2'); assert.equal(L.debtOf(s, 'a').left, 79.5);
  L.apply(s, { t: 'debtCur', c: 'a', cur: 'USD' });
  assert.deepEqual(L.moneySum(s, '2027-03'), { USD: { fee: 0, paid: 0, debt: 79.5, due: 20.5 } });
  L.apply(s, { t: 'client', id: 'a', patch: { active: false } });
  assert.equal(L.moneyClients(s, '2027-03').length, 1);
});
test('علامة كل زبون ثابتة وفريدة، والجديد يأخذ علامة وحده', () => {
  const s = L.empty(), add = (id, name) => L.apply(s, { t: 'client', id, patch: { name } });
  for (let i = 0; i < 30; i++) add('c' + i, `شركة ${'ابتثجحخدذرزسشصضطظعغفقكلمنهوي'[i % 28]}${'نمك'[i % 3]}ور ${i}`);
  L.clean(s);
  const before = s.clients.map(c => [c.no, c.tag]);
  assert.equal(new Set(before.map(String)).size, 30);
  assert.equal(new Set(s.clients.map(c => c.no)).size, 30);
  add('n1', 'زبون جديد'); L.clean(s);
  assert.deepEqual([s.clients[30].no, s.clients[30].tag], [30, undefined]);
  add('n1', 'شركة الياسمين'); L.clean(s);
  assert.equal(s.clients[30].tag, 'يا');
  assert.deepEqual(s.clients.slice(0, 30).map(c => [c.no, c.tag]), before);
  add('c0', 'اسم آخر'); L.clean(s);
  assert.deepEqual([s.clients[0].no, s.clients[0].tag], before[0]);
  assert.equal(L.norm('  الأُمّ  الحانة '), 'الام الحانه');
});
test('حذف زبون واسترجاعه', () => {
  const s = base(), c = patch => L.apply(s, { t: 'client', id: 'a', patch });
  L.apply(s, { t: 'money', m: '2026-11', c: 'a', patch: { fee: 100, paid: true } });
  L.apply(s, { t: 'debt', c: 'a', id: '1', e: { d: W, k: 'in', a: 40 } });
  c({ gone: W, active: false });
  assert.equal(L.tasksFor(s, '2026-12-24').length + L.overdue(s, W).length, 0);
  assert.deepEqual([L.moneySum(s, '2026-12'), L.moneySum(s, '2026-11').JOD.fee], [{}, 100]);
  assert.equal(L.moneySum(s, '2026-11').JOD.debt, 0);
  c({ gone: null, active: true, since: '2026-12-29' });          // رجع بعد أسبوع: لا متأخرات عن فترة الغياب
  assert.equal(L.overdue(s, '2026-12-30').length, 1);
  assert.equal(L.moneySum(s, '2026-12').JOD.debt, 40);
});
test('رابط ChatGPT', () => {
  assert.equal(L.gptLink(' chatgpt.com/g/g-p-1/project '), 'https://chatgpt.com/g/g-p-1/project');
  assert.equal(L.gptLink('  '), '');
  for (const x of ['javascript:alert(1)', 'http://chatgpt.com/', 'https://chatgpt.com.evil.io/', 'https://a@evil.io/chatgpt.com', 'كلام عادي']) assert.equal(L.gptLink(x), null, x);
});
test('أجر قُبض يبقى في شهر حذف الزبون', () => {
  const s = base();
  L.apply(s, { t: 'money', m: '2026-12', c: 'a', patch: { fee: 100, paid: true } });
  L.apply(s, { t: 'client', id: 'a', patch: { gone: W, active: false } });
  assert.equal(L.moneySum(s, '2026-12').JOD.paid, 100);
  assert.deepEqual(L.moneySum(s, '2027-01'), {});
});
test('التجهيز للمصمم يراعي عطلة السبت وعطلة المصمم الجمعة', () => {
  // الأحد 27 إلى السبت 2 كانون الثاني
  const want = { '2026-12-27': '2026-12-25', '2026-12-28': '2026-12-27', '2026-12-29': '2026-12-28', '2026-12-30': '2026-12-29', '2026-12-31': '2026-12-30', '2027-01-01': '2026-12-31', '2027-01-02': '2026-12-31' };
  for (const [post, send] of Object.entries(want)) assert.equal(L.sendDay(post), send, post);
  const s = L.empty();
  L.apply(s, { t: 'client', id: 'a', patch: { name: 'أ' } });
  L.apply(s, { t: 'rule', r: 'a.post', c: 'a', kind: 'post', days: [0, 2, 4], from: '2026-12-01' });
  const days = d => L.prepFor(s, d).map(x => x.date);
  assert.deepEqual(days('2026-12-23'), ['2026-12-24']);   // الأربعاء للخميس
  assert.deepEqual(days('2026-12-24'), []);
  assert.deepEqual(days('2026-12-25'), ['2026-12-27']);   // الجمعة للأحد
  assert.deepEqual(days('2026-12-26'), []);               // السبت عطلة
  assert.deepEqual(days('2026-12-28'), ['2026-12-29']);
  L.apply(s, { t: 'prep', d: '2026-12-24', c: 'a', patch: { idea: 'فكرة' } });
  L.apply(s, { t: 'prep', d: '2026-12-24', c: 'a', patch: { sent: true } });
  assert.deepEqual(L.prepFor(s, '2026-12-23')[0], { c: 'a', date: '2026-12-24', idea: 'فكرة', sent: true });
  L.apply(s, { t: 'mark', d: '2026-12-24', r: 'a.post', s: 's' });
  assert.deepEqual(days('2026-12-23'), []);
});
test('الحذف النهائي لا يترك أثرًا ولا يمس غيره', () => {
  const s = L.empty(), add = id => {
    L.apply(s, { t: 'client', id, patch: { name: 'زبون ' + id } });
    L.apply(s, { t: 'rule', r: id + '.post', c: id, kind: 'post', days: [3], from: '2026-12-01' });
    L.apply(s, { t: 'mark', d: W, r: id + '.post', s: 'd' });
    L.apply(s, { t: 'once', id: 'o' + id, c: id, title: 'مهمة', date: W });
    L.apply(s, { t: 'money', m: '2026-12', c: id, patch: { fee: 10 } });
    L.apply(s, { t: 'debt', c: id, id: 'd' + id, e: { d: W, k: 'in', a: 5 } });
    L.apply(s, { t: 'prep', d: '2026-12-24', c: id, patch: { idea: 'فكرة' } });
    L.apply(s, { t: 'note', d: W, r: id + '.post', n: 'التصميم جاهز' });
    L.apply(s, { t: 'note', d: W, r: 'o' + id, n: 'ملاحظة' });
    L.apply(s, { t: 'what', d: W, r: id + '.ads', n: 'إعلان' });
    L.apply(s, { t: 'rule', r: id + '.ads', c: id, kind: 'ads', days: [0], from: W });
  };
  add('qb'); const only = L.clone(s); add('qa');
  L.apply(s, { t: 'clientDel', id: 'qa' });
  assert.deepEqual(s, only);
  L.apply(s, { t: 'client', id: 'qa', patch: { active: true } });   // تعديل متأخر من جهاز آخر لا يعيده
  assert.deepEqual(s, only);
});
test('نوع شغل يضيفه المستخدم', () => {
  const s = L.empty();
  for (const id of ['a', 'b']) L.apply(s, { t: 'client', id, patch: { name: id } });
  L.apply(s, { t: 'kind', id: 'kig', name: 'متابعة الانستقرام' });
  for (const id of ['a', 'b']) L.apply(s, { t: 'rule', r: id + '.kig', c: id, kind: 'custom', title: 'متابعة الانستقرام', days: [1, 3], from: '2026-12-01' });
  L.clean(s);
  assert.deepEqual(L.tasksFor(s, W).map(t => t.title), ['متابعة الانستقرام', 'متابعة الانستقرام']);
  assert.equal(L.overdue(s, '2026-12-24').length, 2);              // آخر موعد فائت فقط لكل زبون
  L.apply(s, { t: 'kind', id: 'kig', name: 'انستقرام' });
  assert.equal(L.tasksFor(s, W)[0].title, 'انستقرام');
  L.apply(s, { t: 'kindDel', id: 'kig' });
  assert.deepEqual([s.rules, s.kinds], [{}, {}]);
});
test('جلب الزبائن: التحقق والحالة', () => {
  const x = { id: 'x-1', date: W, name: 'عيادة', phone: '+962 7 9000 0000', wa: '962790000000', source: 'https://example.com/p' };
  assert.equal(L.leadOf(x).name, 'عيادة');
  for (const bad of [{ id: 'X"' }, { phone: 'اتصل' }, { source: 'javascript:alert(1)' }, { wa: '12a' }, { name: '' }, { date: 'اليوم' }]) assert.equal(L.leadOf({ ...x, ...bad }), null, JSON.stringify(bad));
  assert.equal(L.leadOf({ ...x, ad: 'http://x.com' }).ad, '');
  assert.deepEqual(L.phones('0787780000 / 0791740000'), ['0787780000', '0791740000']);
  const s = L.empty(), add = { t: 'lead', id: 'x-1', lead: L.leadOf(x) };
  L.apply(s, add); L.apply(s, { t: 'leadSet', id: 'x-1', patch: { s: 'sent' } }); L.apply(s, add);
  assert.equal(s.leads['x-1'].s, 'sent');
  L.apply(s, { t: 'leadKey', key: 1 }); L.apply(s, { t: 'leadKey', key: 2 });
  assert.equal(s.leadKey, 1);
});
test('موعد وصول الأرقام', () => {
  for (const d of [5, 6]) assert.match(L.leadsNote(d, 12), /من الأحد إلى الخميس/);
  for (const d of [0, 1, 2, 3, 4]) { assert.match(L.leadsNote(d, 9), /الساعة 10/); assert.match(L.leadsNote(d, 10), /لم تصل/); }
});
test('ملاحظة المهمة', () => {
  const s = L.empty();
  L.apply(s, { t: 'note', d: W, r: 'a.post', n: 'عند المصمم' });
  assert.equal(s.notes[W]['a.post'], 'عند المصمم');
  L.apply(s, { t: 'note', d: W, r: 'a.post', n: '' });
  assert.deepEqual(s.notes, {});
});
test('يوم الاستحقاق', () => {
  const s = L.empty(), due = (m, d) => L.feeDue(s, m, s.clients[0], d);
  L.apply(s, { t: 'client', id: 'a', patch: { name: 'أ', due: 31 } });
  assert.equal(due('2026-12', '2026-12-31'), false);              // بلا أجر
  L.apply(s, { t: 'money', m: '2026-12', c: 'a', patch: { fee: 100 } });
  assert.deepEqual([due('2026-12', '2026-12-30'), due('2026-12', '2026-12-31'), due('2027-02', '2027-02-27'), due('2027-02', '2027-02-28')], [false, true, false, true]);
  L.apply(s, { t: 'money', m: '2026-12', c: 'a', patch: { paid: true } });
  assert.equal(due('2026-12', '2026-12-31'), false);
});
test('المطلوب في كل يوم', () => {
  const s = L.empty();
  L.apply(s, { t: 'client', id: 'a', patch: { name: 'أ' } });
  for (const k of ['ads', 'post']) L.apply(s, { t: 'rule', r: 'a.' + k, c: 'a', kind: k, days: [0, 3], from: '2026-12-01' });
  assert.deepEqual(L.nextDays(s, 'a.ads', W), [W, '2026-12-27']);
  L.apply(s, { t: 'mark', d: W, r: 'a.ads', s: 'd' });
  assert.deepEqual(L.nextDays(s, 'a.ads', W), ['2026-12-27', '2026-12-30']);
  L.apply(s, L.whatOp('2026-12-27', 'a.ads', 'إعلان رسائل'));
  assert.deepEqual([L.whatOf(s, '2026-12-27', 'a.ads'), L.whatOf(s, '2027-01-03', 'a.ads')], ['إعلان رسائل', '']);
  L.apply(s, L.whatOp('2026-12-27', 'a.post', 'عرض'));            // يظهر في قائمة المصمم
  assert.equal(L.prepFor(s, '2026-12-25')[0].idea, 'عرض');
  L.apply(s, { t: 'rule', r: 'a.shoot', c: 'a', kind: 'shoot', md: 1, from: '2026-12-01' });
  assert.deepEqual(L.nextDays(s, 'a.shoot', W), ['2027-01-01']);
});
test('عمولة المسوّق', () => {
  const s = L.empty(), pay = (m, c, fee, fc) => L.apply(s, { t: 'money', m, c, patch: { fee, paid: true, ...(fc ? { fc } : {}) } });
  for (const id of ['a', 'b', 'c', 'd', 'old']) L.apply(s, { t: 'client', id, patch: { name: id } });
  pay('2026-12', 'a', 200); pay('2027-01', 'old', 250);
  assert.deepEqual(L.commOf(s, '2027-01').total, {});                        // لا عمولة على أحد تلقائيًا
  L.apply(s, { t: 'by', id: 'a', m: '2027-01', k: 'self' });
  L.apply(s, { t: 'by', id: 'b', m: '2027-01', k: 'mine' });
  assert.deepEqual(L.commOf(s, '2026-12').total, {});                        // قبل شهر التسجيل
  assert.deepEqual(L.commOf(s, '2027-01').total, {});                        // لم يدفع بعد
  pay('2027-01', 'a', 175); pay('2027-01', 'b', 150);
  let x = L.commOf(s, '2027-01');
  assert.deepEqual([x.total, x.news, x.bonus, x.low], [{ JOD: 41.25 }, 2, 0, false]);
  pay('2027-04', 'a', 175); pay('2027-05', 'a', 175); pay('2027-05', 'b', 150);
  assert.deepEqual(L.commOf(s, '2027-04').total, { JOD: 26.25 });            // ثلاثة أشهر بلا زبون جديد
  x = L.commOf(s, '2027-05');
  assert.deepEqual([x.low, x.total, x.lowFrom], [true, { JOD: 20.63 }, '2027-05']);      // 13.13 + 7.5
  L.apply(s, { t: 'by', id: 'c', m: '2027-05', k: 'self' }); pay('2027-05', 'c', 100, 'USD');
  assert.deepEqual(L.commOf(s, '2027-05').total, { JOD: 41.25, USD: 15 });   // زبون جديد يرجعها كاملة من الشهر نفسه
  L.apply(s, { t: 'commPaid', m: '2027-01', v: { JOD: 41.25 } });
  assert.deepEqual(L.commOwed(s, '2027-02'), []);
  L.apply(s, { t: 'by', id: 'd', m: '2027-01', k: 'mine' }); pay('2027-01', 'd', 200);
  x = L.commOf(s, '2027-01');
  assert.deepEqual([x.bonus, x.total, x.left], [30, { JOD: 91.25 }, { JOD: 50 }]);
  assert.equal(L.commOwed(s, '2027-02')[0].left.JOD, 50);
  L.apply(s, { t: 'commPlan', m: '2027-05', patch: { self: 20 } });          // لا يغيّر ما قبله
  assert.deepEqual([L.commOf(s, '2027-01').total.JOD, L.commOf(s, '2027-05').total.USD, L.commPlan(s, '2027-08').self, L.commPlan(s, '2027-08').mine], [91.25, 20, 20, 10]);
  L.apply(s, { t: 'by', id: 'a', m: '2027-05', k: null });                   // إيقاف العمولة يترك الشهور السابقة
  assert.deepEqual([L.commOf(s, '2027-04').rows.length, L.commOf(s, '2027-05').rows.some(r => r.c.id === 'a')], [3, false]);
  L.apply(s, { t: 'clientDel', id: 'c' });
  assert.equal(L.commOf(s, '2027-05').low, false);
  L.apply(s, { t: 'by', id: 'd', m: '2027-01', k: null });
  assert.equal(L.findClient(s, 'd').by, undefined);
});
test('نص نتيجة المكالمة', () => {
  assert.equal(L.callText({ r: 'date', d: '2027-01-03', h: '16:05' }), 'موعد يوم الأحد 3/1 الساعة 4:05 مساءً');
  assert.equal(L.callText({ r: 'later', d: '2027-01-04', h: null }), 'طلب التواصل يوم الاثنين 4/1');
  assert.equal(L.callText({ r: 'none' }), 'لم يرد');
});
