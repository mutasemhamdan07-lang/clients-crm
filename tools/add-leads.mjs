/* يضيف أرقام اليوم إلى صفحة «جلب الزبائن» مشفّرةً بالمفتاح العام في leads/pub.json.
   المستودع عام: لا تُحفظ هنا أي أسماء أو أرقام مقروءة، ولا يفكّها إلا تطبيق صاحبها بعد الدخول.
   الاستخدام: node tools/add-leads.mjs <batch.json> <seen.json>
   batch.json = { "date": "YYYY-MM-DD", "leads": [ حتى 10 ] }، و seen.json سجل خاص خارج المستودع يمنع التكرار. */
import { readFileSync, writeFileSync, existsSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
const L = createRequire(import.meta.url)('../logic.js');

const MAX = 10, KEEP = 14;
const dir = new URL('../leads/', import.meta.url), read = f => JSON.parse(readFileSync(f, 'utf8'));
const stop = why => { console.error('توقفت: ' + why); process.exit(1); };
const [batchFile, seenFile] = process.argv.slice(2);
if (!batchFile || !seenFile) stop('مطلوب ملف الدفعة وملف السجل');
if (!existsSync(new URL('pub.json', dir))) stop('المفتاح العام غير موجود بعد');

const { date, leads } = read(batchFile), seen = existsSync(seenFile) ? read(seenFile) : [];
const index = existsSync(new URL('index.json', dir)) ? read(new URL('index.json', dir)) : [];
if (!/^\d{4}-\d{2}-\d{2}$/.test(date || '') || L.iso(L.parse(date)) !== date) stop('التاريخ غير صحيح');
if (index.includes(date)) stop('دفعة هذا اليوم موجودة');
if (!Array.isArray(leads) || !leads.length || leads.length > MAX) stop(`عدد الأرقام يجب أن يكون من 1 إلى ${MAX}`);

const digits = x => String(x || '').replace(/\D/g, '').replace(/^(00)?962|^0/, '');
const keys = x => [x.id, L.norm(x.name), ...L.phones(x.phone).map(digits)];
const used = new Set(seen.flatMap(keys));
const out = leads.map(raw => {
  const x = L.leadOf({ ...raw, field: raw.field || raw.type, source: raw.source || raw.page, warn: raw.warn || raw.compete, date });
  if (!x) stop(`بيانات ناقصة أو غير صحيحة: ${raw && raw.id}`);
  for (const k of keys(x)) { if (used.has(k)) stop(`مكرر: ${x.id}`); used.add(k); }
  return x;
});

const { subtle } = globalThis.crypto, b64 = b => Buffer.from(b).toString('base64');
const pub = await subtle.importKey('jwk', read(new URL('pub.json', dir)), { name: 'RSA-OAEP', hash: 'SHA-256' }, false, ['encrypt']);
const raw = crypto.getRandomValues(new Uint8Array(32)), iv = crypto.getRandomValues(new Uint8Array(12));
const aes = await subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt']);
const ct = await subtle.encrypt({ name: 'AES-GCM', iv }, aes, new TextEncoder().encode(JSON.stringify(out)));
writeFileSync(new URL(`${date}.json`, dir), JSON.stringify({ k: b64(await subtle.encrypt('RSA-OAEP', pub, raw)), iv: b64(iv), ct: b64(ct) }) + '\n');
const all = [date, ...index].sort().reverse();
for (const d of all.slice(KEEP)) rmSync(new URL(`${d}.json`, dir), { force: true });
writeFileSync(new URL('index.json', dir), JSON.stringify(all.slice(0, KEEP)) + '\n');
writeFileSync(seenFile, JSON.stringify([...seen, ...out.map(x => ({ id: x.id, name: x.name, phone: x.phone, date }))], null, 1) + '\n');
console.log(`أُضيفت ${out.length} ليوم ${date}`);
