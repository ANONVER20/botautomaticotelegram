import TelegramBot from "node-telegram-bot-api";
import { ImapFlow } from "imapflow";
import { simpleParser } from "mailparser";

const BOT_TOKEN = process.env.TELEGRAM_BOT_TOKEN;
if (!BOT_TOKEN) {
  console.error("Falta la variable de entorno TELEGRAM_BOT_TOKEN");
  process.exit(1);
}

const bot = new TelegramBot(BOT_TOKEN, { polling: true });
const waitingForEmail = new Set();

const MAILBOXES = [
  {
    name: process.env.IMAP_NAME || "Buzón Principal",
    host: process.env.IMAP_HOST,
    port: Number(process.env.IMAP_PORT || 993),
    secure: process.env.IMAP_SECURE !== "false",
    auth: {
      user: process.env.IMAP_USER,
      pass: process.env.IMAP_PASS,
    },
  },
];

function extractCode(text = "") {
  const match = text.match(/\b(\d{4,8}|[A-Z0-9]{6})\b/);
  return match ? match[1] : null;
}

function detectService(from = "", subject = "") {
  const source = `${from} ${subject}`.toLowerCase();
  if (source.includes("spotify")) return "SPOTIFY";
  if (source.includes("netflix")) return "NETFLIX";
  if (source.includes("google") || source.includes("gmail")) return "GOOGLE";
  if (source.includes("microsoft") || source.includes("outlook") || source.includes("hotmail")) return "MICROSOFT";
  if (source.includes("disney")) return "DISNEY+";
  if (source.includes("prime") || source.includes("amazon")) return "AMAZON";
  return "SERVICIO";
}

async function searchCodeInImap(mailbox, targetEmail) {
  const client = new ImapFlow({
    host: mailbox.host,
    port: mailbox.port,
    secure: mailbox.secure,
    auth: mailbox.auth,
    logger: false,
  });

  await client.connect();
  const lock = await client.getMailboxLock("INBOX");

  try {
    const uids = await client.search({ since: new Date(Date.now() - 24 * 3600 * 1000) });
    for (const uid of uids.reverse().slice(0, 25)) {
      const msg = await client.fetchOne(uid, { source: true, internalDate: true });
      const parsed = await simpleParser(msg.source);
      const rawBody = `${parsed.text || ""} ${parsed.html || ""}`;
      const recipients = JSON.stringify(parsed.to || "").toLowerCase();
      const target = targetEmail.toLowerCase();

      if (recipients.includes(target) || rawBody.toLowerCase().includes(target)) {
        const code = extractCode(`${parsed.subject || ""} ${parsed.text || ""}`);
        if (code) {
          return {
            service: detectService(parsed.from?.text, parsed.subject),
            code,
            subject: parsed.subject || "(Sin asunto)",
            folder: mailbox.name,
            date: msg.internalDate || new Date(),
          };
        }
      }
    }
    return null;
  } finally {
    lock.release();
    await client.logout();
  }
}

bot.onText(/\/start|codigo|código/i, (msg) => {
  waitingForEmail.add(msg.chat.id);
  bot.sendMessage(
    msg.chat.id,
    "🔑 *Obtener Código de Verificación*\n\nEscribe el *correo* de la cuenta que necesita el código:",
    { parse_mode: "Markdown" }
  );
});

bot.on("message", async (msg) => {
  const chatId = msg.chat.id;
  const text = (msg.text || "").trim();
  if (!waitingForEmail.has(chatId) || text.startsWith("/")) return;

  waitingForEmail.delete(chatId);
  await bot.sendMessage(chatId, "⏳ Buscando código reciente...");

  for (const box of MAILBOXES) {
    if (!box.host || !box.auth.user || !box.auth.pass) continue;
    try {
      const found = await searchCodeInImap(box, text);
      if (found) {
        const minsAgo = Math.max(1, Math.round((Date.now() - new Date(found.date).getTime()) / 60000));
        return bot.sendMessage(
          chatId,
          [
            "✅ *Código encontrado:*",
            "────────────────────",
            `🔑 *Servicio:* ${found.service}`,
            `🔢 *Código:* \`${found.code}\``,
            `📩 *Asunto:* ${found.subject}`,
            `📥 *Bandeja:* ${found.folder}`,
            `🕒 *hace ${minsAgo} min*`,
          ].join("\n"),
          { parse_mode: "Markdown" }
        );
      }
    } catch (err) {
      console.error(box.name, err.message);
    }
  }

  bot.sendMessage(chatId, "❌ No se encontró un código reciente para ese correo.");
});

console.log("Bot de Telegram iniciado correctamente.");
