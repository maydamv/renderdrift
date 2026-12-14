/**
 * notifiers/telegram.js
 * Telegram Bot API adapter. Sends lifecycle notifications for every run
 * (queued / started / completed / regression / cancelled / failed). For
 * the 'regression' event, the worst diff image is attached as a photo
 * with the summary as its caption; all other events are text messages.
 *
 * Every message carries an inline "Open review" button that deep-links
 * into the review UI.
 */

import fs from 'fs';
import path from 'path';
import {
  buildMessage,
  truncate,
  CAPTION_MAX,
  MESSAGE_MAX,
} from './format.js';

const TELEGRAM_API = 'https://api.telegram.org';

export function createTelegramNotifier() {
  const botToken = process.env.TELEGRAM_BOT_TOKEN;
  const chatId = process.env.TELEGRAM_CHAT_ID;

  if (!botToken) throw new Error('TELEGRAM_BOT_TOKEN is required for the telegram notifier');
  if (!chatId) throw new Error('TELEGRAM_CHAT_ID is required for the telegram notifier');

  return {
    kind: 'telegram',

    async sendRunEvent(event) {
      const { type, runUrl } = event;
      const replyMarkup = {
        inline_keyboard: [[{ text: 'Open review', url: runUrl }]],
      };

      if (type === 'regression') {
        return sendRegressionPhoto(botToken, chatId, event, replyMarkup);
      }

      const text = buildMessage(event);
      const res = await fetch(`${TELEGRAM_API}/bot${botToken}/sendMessage`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          chat_id: chatId,
          text: truncate(text, MESSAGE_MAX),
          parse_mode: 'Markdown',
          reply_markup: replyMarkup,
          disable_web_page_preview: true,
        }),
      });
      if (!res.ok) {
        const body = await res.text();
        throw new Error(`Telegram sendMessage failed: ${res.status} ${body}`);
      }
    },
  };
}

async function sendRegressionPhoto(botToken, chatId, event, replyMarkup) {
  const caption = truncate(buildMessage(event), CAPTION_MAX);
  const photoPath = event.worstPage?.diffImagePath;
  const hasPhoto = photoPath && fs.existsSync(photoPath);

  if (!hasPhoto) {
    const res = await fetch(`${TELEGRAM_API}/bot${botToken}/sendMessage`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        chat_id: chatId,
        text: caption,
        parse_mode: 'Markdown',
        reply_markup: replyMarkup,
        disable_web_page_preview: true,
      }),
    });
    if (!res.ok) {
      const body = await res.text();
      throw new Error(`Telegram sendMessage failed: ${res.status} ${body}`);
    }
    return;
  }

  const form = new FormData();
  form.append('chat_id', chatId);
  form.append('caption', caption);
  form.append('parse_mode', 'Markdown');
  form.append('reply_markup', JSON.stringify(replyMarkup));
  form.append(
    'photo',
    new Blob([fs.readFileSync(photoPath)], { type: 'image/png' }),
    path.basename(photoPath) || 'diff.png',
  );

  const res = await fetch(`${TELEGRAM_API}/bot${botToken}/sendPhoto`, {
    method: 'POST',
    body: form,
  });
  if (!res.ok) {
    const body = await res.text();
    throw new Error(`Telegram sendPhoto failed: ${res.status} ${body}`);
  }
}
