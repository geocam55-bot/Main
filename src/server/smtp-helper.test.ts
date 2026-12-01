import { beforeEach, describe, expect, it, vi } from 'vitest';

const sendMailMock = vi.fn();
const verifyMock = vi.fn();

vi.mock('nodemailer', () => ({
  default: {
    createTransport: vi.fn(() => ({
      sendMail: sendMailMock,
      verify: verifyMock,
    })),
  },
  createTransport: vi.fn(() => ({
    sendMail: sendMailMock,
    verify: verifyMock,
  })),
}));

import {
  loadSmtpConfigFromSupabase,
  resolveSmtpConfig,
  sendSystemEmail,
  verifySmtpTransport,
} from './smtp-helper';

describe('smtp-helper', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    delete process.env.SYSTEM_SMTP_HOST;
    delete process.env.SYSTEM_SMTP_PORT;
    delete process.env.SYSTEM_SMTP_USER;
    delete process.env.SYSTEM_SMTP_PASS;
    delete process.env.SYSTEM_SMTP_PASSWORD;
    delete process.env.SYSTEM_SMTP_EMAIL;
    delete process.env.SYSTEM_SMTP_FROM;
    delete process.env.SMTP_HOST;
    delete process.env.SMTP_PORT;
    delete process.env.SMTP_USER;
    delete process.env.SMTP_PASS;
  });

  it('resolves SYSTEM_SMTP_PASS and normalizes IONOS host and port 485', () => {
    const cfg = resolveSmtpConfig(
      {
        SYSTEM_SMTP_HOST: 'smtp.ionos.ca',
        SYSTEM_SMTP_PORT: '485',
        SYSTEM_SMTP_USER: 'support@prospacescrm.ca',
        SYSTEM_SMTP_PASS: 'secret-pass',
        SYSTEM_SMTP_EMAIL: 'support@prospacescrm.ca',
        SYSTEM_SMTP_FROM: 'support@prospacescrm.ca',
      },
      {}
    );

    expect(cfg.isConfigured).toBe(true);
    expect(cfg.smtpHost).toBe('smtp.ionos.com');
    expect(cfg.smtpPort).toBe(465);
    expect(cfg.smtpUser).toBe('support@prospacescrm.ca');
    expect(cfg.smtpPass).toBe('secret-pass');
    expect(cfg.smtpFrom).toBe('support@prospacescrm.ca');
  });

  it('loads and merges app_env_vars and kv_store_8405be07 preferring newest updated_at', async () => {
    const fakeSupabase = {
      from: vi.fn((table: string) => {
        if (table === 'app_env_vars') {
          return {
            select: vi.fn(async () => ({
              data: [
                { key: 'SYSTEM_SMTP_HOST', value: 'smtp.ionos.ca', updated_at: '2026-10-13T17:14:43Z' },
                { key: 'SYSTEM_SMTP_PORT', value: '587', updated_at: '2026-10-13T17:14:43Z' },
                { key: 'SYSTEM_SMTP_USER', value: 'support@prospacescrm.ca', updated_at: '2026-10-13T17:14:43Z' },
                { key: 'SYSTEM_SMTP_PASS', value: 'older-pass', updated_at: '2026-10-13T17:14:43Z' },
              ],
            })),
          };
        }
        if (table === 'kv_store_8405be07') {
          return {
            select: vi.fn(() => ({
              like: vi.fn(async () => ({
                data: [
                  {
                    key: 'system_env_var:SYSTEM_SMTP_PASS',
                    value: { value: 'newer-pass', updated_at: '2026-11-29T19:06:21Z' },
                  },
                  {
                    key: 'system_env_var:SYSTEM_SMTP_PORT',
                    value: { value: '485', updated_at: '2026-11-29T19:07:08Z' },
                  },
                ],
              })),
            })),
          };
        }
        return { select: vi.fn(async () => ({ data: [] })) };
      }),
    };

    const cfg = await loadSmtpConfigFromSupabase(fakeSupabase);
    expect(cfg.isConfigured).toBe(true);
    expect(cfg.smtpHost).toBe('smtp.ionos.com');
    expect(cfg.smtpPort).toBe(465);
    expect(cfg.smtpPass).toBe('newer-pass');
    expect(process.env.SYSTEM_SMTP_PASS).toBe('newer-pass');
  });

  it('never fakes success when SMTP credentials are missing', async () => {
    const result = await sendSystemEmail({
      to: 'user@example.com',
      subject: 'Test',
      html: '<p>Hi</p>',
    });
    expect(result.success).toBe(false);
    expect(result.error).toContain('not configured');
  });

  it('verifies and dispatches real email via nodemailer when configured', async () => {
    verifyMock.mockResolvedValueOnce(true);
    sendMailMock.mockResolvedValueOnce({ messageId: 'msg-123' });

    const cfg = resolveSmtpConfig({
      SYSTEM_SMTP_HOST: 'smtp.ionos.com',
      SYSTEM_SMTP_PORT: '587',
      SYSTEM_SMTP_USER: 'support@prospacescrm.ca',
      SYSTEM_SMTP_PASS: 'valid-pass',
    });

    const check = await verifySmtpTransport(cfg);
    expect(check.ok).toBe(true);

    const res = await sendSystemEmail({
      to: 'user@example.com',
      subject: 'Reset Password',
      html: '<p>Hello</p>',
      resolvedConfig: cfg,
    });
    expect(res.success).toBe(true);
    expect(res.transport).toBe('SMTP_LIVE_TRANSPORT');
    expect(res.messageId).toBe('msg-123');
    expect(sendMailMock).toHaveBeenCalledTimes(1);
  });
});
