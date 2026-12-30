import { readStorageJson, writeStorageJson } from '../utils/format';
import { getGoogleAccessToken } from './googleAuth';

export interface ExternalAlarmSettings {
  emailEnabled: boolean;
  autoEmailOnIgnition: boolean;
  recipientEmail: string;
  ntfyTopic: string;
  whatsappPhone: string;
}

const SETTINGS_KEY = 'trackerdesk-external-alarm-v1';
const EMAIL_COOLDOWN_MS = 15 * 60 * 1000; // 15 min per symbol+direction to avoid inbox spam
const emailCooldowns = new Map<string, number>();

export const DEFAULT_EXTERNAL_ALARM_SETTINGS: ExternalAlarmSettings = {
  emailEnabled: false,
  autoEmailOnIgnition: false,
  recipientEmail: '',
  ntfyTopic: '',
  whatsappPhone: '',
};

export function loadExternalAlarmSettings(): ExternalAlarmSettings {
  const saved = readStorageJson<Partial<ExternalAlarmSettings>>(SETTINGS_KEY, {});
  return {
    emailEnabled: Boolean(saved.emailEnabled),
    autoEmailOnIgnition: Boolean(saved.autoEmailOnIgnition),
    recipientEmail: typeof saved.recipientEmail === 'string' ? saved.recipientEmail.trim() : '',
    ntfyTopic: typeof saved.ntfyTopic === 'string' ? saved.ntfyTopic.trim() : '',
    whatsappPhone: typeof saved.whatsappPhone === 'string' ? saved.whatsappPhone.replace(/[^\d]/g, '') : '',
  };
}

export function saveExternalAlarmSettings(settings: ExternalAlarmSettings): void {
  writeStorageJson(SETTINGS_KEY, {
    ...settings,
    recipientEmail: settings.recipientEmail.trim(),
    ntfyTopic: settings.ntfyTopic.trim().replace(/[^a-zA-Z0-9_-]/g, ''),
    whatsappPhone: settings.whatsappPhone.replace(/[^\d]/g, ''),
  });
}

function base64UrlEncodeUtf8(input: string): string {
  const bytes = new TextEncoder().encode(input);
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function isValidEmail(email: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim());
}

export async function sendGmailAlertEmail(params: {
  to: string;
  subject: string;
  bodyText: string;
  dedupeKey?: string;
  bypassCooldown?: boolean;
}): Promise<{ ok: true; id?: string } | { ok: false; error: string; needsReauth?: boolean }> {
  const to = params.to.trim();
  if (!isValidEmail(to)) {
    return { ok: false, error: 'Please enter a valid recipient email address.' };
  }

  if (!params.bypassCooldown && params.dedupeKey) {
    const lastAt = emailCooldowns.get(params.dedupeKey) ?? 0;
    if (Date.now() - lastAt < EMAIL_COOLDOWN_MS) {
      return { ok: false, error: 'Skipped due to 15-minute email cooldown.' };
    }
  }

  const token = getGoogleAccessToken();
  if (!token) {
    return {
      ok: false,
      error: 'Connect your Google account with Gmail permission first.',
      needsReauth: true,
    };
  }

  const cleanSubject = params.subject.replace(/[\r\n]+/g, ' ').trim();
  const mime = [
    `To: ${to}`,
    `Subject: ${cleanSubject}`,
    'MIME-Version: 1.0',
    'Content-Type: text/plain; charset=UTF-8',
    'Content-Transfer-Encoding: 8bit',
    '',
    params.bodyText,
  ].join('\r\n');

  try {
    const res = await fetch('https://gmail.googleapis.com/gmail/v1/users/me/messages/send', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        raw: base64UrlEncodeUtf8(mime),
      }),
    });

    if (res.status === 401 || res.status === 403) {
      return {
        ok: false,
        error: 'Gmail permission expired or not granted. Reconnect Google and allow Gmail send access.',
        needsReauth: true,
      };
    }

    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      return {
        ok: false,
        error: errText ? `Gmail API error (${res.status}): ${errText.slice(0, 160)}` : `Gmail API error (${res.status}).`,
      };
    }

    const data = await res.json().catch(() => ({}));
    if (params.dedupeKey) {
      emailCooldowns.set(params.dedupeKey, Date.now());
    }
    return { ok: true, id: data?.id };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Network error sending email via Gmail.',
    };
  }
}

/**
 * Sends a 100% free mobile push notification via ntfy.sh (no account or API key needed).
 * User subscribes to the same topic name inside the free ntfy app on Android/iOS.
 */
export async function sendFreeNtfyPush(params: {
  topic: string;
  title: string;
  message: string;
  urgent?: boolean;
}): Promise<{ ok: true } | { ok: false; error: string }> {
  const cleanTopic = params.topic.trim().replace(/[^a-zA-Z0-9_-]/g, '');
  if (cleanTopic.length < 4) {
    return { ok: false, error: 'Topic must be at least 4 letters/numbers (e.g. my-btc-alarms-92).' };
  }
  try {
    const res = await fetch(`https://ntfy.sh/${encodeURIComponent(cleanTopic)}`, {
      method: 'POST',
      headers: {
        Title: params.title.replace(/[\r\n]+/g, ' ').slice(0, 80),
        Priority: params.urgent ? 'high' : 'default',
        Tags: params.urgent ? 'rotating_light,chart_with_upwards_trend' : 'bell',
      },
      body: params.message,
    });
    if (!res.ok) {
      return { ok: false, error: `ntfy push failed (HTTP ${res.status}).` };
    }
    return { ok: true };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Unable to reach ntfy.sh.',
    };
  }
}

/** Builds a 100% free WhatsApp share link (opens WhatsApp with pre-filled alert message). */
export function buildWhatsAppShareUrl(message: string, phone?: string): string {
  const digits = (phone || '').replace(/[^\d]/g, '');
  const encoded = encodeURIComponent(message);
  return digits.length >= 8
    ? `https://wa.me/${digits}?text=${encoded}`
    : `https://wa.me/?text=${encoded}`;
}
