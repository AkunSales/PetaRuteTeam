-- =====================================================================
-- PETA RUTE TIM — tambahan: posisi live tim (GPS otomatis)
-- Jalankan SEKALI di Supabase Dashboard > SQL Editor > New query > Run,
-- di proyek yang schema.sql-nya sudah jalan (butuh tabel profiles dan
-- fungsi is_approved()/is_admin() dari schema.sql).
-- Aman dijalankan ulang (idempotent): tabel/kebijakan yang sudah ada
-- tidak akan error.
--
-- Aturan visibilitas (keputusan Bian): semua user approved bisa
-- melihat posisi live anggota tim yang sedang berbagi (bagikan=true).
-- Tiap sales bisa menyembunyikan posisinya dari TIM (bagikan=false),
-- tapi admin tetap bisa melihatnya selama web mereka terbuka.
-- Yang disimpan HANYA posisi terakhir tiap user (satu baris per user,
-- tertimpa terus) — BUKAN riwayat perjalanan.
-- =====================================================================

-- Posisi terakhir tiap user, dikirim aplikasi saat GPS menyala.
create table if not exists public.lokasi_live (
  user_id    uuid primary key references public.profiles (id) on delete cascade,
  lat        double precision not null,
  lng        double precision not null,
  akurasi    double precision,
  bagikan    boolean not null default true,
  updated_at timestamptz not null default now()
);

-- Untuk proyek yang tabelnya sudah ada sebelum kolom bagikan.
alter table public.lokasi_live
  add column if not exists bagikan boolean not null default true;

-- Agar payload realtime update/delete membawa baris lama secara utuh.
alter table public.lokasi_live replica identity full;

alter table public.lokasi_live enable row level security;

-- Baca: admin melihat semua posisi tim (termasuk yang menyembunyikan
-- dari tim); pemilik melihat barisnya sendiri; user approved lain
-- hanya melihat baris yang sedang berbagi ke tim (bagikan = true).
drop policy if exists lokasi_live_select_admin_or_own on public.lokasi_live;
drop policy if exists lokasi_live_select_tim_or_admin_or_own on public.lokasi_live;
create policy lokasi_live_select_tim_or_admin_or_own on public.lokasi_live
  for select to authenticated
  using (
    public.is_admin()
    or user_id = auth.uid()
    or (public.is_approved() and bagikan = true)
  );

-- Kirim posisi: hanya baris sendiri, dan hanya user yang sudah approved.
drop policy if exists lokasi_live_insert_own on public.lokasi_live;
create policy lokasi_live_insert_own on public.lokasi_live
  for insert to authenticated
  with check (public.is_approved() and user_id = auth.uid());

drop policy if exists lokasi_live_update_own on public.lokasi_live;
create policy lokasi_live_update_own on public.lokasi_live
  for update to authenticated
  using (public.is_approved() and user_id = auth.uid())
  with check (public.is_approved() and user_id = auth.uid());

-- Hapus: pemilik (mis. saat keluar/logout) atau admin.
drop policy if exists lokasi_live_delete_own_or_admin on public.lokasi_live;
create policy lokasi_live_delete_own_or_admin on public.lokasi_live
  for delete to authenticated
  using (user_id = auth.uid() or public.is_admin());

-- Realtime: marker posisi tim bergerak tanpa refresh.
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    begin
      alter publication supabase_realtime add table public.lokasi_live;
    exception when duplicate_object then null;
    end;
  end if;
end;
$$;
