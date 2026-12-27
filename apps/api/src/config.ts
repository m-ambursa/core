import 'dotenv/config';

function bool(v: string | undefined, def: boolean): boolean {
  if (v === undefined || v === '') return def;
  return ['1', 'true', 'yes', 'on'].includes(v.toLowerCase());
}

export const config = {
  port: Number(process.env.PORT ?? 4000),
  databaseUrl: process.env.DATABASE_URL ?? 'postgresql://nexcove:nexcove@localhost:5432/nexcove',
  jwtSecret: process.env.JWT_SECRET ?? '',
  jwtTtlHours: Number(process.env.JWT_TTL_HOURS ?? 8),
  webOrigin: process.env.WEB_ORIGIN ?? 'http://localhost:3000',
  payPortalUrl: (process.env.PAY_PORTAL_URL ?? 'https://pay.nexcove.ng').replace(/\/$/, ''),
  cookieSecure: bool(process.env.COOKIE_SECURE, process.env.NODE_ENV === 'production'),
  bachs: {
    secretKey: (process.env.BACHS_SECRET_KEY ?? '').trim(),
    webhookSecret: (process.env.BACHS_WEBHOOK_SECRET ?? '').trim(),
    /** Optional override; by default the base URL follows the key (sk_sandbox_ → sandbox, sk_live_ → production). */
    baseUrl: (process.env.BACHS_BASE_URL ?? '').replace(/\/$/, ''),
    /** Seconds a webhook timestamp may differ from our clock before the delivery is refused. */
    webhookTolerance: Number(process.env.BACHS_WEBHOOK_TOLERANCE_SECONDS ?? 300),
    checkoutMinutes: Number(process.env.BACHS_CHECKOUT_MINUTES ?? 60),
  },
  approvalThresholdNgn: Number(process.env.APPROVAL_THRESHOLD_NGN ?? 500000),
  discountApprovalPercent: Number(process.env.DISCOUNT_APPROVAL_PERCENT ?? 10),
  brandLogoPath: process.env.BRAND_LOGO_PATH ?? '',
  uploadDir: process.env.UPLOAD_DIR ?? './uploads',
  financeSummary: {
    cronSecret: process.env.CRON_SECRET ?? '',
    notionToken: process.env.NOTION_FINANCE_TOKEN ?? '',
    notionPageId: process.env.NOTION_FINANCE_PAGE_ID ?? '',
    notionBaseUrl: (process.env.NOTION_BASE_URL ?? 'https://api.notion.com').replace(/\/$/, ''),
  },
  /** Studio HQ in Notion, for the Command centre. The IDs only say where the lists are; without the key they open nothing. */
  studio: {
    notionToken: (process.env.NOTION_STUDIO_TOKEN ?? '').trim(),
    notionWebhookToken: (process.env.NOTION_WEBHOOK_TOKEN ?? '').trim(),
    notionBaseUrl: (process.env.NOTION_BASE_URL ?? 'https://api.notion.com').replace(/\/$/, ''),
    databases: {
      approvals: '4414e473865e8165a820ffe7b925b994',
      tasks: '42f4e473865e81a2b721c2444088857a',
      leads: '4414e473865e81b3b324caea47a2902e',
      projects: '42f4e473865e81f98a98fe11c0eb278d',
      agentLog: '4414e473865e819e97f4d104e90399bb',
      settings: '4414e473865e816b9367d8695d27d48b',
    },
  },
  /** Outgoing email (Zoho or any SMTP). Off until host, user and password are set. */
  smtp: {
    host: (process.env.SMTP_HOST ?? '').trim(),
    port: Number(process.env.SMTP_PORT ?? 465),
    user: (process.env.SMTP_USER ?? '').trim(),
    password: process.env.SMTP_PASSWORD ?? '',
    from: (process.env.SMTP_FROM ?? '').trim(),
  },
  telegram: {
    botToken: (process.env.TELEGRAM_BOT_TOKEN ?? '').trim(),
    baseUrl: (process.env.TELEGRAM_BASE_URL ?? 'https://api.telegram.org').replace(/\/$/, ''),
  },
};

/** A Bachs key is usable when it looks like a real sk_sandbox_/sk_live_ key. */
export function bachsMode(): 'sandbox' | 'live' | null {
  const k = config.bachs.secretKey;
  if (!k || /x{10,}/.test(k)) return null;
  if (k.startsWith('sk_live_')) return 'live';
  if (k.startsWith('sk_sandbox_')) return 'sandbox';
  return null;
}

export function bachsBaseUrl(): string {
  if (config.bachs.baseUrl) return config.bachs.baseUrl;
  return bachsMode() === 'live' ? 'https://api.bachs.io' : 'https://sandbox-api.bachs.io';
}

export function assertConfig(): void {
  if (config.jwtSecret.length < 32) {
    throw new Error('JWT_SECRET must be at least 32 characters. Set it in apps/api/.env and start again.');
  }
}
