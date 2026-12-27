// cek-member-lotte — versi SATU FILE untuk ditempel ke editor dashboard Supabase.
// Isinya sama dengan supabase/functions/cek-member-lotte/index.ts + lotte.ts.
// Deploy: Edge Functions > Deploy a new function > Via Editor, nama: cek-member-lotte, Verify JWT ON.
import { createClient } from "npm:@supabase/supabase-js@2";

// Logika murni LottemartPoint: validasi, parser form dinamis, parser hasil.
// File ini tidak melakukan network dan tidak mengandung data pribadi.
// Nama field form awal TIDAK ditebak: form di-GET dulu lalu diparse.

const LOTTE_FORM_URL =
  "https://lottemartpoint.lottemart.co.id/new_user_lsi_canvass";
const LOTTE_EXPECTED_ACTION_PATH = "/new_userx/cek";

type LookupInput = {
  phone: string; // ternormalisasi: 628xxxxxxxxx
  email: string;
  canvasserId: string;
};

type RegisteredResult = {
  status: "registered";
  custName: string;
  custNo: string;
  level: string | null;
};

type UnregisteredResult = {
  status: "unregistered";
  nextFields: string[];
};

type LotteResult = RegisteredResult | UnregisteredResult;

class LotteLookupError extends Error {
  code: string;
  diagnostics?: Record<string, unknown>;
  constructor(code: string, message: string, diagnostics?: Record<string, unknown>) {
    super(message);
    this.code = code;
    this.diagnostics = diagnostics;
  }
}

// ---------------------------------------------------------------------
// Validasi & normalisasi
// ---------------------------------------------------------------------

function normalizeIndonesianPhone(raw: unknown): string {
  if (typeof raw !== "string") {
    throw new LotteLookupError("PHONE_INVALID", "Nomor HP wajib berupa teks.");
  }
  let digits = raw.replace(/\D/g, "");
  if (digits.startsWith("62")) digits = digits.slice(2);
  if (digits.startsWith("0")) digits = digits.slice(1);
  // Nomor seluler Indonesia: diawali 8, total lokal 9-13 digit.
  if (!/^8\d{8,12}$/.test(digits)) {
    throw new LotteLookupError(
      "PHONE_INVALID",
      "Nomor HP tidak valid. Gunakan nomor seluler Indonesia, contoh 0812xxxxxxx.",
    );
  }
  return "62" + digits;
}

function validateEmail(raw: unknown): string {
  if (typeof raw !== "string") {
    throw new LotteLookupError("EMAIL_INVALID", "Email wajib berupa teks.");
  }
  const email = raw.trim().toLowerCase();
  if (
    email.length < 5 || email.length > 254 ||
    !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)
  ) {
    throw new LotteLookupError("EMAIL_INVALID", "Format email tidak valid.");
  }
  return email;
}

function validateCanvasserId(raw: unknown): string {
  if (typeof raw !== "string") {
    throw new LotteLookupError(
      "CANVASSER_ID_MISSING",
      "ID canvasser belum diisi di tab Profil.",
    );
  }
  const id = raw.trim();
  if (!/^[A-Za-z0-9][A-Za-z0-9_-]{2,31}$/.test(id)) {
    throw new LotteLookupError(
      "CANVASSER_ID_INVALID",
      "ID canvasser di tab Profil tidak valid.",
    );
  }
  return id;
}

function maskPhone(phone62: string): string {
  return "+62••••••" + phone62.slice(-4);
}

function maskEmail(email: string): string {
  const domain = email.split("@")[1] ?? "";
  return "•••@" + domain;
}

// ---------------------------------------------------------------------
// Util HTML kecil (tanpa DOM; Deno Edge tidak menyediakan DOMParser
// yang konsisten untuk HTML, jadi parser regex yang hati-hati).
// ---------------------------------------------------------------------

function decodeEntities(s: string): string {
  return s
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#0?39;|&apos;/gi, "'")
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)));
}

function htmlToText(html: string): string {
  return decodeEntities(
    html
      .replace(/<script[\s\S]*?<\/script>/gi, " ")
      .replace(/<style[\s\S]*?<\/style>/gi, " ")
      .replace(/<br\s*\/?>/gi, "\n")
      .replace(/<\/(p|div|tr|li|h[1-6]|label|option)>/gi, "\n")
      .replace(/<[^>]+>/g, " "),
  )
    .replace(/[ \t\f\v]+/g, " ")
    .replace(/\n\s*\n+/g, "\n")
    .trim();
}

function parseAttrs(tag: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  const re = /([a-zA-Z_:][-a-zA-Z0-9_:.]*)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'`=<>]+)))?/g;
  let m: RegExpExecArray | null;
  // Lewati nama tag di awal.
  const body = tag.replace(/^<\s*[a-zA-Z][^\s/>]*/, "");
  while ((m = re.exec(body)) !== null) {
    const name = m[1].toLowerCase();
    attrs[name] = decodeEntities(m[2] ?? m[3] ?? m[4] ?? "");
  }
  return attrs;
}

// ---------------------------------------------------------------------
// Parser form dinamis
// ---------------------------------------------------------------------

type FormOption = { value: string; label: string; selected: boolean };

type FormField = {
  name: string;
  id: string;
  type: string;
  value: string;
  placeholder: string;
  ariaLabel: string;
  label: string;
  context: string; // teks label terdekat sebelum/sesudah field
  checked: boolean;
  disabled: boolean;
  readonly: boolean;
  required: boolean;
  index: number;
  options: FormOption[]; // hanya select; kosong untuk tipe lain
};

type ParsedForm = {
  action: string; // URL absolut
  method: string; // GET | POST
  fields: FormField[];
  text: string; // teks terlihat di dalam form (untuk deteksi +62 dll)
};

function extractLabels(html: string): Map<string, string> {
  const labels = new Map<string, string>();
  const re = /<label\b([^>]*)>([\s\S]*?)<\/label>/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(html)) !== null) {
    const attrs = parseAttrs("<label" + m[1] + ">");
    if (attrs.for) labels.set(attrs.for, htmlToText(m[2]));
  }
  return labels;
}

function parseForms(html: string, baseUrl: string): ParsedForm[] {
  const labels = extractLabels(html);
  const forms: ParsedForm[] = [];
  const formRe = /<form\b([^>]*)>([\s\S]*?)<\/form>/gi;
  let fm: RegExpExecArray | null;
  while ((fm = formRe.exec(html)) !== null) {
    const fAttrs = parseAttrs("<form" + fm[1] + ">");
    const inner = fm[2];
    const fields: FormField[] = [];
    const inputRe = /<(input|select|textarea|button)\b([^>]*)>/gi;
    let im: RegExpExecArray | null;
    let index = 0;
    let prevEnd = 0;
    while ((im = inputRe.exec(inner)) !== null) {
      const tag = im[1].toLowerCase();
      const a = parseAttrs("<" + tag + im[2] + ">");
      const type = (a.type || (tag === "button" ? "submit" : tag)).toLowerCase();
      // Label tanpa atribut for: ambil baris teks terakhir sebelum field,
      // plus teks sesudah field bila masih di dalam <label> yang sama
      // (pola checkbox dibungkus label).
      const beforeLines = htmlToText(inner.slice(prevEnd, im.index))
        .split("\n").map((s) => s.trim()).filter(Boolean);
      const beforeChunk = inner.slice(prevEnd, im.index);
      const insideLabel =
        (beforeChunk.match(/<label\b/gi)?.length ?? 0) >
        (beforeChunk.match(/<\/label>/gi)?.length ?? 0);
      const afterChunk = inner.slice(im.index + im[0].length, im.index + im[0].length + 300);
      const afterLabel = insideLabel
        ? afterChunk.match(/^([\s\S]*?)<\/label>/i)
        : null;
      const context = [
        beforeLines[beforeLines.length - 1] ?? "",
        afterLabel ? htmlToText(afterLabel[1]) : "",
      ].join(" ").trim();
      // select/textarea/button punya isi di antara tag buka dan tutup.
      let options: FormOption[] = [];
      let innerValue = "";
      let fieldEnd = im.index + im[0].length;
      if (tag === "select" || tag === "textarea" || tag === "button") {
        const closeRe = new RegExp("</" + tag + "\\s*>", "i");
        const rest = inner.slice(fieldEnd);
        const cm = rest.match(closeRe);
        if (cm && cm.index !== undefined) {
          const content = rest.slice(0, cm.index);
          fieldEnd = fieldEnd + cm.index + cm[0].length;
          if (tag === "select") {
            const optRe = /<option\b([^>]*)>([\s\S]*?)<\/option>/gi;
            let om: RegExpExecArray | null;
            while ((om = optRe.exec(content)) !== null) {
              const oa = parseAttrs("<option" + om[1] + ">");
              const label = htmlToText(om[2]).replace(/\s+/g, " ").trim();
              options.push({
                value: oa.value ?? label,
                label,
                selected: "selected" in oa,
              });
            }
          } else if (tag === "textarea") {
            innerValue = decodeEntities(content).trim();
          } else {
            innerValue = htmlToText(content).replace(/\s+/g, " ").trim();
          }
        }
      }
      prevEnd = fieldEnd;
      fields.push({
        name: a.name ?? "",
        id: a.id ?? "",
        type,
        value: a.value ?? (tag === "textarea" ? innerValue : ""),
        placeholder: a.placeholder ?? "",
        ariaLabel: a["aria-label"] ?? "",
        label: (a.id && labels.get(a.id)) || (tag === "button" ? innerValue : ""),
        context,
        checked: "checked" in a,
        disabled: "disabled" in a,
        readonly: "readonly" in a,
        required: "required" in a,
        index: index++,
        options,
      });
    }
    let action: string;
    try {
      action = new URL(fAttrs.action || baseUrl, baseUrl).toString();
    } catch {
      continue;
    }
    forms.push({
      action,
      method: (fAttrs.method || "GET").toUpperCase(),
      fields,
      text: htmlToText(inner),
    });
  }
  return forms;
}

function chooseInitialForm(forms: ParsedForm[]): ParsedForm {
  if (forms.length === 0) {
    throw new LotteLookupError(
      "FORM_NOT_FOUND",
      "Form awal LottemartPoint tidak ditemukan. Struktur halaman mungkin berubah.",
    );
  }
  // Utamakan form POST yang action-nya mengandung /cek atau canvass,
  // lalu form yang punya field email + checkbox.
  const scored = forms.map((f) => {
    let score = 0;
    if (f.method === "POST") score += 2;
    if (/cek|canvass|new_user/i.test(f.action)) score += 4;
    if (f.fields.some((x) => x.type === "email" || /email/i.test(x.name + x.id))) score += 2;
    if (f.fields.some((x) => x.type === "checkbox")) score += 2;
    if (f.fields.filter((x) => !["hidden", "submit", "button"].includes(x.type)).length >= 3) score += 1;
    return { f, score };
  }).sort((a, b) => b.score - a.score);
  if (scored.length > 1 && scored[0].score === scored[1].score && scored[0].score > 0) {
    throw new LotteLookupError(
      "FORM_MAPPING_AMBIGUOUS",
      "Ada lebih dari satu form yang mirip di halaman LottemartPoint.",
      { forms: scored.map((s) => ({ actionPath: safePath(s.f.action), score: s.score })) },
    );
  }
  return scored[0].f;
}

function safePath(url: string): string {
  try {
    return new URL(url).pathname;
  } catch {
    return "(tidak valid)";
  }
}

type FieldMapping = {
  phone: FormField;
  email: FormField;
  canvasser: FormField;
  terms: FormField | null;
  hidden: FormField[];
  submit: FormField | null;
  phoneNeedsLocalFormat: boolean;
};

function fieldHaystack(f: FormField): string {
  return [f.name, f.id, f.placeholder, f.ariaLabel, f.label, f.context]
    .join(" ").toLowerCase();
}

function pickField(
  candidates: FormField[],
  scorer: (f: FormField) => number,
  role: string,
): FormField {
  const scored = candidates
    .map((f) => ({ f, score: scorer(f) }))
    .filter((s) => s.score > 0)
    .sort((a, b) => b.score - a.score || a.f.index - b.f.index);
  if (scored.length === 0) {
    throw new LotteLookupError(
      "FORM_MAPPING_AMBIGUOUS",
      `Field ${role} tidak ditemukan di form LottemartPoint.`,
      { role, fields: candidates.map(describeField) },
    );
  }
  if (scored.length > 1 && scored[0].score === scored[1].score) {
    throw new LotteLookupError(
      "FORM_MAPPING_AMBIGUOUS",
      `Field ${role} ambigu di form LottemartPoint.`,
      { role, candidates: scored.slice(0, 4).map((s) => ({ ...describeField(s.f), score: s.score })) },
    );
  }
  return scored[0].f;
}

function describeField(f: FormField) {
  // Diagnostik aman: hanya metadata field, tidak ada value/data pribadi.
  return { name: f.name, id: f.id, type: f.type, index: f.index };
}

function mapInitialFormFields(form: ParsedForm): FieldMapping {
  const usable = form.fields.filter((f) => f.name && !f.disabled);
  const visible = usable.filter((f) =>
    !["hidden", "submit", "button", "reset", "image", "file"].includes(f.type)
  );

  const email = pickField(visible, (f) => {
    const h = fieldHaystack(f);
    let s = 0;
    if (f.type === "email") s += 6;
    if (/e-?mail/.test(h)) s += 6;
    if (f.type === "checkbox" || f.type === "tel") s -= 10;
    return s;
  }, "email");

  const canvasser = pickField(visible.filter((f) => f !== email), (f) => {
    const h = fieldHaystack(f);
    let s = 0;
    if (/canvass/.test(h)) s += 8;
    if (/karyawan|employee/.test(h)) s += 6;
    if (/\bid\b/.test(h)) s += 2;
    if (/referral|reff/.test(h)) s -= 8;
    if (/mail|handphone|phone|mobile/.test(h)) s -= 8;
    if (f.type === "checkbox") s -= 10;
    return s;
  }, "ID canvasser");

  const phone = pickField(
    visible.filter((f) => f !== email && f !== canvasser),
    (f) => {
      const h = fieldHaystack(f);
      let s = 0;
      if (f.type === "tel") s += 6;
      if (/handphone|mobile|phone|telepon|telp|whatsapp/.test(h)) s += 7;
      if (/(^|[^a-z])hp([^a-z]|$)|no_?hp|nomor/.test(h)) s += 4;
      if (f.type === "number") s += 2;
      if (/mail|canvass|karyawan|referral|reff|ulang|birth|bday/.test(h)) s -= 10;
      if (f.type === "checkbox") s -= 10;
      // Urutan tampil hanya penentu lemah: field teks pertama yang tersisa.
      if (s === 0 && ["text", "number", "tel", ""].includes(f.type)) s += 1;
      return s;
    },
    "nomor HP",
  );

  // Centang syarat di form Lotte terbukti tidak selalu punya name:
  // pada uji lapangan 2026-12-27 field-nya tidak ditemukan parser,
  // jadi centang itu kemungkinan hanya validasi tampilan (JavaScript)
  // dan tidak ikut terkirim ke server. Persetujuan customer sudah
  // dicentang eksplisit di form check-in kita sebelum lookup.
  // Karena itu terms OPSIONAL: bila ada checkbox bernama, kirim;
  // bila tidak ada, lanjut tanpa field centang.
  const namedCheckboxes = visible.filter((f) => f.type === "checkbox");
  const terms = namedCheckboxes.length === 0 ? null : pickField(namedCheckboxes, (f) => {
    const h = fieldHaystack(f);
    let s = 4;
    if (/setuju|syarat|ketentuan|terms|agree|persetujuan/.test(h)) s += 6;
    return s;
  }, "persetujuan syarat");

  const hidden = usable.filter((f) => f.type === "hidden");
  const submit = usable.find((f) => f.type === "submit") ?? null;

  // Form terverifikasi menampilkan awalan +62 terpisah, jadi yang dikirim
  // nomor lokal tanpa 0/62. Deteksi dari teks form; bila tidak ada +62,
  // kirim format 62... .
  const phoneNeedsLocalFormat = /\+62/.test(form.text);

  return { phone, email, canvasser, terms, hidden, submit, phoneNeedsLocalFormat };
}

function buildSubmissionBody(
  form: ParsedForm,
  mapping: FieldMapping,
  input: LookupInput,
): URLSearchParams {
  const body = new URLSearchParams();
  // Field tersembunyi (termasuk kemungkinan CSRF) diteruskan apa adanya.
  for (const h of mapping.hidden) body.set(h.name, h.value);

  const local = input.phone.slice(2); // 8xxxxxxxxx
  body.set(mapping.phone.name, mapping.phoneNeedsLocalFormat ? local : input.phone);
  body.set(mapping.email.name, input.email);
  body.set(mapping.canvasser.name, input.canvasserId);
  if (mapping.terms?.name) {
    body.set(mapping.terms.name, mapping.terms.value || "on");
  }
  if (mapping.submit?.name) body.set(mapping.submit.name, mapping.submit.value);
  return body;
}

type ContinueRegistration = {
  action: string;
  method: "POST";
  fields: {
    phone: string;
    email: string;
    canvasser: string;
    terms?: string;
    submit?: string;
  };
  values: {
    phone: string;
    terms?: string;
    submit?: string;
  };
};

// Spesifikasi untuk tombol "Lanjut daftar di Lotte" di frontend:
// browser user POST ulang ke action yang sama di tab baru, sehingga
// halaman Register New Member terbuka dengan nomor/email/ID terkunci.
// Sengaja TANPA field hidden/CSRF sesi backend: sesi browser user
// membuat sesinya sendiri di tab Lotte.
function buildContinueRegistration(
  form: ParsedForm,
  mapping: FieldMapping,
  input: LookupInput,
): ContinueRegistration {
  const local = input.phone.slice(2);
  const spec: ContinueRegistration = {
    action: form.action,
    method: "POST",
    fields: {
      phone: mapping.phone.name,
      email: mapping.email.name,
      canvasser: mapping.canvasser.name,
    },
    values: {
      phone: mapping.phoneNeedsLocalFormat ? local : input.phone,
    },
  };
  if (mapping.terms?.name) {
    spec.fields.terms = mapping.terms.name;
    spec.values.terms = mapping.terms.value || "on";
  }
  if (mapping.submit?.name) {
    spec.fields.submit = mapping.submit.name;
    spec.values.submit = mapping.submit.value;
  }
  return spec;
}

// ---------------------------------------------------------------------
// Cookie sesi sederhana
// ---------------------------------------------------------------------

class CookieJar {
  private jar = new Map<string, string>();

  absorb(headers: Headers): void {
    const anyHeaders = headers as Headers & { getSetCookie?: () => string[] };
    const fromGetter = typeof anyHeaders.getSetCookie === "function"
      ? anyHeaders.getSetCookie()
      : [];
    // Gabungkan keduanya: sebagian runtime menggabungkan Set-Cookie
    // menjadi satu string dan getSetCookie hanya mengembalikan sebagian.
    const cookies = [...fromGetter, ...splitSetCookie(headers.get("set-cookie"))];
    for (const c of cookies) {
      const pair = c.split(";")[0];
      const eq = pair.indexOf("=");
      if (eq > 0) {
        const name = pair.slice(0, eq).trim();
        const value = pair.slice(eq + 1).trim();
        if (value) this.jar.set(name, value);
        else this.jar.delete(name);
      }
    }
  }

  header(): string | null {
    if (this.jar.size === 0) return null;
    return [...this.jar.entries()].map(([k, v]) => `${k}=${v}`).join("; ");
  }
}

function splitSetCookie(raw: string | null): string[] {
  if (!raw) return [];
  // Pisah hanya pada koma yang diikuti nama cookie baru (bukan tanggal Expires).
  return raw.split(/,\s*(?=[^;,=]+?=)/g);
}

// ---------------------------------------------------------------------
// Parser hasil /new_userx/cek
// ---------------------------------------------------------------------

const NEXT_FIELD_LABELS: Array<[RegExp, string]> = [
  [/nama\s*depan/i, "nama_depan"],
  [/nama\s*belakang/i, "nama_belakang"],
  [/referral/i, "referral"],
  [/ulang\s*tahun|tanggal\s*lahir/i, "ulang_tahun"],
  [/provinsi/i, "provinsi"],
  [/\bkota\b|kabupaten/i, "kota"],
  [/kecamatan/i, "kecamatan"],
  [/kelurahan/i, "kelurahan"],
  [/kode\s*pos/i, "kode_pos"],
  [/detail\s*alamat/i, "detail_alamat"],
];

function parseLotteResult(html: string, finalUrl = ""): LotteResult {
  const text = htmlToText(html);

  if (/captcha|are you human|verify you are human|bot detection/i.test(text)) {
    throw new LotteLookupError(
      "LOTTE_BLOCKED",
      "LottemartPoint meminta verifikasi tambahan. Coba lagi nanti atau cek manual.",
    );
  }

  const registered = /sudah\s+terdaftar/i.test(text);
  const nameMatch = text.match(/nama\s*:\s*([^\n]+)/i);
  const cardMatch = text.match(/nomor\s*kartu\s*:\s*([0-9][0-9\s-]{5,})/i);
  const levelMatch = text.match(/level\s*:\s*([^\n]+)/i);

  if (registered && nameMatch && cardMatch) {
    return {
      status: "registered",
      custName: cleanValue(nameMatch[1]),
      custNo: cardMatch[1].replace(/\D/g, ""),
      level: levelMatch ? cleanValue(levelMatch[1]) : null,
    };
  }

  const looksLikeContinuation =
    /register\s+new\s+member/i.test(text) &&
    /nama\s*depan/i.test(text) &&
    /nama\s*belakang/i.test(text);
  if (looksLikeContinuation) {
    const nextFields = NEXT_FIELD_LABELS
      .filter(([re]) => re.test(text))
      .map(([, key]) => key);
    return { status: "unregistered", nextFields };
  }

  if (registered) {
    throw new LotteLookupError(
      "LOTTE_RESULT_UNPARSED",
      "Halaman hasil menyatakan sudah terdaftar, tetapi nama/nomor kartu tidak terbaca.",
      { finalPath: safePath(finalUrl) },
    );
  }

  throw new LotteLookupError(
    "LOTTE_RESULT_UNPARSED",
    "Hasil LottemartPoint tidak dikenali. Struktur halaman mungkin berubah.",
    { finalPath: safePath(finalUrl) },
  );
}

function cleanValue(s: string): string {
  return s.replace(/\s+/g, " ").replace(/\/+$/, "").trim();
}

// ---------------------------------------------------------------------
// Form daftar langsung (generik multi-tahap, tanpa menebak nama field)
// ---------------------------------------------------------------------

type RegistrationField = {
  name: string;
  id: string;
  placeholder: string;
  type: string;
  label: string;
  required: boolean;
  readonly: boolean;
  value: string;
  options?: FormOption[];
  // select tanpa options dari HTML: di situs Lotte options-nya dimuat
  // AJAX (alamat berjenjang). Frontend merendernya sebagai input teks
  // bebas; nilai dikirim apa adanya dan mungkin ditolak server Lotte
  // bila mengharapkan kode wilayah, bukan nama.
  optionsMissing?: boolean;
};

type RegistrationForm = {
  fields: RegistrationField[];
  submitLabel: string | null;
};

type RegistrationOutcome =
  | { status: "registered"; custName: string; custNo: string; level: string | null; message: string }
  | { status: "next_step"; message: string; registrationForm: RegistrationForm }
  | { status: "register_error"; message: string; registrationForm: RegistrationForm }
  | { status: "unknown"; message: string };

const NON_FILLABLE = ["hidden", "submit", "button", "reset", "image", "file"];

function fieldDisplayLabel(f: FormField): string {
  const raw = (f.label || f.context || f.ariaLabel || f.placeholder || f.name)
    .replace(/\s+/g, " ").replace(/[:*]\s*$/, "").trim();
  return raw || f.name;
}

function chooseContinuationForm(forms: ParsedForm[]): ParsedForm | null {
  const scored = forms.map((f) => {
    const fillable = f.fields.filter((x) => x.name && !x.disabled && !NON_FILLABLE.includes(x.type));
    let score = fillable.length;
    if (/register|daftar|otp|verifikasi|password/i.test(f.text)) score += 3;
    if (f.method === "POST") score += 1;
    return { f, score, fillable: fillable.length };
  }).filter((x) => x.fillable > 0).sort((a, b) => b.score - a.score);
  return scored[0]?.f ?? null;
}


type AddressLevel = "provinsi" | "kota" | "kecamatan" | "kelurahan" | "kode_pos" | "detail_alamat";

// Deteksi level alamat dari metadata field saja (nama/id/label/
// placeholder/teks option pertama), bukan menebak nama field untuk
// pengiriman: nama asli tetap dipakai apa adanya saat submit.
function addressLevelOfField(
  f: Pick<FormField, "name" | "id" | "label" | "context" | "placeholder" | "ariaLabel" | "options">,
): AddressLevel | null {
  const h = [f.name, f.id, f.label, f.context, f.placeholder, f.ariaLabel,
    f.options?.[0]?.label ?? ""].join(" ").toLowerCase();
  if (/kode\s*pos|postal|zip/.test(h)) return "kode_pos";
  if (/detail\s*alamat|alamat\s*lengkap/.test(h)) return "detail_alamat";
  if (/kelurahan|desa\b|village/.test(h)) return "kelurahan";
  if (/kecamatan|district/.test(h)) return "kecamatan";
  if (/provinsi|province|state/.test(h)) return "provinsi";
  if (/\bkota\b|kabupaten|city|regency/.test(h)) return "kota";
  if (/pilih\s*alamat/.test(h)) return "provinsi";
  return null;
}

const ADDRESS_LABELS: Record<AddressLevel, string> = {
  provinsi: "Provinsi",
  kota: "Kota",
  kecamatan: "Kecamatan",
  kelurahan: "Kelurahan",
  kode_pos: "Kode Pos",
  detail_alamat: "Detail Alamat",
};

function canonicalFieldLabel(f: FormField, addressIndex: number): string {
  const level = addressLevelOfField(f);
  const raw = fieldDisplayLabel(f);
  const generic = /^-+>?\s*$/.test(raw) || /^pilih\s*alamat$/i.test(raw) ||
    /^pilih\s+(provinsi|kota|kecamatan|kelurahan)$/i.test(raw);
  if (level && generic) return ADDRESS_LABELS[level];
  // Urutan select alamat sesudah provinsi bila labelnya hanya panah:
  // provinsi -> kota -> kecamatan -> kelurahan (bukti lapangan).
  if (!level && generic && f.type === "select") {
    const seq: AddressLevel[] = ["provinsi", "kota", "kecamatan", "kelurahan"];
    const guessed = seq[addressIndex];
    if (guessed) return ADDRESS_LABELS[guessed];
  }
  return raw;
}

function buildRegistrationForm(form: ParsedForm): RegistrationForm {
  let addressSelectIndex = 0;
  const fields: RegistrationField[] = form.fields
    .filter((f) => f.name && !f.disabled && !NON_FILLABLE.includes(f.type))
    .map((f) => {
      const isSelect = f.type === "select";
      const selected = f.options.find((o) => o.selected);
      const label = canonicalFieldLabel(f, isSelect ? addressSelectIndex : -1);
      if (isSelect && (addressLevelOfField(f) || /^-+>/.test(fieldDisplayLabel(f)) ||
          /pilih\s*(alamat|provinsi|kota|kecamatan|kelurahan)/i.test(fieldDisplayLabel(f)))) {
        addressSelectIndex++;
      }
      return {
        name: f.name,
        id: f.id,
        placeholder: f.placeholder,
        type: f.type,
        label,
        required: f.required,
        readonly: f.readonly,
        value: isSelect ? (selected?.value ?? f.options[0]?.value ?? "") : f.value,
        ...(isSelect ? { options: f.options } : {}),
        ...(isSelect && f.options.length === 0 ? { optionsMissing: true } : {}),
      };
    });
  const submit = form.fields.find((f) => f.type === "submit");
  return { fields, submitLabel: submit ? (fieldDisplayLabel(submit) || null) : null };
}

// Body submit form lanjutan: hidden + readonly dari HTML apa adanya,
// field isian HANYA dari nama yang ada di form hasil parse. Nama asing
// dari frontend diabaikan, tidak diteruskan.
function buildRegistrationBody(
  form: ParsedForm,
  fields: Record<string, string>,
): URLSearchParams {
  const body = new URLSearchParams();
  for (const f of form.fields) {
    if (!f.name || f.disabled) continue;
    if (f.type === "hidden" || f.readonly) {
      body.set(f.name, f.value);
      continue;
    }
    if (NON_FILLABLE.includes(f.type)) continue;
    if (f.type === "checkbox" || f.type === "radio") {
      const v = fields[f.name];
      if (v !== undefined && v !== "") body.set(f.name, v);
      else if (v === undefined && f.checked) body.set(f.name, f.value || "on");
      continue;
    }
    if (fields[f.name] !== undefined) {
      body.set(f.name, fields[f.name]);
    } else if (f.type === "select") {
      const selected = f.options.find((o) => o.selected) ?? f.options[0];
      if (selected) body.set(f.name, selected.value);
    } else if (f.value) {
      body.set(f.name, f.value);
    }
  }
  const submit = form.fields.find((f) => f.type === "submit" && f.name && !f.disabled);
  if (submit) body.set(submit.name, submit.value);
  return body;
}

function redactSnippet(text: string): string {
  return text
    .replace(/[^\s@]+@[^\s@]+\.[^\s@]+/g, "[email]")
    .replace(/\+?\d[\d\s-]{7,}\d/g, "[nomor]")
    .replace(/\s+/g, " ").trim().slice(0, 300);
}

function extractPageMessage(text: string, pattern: RegExp): string {
  const lines = text.split("\n").map((l) => l.trim()).filter(Boolean);
  const hit = lines.filter((l) => pattern.test(l)).slice(0, 3);
  return redactSnippet(hit.join(" "));
}

function parseRegistrationOutcome(
  html: string,
  finalUrl = "",
  previousFieldNames: string[] = [],
): RegistrationOutcome {
  const text = htmlToText(html);
  if (/captcha|are you human|verify you are human|bot detection/i.test(text)) {
    throw new LotteLookupError(
      "LOTTE_BLOCKED",
      "LottemartPoint meminta verifikasi tambahan. Coba lagi nanti atau daftar manual.",
    );
  }
  const nameMatch = text.match(/nama\s*:\s*([^\n]+)/i);
  const cardMatch = text.match(/(?:nomor\s*kartu|cust\.?\s*no\.?|card\s*no\.?)\s*:?\s*([0-9][0-9\s-]{5,})/i);
  const levelMatch = text.match(/level\s*:\s*([^\n]+)/i);
  const successText = /sudah\s+terdaftar|berhasil\s+(?:terdaftar|mendaftar|registrasi|dibuat)|pendaftaran\s+(?:berhasil|selesai)|selamat[^.\n]*member|registrasi\s+berhasil/i.test(text);
  if (successText && (cardMatch || /sudah\s+terdaftar|berhasil/i.test(text))) {
    return {
      status: "registered",
      custName: nameMatch ? cleanValue(nameMatch[1]) : "",
      custNo: cardMatch ? cardMatch[1].replace(/\D/g, "") : "",
      level: levelMatch ? cleanValue(levelMatch[1]) : null,
      message: extractPageMessage(text, /terdaftar|berhasil|selamat/i) ||
        "Member terdaftar di LottemartPoint.",
    };
  }

  const form = chooseContinuationForm(parseForms(html, finalUrl || LOTTE_FORM_URL));
  if (form) {
    const registrationForm = buildRegistrationForm(form);
    const fillableNames = registrationForm.fields.filter((f) => !f.readonly).map((f) => f.name);
    const errorMsg = extractPageMessage(
      text,
      /wajib|tidak\s+valid|gagal|error|sudah\s+(?:digunakan|terdaftar|ada)|periksa|tidak\s+boleh|harus\s+diisi|format/i,
    );
    const sameAsBefore = previousFieldNames.length > 0 &&
      fillableNames.every((n) => previousFieldNames.includes(n));
    const otpOrPassword = /otp|kode\s+verifikasi|password|kata\s+sandi|pin\b/i.test(text) ||
      registrationForm.fields.some((f) => f.type === "password");
    if (!sameAsBefore || otpOrPassword) {
      return {
        status: "next_step",
        message: extractPageMessage(text, /otp|kode|verifikasi|password|kata\s+sandi|langkah|tahap/i) ||
          "Satu tahap lagi dari LottemartPoint. Isi form berikut untuk melanjutkan pendaftaran.",
        registrationForm,
      };
    }
    return {
      status: "register_error",
      message: errorMsg || "Pendaftaran belum diterima LottemartPoint. Periksa isian lalu coba lagi.",
      registrationForm,
    };
  }

  return {
    status: "unknown",
    message: "Hasil pendaftaran tidak dikenali. Ringkasan halaman: " +
      (redactSnippet(text) || "(halaman kosong)"),
  };
}

// ---------------------------------------------------------------------
// Audit alamat berjenjang: endpoint AJAX dari inline script halaman
// lanjutan. HANYA metadata (nama/id/label select, jumlah option, URL
// endpoint, method, nama parameter) — tidak ada nilai pribadi.
// Endpoint TIDAK ditebak: mode address_options hanya memakai kandidat
// yang benar-benar terdeteksi di HTML sesi itu.
// ---------------------------------------------------------------------

// Level options cascading: alamat berjenjang + tipe usaha (type22
// dimuat AJAX sesudah type1 dipilih, bukti lapangan 2026-12-27).
type OptionsLevel = "kota" | "kecamatan" | "kelurahan" | "usaha";

type AddressEndpoint = {
  url: string;
  method: string;
  params: string[];
  level: AddressLevel | "usaha" | null;
};

type AddressAudit = {
  selects: Array<{
    name: string;
    id: string;
    label: string;
    optionCount: number;
    firstOptions: string[];
  }>;
  endpoints: AddressEndpoint[];
  // Path script eksternal same-host yang ikut dipindai (tanpa query,
  // tanpa isi). Bukti lapangan 2026-12-27: endpoint AJAX tidak ada di
  // inline script, jadi script aplikasi eksternal harus ikut dibaca.
  scripts: string[];
};

const ADDRESS_KEYWORDS = /kota|kecamatan|kelurahan|alamat|provinsi|region|wilayah|district|village|city|province|usaha|bisnis|retail|kategori|type2|type22/i;

function inferEndpointLevel(text: string): AddressLevel | "usaha" | null {
  const t = text.toLowerCase();
  if (/usaha|bisnis|retail|kategori|type22|type2\b|pilih\s*usaha/.test(t)) return "usaha";
  if (/kelurahan|village/.test(t)) return "kelurahan";
  if (/kecamatan|district/.test(t)) return "kecamatan";
  if (/\bkota\b|kabupaten|city|regency/.test(t)) return "kota";
  if (/provinsi|province/.test(t)) return "provinsi";
  return null;
}

function extractParamNames(windowText: string, url: string): string[] {
  const params = new Set<string>();
  try {
    for (const k of new URL(url).searchParams.keys()) params.add(k);
  } catch { /* url relatif belum absolut: abaikan */ }
  const dataMatch = windowText.match(/\bdata\s*:\s*\{([\s\S]{0,600}?)\}/);
  if (dataMatch) {
    const keyRe = /(?:^|[,{])\s*['"]?([A-Za-z_$][\w$-]*)['"]?\s*:/g;
    let km: RegExpExecArray | null;
    while ((km = keyRe.exec(dataMatch[1])) !== null) params.add(km[1]);
  }
  // Pola $.getJSON(url, { kota_id: ... }) / $.get(url, { ... })
  const argObj = windowText.match(/,\s*\{([\s\S]{0,300}?)\}/);
  if (argObj && !/\burl\s*:/.test(argObj[1])) {
    const keyRe2 = /(?:^|[,{])\s*['"]?([A-Za-z_$][\w$-]*)['"]?\s*:/g;
    let km2: RegExpExecArray | null;
    while ((km2 = keyRe2.exec(argObj[1])) !== null) params.add(km2[1]);
  }
  const appendRe = /\.append\(\s*['"]([\w$-]+)['"]/g;
  let am: RegExpExecArray | null;
  while ((am = appendRe.exec(windowText)) !== null) params.add(am[1]);
  // Pola query string dibangun manual: '?prov_id=' + nilai
  const qsRe = /[?&]([A-Za-z_][\w-]*)=/g;
  let qm: RegExpExecArray | null;
  while ((qm = qsRe.exec(windowText)) !== null) params.add(qm[1]);
  return [...params].slice(0, 12);
}

// Script eksternal yang jelas library: dilewati agar batas pindai
// dipakai script aplikasi. Nama aplikasi (app/custom/main/register/
// member/alamat/dll) tidak pernah cocok pola ini.
const LIBRARY_SCRIPT_RE =
  /(^|[-_.])(jquery|select2|bootstrap|popper|moment|lodash|underscore|sweetalert2?|datatables?|modernizr|html5shiv|chart|fontawesome|vue|react|angular)([-_.]|$)/i;

const MAX_EXTERNAL_SCRIPTS = 12;

// URL script eksternal <script src> same-host Lotte dari HTML
// lanjutan. Host lain tidak pernah diambil; library jelas dilewati;
// script yang namanya berbau aplikasi diprioritaskan sebelum batas.
function extractExternalScriptUrls(html: string, baseUrl: string): string[] {
  const lotteHost = new URL(LOTTE_FORM_URL).hostname;
  const found: string[] = [];
  const seen = new Set<string>();
  const tagRe = /<script\b([^>]*)>/gi;
  let tm: RegExpExecArray | null;
  while ((tm = tagRe.exec(html)) !== null) {
    const attrs = parseAttrs("<script" + tm[1] + ">");
    const src = (attrs.src ?? "").trim();
    if (!src || src.startsWith("data:") || src.startsWith("javascript:")) continue;
    let abs: URL;
    try {
      abs = new URL(src, baseUrl);
    } catch {
      continue;
    }
    if (abs.protocol !== "https:" && abs.protocol !== "http:") continue;
    if (abs.hostname !== lotteHost) continue;
    const basename = abs.pathname.split("/").pop() ?? "";
    if (LIBRARY_SCRIPT_RE.test(basename)) continue;
    const key = abs.toString();
    if (seen.has(key)) continue;
    seen.add(key);
    found.push(key);
  }
  const appScore = (u: string) =>
    /app|custom|main|register|member|canvass|alamat|wilayah|usaha|form|script/i
        .test(new URL(u).pathname)
      ? 0
      : 1;
  return found
    .map((u, i) => ({ u, i }))
    .sort((a, b) => appScore(a.u) - appScore(b.u) || a.i - b.i)
    .slice(0, MAX_EXTERNAL_SCRIPTS)
    .map((x) => x.u);
}

function extractAddressEndpoints(
  html: string,
  baseUrl: string,
  extraScripts: string[] = [],
): AddressEndpoint[] {
  const scripts: string[] = [];
  const scriptRe = /<script\b[^>]*>([\s\S]*?)<\/script>/gi;
  let sm: RegExpExecArray | null;
  while ((sm = scriptRe.exec(html)) !== null) {
    if (sm[1].trim()) scripts.push(sm[1]);
  }
  for (const extra of extraScripts) {
    if (extra && extra.trim()) scripts.push(extra);
  }
  const found = new Map<string, AddressEndpoint>();
  const consider = (rawUrl: string, method: string, windowText: string) => {
    const clean = rawUrl.trim();
    if (!clean || clean.startsWith("#") || clean.startsWith("javascript:")) return;
    let abs: string;
    try {
      abs = new URL(clean, baseUrl).toString();
    } catch {
      return;
    }
    if (!ADDRESS_KEYWORDS.test(abs) && !ADDRESS_KEYWORDS.test(windowText.slice(0, 400))) return;
    // Hanya host Lotte yang sama; endpoint luar tidak pernah dipanggil.
    try {
      if (new URL(abs).hostname !== new URL(LOTTE_FORM_URL).hostname) return;
    } catch {
      return;
    }
    const key = method + " " + abs;
    if (!found.has(key)) {
      found.set(key, {
        url: abs,
        method,
        params: extractParamNames(windowText.slice(0, 400), abs),
        level: inferEndpointLevel(abs) ??
          inferEndpointLevel(windowText.slice(0, 200)),
      });
    }
  };

  for (const script of scripts) {
    // Pola $.ajax({url:..., type/method:..., data:{...}}), fetch(url,...),
    // $.get/$.post/$.getJSON(url, data), $('#x').load(url)
    const callRe = /(\$\.ajax|\$\.getJSON|\$\.get|\$\.post|\.load|fetch)\s*\(/g;
    let cm: RegExpExecArray | null;
    while ((cm = callRe.exec(script)) !== null) {
      // Jendela berhenti sebelum panggilan AJAX berikutnya supaya
      // parameter panggilan lain tidak ikut tertangkap.
      const rest = script.slice(cm.index + cm[0].length);
      const nextCall = rest.search(/\$\.(ajax|getJSON|get|post)\s*\(|fetch\s*\(/);
      const windowEnd = nextCall >= 0
        ? cm.index + cm[0].length + nextCall
        : cm.index + 700;
      const windowText = script.slice(cm.index, Math.min(windowEnd, cm.index + 700));
      const urlMatch = windowText.match(/\burl\s*:\s*(['"`])((?:(?!\1)[\s\S])*?)\1/) ||
        windowText.match(/^[^('"`]*\(\s*(['"`])((?:(?!\1)[\s\S])*?)\1/);
      if (!urlMatch) continue;
      let method = "GET";
      if (cm[1] === "$.post") method = "POST";
      const methodMatch = windowText.match(/\b(?:type|method)\s*:\s*['"](GET|POST)['"]/i);
      if (methodMatch) method = methodMatch[1].toUpperCase();
      consider(urlMatch[2], method, windowText);
    }
    // Pola select2 / konfigurasi: url: '...kota...' tanpa $.ajax di dekatnya
    const urlPropRe = /\burl\s*:\s*(['"`])((?:(?!\1)[\s\S])*?)\1/g;
    let um: RegExpExecArray | null;
    while ((um = urlPropRe.exec(script)) !== null) {
      const windowText = script.slice(Math.max(0, um.index - 200), um.index + 800);
      const methodMatch = windowText.match(/\b(?:type|method)\s*:\s*['"](GET|POST)['"]/i);
      consider(um[2], methodMatch ? methodMatch[1].toUpperCase() : "GET", windowText);
    }
    // Pola variabel: var urlKota = '/wilayah/kota'; $.ajax({url: urlKota})
    const assignRe = /\b[\w$]*(?:url|endpoint)[\w$]*\s*=\s*(['"`])((?:(?!\1)[\s\S])*?)\1/gi;
    let am2: RegExpExecArray | null;
    while ((am2 = assignRe.exec(script)) !== null) {
      const windowText = script.slice(Math.max(0, am2.index - 200), am2.index + 800);
      const methodMatch = windowText.match(/\b(?:type|method)\s*:\s*['"](GET|POST)['"]/i);
      consider(am2[2], methodMatch ? methodMatch[1].toUpperCase() : "GET", windowText);
    }
  }
  return [...found.values()].slice(0, 20);
}

function buildAddressAudit(
  html: string,
  form: ParsedForm | null,
  baseUrl: string,
  extraScripts: string[] = [],
  scannedScriptUrls: string[] = [],
): AddressAudit {
  let selectIndex = 0;
  const selects = (form?.fields ?? [])
    .filter((f) => f.type === "select")
    .map((f) => {
      const label = canonicalFieldLabel(f, selectIndex);
      if (addressLevelOfField(f) || /^-+>/.test(fieldDisplayLabel(f))) selectIndex++;
      return {
        name: f.name,
        id: f.id,
        label,
        optionCount: f.options.length,
        firstOptions: f.options.slice(0, 3).map((o) => o.label || o.value),
      };
    });
  return {
    selects,
    endpoints: extractAddressEndpoints(html, baseUrl, extraScripts),
    scripts: scannedScriptUrls.map((u) => {
      try {
        return new URL(u).pathname;
      } catch {
        return u;
      }
    }),
  };
}

function chooseAddressEndpoint(
  endpoints: AddressEndpoint[],
  level: OptionsLevel,
): AddressEndpoint | null {
  const exact = endpoints.filter((e) => e.level === level);
  if (exact.length === 1) return exact[0];
  if (exact.length > 1) {
    // Utamakan yang punya nama parameter terdeteksi.
    const withParams = exact.filter((e) => e.params.length > 0);
    return withParams.length === 1 ? withParams[0] : null;
  }
  return null;
}

// Bangun request options HANYA dari endpoint + nama parameter yang
// terdeteksi. Parameter induk dipilih dari nama yang mengandung level
// induk/id/parent; bila tidak ada nama parameter sama sekali, null
// (tidak menebak).
function buildAddressOptionsRequest(
  endpoint: AddressEndpoint,
  level: OptionsLevel,
  parentValue: string,
): { url: string; method: string; body: string | null } | null {
  if (!endpoint.params.length) return null;
  const parentWords = level === "kota"
    ? /prov|province|state/
    : level === "kecamatan"
    ? /kota|kabupaten|city|regency/
    : level === "kelurahan"
    ? /kecamatan|district/
    : /type|usaha|bisnis|kategori|retail/;
  const parentParam = endpoint.params.find((p) => parentWords.test(p.toLowerCase())) ||
    endpoint.params.find((p) => /^(id|parent|value|kode|code)$/i.test(p)) ||
    (endpoint.params.length === 1 ? endpoint.params[0] : null);
  if (!parentParam) return null;
  const values = new URLSearchParams();
  for (const p of endpoint.params) {
    values.set(p, p === parentParam ? parentValue : "");
  }
  if (endpoint.method === "POST") {
    return { url: endpoint.url, method: "POST", body: values.toString() };
  }
  const url = new URL(endpoint.url);
  for (const [k, v] of values.entries()) url.searchParams.set(k, v);
  return { url: url.toString(), method: "GET", body: null };
}

type AddressOption = { value: string; label: string };

// Parse respons options JSON atau HTML <option> jadi [{value,label}].
function parseAddressOptions(text: string): AddressOption[] {
  const trimmed = text.trim();
  if (!trimmed) return [];
  if (/<option\b/i.test(trimmed)) {
    const out: AddressOption[] = [];
    const optRe = /<option\b([^>]*)>([\s\S]*?)<\/option>/gi;
    let om: RegExpExecArray | null;
    while ((om = optRe.exec(trimmed)) !== null) {
      const oa = parseAttrs("<option" + om[1] + ">");
      const label = htmlToText(om[2]).replace(/\s+/g, " ").trim();
      out.push({ value: oa.value ?? label, label });
    }
    return out;
  }
  let data: unknown;
  try {
    data = JSON.parse(trimmed);
  } catch {
    return [];
  }
  const arrays: unknown[][] = [];
  const visit = (node: unknown, depth: number) => {
    if (depth > 4 || node === null || typeof node !== "object") return;
    if (Array.isArray(node)) {
      arrays.push(node);
      node.forEach((x) => visit(x, depth + 1));
      return;
    }
    Object.values(node as Record<string, unknown>).forEach((x) => visit(x, depth + 1));
  };
  visit(data, 0);
  for (const arr of arrays) {
    const out: AddressOption[] = [];
    for (const item of arr) {
      if (item === null || typeof item !== "object") continue;
      const rec = item as Record<string, unknown>;
      const value = rec.id ?? rec.value ?? rec.kode ?? rec.code ?? rec.val;
      const label = rec.name ?? rec.nama ?? rec.label ?? rec.text ?? rec.title;
      if (value !== undefined && label !== undefined) {
        out.push({ value: String(value), label: String(label) });
      }
    }
    if (out.length) return out;
  }
  // Bentuk peta {id: nama, ...}
  if (data && typeof data === "object" && !Array.isArray(data)) {
    const entries = Object.entries(data as Record<string, unknown>)
      .filter(([, v]) => typeof v === "string" || typeof v === "number");
    if (entries.length >= 2) {
      return entries.map(([k, v]) => ({ value: k, label: String(v) }));
    }
  }
  return [];
}

// Edge Function: cek-member-lotte
// Check-in Peta Rute Tim -> backend ini -> LottemartPoint -> hasil ringkas.
//
// Keamanan:
// - Wajib JWT user Supabase + profiles.approved = true (dicek ulang di SQL).
// - ID canvasser diambil dari canvasser_profiles milik user login,
//   TIDAK diterima dari frontend (anti memakai ID canvasser orang lain).
// - Email adalah email warung/customer yang diisi saat check-in.
// - Rate limit + audit hash/mask lewat RPC claim_member_lookup.
// - Lookup (NEXT pertama) dan, atas mode 'register', pendaftaran langsung
//   generik multi-tahap: form lanjutan diparse, field hanya diteruskan
//   bila namanya ada di form hasil parse. Nilai fields (nama/tanggal
//   lahir/alamat/OTP/password) tidak pernah di-log atau disimpan audit.


const env = (key: string): string | undefined =>
  // deno-lint-ignore no-explicit-any
  (globalThis as any).Deno?.env?.get(key) ??
  // deno-lint-ignore no-explicit-any
  (globalThis as any).process?.env?.[key];

const SUPABASE_URL = env("SUPABASE_URL") ?? "";
const SUPABASE_ANON_KEY =
  env("SUPABASE_ANON_KEY") ?? env("SUPABASE_PUBLISHABLE_KEY") ?? "";
const SUPABASE_SERVICE_ROLE_KEY =
  env("SUPABASE_SERVICE_ROLE_KEY") ?? env("SUPABASE_SECRET_KEY") ?? "";
const LOOKUP_HASH_SALT = env("LOOKUP_HASH_SALT") ?? "";
const LOTTE_TIMEOUT_MS = Number(env("LOTTE_TIMEOUT_MS") ?? "15000");

const DEFAULT_ORIGINS = [
  "https://akunsales.github.io",
  "http://localhost:3000",
  "http://localhost:5173",
  "http://localhost:8000",
  "http://127.0.0.1:3000",
  "http://127.0.0.1:5173",
  "http://127.0.0.1:8000",
];
const ALLOWED_ORIGINS = (env("ALLOWED_ORIGINS") ?? DEFAULT_ORIGINS.join(","))
  .split(",").map((s) => s.trim()).filter(Boolean);

function corsHeaders(req: Request): Record<string, string> | null {
  const origin = req.headers.get("origin");
  if (!origin) return {}; // non-browser (curl/dashboard test) tanpa CORS
  const allowed = ALLOWED_ORIGINS.some((o) =>
    o === origin ||
    (o.endsWith(":*") && origin.startsWith(o.slice(0, -1)))
  );
  if (!allowed) return null;
  return {
    "Access-Control-Allow-Origin": origin,
    "Access-Control-Allow-Headers":
      "authorization, x-client-info, apikey, content-type",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Vary": "Origin",
  };
}

function json(
  req: Request,
  status: number,
  body: Record<string, unknown>,
  extra: Record<string, string> = {},
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json",
      ...(corsHeaders(req) ?? {}),
      ...extra,
    },
  });
}

async function sha256Hex(text: string): Promise<string> {
  const data = new TextEncoder().encode(text);
  const digest = await crypto.subtle.digest("SHA-256", data);
  return [...new Uint8Array(digest)]
    .map((b) => b.toString(16).padStart(2, "0")).join("");
}

async function fetchWithTimeout(
  url: string,
  init: RequestInit,
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), LOTTE_TIMEOUT_MS);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } catch (e) {
    if (e instanceof DOMException && e.name === "AbortError") {
      throw new LotteLookupError(
        "LOTTE_TIMEOUT",
        "LottemartPoint tidak merespons. Coba lagi sebentar lagi.",
      );
    }
    throw new LotteLookupError(
      "LOTTE_UNREACHABLE",
      "Backend tidak bisa menghubungi LottemartPoint.",
    );
  } finally {
    clearTimeout(timer);
  }
}

const BROWSER_HEADERS = {
  "User-Agent":
    "Mozilla/5.0 (Linux; Android 13) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Mobile Safari/537.36",
  "Accept-Language": "id-ID,id;q=0.9,en;q=0.8",
  "Accept": "text/html,application/xhtml+xml",
};

async function postForm(
  jar: CookieJar,
  action: string,
  body: URLSearchParams,
  referer: string,
): Promise<Response> {
  const cookie = jar.header();
  const res = await fetchWithTimeout(action, {
    method: "POST",
    headers: {
      ...BROWSER_HEADERS,
      "Content-Type": "application/x-www-form-urlencoded",
      "Referer": referer,
      "Origin": new URL(LOTTE_FORM_URL).origin,
      ...(cookie ? { "Cookie": cookie } : {}),
    },
    body: body.toString(),
    redirect: "follow",
  });
  jar.absorb(res.headers);
  if (!res.ok) {
    throw new LotteLookupError(
      "LOTTE_HTTP_ERROR",
      `Halaman LottemartPoint menjawab HTTP ${res.status}.`,
    );
  }
  return res;
}

// Script eksternal same-host dari HTML lanjutan: endpoint AJAX
// alamat/usaha terbukti tidak ada di inline script (audit lapangan
// 2026-12-27), jadi script aplikasi ikut dibaca dengan cookie sesi
// yang sama. Batas jumlah dari extractExternalScriptUrls, batas
// ukuran per file di sini; gagal satu file tidak menggagalkan flow.
const MAX_SCRIPT_BYTES = 512 * 1024;

async function fetchExternalScripts(
  jar: CookieJar,
  html: string,
  baseUrl: string,
): Promise<{ texts: string[]; scanned: string[] }> {
  const urls = extractExternalScriptUrls(html, baseUrl);
  const cookie = jar.header();
  const results = await Promise.allSettled(urls.map(async (url) => {
    const res = await fetchWithTimeout(url, {
      method: "GET",
      headers: {
        ...BROWSER_HEADERS,
        "Accept": "application/javascript, text/javascript, */*",
        "Referer": baseUrl,
        ...(cookie ? { "Cookie": cookie } : {}),
      },
      redirect: "follow",
    });
    jar.absorb(res.headers);
    if (!res.ok) throw new Error("HTTP " + res.status);
    // Redirect keluar host Lotte: isinya tidak dipakai.
    if (new URL(res.url || url).hostname !== new URL(LOTTE_FORM_URL).hostname) {
      throw new Error("redirect keluar host");
    }
    const declared = Number(res.headers.get("content-length") ?? "0");
    if (declared > MAX_SCRIPT_BYTES * 4) throw new Error("script terlalu besar");
    const text = await res.text();
    return text.slice(0, MAX_SCRIPT_BYTES);
  }));
  const texts: string[] = [];
  const scanned: string[] = [];
  results.forEach((r, i) => {
    if (r.status === "fulfilled") {
      texts.push(r.value);
      scanned.push(urls[i]);
    }
  });
  return { texts, scanned };
}

// Satu sesi cookie: GET form awal -> POST cek -> (mode register dan
// belum terdaftar) POST form lanjutan. Backend stateless: frontend
// menggabungkan fields tahap sebelumnya pada submit berikutnya,
// karena tiap invoke mengulang dari awal.
async function lookupAtLotte(input: {
  phone: string;
  email: string;
  canvasserId: string;
  mode: "lookup" | "register" | "address_options";
  fields: Record<string, string>;
  level?: "kota" | "kecamatan" | "kelurahan" | "usaha";
  parentValue?: string;
}) {
  const jar = new CookieJar();
  const formRes = await fetchWithTimeout(LOTTE_FORM_URL, {
    method: "GET",
    headers: BROWSER_HEADERS,
    redirect: "follow",
  });
  jar.absorb(formRes.headers);
  if (!formRes.ok) {
    throw new LotteLookupError(
      "LOTTE_HTTP_ERROR",
      `Halaman form LottemartPoint menjawab HTTP ${formRes.status}.`,
    );
  }
  const formHtml = await formRes.text();
  const form = chooseInitialForm(parseForms(formHtml, formRes.url || LOTTE_FORM_URL));
  const mapping = mapInitialFormFields(form);
  const body = buildSubmissionBody(form, mapping, input);
  const resultRes = await postForm(jar, form.action, body, LOTTE_FORM_URL);
  const resultHtml = await resultRes.text();
  const result = parseLotteResult(resultHtml, resultRes.url);
  if (result.status === "registered") {
    return { kind: "registered" as const, result };
  }
  const continuation = chooseContinuationForm(
    parseForms(resultHtml, resultRes.url || form.action),
  );
  const continueRegistration = buildContinueRegistration(form, mapping, input);
  const registrationForm = continuation ? buildRegistrationForm(continuation) : null;
  const external = await fetchExternalScripts(
    jar, resultHtml, resultRes.url || form.action);
  const addressAudit = buildAddressAudit(
    resultHtml, continuation, resultRes.url || form.action,
    external.texts, external.scanned);
  if (input.mode === "address_options") {
    const level = input.level ?? "kota";
    const endpoint = chooseAddressEndpoint(addressAudit.endpoints, level);
    const request = endpoint
      ? buildAddressOptionsRequest(endpoint, level, input.parentValue ?? "")
      : null;
    if (!endpoint || !request) {
      throw new LotteLookupError(
        "ADDRESS_ENDPOINT_UNKNOWN",
        "Endpoint pilihan " + level + " belum terdeteksi dari halaman Lotte. " +
          "Kirim screenshot kotak audit alamat di bawah form daftar.",
        { addressAudit },
      );
    }
    const cookie = jar.header();
    const optRes = await fetchWithTimeout(request.url, {
      method: request.method,
      headers: {
        ...BROWSER_HEADERS,
        "Accept": "application/json, text/html",
        "X-Requested-With": "XMLHttpRequest",
        "Referer": resultRes.url || form.action,
        ...(request.method === "POST"
          ? { "Content-Type": "application/x-www-form-urlencoded" } : {}),
        ...(cookie ? { "Cookie": cookie } : {}),
      },
      ...(request.body ? { body: request.body } : {}),
      redirect: "follow",
    });
    jar.absorb(optRes.headers);
    if (!optRes.ok) {
      throw new LotteLookupError(
        "ADDRESS_OPTIONS_FAILED",
        "Pilihan " + level + " gagal dimuat dari Lotte (HTTP " + optRes.status + ").",
        { addressAudit },
      );
    }
    const options = parseAddressOptions(await optRes.text());
    if (!options.length) {
      throw new LotteLookupError(
        "ADDRESS_OPTIONS_EMPTY",
        "Pilihan " + level + " kosong/tidak terbaca dari Lotte.",
        { addressAudit },
      );
    }
    return { kind: "address_options" as const, level, options, addressAudit };
  }
  if (input.mode !== "register" || !continuation) {
    return { kind: "unregistered" as const, result, continueRegistration, registrationForm, addressAudit };
  }
  const regBody = buildRegistrationBody(continuation, input.fields);
  const regRes = await postForm(jar, continuation.action, regBody, resultRes.url || form.action);
  const regHtml = await regRes.text();
  const previousNames = (registrationForm?.fields ?? [])
    .filter((f) => !f.readonly).map((f) => f.name);
  const outcome = parseRegistrationOutcome(regHtml, regRes.url, previousNames);
  return { kind: "register_outcome" as const, outcome, continueRegistration, addressAudit };
}

function sanitizeFields(raw: unknown): Record<string, string> {
  const out: Record<string, string> = {};
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return out;
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (Object.keys(out).length >= 40) break;
    if (k.length > 80) continue;
    if (typeof v === "string") out[k] = v.slice(0, 500);
    else if (typeof v === "number" || typeof v === "boolean") out[k] = String(v);
  }
  return out;
}

function errorStatus(code: string): number {
  switch (code) {
    case "PHONE_INVALID":
    case "EMAIL_INVALID":
    case "CONSENT_REQUIRED":
    case "ADDRESS_PARENT_MISSING":
      return 400;
    case "UNAUTHORIZED":
      return 401;
    case "NOT_APPROVED":
      return 403;
    case "CANVASSER_ID_MISSING":
    case "CANVASSER_ID_INVALID":
      return 422;
    case "RATE_LIMITED":
      return 429;
    case "FORM_MAPPING_AMBIGUOUS":
    case "FORM_NOT_FOUND":
    case "LOTTE_RESULT_UNPARSED":
      return 502;
    case "ADDRESS_ENDPOINT_UNKNOWN":
    case "ADDRESS_OPTIONS_FAILED":
    case "ADDRESS_OPTIONS_EMPTY":
      return 502;
    case "LOTTE_BLOCKED":
      return 503;
    case "LOTTE_TIMEOUT":
      return 504;
    default:
      return 502;
  }
}

function auditOutcome(code: string): string {
  switch (code) {
    case "FORM_MAPPING_AMBIGUOUS":
    case "FORM_NOT_FOUND":
      return "form_mapping_ambiguous";
    case "LOTTE_BLOCKED":
      return "lotte_blocked";
    case "LOTTE_RESULT_UNPARSED":
      return "result_unparsed";
    default:
      return "lotte_error";
  }
}

export async function handleRequest(req: Request): Promise<Response> {
  const cors = corsHeaders(req);
  if (cors === null) {
    return new Response(JSON.stringify({
      ok: false,
      error: { code: "ORIGIN_NOT_ALLOWED", message: "Origin tidak diizinkan." },
    }), { status: 403, headers: { "Content-Type": "application/json" } });
  }
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") {
    return json(req, 405, {
      ok: false,
      error: { code: "METHOD_NOT_ALLOWED", message: "Gunakan POST." },
    });
  }
  if (!SUPABASE_URL || !SUPABASE_ANON_KEY || !SUPABASE_SERVICE_ROLE_KEY) {
    return json(req, 500, {
      ok: false,
      error: {
        code: "SERVER_NOT_CONFIGURED",
        message: "Secret Supabase backend belum lengkap.",
      },
    });
  }
  if (LOOKUP_HASH_SALT.length < 16) {
    return json(req, 500, {
      ok: false,
      error: {
        code: "SERVER_NOT_CONFIGURED",
        message: "LOOKUP_HASH_SALT belum diatur (minimal 16 karakter).",
      },
    });
  }

  const authHeader = req.headers.get("authorization") ?? "";
  if (!authHeader.toLowerCase().startsWith("bearer ")) {
    return json(req, 401, {
      ok: false,
      error: { code: "UNAUTHORIZED", message: "Login dulu di Peta Rute Tim." },
    });
  }

  // Verifikasi JWT user (bukan anon key): getUser memakai token user.
  const userClient = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
    global: { headers: { Authorization: authHeader } },
    auth: { persistSession: false },
  });
  const { data: userData, error: userError } = await userClient.auth.getUser();
  if (userError || !userData.user) {
    return json(req, 401, {
      ok: false,
      error: { code: "UNAUTHORIZED", message: "Sesi login tidak valid." },
    });
  }
  const userId = userData.user.id;

  let payload: Record<string, unknown>;
  try {
    payload = await req.json();
  } catch {
    return json(req, 400, {
      ok: false,
      error: { code: "BODY_INVALID", message: "Body harus JSON." },
    });
  }

  const admin = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, {
    auth: { persistSession: false },
  });
  let auditId: string | null = null;

  try {
    if (payload.consent !== true) {
      throw new LotteLookupError(
        "CONSENT_REQUIRED",
        "Centang persetujuan customer/syarat dulu sebelum cek member.",
      );
    }
    const phone = normalizeIndonesianPhone(payload.phone);
    const email = validateEmail(payload.email);
    const mode = payload.mode === "register" || payload.mode === "address_options"
      ? payload.mode : "lookup";
    const fields = sanitizeFields(payload.fields);
    const level = payload.level === "kecamatan" || payload.level === "kelurahan" ||
        payload.level === "usaha"
      ? payload.level : "kota";
    const parentValue = typeof payload.parentValue === "string"
      ? payload.parentValue.slice(0, 100) : "";
    if (mode === "address_options" && !parentValue) {
      throw new LotteLookupError(
        "ADDRESS_PARENT_MISSING",
        "Pilih wilayah induknya dulu sebelum memuat pilihan berikutnya.",
      );
    }

    const [phoneHash, emailHash] = await Promise.all([
      sha256Hex(`${LOOKUP_HASH_SALT}:phone:${phone}`),
      sha256Hex(`${LOOKUP_HASH_SALT}:email:${email}`),
    ]);

    const { data: claimRows, error: claimError } = await admin.rpc(
      "claim_member_lookup",
      {
        p_user_id: userId,
        p_phone_hash: phoneHash,
        p_email_hash: emailHash,
        p_phone_masked: maskPhone(phone),
        p_email_masked: maskEmail(email),
      },
    );
    if (claimError) {
      console.error("claim_member_lookup gagal:", claimError.message);
      return json(req, 500, {
        ok: false,
        error: {
          code: "DATABASE_ERROR",
          message: "Database backend bermasalah. Cek SQL migrasi sudah jalan.",
        },
      });
    }
    const claim = Array.isArray(claimRows) ? claimRows[0] : claimRows;
    if (!claim?.allowed) {
      const reason = String(claim?.reason ?? "unknown");
      if (reason === "not_approved") {
        return json(req, 403, {
          ok: false,
          error: {
            code: "NOT_APPROVED",
            message: "Akunmu belum disetujui admin.",
          },
        });
      }
      if (reason === "canvasser_id_missing") {
        return json(req, 422, {
          ok: false,
          error: {
            code: "CANVASSER_ID_MISSING",
            message: "Isi ID canvasser dulu di tab Profil.",
          },
        });
      }
      const retry = Number(claim?.retry_after_seconds ?? 60);
      return json(req, 429, {
        ok: false,
        error: {
          code: "RATE_LIMITED",
          message: "Terlalu sering cek member. Tunggu sekitar semenit lalu coba lagi.",
          retryAfterSeconds: retry,
        },
      }, { "Retry-After": String(retry) });
    }

    auditId = claim.audit_id as string;
    const canvasserId = validateCanvasserId(claim.canvasser_id);

    const flow = await lookupAtLotte({ phone, email, canvasserId, mode, fields, level, parentValue });
    const auditOutcomeValue = flow.kind === "registered" ||
        (flow.kind === "register_outcome" && flow.outcome.status === "registered")
      ? "registered"
      : flow.kind === "register_outcome" && flow.outcome.status === "unknown"
      ? "result_unparsed"
      : "unregistered";
    await admin.rpc("finish_member_lookup", {
      p_audit_id: auditId,
      p_outcome: auditOutcomeValue,
      p_error_code: null,
    });
    if (flow.kind === "registered") {
      return json(req, 200, {
        ok: true,
        status: "registered",
        custName: flow.result.custName,
        custNo: flow.result.custNo,
        level: flow.result.level,
        suggestedFormat: "reactive",
        bizNameSameAsCustName: true,
      });
    }
    if (flow.kind === "unregistered") {
      return json(req, 200, {
        ok: true,
        status: "unregistered",
        nextFields: flow.result.nextFields,
        continueRegistration: flow.continueRegistration,
        registrationForm: flow.registrationForm,
        addressAudit: flow.addressAudit,
        suggestedFormat: "new_member",
        message:
          "Nomor belum terdaftar. Isi form daftar langsung di bawah, atau pakai tombol tab baru sebagai cadangan.",
      });
    }
    if (flow.kind === "address_options") {
      return json(req, 200, {
        ok: true,
        status: "address_options",
        level: flow.level,
        options: flow.options,
        addressAudit: flow.addressAudit,
      });
    }
    const outcome = flow.outcome;
    if (outcome.status === "registered") {
      return json(req, 200, {
        ok: true,
        status: "registered",
        registeredVia: "register",
        custName: outcome.custName,
        custNo: outcome.custNo,
        level: outcome.level,
        suggestedFormat: "new_member",
        bizNameSameAsCustName: true,
        message: outcome.message,
      });
    }
    return json(req, 200, {
      ok: true,
      status: outcome.status,
      message: outcome.message,
      registrationForm: "registrationForm" in outcome ? outcome.registrationForm : null,
      continueRegistration: flow.continueRegistration,
      addressAudit: flow.addressAudit,
      suggestedFormat: "new_member",
    });
  } catch (e) {
    if (e instanceof LotteLookupError) {
      if (auditId) {
        await admin.rpc("finish_member_lookup", {
          p_audit_id: auditId,
          p_outcome: auditOutcome(e.code),
          p_error_code: e.code,
        }).then(() => {}, () => {});
      }
      return json(req, errorStatus(e.code), {
        ok: false,
        error: {
          code: e.code,
          message: e.message,
          ...(e.diagnostics ? { diagnostics: e.diagnostics } : {}),
        },
      });
    }
    console.error("cek-member-lotte error tak terduga:", e);
    if (auditId) {
      await admin.rpc("finish_member_lookup", {
        p_audit_id: auditId,
        p_outcome: "lotte_error",
        p_error_code: "INTERNAL_ERROR",
      }).then(() => {}, () => {});
    }
    return json(req, 500, {
      ok: false,
      error: { code: "INTERNAL_ERROR", message: "Backend bermasalah." },
    });
  }
}

// deno-lint-ignore no-explicit-any
const deno = (globalThis as any).Deno;
if (deno?.serve) deno.serve(handleRequest);
