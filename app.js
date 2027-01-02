/* الواجهة والمزامنة. البيانات في مستودع خاص، ولا يوجد أي اسم زبون في هذا الكود */
(() => {
  const DAYS = ['أحد', 'اثنين', 'ثلاثاء', 'أربعاء', 'خميس', 'جمعة', 'سبت'];
  const DAYS_FULL = ['الأحد', 'الاثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت'];
  const PRESETS = [['أحد، ثلاثاء، خميس', [0, 2, 4]], ['كل يوم', [0, 1, 2, 3, 4, 5, 6]], ['مسح الأيام', []]];
  const SETUP = ['post', 'reel', 'ads', 'reply'];         // الأنواع الأساسية، ويضيف المستخدم غيرها

  const $ = s => document.querySelector(s);
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
  const store = {
    get(k, d) { try { const v = localStorage.getItem('crm.' + k); return v == null ? d : JSON.parse(v); } catch { return d; } },
    set(k, v) { localStorage.setItem('crm.' + k, JSON.stringify(v)); },
  };
  const today = () => L.iso(new Date());
  const uid = p => p + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  const fmt = d => `${DAYS_FULL[L.dow(d)]} ${L.parse(d).getDate()}/${L.parse(d).getMonth() + 1}`;

  /* ---------- الحالة ---------- */
  const SB = (window.CRM_CONFIG || {}).url ? window.CRM_CONFIG : null;   // دخول بالبريد وكلمة المرور
  let ses = store.get('ses', null);              // جلسة Supabase
  let cfg = store.get('cfg', null);              // مفتاح GitHub
  const linked = () => (SB ? !!ses : !!cfg);
  let base = store.get('base', null);           // آخر نسخة من GitHub
  let pending = store.get('pending', []);       // تعديلات لم تُرفع بعد
  let st = view();
  const ui = { tab: 'today', by: 'kind', client: null, kind: 'post', picked: new Set(), q: '', mq: '', tq: '', group: '', confirm: '', add: null, links: false, comm: false, kf: null, open: new Set() };
  const newAdd = c => ({ name: c ? L.findClient(st, c).name : '', text: '', when: 'today', days: new Set(), date: L.addDays(today(), 1), back: ui.tab });
  function view() { return L.clean(pending.reduce(L.apply, L.clone(base || L.empty()))); }

  function doOps(...ops) {
    pending.push(...ops); store.set('pending', pending);
    ops.forEach(o => L.apply(st, o)); L.clean(st);
    render(); schedule(1800);
  }

  /* ---------- المزامنة ---------- */
  let timer = null, busy = false, sync = { s: 'idle', at: null, err: '' };
  const enc = s => { const b = new TextEncoder().encode(s); let o = ''; for (let i = 0; i < b.length; i += 8192) o += String.fromCharCode(...b.subarray(i, i + 8192)); return btoa(o); };
  const dec = s => new TextDecoder().decode(Uint8Array.from(atob(s.replace(/\s/g, '')), c => c.charCodeAt(0)));

  async function gh(path, opt = {}, c = cfg) {
    let r;
    try {
      r = await fetch(`https://api.github.com/repos/${encodeURIComponent(c.owner)}/${encodeURIComponent(c.repo)}${path}`, {
        ...opt, cache: 'no-store',
        headers: { Accept: 'application/vnd.github+json', Authorization: `Bearer ${c.token}` },
      });
    } catch { throw Object.assign(new Error('لا يوجد اتصال بالإنترنت'), { code: 0 }); }
    if (r.ok) return r.json();
    const text = { 401: 'المفتاح غير صالح أو انتهت مدته', 403: 'المفتاح لا يملك صلاحية الكتابة على المستودع', 404: 'المستودع غير موجود أو المفتاح لا يصل إليه' }[r.status] || `خطأ من GitHub (${r.status})`;
    throw Object.assign(new Error(text), { code: r.status });
  }
  const checked = data => {
    if (!data || !Array.isArray(data.clients) || !data.rules) throw new Error('ملف البيانات غير مفهوم، ولن أكتب فوقه');
    return { ...L.empty(), ...data };
  };
  /* كل مخزن له قراءة وكتابة، والكتابة تفشل برمز 409 إذا سبقنا جهاز آخر */
  const github = {
    async pull(c = cfg) {
      try {
        const f = await gh('/contents/data.json', {}, c);
        return { ver: f.sha, data: checked(JSON.parse(dec(f.content))) };
      } catch (e) {
        if (e.code !== 404) throw e;
        await gh('', {}, c);                     // المستودع نفسه موجود؟
        return { ver: undefined, data: L.empty() };
      }
    },
    push: (data, ver) => gh('/contents/data.json', { method: 'PUT', body: JSON.stringify({ message: `تحديث المهام ${today()}`, content: enc(JSON.stringify(data, null, 1)), sha: ver }) }),
  };

  async function sbFetch(path, opt = {}, token = SB.key) {
    let r;
    try { r = await fetch(SB.url + path, { ...opt, cache: 'no-store', headers: { apikey: SB.key, Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', ...opt.headers } }); }
    catch { throw Object.assign(new Error('لا يوجد اتصال بالإنترنت'), { code: 0 }); }
    const body = await r.json().catch(() => null);
    if (r.ok) return body;
    throw Object.assign(new Error(`خطأ من الخادم (${r.status})`), { code: r.status, why: (body || {}).error_code || (body || {}).code || '' });
  }
  const keep = x => { ses = { at: x.access_token, rt: x.refresh_token, exp: Date.now() + (x.expires_in - 60) * 1000, uid: x.user.id, email: x.user.email }; store.set('ses', ses); return ses; };
  async function token(force) {
    ses = store.get('ses', null) || ses;         // قد تكون نافذة أخرى جدّدت الجلسة
    if (!force && ses.exp > Date.now()) return ses.at;
    const used = ses.rt;
    try { return keep(await sbFetch('/auth/v1/token?grant_type=refresh_token', { method: 'POST', body: JSON.stringify({ refresh_token: used }) })).at; }
    catch (e) {
      if (e.code !== 400 && e.code !== 401 && e.code !== 403) throw e;
      const other = store.get('ses', null);
      if (other && other.rt !== used) { ses = other; return ses.at; }
      ses = null; localStorage.removeItem('crm.ses'); render();
      throw new Error('انتهت الجلسة، سجّل الدخول من جديد');
    }
  }
  async function rest(path, opt) {
    try { return await sbFetch(path, opt, await token()); }
    catch (e) { if (e.code !== 401) throw e; return sbFetch(path, opt, await token(true)); }
  }
  const supa = {
    async pull() {
      const [row] = await rest('/rest/v1/crm_data?select=data,version');
      return row ? { ver: row.version, data: checked(row.data) } : { ver: undefined, data: null };
    },
    async push(data, ver) {
      const opt = b => ({ body: JSON.stringify(b), headers: { Prefer: 'return=representation' } });
      if (ver === undefined) return rest('/rest/v1/crm_data?select=version', { method: 'POST', ...opt({ data, version: 1 }) });
      const rows = await rest(`/rest/v1/crm_data?owner=eq.${ses.uid}&version=eq.${ver}&select=version`, { method: 'PATCH', ...opt({ data, version: ver + 1 }) });
      if (!rows.length) throw Object.assign(new Error('سبقنا جهاز آخر'), { code: 409 });
    },
  };
  const db = SB ? supa : github;
  let fresh = false;                             // حساب بلا بيانات بعد
  function schedule(ms) { clearTimeout(timer); timer = setTimeout(syncNow, ms); head(); }

  async function syncNow() {
    if (!linked() || busy || fresh) return;
    busy = true; clearTimeout(timer); sync.s = 'busy'; head();
    try {
      for (let tries = 0; ; tries++) {
        const remote = await db.pull();
        if (!remote.data) { fresh = true; busy = false; return render(); }
        // علامات الزبائن الجديدة تُحفظ فورًا حتى تكون نفسها على كل جهاز
        if (!pending.length && remote.data.clients.some(L.unmarked)) pending.push({ t: 'marks' });
        const n = pending.length;
        if (n) {
          const next = L.prune(L.clean(pending.slice(0, n).reduce(L.apply, L.clone(remote.data))), today());
          try {
            await db.push(next, remote.ver);
          } catch (e) { if ((e.code === 409 || e.code === 422) && tries < 4) continue; throw e; }   // جهاز آخر سبقنا: نعيد فوق نسخته
          pending = pending.slice(n); base = next;
        } else base = remote.data;
        break;
      }
      store.set('base', base); store.set('pending', pending);
      const before = JSON.stringify(st); st = view();
      sync = { s: 'ok', at: new Date(), err: '' };
      if (JSON.stringify(st) !== before && !typing()) render();
    } catch (e) { sync = { s: 'bad', at: sync.at, err: e.message }; }
    busy = false; head();
    if (sync.s === 'ok' && pending.length) schedule(1500);
    if (sync.s === 'ok') { fetchLeads(); fetchCalls(); }
  }

  /* ---------- صفحة المكالمات ----------
     رابط خاص لشخص يتصل بالأرقام (call.html). لا حساب له، ويرى الأرقام فقط (supabase/calls.sql) */
  let calls = store.get('calls', {}), share = store.get('share', undefined);      // undefined = لم نعرف بعد
  async function fetchCalls() {
    if (!SB) return;
    try {
      const [s, list] = await Promise.all([rest('/rest/v1/crm_share?select=token,name'), rest('/rest/v1/crm_calls?select=lead,r,d,h,note')]);
      const next = Object.fromEntries(list.map(({ lead, ...x }) => [lead, x])), was = JSON.stringify([calls, share]);
      calls = next; share = s[0] || null; store.set('calls', calls); store.set('share', share);
      if (JSON.stringify([calls, share]) !== was && ui.tab === 'leads' && !typing()) render();
    } catch { /* نعيد المحاولة مع المزامنة القادمة */ }
  }
  const callLink = () => new URL(`call.html#${share.token}`, location.href).href;
  function shareCard() {
    if (!SB || share === undefined) return '';
    const open = `class="fold card" data-open="share" ${ui.open.has('share') ? 'open' : ''}`;
    if (!share) return `<details ${open}><summary>صفحة لشخص يتصل بالأرقام</summary><p>يفتحها برابط خاص. يرى هذه الأرقام فقط، ويكتب نتيجة كل مكالمة، فتظهر عندك هنا.</p>
      <label class="f"><span>اسمه</span><input type="text" id="s-name" maxlength="60" autocomplete="off"></label><button class="btn main" data-a="share-new">إنشاء الرابط</button></details>`;
    return `<details ${open}><summary>صفحة ${esc(share.name || 'المكالمات')}</summary><p>أرسل الرابط له وحده. من معه الرابط يرى الأرقام ويكتب النتائج.</p>
      <div class="row"><button class="btn main" data-a="share-copy">نسخ الرابط</button>${link(callLink(), 'فتح الصفحة')}<button class="btn bad" data-a="share-stop">${ui.confirm === 'share' ? 'تأكيد إيقاف الرابط' : 'إيقاف الرابط'}</button></div></details>`;
  }

  /* ---------- جلب الزبائن ----------
     البحث اليومي يضيف ملفًا مشفّرًا بالمفتاح العام (leads/pub.json). المفتاح الخاص في بيانات المستخدم وحده،
     فلا يفك الملف إلا تطبيقه بعد الدخول، ولا يستطيع البحث قراءة أي شيء من بياناته. */
  const RSA = { name: 'RSA-OAEP', hash: 'SHA-256' }, un64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
  let leadsAt = 0, leadsErr = false;
  async function leadKey() {
    if (st.leadKey) return;
    const pair = await crypto.subtle.generateKey({ ...RSA, modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]) }, true, ['encrypt', 'decrypt']);
    const key = await crypto.subtle.exportKey('jwk', pair.privateKey);
    if (!st.leadKey) doOps({ t: 'leadKey', key });
  }
  async function fetchLeads(force) {
    if (!st.leadKey || (!force && Date.now() - leadsAt < 10 * 60000)) return;
    leadsAt = Date.now();
    const file = async f => { const r = await fetch(`leads/${f}.json`, { cache: 'no-cache' }); if (!r.ok) throw new Error(f); return r.json(); };
    try {
      const { kty, n, e, d, p, q, dp, dq, qi } = st.leadKey, key = await crypto.subtle.importKey('jwk', { kty, n, e, d, p, q, dp, dq, qi }, RSA, false, ['decrypt']);
      const got = store.get('leadDays', []), days = (await file('index')).filter(x => /^\d{4}-\d{2}-\d{2}$/.test(x) && !got.includes(x)), ops = [];
      const read = async day => {
        const b = await file(day), aes = await crypto.subtle.importKey('raw', await crypto.subtle.decrypt(RSA, key, un64(b.k)), 'AES-GCM', false, ['decrypt']);
        const list = JSON.parse(new TextDecoder().decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: un64(b.iv) }, aes, un64(b.ct))));
        for (const x of list.map(L.leadOf)) if (x && !(st.leads || {})[x.id] && !byName(x.name)) ops.push({ t: 'lead', id: x.id, lead: x });
      };
      const done = [];                           // ملف واحد تالف لا يمنع بقية الأيام
      for (const day of days) try { await read(day); done.push(day); } catch { /* نعيد المحاولة لاحقًا */ }
      leadsErr = days.length > done.length;
      if (ops.length) { pending.push(...ops); store.set('pending', pending); ops.forEach(o => L.apply(st, o)); if (!typing()) render(); schedule(1800); }
      store.set('leadDays', [...got, ...done].sort().slice(-60));
    } catch { leadsErr = true; leadsAt = 0; }
  }
  const LEAD = { new: 'لم تتواصل معه', sent: 'بانتظار الرد', yes: 'مهتم', no: 'غير مناسب', won: 'صار زبونًا' };
  const link = (url, text, main) => (url ? `<a class="btn ${main ? 'main' : ''}" href="${esc(url)}" target="_blank" rel="noopener noreferrer">${text}</a>` : '');
  function leadCard(x) {
    const text = x.s === 'sent' ? x.follow || x.msg : x.msg, id = `data-id="${esc(x.id)}"`;
    const call = calls[x.id], said = call ? `<p class="result"><b>${esc(L.callText(call))}</b>${share && share.name ? ` <span class="mute">كتبها ${esc(share.name)}</span>` : ''}${call.note ? `<br>${esc(call.note)}` : ''}</p>` : '';
    const act = { new: [['sent', 'تواصلت معه'], ['yes', 'مهتم'], ['no', 'غير مناسب']], sent: [['yes', 'مهتم'], ['no', 'غير مناسب'], ['new', 'لم أتواصل']], yes: [['no', 'لم يتفق معي']], no: [['new', 'إرجاع']] }[x.s] || [];
    return `<section class="card lead"><h3>${esc(x.name)}</h3><p class="sector">${x.field ? `<b>${esc(x.field)}</b>` : ''}<span class="mute">${esc(x.area)}</span></p>
      <p class="phone"><bdi dir="ltr">${esc(x.phone)}</bdi></p>
      <div class="row">${L.phones(x.phone).map((t, i) => `<a class="btn" href="tel:${esc(t.replace(/[^+\d]/g, ''))}">${i ? 'الرقم الثاني' : 'اتصال'}</a>`).join('')}${x.wa ? link(`https://wa.me/${x.wa}?text=${encodeURIComponent(text)}`, 'واتساب', 1) : ''}<button class="btn" data-a="lead-copy" ${id}>نسخ الرسالة</button></div>
      ${said}${x.warn ? `<p class="when">${esc(x.warn)}</p>` : ''}
      <details data-open="${esc(x.id)}" ${ui.open.has(x.id) ? 'open' : ''}><summary>الرسالة والتفاصيل</summary>${x.why ? `<p><b>لماذا يناسبك:</b> ${esc(x.why)}</p>` : ''}<p class="msg">${esc(text)}</p>${x.seen ? `<p><b>ما لاحظته:</b> ${esc(x.seen)}</p>` : ''}${x.wa ? '' : '<p class="mute">لم يتأكد أن على هذا الرقم واتساب.</p>'}<div class="row">${link(x.source, 'مصدر الرقم')}${link(x.ad, 'إعلانه')}</div></details>
      <div class="row acts">${x.s === 'yes' ? `<button class="btn main" data-a="lead-won" ${id}>حوّله إلى زبون</button>` : ''}${act.map(([s, n]) => `<button class="btn small" data-a="lead-set" ${id} data-s="${s}">${n}</button>`).join('')}</div></section>`;
  }
  const typing = () => /^(INPUT|TEXTAREA|SELECT)$/.test((document.activeElement || {}).tagName || '');

  /* ---------- العرض ---------- */
  const cname = id => (id ? (L.findClient(st, id) || {}).name || 'زبون محذوف' : 'شغلي العام');
  const hue = id => { const c = L.findClient(st, id); return c && c.no !== undefined ? `own c${c.no % 12}` : ''; };
  const badge = id => { const c = L.findClient(st, id); return c && c.no !== undefined ? `<span class="badge c${c.no % 12} s${Math.floor(c.no / 12) % 3}" aria-hidden="true"><i>${esc(c.tag || '؟')}</i></span>` : ''; };
  const types = () => [...SETUP, ...Object.keys(st.kinds || {})];
  const baseKind = k => ((st.kinds || {})[k] ? 'custom' : k);
  const kname = k => (st.kinds || {})[k] || L.KINDS[k].name;
  const isType = name => Object.values(st.kinds || {}).includes(name);
  const kind = (k, t) => `<span class="k k-${k === 'custom' && isType(t) ? 'follow' : k}">${esc(t || L.KINDS[k].name)}</span>`;

  function syncText() {
    if (sync.s === 'bad') return `${sync.err}. اضغط للمحاولة`;
    if (busy) return 'جارٍ الحفظ…';
    if (pending.length) return 'سيُحفظ بعد لحظات';
    return sync.at ? 'كل شيء محفوظ' : 'جارٍ التحميل…';
  }
  function head() {
    if (!linked() || fresh) { $('#top').innerHTML = '<h1>مهام الزبائن</h1>'; return; }
    const d = today(), t = L.tasksFor(st, d), done = t.filter(x => x.s).length;
    const names = { today: fmt(d), clients: 'الزبائن', setup: 'أيام العمل لكل زبون', leads: 'جلب الزبائن', add: 'مهمة جديدة', money: 'الحسابات' };
    $('#top').innerHTML = `<div class="row between"><h1>${names[ui.tab]}</h1>
      <button class="sync ${sync.s === 'bad' ? 'bad' : ''}" data-a="sync">${esc(syncText())}</button></div>${['add', 'money', 'leads'].includes(ui.tab) ? '' : '<button class="btn main add" data-a="new-task">+ مهمة جديدة</button>'}` +
      (ui.tab === 'today' && t.length ? `<p class="mute">أنجزت ${done} من ${t.length}</p><div class="bar"><progress max="${t.length}" value="${done}" aria-label="نسبة الإنجاز"></progress></div>` : '');
  }

  /* مهمة كتبها المستخدم لزبون بعينه: تُجمع مع مثيلاتها في بطاقة واحدة عند العرض حسب نوع الشغل */
  const own = t => t.kind === 'custom' && !!t.c && !isType(t.title);
  /* زر يفتح مشروع الزبون في ChatGPT، ويظهر لمن حُفظ رابطه فقط */
  const gpt = (id, always) => {
    const url = L.gptLink((L.findClient(st, id) || {}).gpt);
    return url || always ? `<a class="btn small gpt" data-gpt-open="${esc(id)}" href="${esc(url || '#')}" target="_blank" rel="noopener noreferrer" ${url ? '' : 'hidden'}>ChatGPT</a>` : '';
  };
  const gptField = c => `<div class="row nowrap"><input type="text" inputmode="url" dir="ltr" autocomplete="off" maxlength="500" data-gpt="${esc(c.id)}" aria-label="رابط مشروع ChatGPT: ${esc(c.name)}" value="${esc(c.gpt)}" placeholder="https://chatgpt.com/...">${gpt(c.id, true)}</div>`;
  /* ملاحظات المهمة: كل ملاحظة في سطر، وتُحفظ معًا نصًا واحدًا */
  const noteBox = (id, d, label, v) => `<textarea class="tnote" rows="1" maxlength="200" data-note="${esc(id)}" data-d="${d}" placeholder="ملاحظة" aria-label="${esc(label)}">${esc(v)}</textarea>`;
  const noteList = (id, d, label, add) => `<div class="tnotes"><div>${(((st.notes || {})[d] || {})[id] || '').split('\n').map(v => noteBox(id, d, label, v)).join('')}</div><button class="btn small" data-a="note-add" aria-label="إضافة ${esc(label)}">${add}</button></div>`;
  function addNote(list) {
    let last = list.lastElementChild;
    if (last.value.trim()) { last = last.cloneNode(); last.value = ''; list.append(last); }
    last.focus();
  }
  function taskRow(t, o = {}) {
    const need = L.whatOf(st, t.date, t.id), todo = need ? `<span class="what need">${esc(need)}</span>` : '';
    const label = o.showClient ? `<span class="who">${badge(t.c)}<span><b>${esc(cname(t.c))}</b>${own(t) ? `<span class="what">${esc(t.title)}</span>` : ''}${todo}</span></span>` : kind(t.kind, t.title) + todo;
    const data = `data-id="${esc(t.id)}" data-d="${t.date}" ${t.once ? 'data-once="1"' : ''}`;
    const extra = o.late ? ` <span class="when">كان موعدها ${fmt(t.date)}</span>` : '';
    const ask = ui.confirm === `del ${t.id} ${t.date}`;
    const who = `data-who="${esc(L.norm(cname(t.c)))}"`;
    return `<div class="task ${t.s ? 'done' : ''}" ${who}>
      <button class="check" data-a="toggle" ${data} aria-pressed="${!!t.s}"><span class="box" aria-hidden="true">✓</span><span class="lbl">${label}${extra}</span></button>
      ${noteList(t.id, t.date, `ملاحظة: ${cname(t.c)}، ${t.title}`, '+ ملاحظة')}
      ${o.showClient ? gpt(t.c) : ''}<button class="btn small bad" data-a="del" ${data}>حذف</button></div>
      ${ask ? `<div class="ask" ${who}><p>هذه المهمة تتكرر. ماذا تحذف؟</p><div class="row"><button class="btn small" data-a="del-day" ${data}>هذا اليوم فقط</button><button class="btn small bad" data-a="del-all" ${data}>المهمة نهائيًا</button><button class="btn small" data-a="del-no">إلغاء</button></div></div>` : ''}`;
  }
  const OWN = 'مهام مطلوبة للزبائن';
  function groups(list, by, late) {
    const m = new Map();
    for (const t of list) { const k = by === 'client' ? t.c || '' : own(t) ? OWN : t.title; if (!m.has(k)) m.set(k, []); m.get(k).push(t); }
    for (const ts of m.values()) ts.sort((a, b) => !!a.s - !!b.s);      // المنجز ينزل إلى آخر القائمة
    const order = id => (id ? st.clients.findIndex(c => c.id === id) : -1);
    const e = [...m.entries()];
    if (by === 'client') e.sort((a, b) => order(a[0]) - order(b[0]));
    const left = a => a.some(t => !t.s) ? 0 : 1;
    if (!late) e.sort((a, b) => left(a[1]) - left(b[1]));
    return e.map(([k, ts]) => `<section class="card ${late ? 'latebox' : ''} ${by === 'client' ? hue(k) : ''}"><h3 class="who">${by === 'client'
      ? (k ? `${badge(k)}<button class="link" data-a="open" data-id="${esc(k)}">${esc(cname(k))}</button><span class="grow"></span>${gpt(k)}` : cname(null))
      : kind(ts[0].kind, k)}</h3>${ts.map(t => taskRow(t, { showClient: by !== 'client', late })).join('')}</section>`).join('');
  }

  /* ما يُرسل اليوم للمصمم من منشورات الأيام القادمة */
  function prepSection() {
    const all = L.prepFor(st, today());
    return [...new Set(all.map(x => x.date))].map(d => {
      const list = all.filter(x => x.date === d).sort((a, b) => a.sent - b.sent), n = list.filter(x => x.sent).length;
      return `<h2 class="forprep"><span>جهّز للمصمم</span></h2><section class="card prep"><p>منشورات <b>${fmt(d)}</b>. اكتب فكرة كل زبون، ثم انسخ القائمة وأرسلها للمصمم. <span class="mute">أرسلت ${n} من ${list.length}</span></p>
        <div class="row"><button class="btn main" data-a="prep-copy" data-d="${d}">نسخ القائمة</button>${n < list.length ? `<button class="btn" data-a="prep-all" data-d="${d}">أرسلتها كلها</button>` : ''}</div>
        ${list.map(x => `<div class="item ${x.sent ? 'done' : ''}" data-who="${esc(L.norm(cname(x.c)))}"><div class="task"><button class="check" data-a="prep-sent" data-d="${d}" data-c="${esc(x.c)}" aria-pressed="${x.sent}" aria-label="أُرسلت للمصمم: ${esc(cname(x.c))}"><span class="box" aria-hidden="true">✓</span><span class="lbl"><span class="who">${badge(x.c)}<b>${esc(cname(x.c))}</b></span></span></button>${gpt(x.c)}</div>
          <input type="text" autocomplete="off" maxlength="300" data-idea="${esc(x.c)}" data-d="${d}" value="${esc(x.idea)}" placeholder="فكرة المنشور" aria-label="فكرة المنشور: ${esc(cname(x.c))}"></div>`).join('')}</section>`;
    }).join('');
  }
  const V = {};
  V.leads = () => {
    const all = Object.values(st.leads || {}).sort((a, b) => b.date.localeCompare(a.date)), d = today();
    /* ما كتبه المتصل ينقل الرقم إلى قسمه، إلا إذا علّمته أنت «مهتم» أو «غير مناسب» أو صار زبونًا */
    const said = (x, r) => ['new', 'sent'].includes(x.s) && (calls[x.id] || {}).r === r, moved = x => ['date', 'later', 'no'].some(r => said(x, r)), of = f => all.filter(x => !moved(x) && f(x));
    const by = r => all.filter(x => said(x, r)).sort((a, b) => `${calls[a.id].d}${calls[a.id].h || ''}`.localeCompare(`${calls[b.id].d}${calls[b.id].h || ''}`));
    const dates = by('date');
    const now = of(x => x.s === 'new' && x.date === d), any = of(x => x.date === d).length;
    const old = of(x => x.s === 'new' && x.date !== d);
    const fold = (k, name, list) => (list.length ? `<details class="fold" data-open="${k}" ${ui.open.has(k) ? 'open' : ''}><summary>${name} (${list.length})</summary>${list.map(leadCard).join('')}</details>` : '');
    const yes = of(x => x.s === 'yes');
    return (dates.length ? `<h2><span>مواعيد</span></h2>${dates.map(leadCard).join('')}` : '') + fold('later', 'طلبوا التواصل في تاريخ', by('later')) + (yes.length ? `<h2><span>مهتمون، أكمل معهم</span></h2>${yes.map(leadCard).join('')}` : '') +
      `<h2><span>أرقام اليوم</span>${now.length ? `<span class="mute">بقي ${now.length} من ${any}</span>` : ''}</h2>${now.map(leadCard).join('') || `<div class="card empty">${any ? 'أنهيت أرقام اليوم.' : leadsErr ? 'تعذّر جلب الأرقام. تحقق من الإنترنت ثم افتح الصفحة من جديد.' : L.leadsNote(L.dow(d), new Date().getHours())}</div>`}` +
      fold('old', 'من أيام سابقة ولم تتواصل معهم', old) + fold('sent', 'بانتظار الرد', of(x => x.s === 'sent')) + fold('refused', 'غير مهتمين حسب المكالمة', by('no')) + fold('no', LEAD.no, of(x => x.s === 'no')) + shareCard();
  };
  /* بحث صفحة اليوم: يخفي مهام الزبائن الآخرين والبطاقات الفارغة وعناوينها، دون إعادة رسم */
  function findToday() {
    const q = L.norm(ui.tq), rows = [...document.querySelectorAll('#main [data-who]')];
    rows.forEach(x => { x.hidden = !x.dataset.who.includes(q); });
    document.querySelectorAll('#main section.card').forEach(x => { x.hidden = !x.querySelector('[data-who]:not([hidden])'); });
    document.querySelectorAll('#main h2.late, #main h2.forprep').forEach(h => {
      let n = h.nextElementSibling, any = false;
      for (; n && n.matches('section'); n = n.nextElementSibling) any = any || !n.hidden;
      h.hidden = !any;
    });
    $('#tq0').hidden = !q || rows.some(x => !x.hidden);
  }
  V.today = () => {
    const d = today(), t = L.tasksFor(st, d), late = L.overdue(st, d);
    return `<div class="find"><input type="search" id="tq" value="${esc(ui.tq)}" placeholder="ابحث عن زبون" aria-label="ابحث عن زبون في مهام اليوم" autocomplete="off"></div><p class="card empty" id="tq0" hidden>لا توجد مهام اليوم لزبون بهذا الاسم.</p>` +
      (late.length ? `<h2 class="late"><span>متأخر (${late.length})</span><button class="btn small bad" data-a="skip-late">${ui.confirm === 'late' ? 'تأكيد حذف المتأخر' : 'حذف المتأخر'}</button></h2>${groups(late, 'client', true)}` : '') +
      `<h2><span>مطلوب اليوم</span></h2><div class="tabs"><button class="tab" data-a="by" data-k="client" aria-pressed="${ui.by === 'client'}">حسب الزبون</button><button class="tab" data-a="by" data-k="kind" aria-pressed="${ui.by === 'kind'}">حسب نوع الشغل</button></div>` +
      (t.length ? groups(t, ui.by) : '<div class="card empty">لا توجد مهام مطلوبة اليوم.</div>') + prepSection();
  };
  /* إضافة مهمة: اسم الزبون ثم مهامه، كل مهمة في سطر */
  const byName = n => { const m = st.clients.filter(x => L.norm(x.name) === L.norm(n)); return m.find(x => !x.gone) || m[0]; };
  /* أي زبون سيأخذ المهمة؟ */
  function who(name) {
    const n = L.norm(name), c = n && byName(n);
    if (c && c.gone) return `<p class="who">${badge(c.id)}<b>${esc(c.name)}</b> <span class="mute">محذوف، وسيرجع مع بياناته</span></p>`;
    return c ? `<p class="who">${badge(c.id)}<b>${esc(c.name)}</b></p>` : n && n !== L.norm(GENERAL) ? '<p class="mute">زبون جديد، وسيأخذ لونًا ورمزًا خاصًا به.</p>' : '';
  }
  const GENERAL = 'شغلي العام';
  V.add = () => {
    const a = ui.add;
    return `<div class="card"><label class="f"><span>اسم الزبون</span><input type="text" id="a-name" list="names" maxlength="120" autocomplete="off" value="${esc(a.name)}" placeholder="اكتب الاسم"></label><div id="a-who">${who(a.name)}</div>
      <datalist id="names">${[...st.clients.filter(c => c.active).map(c => c.name), GENERAL].map(n => `<option value="${esc(n)}"></option>`).join('')}</datalist>
      <label class="f"><span>المهام المطلوبة</span><textarea id="a-text" rows="4" placeholder="اكتب كل مهمة في سطر">${esc(a.text)}</textarea></label>
      <label class="f"><span>الموعد</span><select id="a-when">${[['today', 'اليوم'], ['date', 'يوم آخر'], ['days', 'تتكرر كل أسبوع']].map(([k, n]) => `<option value="${k}" ${a.when === k ? 'selected' : ''}>${n}</option>`).join('')}</select></label>
      ${a.when === 'date' ? `<label class="f"><span>التاريخ</span><input type="date" id="a-date" value="${esc(a.date)}"></label>` : ''}
      ${a.when === 'days' ? `<div class="days">${DAYS.map((n, i) => `<button class="day" data-a="a-day" data-i="${i}" aria-pressed="${a.days.has(i)}">${n}</button>`).join('')}</div><br>` : ''}
      <div class="row"><button class="btn main grow" data-a="a-save">حفظ</button><button class="btn" data-a="a-cancel">إلغاء</button></div></div>`;
  };
  const daysText = p => !L.hasPlan(p) ? 'بدون أيام' : p.md ? `يوم ${p.md} من كل شهر` : p.days.length === 7 ? 'كل يوم' : p.days.map(x => DAYS[x]).join('، ');
  const starts = p => (L.hasPlan(p) && p.from > today() ? ` <span class="mute">(يبدأ ${fmt(p.from)})</span>` : '');

  V.clients = () => {
    if (ui.client) return clientPage(L.findClient(st, ui.client));
    if (ui.links) return `<div class="row"><button class="btn" data-a="back">رجوع</button></div><h2><span>روابط ChatGPT</span></h2>
      <div class="note"><p>الصق رابط مشروع كل زبون بجانب اسمه، ويُحفظ وحده.</p></div>` +
      st.clients.filter(c => c.active).map(c => `<section class="card ${hue(c.id)}"><h3 class="who">${badge(c.id)}<span>${esc(c.name)}</span></h3>${gptField(c)}</section>`).join('');
    const gs = [...new Set(st.clients.filter(c => !c.gone).map(c => c.group).filter(Boolean))];
    const gone = st.clients.filter(c => c.gone);
    const list = st.clients.filter(c => !c.gone && hit(c.name, ui.q) && (!ui.group || c.group === ui.group));
    return `<div class="row"><input class="grow" type="search" id="q" value="${esc(ui.q)}" placeholder="ابحث عن زبون" aria-label="بحث">
      <button class="btn main" data-a="new-client">زبون جديد</button></div>
      <div class="row links"><button class="btn small" data-a="links">روابط ChatGPT لكل الزبائن</button></div>
      <div class="tabs"><button class="tab" data-a="group" data-k="" aria-pressed="${!ui.group}">الكل</button>${gs.map(g => `<button class="tab" data-a="group" data-k="${esc(g)}" aria-pressed="${ui.group === g}">${esc(g)}</button>`).join('')}</div>` +
      (list.map(c => `<section class="card ${hue(c.id)}"><h3 class="who">${badge(c.id)}<button class="link" data-a="open" data-id="${esc(c.id)}">${esc(c.name)}</button> ${c.active ? '' : '<span class="mute">(موقوف)</span>'}<span class="grow"></span><button class="btn small bad" data-a="client-ask" data-id="${esc(c.id)}">حذف</button></h3>${delAsk(c)}
        <div class="mute">${clientRules(c.id).filter(([, r]) => L.hasPlan(L.lastPlan(r))).map(([, r]) => `${kind(r.kind, L.title(r))}: ${daysText(L.lastPlan(r))}${starts(L.lastPlan(r))}`).join('<br>') || 'لم تُحدَّد له أيام بعد'}</div></section>`).join('') || '<div class="card empty">لا يوجد زبون بهذا الاسم.</div>') +
      (gone.length ? `<h2><span>زبائن محذوفون</span></h2><div class="card">${gone.map(c => `<div class="task"><span class="grow who">${badge(c.id)}<span>${esc(c.name)} <span class="mute">حُذف ${fmt(c.gone)}</span></span></span><button class="btn small bad" data-a="client-ask" data-id="${esc(c.id)}">حذف نهائي</button></div>${delAsk(c)}`).join('')}</div>` : '') +
      `<h2><span>شغلي العام</span></h2><div class="card">${extraRules(null).map(([id, r]) => ruleEdit(id, r)).join('') || '<p class="mute">لا توجد مهام عامة.</p>'}</div>
      <h2><span>هذا الجهاز</span></h2><div class="card"><button class="btn bad" data-a="logout">${ui.confirm === 'logout' ? 'تأكيد الخروج' : SB ? 'تسجيل الخروج' : 'فصل هذا الجهاز عن GitHub'}</button></div>`;
  };
  const clientRules = cid => Object.entries(st.rules).filter(([, r]) => (r.c || null) === cid);
  const extraRules = cid => clientRules(cid).filter(([id, r]) => id !== `${cid}.${r.kind}` || !SETUP.includes(r.kind)).filter(([id]) => !L.typeOf(st, id)).filter(([, r]) => L.hasPlan(L.lastPlan(r)));
  /* تحت أيام كل نوع: ما المطلوب في أقرب موعد لكل يوم، وملاحظة عليه */
  function needs(id) {
    const rows = L.nextDays(st, id, today()).map(d => { const n = L.title(st.rules[id]); return `<div class="needs"><span class="mute">${fmt(d)}</span>
      <input type="text" autocomplete="off" maxlength="300" data-what="${esc(id)}" data-d="${d}" value="${esc(L.whatOf(st, d, id))}" placeholder="المهمة المطلوبة" aria-label="المهمة المطلوبة: ${esc(n)} ${fmt(d)}">
      ${noteList(id, d, `ملاحظة: ${n} ${fmt(d)}`, '+')}</div>`; });
    return rows.length > 3 ? `<details data-open="needs ${esc(id)}" ${ui.open.has(`needs ${id}`) ? 'open' : ''}><summary>اكتب المطلوب في كل يوم</summary>${rows.join('')}</details>` : rows.join('');
  }
  function ruleEdit(id, r) {
    const del = L.hasPlan(L.lastPlan(r)) ? `<button class="btn small bad" data-a="stop" data-id="${esc(id)}">حذف</button>` : '';
    const p = L.lastPlan(r);
    return `<div class="row between"><div>${kind(r.kind, L.title(r))} <span class="mute">${daysText(p)}</span>${starts(p)}</div>${del}</div>${p && p.md
      ? '' : dayBtns(id, r.c, L.typeOf(st, id) || r.kind, p)}${needs(id)}<br>`;
  }
  const dayBtns = (rid, c, k, p) => `<div class="days">${DAYS.map((n, i) => `<button class="day" data-a="day" data-id="${esc(rid)}" data-c="${esc(c || '')}" data-k="${k}" data-i="${i}" aria-pressed="${!!p && (p.days || []).includes(i)}">${n}</button>`).join('')}</div>`;
  /* تأكيد الحذف، مع تنبيه إلى أي مال لم يُسدد */
  function delAsk(c) {
    if (ui.confirm !== `client ${c.id}`) return '';
    const x = L.moneyOf(st, today().slice(0, 7), c.id), b = L.debtOf(st, c.id), warn = [];
    if (x.fee && !x.paid) warn.push(`أجرك لهذا الشهر لم يُستلم: ${money(x.fee)} ${L.CUR[x.fc]}`);
    if (b.left) warn.push(`المدين الكلي الباقي: ${money(b.left)} ${L.CUR[b.cur]}`);
    if (b.due) warn.push(`مطلوب دفعه لفيسبوك: ${money(b.due)} ${L.CUR[b.cur]}`);
    if (c.by) warn.push('عمولة المسوّق عنه ستختفي من كل الشهور. حاسبه عليها أولًا');
    return `<div class="ask"><p><b>حذف «${esc(c.name)}»؟</b> ستُحذف مهامه وحساباته في كل الشهور نهائيًا، ولا يمكن التراجع.</p>
      ${warn.length ? `<p class="when"><b>انتبه، بقي مال مفتوح:</b></p><ul class="when">${warn.map(w => `<li>${w}</li>`).join('')}</ul>` : ''}
      <div class="row"><button class="btn bad" data-a="client-del" data-id="${esc(c.id)}">نعم، احذف نهائيًا</button><button class="btn" data-a="del-no">إلغاء</button></div></div>`;
  }
  function clientPage(c) {
    if (!c || c.gone) { ui.client = null; return V.clients(); }
    const has = Object.fromEntries(clientRules(c.id));
    const hist = Object.keys(st.log).sort().reverse().flatMap(d => Object.entries(st.log[d]).filter(([r, x]) => has[r] && x === 'd').map(([r]) => [d, has[r].kind, L.title(has[r])]))
      .concat(L.onceTasks(st).filter(t => t.c === c.id && t.s === 'd').map(t => [t.on, t.kind, t.title])).sort((a, b) => b[0].localeCompare(a[0])).slice(0, 15);
    const open = L.onceTasks(st).filter(t => t.c === c.id && !t.s);
    return `<div class="row"><button class="btn" data-a="back">رجوع</button></div>
      <h2><span class="who">${badge(c.id)}${esc(c.name) || 'زبون جديد'}</span></h2>
      <div class="card ${hue(c.id)}"><label class="f"><span>المهام المطلوبة</span><textarea id="c-tasks" rows="3" placeholder="اكتب كل مهمة في سطر"></textarea></label>
      <div class="row"><button class="btn main" data-a="c-tasks" data-id="${esc(c.id)}">إضافة المهام</button><span class="mute">تظهر في صفحة اليوم حتى تنجزها.</span></div>
      <div class="f gptbox"><b>رابط مشروع ChatGPT</b>${gptField(c)}</div>
      ${open.map(t => `<div class="task"><span class="grow">${esc(t.title)}${t.date === today() ? '' : ` <span class="mute">${fmt(t.date)}</span>`}</span><button class="btn small bad" data-a="del-once" data-id="${esc(t.id)}">حذف</button></div>`).join('')}</div>
      <h2><span>بيانات الزبون</span></h2><div class="card ${hue(c.id)}">
      <label class="f"><span>الاسم</span><input type="text" id="f-name" maxlength="120" value="${esc(c.name)}"></label>
      <div class="row"><label class="f grow"><span>المجموعة</span><input type="text" id="f-group" value="${esc(c.group)}"></label><label class="f grow"><span>البلد</span><input type="text" id="f-country" value="${esc(c.country)}"></label></div>
      <label class="f"><span>ملاحظات</span><textarea id="f-notes">${esc(c.notes)}</textarea></label>
      <div class="row"><button class="btn main" data-a="save-client" data-id="${esc(c.id)}">حفظ</button><button class="btn" data-a="active" data-id="${esc(c.id)}">${c.active ? 'إيقاف مؤقت' : 'إعادة تفعيل'}</button><button class="btn bad" data-a="client-ask" data-id="${esc(c.id)}">حذف الزبون</button></div>${delAsk(c)}</div>
      <h2><span>أيام العمل</span></h2><div class="card">${types().map(k => ruleEdit(`${c.id}.${k}`, has[`${c.id}.${k}`] || { c: c.id, kind: baseKind(k), title: kname(k), h: [] })).join('')}
      ${extraRules(c.id).map(([id, r]) => ruleEdit(id, r)).join('')}
      <button class="btn small" data-a="kind-form" data-k="">+ نوع جديد</button></div>${kindForm()}
      <h2><span>آخر ما أنجزته له</span></h2><div class="card">${hist.map(([d, k, n]) => `<div class="task"><span class="grow">${kind(k, n)}</span><span class="mute">${fmt(d)}</span></div>`).join('') || '<p class="mute">لم يُسجَّل شيء بعد.</p>'}</div>`;
  }

  const kindTabs = k => `<div class="tabs">${types().map(x => `<button class="tab" data-a="kind" data-k="${esc(x)}" aria-pressed="${x === k}">${esc(kname(x))}</button>`).join('')}<button class="tab" data-a="kind-form" data-k="">+ نوع جديد</button></div>${kindForm()}`;
  /* إضافة نوع شغل أو تغيير اسمه. ui.kf: فارغ '' = نوع جديد، أو معرّف النوع، و null = مغلق */
  const kindForm = () => ui.kf === null ? '' : `<div class="card"><label class="f"><span>${ui.kf ? 'الاسم الجديد' : 'اسم نوع الشغل الجديد'}</span><input type="text" id="k-name" maxlength="60" autocomplete="off" value="${esc(ui.kf ? kname(ui.kf) : '')}" placeholder="مثال: متابعة الستوري"></label>
      <div class="row"><button class="btn main" data-a="kind-save">حفظ</button><button class="btn" data-a="kind-close">إلغاء</button></div></div>`;
  const planOf = (c, k) => L.lastPlan(st.rules[`${c}.${k}`]);
  /* أنواع المتابعة: تعليم الزبون يكفي ويُحفظ فورًا، فتظهر متابعته كل يوم */
  function followSetup(k) {
    const list = st.clients.filter(c => c.active), on = c => L.hasPlan(planOf(c.id, k)), n = list.filter(on).length;
    const tools = k === 'ads' ? '' : `<button class="btn small" data-a="kind-form" data-k="${esc(k)}">تعديل الاسم</button><button class="btn small bad" data-a="kind-ask" data-k="${esc(k)}">حذف النوع</button>`;
    return `<div class="note"><p><b>${n ? `«${esc(kname(k))}» لـ ${n} من ${list.length} زبون.` : 'لم تختر أي زبون بعد.'}</b></p><p>علّم الزبون، ويُحفظ اختيارك فورًا. ستظهر «${esc(kname(k))}» له كل يوم، ويمكنك إلغاء الأيام التي لا تريدها.</p>
      <div class="row">${n < list.length ? '<button class="btn small" data-a="follow-all">اختيار كل الزبائن</button>' : ''}${tools}</div></div>
      ${ui.confirm === `kind ${k}` ? `<div class="ask"><p><b>حذف نوع «${esc(kname(k))}»؟</b> سيختفي من كل الزبائن ومن صفحة اليوم.</p><div class="row"><button class="btn bad" data-a="kind-del" data-k="${esc(k)}">نعم، احذف</button><button class="btn" data-a="del-no">إلغاء</button></div></div>` : ''}` +
      (list.map(c => `<section class="card ${hue(c.id)}"><label class="row"><input type="checkbox" data-follow="${esc(c.id)}" ${on(c) ? 'checked' : ''}>${badge(c.id)}<b class="grow">${esc(c.name)}</b></label>${on(c) ? dayBtns(`${c.id}.${k}`, c.id, k, planOf(c.id, k)) : ''}</section>`).join('') || '<div class="card empty">لا يوجد زبائن بعد.</div>');
  }
  V.setup = () => {
    const k = types().includes(ui.kind) ? ui.kind : (ui.kind = 'post');
    if (k === 'ads' || !SETUP.includes(k)) return kindTabs(k) + followSetup(k);
    const list = st.clients.filter(c => c.active);
    const n = list.filter(c => ui.picked.has(c.id)).length;
    const all = st.clients.filter(c => c.active), set = all.filter(c => L.hasPlan(L.lastPlan(st.rules[`${c.id}.${k}`]))).length;
    const on = i => n > 0 && list.filter(c => ui.picked.has(c.id)).every(c => ((L.lastPlan(st.rules[`${c.id}.${k}`]) || {}).days || []).includes(i));
    return `${kindTabs(k)}
      <div class="note"><p>${set ? `<b>${L.KINDS[k].name}</b> لها أيام عند ${set} من ${all.length} زبون.` : `<b>لم تحدد أي يوم لـ «${L.KINDS[k].name}» بعد، لذلك لا تظهر في صفحة اليوم.</b>`}</p>
      <p>اضغط على الأيام تحت اسم الزبون، أو علّم عدة زبائن ثم اختر أيامهم من هنا:</p>
      <div class="row"><button class="btn small" data-a="pick-all">${n === list.length && n ? 'إلغاء التعليم' : 'تعليم كل الزبائن'}</button><span class="mute">${n ? `علّمت ${n}` : 'لم تعلّم أحدًا بعد'}</span></div>
      <div class="days">${DAYS.map((d, i) => `<button class="day" data-a="bulk-day" data-i="${i}" aria-pressed="${on(i)}" ${n ? '' : 'disabled'}>${d}</button>`).join('')}</div>
      <div class="row bulk">${PRESETS.map(([t], i) => `<button class="btn small" data-a="preset" data-i="${i}" ${n ? '' : 'disabled'}>${t}</button>`).join('')}</div></div>` +
      (list.map(c => { const rid = `${c.id}.${k}`, p = L.lastPlan(st.rules[rid]);
        return `<section class="card ${hue(c.id)}"><div class="row"><input type="checkbox" data-pick="${esc(c.id)}" ${ui.picked.has(c.id) ? 'checked' : ''} aria-label="تعليم ${esc(c.name)}">${badge(c.id)}<b class="grow">${esc(c.name)}${starts(p)}</b></div>${dayBtns(rid, c.id, k, p)}</section>`; }).join('') || '<div class="card empty">لا يوجد زبائن بعد.</div>');
  };

  /* ---------- الحسابات ---------- */
  const MONTHS = ['كانون الثاني', 'شباط', 'آذار', 'نيسان', 'أيار', 'حزيران', 'تموز', 'آب', 'أيلول', 'تشرين الأول', 'تشرين الثاني', 'كانون الأول'];
  const money = n => Number(n).toLocaleString('en-US', { maximumFractionDigits: 2 });
  function sums() {
    const t = Object.entries(L.moneySum(st, ui.month));
    if (!t.length) return '<p class="mute">اكتب القيم في الأسفل، ويظهر المجموع هنا.</p>';
    const row = (n, f) => `<tr><th scope="row">${n}</th>${t.map(([, x]) => `<td>${money(f(x))}</td>`).join('')}</tr>`;
    return `<table><thead><tr><th scope="col">المجموع</th>${t.map(([c]) => `<th scope="col">${L.CUR[c]}</th>`).join('')}</tr></thead><tbody>
      ${row('مجموع أجوري الباقية', x => x.fee - x.paid).replace('<tr>', '<tr class="total">')}${row('استلمته', x => x.paid)}${row('كل الأجور', x => x.fee)}${row('مجموع المدين الكلي', x => x.debt)}${row('المطلوب دفعه لفيسبوك', x => x.due)}</tbody></table>`;
  }
  const curOpts = v => Object.entries(L.CUR).map(([a, b]) => `<option value="${a}" ${a === v ? 'selected' : ''}>${b}</option>`).join('');
  const amount = (attr, c, name, v) => `<input type="text" inputmode="decimal" autocomplete="off" ${attr} data-c="${esc(c)}" aria-label="${name}" value="${v}" placeholder="0">`;
  const curSel = (attr, c, name, v) => `<select ${attr} data-c="${esc(c)}" aria-label="${name}">${curOpts(v)}</select>`;
  /* يوم الاستحقاق من كل شهر. يصير أحمر إذا حلّ ولم يُستلم الأجر */
  const dueDay = c => `<select class="due ${L.feeDue(st, ui.month, c, today()) ? 'when' : ''}" data-due="${esc(c.id)}" aria-label="يوم استحقاق الأجر: ${esc(c.name)}"><option value="">حدّد</option>${Array.from({ length: 31 }, (_, i) => `<option value="${i + 1}" ${c.due === i + 1 ? 'selected' : ''}>يوم ${i + 1}</option>`).join('')}</select>`;
  /* سطر الزبون في جدول الحسابات. الدين رصيد مستمر، فلا يظهر لزبون محذوف */
  function moneyRow(c, m) {
    const x = L.moneyOf(st, m, c.id), b = L.debtOf(st, c.id), id = c.id;
    return `<tr class="${hue(id)} ${c.ad && !c.gone ? 'live' : ''}" data-name="${esc(L.norm(c.name))}" ${hit(c.name, ui.mq) ? '' : 'hidden'}><th scope="row"><span class="who">${badge(id)}<span>${esc(c.name)}${c.gone ? ' <span class="mute">(محذوف)</span>' : `<button class="adon" data-a="ad" data-id="${esc(id)}" aria-pressed="${!!c.ad}" aria-label="إعلان شغال: ${esc(c.name)}">إعلان شغال</button>`}</span></span></th>
      <td><div class="cell">${amount('data-m="fee"', id, 'أجري الشهري', x.fee === undefined ? '' : x.fee)}${curSel('data-m="fc"', id, 'عملة الأجر', x.fc)}</div></td>
      <td class="mid"><label class="tick"><input type="checkbox" data-m="paid" data-c="${esc(id)}" aria-label="استلمت أجري هذا الشهر" ${x.paid ? 'checked' : ''}></label>${c.gone ? '' : dueDay(c)}</td>
      ${c.gone ? '<td></td><td></td>' : `<td><div class="cell">${amount('data-debt="all"', id, 'المبلغ المدين الكلي', b.list.length ? b.left : '')}${curSel('data-debt="cur"', id, 'عملة المدين', b.cur)}</div></td>
      <td><div class="cell">${amount('data-debt="now"', id, 'ما طلبه فيسبوك', b.due || '')}<button class="btn main payed" data-a="debt-paid" data-c="${esc(id)}" ${b.due ? '' : 'hidden'}>دفعت</button></div></td>`}</tr>`;
  }
  const hit = (name, q) => L.norm(name).includes(L.norm(q));
  function findMoney() {
    const q = L.norm(ui.mq), cards = [...document.querySelectorAll('#main [data-name]')];
    cards.forEach(x => { x.hidden = !x.dataset.name.includes(q); });
    $('#mq0').hidden = cards.some(x => !x.hidden);
  }
  const monthName = m => `${MONTHS[+m.slice(5) - 1]} ${m.slice(0, 4)}`;
  const monthNav = m => `<div class="row between month"><button class="btn" data-a="month" data-i="-1">السابق</button><b>${monthName(m)}</b><button class="btn" data-a="month" data-i="1">التالي</button></div>`;

  /* عمولة المسوّق: من جلب كل زبون، وما له هذا الشهر مما دُفع فعلًا */
  const BY = { self: 'جلبه بنفسه', mine: 'الرقم مني' };
  const PLAN = [['self', 'زبون جلبه بنفسه، % من الأجر', 100], ['mine', 'زبون رقمه مني، % من الأجر', 100], ['idle', 'أشهر بلا زبون جديد قبل التخفيض', 24], ['keep', 'ما يبقى له بعد التخفيض، % من عمولته', 100], ['need', 'زبائن جدد في الشهر ليأخذ المكافأة', 50], ['bonus', 'المكافأة بالدينار', 10000]];
  const sumText = t => Object.entries(t).map(([c, v]) => `${money(v)} ${L.CUR[c]}`).join(' + ') || '0';
  function setBy(id, k) {
    const m = ui.month, c = L.findClient(st, id), back = (c.by || []).filter(x => x.m >= m);
    doOps({ t: 'by', id, m, k: k || null });
    toast(k ? `تُحسب عمولته من ${monthName(m)}` : `توقفت عمولته من ${monthName(m)}`, [{ t: 'by', id, m, k: null }, ...back.map(x => ({ t: 'by', id, ...x }))]);
  }
  function commPage(m) {
    const x = L.commOf(st, m), p = x.plan, owed = L.commOwed(st, m), free = st.clients.filter(c => c.active && !c.gone && !L.byAt(c, m));
    const state = x.low ? `<p class="when"><b>عمولته مخفّضة إلى ${p.keep}%</b> لأن آخر زبون جديد دفع كان في ${monthName(x.last)}. ترجع كاملة عندما يجلب زبونًا جديدًا ويدفع.</p>`
      : x.lowFrom ? `<p class="mute">عمولته كاملة. إذا لم يجلب زبونًا جديدًا، تُخفَّض من ${monthName(x.lowFrom)}.</p>` : '';
    const line = (n, v) => `<tr><th scope="row">${n}</th><td>${v}</td></tr>`;
    return `<div class="row"><button class="btn" data-a="back">رجوع</button></div><h2><span>عمولة المسوّق</span></h2>${monthNav(m)}
      <div class="card"><table><tbody>${line('الباقي له هذا الشهر', sumText(x.left)).replace('<tr>', '<tr class="total">')}${line('كل عمولته مع المكافأة', sumText(x.total))}${line('دفعته له', sumText(x.paid))}
        ${p.need ? line('زبائن جدد دفعوا هذا الشهر', `${x.news} من ${p.need}`) + line('المكافأة', x.bonus ? sumText({ JOD: x.bonus }) : '0') : ''}${owed.map(o => line(`<span class="when">باقي له من ${monthName(o.m)}</span>`, sumText(o.left))).join('')}</tbody></table>${state}
        ${Object.keys(x.left).length ? '<div class="row"><button class="btn main" data-a="comm-paid">دفعتها له</button></div>' : ''}</div>
      ${x.rows.length ? `<table class="card comm"><thead><tr><th scope="col">الزبون</th><th scope="col">الأجر</th><th scope="col">من جلبه</th><th scope="col">عمولته</th></tr></thead><tbody>${x.rows.map(r => `<tr><th scope="row"><span class="who">${badge(r.c.id)}<span>${esc(r.c.name)}</span></span></th><td>${r.fee ? `${money(r.fee)} <small>${L.CUR[r.fc]}</small>` : '<small>لم يُكتب</small>'}</td>
        <td><select data-by="${esc(r.c.id)}" aria-label="من جلب ${esc(r.c.name)}">${Object.entries({ ...BY, '': 'بلا عمولة' }).map(([k, n]) => `<option value="${k}" ${k === r.k ? 'selected' : ''}>${n}</option>`).join('')}</select></td><td>${r.paid && r.fee ? `${money(r.sum)} <small>${money(r.rate)}%</small>` : '<small>لم يدفع بعد</small>'}</td></tr>`).join('')}</tbody></table>` : '<div class="card empty">لا يوجد زبون محسوب للمسوّق في هذا الشهر.</div>'}
      <div class="card"><label class="f"><span>أضف زبونًا جاء عن طريق المسوّق</span><select id="by-new"><option value="">اختر الزبون</option>${free.map(c => `<option value="${esc(c.id)}">${esc(c.name)}</option>`).join('')}</select></label>
        <div class="row">${Object.entries(BY).map(([k, n]) => `<button class="btn" data-a="comm-add" data-k="${k}">${n}</button>`).join('')}</div><p class="mute">تُحسب عمولته من ${monthName(m)}. العمولة على أجرك فقط، وبعد أن تضع «استلمت» للزبون في الحسابات.</p></div>
      <details class="card" data-open="plan" ${ui.open.has('plan') ? 'open' : ''}><summary>تعديل النسب والمكافأة</summary><p class="mute">التعديل يسري من ${monthName(m)} وما بعده، ولا يغيّر الشهور السابقة. الصفر في عدد الأشهر أو عدد الزبائن يوقف القاعدة.</p>
        ${PLAN.map(([k, n, max]) => `<label class="f"><span>${n}</span><input type="text" inputmode="decimal" autocomplete="off" data-plan="${k}" data-max="${max}" value="${p[k]}"></label>`).join('')}</details>`;
  }
  function savePlan(e) {
    const k = e.dataset.plan, v = L.num(e.value), whole = k === 'idle' || k === 'need';
    if (v === null || Number.isNaN(v) || v > +e.dataset.max || (whole && v % 1)) { e.setAttribute('aria-invalid', 'true'); return toast(whole ? 'اكتب عددًا صحيحًا' : `اكتب رقمًا من 0 إلى ${e.dataset.max}`); }
    doOps({ t: 'commPlan', m: ui.month, patch: { [k]: v } }); toast('حُفظ التعديل');
  }
  V.money = () => {
    const m = ui.month || (ui.month = today().slice(0, 7));
    if (ui.comm) return commPage(m);
    return `${monthNav(m)}
      <div class="card" id="sums">${sums()}</div><button class="btn wide" data-a="comm">عمولة المسوّق</button>
      <div class="find"><input type="search" id="mq" value="${esc(ui.mq)}" placeholder="ابحث عن زبون" aria-label="ابحث عن زبون"></div><p class="card empty" id="mq0" hidden>لا يوجد زبون بهذا الاسم.</p>
      <table class="card accounts"><thead><tr><th scope="col">الزبون</th><th scope="col">أجري الشهري</th><th scope="col" class="mid">استلمت <small>ويوم الاستحقاق</small></th><th scope="col">المدين الكلي</th><th scope="col">طلبه فيسبوك</th></tr></thead>
      <tbody>${L.moneyClients(st, m).map(c => moneyRow(c, m)).join('')}</tbody></table>`;
  };

  function login() {
    return `<form class="card login" id="login"><label class="f"><span>البريد الإلكتروني</span><input type="email" id="l-email" autocomplete="username" dir="ltr" required value="${esc(store.get('who', ''))}"></label>
      <label class="f"><span>كلمة المرور</span><input type="password" id="l-pass" autocomplete="current-password" dir="ltr" required></label>
      <button class="btn main wide" type="submit">دخول</button><p class="when" id="l-err" role="alert"></p></form>`;
  }
  const firstTime = () => `<div class="card"><h3>لا توجد بيانات في هذا الحساب بعد</h3>${cfg
    ? '<p>هذا الجهاز مربوط ببياناتك القديمة. انقلها مرة واحدة، ثم ادخل من أي جهاز.</p><button class="btn main" data-a="import">نقل بياناتي</button>'
    : '<p>إذا كانت لك بيانات سابقة، فسجّل الدخول أولًا من الجهاز الذي كنت تعمل عليه حتى تُنقل.</p><button class="btn" data-a="recheck">تحقق مرة أخرى</button> <button class="btn" data-a="blank">البدء من الصفر</button>'}
    <p class="when" id="i-err" role="alert"></p><button class="btn small" data-a="logout">خروج</button></div>`;
  async function signIn() {
    const b = $('#login button'), email = $('#l-email').value.trim().toLowerCase(), password = $('#l-pass').value;
    b.disabled = true; $('#l-err').textContent = '';
    try {
      const x = await sbFetch('/auth/v1/token?grant_type=password', { method: 'POST', body: JSON.stringify({ email, password }) });
      if (store.get('uid', x.user.id) !== x.user.id) { base = null; pending = []; ['base', 'pending', 'leadDays', 'calls', 'share'].forEach(k => localStorage.removeItem('crm.' + k)); calls = {}; share = undefined; }
      keep(x); store.set('uid', x.user.id); store.set('who', email);
      st = view(); fresh = false; sync = { s: 'idle', at: null, err: '' }; ui.tab = 'today'; render(); scrollTo(0, 0); syncNow();
    } catch (e) {
      b.disabled = false;
      $('#l-err').textContent = e.code === 429 ? 'محاولات كثيرة، انتظر دقائق ثم حاول' : e.code === 400 ? 'البريد أو كلمة المرور غير صحيحة' : e.message;
    }
  }
  async function start(get) {
    document.querySelectorAll('#main button').forEach(b => { b.disabled = true; });
    try {
      const data = L.clean(await get());
      await supa.push(data, undefined);
      cfg = null; localStorage.removeItem('crm.cfg');      // لم نعد نحتاج مفتاح GitHub على هذا الجهاز
      base = data; store.set('base', base); fresh = false; st = view(); render(); syncNow();
    } catch (e) {
      if (e.code === 409) { fresh = false; render(); return syncNow(); }       // البيانات موجودة من جهاز آخر
      render(); $('#i-err').textContent = e.message;
    }
  }

  function connect() {
    const owner = (location.hostname.match(/^([\w-]+)\.github\.io$/) || [])[1] || '';
    const url = 'https://github.com/settings/personal-access-tokens/new?name=crm&expires_in=366&contents=write';
    return `<div class="card"><h3>ربط هذا الجهاز (مرة واحدة)</h3><ol>
      <li><a href="${url}" target="_blank" rel="noopener">افتح صفحة إنشاء المفتاح في GitHub</a>. الاسم والمدة والصلاحية معبّأة مسبقًا.</li>
      <li>تحت Repository access اختر <b>Only select repositories</b>، ثم اختر المستودع الخاص بالبيانات فقط.</li>
      <li>اضغط <b>Generate token</b>، وانسخ المفتاح، والصقه هنا.</li></ol>
      <label class="f"><span>المفتاح</span><input type="password" id="t-token" autocomplete="off" dir="ltr"></label>
      <div class="row"><label class="f grow"><span>حساب GitHub</span><input type="text" id="t-owner" dir="ltr" value="${esc(owner)}"></label>
      <label class="f grow"><span>مستودع البيانات</span><input type="text" id="t-repo" dir="ltr" value="clients-crm-data"></label></div>
      <button class="btn main" data-a="connect">ربط</button><p class="when" id="t-err" role="alert"></p>
      <p class="mute">يُحفظ المفتاح في هذا المتصفح فقط. لا ترسله لأحد، ولا تستخدمه على جهاز مشترك.</p></div>`;
  }

  function render() {
    head();
    $('#nav').hidden = !linked() || fresh;
    $('#main').innerHTML = !linked() ? (SB ? login() : connect()) : fresh ? firstTime() : V[ui.tab]();
    if ($('#mq')) findMoney();
    if ($('#tq')) findToday();
    $('#nav').innerHTML = [['today', 'اليوم'], ['clients', 'الزبائن'], ['setup', 'الأيام'], ['money', 'الحسابات'], ['leads', 'جلب الزبائن']].map(([k, n]) => `<button data-a="tab" data-k="${k}" ${ui.tab === k ? 'aria-current="page"' : ''}>${n}</button>`).join('');
  }
  let toastT, undo = null;
  function toast(text, undoOps) {
    undo = undoOps || null;
    $('#toast').innerHTML = `<span>${esc(text)}</span>${undo ? '<button data-a="undo">تراجع</button>' : ''}`;
    $('#toast').className = 'on'; clearTimeout(toastT); toastT = setTimeout(() => { $('#toast').className = ''; }, 6000);
  }

  /* ---------- الأفعال ---------- */
  const setDays = (rid, c, k, days, title) => ({ t: 'rule', r: rid, c: c || null, kind: baseKind(k), days, title: title || (st.kinds || {})[k], from: today() });
  const follow = (ids, on, k = ui.kind) => {
    const set = v => ids.map(c => setDays(`${c}.${k}`, c, k, v ? [0, 1, 2, 3, 4, 5, 6] : []));
    doOps(...set(on)); toast(on ? 'حُفظ. تظهر المتابعة في صفحة اليوم' : 'أُلغيت المتابعة', set(!on));
  };
  async function copy(text) {
    try { await navigator.clipboard.writeText(text); }
    catch {                                      // متصفح لا يسمح بالنسخ المباشر
      const t = document.createElement('textarea'); t.value = text; document.body.append(t); t.select(); document.execCommand('copy'); t.remove();
    }
  }
  const flip = (set, x) => (set.has(x) ? set.delete(x) : set.add(x));
  /* بعد حفظ الأيام: متى ستظهر المهمة؟ */
  const told = rid => {
    const r = st.rules[rid], d = r && L.nextDate(st, r, today()), n = r ? L.title(r) : '';
    toast(!d ? `بدون أيام: لن تظهر «${n}»` : d === today() ? `حُفظ. تظهر «${n}» اليوم` : `حُفظ. تظهر «${n}» يوم ${fmt(d)}`);
  };
  /* من رجع بعد غياب لا تظهر له مهام متأخرة عن فترة غيابه */
  const revive = c => ({ t: 'client', id: c.id, patch: { gone: null, active: true, ...(c.gone < today() ? { since: today() } : {}) } });
  const delRule = r => { const rule = L.clone(st.rules[r]); ui.confirm = ''; doOps({ t: 'ruleDel', r }); toast('حُذفت المهمة نهائيًا', [{ t: 'ruleSet', r, rule }]); };
  const markOp = (el, s) => el.dataset.once ? { t: 'onceMark', id: el.dataset.id, s, on: today() } : { t: 'mark', d: el.dataset.d, r: el.dataset.id, s };
  const squash = x => x.trim().replace(/\s+/g, ' ');
  const lines = text => [...new Set(text.split('\n').map(squash).filter(Boolean))].map(x => x.slice(0, 200));
  const kindOf = x => types().find(k => kname(k) === x) || 'custom';
  const A = {
    tab: e => { ui.tab = e.dataset.k; ui.tq = ''; ui.client = null; ui.links = false; ui.comm = false; ui.kf = null; ui.confirm = ''; render(); scrollTo(0, 0); if (ui.tab === 'leads' && sync.s === 'ok') leadKey().then(() => fetchLeads(true)); },
    sync: () => syncNow(),
    ad: e => {                                   // إعلان ممول شغال: يلوّن سطر الزبون دون إعادة رسم الجدول
      const on = e.getAttribute('aria-pressed') !== 'true', op = { t: 'client', id: e.dataset.id, patch: { ad: on || null } };
      pending.push(op); store.set('pending', pending); L.apply(st, op);
      e.setAttribute('aria-pressed', on); e.closest('tr').classList.toggle('live', on); schedule(1800);
    },
    'note-add': e => addNote(e.previousElementSibling),
    by: e => { ui.by = e.dataset.k; render(); },
    toggle: e => { const on = e.getAttribute('aria-pressed') === 'true'; const back = markOp(e, null); doOps(markOp(e, on ? null : 'd')); if (!on) toast('تم الإنجاز', [back]); },
    del: e => {
      const { id, d } = e.dataset;
      if (!e.dataset.once) { const k = `del ${id} ${d}`; ui.confirm = ui.confirm === k ? '' : k; return render(); }
      const o = { ...st.once[id] }, back = [{ t: 'once', id, c: o.c, kind: o.kind, title: o.title, date: o.date }];
      if (o.s) back.push({ t: 'onceMark', id, s: o.s, on: o.on });
      doOps({ t: 'onceDel', id }); toast('حُذفت المهمة', back);
    },
    'del-day': e => { const { id, d } = e.dataset, s = (st.log[d] || {})[id] || null; ui.confirm = ''; doOps({ t: 'mark', d, r: id, s: 's' }); toast('حُذفت لهذا اليوم', [{ t: 'mark', d, r: id, s }]); },
    'del-all': e => delRule(e.dataset.id),
    'del-no': () => { ui.confirm = ''; render(); },
    'skip-late': () => {
      if (ui.confirm !== 'late') { ui.confirm = 'late'; return render(); }
      ui.confirm = '';
      const ts = L.overdue(st, today()), f = s => ts.map(t => t.once ? { t: 'onceMark', id: t.id, s, on: today() } : { t: 'mark', d: t.date, r: t.id, s });
      doOps(...f('s')); toast('حُذف المتأخر', f(null));
    },
    'debt-paid': e => {
      const c = e.dataset.c, b = L.debtOf(st, c);
      debtOps(c, ...b.open.map(x => row({ ...x, p: 1 }, c)));
      toast(`سُجّل أنك دفعت ${money(b.due)}`, b.open.map(x => row(x, c)));
    },
    'prep-sent': e => doOps({ t: 'prep', d: e.dataset.d, c: e.dataset.c, patch: { sent: e.getAttribute('aria-pressed') !== 'true' } }),
    'prep-all': e => {
      const d = e.dataset.d, f = sent => L.prepFor(st, today()).filter(x => x.date === d && !x.sent).map(x => ({ t: 'prep', d, c: x.c, patch: { sent } })), back = f(false);
      doOps(...f(true)); toast('سُجّل أنك أرسلتها للمصمم', back);
    },
    'prep-copy': async e => {
      const d = e.dataset.d, all = L.prepFor(st, today()).filter(x => x.date === d), left = all.filter(x => !x.sent), list = left.length ? left : all;
      const none = list.filter(x => !x.idea).length;
      await copy(`منشورات ${fmt(d)}:\n${list.map((x, i) => `${i + 1}. ${cname(x.c)}${x.idea ? `: ${x.idea}` : ''}`).join('\n')}`);
      toast(none ? `نُسخت القائمة، وفيها ${none} بدون فكرة` : 'نُسخت القائمة. الصقها للمصمم');
    },
    'kind-form': e => { ui.kf = e.dataset.k; render(); const i = $('#k-name'); i.scrollIntoView({ block: 'center' }); i.focus(); },
    'kind-close': () => { ui.kf = null; render(); },
    'kind-save': () => {
      const name = squash($('#k-name').value), id = ui.kf || uid('k');
      if (!name) return toast('اكتب اسم النوع');
      if (types().some(k => k !== id && L.norm(kname(k)) === L.norm(name))) return toast('هذا النوع موجود');
      const made = !ui.kf;
      ui.kf = null; if (ui.tab === 'setup') ui.kind = id;
      doOps({ t: 'kind', id, name }); toast(made ? `أُضيف «${name}». اختر الزبائن أو الأيام` : 'تغيّر الاسم');
    },
    'kind-ask': e => { const k = `kind ${e.dataset.k}`; ui.confirm = ui.confirm === k ? '' : k; render(); },
    'kind-del': e => {
      const id = e.dataset.k, name = kname(id);
      const back = [{ t: 'kind', id, name }, ...Object.keys(st.rules).filter(r => L.typeOf(st, r) === id).map(r => ({ t: 'ruleSet', r, rule: L.clone(st.rules[r]) }))];
      ui.confirm = ''; ui.kf = null; ui.kind = 'post'; doOps({ t: 'kindDel', id }); toast(`حُذف نوع «${name}»`, back);
    },
    'share-new': async e => {
      const name = squash($('#s-name').value), token = btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(33)))).replace(/\+/g, '-').replace(/\//g, '_');
      if (!name) return toast('اكتب اسمه أولًا');
      e.disabled = true;
      try { await rest('/rest/v1/crm_share', { method: 'POST', body: JSON.stringify({ token, name }) }); share = { token, name }; store.set('share', share); document.activeElement.blur(); render(); toast('أُنشئ الرابط. انسخه وأرسله له'); }
      catch (x) { e.disabled = false; toast(x.code === 409 ? 'يوجد رابط يعمل. حدّث الصفحة' : x.message); fetchCalls(); }
    },
    'share-copy': async () => { await copy(callLink()); toast('نُسخ الرابط'); },
    'share-stop': async () => {
      if (ui.confirm !== 'share') { ui.confirm = 'share'; return render(); }
      ui.confirm = '';
      try { await rest(`/rest/v1/crm_share?owner=eq.${ses.uid}`, { method: 'DELETE' }); share = null; store.set('share', null); render(); toast('توقف الرابط، ولم يعد يفتح'); }
      catch (x) { render(); toast(`لم يتوقف الرابط. ${x.message}`); }
    },
    'lead-copy': async e => { const x = st.leads[e.dataset.id]; await copy(x.s === 'sent' ? x.follow || x.msg : x.msg); toast('نُسخت الرسالة'); },
    'lead-set': e => {
      const { id, s } = e.dataset, was = st.leads[id].s;
      doOps({ t: 'leadSet', id, patch: { s } }); toast(LEAD[s], [{ t: 'leadSet', id, patch: { s: was } }]);
    },
    'lead-won': e => {
      const x = st.leads[e.dataset.id], old = byName(x.name), id = old ? old.id : uid('c');
      const notes = [`الهاتف: ${x.phone}`, x.source].join('\n');
      ui.tab = 'clients'; ui.client = id;
      doOps(...(old ? [] : [{ t: 'client', id, patch: { name: x.name, country: 'الأردن', notes } }]), { t: 'leadSet', id: x.id, patch: { s: 'won' } });
      scrollTo(0, 0); toast('صار زبونًا. حدّد أيامه وأجره');
    },
    undo: () => { if (undo) doOps(...undo); undo = null; $('#toast').className = ''; },
    kind: e => { ui.kind = e.dataset.k; ui.kf = null; ui.confirm = ''; ui.picked.clear(); render(); },
    day: e => {
      const { id, c, k } = e.dataset, i = +e.dataset.i, cur = new Set((L.lastPlan(st.rules[id]) || {}).days || []);
      flip(cur, i); doOps(setDays(id, c, k, [...cur])); told(id);
    },
    'follow-all': () => follow(st.clients.filter(c => c.active && !L.hasPlan(planOf(c.id, ui.kind))).map(c => c.id), true),
    'bulk-day': e => {
      const i = +e.dataset.i, add = e.getAttribute('aria-pressed') !== 'true', k = ui.kind, ids = [...ui.picked];
      doOps(...ids.map(c => { const cur = new Set((L.lastPlan(st.rules[`${c}.${k}`]) || {}).days || []); add ? cur.add(i) : cur.delete(i); return setDays(`${c}.${k}`, c, k, [...cur]); }));
      told(`${ids[0]}.${k}`);
    },
    stop: e => delRule(e.dataset.id),
    preset: e => { const k = ui.kind, d = PRESETS[+e.dataset.i][1], ids = [...ui.picked]; doOps(...ids.map(c => setDays(`${c}.${k}`, c, k, d))); told(`${ids[0]}.${k}`); },
    'pick-all': () => { const b = [...document.querySelectorAll('[data-pick]')], all = b.every(x => x.checked); b.forEach(x => all ? ui.picked.delete(x.dataset.pick) : ui.picked.add(x.dataset.pick)); render(); },
    open: e => { ui.kf = null; ui.tab = 'clients'; ui.client = e.dataset.id; render(); scrollTo(0, 0); },
    comm: () => { ui.comm = true; render(); scrollTo(0, 0); },
    'comm-add': e => { const id = $('#by-new').value; if (!id) return toast('اختر الزبون أولًا'); setBy(id, e.dataset.k); },
    'comm-paid': () => {
      const m = ui.month, old = ((st.comm || {}).paid || {})[m] || null;
      doOps({ t: 'commPaid', m, v: { ...old, ...L.commOf(st, m).total } }); toast('سُجّل أنك دفعت العمولة', [{ t: 'commPaid', m, v: old }]);
    },
    back: () => { if (ui.comm) ui.comm = false; else ui.client ? ui.client = null : ui.links = false; render(); },
    links: () => { ui.links = true; render(); scrollTo(0, 0); },
    group: e => { ui.group = e.dataset.k; render(); },
    'new-client': () => { const id = uid('c'); ui.client = id; doOps({ t: 'client', id, patch: { name: 'زبون جديد' } }); $('#f-name').select(); },
    'save-client': e => { const name = $('#f-name').value.trim(); if (!name) return toast('اكتب اسم الزبون'); doOps({ t: 'client', id: e.dataset.id, patch: { name, group: $('#f-group').value.trim(), country: $('#f-country').value.trim(), notes: $('#f-notes').value.trim() } }); toast('تم الحفظ'); },
    'client-ask': e => { const k = `client ${e.dataset.id}`; ui.confirm = ui.confirm === k ? '' : k; render(); },
    'client-del': e => {
      const c = L.findClient(st, e.dataset.id);
      ui.confirm = ''; ui.client = null; ui.picked.delete(c.id);
      doOps({ t: 'clientDel', id: c.id }); toast(`حُذف «${c.name}» نهائيًا`);
    },
    active: e => doOps({ t: 'client', id: e.dataset.id, patch: L.findClient(st, e.dataset.id).active ? { active: false } : { active: true, since: today() } }),
    month: e => { ui.month = L.addMonth(ui.month, +e.dataset.i); render(); },
    import: () => start(async () => (await github.pull()).data),
    blank: () => start(async () => L.empty()),
    recheck: () => { fresh = false; render(); syncNow(); },
    'new-task': () => { ui.add = newAdd(ui.tab === 'clients' ? ui.client : null); ui.tab = 'add'; render(); scrollTo(0, 0); $(ui.add.name ? '#a-text' : '#a-name').focus(); },
    'a-day': e => { flip(ui.add.days, +e.dataset.i); render(); },
    'a-cancel': () => { ui.tab = ui.add.back; ui.add = null; render(); },
    'c-tasks': e => {
      const ops = lines($('#c-tasks').value).map(x => ({ t: 'once', id: uid('o'), c: e.dataset.id, kind: baseKind(kindOf(x)), title: x, date: today() }));
      if (!ops.length) return toast('اكتب مهمة واحدة على الأقل');
      document.activeElement.blur(); doOps(...ops); toast('حُفظت، وتظهر في صفحة اليوم', ops.map(o => ({ t: 'onceDel', id: o.id })));
    },
    'a-save': () => {
      const a = ui.add, name = squash(a.name), tasks = lines(a.text);
      if (!name) return toast('اكتب اسم الزبون');
      if (!tasks.length) return toast('اكتب مهمة واحدة على الأقل');
      if (a.when === 'date' && !a.date) return toast('اختر التاريخ');
      if (a.when === 'days' && !a.days.size) return toast('اختر يومًا واحدًا على الأقل');
      const ops = [], old = byName(name);
      let c = null;
      if (L.norm(name) !== L.norm(GENERAL)) {
        c = old ? old.id : uid('c');
        if (!old) ops.push({ t: 'client', id: c, patch: { name } });
        else if (old.gone) ops.push(revive(old));
        else if (!old.active) ops.push({ t: 'client', id: c, patch: { active: true, since: today() } });
      }
      for (const x of tasks) {
        const k = kindOf(x);
        if (a.when !== 'days') { ops.push({ t: 'once', id: uid('o'), c, kind: baseKind(k), title: x, date: a.when === 'today' ? today() : a.date }); continue; }
        if (k === 'custom' || !c) { ops.push(setDays(uid('x'), c, k, [...a.days], x)); continue; }
        const r = `${c}.${k}`, p = L.lastPlan(st.rules[r]);      // نضيف للأيام الموجودة ولا نمسحها
        ops.push({ ...setDays(r, c, k, [...new Set([...((p && p.days) || []), ...a.days])]), ...(L.hasPlan(p) && p.from > today() ? { from: p.from } : {}) });
      }
      ui.tab = a.back; ui.add = null; doOps(...ops); scrollTo(0, 0);
      toast(c && !old ? 'حُفظت المهام، وأُضيف الزبون' : 'حُفظت المهام');
    },
    'del-once': e => { const id = e.dataset.id, o = st.once[id]; doOps({ t: 'onceDel', id }); toast('حُذفت', [{ t: 'once', id, c: o.c, kind: o.kind, title: o.title, date: o.date }]); },
    connect: async e => {
      const c = { token: $('#t-token').value.trim(), owner: $('#t-owner').value.trim(), repo: $('#t-repo').value.trim() };
      if (!c.token || !c.owner || !c.repo) { $('#t-err').textContent = 'املأ الخانات الثلاث.'; return; }
      e.disabled = true; $('#t-err').textContent = '';
      try { const r = await github.pull(c); cfg = c; base = r.data; store.set('cfg', cfg); store.set('base', base); st = view(); sync = { s: 'ok', at: new Date(), err: '' }; render(); }
      catch (x) { e.disabled = false; $('#t-err').textContent = x.message; }
    },
    logout: async () => {
      if (ui.confirm !== 'logout') { ui.confirm = 'logout'; return render(); }
      ui.confirm = '';
      if (pending.length) await syncNow();
      if (pending.length) { render(); return toast('توجد تعديلات لم تُحفظ بعد، لم أسجّل الخروج'); }
      if (SB && ses) sbFetch('/auth/v1/logout?scope=local', { method: 'POST' }, ses.at).catch(() => {});
      ['ses', 'cfg', 'base', 'pending', 'who', 'leadDays', 'calls', 'share'].forEach(k => localStorage.removeItem('crm.' + k)); calls = {}; share = undefined; ses = cfg = base = null; st = L.empty(); ui.tab = 'today'; render();
    },
  };
  document.addEventListener('click', ev => { const e = ev.target.closest('[data-a]'); if (e && A[e.dataset.a]) A[e.dataset.a](e); });
  /* الكلي: كتابة رقم تجعله هو الباقي. ما طلبه فيسبوك: يُخصم ويبقى ظاهرًا حتى الضغط على «دفعت» */
  function debtOps(c, ...ops) {
    pending.push(...ops); store.set('pending', pending); ops.forEach(o => L.apply(st, o));
    const b = L.debtOf(st, c), at = k => [...document.querySelectorAll(k)].find(x => x.dataset.c === c);
    if (ui.tab === 'money' && at('[data-debt=all]')) {
      at('[data-debt=all]').value = b.list.length ? b.left : ''; at('[data-debt=now]').value = b.due || ''; at('[data-a=debt-paid]').hidden = !b.due; $('#sums').innerHTML = sums();
    }
    schedule(1800);
    return b;
  }
  function saveDebt(e) {
    const { debt: f, c } = e.dataset, b = L.debtOf(st, c);
    if (f === 'cur') return debtOps(c, { t: 'debtCur', c, cur: e.value });
    const v = L.num(e.value);
    if (Number.isNaN(v)) { e.setAttribute('aria-invalid', 'true'); return toast('اكتب رقمًا صحيحًا'); }
    e.removeAttribute('aria-invalid');
    if (f === 'now') return setDue(c, b, v || 0);
    const a = Math.round(((v || 0) - b.left) * 100) / 100, id = uid('d');
    if (!a) return debtOps(c);
    const r = debtOps(c, { t: 'debt', c, id, e: { d: today(), k: 'in', a } });
    toast(`المدين الكلي الآن ${money(r.left)}`, [{ t: 'debt', c, id, e: null }]);
  }
  /* المطلوب دفعه: مبلغ واحد مفتوح. تعديله يصحح الخصم نفسه ولا يخصم مرة ثانية */
  const row = ({ id, ...e }, c) => ({ t: 'debt', c, id, e });
  function setDue(c, b, v) {
    if (v === b.due) return debtOps(c);
    const first = b.open[0] || { id: uid('d'), d: today(), k: 'out' };
    const r = debtOps(c, ...b.open.slice(1).map(x => ({ t: 'debt', c, id: x.id, e: null })), v ? row({ ...first, a: v }, c) : { t: 'debt', c, id: first.id, e: null });
    toast(r.left < 0 ? `انتبه: المطلوب أكثر من المدين بـ ${money(-r.left)}` : `الباقي من المدين الكلي ${money(r.left)}`, b.open.length ? b.open.map(x => row(x, c)) : [{ t: 'debt', c, id: first.id, e: null }]);
  }
  /* يُحفظ دون إعادة رسم الصفحة، حتى يلصق المستخدم الروابط واحدًا بعد الآخر */
  function saveGpt(e) {
    const url = L.gptLink(e.value), id = e.dataset.gpt;
    if (url === null) { e.setAttribute('aria-invalid', 'true'); return toast('هذا ليس رابط ChatGPT. انسخ الرابط من chatgpt.com'); }
    e.removeAttribute('aria-invalid'); e.value = url;
    const op = { t: 'client', id, patch: { gpt: url } };
    pending.push(op); store.set('pending', pending); L.apply(st, op);
    const a = document.querySelector(`[data-gpt-open="${CSS.escape(id)}"]`); a.hidden = !url; a.href = url || '#';
    schedule(1800); toast(url ? 'حُفظ الرابط' : 'حُذف الرابط');
  }
  const markDue = id => { const x = [...document.querySelectorAll('[data-due]')].find(x => x.dataset.due === id); if (x) x.classList.toggle('when', L.feeDue(st, ui.month, L.findClient(st, id), today())); };
  /* قيم الحسابات تُحفظ دون إعادة رسم الصفحة، حتى لا يضيع مكان الكتابة */
  function saveMoney(e) {
    const { m: f, c } = e.dataset;
    let v = f === 'paid' ? e.checked : f === 'fc' ? e.value : L.num(e.value);
    if (Number.isNaN(v)) { e.setAttribute('aria-invalid', 'true'); return toast('اكتب رقمًا صحيحًا'); }
    e.removeAttribute('aria-invalid');
    if (f === 'fee' && v === null) v = 0;        // مسح الأجر يوقفه من هذا الشهر
    if (typeof v === 'number') e.value = v;
    const op = { t: 'money', m: ui.month, c, patch: { [f]: v } };
    pending.push(op); store.set('pending', pending); L.apply(st, op);
    markDue(c);
    $('#sums').innerHTML = sums(); schedule(1800);
  }
  document.addEventListener('submit', ev => { ev.preventDefault(); if (ev.target.id === 'login') signIn(); });
  document.addEventListener('change', ev => {
    const e = ev.target;
    if (e.dataset.m) return saveMoney(e);
    if (e.dataset.due) {
      const op = { t: 'client', id: e.dataset.due, patch: { due: +e.value || null } };
      pending.push(op); store.set('pending', pending); L.apply(st, op); markDue(op.id);
      schedule(1800); return toast(e.value ? `يوم الاستحقاق: ${e.value} من كل شهر` : 'حُذف يوم الاستحقاق');
    }
    if (e.dataset.by) return setBy(e.dataset.by, e.value);
    if (e.dataset.plan) return savePlan(e);
    if (e.dataset.gpt) return saveGpt(e);
    if (e.dataset.what) {
      const op = L.whatOp(e.dataset.d, e.dataset.what, squash(e.value));
      pending.push(op); store.set('pending', pending); L.apply(st, op); return schedule(1800);
    }
    if (e.dataset.note) {
      const op = { t: 'note', d: e.dataset.d, r: e.dataset.note, n: [...e.parentNode.children].map(x => squash(x.value)).filter(Boolean).join('\n') };
      pending.push(op); store.set('pending', pending); L.apply(st, op); return schedule(1800);
    }
    if (e.dataset.idea) {                        // دون إعادة رسم، حتى تكتب فكرة بعد أخرى
      const op = { t: 'prep', d: e.dataset.d, c: e.dataset.idea, patch: { idea: squash(e.value) } };
      pending.push(op); store.set('pending', pending); L.apply(st, op); return schedule(1800);
    }
    if (e.dataset.debt) return saveDebt(e);
    if (e.dataset.follow) return follow([e.dataset.follow], e.checked);
    if (e.dataset.pick) { e.checked ? ui.picked.add(e.dataset.pick) : ui.picked.delete(e.dataset.pick); render(); }
    if (e.id === 'a-when') { ui.add.when = e.value; render(); }
    if (e.id === 'a-date') ui.add.date = e.value;
  });
  document.addEventListener('input', ev => { if (ev.target.id === 'tq') { ui.tq = ev.target.value; findToday(); } if (ev.target.id === 'mq') { ui.mq = ev.target.value; findMoney(); } if (ev.target.id === 'a-name') { ui.add.name = ev.target.value; $('#a-who').innerHTML = who(ui.add.name); } if (ev.target.id === 'a-text') ui.add.text = ev.target.value; if (ev.target.id === 'q') { ui.q = ev.target.value; const p = ev.target.selectionStart; render(); const q = $('#q'); q.focus(); q.setSelectionRange(p, p); } });

  /* Enter يفتح ملاحظة جديدة بدل سطر داخل الملاحظة نفسها */
  document.addEventListener('keydown', ev => { const e = ev.target; if (ev.key === 'Enter' && !ev.isComposing && e.dataset && e.dataset.note) { ev.preventDefault(); addNote(e.parentNode); } });
  document.addEventListener('toggle', ev => { const k = ev.target.dataset && ev.target.dataset.open; if (k) ev.target.open ? ui.open.add(k) : ui.open.delete(k); }, true);

  let shown = today();
  const wake = () => { if (document.hidden) return; if (shown !== today()) { if (ui.month === shown.slice(0, 7)) ui.month = today().slice(0, 7); shown = today(); if (!typing()) render(); } syncNow(); };
  document.addEventListener('visibilitychange', wake);
  addEventListener('online', wake);
  addEventListener('pageshow', e => { if (e.persisted) wake(); });
  setInterval(wake, 60000);
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
  render(); syncNow();
})();
