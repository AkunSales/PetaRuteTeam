// cek-member-lotte — versi SATU FILE untuk ditempel ke editor dashboard Supabase.
// Isinya sama dengan supabase/functions/cek-member-lotte/index.ts + lotte.ts.
// Deploy: Edge Functions > Deploy a new function > Via Editor, nama: cek-member-lotte, Verify JWT ON.
// supabase/functions/cek-member-lotte/index.ts
import { createClient } from "npm:@supabase/supabase-js@2";

// supabase/functions/cek-member-lotte/lotte.ts
var LOTTE_FORM_URL = "https://lottemartpoint.lottemart.co.id/new_user_lsi_canvass";
class LotteLookupError extends Error {
  code;
  diagnostics;
  constructor(code, message, diagnostics) {
    super(message);
    this.code = code;
    this.diagnostics = diagnostics;
  }
}
function normalizeIndonesianPhone(raw) {
  if (typeof raw !== "string") {
    throw new LotteLookupError("PHONE_INVALID", "Nomor HP wajib berupa teks.");
  }
  let digits = raw.replace(/\D/g, "");
  if (digits.startsWith("62"))
    digits = digits.slice(2);
  if (digits.startsWith("0"))
    digits = digits.slice(1);
  if (!/^8\d{8,12}$/.test(digits)) {
    throw new LotteLookupError("PHONE_INVALID", "Nomor HP tidak valid. Gunakan nomor seluler Indonesia, contoh 0812xxxxxxx.");
  }
  return "62" + digits;
}
function validateEmail(raw) {
  if (typeof raw !== "string") {
    throw new LotteLookupError("EMAIL_INVALID", "Email wajib berupa teks.");
  }
  const email = raw.trim().toLowerCase();
  if (email.length < 5 || email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) {
    throw new LotteLookupError("EMAIL_INVALID", "Format email tidak valid.");
  }
  return email;
}
function validateCanvasserId(raw) {
  if (typeof raw !== "string") {
    throw new LotteLookupError("CANVASSER_ID_MISSING", "ID canvasser belum diisi di tab Profil.");
  }
  const id = raw.trim();
  if (!/^[A-Za-z0-9][A-Za-z0-9_-]{2,31}$/.test(id)) {
    throw new LotteLookupError("CANVASSER_ID_INVALID", "ID canvasser di tab Profil tidak valid.");
  }
  return id;
}
function maskPhone(phone62) {
  return "+62••••••" + phone62.slice(-4);
}
function maskEmail(email) {
  const domain = email.split("@")[1] ?? "";
  return "•••@" + domain;
}
function decodeEntities(s) {
  return s.replace(/&nbsp;/gi, " ").replace(/&amp;/gi, "&").replace(/&lt;/gi, "<").replace(/&gt;/gi, ">").replace(/&quot;/gi, '"').replace(/&#0?39;|&apos;/gi, "'").replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n))).replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)));
}
function htmlToText(html) {
  return decodeEntities(html.replace(/<script[\s\S]*?<\/script>/gi, " ").replace(/<style[\s\S]*?<\/style>/gi, " ").replace(/<br\s*\/?>/gi, `
`).replace(/<\/(p|div|tr|li|h[1-6]|label|option)>/gi, `
`).replace(/<[^>]+>/g, " ")).replace(/[ \t\f\v]+/g, " ").replace(/\n\s*\n+/g, `
`).trim();
}
function parseAttrs(tag) {
  const attrs = {};
  const re = /([a-zA-Z_:][-a-zA-Z0-9_:.]*)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'`=<>]+)))?/g;
  let m;
  const body = tag.replace(/^<\s*[a-zA-Z][^\s/>]*/, "");
  while ((m = re.exec(body)) !== null) {
    const name = m[1].toLowerCase();
    attrs[name] = decodeEntities(m[2] ?? m[3] ?? m[4] ?? "");
  }
  return attrs;
}
function extractLabels(html) {
  const labels = new Map;
  const re = /<label\b([^>]*)>([\s\S]*?)<\/label>/gi;
  let m;
  while ((m = re.exec(html)) !== null) {
    const attrs = parseAttrs("<label" + m[1] + ">");
    if (attrs.for)
      labels.set(attrs.for, htmlToText(m[2]));
  }
  return labels;
}
function parseForms(html, baseUrl) {
  const labels = extractLabels(html);
  const forms = [];
  const formRe = /<form\b([^>]*)>([\s\S]*?)<\/form>/gi;
  let fm;
  while ((fm = formRe.exec(html)) !== null) {
    const fAttrs = parseAttrs("<form" + fm[1] + ">");
    const inner = fm[2];
    const fields = [];
    const inputRe = /<(input|select|textarea|button)\b([^>]*)>/gi;
    let im;
    let index = 0;
    let prevEnd = 0;
    while ((im = inputRe.exec(inner)) !== null) {
      const tag = im[1].toLowerCase();
      const a = parseAttrs("<" + tag + im[2] + ">");
      const type = (a.type || (tag === "button" ? "submit" : tag)).toLowerCase();
      const beforeLines = htmlToText(inner.slice(prevEnd, im.index)).split(`
`).map((s) => s.trim()).filter(Boolean);
      const beforeChunk = inner.slice(prevEnd, im.index);
      const insideLabel = (beforeChunk.match(/<label\b/gi)?.length ?? 0) > (beforeChunk.match(/<\/label>/gi)?.length ?? 0);
      const afterChunk = inner.slice(im.index + im[0].length, im.index + im[0].length + 300);
      const afterLabel = insideLabel ? afterChunk.match(/^([\s\S]*?)<\/label>/i) : null;
      const context = [
        beforeLines[beforeLines.length - 1] ?? "",
        afterLabel ? htmlToText(afterLabel[1]) : ""
      ].join(" ").trim();
      let options = [];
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
            let om;
            while ((om = optRe.exec(content)) !== null) {
              const oa = parseAttrs("<option" + om[1] + ">");
              const label = htmlToText(om[2]).replace(/\s+/g, " ").trim();
              options.push({
                value: oa.value ?? label,
                label,
                selected: "selected" in oa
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
        label: a.id && labels.get(a.id) || (tag === "button" ? innerValue : ""),
        context,
        checked: "checked" in a,
        disabled: "disabled" in a,
        readonly: "readonly" in a,
        required: "required" in a,
        index: index++,
        options
      });
    }
    let action;
    try {
      action = new URL(fAttrs.action || baseUrl, baseUrl).toString();
    } catch {
      continue;
    }
    forms.push({
      action,
      method: (fAttrs.method || "GET").toUpperCase(),
      fields,
      text: htmlToText(inner)
    });
  }
  return forms;
}
function chooseInitialForm(forms) {
  if (forms.length === 0) {
    throw new LotteLookupError("FORM_NOT_FOUND", "Form awal LottemartPoint tidak ditemukan. Struktur halaman mungkin berubah.");
  }
  const scored = forms.map((f) => {
    let score = 0;
    if (f.method === "POST")
      score += 2;
    if (/cek|canvass|new_user/i.test(f.action))
      score += 4;
    if (f.fields.some((x) => x.type === "email" || /email/i.test(x.name + x.id)))
      score += 2;
    if (f.fields.some((x) => x.type === "checkbox"))
      score += 2;
    if (f.fields.filter((x) => !["hidden", "submit", "button"].includes(x.type)).length >= 3)
      score += 1;
    return { f, score };
  }).sort((a, b) => b.score - a.score);
  if (scored.length > 1 && scored[0].score === scored[1].score && scored[0].score > 0) {
    throw new LotteLookupError("FORM_MAPPING_AMBIGUOUS", "Ada lebih dari satu form yang mirip di halaman LottemartPoint.", { forms: scored.map((s) => ({ actionPath: safePath(s.f.action), score: s.score })) });
  }
  return scored[0].f;
}
function safePath(url) {
  try {
    return new URL(url).pathname;
  } catch {
    return "(tidak valid)";
  }
}
function fieldHaystack(f) {
  return [f.name, f.id, f.placeholder, f.ariaLabel, f.label, f.context].join(" ").toLowerCase();
}
function pickField(candidates, scorer, role) {
  const scored = candidates.map((f) => ({ f, score: scorer(f) })).filter((s) => s.score > 0).sort((a, b) => b.score - a.score || a.f.index - b.f.index);
  if (scored.length === 0) {
    throw new LotteLookupError("FORM_MAPPING_AMBIGUOUS", `Field ${role} tidak ditemukan di form LottemartPoint.`, { role, fields: candidates.map(describeField) });
  }
  if (scored.length > 1 && scored[0].score === scored[1].score) {
    throw new LotteLookupError("FORM_MAPPING_AMBIGUOUS", `Field ${role} ambigu di form LottemartPoint.`, { role, candidates: scored.slice(0, 4).map((s) => ({ ...describeField(s.f), score: s.score })) });
  }
  return scored[0].f;
}
function describeField(f) {
  return { name: f.name, id: f.id, type: f.type, index: f.index };
}
function mapInitialFormFields(form) {
  const usable = form.fields.filter((f) => f.name && !f.disabled);
  const visible = usable.filter((f) => !["hidden", "submit", "button", "reset", "image", "file"].includes(f.type));
  const email = pickField(visible, (f) => {
    const h = fieldHaystack(f);
    let s = 0;
    if (f.type === "email")
      s += 6;
    if (/e-?mail/.test(h))
      s += 6;
    if (f.type === "checkbox" || f.type === "tel")
      s -= 10;
    return s;
  }, "email");
  const canvasser = pickField(visible.filter((f) => f !== email), (f) => {
    const h = fieldHaystack(f);
    let s = 0;
    if (/canvass/.test(h))
      s += 8;
    if (/karyawan|employee/.test(h))
      s += 6;
    if (/\bid\b/.test(h))
      s += 2;
    if (/referral|reff/.test(h))
      s -= 8;
    if (/mail|handphone|phone|mobile/.test(h))
      s -= 8;
    if (f.type === "checkbox")
      s -= 10;
    return s;
  }, "ID canvasser");
  const phone = pickField(visible.filter((f) => f !== email && f !== canvasser), (f) => {
    const h = fieldHaystack(f);
    let s = 0;
    if (f.type === "tel")
      s += 6;
    if (/handphone|mobile|phone|telepon|telp|whatsapp/.test(h))
      s += 7;
    if (/(^|[^a-z])hp([^a-z]|$)|no_?hp|nomor/.test(h))
      s += 4;
    if (f.type === "number")
      s += 2;
    if (/mail|canvass|karyawan|referral|reff|ulang|birth|bday/.test(h))
      s -= 10;
    if (f.type === "checkbox")
      s -= 10;
    if (s === 0 && ["text", "number", "tel", ""].includes(f.type))
      s += 1;
    return s;
  }, "nomor HP");
  const namedCheckboxes = visible.filter((f) => f.type === "checkbox");
  const terms = namedCheckboxes.length === 0 ? null : pickField(namedCheckboxes, (f) => {
    const h = fieldHaystack(f);
    let s = 4;
    if (/setuju|syarat|ketentuan|terms|agree|persetujuan/.test(h))
      s += 6;
    return s;
  }, "persetujuan syarat");
  const hidden = usable.filter((f) => f.type === "hidden");
  const submit = usable.find((f) => f.type === "submit") ?? null;
  const phoneNeedsLocalFormat = /\+62/.test(form.text);
  return { phone, email, canvasser, terms, hidden, submit, phoneNeedsLocalFormat };
}
function buildSubmissionBody(form, mapping, input) {
  const body = new URLSearchParams;
  for (const h of mapping.hidden)
    body.set(h.name, h.value);
  const local = input.phone.slice(2);
  body.set(mapping.phone.name, mapping.phoneNeedsLocalFormat ? local : input.phone);
  body.set(mapping.email.name, input.email);
  body.set(mapping.canvasser.name, input.canvasserId);
  if (mapping.terms?.name) {
    body.set(mapping.terms.name, mapping.terms.value || "on");
  }
  if (mapping.submit?.name)
    body.set(mapping.submit.name, mapping.submit.value);
  return body;
}
function buildContinueRegistration(form, mapping, input) {
  const local = input.phone.slice(2);
  const spec = {
    action: form.action,
    method: "POST",
    fields: {
      phone: mapping.phone.name,
      email: mapping.email.name,
      canvasser: mapping.canvasser.name
    },
    values: {
      phone: mapping.phoneNeedsLocalFormat ? local : input.phone
    }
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

class CookieJar {
  jar = new Map;
  absorb(headers) {
    const anyHeaders = headers;
    const fromGetter = typeof anyHeaders.getSetCookie === "function" ? anyHeaders.getSetCookie() : [];
    const cookies = [...fromGetter, ...splitSetCookie(headers.get("set-cookie"))];
    for (const c of cookies) {
      const pair = c.split(";")[0];
      const eq = pair.indexOf("=");
      if (eq > 0) {
        const name = pair.slice(0, eq).trim();
        const value = pair.slice(eq + 1).trim();
        if (value)
          this.jar.set(name, value);
        else
          this.jar.delete(name);
      }
    }
  }
  header() {
    if (this.jar.size === 0)
      return null;
    return [...this.jar.entries()].map(([k, v]) => `${k}=${v}`).join("; ");
  }
}
function splitSetCookie(raw) {
  if (!raw)
    return [];
  return raw.split(/,\s*(?=[^;,=]+?=)/g);
}
var NEXT_FIELD_LABELS = [
  [/nama\s*depan/i, "nama_depan"],
  [/nama\s*belakang/i, "nama_belakang"],
  [/referral/i, "referral"],
  [/ulang\s*tahun|tanggal\s*lahir/i, "ulang_tahun"],
  [/provinsi/i, "provinsi"],
  [/\bkota\b|kabupaten/i, "kota"],
  [/kecamatan/i, "kecamatan"],
  [/kelurahan/i, "kelurahan"],
  [/kode\s*pos/i, "kode_pos"],
  [/detail\s*alamat/i, "detail_alamat"]
];
function parseLotteResult(html, finalUrl = "") {
  const text = htmlToText(html);
  if (/captcha|are you human|verify you are human|bot detection/i.test(text)) {
    throw new LotteLookupError("LOTTE_BLOCKED", "LottemartPoint meminta verifikasi tambahan. Coba lagi nanti atau cek manual.");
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
      level: levelMatch ? cleanValue(levelMatch[1]) : null
    };
  }
  const looksLikeContinuation = /register\s+new\s+member/i.test(text) && /nama\s*depan/i.test(text) && /nama\s*belakang/i.test(text);
  if (looksLikeContinuation) {
    const nextFields = NEXT_FIELD_LABELS.filter(([re]) => re.test(text)).map(([, key]) => key);
    return { status: "unregistered", nextFields };
  }
  if (registered) {
    throw new LotteLookupError("LOTTE_RESULT_UNPARSED", "Halaman hasil menyatakan sudah terdaftar, tetapi nama/nomor kartu tidak terbaca.", { finalPath: safePath(finalUrl) });
  }
  throw new LotteLookupError("LOTTE_RESULT_UNPARSED", "Hasil LottemartPoint tidak dikenali. Struktur halaman mungkin berubah.", { finalPath: safePath(finalUrl) });
}
function cleanValue(s) {
  return s.replace(/\s+/g, " ").replace(/\/+$/, "").trim();
}
var NON_FILLABLE = ["hidden", "submit", "button", "reset", "image", "file"];
function fieldDisplayLabel(f) {
  const raw = (f.label || f.context || f.ariaLabel || f.placeholder || f.name).replace(/\s+/g, " ").replace(/[:*]\s*$/, "").trim();
  return raw || f.name;
}
function chooseContinuationForm(forms) {
  const scored = forms.map((f) => {
    const fillable = f.fields.filter((x) => x.name && !x.disabled && !NON_FILLABLE.includes(x.type));
    let score = fillable.length;
    if (/register|daftar|otp|verifikasi|password/i.test(f.text))
      score += 3;
    if (f.method === "POST")
      score += 1;
    return { f, score, fillable: fillable.length };
  }).filter((x) => x.fillable > 0).sort((a, b) => b.score - a.score);
  return scored[0]?.f ?? null;
}
function addressLevelOfField(f) {
  const h = [
    f.name,
    f.id,
    f.label,
    f.context,
    f.placeholder,
    f.ariaLabel,
    f.options?.[0]?.label ?? ""
  ].join(" ").toLowerCase();
  if (/kode\s*pos|postal|zip/.test(h))
    return "kode_pos";
  if (/detail\s*alamat|alamat\s*lengkap/.test(h))
    return "detail_alamat";
  if (/kelurahan|desa\b|village/.test(h))
    return "kelurahan";
  if (/kecamatan|district/.test(h))
    return "kecamatan";
  if (/provinsi|province|state/.test(h))
    return "provinsi";
  if (/\bkota\b|kabupaten|city|regency/.test(h))
    return "kota";
  if (/pilih\s*alamat/.test(h))
    return "provinsi";
  return null;
}
var ADDRESS_LABELS = {
  provinsi: "Provinsi",
  kota: "Kota",
  kecamatan: "Kecamatan",
  kelurahan: "Kelurahan",
  kode_pos: "Kode Pos",
  detail_alamat: "Detail Alamat"
};
function canonicalFieldLabel(f, addressIndex) {
  const level = addressLevelOfField(f);
  const raw = fieldDisplayLabel(f);
  const generic = /^-+>?\s*$/.test(raw) || /^pilih\s*alamat$/i.test(raw) || /^pilih\s+(provinsi|kota|kecamatan|kelurahan)$/i.test(raw);
  if (level && generic)
    return ADDRESS_LABELS[level];
  if (!level && generic && f.type === "select") {
    const seq = ["provinsi", "kota", "kecamatan", "kelurahan"];
    const guessed = seq[addressIndex];
    if (guessed)
      return ADDRESS_LABELS[guessed];
  }
  return raw;
}
function buildRegistrationForm(form) {
  let addressSelectIndex = 0;
  const fields = form.fields.filter((f) => f.name && !f.disabled && !NON_FILLABLE.includes(f.type)).map((f) => {
    const isSelect = f.type === "select";
    const selected = f.options.find((o) => o.selected);
    const label = canonicalFieldLabel(f, isSelect ? addressSelectIndex : -1);
    if (isSelect && (addressLevelOfField(f) || /^-+>/.test(fieldDisplayLabel(f)) || /pilih\s*(alamat|provinsi|kota|kecamatan|kelurahan)/i.test(fieldDisplayLabel(f)))) {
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
      value: isSelect ? selected?.value ?? f.options[0]?.value ?? "" : f.value,
      ...isSelect ? { options: f.options } : {},
      ...isSelect && f.options.length === 0 ? { optionsMissing: true } : {}
    };
  });
  const submit = form.fields.find((f) => f.type === "submit");
  return { fields, submitLabel: submit ? fieldDisplayLabel(submit) || null : null };
}
var LOTTE_TYPE1_CODES = {
  trader: "10",
  retailers: "20",
  horeka: "30",
  service: "40",
  "kk/tmuk": "60"
};
function normalizeRegistrationValue(f, value) {
  const hay = [f.name, f.id, f.label, f.placeholder].join(" ").toLowerCase();
  const v = value.trim();
  const name = f.name.toLowerCase();
  if (name === "bisnis" && /^(ya|yes)$/i.test(v))
    return "1";
  if (name === "type1" && LOTTE_TYPE1_CODES[v.toLowerCase()]) {
    return LOTTE_TYPE1_CODES[v.toLowerCase()];
  }
  if (name === "type22" && /^warung\/kios\/rombong\s*\(small\)$/i.test(v)) {
    return "407";
  }
  if (!/bday|birth|ulang\s*tahun|tanggal\s*lahir/.test(hay))
    return value;
  const m = v.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m)
    return value;
  return m[2] + "/" + m[3] + "/" + m[1];
}
function buildRegisterDiagnostics(form, body, httpStatus, responseHtml) {
  const sent = [...new Set([...body.keys()])];
  const formNames = [...new Set(form.fields.filter((f) => f.name && !f.disabled).map((f) => f.name))];
  return {
    actionPath: safePath(form.action),
    method: form.method,
    httpStatus,
    sentFields: sent,
    notSentFields: formNames.filter((n) => !sent.includes(n)),
    responseSnippet: redactSnippet(htmlToText(responseHtml))
  };
}
function buildRegistrationBody(form, fields) {
  const body = new URLSearchParams;
  const withPhonePrefix = (name, value) => name === "cell_phone" && value.startsWith("8") ? "0" + value : value;
  for (const f of form.fields) {
    if (!f.name || f.disabled)
      continue;
    if (f.type === "hidden") {
      body.set(f.name, f.value);
      continue;
    }
    if (f.readonly) {
      body.set(f.name, withPhonePrefix(f.name, fields[f.name] !== undefined ? normalizeRegistrationValue(f, fields[f.name]) : f.value));
      continue;
    }
    if (NON_FILLABLE.includes(f.type))
      continue;
    if (f.type === "checkbox" || f.type === "radio") {
      const v = fields[f.name];
      if (v !== undefined && v !== "")
        body.set(f.name, v);
      else if (v === undefined && f.checked)
        body.set(f.name, f.value || "on");
      continue;
    }
    if (fields[f.name] !== undefined) {
      body.set(f.name, withPhonePrefix(f.name, normalizeRegistrationValue(f, fields[f.name])));
    } else if (f.type === "select") {
      const selected = f.options.find((o) => o.selected) ?? f.options[0];
      if (selected)
        body.set(f.name, selected.value);
    } else if (f.value) {
      body.set(f.name, withPhonePrefix(f.name, normalizeRegistrationValue(f, f.value)));
    }
  }
  const submit = form.fields.find((f) => f.type === "submit" && f.name && !f.disabled);
  if (submit)
    body.set(submit.name, submit.value);
  return body;
}
function redactSnippet(text) {
  return text.replace(/[^\s@]+@[^\s@]+\.[^\s@]+/g, "[email]").replace(/\+?\d[\d\s-]{7,}\d/g, "[nomor]").replace(/\s+/g, " ").trim().slice(0, 300);
}
function extractPageMessage(text, pattern) {
  const lines = text.split(`
`).map((l) => l.trim()).filter(Boolean);
  const hit = lines.filter((l) => pattern.test(l)).slice(0, 3);
  return redactSnippet(hit.join(" "));
}
function parseRegistrationOutcome(html, finalUrl = "", previousFieldNames = []) {
  const text = htmlToText(html);
  if (/captcha|are you human|verify you are human|bot detection/i.test(text)) {
    throw new LotteLookupError("LOTTE_BLOCKED", "LottemartPoint meminta verifikasi tambahan. Coba lagi nanti atau daftar manual.");
  }
  const nameMatch = text.match(/(?:nama|name)\s*:\s*([^\n]+)/i);
  const cardMatch = text.match(/(?:nomor\s*kartu|cust\.?\s*no\.?|card\s*no\.?)\s*:?\s*([0-9][0-9\s-]{5,})/i);
  if (/data\s+tersimpan\s+dan\s+dikirim\s+ke\s+whatsapp\s+customer/i.test(text)) {
    return {
      status: "registered_pending",
      custName: nameMatch ? cleanValue(nameMatch[1]) : "",
      custNo: null,
      level: null,
      message: "Data tersimpan dan dikirim ke WhatsApp customer."
    };
  }
  const levelMatch = text.match(/level\s*:\s*([^\n]+)/i);
  const successText = /sudah\s+terdaftar|berhasil\s+(?:terdaftar|mendaftar|registrasi|dibuat)|pendaftaran\s+(?:berhasil|selesai)|selamat[^.\n]*member|registrasi\s+berhasil/i.test(text);
  if (successText && (cardMatch || /sudah\s+terdaftar|berhasil/i.test(text))) {
    return {
      status: "registered",
      custName: nameMatch ? cleanValue(nameMatch[1]) : "",
      custNo: cardMatch ? cardMatch[1].replace(/\D/g, "") : "",
      level: levelMatch ? cleanValue(levelMatch[1]) : null,
      message: extractPageMessage(text, /terdaftar|berhasil|selamat/i) || "Member terdaftar di LottemartPoint."
    };
  }
  const form = chooseContinuationForm(parseForms(html, finalUrl || LOTTE_FORM_URL));
  if (form) {
    const registrationForm = buildRegistrationForm(form);
    const fillableNames = registrationForm.fields.filter((f) => !f.readonly).map((f) => f.name);
    const errorMsg = extractPageMessage(text, /wajib|tidak\s+valid|gagal|error|sudah\s+(?:digunakan|terdaftar|ada)|periksa|tidak\s+boleh|harus\s+diisi|format/i);
    const sameAsBefore = previousFieldNames.length > 0 && fillableNames.every((n) => previousFieldNames.includes(n));
    const otpOrPassword = /otp|kode\s+verifikasi|password|kata\s+sandi|pin\b/i.test(text) || registrationForm.fields.some((f) => f.type === "password");
    if (!sameAsBefore || otpOrPassword) {
      return {
        status: "next_step",
        message: extractPageMessage(text, /otp|kode|verifikasi|password|kata\s+sandi|langkah|tahap/i) || "Satu tahap lagi dari LottemartPoint. Isi form berikut untuk melanjutkan pendaftaran.",
        registrationForm
      };
    }
    return {
      status: "register_error",
      message: errorMsg || "Pendaftaran belum diterima LottemartPoint. Periksa isian lalu coba lagi.",
      registrationForm
    };
  }
  return {
    status: "unknown",
    message: "Hasil pendaftaran tidak dikenali. Ringkasan halaman: " + (redactSnippet(text) || "(halaman kosong)")
  };
}
var ADDRESS_KEYWORDS = /kota|kecamatan|kelurahan|alamat|provinsi|region|wilayah|district|village|city|province|usaha|bisnis|retail|kategori|type2|type22|survey\/show(?:kota|kec|kel|kode|biz)/i;
function inferEndpointLevel(text) {
  const t = text.toLowerCase();
  if (/showkode|kode\s*pos|postal/.test(t))
    return "kode_pos";
  if (/showbiz|usaha|bisnis|retail|kategori|type22|type2\b|pilih\s*usaha/.test(t))
    return "usaha";
  if (/showkel|kelurahan|village/.test(t))
    return "kelurahan";
  if (/showkec|kecamatan|district/.test(t))
    return "kecamatan";
  if (/showkota|\bkota\b|kabupaten|city|regency/.test(t))
    return "kota";
  if (/provinsi|province/.test(t))
    return "provinsi";
  return null;
}
function extractParamNames(windowText, url) {
  const params = new Set;
  try {
    for (const k of new URL(url).searchParams.keys())
      params.add(k);
  } catch {}
  const dataMatch = windowText.match(/\bdata\s*:\s*\{([\s\S]{0,600}?)\}/);
  if (dataMatch) {
    const keyRe = /(?:^|[,{])\s*['"]?([A-Za-z_$][\w$-]*)['"]?\s*:/g;
    let km;
    while ((km = keyRe.exec(dataMatch[1])) !== null)
      params.add(km[1]);
  }
  const argObj = windowText.match(/,\s*\{([\s\S]{0,300}?)\}/);
  if (argObj && !/\burl\s*:/.test(argObj[1])) {
    const keyRe2 = /(?:^|[,{])\s*['"]?([A-Za-z_$][\w$-]*)['"]?\s*:/g;
    let km2;
    while ((km2 = keyRe2.exec(argObj[1])) !== null)
      params.add(km2[1]);
  }
  const appendRe = /\.append\(\s*['"]([\w$-]+)['"]/g;
  let am;
  while ((am = appendRe.exec(windowText)) !== null)
    params.add(am[1]);
  const qsRe = /[?&]([A-Za-z_][\w-]*)=/g;
  let qm;
  while ((qm = qsRe.exec(windowText)) !== null)
    params.add(qm[1]);
  return [...params].slice(0, 12);
}
var LIBRARY_SCRIPT_RE = /(^|[-_.])(jquery|select2|bootstrap|popper|moment|lodash|underscore|sweetalert2?|datatables?|modernizr|html5shiv|chart|fontawesome|vue|react|angular)([-_.]|$)/i;
var MAX_EXTERNAL_SCRIPTS = 12;
function extractExternalScriptUrls(html, baseUrl) {
  const lotteHost = new URL(LOTTE_FORM_URL).hostname;
  const found = [];
  const seen = new Set;
  const tagRe = /<script\b([^>]*)>/gi;
  let tm;
  while ((tm = tagRe.exec(html)) !== null) {
    const attrs = parseAttrs("<script" + tm[1] + ">");
    const src = (attrs.src ?? "").trim();
    if (!src || src.startsWith("data:") || src.startsWith("javascript:"))
      continue;
    let abs;
    try {
      abs = new URL(src, baseUrl);
    } catch {
      continue;
    }
    if (abs.protocol !== "https:" && abs.protocol !== "http:")
      continue;
    if (abs.hostname !== lotteHost)
      continue;
    const basename = abs.pathname.split("/").pop() ?? "";
    if (LIBRARY_SCRIPT_RE.test(basename))
      continue;
    const key = abs.toString();
    if (seen.has(key))
      continue;
    seen.add(key);
    found.push(key);
  }
  const appScore = (u) => /app|custom|main|register|member|canvass|alamat|wilayah|usaha|form|script/i.test(new URL(u).pathname) ? 0 : 1;
  return found.map((u, i) => ({ u, i })).sort((a, b) => appScore(a.u) - appScore(b.u) || a.i - b.i).slice(0, MAX_EXTERNAL_SCRIPTS).map((x) => x.u);
}
function extractAddressEndpoints(html, baseUrl, extraScripts = []) {
  const scripts = [];
  const scriptRe = /<script\b[^>]*>([\s\S]*?)<\/script>/gi;
  let sm;
  while ((sm = scriptRe.exec(html)) !== null) {
    if (sm[1].trim())
      scripts.push(sm[1]);
  }
  for (const extra of extraScripts) {
    if (extra && extra.trim())
      scripts.push(extra);
  }
  const found = new Map;
  const consider = (rawUrl, method, windowText) => {
    const clean = rawUrl.trim();
    if (!clean || clean.startsWith("#") || clean.startsWith("javascript:"))
      return;
    let abs;
    try {
      abs = new URL(clean, baseUrl).toString();
    } catch {
      return;
    }
    if (!ADDRESS_KEYWORDS.test(abs) && !ADDRESS_KEYWORDS.test(windowText.slice(0, 400)))
      return;
    try {
      if (new URL(abs).hostname !== new URL(LOTTE_FORM_URL).hostname)
        return;
    } catch {
      return;
    }
    const key = method + " " + abs;
    if (!found.has(key)) {
      found.set(key, {
        url: abs,
        method,
        params: extractParamNames(windowText.slice(0, 400), abs),
        level: inferEndpointLevel(abs) ?? inferEndpointLevel(windowText.slice(0, 200))
      });
    }
  };
  for (const script of scripts) {
    const callRe = /(\$\.ajax|\$\.getJSON|\$\.get|\$\.post|\.load|fetch|\bgetJSON)\s*\(/g;
    let cm;
    while ((cm = callRe.exec(script)) !== null) {
      const rest = script.slice(cm.index + cm[0].length);
      const nextCall = rest.search(/\$\.(ajax|getJSON|get|post)\s*\(|fetch\s*\(|\bgetJSON\s*\(/);
      const windowEnd = nextCall >= 0 ? cm.index + cm[0].length + nextCall : cm.index + 700;
      const windowText = script.slice(cm.index, Math.min(windowEnd, cm.index + 700));
      const urlMatch = windowText.match(/\burl\s*:\s*(['"`])((?:(?!\1)[\s\S])*?)\1/) || windowText.match(/^[^('"`]*\(\s*(['"`])((?:(?!\1)[\s\S])*?)\1/);
      if (!urlMatch)
        continue;
      let method = "GET";
      if (cm[1] === "$.post")
        method = "POST";
      const methodMatch = windowText.match(/\b(?:type|method)\s*:\s*['"](GET|POST)['"]/i);
      if (methodMatch)
        method = methodMatch[1].toUpperCase();
      consider(urlMatch[2], method, windowText);
    }
    const urlPropRe = /\burl\s*:\s*(['"`])((?:(?!\1)[\s\S])*?)\1/g;
    let um;
    while ((um = urlPropRe.exec(script)) !== null) {
      const windowText = script.slice(Math.max(0, um.index - 200), um.index + 800);
      const methodMatch = windowText.match(/\b(?:type|method)\s*:\s*['"](GET|POST)['"]/i);
      consider(um[2], methodMatch ? methodMatch[1].toUpperCase() : "GET", windowText);
    }
    const assignRe = /\b[\w$]*(?:url|endpoint)[\w$]*\s*=\s*(['"`])((?:(?!\1)[\s\S])*?)\1/gi;
    let am2;
    while ((am2 = assignRe.exec(script)) !== null) {
      const windowText = script.slice(Math.max(0, am2.index - 200), am2.index + 800);
      const methodMatch = windowText.match(/\b(?:type|method)\s*:\s*['"](GET|POST)['"]/i);
      consider(am2[2], methodMatch ? methodMatch[1].toUpperCase() : "GET", windowText);
    }
  }
  return [...found.values()].slice(0, 20);
}
function buildAddressAudit(html, form, baseUrl, extraScripts = [], scannedScriptUrls = []) {
  let selectIndex = 0;
  const selects = (form?.fields ?? []).filter((f) => f.type === "select").map((f) => {
    const label = canonicalFieldLabel(f, selectIndex);
    if (addressLevelOfField(f) || /^-+>/.test(fieldDisplayLabel(f)))
      selectIndex++;
    return {
      name: f.name,
      id: f.id,
      label,
      optionCount: f.options.length,
      firstOptions: f.options.slice(0, 3).map((o) => o.label || o.value)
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
    })
  };
}
function chooseAddressEndpoint(endpoints, level) {
  const exact = endpoints.filter((e) => e.level === level);
  if (exact.length === 1)
    return exact[0];
  if (exact.length > 1) {
    const withParams = exact.filter((e) => e.params.length > 0);
    return withParams.length === 1 ? withParams[0] : null;
  }
  return null;
}
function buildAddressOptionsRequest(endpoint, level, parentValue, parentValues = {}) {
  if (!endpoint.params.length)
    return null;
  const parentWords = level === "kota" ? /prov|province|state/ : level === "kecamatan" ? /kota|kabupaten|city|regency/ : level === "kelurahan" ? /^(kec|kecamatan|district)/ : level === "kode_pos" ? /^(kel|kelurahan|village)/ : /biz|type|usaha|bisnis|kategori|retail/;
  const parentParam = endpoint.params.find((p) => parentWords.test(p.toLowerCase())) || endpoint.params.find((p) => /^(id|parent|value|kode|code)$/i.test(p)) || (endpoint.params.length === 1 ? endpoint.params[0] : null);
  if (!parentParam)
    return null;
  const valueForParam = (p) => {
    const n = p.toLowerCase();
    if (/^(prov|provinsi|province|state)/.test(n)) {
      return parentValues.provinsi ?? (level === "kota" ? parentValue : "");
    }
    if (/^(kota|kabupaten|city|regency)/.test(n)) {
      return parentValues.kota ?? (level === "kecamatan" ? parentValue : "");
    }
    if (/^(kec|kecamatan|district)/.test(n)) {
      return parentValues.kecamatan ?? (level === "kelurahan" ? parentValue : "");
    }
    if (/^(kel|kelurahan|village)/.test(n)) {
      return parentValues.kelurahan ?? (level === "kode_pos" ? parentValue : "");
    }
    if (/^(biz|type1|type|usaha|bisnis|kategori|retail)/.test(n)) {
      return parentValues.biz ?? parentValues.usaha ?? (level === "usaha" ? parentValue : "");
    }
    return p === parentParam ? parentValue : "";
  };
  const values = new URLSearchParams;
  for (const p of endpoint.params)
    values.set(p, valueForParam(p));
  if (endpoint.method === "POST") {
    return { url: endpoint.url, method: "POST", body: values.toString() };
  }
  const url = new URL(endpoint.url);
  for (const [k, v] of values.entries())
    url.searchParams.set(k, v);
  return { url: url.toString(), method: "GET", body: null };
}
function parseAddressOptions(text) {
  const trimmed = text.trim();
  if (!trimmed)
    return [];
  if (/<option\b/i.test(trimmed)) {
    const out = [];
    const optRe = /<option\b([^>]*)>([\s\S]*?)<\/option>/gi;
    let om;
    while ((om = optRe.exec(trimmed)) !== null) {
      const oa = parseAttrs("<option" + om[1] + ">");
      const label = htmlToText(om[2]).replace(/\s+/g, " ").trim();
      out.push({ value: oa.value ?? label, label });
    }
    return out;
  }
  let data;
  try {
    data = JSON.parse(trimmed.replace(/^\uFEFF/, ""));
    if (typeof data === "string")
      return parseAddressOptions(data);
  } catch {
    return [];
  }
  const arrays = [];
  const visit = (node, depth) => {
    if (depth > 4 || node === null || typeof node !== "object")
      return;
    if (Array.isArray(node)) {
      arrays.push(node);
      node.forEach((x) => visit(x, depth + 1));
      return;
    }
    Object.values(node).forEach((x) => visit(x, depth + 1));
  };
  visit(data, 0);
  for (const arr of arrays) {
    const out = [];
    for (const item of arr) {
      if (typeof item === "string" || typeof item === "number") {
        const t = String(item).trim();
        if (t)
          out.push({ value: t, label: t });
        continue;
      }
      if (item === null || typeof item !== "object")
        continue;
      const rec = item;
      if (rec.cust_typ_cd !== undefined && rec.cust_typ_nm !== undefined) {
        out.push({ value: String(rec.cust_typ_cd), label: String(rec.cust_typ_nm) });
        continue;
      }
      const wilayah = rec.kota ?? rec.kec ?? rec.kel ?? rec.kode ?? rec.prov ?? rec.provinsi ?? rec.kecamatan ?? rec.kelurahan;
      if (wilayah !== undefined && String(wilayah).trim()) {
        const t = String(wilayah).trim();
        out.push({ value: t, label: t });
        continue;
      }
      const value = rec.id ?? rec.value ?? rec.code ?? rec.val;
      const label = rec.name ?? rec.nama ?? rec.label ?? rec.text ?? rec.title;
      if (value !== undefined && label !== undefined) {
        out.push({ value: String(value), label: String(label) });
      }
    }
    if (out.length)
      return out;
  }
  if (data && typeof data === "object" && !Array.isArray(data)) {
    const entries = Object.entries(data).filter(([, v]) => typeof v === "string" || typeof v === "number");
    if (entries.length >= 2) {
      return entries.map(([k, v]) => ({ value: k, label: String(v) }));
    }
  }
  return [];
}

// supabase/functions/cek-member-lotte/index.ts
var env = (key) => globalThis.Deno?.env?.get(key) ?? globalThis.process?.env?.[key];
var SUPABASE_URL = env("SUPABASE_URL") ?? "";
var SUPABASE_ANON_KEY = env("SUPABASE_ANON_KEY") ?? env("SUPABASE_PUBLISHABLE_KEY") ?? "";
var SUPABASE_SERVICE_ROLE_KEY = env("SUPABASE_SERVICE_ROLE_KEY") ?? env("SUPABASE_SECRET_KEY") ?? "";
var LOOKUP_HASH_SALT = env("LOOKUP_HASH_SALT") ?? "";
var RECHECK_SECRET = env("RECHECK_SECRET") ?? "";
var LOTTE_TIMEOUT_MS = Number(env("LOTTE_TIMEOUT_MS") ?? "15000");
var DEFAULT_ORIGINS = [
  "https://akunsales.github.io",
  "http://localhost:3000",
  "http://localhost:5173",
  "http://localhost:8000",
  "http://127.0.0.1:3000",
  "http://127.0.0.1:5173",
  "http://127.0.0.1:8000"
];
var ALLOWED_ORIGINS = (env("ALLOWED_ORIGINS") ?? DEFAULT_ORIGINS.join(",")).split(",").map((s) => s.trim()).filter(Boolean);
function corsHeaders(req) {
  const origin = req.headers.get("origin");
  if (!origin)
    return {};
  const allowed = ALLOWED_ORIGINS.some((o) => o === origin || o.endsWith(":*") && origin.startsWith(o.slice(0, -1)));
  if (!allowed)
    return null;
  return {
    "Access-Control-Allow-Origin": origin,
    "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    Vary: "Origin"
  };
}
function json(req, status, body, extra = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json",
      ...corsHeaders(req) ?? {},
      ...extra
    }
  });
}
async function sha256Hex(text) {
  const data = new TextEncoder().encode(text);
  const digest = await crypto.subtle.digest("SHA-256", data);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
async function fetchWithTimeout(url, init) {
  const controller = new AbortController;
  const timer = setTimeout(() => controller.abort(), LOTTE_TIMEOUT_MS);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } catch (e) {
    if (e instanceof DOMException && e.name === "AbortError") {
      throw new LotteLookupError("LOTTE_TIMEOUT", "LottemartPoint tidak merespons. Coba lagi sebentar lagi.");
    }
    throw new LotteLookupError("LOTTE_UNREACHABLE", "Backend tidak bisa menghubungi LottemartPoint.");
  } finally {
    clearTimeout(timer);
  }
}
var BROWSER_HEADERS = {
  "User-Agent": "Mozilla/5.0 (Linux; Android 13) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Mobile Safari/537.36",
  "Accept-Language": "id-ID,id;q=0.9,en;q=0.8",
  Accept: "text/html,application/xhtml+xml"
};
async function postForm(jar, action, body, referer, throwOnError = true, ajax = false) {
  const cookie = jar.header();
  const res = await fetchWithTimeout(action, {
    method: "POST",
    headers: {
      ...BROWSER_HEADERS,
      "Content-Type": "application/x-www-form-urlencoded",
      Referer: referer,
      Origin: new URL(LOTTE_FORM_URL).origin,
      ...ajax ? { "X-Requested-With": "XMLHttpRequest" } : {},
      ...cookie ? { Cookie: cookie } : {}
    },
    body: body.toString(),
    redirect: "follow"
  });
  jar.absorb(res.headers);
  if (!res.ok && throwOnError) {
    throw new LotteLookupError("LOTTE_HTTP_ERROR", `Halaman LottemartPoint menjawab HTTP ${res.status}.`);
  }
  return res;
}
var MAX_SCRIPT_BYTES = 512 * 1024;
async function fetchExternalScripts(jar, html, baseUrl) {
  const urls = extractExternalScriptUrls(html, baseUrl);
  const cookie = jar.header();
  const results = await Promise.allSettled(urls.map(async (url) => {
    const res = await fetchWithTimeout(url, {
      method: "GET",
      headers: {
        ...BROWSER_HEADERS,
        Accept: "application/javascript, text/javascript, */*",
        Referer: baseUrl,
        ...cookie ? { Cookie: cookie } : {}
      },
      redirect: "follow"
    });
    jar.absorb(res.headers);
    if (!res.ok)
      throw new Error("HTTP " + res.status);
    if (new URL(res.url || url).hostname !== new URL(LOTTE_FORM_URL).hostname) {
      throw new Error("redirect keluar host");
    }
    const declared = Number(res.headers.get("content-length") ?? "0");
    if (declared > MAX_SCRIPT_BYTES * 4)
      throw new Error("script terlalu besar");
    const text = await res.text();
    return text.slice(0, MAX_SCRIPT_BYTES);
  }));
  const texts = [];
  const scanned = [];
  results.forEach((r, i) => {
    if (r.status === "fulfilled") {
      texts.push(r.value);
      scanned.push(urls[i]);
    }
  });
  return { texts, scanned };
}
async function lookupAtLotte(input) {
  const jar = new CookieJar;
  const formRes = await fetchWithTimeout(LOTTE_FORM_URL, {
    method: "GET",
    headers: BROWSER_HEADERS,
    redirect: "follow"
  });
  jar.absorb(formRes.headers);
  if (!formRes.ok) {
    throw new LotteLookupError("LOTTE_HTTP_ERROR", `Halaman form LottemartPoint menjawab HTTP ${formRes.status}.`);
  }
  const formHtml = await formRes.text();
  const form = chooseInitialForm(parseForms(formHtml, formRes.url || LOTTE_FORM_URL));
  const mapping = mapInitialFormFields(form);
  const body = buildSubmissionBody(form, mapping, input);
  const resultRes = await postForm(jar, form.action, body, LOTTE_FORM_URL);
  const resultHtml = await resultRes.text();
  const result = parseLotteResult(resultHtml, resultRes.url);
  if (result.status === "registered") {
    return { kind: "registered", result };
  }
  const continuation = chooseContinuationForm(parseForms(resultHtml, resultRes.url || form.action));
  const continueRegistration = buildContinueRegistration(form, mapping, input);
  const registrationForm = continuation ? buildRegistrationForm(continuation) : null;
  const external = await fetchExternalScripts(jar, resultHtml, resultRes.url || form.action);
  const addressAudit = buildAddressAudit(resultHtml, continuation, resultRes.url || form.action, external.texts, external.scanned);
  if (input.mode === "address_options") {
    const level = input.level ?? "kota";
    const endpoint = chooseAddressEndpoint(addressAudit.endpoints, level);
    const request = endpoint ? buildAddressOptionsRequest(endpoint, level, input.parentValue ?? "", input.parentValues ?? {}) : null;
    if (!endpoint || !request) {
      throw new LotteLookupError("ADDRESS_ENDPOINT_UNKNOWN", "Endpoint pilihan " + level + " belum terdeteksi dari halaman Lotte. " + "Kirim screenshot kotak audit alamat di bawah form daftar.", { addressAudit });
    }
    const cookie = jar.header();
    const optRes = await fetchWithTimeout(request.url, {
      method: request.method,
      headers: {
        ...BROWSER_HEADERS,
        Accept: "application/json, text/html",
        "X-Requested-With": "XMLHttpRequest",
        Referer: resultRes.url || form.action,
        ...request.method === "POST" ? { "Content-Type": "application/x-www-form-urlencoded" } : {},
        ...cookie ? { Cookie: cookie } : {}
      },
      ...request.body ? { body: request.body } : {},
      redirect: "follow"
    });
    jar.absorb(optRes.headers);
    if (!optRes.ok) {
      throw new LotteLookupError("ADDRESS_OPTIONS_FAILED", "Pilihan " + level + " gagal dimuat dari Lotte (HTTP " + optRes.status + ").", { addressAudit });
    }
    const options = parseAddressOptions(await optRes.text());
    if (!options.length) {
      throw new LotteLookupError("ADDRESS_OPTIONS_EMPTY", "Pilihan " + level + " kosong/tidak terbaca dari Lotte.", { addressAudit });
    }
    return { kind: "address_options", level, options, addressAudit };
  }
  if (input.mode !== "register" || !continuation) {
    return { kind: "unregistered", result, continueRegistration, registrationForm, addressAudit };
  }
  const regBody = buildRegistrationBody(continuation, input.fields);
  const regRes = await postForm(jar, continuation.action, regBody, resultRes.url || form.action, false, true);
  const regHtml = await regRes.text();
  if (!regRes.ok) {
    throw new LotteLookupError("LOTTE_HTTP_ERROR", `Halaman LottemartPoint menjawab HTTP ${regRes.status}.`, {
      registerDiagnostics: buildRegisterDiagnostics(continuation, regBody, regRes.status, regHtml),
      addressAudit
    });
  }
  const previousNames = (registrationForm?.fields ?? []).filter((f) => !f.readonly).map((f) => f.name);
  const outcome = parseRegistrationOutcome(regHtml, regRes.url, previousNames);
  const registerDiagnostics = outcome.status === "unknown" ? buildRegisterDiagnostics(continuation, regBody, regRes.status, regHtml) : null;
  return {
    kind: "register_outcome",
    outcome,
    continueRegistration,
    addressAudit,
    registerDiagnostics
  };
}
function sanitizeFields(raw) {
  const out = {};
  if (!raw || typeof raw !== "object" || Array.isArray(raw))
    return out;
  for (const [k, v] of Object.entries(raw)) {
    if (Object.keys(out).length >= 40)
      break;
    if (k.length > 80)
      continue;
    if (typeof v === "string")
      out[k] = v.slice(0, 500);
    else if (typeof v === "number" || typeof v === "boolean")
      out[k] = String(v);
  }
  return out;
}
function errorStatus(code) {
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
function auditOutcome(code) {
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
async function handleRecheckPending(req) {
  if (!RECHECK_SECRET || req.headers.get("x-recheck-secret") !== RECHECK_SECRET) {
    return json(req, 401, { ok: false, error: { code: "UNAUTHORIZED", message: "Secret recheck salah." } });
  }
  const admin = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, {
    auth: { persistSession: false }
  });
  const nowIso = new Date().toISOString();
  const { data: tokos, error } = await admin.from("toko").select("id,nama,telepon,member_email,cust_name").eq("member_status", "registered_pending").is("cust_no", null).lte("member_recheck_at", nowIso).order("member_recheck_at", { ascending: true }).limit(10);
  if (error)
    return json(req, 500, { ok: false, error: { code: "DATABASE_ERROR", message: error.message } });
  let checked = 0, updated = 0;
  for (const t of tokos ?? []) {
    if (!t.telepon || !t.member_email)
      continue;
    const { data: kunj } = await admin.from("kunjungan").select("id,user_id").eq("toko_id", t.id).order("created_at", { ascending: false }).limit(1).maybeSingle();
    if (!kunj?.user_id)
      continue;
    let phone, email;
    try {
      phone = normalizeIndonesianPhone(t.telepon);
      email = validateEmail(t.member_email);
    } catch {
      continue;
    }
    const [phoneHash, emailHash] = await Promise.all([
      sha256Hex(`${LOOKUP_HASH_SALT}:phone:${phone}`),
      sha256Hex(`${LOOKUP_HASH_SALT}:email:${email}`)
    ]);
    const { data: claimRows } = await admin.rpc("claim_member_lookup", {
      p_user_id: kunj.user_id,
      p_phone_hash: phoneHash,
      p_email_hash: emailHash,
      p_phone_masked: maskPhone(phone),
      p_email_masked: maskEmail(email)
    });
    const claim = Array.isArray(claimRows) ? claimRows[0] : claimRows;
    if (!claim?.allowed)
      continue;
    checked++;
    try {
      const flow = await lookupAtLotte({
        phone,
        email,
        canvasserId: validateCanvasserId(claim.canvasser_id),
        mode: "lookup",
        fields: {}
      });
      await admin.rpc("finish_member_lookup", {
        p_audit_id: claim.audit_id,
        p_outcome: flow.kind === "registered" ? "registered" : "unregistered",
        p_error_code: null
      });
      const checkedAt = new Date().toISOString();
      if (flow.kind === "registered") {
        const patch = {
          cust_name: flow.result.custName,
          cust_no: flow.result.custNo,
          cust_level: flow.result.level,
          biz_name: flow.result.custName,
          member_status: "registered",
          member_checked_at: checkedAt,
          member_recheck_at: null
        };
        await admin.from("toko").update({ ...patch, updated_at: checkedAt }).eq("id", t.id);
        await admin.from("kunjungan").update(patch).eq("toko_id", t.id).eq("member_status", "registered_pending");
        updated++;
      } else {
        const next = new Date(Date.now() + 15 * 60 * 1000).toISOString();
        await admin.from("toko").update({
          member_checked_at: checkedAt,
          member_recheck_at: next,
          updated_at: checkedAt
        }).eq("id", t.id);
        await admin.from("kunjungan").update({
          member_checked_at: checkedAt,
          member_recheck_at: next
        }).eq("toko_id", t.id).eq("member_status", "registered_pending");
      }
    } catch (e) {
      await admin.rpc("finish_member_lookup", {
        p_audit_id: claim.audit_id,
        p_outcome: "lotte_error",
        p_error_code: e instanceof LotteLookupError ? e.code : "INTERNAL_ERROR"
      }).then(() => {}, () => {});
      const next = new Date(Date.now() + 15 * 60 * 1000).toISOString();
      await admin.from("toko").update({ member_recheck_at: next }).eq("id", t.id);
    }
  }
  return json(req, 200, { ok: true, status: "recheck_pending", checked, updated });
}
async function handleRequest(req) {
  const cors = corsHeaders(req);
  if (cors === null) {
    return new Response(JSON.stringify({
      ok: false,
      error: { code: "ORIGIN_NOT_ALLOWED", message: "Origin tidak diizinkan." }
    }), { status: 403, headers: { "Content-Type": "application/json" } });
  }
  if (req.method === "OPTIONS")
    return new Response("ok", { headers: cors });
  if (req.method !== "POST") {
    return json(req, 405, {
      ok: false,
      error: { code: "METHOD_NOT_ALLOWED", message: "Gunakan POST." }
    });
  }
  if (!SUPABASE_URL || !SUPABASE_ANON_KEY || !SUPABASE_SERVICE_ROLE_KEY) {
    return json(req, 500, {
      ok: false,
      error: {
        code: "SERVER_NOT_CONFIGURED",
        message: "Secret Supabase backend belum lengkap."
      }
    });
  }
  if (LOOKUP_HASH_SALT.length < 16) {
    return json(req, 500, {
      ok: false,
      error: {
        code: "SERVER_NOT_CONFIGURED",
        message: "LOOKUP_HASH_SALT belum diatur (minimal 16 karakter)."
      }
    });
  }
  if (req.headers.get("x-recheck-secret")) {
    let peek = {};
    try {
      peek = await req.clone().json();
    } catch {}
    if (peek.mode === "recheck_pending")
      return handleRecheckPending(req);
  }
  const authHeader = req.headers.get("authorization") ?? "";
  if (!authHeader.toLowerCase().startsWith("bearer ")) {
    return json(req, 401, {
      ok: false,
      error: { code: "UNAUTHORIZED", message: "Login dulu di Peta Rute Tim." }
    });
  }
  const userClient = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
    global: { headers: { Authorization: authHeader } },
    auth: { persistSession: false }
  });
  const { data: userData, error: userError } = await userClient.auth.getUser();
  if (userError || !userData.user) {
    return json(req, 401, {
      ok: false,
      error: { code: "UNAUTHORIZED", message: "Sesi login tidak valid." }
    });
  }
  const userId = userData.user.id;
  let payload;
  try {
    payload = await req.json();
  } catch {
    return json(req, 400, {
      ok: false,
      error: { code: "BODY_INVALID", message: "Body harus JSON." }
    });
  }
  const admin = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, {
    auth: { persistSession: false }
  });
  let auditId = null;
  try {
    if (payload.consent !== true) {
      throw new LotteLookupError("CONSENT_REQUIRED", "Centang persetujuan customer/syarat dulu sebelum cek member.");
    }
    const phone = normalizeIndonesianPhone(payload.phone);
    const email = validateEmail(payload.email);
    const mode = payload.mode === "register" || payload.mode === "address_options" ? payload.mode : "lookup";
    const fields = sanitizeFields(payload.fields);
    const level = payload.level === "kecamatan" || payload.level === "kelurahan" || payload.level === "kode_pos" || payload.level === "usaha" ? payload.level : "kota";
    const parentValue = typeof payload.parentValue === "string" ? payload.parentValue.slice(0, 100) : "";
    const rawParents = payload.parents && typeof payload.parents === "object" && !Array.isArray(payload.parents) ? payload.parents : {};
    const parentValues = {};
    for (const key of ["provinsi", "kota", "kecamatan", "kelurahan", "usaha", "biz"]) {
      if (typeof rawParents[key] === "string") {
        parentValues[key] = rawParents[key].slice(0, 100);
      }
    }
    if (mode === "address_options" && !parentValue) {
      throw new LotteLookupError("ADDRESS_PARENT_MISSING", "Pilih wilayah induknya dulu sebelum memuat pilihan berikutnya.");
    }
    const [phoneHash, emailHash] = await Promise.all([
      sha256Hex(`${LOOKUP_HASH_SALT}:phone:${phone}`),
      sha256Hex(`${LOOKUP_HASH_SALT}:email:${email}`)
    ]);
    const { data: claimRows, error: claimError } = await admin.rpc("claim_member_lookup", {
      p_user_id: userId,
      p_phone_hash: phoneHash,
      p_email_hash: emailHash,
      p_phone_masked: maskPhone(phone),
      p_email_masked: maskEmail(email)
    });
    if (claimError) {
      console.error("claim_member_lookup gagal:", claimError.message);
      return json(req, 500, {
        ok: false,
        error: {
          code: "DATABASE_ERROR",
          message: "Database backend bermasalah. Cek SQL migrasi sudah jalan."
        }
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
            message: "Akunmu belum disetujui admin."
          }
        });
      }
      if (reason === "canvasser_id_missing") {
        return json(req, 422, {
          ok: false,
          error: {
            code: "CANVASSER_ID_MISSING",
            message: "Isi ID canvasser dulu di tab Profil."
          }
        });
      }
      const retry = Number(claim?.retry_after_seconds ?? 60);
      return json(req, 429, {
        ok: false,
        error: {
          code: "RATE_LIMITED",
          message: "Terlalu sering cek member. Tunggu sekitar semenit lalu coba lagi.",
          retryAfterSeconds: retry
        }
      }, { "Retry-After": String(retry) });
    }
    auditId = claim.audit_id;
    const canvasserId = validateCanvasserId(claim.canvasser_id);
    const flow = await lookupAtLotte({ phone, email, canvasserId, mode, fields, level, parentValue, parentValues });
    const auditOutcomeValue = flow.kind === "registered" || flow.kind === "register_outcome" && (flow.outcome.status === "registered" || flow.outcome.status === "registered_pending") ? "registered" : flow.kind === "register_outcome" && flow.outcome.status === "unknown" ? "result_unparsed" : "unregistered";
    await admin.rpc("finish_member_lookup", {
      p_audit_id: auditId,
      p_outcome: auditOutcomeValue,
      p_error_code: null
    });
    if (flow.kind === "registered") {
      return json(req, 200, {
        ok: true,
        status: "registered",
        custName: flow.result.custName,
        custNo: flow.result.custNo,
        level: flow.result.level,
        suggestedFormat: "reactive",
        bizNameSameAsCustName: true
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
        message: "Nomor belum terdaftar. Isi form daftar langsung di bawah, atau pakai tombol tab baru sebagai cadangan."
      });
    }
    if (flow.kind === "address_options") {
      return json(req, 200, {
        ok: true,
        status: "address_options",
        level: flow.level,
        options: flow.options,
        addressAudit: flow.addressAudit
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
        message: outcome.message
      });
    }
    if (outcome.status === "registered_pending") {
      return json(req, 200, {
        ok: true,
        status: "registered_pending",
        registeredVia: "register",
        custName: outcome.custName,
        custNo: null,
        level: null,
        suggestedFormat: "new_member",
        bizNameSameAsCustName: true,
        message: outcome.message
      });
    }
    return json(req, 200, {
      ok: true,
      status: outcome.status,
      message: outcome.message,
      registrationForm: "registrationForm" in outcome ? outcome.registrationForm : null,
      continueRegistration: flow.continueRegistration,
      addressAudit: flow.addressAudit,
      registerDiagnostics: flow.registerDiagnostics,
      suggestedFormat: "new_member"
    });
  } catch (e) {
    if (e instanceof LotteLookupError) {
      if (auditId) {
        await admin.rpc("finish_member_lookup", {
          p_audit_id: auditId,
          p_outcome: auditOutcome(e.code),
          p_error_code: e.code
        }).then(() => {}, () => {});
      }
      return json(req, errorStatus(e.code), {
        ok: false,
        error: {
          code: e.code,
          message: e.message,
          ...e.diagnostics ? { diagnostics: e.diagnostics } : {}
        }
      });
    }
    console.error("cek-member-lotte error tak terduga:", e);
    if (auditId) {
      await admin.rpc("finish_member_lookup", {
        p_audit_id: auditId,
        p_outcome: "lotte_error",
        p_error_code: "INTERNAL_ERROR"
      }).then(() => {}, () => {});
    }
    return json(req, 500, {
      ok: false,
      error: { code: "INTERNAL_ERROR", message: "Backend bermasalah." }
    });
  }
}
var deno = globalThis.Deno;
if (deno?.serve)
  deno.serve(handleRequest);
