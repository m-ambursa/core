import {
  BadGatewayException,
  ConflictException,
  Controller,
  Get,
  Headers,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { createHash, timingSafeEqual } from 'node:crypto';
import { MANAGEMENT, Public, Roles } from '../common/decorators';
import { config } from '../config';
import { FinanceSummaryService } from './finance-summary.service';
import { notionPage } from './notion-page';

// digest: hash a value for safe comparison.
const digest = (v: string) => createHash('sha256').update(v).digest();

// The daily summary, on screen and in Notion.
@Controller()
export class FinanceSummaryController {
  constructor(private summary: FinanceSummaryService) {}

  @Get('reports/finance-summary')
  @Roles(...MANAGEMENT)
  view() {
    return this.summary.build();
  }
  // GET the summary.

  /**
   * Called once a day by the scheduler, which sends CRON_SECRET. Adds one page to Notion for the agents to read,
   * so no agent needs a Ledger login. Off (404) until all three settings exist.
   */
  @Public()
  @Get('finance-summary/publish')
  // GET: publish it to Notion.
  async publish(@Headers('authorization') auth?: string) {
    // Settings needed.
    const { cronSecret, notionToken, notionPageId, notionBaseUrl } = config.financeSummary;
    // Off if any is missing.
    if (cronSecret.length < 32 || !notionToken || !notionPageId) throw new NotFoundException();
    // The caller must know the secret.
    if (!timingSafeEqual(digest(auth ?? ''), digest(`Bearer ${cronSecret}`)))
      throw new UnauthorizedException();

    // Build it.
    const summary = await this.summary.build();
    // Never publish sample figures.
    if (summary.sampleData) throw new ConflictException('Not published: Ledger contains sample data.');

    // Send it to Notion.
    const res = await fetch(`${notionBaseUrl}/v1/pages`, {
      method: 'POST',
      signal: AbortSignal.timeout(20_000),
      headers: {
        Authorization: `Bearer ${notionToken}`,
        'Notion-Version': '2022-06-28',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(notionPage(summary, notionPageId)),
    }).catch(() => null);
    // Say if Notion refused it.
    if (!res?.ok)
      throw new BadGatewayException(`Notion did not accept the summary (${res?.status ?? 'no answer'}).`);
    // Confirm.
    return { published: true, lastUpdated: summary.lastUpdated };
  }
}
