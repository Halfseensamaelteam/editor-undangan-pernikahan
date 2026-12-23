// POST /api/denah-ai  { image: "<dataURL atau base64>", mimeType: "image/jpeg" }
// Membaca foto sketsa denah pelanggan dengan Gemini vision dan
// mengembalikan adegan denah mentah (JSON) untuk dirapikan di editor:
// { ok:true, scene:{roads, landmarks, pin, areas, compass_deg, notes},
//   model:"gemini-2.5-flash", usage:{...} }.
//
// Kunci API TIDAK ada di kode halaman: dibaca dari environment variable
// GEMINI_API_KEY (diatur di dashboard Vercel → Settings → Environment
// Variables, kunci gratis dari Google AI Studio). Selama env itu belum
// diatur, endpoint menjawab 503 dan editor menampilkan pesannya.
//
// Prompt + skema sama dengan prototipe yang sudah diuji ke 22 sketsa
// pelanggan (~/workspace/denah-sketsa/prototipe-ai/): model TIDAK
// memutar adegan (rotasi utara, snap jalan, belokan mulus, dan
// anti-tabrakan label dikerjakan pasca-proses di editor klien), ujung
// ruas bertemu dengan koordinat persis sama, jalan belok = ruas pendek
// berurutan se-nama, satu garis tengah jalan, ikon di dalam blok,
// park/water dibedakan dari labelnya. Koordinat 0-1000.
//
// Model utama gemini-2.5-flash; bila 404/429/503 (model tidak tersedia
// untuk akun baru, kuota free tier habis, atau server sibuk) dicoba
// sekali lagi dengan gemini-3.5-flash-lite.
//
// Error JSON: {error:"method"}      bukan POST,
//             {error:"notconfigured", message}  GEMINI_API_KEY belum diatur,
//             {error:"badinput", message}       gambar tidak ada/tidak valid,
//             {error:"toolarge", message}       gambar > ±4 MB,
//             {error:"geminifail", message}     Gemini gagal (tanpa kunci).

const IKON = [
  "rumah", "kantor", "sekolah", "masjid", "gereja", "pom-bensin",
  "stasiun", "pasar", "rumah-sakit", "pohon", "gapura", "lapangan",
  "hotel", "restoran", "bank", "makam", "puskesmas", "polsek",
  "minimarket", "jembatan", "danau", "rel-kereta", "bundaran", "kampus",
  "balai-desa", "cafe", "pabrik", "terminal",
];

// Skema respons Gemini (subset OpenAPI; Gemini tidak mendukung
// additionalProperties, enum didukung).
const SKEMA_GEMINI = {
  type: "OBJECT",
  properties: {
    roads: {
      type: "ARRAY",
      items: {
        type: "OBJECT",
        properties: {
          name: { type: "STRING" },
          x1: { type: "NUMBER" }, y1: { type: "NUMBER" },
          x2: { type: "NUMBER" }, y2: { type: "NUMBER" },
          width: { type: "NUMBER" },
          uncertain: { type: "BOOLEAN" },
        },
        required: ["x1", "y1", "x2", "y2"],
      },
    },
    landmarks: {
      type: "ARRAY",
      items: {
        type: "OBJECT",
        properties: {
          icon: { type: "STRING", enum: IKON },
          label: { type: "STRING" },
          x: { type: "NUMBER" }, y: { type: "NUMBER" },
          uncertain: { type: "BOOLEAN" },
        },
        required: ["icon", "label", "x", "y"],
      },
    },
    pin: {
      type: "OBJECT",
      properties: {
        label: { type: "STRING" },
        x: { type: "NUMBER" }, y: { type: "NUMBER" },
      },
      required: ["x", "y"],
    },
    areas: {
      type: "ARRAY",
      items: {
        type: "OBJECT",
        properties: {
          kind: { type: "STRING", enum: ["park", "water"] },
          label: { type: "STRING" },
          x: { type: "NUMBER" }, y: { type: "NUMBER" },
          w: { type: "NUMBER" }, h: { type: "NUMBER" },
        },
        required: ["kind", "x", "y", "w", "h"],
      },
    },
    compass_deg: { type: "NUMBER" },
    notes: { type: "ARRAY", items: { type: "STRING" } },
  },
  required: ["roads", "landmarks", "pin"],
};

// Prompt v2 prototipe (terbukti di uji 22 sketsa + uji ulang 8 sketsa).
const PROMPT = `Kamu membaca foto sketsa denah lokasi acara (undangan pernikahan Indonesia) yang digambar tangan pelanggan. Tugasmu mengubahnya menjadi data adegan denah terstruktur. Keluarkan HANYA JSON sesuai skema yang diberikan, tanpa teks lain.

ATURAN KOORDINAT — JANGAN MEMUTAR
- Sistem koordinat 0-1000 untuk x (kiri ke kanan) dan y (atas ke bawah), PERSIS seperti posisi pada foto. JANGAN memutar susunan ke utara-ke-atas; rotasi urusan kode sesudahnya.
- Isi compass_deg dengan arah utara pada foto dalam derajat searah jarum jam dari atas (utara ke atas = 0, ke kanan = 90, ke bawah = 180, ke kiri = 270), dibaca dari kompas U/T/S/B atau panah "Utara". Bila tidak ada kompas, compass_deg 0 dan catat di notes.
- Sebar denah memenuhi bidang 60-940. Bulatkan koordinat ke kelipatan 10.
- Jalan yang sejajar di sketsa harus memakai nilai x (atau y) yang SAMA PERSIS antar ruasnya, dan jarak antar jalan sejajar dibuat rata/lega. Ruas mendatar memakai y yang sama di kedua ujungnya; ruas tegak memakai x yang sama.

JALAN (roads)
- Satu ruas lurus = satu entri dari (x1,y1) ke (x2,y2), digambar pada GARIS TENGAH jalan. JANGAN menggambar tepi kiri/kanan jalan atau tepi blok sebagai ruas; satu jalan = satu garis tengah, tidak dobel.
- Ujung ruas yang bertemu di persimpangan/belokan memakai koordinat PERSIS SAMA (angka yang sama persis, bukan kira-kira).
- Jalan yang berbelok/melengkung dipecah jadi beberapa ruas pendek berurutan dengan name yang sama, ujungnya bertemu persis; jangan satu ruas diagonal panjang memotong belokan.
- Satu jalan bernama = rangkaian ruas se-nama itu saja, jangan diulang/dobel. Gang kecil tetap digambar.
- name: nama jalan persis seperti tertulis (mis. "Jl. Tanjung", "Jln. Biru", "Gg. Makam"). Jalan tanpa nama: name kosong, jangan mengarang.
- Label arah di ujung jalan seperti "Dari arah X" / "Arah X" ditulis sebagai name ruas pendek di ujung itu bila tidak ada nama jalan, atau catat di notes bila ruasnya sudah bernama.
- width: jalan raya/tol 55-65, jalan biasa 40-46, gang kecil 26-32.

PATOKAN (landmarks)
- Setiap bangunan/tempat berlabel jadi satu landmark: icon HANYA dari daftar ini: ${IKON.join(", ")}.
- Padanan: musholla->masjid, SD/SMP/SMA/SMK/MAN/MI->sekolah, kelurahan/KUA/kantor desa->kantor atau balai-desa, Indomaret/Alfamart->minimarket, SPBU->pom-bensin, RS->rumah-sakit, alun-alun/taman->lapangan, gerbang perumahan->gapura, bundaran/tugu/patung->bundaran, warung kopi->cafe, GOR->lapangan, mall/toko besar->minimarket, museum->kantor. Rumah pelanggan biasa->rumah.
- label: nama persis seperti tertulis, singkatan dipertahankan. Satu baris saja, jangan memakai baris baru.
- Legenda bernomor: jadikan label langsung pada landmark-nya, jangan keluarkan nomornya.
- Posisi x,y titik ikon DI DALAM BLOK kosong di sisi jalan yang benar, JANGAN di atas garis jalan; beri jarak dari jalan terdekat.

PIN LOKASI (pin)
- Titik lokasi acara: lingkaran "LOKASI", pin, rumah yang dilingkari/ditandai, atau tujuan panah rute. Posisinya di blok tempat acara, menempel jalan aksesnya. label: nama tempatnya bila tertulis, boleh kosong.

AREA (areas)
- Bedakan dari labelnya: taman/alun-alun/lapangan/kebun = kind "park"; danau/setu/sungai/kolam = kind "water". x,y sudut kiri-atas, w,h ukuran, label nama areanya.

KEJUJURAN BACAAN
- Tulis label apa adanya. JANGAN mengarang atau membetulkan nama yang tidak terbaca.
- Nama ragu dibaca: tulis bacaan terbaik dan set uncertain=true.
- Abaikan: QR code, coretan yang dicoret/dibatalkan, tulisan di luar denah, bayangan kertas.
- notes: hal penting yang tidak muat di skema.
`;

const MODEL_UTAMA = "gemini-2.5-flash";
const MODEL_CADANGAN = "gemini-3.5-flash-lite";
const MAKS_BYTE = 4 * 1024 * 1024; // ±4 MB gambar mentah
const MIME_BOLEH = ["image/jpeg", "image/png", "image/webp"];

async function fetchTimeout(url, opts, ms) {
  const c = new AbortController();
  const t = setTimeout(() => c.abort(), ms);
  try {
    return await fetch(url, { ...opts, signal: c.signal });
  } finally {
    clearTimeout(t);
  }
}

// Satu panggilan generateContent. Mengembalikan {status, scene, usage}
// atau melempar Error berpesan ringkas (tidak pernah memuat kunci).
async function panggilGemini(model, kunci, mimeType, base64) {
  const badan = {
    contents: [{
      parts: [
        { text: PROMPT },
        { inline_data: { mime_type: mimeType, data: base64 } },
      ],
    }],
    generationConfig: {
      responseMimeType: "application/json",
      responseSchema: SKEMA_GEMINI,
      temperature: 0.1,
    },
  };
  const r = await fetchTimeout(
    "https://generativelanguage.googleapis.com/v1beta/models/" +
      model + ":generateContent",
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-goog-api-key": kunci,
      },
      body: JSON.stringify(badan),
    },
    45000);
  let j = null;
  try { j = await r.json(); } catch (e) { /* badan bukan JSON */ }
  if (!r.ok) {
    const pesan = j && j.error && j.error.message
      ? String(j.error.message).slice(0, 200)
      : "Gemini menjawab HTTP " + r.status;
    const err = new Error(pesan);
    err.status = r.status;
    throw err;
  }
  const teks = j && j.candidates && j.candidates[0] &&
    j.candidates[0].content && j.candidates[0].content.parts &&
    j.candidates[0].content.parts[0] && j.candidates[0].content.parts[0].text;
  if (!teks) throw new Error("Gemini tidak mengembalikan adegan denah");
  let scene;
  try { scene = JSON.parse(teks); } catch (e) {
    throw new Error("Adegan dari Gemini tidak terbaca sebagai JSON");
  }
  if (!scene || !Array.isArray(scene.roads) || !scene.roads.length) {
    throw new Error("Sketsa tidak terbaca sebagai denah, coba foto yang lebih jelas");
  }
  return { scene, usage: (j && j.usageMetadata) || {} };
}

module.exports = async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  if (req.method !== "POST") {
    res.status(405).json({ error: "method", message: "Hanya POST" });
    return;
  }
  const kunci = process.env.GEMINI_API_KEY || "";
  if (!kunci) {
    res.status(503).json({
      error: "notconfigured",
      message: "GEMINI_API_KEY belum diatur di Vercel",
    });
    return;
  }
  let body = req.body;
  if (typeof body === "string") {
    try { body = JSON.parse(body); } catch (e) { body = null; }
  }
  let image = body && typeof body.image === "string" ? body.image : "";
  let mimeType = body && typeof body.mimeType === "string" ? body.mimeType : "";
  // Terima dataURL (data:image/jpeg;base64,....) atau base64 mentah.
  const m = image.match(/^data:([^;,]+);base64,(.*)$/s);
  if (m) {
    if (!mimeType) mimeType = m[1];
    image = m[2];
  }
  image = image.replace(/\s/g, "");
  if (!image) {
    res.status(400).json({
      error: "badinput",
      message: "Gambar sketsa tidak ada, unggah foto sketsa dulu",
    });
    return;
  }
  if (!MIME_BOLEH.includes(mimeType)) mimeType = "image/jpeg";
  // Ukuran mentah dari panjang base64 (tanpa mendekode gambarnya).
  const byteKira = Math.floor(image.length * 3 / 4);
  if (byteKira > MAKS_BYTE) {
    res.status(413).json({
      error: "toolarge",
      message: "Foto sketsa terlalu besar, perkecil di bawah 4 MB",
    });
    return;
  }
  try {
    let hasil, model = MODEL_UTAMA;
    try {
      hasil = await panggilGemini(MODEL_UTAMA, kunci, mimeType, image);
    } catch (e) {
      // Model tidak tersedia / kuota habis / server sibuk: coba cadangan.
      if (![404, 429, 503].includes(e.status)) throw e;
      model = MODEL_CADANGAN;
      hasil = await panggilGemini(MODEL_CADANGAN, kunci, mimeType, image);
    }
    res.status(200).json({
      ok: true,
      scene: hasil.scene,
      model,
      usage: hasil.usage,
    });
  } catch (e) {
    const pesan = e && e.name === "AbortError"
      ? "Gemini terlalu lama menjawab, coba lagi"
      : String((e && e.message) || "Gemini gagal").slice(0, 200);
    res.status(502).json({ error: "geminifail", message: pesan });
  }
};
