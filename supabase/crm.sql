-- مهام الزبائن: صف واحد لكل مستخدم، ولا يراه إلا صاحبه.
-- لا يغيّر أي جدول آخر، ويمكن تشغيله أكثر من مرة.
create table if not exists public.crm_data (
  owner uuid primary key default auth.uid() references auth.users(id) on delete restrict,
  data jsonb not null,
  version integer not null default 1,
  updated_at timestamptz not null default now()
);
create table if not exists public.crm_backup (
  owner uuid not null references auth.users(id) on delete restrict,
  day date not null,
  data jsonb not null,
  primary key (owner, day)
);
alter table public.crm_data enable row level security;
alter table public.crm_backup enable row level security;
revoke all on public.crm_data, public.crm_backup from anon, authenticated;
grant select, insert, update on public.crm_data to authenticated;
grant select on public.crm_backup to authenticated;

drop policy if exists crm_data_select on public.crm_data;
drop policy if exists crm_data_insert on public.crm_data;
drop policy if exists crm_data_update on public.crm_data;
drop policy if exists crm_backup_select on public.crm_backup;
create policy crm_data_select on public.crm_data for select to authenticated using (owner = (select auth.uid()));
create policy crm_data_insert on public.crm_data for insert to authenticated with check (owner = (select auth.uid()));
create policy crm_data_update on public.crm_data for update to authenticated using (owner = (select auth.uid())) with check (owner = (select auth.uid()));
create policy crm_backup_select on public.crm_backup for select to authenticated using (owner = (select auth.uid()));

-- نسخة احتياطية: حالة البيانات قبل أول تعديل في كل يوم، ونحتفظ بآخر 60 يومًا
create or replace function public.crm_keep_backup() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.crm_backup (owner, day, data) values (old.owner, current_date, old.data)
    on conflict (owner, day) do nothing;
  delete from public.crm_backup where owner = old.owner and day < current_date - 60;
  new.updated_at := now();
  return new;
end $$;
revoke all on function public.crm_keep_backup() from public, anon, authenticated;
drop trigger if exists crm_keep_backup on public.crm_data;
create trigger crm_keep_backup before update on public.crm_data for each row execute function public.crm_keep_backup();
