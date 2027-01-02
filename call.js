/* صفحة المكالمات: لمن معه الرابط الخاص. ترى أرقام «جلب الزبائن» وتكتب نتيجة كل مكالمة فقط.
   الحماية في supabase/calls.sql، والرمز بعد # لا يُرسل مع عنوان الصفحة. */
(() => {
  'use strict';
  const L = window.L, SB = window.CRM_CONFIG, $ = s => document.querySelector(s);
  const esc = s => String(s === undefined || s === null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const today = () => L.iso(new Date()), token = () => location.hash.slice(1);
  let leads = null, err = '', edit = null, busy = false, toastT;      // edit = { id, r } النموذج المفتوح
  const open = new Set();

  async function rpc(name, body) {
    let r;
    try { r = await fetch(`${SB.url}/rest/v1/rpc/${name}`, { method: 'POST', cache: 'no-store', headers: { apikey: SB.key, 'Content-Type': 'application/json' }, body: JSON.stringify(body) }); }
    catch { throw new Error('لا يوجد اتصال بالإنترنت'); }
    if (!r.ok) throw new Error(`خطأ من الخادم (${r.status})`);
    return r.json();
  }
  async function load() {
    try {
      const x = token() ? await rpc('crm_calls_get', { t: token() }) : null;
      err = x ? '' : 'هذا الرابط متوقف. اطلب رابطًا جديدًا.';
      leads = x ? x.leads.map(l => ({ ...L.leadOf(l), call: l.call })).filter(l => l.id).sort((a, b) => b.date.localeCompare(a.date)) : null;
    } catch (e) { err = e.message; }
    if (!edit) render();
  }
  function toast(text) { $('#toast').innerHTML = `<span>${esc(text)}</span>`; $('#toast').className = 'on'; clearTimeout(toastT); toastT = setTimeout(() => { $('#toast').className = ''; }, 5000); }
  async function save(id, call) {
    if (busy) return;
    busy = true;
    try {
      const ok = await rpc('crm_calls_set', { t: token(), lead_id: id, r: call ? call.r : null, d: (call && call.d) || null, h: (call && call.h) || null, note: (call && call.note) || '' });
      if (ok) { leads.find(x => x.id === id).call = call; edit = null; render(); toast(call ? 'حُفظت النتيجة' : 'مُسحت النتيجة'); }
      else { toast('لم تُحفظ. الرقم أو الرابط لم يعد متاحًا'); edit = null; await load(); }
    } catch (e) { toast(`لم تُحفظ. ${e.message}`); }
    busy = false;
  }

  const link = (url, text, main) => (url ? `<a class="btn ${main ? 'main' : ''}" href="${esc(url)}" target="_blank" rel="noopener noreferrer">${text}</a>` : '');
  function result(x) {
    const id = `data-id="${esc(x.id)}"`;
    if (edit && edit.id === x.id) {
      const c = x.call && x.call.r === edit.r ? x.call : {}, date = edit.r === 'date';
      return `<div class="ask callform"><label class="f"><span>${date ? 'تاريخ الموعد' : 'تاريخ التواصل'}</span><input type="date" id="c-d" min="${today()}" value="${esc(c.d)}"></label>
        <label class="f"><span>الساعة${date ? '' : ' (إن حدّدها)'}</span><input type="time" id="c-h" value="${esc(c.h)}"></label>
        <label class="f"><span>ملاحظة</span><textarea id="c-n" rows="2" maxlength="500">${esc(c.note)}</textarea></label>
        <div class="row"><button class="btn main" data-a="save" ${id}>حفظ</button><button class="btn" data-a="cancel">إلغاء</button></div></div>`;
    }
    return `${x.call ? `<p class="result"><b>${esc(L.callText(x.call))}</b>${x.call.note ? `<br>${esc(x.call.note)}` : ''}</p>` : ''}
      <div class="row acts">${Object.entries({ date: 'رتّبت موعدًا', later: 'تواصل معي لاحقًا', none: 'لم يرد', no: 'غير مهتم' }).map(([r, n]) => `<button class="btn small" data-a="set" ${id} data-r="${r}" aria-pressed="${!!x.call && x.call.r === r}">${n}</button>`).join('')}${x.call ? `<button class="btn small bad" data-a="clear" ${id}>مسح النتيجة</button>` : ''}</div>`;
  }
  const card = x => `<section class="card lead"><h3>${esc(x.name)}</h3><p class="sector">${x.field ? `<b>${esc(x.field)}</b>` : ''}<span class="mute">${esc(x.area)}</span></p>
      <p class="phone"><bdi dir="ltr">${esc(x.phone)}</bdi></p>
      <div class="row">${L.phones(x.phone).map((t, i) => `<a class="btn ${i ? '' : 'main'}" href="tel:${esc(t.replace(/[^+\d]/g, ''))}">${i ? 'الرقم الثاني' : 'اتصال'}</a>`).join('')}${x.wa ? link(`https://wa.me/${x.wa}`, 'واتساب') : ''}</div>
      <details data-open="${esc(x.id)}" ${open.has(x.id) ? 'open' : ''}><summary>تفاصيل تساعدك في المكالمة</summary>${x.why ? `<p><b>لماذا يناسبنا:</b> ${esc(x.why)}</p>` : ''}${x.seen ? `<p><b>ما لاحظناه:</b> ${esc(x.seen)}</p>` : ''}${x.msg ? `<p class="msg">${esc(x.msg)}</p>` : ''}<div class="row">${link(x.source, 'مصدر الرقم')}${link(x.ad, 'إعلانه')}</div></details>
      ${result(x)}</section>`;
  function render() {
    $('#top').innerHTML = `<div class="row between"><h1>المكالمات</h1>${token() ? '<button class="sync" data-a="reload">تحديث</button>' : ''}</div>`;
    if (!leads) { $('#main').innerHTML = `<div class="card empty">${esc(err || 'جارٍ التحميل…')}</div>`; return; }
    const d = today(), of = f => leads.filter(f), r = x => (x.call || {}).r, when = (a, b) => `${a.call.d}${a.call.h || ''}`.localeCompare(`${b.call.d}${b.call.h || ''}`);
    const now = of(x => r(x) === 'later' && x.call.d <= d).sort(when), fresh = of(x => !x.call), none = of(x => r(x) === 'none');
    const part = (name, list, empty) => (list.length || empty ? `<h2><span>${name}${list.length ? ` (${list.length})` : ''}</span></h2>${list.map(card).join('') || `<div class="card empty">${empty}</div>`}` : '');
    const fold = (k, name, list) => (list.length ? `<details class="fold" data-open="${k}" ${open.has(k) ? 'open' : ''}><summary>${name} (${list.length})</summary>${list.map(card).join('')}</details>` : '');
    $('#main').innerHTML = (err ? `<p class="when">${esc(err)}</p>` : '') + part('حان وقت التواصل معهم', now) + part('أرقام لم تتصل بها', fresh, 'لا توجد أرقام جديدة الآن.') +
      fold('date', 'مواعيد', of(x => r(x) === 'date').sort(when)) + fold('later', 'تواصل لاحقًا', of(x => r(x) === 'later' && x.call.d > d).sort(when)) + fold('none', 'لم يردوا', none) + fold('no', 'غير مهتمين', of(x => r(x) === 'no'));
  }

  const A = {
    reload: () => { edit = null; load().then(() => { if (!err) toast('حُدّثت الأرقام'); }); },
    cancel: () => { edit = null; render(); },
    clear: e => save(e.dataset.id, null),
    set: e => { const { id, r } = e.dataset; if (r === 'none' || r === 'no') return save(id, { r }); edit = { id, r }; render(); $('#c-d').focus(); },
    save: e => {
      const d = $('#c-d').value, h = $('#c-h').value, note = $('#c-n').value.trim();
      if (!d) return toast('اختر التاريخ');
      if (edit.r === 'date' && !h) return toast('اكتب ساعة الموعد');
      return save(e.dataset.id, { r: edit.r, d, h, note });
    },
  };
  document.addEventListener('click', ev => { const e = ev.target.closest('[data-a]'); if (e && A[e.dataset.a]) A[e.dataset.a](e); });
  document.addEventListener('toggle', ev => { const k = ev.target.dataset && ev.target.dataset.open; if (k) ev.target.open ? open.add(k) : open.delete(k); }, true);
  document.addEventListener('visibilitychange', () => { if (!document.hidden && !edit) load(); });
  addEventListener('hashchange', () => { leads = null; edit = null; load(); });
  render(); load();
})();
