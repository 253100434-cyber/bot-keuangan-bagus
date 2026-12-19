// Pasang webhook sekali klik:
// https://proyekmu.vercel.app/api/setup?secret=WEBHOOK_SECRET_KAMU
module.exports = async (req, res) => {
  const secret = process.env.WEBHOOK_SECRET;
  const token = process.env.TELEGRAM_BOT_TOKEN;
  if (!secret || !token) return res.status(500).json({ ok: false, error: "TELEGRAM_BOT_TOKEN / WEBHOOK_SECRET belum diisi di Vercel" });
  if ((req.query?.secret || "") !== secret) return res.status(401).json({ ok: false, error: "secret salah" });
  const host = req.headers["x-forwarded-host"] || req.headers.host;
  const webhookUrl = `https://${host}/api/webhook`;
  const tgRes = await fetch(`https://api.telegram.org/bot${token}/setWebhook`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      url: webhookUrl,
      secret_token: secret,
      allowed_updates: ["message", "callback_query"],
    }),
  });
  const data = await tgRes.json().catch(() => ({}));
  if (!data.ok) return res.status(502).json({ ok: false, error: data.description || "Telegram menolak setWebhook" });
  return res.status(200).json({ ok: true, webhook: webhookUrl, next: "Buka botmu di Telegram lalu kirim /start" });
};
