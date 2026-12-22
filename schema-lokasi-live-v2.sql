-- =====================================================================
-- PETA RUTE TIM — migrasi v2: posisi live terlihat SEMUA tim,
-- bisa disembunyikan dari tim, admin tetap bisa melihat.
-- Jalankan SEKALI di Supabase Dashboard > SQL Editor > New query > Run,
-- di proyek yang schema-lokasi-live.sql-nya sudah jalan.
-- Aman dijalankan ulang (idempotent).
--
-- Aturan baru (keputusan Bian):
-- - Semua user approved bisa melihat posisi live anggota tim yang
--   sedang berbagi (bagikan = true).
-- - Tiap sales bisa menyembunyikan posisinya dari TIM (bagikan = false);
--   posisinya hilang dari peta sesama sales.
-- - Admin TETAP bisa melihat posisi semua orang selama web mereka
--   terbuka, termasuk yang menyembunyikan dari tim.
-- - Yang disimpan tetap HANYA posisi terakhir (satu baris per user),
--   bukan riwayat perjalanan.
-- =====================================================================

-- Kolom pilihan berbagi ke tim. Default true = terlihat tim.
alter table public.lokasi_live
  add column if not exists bagikan boolean not null default true;

-- Baca: admin melihat semua; pemilik melihat barisnya sendiri;
-- user approved lain hanya melihat baris yang sedang berbagi ke tim.
drop policy if exists lokasi_live_select_admin_or_own on public.lokasi_live;
drop policy if exists lokasi_live_select_tim_or_admin_or_own on public.lokasi_live;
create policy lokasi_live_select_tim_or_admin_or_own on public.lokasi_live
  for select to authenticated
  using (
    public.is_admin()
    or user_id = auth.uid()
    or (public.is_approved() and bagikan = true)
  );

-- Kirim posisi + mengubah pilihan bagikan: hanya baris sendiri,
-- dan hanya user yang sudah approved. (Policy insert/update/delete
-- dari schema-lokasi-live.sql tidak berubah, tapi ditulis ulang di
-- sini supaya file ini lengkap dan aman dijalankan ulang.)
drop policy if exists lokasi_live_insert_own on public.lokasi_live;
create policy lokasi_live_insert_own on public.lokasi_live
  for insert to authenticated
  with check (public.is_approved() and user_id = auth.uid());

drop policy if exists lokasi_live_update_own on public.lokasi_live;
create policy lokasi_live_update_own on public.lokasi_live
  for update to authenticated
  using (public.is_approved() and user_id = auth.uid())
  with check (public.is_approved() and user_id = auth.uid());

drop policy if exists lokasi_live_delete_own_or_admin on public.lokasi_live;
create policy lokasi_live_delete_own_or_admin on public.lokasi_live
  for delete to authenticated
  using (user_id = auth.uid() or public.is_admin());
