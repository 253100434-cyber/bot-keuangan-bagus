// Pengingat catat keuangan malam hari + rekap singkat.
// Dilindungi CRON_SECRET (header Authorization: Bearer ... atau ?secret=...).
const REDIS_URL = process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL || "";
const REDIS_TOKEN = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN || "";

async function redis(command) {
  const res = await fetch(REDIS_URL, {
    method: "POST",
    headers: { Authorization: `Bearer ${REDIS_TOKEN}`, "Content-Type": "application/json" },
    body: JSON.stringify(command),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || data.error) throw new Error(data.error || `Redis HTTP ${res.status}`);
  return data.result;
}

module.exports = async (req, res) => {
  const secret = process.env.CRON_SECRET;
  const given = (req.headers.authorization || "").replace(/^Bearer\s+/i, "") || req.query?.secret || "";
  if (secret && given !== secret) return res.status(401).json({ ok: false, error: "bad secret" });
  if (!REDIS_URL || !REDIS_TOKEN) return res.status(200).json({ ok: true, sent: 0, note: "database belum dipasang" });

  const usersRaw = await redis(["GET", "catatduit:users"]).catch(() => null);
  const users = usersRaw ? JSON.parse(usersRaw) : {};
  let sent = 0;
  for (const user of Object.values(users)) {
    const txRaw = await redis(["GET", `catatduit:txs:${user.id}`]).catch(() => null);
    const txs = txRaw ? JSON.parse(txRaw) : [];
    const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jakarta" }).format(new Date());
    const todayTxs = txs.filter((t) => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jakarta" }).format(new Date(t.ts)) === today);
    const keluar = todayTxs.filter((t) => t.type === "keluar").reduce((s, t) => s + t.amount, 0);
    const text = todayTxs.length
      ? `🌙 Rekap hari ini: ${todayTxs.length} transaksi, pengeluaran Rp${keluar.toLocaleString("id-ID")}. Ada yang belum dicatat?`
      : "🌙 Hari ini belum ada catatan keuangan. Ada pengeluaran yang perlu dicatat?";
    const tgRes = await fetch(`https://api.telegram.org/bot${process.env.TELEGRAM_BOT_TOKEN}/sendMessage`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ chat_id: user.id, text }),
    }).catch(() => null);
    if (tgRes?.ok) sent++;
  }
  return res.status(200).json({ ok: true, sent });
};
