require('dotenv').config();
const TelegramBot = require('node-telegram-bot-api');
const Imap = require('imap');
const { simpleParser } = require('mailparser');

const token = process.env.TELEGRAM_BOT_TOKEN;
if (!token) {
  console.error('Falta TELEGRAM_BOT_TOKEN en las variables de entorno.');
  process.exit(1);
}

const bot = new TelegramBot(token, { polling: true });

function normalizeEmail(email) {
  const clean = (email || '').trim().toLowerCase();
  const [user, domain] = clean.split('@');
  if (!user || !domain) return clean;
  if (domain === 'gmail.com' || domain === 'googlemail.com') {
    return `${user.replace(/\./g, '')}@gmail.com`;
  }
  return `${user}@${domain}`;
}

function getAccountsFromEnv() {
  const accounts = [];
  const defaultHost = (process.env.IMAP_HOST || 'imap.gmail.com').trim();
  const defaultPort = Number(process.env.IMAP_PORT || 993);
  const defaultSecure = String(process.env.IMAP_SECURE || 'true') !== 'false';

  const addAccount = (label, user, pass) => {
    const cleanUser = (user || '').trim();
    const cleanPass = (pass || '').replace(/\s+/g, '');
    if (!cleanUser || !cleanPass) return;

    const isMicrosoft =
      cleanUser.toLowerCase().endsWith('@hotmail.com') ||
      cleanUser.toLowerCase().endsWith('@outlook.com') ||
      cleanUser.toLowerCase().endsWith('@live.com');

    accounts.push({
      label,
      user: cleanUser,
      normalizedUser: normalizeEmail(cleanUser),
      password: cleanPass,
      host: isMicrosoft ? 'outlook.office365.com' : defaultHost,
      port: defaultPort,
      tls: defaultSecure
    });
  };

  addAccount('IMAP_1', process.env.IMAP_USER, process.env.IMAP_PASS);

  for (let i = 2; i <= 50; i++) {
    addAccount(`IMAP_${i}`, process.env[`IMAP_USER_${i}`], process.env[`IMAP_PASS_${i}`]);
  }

  return accounts;
}

function fetchLatestCodeForAccount(account, queryFilter = '') {
  return new Promise((resolve, reject) => {
    const imap = new Imap({
      user: account.user,
      password: account.password,
      host: account.host,
      port: account.port,
      tls: account.tls,
      tlsOptions: { rejectUnauthorized: false },
      connTimeout: 15000,
      authTimeout: 15000
    });

    let finished = false;
    const done = (err, data) => {
      if (finished) return;
      finished = true;
      try { imap.end(); } catch (_) {}
      if (err) reject(err);
      else resolve(data);
    };

    imap.once('ready', () => {
      imap.openBox('INBOX', true, (err, box) => {
        if (err) return done(err);
        if (!box || box.messages.total === 0) {
          return done(null, { account: account.user, found: false });
        }

        const start = Math.max(1, box.messages.total - 9);
        const range = `${start}:${box.messages.total}`;
        const messages = [];

        const f = imap.seq.fetch(range, { bodies: '' });
        f.on('message', (msg) => {
          msg.on('body', (stream) => {
            simpleParser(stream)
              .then((parsed) => {
                const subject = parsed.subject || '';
                const from = parsed.from?.text || '';
                const text = parsed.text || '';
                const combined = `${subject} ${from} ${text}`.toLowerCase();

                if (queryFilter && !combined.includes(queryFilter.toLowerCase())) {
                  return;
                }

                const codeMatch =
                  text.match(/\b\d{4,8}\b/) ||
                  subject.match(/\b\d{4,8}\b/);

                messages.push({
                  date: parsed.date ? new Date(parsed.date).getTime() : 0,
                  subject,
                  from,
                  code: codeMatch ? codeMatch[0] : null,
                  snippet: text.replace(/\s+/g, ' ').trim().slice(0, 240)
                });
              })
              .catch(() => {});
          });
        });

        f.once('error', (fetchErr) => done(fetchErr));
        f.once('end', () => {
          setTimeout(() => {
            messages.sort((a, b) => b.date - a.date);
            if (!messages.length) {
              return done(null, { account: account.user, found: false });
            }
            done(null, { account: account.user, found: true, latest: messages[0] });
          }, 400);
        });
      });
    });

    imap.once('error', (err) => done(err));
    imap.connect();
  });
}

const accounts = getAccountsFromEnv();
console.log(`Cuentas IMAP cargadas con contraseña: ${accounts.length}`);

bot.onText(/\/start/, (msg) => {
  const list = accounts.length
    ? accounts.map((a, idx) => `${idx + 1}. ${a.user} (${a.host})`).join('\n')
    : 'Ninguna cuenta tiene contraseña configurada todavía.';

  bot.sendMessage(
    msg.chat.id,
    `Bot listo.\n\nUsa:\n/codigo correo@gmail.com\n/codigo correo@gmail.com netflix\n\nCuentas activas (${accounts.length}):\n${list}`
  );
});

bot.onText(/\/codigo(?:\s+(.+))?/, async (msg, match) => {
  const rawArgs = (match?.[1] || '').trim();
  if (!rawArgs) {
    return bot.sendMessage(msg.chat.id, 'Ejemplo: /codigo manuel.mackay13@gmail.com netflix');
  }

  const parts = rawArgs.split(/\s+/);
  const targetNormalized = normalizeEmail(parts[0]);
  const filterWord = parts.slice(1).join(' ');

  const currentAccounts = getAccountsFromEnv();
  const matched = currentAccounts.filter((a) => a.normalizedUser === targetNormalized);

  if (!matched.length) {
    return bot.sendMessage(
      msg.chat.id,
      `No encontré ${parts[0]} con IMAP_PASS configurada en las variables de Railway.`
    );
  }

  const statusMsg = await bot.sendMessage(msg.chat.id, `Revisando ${matched[0].user}...`);

  try {
    const result = await fetchLatestCodeForAccount(matched[0], filterWord);
    if (!result.found) {
      return bot.editMessageText(
        `Sin correos coincidentes en ${result.account}.`,
        { chat_id: msg.chat.id, message_id: statusMsg.message_id }
      );
    }

    const { latest } = result;
    const reply =
      `Cuenta: ${result.account}\n` +
      `De: ${latest.from}\n` +
      `Asunto: ${latest.subject}\n` +
      `Código detectado: ${latest.code || 'No detectado'}\n` +
      `Extracto: ${latest.snippet}`;

    await bot.editMessageText(reply, {
      chat_id: msg.chat.id,
      message_id: statusMsg.message_id
    });
  } catch (err) {
    await bot.editMessageText(
      `Error conectando a ${matched[0].user}: ${err.message}`,
      { chat_id: msg.chat.id, message_id: statusMsg.message_id }
    );
  }
});
