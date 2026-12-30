import React, { useEffect, useState } from 'react';
import {
  CheckCircle2,
  ExternalLink,
  Loader2,
  Mail,
  MessageCircle,
  Send,
  Smartphone,
  X,
} from 'lucide-react';
import {
  ExternalAlarmSettings,
  buildWhatsAppShareUrl,
  sendFreeNtfyPush,
  sendGmailAlertEmail,
} from '../services/gmailAlerts';
import {
  FIREBASE_AUTH_SETTINGS_URL,
  getGoogleUserEmail,
  googleSignIn,
  hasCurrentGoogleScopes,
  isUnauthorizedDomainMessage,
} from '../services/googleAuth';

interface ExternalAlarmModalProps {
  open: boolean;
  settings: ExternalAlarmSettings;
  onClose: () => void;
  onSave: (next: ExternalAlarmSettings) => void;
  onToast?: (msg: string) => void;
}

export const ExternalAlarmModal: React.FC<ExternalAlarmModalProps> = ({
  open,
  settings,
  onClose,
  onSave,
  onToast,
}) => {
  const [draft, setDraft] = useState<ExternalAlarmSettings>(settings);
  const [googleConnected, setGoogleConnected] = useState<boolean>(() => hasCurrentGoogleScopes());
  const [signedInEmail, setSignedInEmail] = useState<string | null>(null);
  const [connecting, setConnecting] = useState(false);
  const [sendingEmail, setSendingEmail] = useState(false);
  const [sendingPush, setSendingPush] = useState(false);
  const [confirmTestEmail, setConfirmTestEmail] = useState(false);
  const [notice, setNotice] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  useEffect(() => {
    if (!open) return;
    setDraft(settings);
    setConfirmTestEmail(false);
    setNotice(null);
    setGoogleConnected(hasCurrentGoogleScopes());
    getGoogleUserEmail().then((em) => {
      if (!em) return;
      setSignedInEmail(em);
      setDraft((prev) => (prev.recipientEmail ? prev : { ...prev, recipientEmail: em }));
    });
  }, [open, settings]);

  if (!open) return null;

  const handleGoogleConnect = async () => {
    setConnecting(true);
    setNotice(null);
    try {
      const res = await googleSignIn();
      setGoogleConnected(true);
      const em = res.user.email || '';
      setSignedInEmail(em || null);
      if (em) {
        setDraft((prev) => ({
          ...prev,
          emailEnabled: true,
          recipientEmail: prev.recipientEmail || em,
        }));
      }
      setNotice({ kind: 'ok', text: `Connected Gmail${em ? ` (${em})` : ''}. Ready to send free email alarms.` });
    } catch (err) {
      setNotice({
        kind: 'err',
        text: err instanceof Error ? err.message : 'Google sign-in was cancelled or blocked.',
      });
    } finally {
      setConnecting(false);
    }
  };

  const handleConfirmedSendTestEmail = async () => {
    setConfirmTestEmail(false);
    setSendingEmail(true);
    setNotice(null);
    try {
      const res = await sendGmailAlertEmail({
        to: draft.recipientEmail,
        subject: '[Test Alarm] Early Breakout / Breakdown Alerts Ready',
        bodyText: [
          'Your free Gmail alarm connection is active.',
          '',
          'When an Early Breakout or Breakdown IGNITING alarm triggers, you will receive an email here (max once every 15 minutes per symbol & direction).',
          `Timestamp: ${new Date().toLocaleString()}`,
        ].join('\n'),
        bypassCooldown: true,
      });
      if (res.ok) {
        setNotice({ kind: 'ok', text: `Test email sent to ${draft.recipientEmail}.` });
        onToast?.(`Test alarm email sent to ${draft.recipientEmail}`);
      } else {
        if (res.needsReauth) setGoogleConnected(false);
        setNotice({ kind: 'err', text: res.error });
      }
    } finally {
      setSendingEmail(false);
    }
  };

  const handleSendTestPush = async () => {
    setSendingPush(true);
    setNotice(null);
    try {
      const res = await sendFreeNtfyPush({
        topic: draft.ntfyTopic,
        title: 'Test Early Breakout Alarm',
        message: 'Free phone push alerts are connected! Subscribe to this same topic in the ntfy app.',
      });
      if (res.ok) {
        setNotice({ kind: 'ok', text: `Test push sent to ntfy topic "${draft.ntfyTopic}".` });
      } else {
        setNotice({ kind: 'err', text: res.error });
      }
    } finally {
      setSendingPush(false);
    }
  };

  const handleSave = () => {
    onSave(draft);
    onToast?.('External alarm settings saved.');
    onClose();
  };

  const testWaUrl = buildWhatsAppShareUrl(
    'Early Breakout Alarm test — WhatsApp 1-click alert sharing is active!',
    draft.whatsappPhone
  );

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-lg rounded-2xl border border-[var(--line)] bg-white dark:bg-slate-950 shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between px-4 py-3 border-b border-[var(--line)]">
          <div>
            <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100">
              Free Email &amp; WhatsApp Alarms
            </h2>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              100% free delivery via your Gmail account, optional ntfy phone push &amp; 1-click WhatsApp share.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-500 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-4 space-y-4 max-h-[75vh] overflow-y-auto text-xs">
          {notice && (
            <div
              className={`rounded-lg border px-3 py-2 text-[11px] space-y-1.5 ${
                notice.kind === 'ok'
                  ? 'border-emerald-500/35 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                  : 'border-rose-500/35 bg-rose-500/10 text-rose-700 dark:text-rose-300'
              }`}
            >
              <div>{notice.text}</div>
              {notice.kind === 'err' && isUnauthorizedDomainMessage(notice.text) && (
                <a
                  href={FIREBASE_AUTH_SETTINGS_URL}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 font-semibold underline hover:opacity-80"
                >
                  Open Firebase Auth Settings (Authorized domains)
                  <ExternalLink className="w-3 h-3" />
                </a>
              )}
            </div>
          )}

          {/* Section 1: Free Gmail Email Alarms */}
          <div className="rounded-xl border border-[var(--line)] p-3 space-y-2.5 bg-slate-50/60 dark:bg-slate-900/40">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 font-bold text-slate-800 dark:text-slate-100">
                <Mail className="w-4 h-4 text-blue-600 dark:text-blue-400" />
                <span>Gmail Email Alarms (Free)</span>
              </div>
              {googleConnected ? (
                <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-emerald-600 dark:text-emerald-400">
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  Connected{signedInEmail ? ` · ${signedInEmail}` : ''}
                </span>
              ) : (
                <span className="text-[10px] font-medium text-amber-600 dark:text-amber-400">
                  Not connected
                </span>
              )}
            </div>

            {!googleConnected && (
              <button
                type="button"
                onClick={handleGoogleConnect}
                disabled={connecting}
                className="w-full inline-flex items-center justify-center gap-2.5 px-4 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-800 dark:text-slate-100 font-semibold text-xs cursor-pointer transition-colors"
              >
                {connecting ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <svg className="w-4 h-4" viewBox="0 0 48 48" aria-hidden="true">
                    <path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z" />
                    <path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z" />
                    <path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z" />
                    <path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z" />
                  </svg>
                )}
                <span>Sign in with Google to enable Gmail Alarms</span>
              </button>
            )}

            <div className="space-y-2">
              <label className="block space-y-1">
                <span className="text-[11px] font-medium text-slate-600 dark:text-slate-300">
                  Recipient Email
                </span>
                <input
                  type="email"
                  value={draft.recipientEmail}
                  onChange={(e) => setDraft((p) => ({ ...p, recipientEmail: e.target.value }))}
                  placeholder="you@gmail.com"
                  className="w-full px-2.5 py-1.5 rounded-lg border border-[var(--line)] bg-white dark:bg-slate-950 font-mono text-xs text-slate-900 dark:text-slate-100"
                />
              </label>

              <label className="flex items-center gap-2 cursor-pointer text-[11px] text-slate-700 dark:text-slate-300">
                <input
                  type="checkbox"
                  checked={draft.emailEnabled}
                  onChange={(e) => setDraft((p) => ({ ...p, emailEnabled: e.target.checked }))}
                  className="rounded border-slate-300 text-blue-600"
                />
                <span>Enable Gmail email alarms</span>
              </label>

              <label className="flex items-center gap-2 cursor-pointer text-[11px] text-slate-700 dark:text-slate-300">
                <input
                  type="checkbox"
                  checked={draft.autoEmailOnIgnition}
                  disabled={!draft.emailEnabled}
                  onChange={(e) => setDraft((p) => ({ ...p, autoEmailOnIgnition: e.target.checked }))}
                  className="rounded border-slate-300 text-blue-600 disabled:opacity-50"
                />
                <span>Auto-send email when a breakout/breakdown IGNITES (15 min cooldown/coin)</span>
              </label>

              <div className="flex items-center gap-2 pt-0.5">
                {googleConnected && (
                  <button
                    type="button"
                    disabled={sendingEmail || !draft.recipientEmail.trim()}
                    onClick={() => setConfirmTestEmail(true)}
                    className="px-2.5 py-1.5 rounded-lg border border-blue-500/35 bg-blue-500/10 text-blue-700 dark:text-blue-300 font-semibold text-[11px] cursor-pointer disabled:opacity-50 inline-flex items-center gap-1"
                  >
                    {sendingEmail ? <Loader2 className="w-3 h-3 animate-spin" /> : <Send className="w-3 h-3" />}
                    <span>Send Test Email</span>
                  </button>
                )}
                {googleConnected && (
                  <button
                    type="button"
                    onClick={handleGoogleConnect}
                    className="px-2 py-1.5 rounded-lg border border-[var(--line)] text-slate-500 hover:text-slate-800 dark:hover:text-slate-200 text-[11px] cursor-pointer"
                  >
                    Reconnect Google
                  </button>
                )}
              </div>
            </div>
          </div>

          {/* Inline Explicit Confirmation Dialog for Sending Email */}
          {confirmTestEmail && (
            <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 p-3 space-y-2">
              <div className="text-[11.5px] font-bold text-amber-800 dark:text-amber-200">
                Confirm sending email via Gmail?
              </div>
              <p className="text-[11px] text-amber-800/90 dark:text-amber-200/90">
                This will send a test breakout alarm email from your connected Google account to{' '}
                <strong className="font-mono">{draft.recipientEmail}</strong>.
              </p>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={handleConfirmedSendTestEmail}
                  className="px-3 py-1 rounded-md bg-blue-600 hover:bg-blue-700 text-white font-semibold text-[11px] cursor-pointer"
                >
                  Confirm &amp; Send
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmTestEmail(false)}
                  className="px-3 py-1 rounded-md border border-[var(--line)] text-slate-600 dark:text-slate-300 font-medium text-[11px] cursor-pointer"
                >
                  Cancel
                </button>
              </div>
            </div>
          )}

          {/* Section 2: Free Instant Mobile Push (ntfy.sh) */}
          <div className="rounded-xl border border-[var(--line)] p-3 space-y-2 bg-slate-50/60 dark:bg-slate-900/40">
            <div className="flex items-center gap-2 font-bold text-slate-800 dark:text-slate-100">
              <Smartphone className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
              <span>Instant Free Phone Push (ntfy.sh — No Account)</span>
            </div>
            <p className="text-[10.5px] text-slate-500 dark:text-slate-400">
              Install the free <strong>ntfy</strong> app on Android/iOS and subscribe to a private topic name below to get instant phone alarms without any API key or cost.
            </p>
            <div className="flex items-center gap-2">
              <input
                type="text"
                value={draft.ntfyTopic}
                onChange={(e) => setDraft((p) => ({ ...p, ntfyTopic: e.target.value.replace(/[^a-zA-Z0-9_-]/g, '') }))}
                placeholder="e.g. my-trade-alerts-8472"
                className="flex-1 px-2.5 py-1.5 rounded-lg border border-[var(--line)] bg-white dark:bg-slate-950 font-mono text-xs text-slate-900 dark:text-slate-100"
              />
              <button
                type="button"
                disabled={sendingPush || draft.ntfyTopic.length < 4}
                onClick={handleSendTestPush}
                className="px-2.5 py-1.5 rounded-lg border border-emerald-500/35 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 font-semibold text-[11px] cursor-pointer disabled:opacity-50 inline-flex items-center gap-1"
              >
                {sendingPush ? <Loader2 className="w-3 h-3 animate-spin" /> : <Send className="w-3 h-3" />}
                <span>Test Push</span>
              </button>
            </div>
          </div>

          {/* Section 3: Free WhatsApp 1-Click Share */}
          <div className="rounded-xl border border-[var(--line)] p-3 space-y-2 bg-slate-50/60 dark:bg-slate-900/40">
            <div className="flex items-center gap-2 font-bold text-slate-800 dark:text-slate-100">
              <MessageCircle className="w-4 h-4 text-green-600 dark:text-green-400" />
              <span>WhatsApp 1-Click Alert Share (Free)</span>
            </div>
            <p className="text-[10.5px] text-slate-500 dark:text-slate-400">
              Automated WhatsApp bots require a verified Business account, so this saves your number (with country code) for free one-click WhatsApp alert sharing on every signal card.
            </p>
            <div className="flex items-center gap-2">
              <input
                type="text"
                value={draft.whatsappPhone}
                onChange={(e) => setDraft((p) => ({ ...p, whatsappPhone: e.target.value.replace(/[^\d]/g, '') }))}
                placeholder="Country code + number (e.g. 919876543210)"
                className="flex-1 px-2.5 py-1.5 rounded-lg border border-[var(--line)] bg-white dark:bg-slate-950 font-mono text-xs text-slate-900 dark:text-slate-100"
              />
              <a
                href={testWaUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="px-2.5 py-1.5 rounded-lg border border-green-500/35 bg-green-500/10 text-green-700 dark:text-green-300 font-semibold text-[11px] inline-flex items-center gap-1"
              >
                <MessageCircle className="w-3 h-3" />
                <span>Test WA</span>
              </a>
            </div>
          </div>
        </div>

        {/* Footer */}
        <div className="flex items-center justify-end gap-2 px-4 py-3 border-t border-[var(--line)] bg-slate-50/70 dark:bg-slate-900/60">
          <button
            type="button"
            onClick={onClose}
            className="px-3 py-1.5 rounded-lg border border-[var(--line)] text-xs font-medium text-slate-600 dark:text-slate-300 cursor-pointer"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={handleSave}
            className="px-3.5 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold cursor-pointer"
          >
            Save Alarm Settings
          </button>
        </div>
      </div>
    </div>
  );
};
