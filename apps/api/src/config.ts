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
  paystack: {
    secretKey: process.env.PAYSTACK_SECRET_KEY ?? '',
    publicKey: process.env.PAYSTACK_PUBLIC_KEY ?? '',
    baseUrl: (process.env.PAYSTACK_BASE_URL ?? 'https://api.paystack.co').replace(/\/$/, ''),
    dvaPreferredBank: process.env.PAYSTACK_DVA_PREFERRED_BANK ?? 'test-bank',
    verifyWebhooks: bool(process.env.PAYSTACK_VERIFY_WEBHOOKS, true),
  },
  approvalThresholdNgn: Number(process.env.APPROVAL_THRESHOLD_NGN ?? 500000),
  discountApprovalPercent: Number(process.env.DISCOUNT_APPROVAL_PERCENT ?? 10),
  brandLogoPath: process.env.BRAND_LOGO_PATH ?? '',
  uploadDir: process.env.UPLOAD_DIR ?? './uploads',
};

/** A Paystack key is usable when it looks like a real sk_test_/sk_live_ key. */
export function paystackMode(): 'test' | 'live' | null {
  const k = config.paystack.secretKey;
  if (!k || /x{10,}/.test(k)) return null;
  if (k.startsWith('sk_live_')) return 'live';
  if (k.startsWith('sk_test_')) return 'test';
  return null;
}

export function assertConfig(): void {
  if (config.jwtSecret.length < 32) {
    throw new Error('JWT_SECRET must be at least 32 characters. Set it in apps/api/.env and start again.');
  }
}
