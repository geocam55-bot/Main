export interface SendEmailOptions {
  to: string;
  subject: string;
  html: string;
  text?: string;
  from?: string;
  tenantId?: string;
  supabase?: any;
  resolvedConfig?: SmtpConfig;
}

export interface SmtpConfig {
  smtpHost: string;
  smtpUser: string;
  smtpPass: string;
  smtpPort: number;
  smtpEmail: string;
  smtpFrom: string;
  isConfigured: boolean;
  source?: string;
}

function stripWrappingQuotes(val: any): string {
  return String(val ?? '')
    .trim()
    .replace(/^['"\\]+|['"\\]+$/g, '');
}

function normalizeSmtpHost(rawHost: string, smtpUser: string, smtpFrom: string): string {
  let smtpHost = stripWrappingQuotes(rawHost);
  const lower = smtpHost.toLowerCase();
  if (
    lower === 'smtp.ionos.ca' ||
    lower === 'ionos.ca' ||
    lower === 'mail.ionos.ca' ||
    lower === 'ionos.com'
  ) {
    smtpHost = 'smtp.ionos.com';
  } else if (!smtpHost && (smtpUser.toLowerCase().includes('ionos') || smtpFrom.toLowerCase().includes('ionos'))) {
    smtpHost = 'smtp.ionos.com';
  }
  return smtpHost;
}

function normalizeSmtpPort(rawPort: string): number {
  let port = parseInt(stripWrappingQuotes(rawPort) || '587', 10);
  if (!Number.isFinite(port) || port <= 0) port = 587;
  if (port === 485) port = 465;
  else if (port === 585) port = 587;
  return port;
}

function pickFirst(sources: Array<Record<string, any> | undefined>, keys: string[]): string {
  for (const src of sources) {
    if (!src) continue;
    for (const key of keys) {
      const val = stripWrappingQuotes(src[key]);
      if (val) return val;
    }
  }
  return '';
}

export function resolveSmtpConfig(
  dbValues?: Record<string, string>,
  fallbackEnv: Record<string, string | undefined> = process.env,
  source = 'process.env'
): SmtpConfig {
  const sources = [dbValues, fallbackEnv];

  const rawHost = pickFirst(sources, ['SYSTEM_SMTP_HOST', 'SMTP_HOST']);
  const smtpUser = pickFirst(sources, [
    'SYSTEM_SMTP_USER',
    'SYSTEM_SMTP_USERNAME',
    'SMTP_USER',
    'SYSTEM_SMTP_EMAIL',
    'SMTP_EMAIL',
  ]);
  const smtpPass = pickFirst(sources, [
    'SYSTEM_SMTP_PASS',
    'SYSTEM_SMTP_PASSWORD',
    'SMTP_PASS',
    'SMTP_PASSWORD',
  ]);
  const rawPort = pickFirst(sources, ['SYSTEM_SMTP_PORT', 'SMTP_PORT']) || '587';
  const smtpEmail = pickFirst(sources, ['SYSTEM_SMTP_EMAIL', 'SMTP_EMAIL']) || smtpUser;
  const rawFrom = pickFirst(sources, [
    'SYSTEM_SMTP_FROM',
    'SYSTEM_SMTP_FROM_EMAIL',
    'SMTP_FROM',
    'SMTP_FROM_EMAIL',
  ]);
  const smtpFrom =
    rawFrom ||
    (smtpEmail ? `ProSpaces Support <${smtpEmail}>` : 'ProSpaces Support <support@prospacescrm.ca>');

  const smtpHost = normalizeSmtpHost(rawHost, smtpUser, smtpFrom);
  const smtpPort = normalizeSmtpPort(rawPort);
  const isConfigured = !!(smtpHost && smtpUser && smtpPass);

  return {
    smtpHost,
    smtpUser,
    smtpPass,
    smtpPort,
    smtpEmail,
    smtpFrom,
    isConfigured,
    source,
  };
}

export function getSmtpConfig(): SmtpConfig {
  return resolveSmtpConfig(undefined, process.env, 'process.env');
}

export async function loadSmtpConfigFromSupabase(
  supabase?: any,
  tenantId?: string
): Promise<SmtpConfig> {
  if (!supabase) {
    return resolveSmtpConfig(undefined, process.env, 'process.env');
  }

  const merged = new Map<string, { val: string; ts: number; src: string }>();
  const isSmtpVar = (key: string) => /SMTP|SUPPORT_EMAIL_ADDRESS/i.test(key);

  try {
    const { data: appVars } = await supabase
      .from('app_env_vars')
      .select('key, value, updated_at');
    if (Array.isArray(appVars)) {
      for (const row of appVars) {
        const k = String(row?.key || '').trim().toUpperCase();
        const v = stripWrappingQuotes(row?.value);
        if (!k || !v || !isSmtpVar(k)) continue;
        const ts = row?.updated_at ? Date.parse(row.updated_at) || 0 : 0;
        const prev = merged.get(k);
        if (!prev || ts >= prev.ts) {
          merged.set(k, { val: v, ts, src: 'app_env_vars' });
        }
      }
    }
  } catch (err: any) {
    console.warn('[SMTP] app_env_vars lookup failed:', err?.message || err);
  }

  try {
    const { data: kvVars } = await supabase
      .from('kv_store_8405be07')
      .select('key, value')
      .like('key', 'system_env_var:%');
    if (Array.isArray(kvVars)) {
      for (const row of kvVars) {
        const rawKey = String(row?.key || '').replace(/^system_env_var:/i, '').trim().toUpperCase();
        if (!rawKey || !isSmtpVar(rawKey)) continue;
        const valObj = row?.value;
        const v =
          typeof valObj === 'object' && valObj !== null
            ? stripWrappingQuotes(valObj.value)
            : stripWrappingQuotes(valObj);
        if (!v) continue;
        const ts =
          typeof valObj === 'object' && valObj?.updated_at
            ? Date.parse(valObj.updated_at) || 0
            : 0;
        const prev = merged.get(rawKey);
        if (!prev || ts > prev.ts) {
          merged.set(rawKey, { val: v, ts, src: 'kv_store_8405be07' });
        }
      }
    }
  } catch (err: any) {
    console.warn('[SMTP] kv_store_8405be07 lookup failed:', err?.message || err);
  }

  const dbValues: Record<string, string> = {};
  const sources = new Set<string>();
  for (const [k, entry] of merged.entries()) {
    dbValues[k] = entry.val;
    sources.add(entry.src);
  }

  // Optional complete tenant-level SMTP override
  const cleanTenantId = String(tenantId || '').trim();
  if (cleanTenantId) {
    try {
      const { data: tenantVars } = await supabase
        .from('tenant_env_vars')
        .select('key, value')
        .eq('organization_id', cleanTenantId);
      if (Array.isArray(tenantVars) && tenantVars.length > 0) {
        const tMap: Record<string, string> = {};
        for (const row of tenantVars) {
          const k = String(row?.key || '').trim().toUpperCase();
          const v = stripWrappingQuotes(row?.value);
          if (k && v && isSmtpVar(k)) tMap[k] = v;
        }
        const tenantCfg = resolveSmtpConfig(tMap, {}, `tenant_env_vars:${cleanTenantId}`);
        if (tenantCfg.isConfigured) {
          return tenantCfg;
        }
      }
    } catch {}
  }

  // Hydrate process.env for synchronous helpers without overwriting unrelated runtime vars
  for (const key of [
    'SYSTEM_SMTP_HOST',
    'SYSTEM_SMTP_PORT',
    'SYSTEM_SMTP_USER',
    'SYSTEM_SMTP_PASS',
    'SYSTEM_SMTP_PASSWORD',
    'SYSTEM_SMTP_EMAIL',
    'SYSTEM_SMTP_FROM',
    'SMTP_HOST',
    'SMTP_PORT',
    'SMTP_USER',
    'SMTP_PASS',
    'SMTP_EMAIL',
    'SMTP_FROM',
  ]) {
    if (dbValues[key]) {
      process.env[key] = dbValues[key];
    }
  }

  const sourceLabel = sources.size > 0 ? Array.from(sources).join('+') : 'process.env';
  return resolveSmtpConfig(dbValues, process.env, sourceLabel);
}

export async function verifySmtpTransport(config: SmtpConfig): Promise<{
  ok: boolean;
  port?: number;
  error?: string;
}> {
  if (!config.isConfigured) {
    return {
      ok: false,
      error: 'SMTP credentials (host, user, password) are not configured in System Variables.',
    };
  }

  const nodemailer = await import('nodemailer');
  const portsToTry = config.smtpPort === 465 ? [465, 587] : [587, 465];
  let lastError: any = null;

  for (const port of portsToTry) {
    const isSecure = port === 465;
    try {
      const transporter = nodemailer.createTransport({
        host: config.smtpHost,
        port,
        secure: isSecure,
        auth: {
          user: config.smtpUser,
          pass: config.smtpPass,
        },
        tls: {
          rejectUnauthorized: false,
        },
        connectionTimeout: 8000,
        greetingTimeout: 6000,
        socketTimeout: 12000,
      });
      await transporter.verify();
      return { ok: true, port };
    } catch (err: any) {
      lastError = err;
    }
  }

  return {
    ok: false,
    error: lastError?.message || String(lastError || 'SMTP authentication failed.'),
  };
}

export async function sendSystemEmail(options: SendEmailOptions): Promise<{
  success: boolean;
  transport: string;
  messageId?: string;
  error?: string;
}> {
  const config =
    options.resolvedConfig ||
    (await loadSmtpConfigFromSupabase(options.supabase, options.tenantId));

  if (!config.isConfigured) {
    console.warn(`[SMTP Warning] SMTP not configured. Cannot dispatch email to ${options.to}`);
    return {
      success: false,
      transport: 'SIMULATED_LOCAL_DISPATCH',
      error: 'SMTP credentials (host, user, password) are not configured on the server or in Supabase System Variables.',
    };
  }

  try {
    const nodemailer = await import('nodemailer');
    const chosenFrom = options.from || config.smtpFrom;
    const senderEmail = chosenFrom.replace(/.*<([^>]+)>.*/, '$1').trim() || config.smtpUser;
    const portsToTry = config.smtpPort === 465 ? [465, 587] : [587, 465];
    let sendResult: any = null;
    let lastError: any = null;

    for (const port of portsToTry) {
      const isSecure = port === 465;
      try {
        const transporter = nodemailer.createTransport({
          host: config.smtpHost,
          port,
          secure: isSecure,
          auth: {
            user: config.smtpUser,
            pass: config.smtpPass,
          },
          tls: {
            rejectUnauthorized: false,
          },
          connectionTimeout: 8000,
          greetingTimeout: 6000,
          socketTimeout: 12000,
        });

        const envelopeFrom = config.smtpUser.includes('@')
          ? config.smtpUser
          : (config.smtpEmail || senderEmail);

        const info = await transporter.sendMail({
          from: chosenFrom,
          sender: senderEmail,
          replyTo: senderEmail,
          envelope: {
            from: envelopeFrom,
            to: [options.to],
          },
          to: options.to,
          subject: options.subject,
          text: options.text || options.html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim(),
          html: options.html,
          headers: {
            'X-Auto-Response-Suppress': 'OOF, AutoReply',
            Precedence: 'bulk',
          },
        });

        sendResult = info;
        break;
      } catch (err: any) {
        lastError = err;
        console.warn(`[sendSystemEmail] Port ${port} failed, testing next port:`, err?.message || err);
      }
    }

    if (!sendResult) {
      throw lastError || new Error('Failed connecting to SMTP transport on all ports.');
    }

    console.log(`[SMTP Success] Email successfully dispatched to ${options.to}. MessageId: ${sendResult.messageId}`);
    return {
      success: true,
      transport: 'SMTP_LIVE_TRANSPORT',
      messageId: sendResult.messageId,
    };
  } catch (err: any) {
    console.warn(`[SMTP Error] Failed sending email to ${options.to}:`, err?.message || err);
    return {
      success: false,
      transport: 'SMTP_FAILED',
      error: err?.message || String(err),
    };
  }
}
