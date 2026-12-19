// CatatDuit — bot Telegram pencatat keuangan pribadi.
// Env: TELEGRAM_BOT_TOKEN, WEBHOOK_SECRET, OWNER_TELEGRAM_ID (opsional),
// GROQ_API_KEY (opsional, parsing AI), KV_REST_API_URL/KV_REST_API_TOKEN
// atau UPSTASH_REDIS_REST_URL/UPSTASH_REDIS_REST_TOKEN (opsional).

const REDIS_URL = process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL || "";
const REDIS_TOKEN = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN || "";
const memory = new Map();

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

async function getJSON(key, fallback) {
  if (REDIS_URL && REDIS_TOKEN) {
    try {
      const value = await redis(["GET", key]);
      return value ? JSON.parse(value) : fallback;
    } catch (err) { console.error("redis get", err); }
  }
  return memory.has(key) ? JSON.parse(memory.get(key)) : fallback;
}

async function setJSON(key, value) {
  const text = JSON.stringify(value);
  if (REDIS_URL && REDIS_TOKEN) {
    try { await redis(["SET", key, text]); return; }
    catch (err) { console.error("redis set", err); }
  }
  memory.set(key, text);
}

async function telegram(method, payload) {
  const res = await fetch(`https://api.telegram.org/bot${process.env.TELEGRAM_BOT_TOKEN}/${method}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  return res.json().catch(() => ({}));
}

function sendMessage(chatId, text, replyMarkup) {
  const payload = { chat_id: chatId, text };
  if (replyMarkup) payload.reply_markup = replyMarkup;
  return telegram("sendMessage", payload);
}

async function sendDocument(chatId, buffer, filename, caption) {
  const form = new FormData();
  form.append("chat_id", String(chatId));
  form.append("caption", caption);
  form.append("document", new Blob([buffer], { type: "text/csv" }), filename);
  const res = await fetch(`https://api.telegram.org/bot${process.env.TELEGRAM_BOT_TOKEN}/sendDocument`, {
    method: "POST", body: form,
  });
  return res.json().catch(() => ({}));
}

const MENU = {
  keyboard: [
    [{ text: "📊 Rekap Bulan Ini" }, { text: "📅 Hari Ini" }],
    [{ text: "🧾 Transaksi Terakhir" }, { text: "🎯 Anggaran" }],
    [{ text: "📥 Ekspor CSV" }],
  ],
  resize_keyboard: true,
};

const rupiah = (n) => "Rp" + Math.round(Math.abs(n)).toLocaleString("id-ID");
const jakartaParts = (date = new Date()) => {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Jakarta", year: "numeric", month: "2-digit", day: "2-digit",
  }).formatToParts(date);
  const get = (t) => parts.find((p) => p.type === t).value;
  return { year: +get("year"), month: +get("month"), day: +get("day") };
};
const dateKey = (ts) => { const p = jakartaParts(new Date(ts)); return `${p.year}-${String(p.month).padStart(2, "0")}-${String(p.day).padStart(2, "0")}`; };
const monthKey = (ts) => dateKey(ts).slice(0, 7);

const CATEGORIES = [
  ["makan", /\b(makan|minum|kopi|nasi|ayam|bakso|mie|warteg|kantin|jajan|snack|roti|sarapan|siang|malam)\b/],
  ["transport", /\b(transport|bensin|ojek|gojek|grab|bus|kereta|parkir|tol|pertalite|pertamax|solar)\b/],
  ["kuliah", /\b(kuliah|ukt|spp|buku|fotokopi|print|tugas|seminar|wisuda|kampus)\b/],
  ["kos", /\b(kos|kontrakan|sewa|listrik|air|galon)\b/],
  ["hiburan", /\b(hiburan|nonton|bioskop|game|netflix|spotify|konser|wisata|liburan)\b/],
  ["belanja", /\b(belanja|baju|sepatu|tas|shopee|tokopedia|pasar|supermarket|indomaret|alfamart)\b/],
  ["kesehatan", /\b(kesehatan|obat|dokter|apotek|vitamin|sakit|klinik)\b/],
  ["pulsa/internet", /\b(pulsa|internet|kuota|wifi|paket data|telkomsel|indosat)\b/],
];

function parseAmount(text) {
  const match = text.match(/(?:rp\s*)?(\d{1,3}(?:\.\d{3})+|\d+(?:[.,]\d+)?)\s*(juta|jt|ribu|rb|k)?\b/i);
  if (!match) return null;
  const rawNumber = match[1];
  let value = /^\d{1,3}(\.\d{3})+$/.test(rawNumber)
    ? parseFloat(rawNumber.replace(/\./g, ""))
    : parseFloat(rawNumber.replace(",", "."));
  const suffix = (match[2] || "").toLowerCase();
  if (["juta", "jt"].includes(suffix)) value *= 1_000_000;
  else if (["ribu", "rb", "k"].includes(suffix)) value *= 1_000;
  value = Math.round(value);
  if (!Number.isFinite(value) || value <= 0 || value > 1_000_000_000_000) return null;
  return { value, raw: match[0] };
}

function parseLocal(text) {
  const lower = text.toLowerCase();
  const amount = parseAmount(lower);
  if (!amount) return null;
  const income = /\b(masuk|tambah|nambah|ditambah|tambahin|gaji|terima|dapat|dikirimi|kiriman|transfer masuk|bonus|beasiswa|jualan|pendapatan|penghasilan|top ?up|isi saldo|nabung|dari ibu|dari ayah|dari orang tua)\b/.test(lower);
  const category = income ? "pemasukan" : (CATEGORIES.find(([, re]) => re.test(lower))?.[0] || "lain-lain");
  let note = lower.replace(amount.raw, " ")
    .replace(/\b(keluar|masuk|tambah|nambah|ditambah|tambahin|uang|bayar|beli|untuk|catat|tolong|rp)\b/g, " ")
    .replace(/\s+/g, " ").trim();
  if (!note) note = category;
  return { type: income ? "masuk" : "keluar", amount: amount.value, category, note };
}

async function parseWithAI(text) {
  const key = process.env.GROQ_API_KEY;
  if (!key) return null;
  try {
    const res = await fetch("https://api.groq.com/openai/v1/chat/completions", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${key}` },
      body: JSON.stringify({
        model: "llama-3.1-8b-instant", temperature: 0, max_tokens: 200,
        messages: [
          { role: "system", content: 'Ubah catatan keuangan Bahasa Indonesia menjadi JSON saja: {"type":"masuk|keluar","amount":angka,"category":"makan|transport|kuliah|kos|hiburan|belanja|kesehatan|pulsa/internet|pemasukan|lain-lain","note":"catatan singkat"}. Bila bukan transaksi, balas {"type":null}.' },
          { role: "user", content: text },
        ],
      }),
    });
    const data = await res.json().catch(() => ({}));
    const raw = data.choices?.[0]?.message?.content || "";
    const parsed = JSON.parse(raw.slice(raw.indexOf("{"), raw.lastIndexOf("}") + 1));
    if (!["masuk", "keluar"].includes(parsed.type)) return null;
    const amount = Math.round(Number(parsed.amount));
    if (!Number.isFinite(amount) || amount <= 0 || amount > 1_000_000_000_000) return null;
    return { type: parsed.type, amount, category: String(parsed.category || "lain-lain"), note: String(parsed.note || parsed.category || "transaksi").slice(0, 100) };
  } catch { return null; }
}

const loadTxs = (userId) => getJSON(`catatduit:txs:${userId}`, []);
const saveTxs = (userId, txs) => setJSON(`catatduit:txs:${userId}`, txs);
const loadBudgets = (userId) => getJSON(`catatduit:budgets:${userId}`, {});
const saveBudgets = (userId, budgets) => setJSON(`catatduit:budgets:${userId}`, budgets);

async function recordUser(from) {
  const users = await getJSON("catatduit:users", {});
  users[from.id] = {
    id: from.id,
    name: [from.first_name, from.last_name].filter(Boolean).join(" "),
    username: from.username || "",
    lastSeen: Date.now(),
  };
  await setJSON("catatduit:users", users);
}

function periodTxs(txs, period) {
  const now = Date.now();
  if (period === "hari") return txs.filter((t) => dateKey(t.ts) === dateKey(now));
  if (period === "minggu") return txs.filter((t) => now - t.ts < 7 * 24 * 3600 * 1000);
  return txs.filter((t) => monthKey(t.ts) === monthKey(now));
}

function recapText(txs, period) {
  const list = periodTxs(txs, period);
  const masuk = list.filter((t) => t.type === "masuk").reduce((s, t) => s + t.amount, 0);
  const keluar = list.filter((t) => t.type === "keluar").reduce((s, t) => s + t.amount, 0);
  const perCategory = {};
  for (const t of list) if (t.type === "keluar") perCategory[t.category] = (perCategory[t.category] || 0) + t.amount;
  const label = period === "hari" ? "Hari Ini" : period === "minggu" ? "7 Hari Terakhir" : "Bulan Ini";
  const lines = [
    `📊 Rekap ${label}`,
    `Masuk: ${rupiah(masuk)}`,
    `Keluar: ${rupiah(keluar)}`,
    `Selisih: ${masuk - keluar < 0 ? "-" : ""}${rupiah(masuk - keluar)}`,
  ];
  const cats = Object.entries(perCategory).sort((a, b) => b[1] - a[1]);
  if (cats.length) {
    lines.push("", "Pengeluaran per kategori:");
    for (const [cat, total] of cats) lines.push(`• ${cat}: ${rupiah(total)}`);
  } else lines.push("", "Belum ada pengeluaran pada periode ini.");
  return lines.join("\n");
}

function budgetText(txs, budgets) {
  const entries = Object.entries(budgets);
  if (!entries.length) return "Belum ada anggaran. Buat dengan /anggaran <kategori> <nominal>, contoh: /anggaran makan 600rb";
  const month = periodTxs(txs, "bulan");
  const lines = ["🎯 Anggaran Bulan Ini"];
  for (const [cat, limit] of entries) {
    const spent = month.filter((t) => t.type === "keluar" && t.category === cat).reduce((s, t) => s + t.amount, 0);
    const pct = limit ? Math.round((spent / limit) * 100) : 0;
    lines.push(`• ${cat}: ${rupiah(spent)} / ${rupiah(limit)} (${pct}%), sisa ${spent > limit ? "-" : ""}${rupiah(limit - spent)}`);
  }
  return lines.join("\n");
}

const HELP = [
  "Halo! Aku CatatDuit, pencatat keuangan pribadimu 💰",
  "",
  "Catat cukup dengan bahasa biasa:",
  "• keluar 20 ribu makan siang",
  "• makan 15000",
  "• masuk 500rb dari ibu",
  "• bayar kos 800.000",
  "• transport 10k bensin",
  "",
  "Perintah:",
  "/rekap — rekap bulan ini (bisa /rekap hari atau /rekap minggu)",
  "/terakhir — 10 transaksi terakhir",
  "/hapus <nomor> — hapus transaksi dari daftar /terakhir",
  "/saldo — saldo keseluruhan",
  "/anggaran <kategori> <nominal> — atur anggaran, contoh /anggaran makan 600rb",
  "/anggaran — lihat sisa anggaran",
  "/ekspor — unduh semua transaksi sebagai CSV (bisa dibuka di Excel)",
  "/reset — hapus semua data keuanganmu",
].join("\n");

module.exports = async (req, res) => {
  if (req.method === "GET") {
    return res.status(200).json({ ok: true, service: "catatduit", database: Boolean(REDIS_URL && REDIS_TOKEN) });
  }
  if (req.method !== "POST") return res.status(405).json({ ok: false });
  const secret = process.env.WEBHOOK_SECRET;
  if (secret && req.headers["x-telegram-bot-api-secret-token"] !== secret) {
    return res.status(401).json({ ok: false, error: "bad secret" });
  }
  const update = req.body || {};

  try {
    if (update.callback_query) {
      const cq = update.callback_query;
      const chatId = cq.message?.chat?.id;
      const userId = cq.from?.id;
      const ownerLock = (process.env.OWNER_TELEGRAM_ID || "").trim();
      if (ownerLock && String(userId) !== ownerLock) {
        await telegram("answerCallbackQuery", { callback_query_id: cq.id, text: "Bot ini pribadi." });
        return res.status(200).json({ ok: true });
      }
      await telegram("answerCallbackQuery", { callback_query_id: cq.id });
      if (String(cq.data).startsWith("batal:")) {
        const id = String(cq.data).slice(6);
        const txs = await loadTxs(userId);
        const found = txs.find((t) => t.id === id);
        if (found) {
          await saveTxs(userId, txs.filter((t) => t.id !== id));
          await sendMessage(chatId, `↩️ Dibatalkan: ${found.type} ${rupiah(found.amount)} (${found.note}).`);
        } else await sendMessage(chatId, "Transaksi itu sudah tidak ada.");
      } else if (cq.data === "reset:ya") {
        await saveTxs(userId, []);
        await saveBudgets(userId, {});
        await sendMessage(chatId, "Semua data keuanganmu sudah dihapus.");
      } else if (cq.data === "reset:tidak") {
        await sendMessage(chatId, "Reset dibatalkan. Datamu aman.");
      }
      return res.status(200).json({ ok: true });
    }

    const message = update.message;
    if (!message?.chat || !message.from) return res.status(200).json({ ok: true, ignored: true });
    const chatId = message.chat.id;
    const userId = message.from.id;
    let text = String(message.text || "").trim().replace(/^(\/[a-z_]+)@[A-Za-z0-9_]+/i, "$1");
    if (text === "/id") {
      await sendMessage(chatId, `ID Telegram kamu: ${userId}`);
      return res.status(200).json({ ok: true });
    }
    const ownerLock = (process.env.OWNER_TELEGRAM_ID || "").trim();
    if (ownerLock && String(userId) !== ownerLock) {
      await sendMessage(chatId, "Maaf, bot ini pribadi dan hanya untuk pemiliknya.");
      return res.status(200).json({ ok: true });
    }
    await recordUser(message.from);

    const menuMap = {
      "📊 Rekap Bulan Ini": "/rekap", "📅 Hari Ini": "/rekap hari",
      "🧾 Transaksi Terakhir": "/terakhir", "🎯 Anggaran": "/anggaran", "📥 Ekspor CSV": "/ekspor",
    };
    if (menuMap[text]) text = menuMap[text];

    if (text === "/start" || text === "/help" || text === "/menu") {
      await sendMessage(chatId, HELP, MENU);
      return res.status(200).json({ ok: true });
    }

    const txs = await loadTxs(userId);

    if (text.startsWith("/rekap")) {
      const arg = text.split(/\s+/)[1];
      const period = ["hari", "minggu", "bulan"].includes(arg) ? arg : "bulan";
      await sendMessage(chatId, recapText(txs, period), MENU);
      return res.status(200).json({ ok: true });
    }
    if (text === "/terakhir") {
      const last = txs.slice(-10).reverse();
      if (!last.length) await sendMessage(chatId, "Belum ada transaksi. Coba catat: keluar 20 ribu makan siang");
      else {
        const lines = ["🧾 10 Transaksi Terakhir"];
        last.forEach((t, i) => lines.push(`${i + 1}. ${t.type === "masuk" ? "➕" : "➖"} ${rupiah(t.amount)} • ${t.category} • ${t.note} • ${dateKey(t.ts)}`));
        lines.push("", "Hapus dengan /hapus <nomor>");
        await sendMessage(chatId, lines.join("\n"));
      }
      return res.status(200).json({ ok: true });
    }
    if (text.startsWith("/hapus")) {
      const num = parseInt(text.split(/\s+/)[1], 10);
      const last = txs.slice(-10).reverse();
      const target = last[num - 1];
      if (!target) await sendMessage(chatId, "Nomornya tidak ada. Lihat daftar dengan /terakhir dulu.");
      else {
        await saveTxs(userId, txs.filter((t) => t.id !== target.id));
        await sendMessage(chatId, `🗑️ Dihapus: ${target.type} ${rupiah(target.amount)} (${target.note}).`);
      }
      return res.status(200).json({ ok: true });
    }
    if (text === "/saldo") {
      const masuk = txs.filter((t) => t.type === "masuk").reduce((s, t) => s + t.amount, 0);
      const keluar = txs.filter((t) => t.type === "keluar").reduce((s, t) => s + t.amount, 0);
      await sendMessage(chatId, `💰 Saldo keseluruhan: ${masuk - keluar < 0 ? "-" : ""}${rupiah(masuk - keluar)}\nTotal masuk ${rupiah(masuk)}, total keluar ${rupiah(keluar)}.`);
      return res.status(200).json({ ok: true });
    }
    if (text.startsWith("/anggaran")) {
      const parts = text.split(/\s+/).slice(1);
      const budgets = await loadBudgets(userId);
      if (parts.length >= 2) {
        const amount = parseAmount(parts.slice(1).join(" "));
        const category = parts[0].toLowerCase();
        if (!amount) await sendMessage(chatId, "Nominalnya tidak terbaca. Contoh: /anggaran makan 600rb");
        else {
          budgets[category] = amount.value;
          await saveBudgets(userId, budgets);
          await sendMessage(chatId, `🎯 Anggaran ${category} diatur ${rupiah(amount.value)} per bulan.\n\n${budgetText(txs, budgets)}`);
        }
      } else await sendMessage(chatId, budgetText(txs, budgets));
      return res.status(200).json({ ok: true });
    }
    if (text === "/ekspor") {
      if (!txs.length) { await sendMessage(chatId, "Belum ada transaksi untuk diekspor."); return res.status(200).json({ ok: true }); }
      const esc = (v) => `"${String(v).replace(/"/g, '""')}"`;
      const rows = [["tanggal", "jenis", "nominal", "kategori", "catatan"].join(",")];
      for (const t of txs) rows.push([dateKey(t.ts), t.type, t.amount, esc(t.category), esc(t.note)].join(","));
      await sendDocument(chatId, Buffer.from(rows.join("\n"), "utf8"), "catatduit.csv", "Ini ekspor transaksimu (CSV, bisa dibuka di Excel).");
      return res.status(200).json({ ok: true });
    }
    if (text === "/reset") {
      await sendMessage(chatId, "Yakin hapus SEMUA transaksi dan anggaranmu? Tidak bisa dikembalikan.", {
        inline_keyboard: [[{ text: "Ya, hapus semua", callback_data: "reset:ya" }, { text: "Tidak", callback_data: "reset:tidak" }]],
      });
      return res.status(200).json({ ok: true });
    }
    if (text === "/pengguna") {
      const owner = (process.env.OWNER_TELEGRAM_ID || "").trim();
      if (!owner || String(userId) !== owner) await sendMessage(chatId, "Perintah ini khusus pemilik bot.");
      else {
        const users = await getJSON("catatduit:users", {});
        const list = Object.values(users);
        await sendMessage(chatId, `Pengguna tercatat: ${list.length}\n` + list.slice(-20).map((u) => `• ${u.name || "-"}${u.username ? " @" + u.username : ""} (${u.id})`).join("\n"));
      }
      return res.status(200).json({ ok: true });
    }
    if (text.startsWith("/")) {
      await sendMessage(chatId, "Perintah tidak dikenal. Ketik /help untuk melihat caranya.");
      return res.status(200).json({ ok: true });
    }

    let parsed = parseLocal(text);
    if ((!parsed || parsed.category === "lain-lain") && process.env.GROQ_API_KEY) {
      parsed = (await parseWithAI(text)) || parsed;
    }
    if (!parsed) {
      await sendMessage(chatId, "Aku belum paham. Contoh catat: keluar 20 ribu makan siang, atau masuk 500rb dari ibu. Ketik /help untuk bantuan.");
      return res.status(200).json({ ok: true });
    }
    const tx = { id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`, ts: Date.now(), ...parsed };
    txs.push(tx);
    await saveTxs(userId, txs);

    let reply = `${tx.type === "masuk" ? "➕" : "➖"} Tercatat: ${tx.type} ${rupiah(tx.amount)} • ${tx.category} • ${tx.note}`;
    if (tx.type === "keluar") {
      const budgets = await loadBudgets(userId);
      const limit = budgets[tx.category];
      if (limit) {
        const spent = periodTxs(txs, "bulan").filter((t) => t.type === "keluar" && t.category === tx.category).reduce((s, t) => s + t.amount, 0);
        const pct = Math.round((spent / limit) * 100);
        if (pct >= 100) reply += `\n🚨 Anggaran ${tx.category} sudah terlampaui: ${rupiah(spent)} dari ${rupiah(limit)} (${pct}%).`;
        else if (pct >= 80) reply += `\n⚠️ Anggaran ${tx.category} sudah ${pct}%: ${rupiah(spent)} dari ${rupiah(limit)}. Hati-hati ya.`;
      }
    }
    await sendMessage(chatId, reply, {
      inline_keyboard: [[{ text: "↩️ Batalkan", callback_data: `batal:${tx.id}` }]],
    });
    return res.status(200).json({ ok: true });
  } catch (err) {
    console.error(err);
    return res.status(200).json({ ok: true, error: "handled" });
  }
};
