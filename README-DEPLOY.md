# Peta Rute Tim — Panduan Deploy

Website peta kunjungan warung bersama untuk Bian dan teman-teman sales:
pin toko berwarna per status, foto warung, check-in GPS, peringatan warung
dobel, brush arsir jalan per sales, login nomor WA + PIN, dan persetujuan
admin. Semua data tersimpan bersama di database, jadi arsir dan check-in
temanmu langsung terlihat tanpa refresh.

Hostingnya dua bagian, dua-duanya gratis untuk skala tim kecil:

| Bagian | Di mana | Fungsinya |
|---|---|---|
| Website | GitHub Pages | Menampilkan peta di HP |
| Database | Supabase | Menyimpan toko, kunjungan, arsir, foto, dan akun login |

Urutan pengerjaannya: **A** buat proyek Supabase → **B** jalankan
`schema.sql` → **C** matikan Confirm email → **D** isi `config.js` →
**E** daftar akun pertama + jadikan admin → **F** buat repo GitHub →
**G** Muse upload file → selesai, tinggal menyetujui teman.

---

## A. Buat proyek Supabase (gratis)

1. Buka **supabase.com**, daftar/masuk (bisa pakai akun GitHub).
2. Klik **New project**.
3. Isi:
   - **Name:** `peta-rute-tim`
   - **Database password:** buat password yang kuat dan **simpan sendiri**
     di tempat aman. Jangan kirim password ini ke chat, termasuk ke Muse.
   - **Region:** pilih **Singapore** (paling dekat, peta terasa cepat).
   - **Plan:** Free.
4. Klik **Create new project**, tunggu sampai proyek selesai dibuat
   (biasanya 1–2 menit).

## B. Jalankan schema.sql

1. Di proyek Supabase, buka menu **SQL Editor** → **New query**.
2. Buka file `schema.sql` dari paket ini, salin **seluruh** isinya,
   tempel ke SQL Editor.
3. Klik **Run**. Hasil yang benar: tidak ada pesan error merah
   (biasanya tertulis "Success. No rows returned").
4. File ini membuat tabel, keamanan (RLS), bucket foto, dan realtime.
   Aman dijalankan ulang kalau ragu.

Kalau bagian bucket foto error, buat manual:
**Storage → New bucket → Name: `foto-toko` → Public bucket: ON → Save**,
lalu jalankan ulang `schema.sql`.

## C. Matikan "Confirm email" (penting)

Login aplikasi ini memakai nomor WA + PIN. Di belakang layar, nomor WA
diubah jadi email turunan seperti `wa62812xxxx@peta-rute-tim.local` —
email itu tidak nyata, jadi tidak bisa menerima email konfirmasi.

1. Buka **Authentication → Sign In / Providers → Email**
   (di tampilan lama: **Authentication → Settings**).
2. Matikan **Confirm email**.
3. Simpan.

Kalau langkah ini dilewati, orang yang daftar tidak akan bisa masuk.

## D. Isi config.js

1. Di Supabase, buka **Project Settings → API**.
2. Salin dua nilai ini:
   - **Project URL** → isi ke `SUPABASE_URL` di `config.js`
   - **anon public** key → isi ke `SUPABASE_ANON_KEY` di `config.js`
3. Simpan file-nya.

Atau kirim dua nilai itu ke Muse di chat, nanti Muse yang mengisikan.
**Anon key bukan rahasia** — memang dirancang untuk website, yang menjaga
data adalah keamanan database (RLS) + login + persetujuan admin.

> ⚠️ Yang **tidak boleh** dikirim/ditaruh di website adalah
> **service_role key**. Kunci itu melewati semua keamanan. Jangan pernah
> menaruhnya di `config.js` atau repo GitHub.

Selama `config.js` masih berisi tulisan `ISI_...`, website menampilkan
layar petunjuk setup (bukan error). Itu tanda langkah D belum dilakukan.

## E. Daftar akun pertama, lalu jadikan dirimu admin

1. Buka website-nya (atau file `index.html` lewat Muse), pilih tab
   **Daftar**, isi nama, nomor WA, dan PIN minimal 6 angka.
   PIN ini kata sandi akunmu — jangan pakai tanggal lahir, jangan
   beritahu siapa pun, termasuk Muse.
2. Setelah daftar, kamu akan melihat layar **"Menunggu persetujuan"**.
   Itu normal: belum ada admin yang menyetujui, karena kamulah adminnya.
3. Kembali ke Supabase **SQL Editor**, jalankan ini
   (ganti nomornya dengan nomor WA kamu, format `628...`):

   ```sql
   update public.profiles
   set role = 'admin', approved = true
   where wa = '628xxxxxxxxxx';
   ```

4. Kembali ke website, tekan **"Saya sudah disetujui, cek lagi"**.
   Kamu langsung masuk peta sebagai admin.

## F. Buat repo GitHub untuk website-nya

Muse tidak bisa membuat repo di akun GitHub kamu, jadi bagian ini
kamu yang buat — cuma sekali:

1. Buka **github.com**, masuk sebagai **AkunSales**.
2. Klik **New repository**.
3. **Repository name:** `PetaRuteTim`
4. Pilih **Public** (GitHub Pages gratis hanya untuk repo publik).
5. **Jangan** centang "Add a README file" — biarkan kosong.
6. Klik **Create repository**.
7. Pilih repo `PetaRuteTim` ini di pengaturan aplikasi Muse GitHub,
   supaya Muse bisa meng-upload file ke sana.
8. Setelah file ter-upload (langkah G), aktifkan websitenya:
   repo → **Settings → Pages → Source: Deploy from a branch →
   Branch: `main` / `(root)` → Save**.
9. Tunggu 1–2 menit. Alamat websitenya nanti:
   `https://akunsales.github.io/PetaRuteTim/`

Repo ini publik, isinya hanya kode website + `config.js` berisi anon key
(yang memang aman). **Data toko dan nomor telepon tidak ada di repo** —
semuanya di database Supabase yang terkunci login.

## G. Muse upload file-nya

Setelah repo `PetaRuteTim` siap dan dipilih untuk aplikasi Muse GitHub,
bilang ke Muse: **"repo PetaRuteTim sudah siap, upload paket deploy-nya"**.
Muse akan meng-upload `index.html`, `config.js`, `schema.sql`,
`README-DEPLOY.md`, dan `.gitignore`, lalu memeriksa websitenya online.

## H. Mengajak dan menyetujui teman

1. Bagikan alamat website ke teman-teman sales.
2. Tiap teman **Daftar** pakai nama, nomor WA-nya sendiri, dan PIN
   buatannya sendiri. Mereka akan berhenti di layar "Menunggu persetujuan".
3. Kamu buka website, masuk, tekan tombol **Admin** di kanan atas.
4. Di daftar **Menunggu persetujuan**, tekan **Setujui** untuk temanmu.
   Dia langsung bisa masuk peta — tanpa perlu refresh, layarnya berubah
   sendiri. Yang tidak kamu kenal, tekan **Tolak**.
5. Tiap sales otomatis dapat warna arsir sendiri. Warna itu terlihat di
   tombol **Legenda**.

Cara pakai singkat untuk teman-teman:

- **Check-in di sini** (tombol besar di bawah): isi nama warung, hasil
  kunjungan, foto. Kalau ada pin lain dalam 50 meter, muncul peringatan
  warung dobel.
- **Tap pin**: lihat foto, siapa terakhir datang, kapan, tombol WhatsApp
  toko, dan tombol Buka di Google Maps.
- **Brush arsir**: coret jalan yang kamu garap pakai warnamu. Ukuran
  brush-nya memang kecil (Sangat tipis sampai Tebal). Ada undo dan
  penghapus untuk goresanmu sendiri.
- **Saklar Pin toko / Arsir jalan**: sembunyikan salah satu lapisan
  supaya peta bersih.
- **Pencarian** di atas: cari nama toko, jalan, atau nomor telepon.

---

## Hal penting yang perlu diingat

- **Jangan upload data 8.000 toko/nomor telepon ke repo GitHub.**
  Repo itu publik. Data masuknya lewat database Supabase (nanti Muse
  bantu impor dari file Excel/CSV yang sudah dibersihkan), dan hanya
  bisa dibaca user yang login + disetujui admin.
- **Proyek Supabase gratis pause kalau ±seminggu tidak dipakai.**
  Selama dipakai tiap hari kerja, aman. Kalau suatu saat website
  menampilkan error koneksi setelah libur panjang, buka dashboard
  Supabase dan tekan **Restore/Resume project**. Datanya tidak hilang.
- **Backup berkala:** sebulan sekali, buka Supabase
  **Table Editor → tabel `toko` → Export → CSV**, simpan file-nya di
  tempat aman (jangan di repo publik). Lakukan juga untuk `kunjungan`
  dan `arsir` kalau mau lengkap.
- **Foto warung bersifat publik bagi yang tahu URL-nya** (bucket
  `foto-toko` publik supaya foto tampil cepat). Data toko, nomor
  telepon, dan arsir tetap terkunci login. Jadi jangan foto hal yang
  rahasia; foto tampak depan warung saja.
- **PIN adalah kata sandi.** Teman yang lupa PIN belum bisa reset
  sendiri (email turunannya tidak nyata). Untuk sekarang, admin bisa
  menghapus profilnya dari panel Admin lalu dia daftar ulang dengan
  nomor yang sama — tapi akun Auth lamanya perlu dihapus juga di
  Supabase **Authentication → Users** supaya bisa daftar ulang.
  Minta bantuan Muse kalau kejadian.
- **Tile peta OpenStreetMap** gratis untuk pemakaian ringan tim kecil.
  Kalau tim membesar dan peta terasa lambat/diblokir, nanti pindah ke
  penyedia tile lain — kodenya tinggal ganti satu baris.

## Kalau ada yang tidak jalan

| Gejala | Penyebab paling umum | Perbaikan |
|---|---|---|
| Muncul layar petunjuk setup | `config.js` belum diisi | Langkah D |
| Daftar berhasil tapi tidak bisa masuk | Confirm email masih menyala | Langkah C, lalu daftar ulang |
| Berhenti di "Menunggu persetujuan" | Admin belum menyetujui | Langkah E (untuk Bian) atau H (untuk teman) |
| Pin/arsir teman tidak muncul | Realtime belum aktif | Jalankan ulang `schema.sql` (bagian realtime) |
| Foto gagal diupload | Bucket `foto-toko` belum ada | Langkah B, bagian bucket manual |
| Error koneksi setelah libur panjang | Proyek gratis pause | Resume di dashboard Supabase |
