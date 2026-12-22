-- =====================================================================
-- PETA RUTE TIM — skema database Supabase
-- Jalankan SEKALI di Supabase Dashboard > SQL Editor > New query > Run.
-- Aman dijalankan ulang (idempotent sebisa mungkin): tabel/kebijakan yang
-- sudah ada tidak akan error.
--
-- Isi file ini:
--   1. Tabel profiles, toko, kunjungan, arsir, lokasi_live
--   2. Row Level Security (RLS) di semua tabel
--   3. Trigger pembaruan kunjungan terakhir di tabel toko
--   4. Bucket storage foto-toko + kebijakannya
--   5. Realtime untuk toko, kunjungan, arsir, profiles, lokasi_live
-- Di bagian paling bawah ada contoh SQL menjadikan Bian admin.
-- =====================================================================

create extension if not exists pg_trgm;

-- ---------------------------------------------------------------------
-- 1. TABEL
-- ---------------------------------------------------------------------

-- Profil sales. id sama dengan id user di Supabase Auth.
-- wa = nomor WhatsApp ternormalisasi, contoh: 6281234567890 (tanpa +).
create table if not exists public.profiles (
  id         uuid primary key references auth.users (id) on delete cascade,
  nama       text not null,
  wa         text not null unique,
  warna      text not null default '#2563eb',
  role       text not null default 'sales' check (role in ('sales', 'admin')),
  approved   boolean not null default false,
  created_at timestamptz not null default now()
);

-- Toko/warung. status = keadaan terakhir toko.
create table if not exists public.toko (
  id                uuid primary key default gen_random_uuid(),
  nama              text not null,
  jalan             text,
  telepon           text,
  lat               double precision not null,
  lng               double precision not null,
  status            text not null default 'belum'
                    check (status in ('belum', 'member', 'dikunjungi', 'refuse', 'tutup')),
  foto_url          text,
  created_by        uuid references public.profiles (id) on delete set null,
  last_visit_at     timestamptz,
  last_visit_by     uuid references public.profiles (id) on delete set null,
  last_visit_result text,
  last_visit_note   text,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now()
);

-- Riwayat kunjungan/check-in.
create table if not exists public.kunjungan (
  id         uuid primary key default gen_random_uuid(),
  toko_id    uuid not null references public.toko (id) on delete cascade,
  user_id    uuid not null references public.profiles (id) on delete cascade,
  hasil      text not null
             check (hasil in ('new_member', 'reactive', 'dikunjungi', 'refuse', 'tutup')),
  catatan    text,
  foto_url   text,
  lat        double precision,
  lng        double precision,
  created_at timestamptz not null default now()
);

-- Goresan brush arsir free-form. titik = array JSON [[lat, lng], ...].
create table if not exists public.arsir (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null references public.profiles (id) on delete cascade,
  warna      text not null,
  ketebalan  numeric not null default 2,
  titik      jsonb not null,
  created_at timestamptz not null default now()
);

create index if not exists toko_lat_lng_idx    on public.toko (lat, lng);
create index if not exists toko_telepon_idx    on public.toko (telepon);
create index if not exists toko_nama_trgm_idx  on public.toko using gin (nama gin_trgm_ops);
create index if not exists toko_jalan_trgm_idx on public.toko using gin (jalan gin_trgm_ops);
create index if not exists kunjungan_toko_idx  on public.kunjungan (toko_id, created_at desc);
create index if not exists kunjungan_user_idx  on public.kunjungan (user_id, created_at desc);
create index if not exists arsir_user_idx      on public.arsir (user_id, created_at desc);

-- Agar payload realtime update/delete membawa baris lama secara utuh.
alter table public.profiles  replica identity full;
alter table public.toko      replica identity full;
alter table public.kunjungan replica identity full;
alter table public.arsir     replica identity full;

-- ---------------------------------------------------------------------
-- 2. FUNGSI BANTU KEAMANAN
-- security definer supaya bisa membaca profiles tanpa memicu RLS
-- berputar-putar (infinite recursion).
-- ---------------------------------------------------------------------

create or replace function public.is_approved()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.profiles
    where id = auth.uid() and approved = true
  );
$$;

create or replace function public.is_admin()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.profiles
    where id = auth.uid() and approved = true and role = 'admin'
  );
$$;

-- Cegah user biasa menaikkan dirinya jadi admin / meng-approve dirinya.
-- auth.uid() kosong berarti dijalankan dari SQL Editor / service role
-- (yaitu Bian sendiri), jadi dibiarkan lewat.
create or replace function public.protect_profile_privileges()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if auth.uid() is not null and not public.is_admin() then
    new.approved := old.approved;
    new.role     := old.role;
  end if;
  return new;
end;
$$;

drop trigger if exists profiles_protect_privileges on public.profiles;
create trigger profiles_protect_privileges
  before update on public.profiles
  for each row execute function public.protect_profile_privileges();

-- ---------------------------------------------------------------------
-- 3. TRIGGER: kunjungan baru memperbarui ringkasan di tabel toko
-- ---------------------------------------------------------------------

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

drop trigger if exists kunjungan_apply_to_toko on public.kunjungan;
create trigger kunjungan_apply_to_toko
  after insert on public.kunjungan
  for each row execute function public.apply_kunjungan_to_toko();

-- ---------------------------------------------------------------------
-- 4. ROW LEVEL SECURITY
-- ---------------------------------------------------------------------

alter table public.profiles  enable row level security;
alter table public.toko      enable row level security;
alter table public.kunjungan enable row level security;
alter table public.arsir     enable row level security;

-- ----- profiles -----
-- Daftar: hanya boleh membuat profil sendiri, wajib belum approved
-- dan role sales. Tidak ada jalan meng-approve diri sendiri.
drop policy if exists profiles_insert_own on public.profiles;
create policy profiles_insert_own on public.profiles
  for insert to authenticated
  with check (id = auth.uid() and approved = false and role = 'sales');

-- Baca: profil sendiri selalu boleh; sesama approved boleh saling membaca
-- (untuk legenda warna dan nama sales terakhir); daftar yang masih
-- menunggu persetujuan hanya terlihat oleh admin.
drop policy if exists profiles_select on public.profiles;
create policy profiles_select on public.profiles
  for select to authenticated
  using (
    id = auth.uid()
    or (public.is_approved() and approved = true)
    or public.is_admin()
  );

-- Ubah profil sendiri (nama/warna). Kolom approved/role dijaga trigger
-- protect_profile_privileges di atas.
drop policy if exists profiles_update_own on public.profiles;
create policy profiles_update_own on public.profiles
  for update to authenticated
  using (id = auth.uid())
  with check (id = auth.uid());

-- Admin boleh mengubah profil siapa pun (persetujuan, role, warna).
drop policy if exists profiles_update_admin on public.profiles;
create policy profiles_update_admin on public.profiles
  for update to authenticated
  using (public.is_admin())
  with check (public.is_admin());

drop policy if exists profiles_delete_admin on public.profiles;
create policy profiles_delete_admin on public.profiles
  for delete to authenticated
  using (public.is_admin());

-- ----- toko -----
drop policy if exists toko_select_approved on public.toko;
create policy toko_select_approved on public.toko
  for select to authenticated
  using (public.is_approved());

drop policy if exists toko_insert_approved on public.toko;
create policy toko_insert_approved on public.toko
  for insert to authenticated
  with check (public.is_approved() and created_by = auth.uid());

-- User approved boleh memperbarui toko (status, foto, kunjungan terakhir
-- lewat trigger). Hapus toko hanya admin, supaya data tim tidak hilang
-- karena salah pencet.
drop policy if exists toko_update_approved on public.toko;
create policy toko_update_approved on public.toko
  for update to authenticated
  using (public.is_approved())
  with check (public.is_approved());

drop policy if exists toko_delete_admin on public.toko;
create policy toko_delete_admin on public.toko
  for delete to authenticated
  using (public.is_admin());

-- ----- kunjungan -----
drop policy if exists kunjungan_select_approved on public.kunjungan;
create policy kunjungan_select_approved on public.kunjungan
  for select to authenticated
  using (public.is_approved());

drop policy if exists kunjungan_insert_own on public.kunjungan;
create policy kunjungan_insert_own on public.kunjungan
  for insert to authenticated
  with check (public.is_approved() and user_id = auth.uid());

drop policy if exists kunjungan_update_own_or_admin on public.kunjungan;
create policy kunjungan_update_own_or_admin on public.kunjungan
  for update to authenticated
  using (user_id = auth.uid() or public.is_admin())
  with check (user_id = auth.uid() or public.is_admin());

drop policy if exists kunjungan_delete_own_or_admin on public.kunjungan;
create policy kunjungan_delete_own_or_admin on public.kunjungan
  for delete to authenticated
  using (user_id = auth.uid() or public.is_admin());

-- ----- arsir -----
drop policy if exists arsir_select_approved on public.arsir;
create policy arsir_select_approved on public.arsir
  for select to authenticated
  using (public.is_approved());

drop policy if exists arsir_insert_own on public.arsir;
create policy arsir_insert_own on public.arsir
  for insert to authenticated
  with check (public.is_approved() and user_id = auth.uid());

drop policy if exists arsir_update_own_or_admin on public.arsir;
create policy arsir_update_own_or_admin on public.arsir
  for update to authenticated
  using (user_id = auth.uid() or public.is_admin())
  with check (user_id = auth.uid() or public.is_admin());

drop policy if exists arsir_delete_own_or_admin on public.arsir;
create policy arsir_delete_own_or_admin on public.arsir
  for delete to authenticated
  using (user_id = auth.uid() or public.is_admin());

-- ---------------------------------------------------------------------
-- 5. STORAGE: bucket foto-toko
-- Bucket publik: foto warung bisa dibuka siapa saja yang tahu URL-nya
-- (tanpa login). Ini disengaja supaya foto tampil cepat di pin dan bisa
-- dibagikan, TAPI artinya foto jangan dianggap rahasia. Data toko,
-- nomor telepon, dan arsir tetap terkunci login + persetujuan admin.
-- Kalau nanti mau foto ikut terkunci, ubah bucket jadi private dan
-- frontend memakai signed URL (perlu ubah kode).
-- Bila bagian ini error di proyekmu, buat bucket manual:
--   Dashboard > Storage > New bucket > nama: foto-toko > Public bucket: ON
-- lalu jalankan ulang file ini (kebijakan di bawah tetap terpasang).
-- ---------------------------------------------------------------------

insert into storage.buckets (id, name, public)
values ('foto-toko', 'foto-toko', true)
on conflict (id) do update set public = true;

drop policy if exists foto_toko_read_public on storage.objects;
create policy foto_toko_read_public on storage.objects
  for select to public
  using (bucket_id = 'foto-toko');

drop policy if exists foto_toko_insert_approved on storage.objects;
create policy foto_toko_insert_approved on storage.objects
  for insert to authenticated
  with check (bucket_id = 'foto-toko' and public.is_approved());

drop policy if exists foto_toko_update_own_or_admin on storage.objects;
create policy foto_toko_update_own_or_admin on storage.objects
  for update to authenticated
  using (bucket_id = 'foto-toko' and (owner = auth.uid() or public.is_admin()))
  with check (bucket_id = 'foto-toko' and (owner = auth.uid() or public.is_admin()));

drop policy if exists foto_toko_delete_own_or_admin on storage.objects;
create policy foto_toko_delete_own_or_admin on storage.objects
  for delete to authenticated
  using (bucket_id = 'foto-toko' and (owner = auth.uid() or public.is_admin()));

-- ---------------------------------------------------------------------
-- 6. REALTIME: pin/arsir baru dari teman muncul tanpa refresh
-- ---------------------------------------------------------------------

do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    begin
      alter publication supabase_realtime add table public.toko;
    exception when duplicate_object then null;
    end;
    begin
      alter publication supabase_realtime add table public.kunjungan;
    exception when duplicate_object then null;
    end;
    begin
      alter publication supabase_realtime add table public.arsir;
    exception when duplicate_object then null;
    end;
    begin
      alter publication supabase_realtime add table public.profiles;
    exception when duplicate_object then null;
    end;
  end if;
end;
$$;

-- ---------------------------------------------------------------------
-- 6b. LOKASI LIVE: posisi terakhir tiap user (GPS otomatis)
-- Aturan visibilitas (keputusan Bian): semua user approved bisa
-- melihat posisi live anggota tim yang sedang berbagi (bagikan=true).
-- Tiap sales bisa menyembunyikan posisinya dari TIM (bagikan=false),
-- tapi admin tetap bisa melihatnya selama web mereka terbuka.
-- Yang disimpan HANYA posisi terakhir (satu baris per user, tertimpa
-- terus) — BUKAN riwayat perjalanan.
-- (Blok ini sama persis dengan schema-lokasi-live.sql untuk proyek yang
-- schema.sql-nya sudah terlanjur jalan.)
-- ---------------------------------------------------------------------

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

alter table public.lokasi_live replica identity full;

alter table public.lokasi_live enable row level security;

-- Baca: admin melihat semua (termasuk yang menyembunyikan dari tim);
-- pemilik barisnya sendiri; user approved lain hanya yang berbagi.
drop policy if exists lokasi_live_select_admin_or_own on public.lokasi_live;
drop policy if exists lokasi_live_select_tim_or_admin_or_own on public.lokasi_live;
create policy lokasi_live_select_tim_or_admin_or_own on public.lokasi_live
  for select to authenticated
  using (
    public.is_admin()
    or user_id = auth.uid()
    or (public.is_approved() and bagikan = true)
  );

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

-- =====================================================================
-- 7. SETELAH BIAN DAFTAR AKUN PERTAMA DI WEBSITE, JALANKAN INI
--    (ganti nomor WA di bawah dengan nomor WA Bian format 628...)
--    untuk menjadikan Bian admin sekaligus approved:
--
-- update public.profiles
-- set role = 'admin', approved = true
-- where wa = '628xxxxxxxxxx';
--
-- Cek hasilnya:
-- select nama, wa, role, approved from public.profiles;
-- =====================================================================
