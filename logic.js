/* منطق النظام: بدون أي اتصال أو واجهة، حتى يسهل اختباره */
(function (root) {
  const KINDS = {
    post:   { name: 'نشر بوست', carry: 'each' },
    reel:   { name: 'نشر ريلز', carry: 'each' },
    ads:    { name: 'متابعة الإعلانات', carry: 'latest' },
    reply:  { name: 'الرد على الرسائل', carry: 'latest' },
    shoot:  { name: 'تصوير الريلز', carry: 'each' },
    custom: { name: 'مهمة أخرى', carry: 'each' },
  };
  const LOOKBACK = 30;   // كم يومًا للخلف نبحث عن المهام المتأخرة
  const KEEP = 120;      // كم يومًا نحتفظ بالسجل داخل الملف

  const pad = n => String(n).padStart(2, '0');
  const iso = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const parse = s => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d, 12); };
  const addDays = (s, n) => { const d = parse(s); d.setDate(d.getDate() + n); return iso(d); };
  const dow = s => parse(s).getDay();

  const empty = () => ({ v: 1, clients: [], rules: {}, once: {}, log: {}, money: {}, debt: {} });
  const clone = o => JSON.parse(JSON.stringify(o));
  const findClient = (st, id) => st.clients.find(c => c.id === id);

  /* كل تعديل هو عملية صغيرة، فيمكن إعادة تطبيقها فوق نسخة أحدث من جهاز آخر */
  function apply(st, op) {
    switch (op.t) {
      case 'mark': {
        const day = st.log[op.d] || (st.log[op.d] = {});
        if (op.s) day[op.r] = op.s; else delete day[op.r];
        if (!Object.keys(day).length) delete st.log[op.d];
        break;
      }
      case 'rule': {
        const r = st.rules[op.r] || (st.rules[op.r] = { c: op.c, kind: op.kind, h: [] });
        if (op.title) r.title = op.title;
        // نحفظ تاريخ التغيير، فلا تظهر أيام قديمة كأنها متأخرة
        r.h = r.h.filter(x => x.from < op.from);
        const e = { from: op.from };
        if (op.md) e.md = op.md; else e.days = [...(op.days || [])].sort();
        r.h.push(e);
        break;
      }
      case 'ruleDel': delete st.rules[op.r]; break;
      case 'ruleSet': st.rules[op.r] = clone(op.rule); break;      // للتراجع عن الحذف
      case 'client': {
        let c = findClient(st, op.id);
        if (!c && !op.patch.name) break;          // تعديل قديم من جهاز آخر على زبون حُذف نهائيًا
        if (!c) { c = { id: op.id, name: '', group: '', country: '', notes: '', active: true }; st.clients.push(c); }
        Object.assign(c, op.patch);
        break;
      }
      case 'clientDel': {                        // حذف نهائي: الزبون وكل ما يخصه
        const rules = Object.keys(st.rules).filter(r => st.rules[r].c === op.id), own = [...rules, ...Object.keys(st.once).filter(o => st.once[o].c === op.id)];
        for (const box of [st.notes || {}, st.what || {}]) for (const [d, x] of Object.entries(box)) { for (const r of own) delete x[r]; if (!Object.keys(x).length) delete box[d]; }
        const gone = findClient(st, op.id), came = gone && newMonth(st, gone);
        if (came) { const x = st.comm || (st.comm = {}); (x.old || (x.old = [])).push(came); }      // الشهر فقط، حتى لا تنخفض عمولة المسوّق بسبب الحذف
        st.clients = st.clients.filter(c => c.id !== op.id);
        for (const r of rules) delete st.rules[r];
        for (const [d, day] of Object.entries(st.log)) { for (const r of rules) delete day[r]; if (!Object.keys(day).length) delete st.log[d]; }
        for (const [o, x] of Object.entries(st.once)) if (x.c === op.id) delete st.once[o];
        for (const box of [st.money, st.prep]) for (const [k, x] of Object.entries(box || {})) { delete x[op.id]; if (!Object.keys(x).length) delete box[k]; }
        if (st.debt) delete st.debt[op.id];
        break;
      }
      /* أنواع يضيفها المستخدم: st.kinds = { المعرّف: الاسم }.
         مهامها من نوع custom وعنوانها اسم النوع، ومعرّفها «الزبون.النوع»، فتفهمها النسخ القديمة من الصفحة أيضًا */
      case 'kind':
        (st.kinds || (st.kinds = {}))[op.id] = op.name;
        for (const [r, x] of Object.entries(st.rules)) if (r.endsWith('.' + op.id)) x.title = op.name;
        break;
      case 'kindDel':
        if (st.kinds) delete st.kinds[op.id];
        for (const r of Object.keys(st.rules)) if (r.endsWith('.' + op.id)) delete st.rules[r];
        break;
      /* جلب الزبائن: st.leads = { المعرّف: البيانات + الحالة s }. الإضافة لا تغيّر رقمًا موجودًا، فلا تضيع حالته */
      case 'lead': { const all = st.leads || (st.leads = {}); if (!all[op.id]) all[op.id] = { ...op.lead, s: 'new' }; break; }
      case 'leadSet': { const x = (st.leads || {})[op.id]; if (x) Object.assign(x, op.patch); break; }
      case 'leadKey': if (!st.leadKey) st.leadKey = op.key; break;      // أول مفتاح هو المعتمد على كل الأجهزة
      case 'once': st.once[op.id] = { c: op.c, kind: op.kind || 'custom', title: op.title, date: op.date }; break;
      case 'onceMark': {
        const o = st.once[op.id];
        if (o) { if (op.s) { o.s = op.s; o.on = op.on; } else { delete o.s; delete o.on; } }
        break;
      }
      case 'money': {
        const m = (st.money || (st.money = {}))[op.m] || (st.money[op.m] = {}), x = m[op.c] || (m[op.c] = {});
        for (const [k, v] of Object.entries(op.patch)) if (v === null || v === false) delete x[k]; else x[k] = v;
        if (!Object.keys(x).length) delete m[op.c];
        if (!Object.keys(m).length) delete st.money[op.m];
        break;
      }
      case 'debt': {                             // حركة واحدة على دين الزبون، و e الفارغة تحذفها
        const x = (st.debt || (st.debt = {}))[op.c] || (st.debt[op.c] = { e: {} });
        if (op.e) x.e[op.id] = op.e; else delete x.e[op.id];
        break;
      }
      case 'debtCur': ((st.debt || (st.debt = {}))[op.c] || (st.debt[op.c] = { e: {} })).cur = op.cur; break;
      /* عمولة المسوّق. كل تغيير يسري من شهره وما بعده، فلا تتغير الشهور السابقة */
      case 'by': {                               // من جلب الزبون: self = المسوّق، mine = رقم من صاحب العمل، وفارغ = بلا عمولة
        const c = findClient(st, op.id);
        if (!c) break;
        c.by = (c.by || []).filter(x => x.m < op.m);
        if (op.k || c.by.length) c.by.push({ m: op.m, k: op.k || null });
        if (!c.by.length) delete c.by;
        break;
      }
      case 'commPlan': {
        const x = st.comm || (st.comm = {}), all = x.plan || (x.plan = {}), v = { ...commPlan(st, op.m), ...op.patch };
        for (const m of Object.keys(all)) if (m >= op.m) delete all[m];
        all[op.m] = v;
        break;
      }
      case 'commPaid': { const x = st.comm || (st.comm = {}), all = x.paid || (x.paid = {}); if (op.v) all[op.m] = op.v; else delete all[op.m]; break; }
      case 'onceDel': delete st.once[op.id]; break;
      case 'note': {                             // ملاحظة على مهمة في يومها، وتبقى معها إذا تأخرت
        const all = st.notes || (st.notes = {}), d = all[op.d] || (all[op.d] = {});
        if (op.n) d[op.r] = op.n; else delete d[op.r];
        if (!Object.keys(d).length) delete all[op.d];
        break;
      }
      case 'what': {                             // المطلوب بالتحديد في مهمة يوم معيّن
        const all = st.what || (st.what = {}), d = all[op.d] || (all[op.d] = {});
        if (op.n) d[op.r] = op.n; else delete d[op.r];
        if (!Object.keys(d).length) delete all[op.d];
        break;
      }
      case 'prep': {                             // فكرة منشور يوم معيّن، وهل أُرسلت للمصمم
        const d = (st.prep || (st.prep = {}))[op.d] || (st.prep[op.d] = {});
        Object.assign(d[op.c] || (d[op.c] = {}), op.patch);
        break;
      }
    }
    return st;
  }

  /* توحيد الكتابة للبحث: الهمزات والتاء المربوطة والتشكيل */
  const norm = x => String(x || '').toLowerCase().replace(/[\u064B-\u0652\u0640]/g, '').replace(/[أإآ]/g, 'ا').replace(/ة/g, 'ه').replace(/ى/g, 'ي').replace(/\s+/g, ' ').trim();

  /* علامة ثابتة لكل زبون: رقم (منه اللون والشكل) وحرفان من أكثر كلمة تميّز اسمه.
     تُعطى مرة واحدة وتُحفظ مع بياناته، فلا تتغير بعدها */
  const NEW = 'زبون جديد', TITLES = new Set(['دكتور', 'دكتوره', 'استاذ', 'مهندس', 'شركه', 'مؤسسه', 'مركز', 'محل', 'محلات', 'مصنع']);
  const unmarked = c => c.no === undefined || (!c.tag && c.name && c.name !== NEW);
  function mark(st) {
    if (!st.clients.some(unmarked)) return st;
    const words = n => norm(n).split(/[^\p{L}\p{N}]+/u).filter(w => w.length > 1).map(w => (w.length > 3 ? w.replace(/^(ال|لل)/, '') : w));
    const count = {};
    for (const c of st.clients) for (const w of new Set(words(c.name))) count[w] = (count[w] || 0) + 1;
    const nos = new Set(st.clients.map(c => c.no)), tags = new Set(st.clients.map(c => c.tag));
    for (const c of st.clients) {
      if (c.no === undefined) { let n = 0; while (nos.has(n)) n++; c.no = n; nos.add(n); }
      if (!c.tag && c.name && c.name !== NEW) {
        const ws = words(c.name).map((w, i) => [w, i]).sort((a, b) => TITLES.has(a[0]) - TITLES.has(b[0]) || count[a[0]] - count[b[0]] || a[1] - b[1]).map(x => x[0]);
        const options = ws.flatMap(w => [...w.slice(1)].map(x => w[0] + x));
        c.tag = (options.find(t => !tags.has(t)) || options[0] || c.name.slice(0, 2)).toUpperCase();
        tags.add(c.tag);
      }
    }
    return st;
  }

  /* أنواع أُلغيت من النظام: تُحذف مهامها أينما وُجدت */
  function clean(st) {
    for (const [r, x] of Object.entries(st.rules)) if (!KINDS[x.kind]) delete st.rules[r];
    for (const [id, o] of Object.entries(st.once)) if (o.kind && !KINDS[o.kind]) delete st.once[id];
    return mark(st);
  }

  function prune(st, today) {
    const lim = addDays(today, -KEEP);
    for (const d of Object.keys(st.log)) if (d < lim) delete st.log[d];
    for (const box of [st.prep || {}, st.notes || {}, st.what || {}]) for (const d of Object.keys(box)) if (d < lim) delete box[d];
    for (const [id, o] of Object.entries(st.once)) if (o.on && o.on < lim) delete st.once[id];
    for (const [id, x] of Object.entries(st.leads || {})) if (x.s !== 'yes' && x.date < lim) delete st.leads[id];
    return st;
  }

  const planAt = (rule, date) => {
    let cur = null;
    for (const x of rule.h) if (x.from <= date) cur = x;
    return cur;
  };
  // آخر خطة مسجلة، حتى لو كانت تبدأ لاحقًا
  const lastPlan = rule => (rule && rule.h.length ? rule.h[rule.h.length - 1] : null);
  const hasPlan = p => !!p && (!!p.md || (p.days || []).length > 0);

  function occurs(st, rule, date) {
    if (rule.c) { const c = findClient(st, rule.c); if (!c || !c.active || (c.since && date < c.since)) return false; }
    const p = planAt(rule, date);
    if (!p) return false;
    if (p.md) {
      const d = parse(date), last = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();
      return d.getDate() === Math.min(p.md, last);
    }
    return p.days.includes(dow(date));
  }

  function nextDate(st, rule, from) {
    for (let i = 0; i <= 62; i++) { const d = addDays(from, i); if (occurs(st, rule, d)) return d; }
    return null;
  }

  const typeOf = (st, rid) => { const k = rid.slice(rid.lastIndexOf('.') + 1); return (st.kinds || {})[k] ? k : null; };
  const title = r => r.title || KINDS[r.kind].name;
  const statusOf = (st, date, rid) => (st.log[date] || {})[rid] || null;

  function dayTasks(st, date) {
    const out = [];
    for (const [rid, r] of Object.entries(st.rules))
      if (occurs(st, r, date)) out.push({ id: rid, c: r.c, kind: r.kind, title: title(r), date, s: statusOf(st, date, rid) });
    return out;
  }

  function overdue(st, today) {
    const out = [];
    for (const [rid, r] of Object.entries(st.rules)) {
      const latest = KINDS[r.kind].carry === 'latest' || !!typeOf(st, rid);
      if (latest && occurs(st, r, today)) continue;          // موعد اليوم يغني عن القديم
      for (let i = 1; i <= LOOKBACK; i++) {
        const d = addDays(today, -i);
        if (!occurs(st, r, d)) continue;
        const p = planAt(r, d);
        if (!p.md && p.days.length >= 6) continue;           // المهام اليومية لا تتراكم
        if (!statusOf(st, d, rid)) out.push({ id: rid, c: r.c, kind: r.kind, title: title(r), date: d, s: null });
        if (latest) break;
      }
    }
    return out.concat(onceTasks(st).filter(t => !t.s && t.date < today)).sort((a, b) => a.date.localeCompare(b.date));
  }

  const onceTasks = st => Object.entries(st.once)
    .filter(([, o]) => !o.c || (findClient(st, o.c) || {}).active)
    .map(([id, o]) => ({ id, once: true, c: o.c, kind: o.kind || 'custom', title: o.title, date: o.date, s: o.s || null, on: o.on }));

  /* مهام يوم معيّن، دون ما أُلغي لذلك اليوم. في يوم اليوم تبقى المهمة المؤرخة المنجزة ظاهرة في يوم إنجازها */
  const tasksFor = (st, date) =>
    dayTasks(st, date).concat(onceTasks(st).filter(t => (t.s ? t.on === date : t.date === date))).filter(t => t.s !== 's');

  /* المطلوب في مهمة: للمنشورات هو نفسه فكرة قائمة المصمم، حتى لا تُكتب مرتين */
  const isPost = rid => rid.endsWith('.post');
  const whatOf = (st, date, rid) => (isPost(rid) ? (((st.prep || {})[date] || {})[rid.slice(0, -5)] || {}).idea : ((st.what || {})[date] || {})[rid]) || '';
  const whatOp = (date, rid, n) => (isPost(rid) ? { t: 'prep', d: date, c: rid.slice(0, -5), patch: { idea: n } } : { t: 'what', d: date, r: rid, n });
  /* أقرب موعد لكل يوم من أيام النوع. ما أُنجز أو حُذف اليوم ينتقل إلى الأسبوع التالي */
  function nextDays(st, rid, today) {
    const r = st.rules[rid], p = lastPlan(r), out = [];
    if (!hasPlan(p)) return out;
    for (let i = 0; i <= (p.md ? 62 : 45) && out.length < (p.md ? 1 : p.days.length); i++) {
      const d = addDays(today, i);
      if (occurs(st, r, d) && !statusOf(st, d, rid) && !out.some(x => dow(x) === dow(d))) out.push(d);
    }
    return out;
  }

  /* التجهيز للمصمم: عطلة المستخدم السبت، وعطلة المصمم الجمعة.
     يوم الإرسال هو آخر يوم قبل النشر يداوم فيه المستخدم، ويبقى بعده (أو فيه) يوم عمل للمصمم */
  const MY_OFF = 6, DESIGNER_OFF = 5;
  function sendDay(date) {
    let designer = false;
    for (let i = 1; ; i++) {
      const d = addDays(date, -i);
      if (dow(d) !== DESIGNER_OFF) designer = true;
      if (designer && dow(d) !== MY_OFF) return d;
    }
  }
  /* منشورات الأيام القادمة التي حان إرسالها. ما لم يُرسل في يومه يبقى ظاهرًا حتى يوم النشر */
  function prepFor(st, today) {
    if (dow(today) === MY_OFF) return [];
    const out = [];
    for (let i = 1; i <= 3; i++) {
      const date = addDays(today, i), seen = new Set();
      if (sendDay(date) > today) continue;
      for (const t of tasksFor(st, date)) {
        if (t.kind !== 'post' || !t.c || t.s || seen.has(t.c)) continue;
        seen.add(t.c);
        const x = ((st.prep || {})[date] || {})[t.c] || {};
        if (sendDay(date) < today && x.sent) continue;
        out.push({ c: t.c, date, idea: x.idea || '', sent: !!x.sent });
      }
    }
    return out;
  }

  /* الأرقام الجديدة تصل من الأحد إلى الخميس، الساعة 10 صباحًا */
  const leadsNote = (day, hour) => (day > 4 ? 'لا توجد أرقام جديدة اليوم. تصلك الأرقام من الأحد إلى الخميس، الساعة 10 صباحًا.'
    : hour < 10 ? 'تصل أرقام اليوم الساعة 10 صباحًا.' : 'لم تصل أرقام اليوم بعد.');
  /* قد ينشر المكان رقمين: «07… / 07…» */
  const phones = t => { const a = String(t || '').split('/').map(x => x.trim()); return a.every(x => /^[+\d][\d\s()-]{5,}$/.test(x)) ? a : []; };
  /* رقم جديد وصل من البحث اليومي: كل خانة نص محدود الطول، والروابط https فقط */
  function leadOf(x) {
    if (!x || typeof x !== 'object') return null;
    const text = (k, n) => (typeof x[k] === 'string' ? x[k].trim().slice(0, n) : ''), url = k => (/^https:\/\/[^\s"'<>]+$/.test(text(k, 500)) ? text(k, 500) : '');
    const o = { id: text('id', 60), date: text('date', 10), name: text('name', 120), field: text('field', 80), area: text('area', 80), phone: text('phone', 40), wa: text('wa', 15),
      source: url('source'), ad: url('ad'), seen: text('seen', 600), why: text('why', 600), warn: text('warn', 300), msg: text('msg', 1500), follow: text('follow', 1500) };
    const ok = /^[a-z0-9-]+$/.test(o.id) && /^\d{4}-\d{2}-\d{2}$/.test(o.date) && o.name && phones(o.phone).length && /^(\d{9,15})?$/.test(o.wa) && o.source;
    return ok ? o : null;
  }

  /* نتيجة مكالمة: date موعد، later تواصل لاحقًا، none لم يرد، no غير مهتم */
  const DAYNAMES = ['الأحد', 'الاثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت'];
  function callText(x) {
    if (x.r === 'none') return 'لم يرد';
    if (x.r === 'no') return 'غير مهتم';
    const d = parse(x.d), h = x.h && x.h.split(':').map(Number);
    return `${x.r === 'date' ? 'موعد يوم' : 'طلب التواصل يوم'} ${DAYNAMES[d.getDay()]} ${d.getDate()}/${d.getMonth() + 1}${h ? ` الساعة ${h[0] % 12 || 12}:${pad(h[1])} ${h[0] < 12 ? 'صباحًا' : 'مساءً'}` : ''}`;
  }

  /* رابط مشروع ChatGPT: فارغ = ''، وأي موقع آخر = null حتى لا يُفتح رابط غريب بالغلط */
  function gptLink(text) {
    const t = String(text || '').trim();
    if (!t) return '';
    try {
      const u = new URL(/^[a-z]+:/i.test(t) ? t : 'https://' + t);
      return u.protocol === 'https:' && /^(www\.)?(chatgpt\.com|chat\.openai\.com)$/.test(u.host) ? u.href : null;
    } catch (e) { return null; }
  }

  /* ---------- الحسابات ---------- */
  const CUR = { JOD: 'دينار', USD: 'دولار', ILS: 'شيكل' };
  const addMonth = (m, n) => { const [y, k] = m.split('-').map(Number), d = new Date(y, k - 1 + n, 1, 12); return iso(d).slice(0, 7); };
  // يقبل الأرقام العربية والفواصل. فارغ = null، وغير مفهوم = NaN
  function num(text) {
    let t = String(text).replace(/[٠-٩]/g, c => c.charCodeAt(0) - 0x660).replace(/[۰-۹]/g, c => c.charCodeAt(0) - 0x6f0).replace(/٫/g, '.').replace(/[\s٬]/g, '');
    if (!t) return null;
    if (/^\d{1,3}(,\d{3})+(\.\d+)?$/.test(t)) t = t.replace(/,/g, '');
    return /^\d+(\.\d+)?$/.test(t) ? Math.round(+t * 100) / 100 : NaN;
  }
  /* الأجر والعملات تستمر من آخر شهر سُجّلت فيه، أما الاستلام فلكل شهر وحده */
  function moneyOf(st, m, c) {
    const all = st.money || {}, own = (all[m] || {})[c] || {}, out = { fc: 'JOD' };
    for (const k of Object.keys(all).sort()) if (k <= m && all[k][c]) for (const f of ['fee', 'fc']) if (all[k][c][f] !== undefined) out[f] = all[k][c][f];
    return { ...out, paid: !!own.paid };
  }
  /* c.due = يوم الاستحقاق من كل شهر (1 إلى 31، وفي الشهر الأقصر آخر يوم فيه). true إذا حلّ ولم يُستلم الأجر */
  function feeDue(st, m, c, today) {
    const x = moneyOf(st, m, c.id), [y, k] = m.split('-').map(Number);
    return !!(c.due && x.fee && !x.paid && `${m}-${pad(Math.min(c.due, new Date(y, k, 0).getDate()))}` <= today);
  }
  /* الدين: مال أعطاه الزبون لإعلاناته ولم يُصرف بعد. رصيد مستمر لا يرتبط بالشهر.
     k = 'in' يغيّر الكلي (وقد يكون سالبًا عند التصحيح)، و 'out' مبلغ طلبه فيسبوك وينقص منه.
     p = دُفع. ما لم يُدفع بعد (due) يبقى ظاهرًا في خانته */
  function debtOf(st, c) {
    const x = (st.debt || {})[c] || { e: {} };
    const list = Object.entries(x.e).map(([id, e]) => ({ id, ...e })).sort((a, b) => b.d.localeCompare(a.d) || b.id.localeCompare(a.id));
    const open = list.filter(e => e.k === 'out' && !e.p);
    return { cur: x.cur || 'JOD', list, open, due: Math.round(open.reduce((n, e) => n + e.a, 0) * 100) / 100, left: Math.round(list.reduce((n, e) => n + (e.k === 'out' ? -e.a : e.a), 0) * 100) / 100 };
  }
  /* ---------- عمولة المسوّق ----------
     self و mine: النسبة من الأجر. idle: أشهر بلا زبون جديد، وبعدها يبقى له keep% من العمولة.
     need: زبائن جدد يدفعون في الشهر نفسه ليأخذ bonus. الصفر يوقف القاعدة */
  const PLAN = { self: 15, mine: 10, idle: 3, keep: 50, need: 3, bonus: 30 };
  const cents = n => Math.round(n * 100 + 1e-6) / 100;
  const lastOf = (keys, m) => keys.filter(k => k <= m).sort().pop();
  function commPlan(st, m) { const all = (st.comm || {}).plan || {}, k = lastOf(Object.keys(all), m); return { ...PLAN, ...(k ? all[k] : {}) }; }
  const byAt = (c, m) => { let k = null; for (const x of c.by || []) if (x.m <= m) k = x.k; return k; };
  /* أول شهر دفع فيه الزبون وهو محسوب للمسوّق */
  function newMonth(st, c) {
    return c.by ? Object.keys(st.money || {}).sort().find(m => { const x = byAt(c, m) && moneyOf(st, m, c.id); return x && x.paid && x.fee; }) || null : null;
  }
  function commOf(st, m) {
    const plan = commPlan(st, m), came = [...((st.comm || {}).old || []), ...st.clients.map(c => newMonth(st, c)).filter(Boolean)];
    const last = lastOf(came, m) || null, lowFrom = last && plan.idle ? addMonth(last, plan.idle + 1) : null, low = !!lowFrom && m >= lowFrom;
    const news = came.filter(x => x === m).length, bonus = plan.need && news >= plan.need ? plan.bonus : 0;
    const rows = [], total = {}, add = (cur, v) => { if (v) total[cur] = cents((total[cur] || 0) + v); };
    for (const c of st.clients) {
      const k = byAt(c, m), x = moneyOf(st, m, c.id);
      if (!k || !(c.active || x.paid)) continue;
      const rate = plan[k] * (low ? plan.keep / 100 : 1), sum = x.paid && x.fee ? cents(x.fee * plan[k] * (low ? plan.keep : 100) / 10000) : 0;
      rows.push({ c, k, rate: cents(rate), fee: x.fee, fc: x.fc, paid: x.paid, sum }); add(x.fc, sum);
    }
    add('JOD', bonus);
    const paid = ((st.comm || {}).paid || {})[m] || {}, left = {};
    for (const [cur, v] of Object.entries(total)) { const n = cents(v - (paid[cur] || 0)); if (n > 0) left[cur] = n; }
    return { plan, rows, last, lowFrom, low, news, bonus, total, paid, left };
  }
  /* ما بقي له من الشهور السابقة، مثل زبون دفع متأخرًا بعد أن حاسبته */
  const commOwed = (st, m) => Object.keys(st.money || {}).filter(k => k < m).sort().map(k => ({ m: k, left: commOf(st, k).left })).filter(x => Object.keys(x.left).length);

  /* الزبون المحذوف (gone = تاريخ الحذف) يبقى في حسابات الشهور السابقة، وفي شهر حذفه إذا استلمنا أجره، فلا ينقص دخل قُبض فعلًا */
  const moneyClients = (st, m) => st.clients.filter(c => (c.gone
    ? moneyOf(st, m, c.id).fee && (m < c.gone.slice(0, 7) || (m === c.gone.slice(0, 7) && moneyOf(st, m, c.id).paid))
    : c.active || ((st.money || {})[m] || {})[c.id] || debtOf(st, c.id).left));
  function moneySum(st, m) {
    const t = {}, add = (cur, k, v) => { if (v) { const x = t[cur] || (t[cur] = { fee: 0, paid: 0, debt: 0, due: 0 }); x[k] = Math.round((x[k] + v) * 100) / 100; } };
    for (const c of moneyClients(st, m)) {
      const x = moneyOf(st, m, c.id);
      add(x.fc, 'fee', x.fee); if (x.paid) add(x.fc, 'paid', x.fee);
      if (c.gone) continue;
      const b = debtOf(st, c.id); add(b.cur, 'debt', b.left); add(b.cur, 'due', b.due);
    }
    return t;
  }

  const api = { CUR, addMonth, num, moneyOf, feeDue, debtOf, moneyClients, moneySum, KINDS, iso, parse, addDays, dow, empty, clone, apply, clean, norm, unmarked, prune, planAt, lastPlan, hasPlan, occurs, nextDate, dayTasks, tasksFor, onceTasks, overdue, title, typeOf, findClient, gptLink, sendDay, prepFor, leadOf, phones, callText, whatOf, whatOp, nextDays, leadsNote, commPlan, commOf, commOwed, byAt };
  if (typeof module !== 'undefined') module.exports = api; else root.L = api;
})(typeof window !== 'undefined' ? window : globalThis);
