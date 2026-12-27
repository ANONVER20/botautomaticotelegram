# Telegram OTP Bot

Bot de Telegram en Node.js para buscar códigos de verificación recientes en un buzón IMAP y mostrarlos por correo.

## Archivos incluidos
- `bot.js`: lógica principal del bot.
- `package.json`: dependencias y script `start`.
- `.gitignore`: evita subir `node_modules` y `.env`.
- `.env.example`: plantilla de variables de entorno.

## Despliegue en Railway
1. Sube estos archivos a tu repositorio de GitHub.
2. En Railway crea un servicio desde ese repositorio.
3. En **Variables** agrega:
   - `TELEGRAM_BOT_TOKEN`
   - `IMAP_NAME` (opcional)
   - `IMAP_HOST`
   - `IMAP_PORT` (`993`)
   - `IMAP_SECURE` (`true`)
   - `IMAP_USER`
   - `IMAP_PASS`
4. Railway ejecutará automáticamente `npm start` (`node bot.js`).
