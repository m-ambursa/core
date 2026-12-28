import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { config } from '../config';
import { PrismaService, Tx } from './prisma.service';

// Company details printed on documents.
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
// Business rules that can be changed in Settings.
export interface PolicySettings {
  // VAT percentage.
  vatRate: number;
  // Expenses above this need approval.
  expenseApprovalThreshold: number;
  // Discounts above this need approval.
  discountApprovalPercent: number;
  // Days a client has to pay.
  defaultPaymentTermsDays: number;
  // Whether managers must use two-factor sign-in.
  requireTotpForManagement: boolean;
}

export interface HardwareSettings {
  /** Selling below this gross margin needs a reason (and, from Phase 2, approval). */
  minMarginPercent: number;
  /** Supplier quotes older than this are flagged as stale in comparisons. */
  staleQuoteDays: number;
}

// Values used until someone saves their own.
export const DEFAULT_SETTINGS = {
  // Company details; bracketed items are placeholders.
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
  // Business rules.
  policy: {
    vatRate: 7.5,
    expenseApprovalThreshold: config.approvalThresholdNgn,
    discountApprovalPercent: config.discountApprovalPercent,
    defaultPaymentTermsDays: 14,
    requireTotpForManagement: true,
  } as PolicySettings,
  // Hardware rules.
  hardware: { minMarginPercent: 10, staleQuoteDays: 30 } as HardwareSettings,
};

// The names of the setting groups.
export type SettingKey = keyof typeof DEFAULT_SETTINGS;

/** Reads and saves settings, using the defaults above until something is saved. */
@Injectable()
export class SettingsService {
  constructor(private prisma: PrismaService) {}

  // get: read one group of settings.
  async get<K extends SettingKey>(key: K, tx?: Tx): Promise<(typeof DEFAULT_SETTINGS)[K]> {
    // Read what has been saved.
    const row = await (tx ?? this.prisma).setting.findUnique({ where: { key } });
    // Saved values override the defaults.
    return { ...DEFAULT_SETTINGS[key], ...((row?.value as object) ?? {}) } as (typeof DEFAULT_SETTINGS)[K];
  }

  // all: company and policy settings.
  async all() {
    return { org: await this.get('org'), policy: await this.get('policy') };
  }

  // set: save changes to one group.
  async set(key: SettingKey, value: unknown, tx?: Tx) {
    // Merge the changes into the current values.
    const merged = { ...(await this.get(key, tx)), ...(value as object) };
    // Create the row, or update it.
    await (tx ?? this.prisma).setting.upsert({
      where: { key },
      create: { key, value: merged as Prisma.InputJsonValue },
      update: { value: merged as Prisma.InputJsonValue },
    });
    // Return the result.
    return merged;
  }
}
