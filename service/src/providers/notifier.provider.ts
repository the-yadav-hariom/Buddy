import crypto from 'node:crypto';
import type { AppConfig } from '../config/env.ts';

export type NotificationChannel = 'whatsapp' | 'email' | 'sms';

export interface NotificationRequest {
  recipientName: string;
  phone: string;
  email: string;
  template: string;
  message: string;
  tokenCode?: string;
  room?: string;
}

export interface NotificationResult {
  channel: NotificationChannel;
  status: 'sent' | 'delivered' | 'failed';
  providerMessageId: string;
  error?: string;
}

export interface Notifier {
  readonly channel: NotificationChannel;
  send(req: NotificationRequest): Promise<NotificationResult>;
}

export function renderTemplate(
  templateKey: 'come_in' | 'please_wait' | 'token_only' | string,
  vars: { name: string; room?: string; token?: string; customMessage?: string }
): string {
  if (vars.customMessage && vars.customMessage.trim().length > 0) {
    return vars.customMessage.trim();
  }
  const room = vars.room ?? 'Interview Suite B';
  const token = vars.token ?? '#TK-0000';
  if (templateKey === 'come_in') {
    return `Hello ${vars.name}, your interviewer is ready. Please proceed to ${room}. Present pass token ${token} at the turnstile.`;
  }
  if (templateKey === 'please_wait') {
    return `Hello ${vars.name}, thank you for checking in. Your panel is concluding a prior session; please wait ~10 minutes in the lobby. Token: ${token}.`;
  }
  if (templateKey === 'token_only') {
    return `BUDDY Access Pass ${token} issued for ${vars.name}. Valid for 2 hours at ${room} turnstile.`;
  }
  return `Hello ${vars.name}, update from BUDDY Recruitment (${token}): ${templateKey}`;
}

export class WhatsAppBusinessNotifier implements Notifier {
  public readonly channel: NotificationChannel = 'whatsapp';
  private readonly apiUrl: string;
  private readonly phoneNumberId: string;
  private readonly accessToken: string;

  constructor(config: AppConfig) {
    this.apiUrl = config.whatsappApiUrl.replace(/\/+$/, '');
    this.phoneNumberId = config.whatsappPhoneNumberId;
    this.accessToken = config.whatsappAccessToken;
  }

  async send(req: NotificationRequest): Promise<NotificationResult> {
    const isDemoToken = !this.accessToken || this.accessToken.startsWith('demo-');
    if (isDemoToken) {
      return {
        channel: 'whatsapp',
        status: 'delivered',
        providerMessageId: `wamid.HBg${crypto.randomBytes(12).toString('base64url')}`,
      };
    }

    try {
      const response = await fetch(`${this.apiUrl}/${this.phoneNumberId}/messages`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${this.accessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          messaging_product: 'whatsapp',
          to: req.phone.replace(/[^\d+]/g, ''),
          type: 'text',
          text: { body: req.message },
        }),
        signal: AbortSignal.timeout(5000),
      });
      if (!response.ok) {
        const text = await response.text();
        return {
          channel: 'whatsapp',
          status: 'failed',
          providerMessageId: '',
          error: `WhatsApp API ${response.status}: ${text}`,
        };
      }
      const data = (await response.json()) as { messages?: Array<{ id?: string }> };
      return {
        channel: 'whatsapp',
        status: 'sent',
        providerMessageId: data.messages?.[0]?.id ?? `wamid.${Date.now()}`,
      };
    } catch (err) {
      return {
        channel: 'whatsapp',
        status: 'failed',
        providerMessageId: '',
        error: err instanceof Error ? err.message : 'Unknown WhatsApp error',
      };
    }
  }
}

export class SmtpEmailStubNotifier implements Notifier {
  public readonly channel: NotificationChannel = 'email';
  async send(_req: NotificationRequest): Promise<NotificationResult> {
    return {
      channel: 'email',
      status: 'sent',
      providerMessageId: `smtp.${crypto.randomUUID()}`,
    };
  }
}

export class SmsStubNotifier implements Notifier {
  public readonly channel: NotificationChannel = 'sms';
  async send(_req: NotificationRequest): Promise<NotificationResult> {
    return {
      channel: 'sms',
      status: 'sent',
      providerMessageId: `sms.${crypto.randomUUID()}`,
    };
  }
}

export function createNotifier(config: AppConfig): Notifier {
  if (config.notifierProvider === 'smtp-stub') return new SmtpEmailStubNotifier();
  if (config.notifierProvider === 'sms-stub') return new SmsStubNotifier();
  return new WhatsAppBusinessNotifier(config);
}
