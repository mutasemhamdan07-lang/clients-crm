-- صفحة المكالمات: رابط خاص لشخص يتصل بالأرقام. لا حساب له، ولا يصل إلى أي جدول.
-- الرابط يمر من الدالتين أدناه فقط: قراءة أرقام «جلب الزبائن»، وكتابة نتيجة المكالمة.
-- يُشغَّل بعد crm.sql، ولا يغيّر أي جدول آخر، ويمكن تشغيله أكثر من مرة.
create table if not exists public.crm_share (
  owner uuid primary key default auth.uid() references auth.users(id) on delete cascade,
  token text not null unique check (length(token) >= 43),
  name text not null default '' check (length(name) <= 60),
  created_at timestamptz not null default now()
);
create table if not exists public.crm_calls (
  owner uuid not null references auth.users(id) on delete cascade,
  lead text not null check (length(lead) <= 60),
  r text not null check (r in ('date', 'later', 'none', 'no')),
  d date,
  h time,
  note text not null default '' check (length(note) <= 500),
  at timestamptz not null default now(),
  primary key (owner, lead),
  check (r not in ('date', 'later') or d is not null)
);
alter table public.crm_share enable row level security;
alter table public.crm_calls enable row level security;
revoke all on public.crm_share, public.crm_calls from anon, authenticated;
grant select, insert, delete on public.crm_share to authenticated;
grant select on public.crm_calls to authenticated;

drop policy if exists crm_share_select on public.crm_share;
drop policy if exists crm_share_insert on public.crm_share;
drop policy if exists crm_share_delete on public.crm_share;
drop policy if exists crm_calls_select on public.crm_calls;
-- لا رابط إلا لمن له بيانات في هذا النظام
create policy crm_share_select on public.crm_share for select to authenticated using (owner = (select auth.uid()));
create policy crm_share_insert on public.crm_share for insert to authenticated with check (owner = (select auth.uid()) and exists (select 1 from public.crm_data c where c.owner = (select auth.uid())));
create policy crm_share_delete on public.crm_share for delete to authenticated using (owner = (select auth.uid()));
create policy crm_calls_select on public.crm_calls for select to authenticated using (owner = (select auth.uid()));

-- الأرقام ونتائجها. تنبيهات التقاطع مع زبون حالي (warn) لا تُرسل. رابط غير صحيح = null
create or replace function public.crm_calls_get(t text) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('leads', coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', l.key, 'date', l.value->'date', 'name', l.value->'name', 'field', l.value->'field', 'area', l.value->'area',
      'phone', l.value->'phone', 'wa', l.value->'wa', 'source', l.value->'source', 'ad', l.value->'ad',
      'seen', l.value->'seen', 'why', l.value->'why', 'msg', l.value->'msg',
      'call', (select jsonb_build_object('r', c.r, 'd', c.d, 'h', to_char(c.h, 'HH24:MI'), 'note', c.note) from public.crm_calls c where c.owner = s.owner and c.lead = l.key)))
    from public.crm_data x, jsonb_each(case when jsonb_typeof(x.data->'leads') = 'object' then x.data->'leads' else '{}'::jsonb end) l
    where x.owner = s.owner and coalesce(l.value->>'s', 'new') in ('new', 'sent', 'yes')), '[]'::jsonb))
  from public.crm_share s where s.token = t
$$;

-- نتيجة مكالمة واحدة. r الفارغة تمسح النتيجة. ترجع false إذا كان الرابط متوقفًا أو الرقم غير موجود
create or replace function public.crm_calls_set(t text, lead_id text, r text, d date, h time, note text) returns boolean
language plpgsql volatile security definer set search_path = '' as $$
declare who uuid;
begin
  select s.owner into who from public.crm_share s join public.crm_data x on x.owner = s.owner
    where s.token = t and x.data->'leads'->lead_id is not null;
  if who is null then return false; end if;
  if crm_calls_set.r is null then
    delete from public.crm_calls c where c.owner = who and c.lead = lead_id;
  else
    insert into public.crm_calls as c (owner, lead, r, d, h, note)
      values (who, lead_id, crm_calls_set.r, crm_calls_set.d, crm_calls_set.h, left(coalesce(crm_calls_set.note, ''), 500))
      on conflict (owner, lead) do update set r = excluded.r, d = excluded.d, h = excluded.h, note = excluded.note, at = now();
  end if;
  return true;
end $$;
revoke all on function public.crm_calls_get(text) from public, anon, authenticated;
revoke all on function public.crm_calls_set(text, text, text, date, time, text) from public, anon, authenticated;
grant execute on function public.crm_calls_get(text) to anon;
grant execute on function public.crm_calls_set(text, text, text, date, time, text) to anon;
notify pgrst, 'reload schema';
