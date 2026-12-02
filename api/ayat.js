// GET /api/ayat?book=<kode kitab>&chapter=<pasal>
// Mengembalikan satu pasal Alkitab sebagai JSON persis seperti sumbernya
// (AO Lab Free Use Bible API, terjemahan ind_ayt — Alkitab Yang Terbuka):
// { translation, book, chapter: { number, content[], footnotes[] } }.
// Server yang mengambil data: browser customer menerima JSON pasal saja,
// dan endpoint upstream tidak perlu diandalkan CORS-nya dari sisi klien
// (klien tetap punya cadangan memanggil bible.helloao.org langsung).
//
// Kenapa AYT: Terjemahan Baru (TB) hak cipta LAI dan tidak tersedia di
// API gratis mana pun tanpa kunci; ind_ayt adalah terjemahan Indonesia
// AO Lab yang gratis, tanpa kunci, tanpa batas. Pustaka lokal form
// (14 ayat terverifikasi TB/Kemenag) tetap dicari lebih dulu di klien —
// proxy ini hanya untuk sitasi di luar pustaka itu.
//
// Kode kitab divalidasi ketat (mis. GEN, 1CO, PSA) dan pasal dibatasi
// 1–150 supaya endpoint ini tidak jadi proxy terbuka.
//
// Error JSON: {error:"badinput"} (book/chapter tidak valid),
//             {error:"notfound"} (pasal tidak ada di AO Lab),
//             {error:"apifail"} (AO Lab tidak bisa diambil).

const UA = "rancangnikah-ayat/1.0 (https://rancangnikah.vercel.app)";
const BOOK_RE = /^[1-3]?[A-Z]{2,3}$/;

async function fetchTimeout(url, opts, ms) {
  const c = new AbortController();
  const t = setTimeout(() => c.abort(), ms);
  try {
    return await fetch(url, { ...opts, signal: c.signal });
  } finally {
    clearTimeout(t);
  }
}

module.exports = async (req, res) => {
  try {
    const q = req.query || {};
    const book = String(q.book || "").toUpperCase();
    const chapter = parseInt(q.chapter, 10);
    if (!BOOK_RE.test(book) || !Number.isFinite(chapter) || chapter < 1 || chapter > 150) {
      res.status(400).json({ error: "badinput" });
      return;
    }
    const r = await fetchTimeout(
      "https://bible.helloao.org/api/ind_ayt/" + book + "/" + chapter + ".json",
      { headers: { "User-Agent": UA, Accept: "application/json" } }, 8000);
    if (r.status === 404) { res.status(404).json({ error: "notfound" }); return; }
    if (!r.ok) { res.status(502).json({ error: "apifail" }); return; }
    const j = await r.json();
    res.setHeader("Content-Type", "application/json; charset=utf-8");
    // Pasal Alkitab tidak berubah: cache 1 hari di CDN, 1 jam di browser.
    res.setHeader("Cache-Control", "public, s-maxage=86400, max-age=3600");
    res.status(200).json(j);
  } catch (e) {
    res.status(502).json({ error: "apifail" });
  }
};
