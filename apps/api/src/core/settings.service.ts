import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { config } from '../config';
import { PrismaService, Tx } from './prisma.service';

export interface OrgSettings {
  name: string;
  legalName: string;
  address: string;
  city: string;
  country: string;
  email: string;
  phone: string;
  website: string;
  rcNumber: string;
  tin: string;
}
export interface BankDetails {
  bankName: string;
  accountName: string;
  accountNumber: string;
}
export interface BankSettings {
  NGN: BankDetails;
  USD: BankDetails & { swift?: string };
  GBP: BankDetails & { swift?: string; sortCode?: string };
}
export interface PolicySettings {
  vatRate: number;
  expenseApprovalThreshold: number;
  discountApprovalPercent: number;
  defaultPaymentTermsDays: number;
  requireTotpForManagement: boolean;
}

export interface HardwareSettings {
  /** Selling below this gross margin needs a reason (and, from Phase 2, approval). */
  minMarginPercent: number;
  /** Supplier quotes older than this are flagged as stale in comparisons. */
  staleQuoteDays: number;
}

export const DEFAULT_SETTINGS = {
  org: {
    name: 'NexCove Technologies',
    legalName: '[LEGAL NAME] NexCove Technologies Ltd',
    address: '[STREET ADDRESS]',
    city: 'Abuja',
    country: 'Nigeria',
    email: 'billing@nexcove.ng',
    phone: '[PHONE]',
    website: 'nexcove.ng',
    rcNumber: '[RC NUMBER]',
    tin: '[TIN]',
  } as OrgSettings,
  bank: {
    NGN: { bankName: '[BANK NAME]', accountName: 'NexCove Technologies Ltd', accountNumber: '0000000000' },
    USD: {
      bankName: '[BANK NAME]',
      accountName: 'NexCove Technologies Ltd',
      accountNumber: '0000000001',
      swift: '[SWIFT]',
    },
    GBP: {
      bankName: '[BANK NAME]',
      accountName: 'NexCove Technologies Ltd',
      accountNumber: '0000000002',
      swift: '[SWIFT]',
      sortCode: '',
    },
  } as BankSettings,
  policy: {
    vatRate: 7.5,
    expenseApprovalThreshold: config.approvalThresholdNgn,
    discountApprovalPercent: config.discountApprovalPercent,
    defaultPaymentTermsDays: 14,
    requireTotpForManagement: true,
  } as PolicySettings,
  hardware: { minMarginPercent: 10, staleQuoteDays: 30 } as HardwareSettings,
};

export type SettingKey = keyof typeof DEFAULT_SETTINGS;

/** Reads and saves settings, using the defaults above until something is saved. */
@Injectable()
export class SettingsService {
  constructor(private prisma: PrismaService) {}

  async get<K extends SettingKey>(key: K, tx?: Tx): Promise<(typeof DEFAULT_SETTINGS)[K]> {
    const row = await (tx ?? this.prisma).setting.findUnique({ where: { key } });
    return { ...DEFAULT_SETTINGS[key], ...((row?.value as object) ?? {}) } as (typeof DEFAULT_SETTINGS)[K];
  }

  async all() {
    return { org: await this.get('org'), bank: await this.get('bank'), policy: await this.get('policy') };
  }

  async set(key: SettingKey, value: unknown, tx?: Tx) {
    const merged = { ...(await this.get(key, tx)), ...(value as object) };
    await (tx ?? this.prisma).setting.upsert({
      where: { key },
      create: { key, value: merged as Prisma.InputJsonValue },
      update: { value: merged as Prisma.InputJsonValue },
    });
    return merged;
  }
}
