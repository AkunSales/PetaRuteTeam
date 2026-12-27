-- =====================================================================
-- PETA RUTE TIM — cust no otomatis (recheck 15 menit)
-- Jalankan SEKALI di Supabase Dashboard > SQL Editor. Aman diulang.
-- Prasyarat: schema.sql + 001_cek_member.sql sudah jalan.
--
-- Kolom member di toko (ringkasan terakhir, tampil di popup pin) dan
-- kunjungan (catatan per kunjungan). RLS mengikuti pola lama:
-- toko/kunjungan hanya user approved; update kunjungan pemilik/admin.
-- Service role (Edge Function recheck) melewati RLS.
-- =====================================================================

alter table public.toko
  add column if not exists cust_name text,
  add column if not exists cust_no text,
  add column if not exists cust_level text,
  add column if not exists biz_name text,
  add column if not exists member_email text,
  add column if not exists member_status text
    check (member_status in ('registered','registered_pending','unregistered')),
  add column if not exists member_checked_at timestamptz,
  add column if not exists member_recheck_at timestamptz;

alter table public.kunjungan
  add column if not exists cust_name text,
  add column if not exists cust_no text,
  add column if not exists cust_level text,
  add column if not exists biz_name text,
  add column if not exists member_email text,
  add column if not exists member_status text
    check (member_status in ('registered','registered_pending','unregistered')),
  add column if not exists member_checked_at timestamptz,
  add column if not exists member_recheck_at timestamptz;

-- Antrean recheck: hanya baris pending yang jadwalnya sudah lewat.
create index if not exists toko_member_recheck_idx
  on public.toko (member_recheck_at)
  where member_status = 'registered_pending' and cust_no is null;
create index if not exists kunjungan_member_recheck_idx
  on public.kunjungan (member_recheck_at)
  where member_status = 'registered_pending' and cust_no is null;
create index if not exists toko_cust_no_idx on public.toko (cust_no);

-- Trigger lama apply_kunjungan_to_toko diperluas: ringkasan member
-- kunjungan terbaru ikut ke toko (hanya bila kunjungan membawa data
-- member, supaya check-in biasa tidak menghapus cust no lama).
create or replace function public.apply_kunjungan_to_toko()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  update public.toko
  set last_visit_at     = new.created_at,
      last_visit_by     = new.user_id,
      last_visit_result = new.hasil,
      last_visit_note   = new.catatan,
      foto_url          = coalesce(new.foto_url, foto_url),
      cust_name         = coalesce(new.cust_name, cust_name),
      cust_no           = coalesce(new.cust_no, cust_no),
      cust_level        = coalesce(new.cust_level, cust_level),
      biz_name          = coalesce(new.biz_name, biz_name),
      member_email      = coalesce(new.member_email, member_email),
      member_status     = coalesce(new.member_status, member_status),
      member_checked_at = coalesce(new.member_checked_at, member_checked_at),
      member_recheck_at = case
                            when new.member_status is null then member_recheck_at
                            else new.member_recheck_at
                          end,
      status            = case new.hasil
                            when 'new_member' then 'member'
                            when 'reactive'   then 'member'
                            when 'dikunjungi' then 'dikunjungi'
                            when 'refuse'     then 'refuse'
                            when 'tutup'      then 'tutup'
                            else status
                          end,
      updated_at        = now()
  where id = new.toko_id;
  return new;
end;
$$;

-- =====================================================================
-- CRON RECHECK (opsional tapi dianjurkan): pg_cron + pg_net memanggil
-- Edge Function cek-member-lotte mode recheck_pending tiap 5 menit.
-- Function hanya menerima mode ini bila header x-recheck-secret cocok
-- dengan secret RECHECK_SECRET di Edge Function.
--
-- LANGKAH MANUAL SEBELUM BLOK INI DIJALANKAN:
--   1. Dashboard > Edge Functions > cek-member-lotte > Secrets:
--      tambah RECHECK_SECRET = <acak panjang buatan sendiri>
--   2. Ganti <RECHECK_SECRET> di bawah dengan nilai yang sama.
--      JANGAN commit nilai aslinya ke repo publik.
--   3. Jalankan blok ini. pg_cron/pg_net tersedia di Supabase;
--      bila extension belum aktif, aktifkan di Database > Extensions.
-- =====================================================================

-- create extension if not exists pg_cron;
-- create extension if not exists pg_net;
--
-- select cron.unschedule('recheck-cust-no')
-- where exists (select 1 from cron.job where jobname = 'recheck-cust-no');
--
-- select cron.schedule(
--   'recheck-cust-no',
--   '*/5 * * * *',
--   $$
--   select net.http_post(
--     url := 'https://psfwcphdewysmpjdhhoo.supabase.co/functions/v1/cek-member-lotte',
--     headers := jsonb_build_object(
--       'Content-Type', 'application/json',
--       'x-recheck-secret', '<RECHECK_SECRET>'
--     ),
--     body := '{"mode":"recheck_pending"}'::jsonb
--   );
--   $$
-- );

-- Cek cepat:
-- select nama, cust_name, cust_no, member_status, member_recheck_at
-- from public.toko where member_status is not null order by updated_at desc;
