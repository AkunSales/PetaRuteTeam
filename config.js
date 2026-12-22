// =====================================================================
// KONFIGURASI PETA RUTE TIM
//
// Isi dua nilai di bawah dari Supabase Dashboard proyekmu:
//   Project Settings > API
//   - Project URL        -> SUPABASE_URL
//   - anon public key    -> SUPABASE_ANON_KEY
//
// Anon key AMAN ditaruh di file ini / repo publik GitHub. Kunci itu
// memang dirancang untuk frontend; yang menjaga data adalah Row Level
// Security (RLS) di schema.sql + login + persetujuan admin.
//
// JANGAN PERNAH menaruh "service_role key" di sini atau di repo.
// Service role melewati semua keamanan database. Kunci itu hanya boleh
// ada di server rahasia, bukan di website ini.
// =====================================================================

window.PETA_CONFIG = {
  SUPABASE_URL: "https://psfwcphdewysmpjdhhoo.supabase.co",
  SUPABASE_ANON_KEY: "sb_publishable_yeH0E8n6JZQKf-CisfnIHg_yDfUGpZX"
};
