// POST /api/print-auth  { password: "..." }
// Memeriksa password tombol Print editor terhadap environment variable
// PRINT_PASSWORD (diatur di dashboard Vercel → Settings → Environment
// Variables). Password TIDAK ada di kode halaman, jadi tidak bisa dibaca
// dari view-source; pemeriksaan terjadi di server.
//
// Selama PRINT_PASSWORD belum diatur, endpoint menjawab 503
// {error:"notconfigured"} dan tombol Print tetap terkunci.
// Password salah → 401 {error:"wrong"} (dengan jeda kecil anti-tebak).
// Password benar → 200 {ok:true}.
//
// Catatan jujur: ini pengunci kasual. Desain undangan sudah ada di
// browser pelanggan; orang yang berniat tetap bisa mencetak lewat menu
// browser. Fungsinya mencegah print sembarangan, bukan keamanan mutlak.

const crypto = require("crypto");

function sha256(s) {
  return crypto.createHash("sha256").update(String(s), "utf8").digest();
}

module.exports = async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  if (req.method !== "POST") {
    res.status(405).json({ error: "method" });
    return;
  }
  const expected = process.env.PRINT_PASSWORD || "";
  if (!expected) {
    res.status(503).json({ error: "notconfigured" });
    return;
  }
  let body = req.body;
  if (typeof body === "string") {
    try { body = JSON.parse(body); } catch (e) { body = null; }
  }
  const given = body && typeof body.password === "string" ? body.password : "";
  // Bandingkan hash supaya panjang password tidak bocor lewat waktu respons.
  const ok = crypto.timingSafeEqual(sha256(given), sha256(expected));
  if (!ok) {
    await new Promise((r) => setTimeout(r, 400));
    res.status(401).json({ error: "wrong" });
    return;
  }
  res.status(200).json({ ok: true });
};
