/**
 * notifiers/slack.js
 * Slack Web API adapter. Mirrors the Telegram notifier's behaviour:
 * lifecycle text for queued/started/completed/cancelled/failed events,
 * and for 'regression' uploads the worst-diff image via files.uploadV2
 * with the summary as initial_comment. An "Open review" link is
 * appended to every message.
 *
 * Env vars:
 *   SLACK_BOT_TOKEN   xoxb-... bot token (scopes: chat:write, files:write)
 *   SLACK_CHANNEL_ID  Channel the bot has been invited to
 */

import fs from 'fs';
import path from 'path';
import {
  buildMessage,
  truncate,
  CAPTION_MAX,
  MESSAGE_MAX,
} from './format.js';

const SLACK_API = 'https://slack.com/api';

export function createSlackNotifier() {
  const botToken = process.env.SLACK_BOT_TOKEN;
  const channelId = process.env.SLACK_CHANNEL_ID;

  if (!botToken) throw new Error('SLACK_BOT_TOKEN is required for the slack notifier');
  if (!channelId) throw new Error('SLACK_CHANNEL_ID is required for the slack notifier');

  return {
    kind: 'slack',

    async sendRunEvent(event) {
      const { type, runUrl } = event;
      const summary = buildMessage(event);
      const reviewLink = runUrl ? `\n\n<${runUrl}|Open review>` : '';

      if (type === 'regression') {
        const caption = truncate(summary + reviewLink, CAPTION_MAX);
        return sendRegressionImage(botToken, channelId, event, caption);
      }

      const text = truncate(summary + reviewLink, MESSAGE_MAX);
      return postMessage(botToken, channelId, text);
    },
  };
}

async function postMessage(botToken, channel, text) {
  const res = await fetch(`${SLACK_API}/chat.postMessage`, {
    method: 'POST',
    headers: {
      authorization: `Bearer ${botToken}`,
      'content-type': 'application/json; charset=utf-8',
    },
    body: JSON.stringify({
      channel,
      text,
      mrkdwn: true,
      unfurl_links: false,
      unfurl_media: false,
    }),
  });
  const json = await safeJson(res);
  if (!res.ok || !json.ok) {
    throw new Error(`Slack chat.postMessage failed: ${res.status} ${json.error || JSON.stringify(json)}`);
  }
}

async function sendRegressionImage(botToken, channel, event, caption) {
  const photoPath = event.worstPage?.diffImagePath;
  const hasPhoto = photoPath && fs.existsSync(photoPath);

  if (!hasPhoto) {
    return postMessage(botToken, channel, caption);
  }

  const filename = path.basename(photoPath) || 'diff.png';
  const bytes = fs.readFileSync(photoPath);

  const urlRes = await fetch(
    `${SLACK_API}/files.getUploadURLExternal?filename=${encodeURIComponent(filename)}&length=${bytes.length}`,
    { method: 'GET', headers: { authorization: `Bearer ${botToken}` } },
  );
  const urlJson = await safeJson(urlRes);
  if (!urlRes.ok || !urlJson.ok) {
    throw new Error(`Slack files.getUploadURLExternal failed: ${urlRes.status} ${urlJson.error || ''}`);
  }

  const form = new FormData();
  form.append('file', new Blob([bytes], { type: 'image/png' }), filename);
  const uploadRes = await fetch(urlJson.upload_url, { method: 'POST', body: form });
  if (!uploadRes.ok) {
    const body = await uploadRes.text().catch(() => '');
    throw new Error(`Slack file upload failed: ${uploadRes.status} ${body}`);
  }

  const completeRes = await fetch(`${SLACK_API}/files.completeUploadExternal`, {
    method: 'POST',
    headers: {
      authorization: `Bearer ${botToken}`,
      'content-type': 'application/json; charset=utf-8',
    },
    body: JSON.stringify({
      files: [{ id: urlJson.file_id, title: filename }],
      channel_id: channel,
      initial_comment: caption,
    }),
  });
  const completeJson = await safeJson(completeRes);
  if (!completeRes.ok || !completeJson.ok) {
    throw new Error(`Slack files.completeUploadExternal failed: ${completeRes.status} ${completeJson.error || ''}`);
  }
}

async function safeJson(res) {
  try { return await res.json(); } catch { return {}; }
}
