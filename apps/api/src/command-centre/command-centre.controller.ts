import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  HttpException,
  Logger,
  NotFoundException,
  Param,
  Post,
  Req,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { IsBoolean, IsIn, IsOptional, IsString, Length, Matches, MaxLength } from 'class-validator';
import type { Request } from 'express';
import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { AuthUser, CurrentUser, Ip, Public, Roles } from '../common/decorators';
import { config } from '../config';
import { AuditService } from '../core/audit.service';
import { FinanceSummaryService } from '../finance-summary/finance-summary.service';
import { NotificationsService } from './notifications.service';
import { lagosDay, STAGES, StudioNotion } from './studio-notion';
import { Telegram } from './telegram';

// A date written YYYY-MM-DD.
const DAY = /^\d{4}-\d{2}-\d{2}$/;
// Answering a decision.
class DecideDto {
  // The answer.
  @IsIn(['Approved', 'Declined', 'Changes requested']) decision:
    'Approved' | 'Declined' | 'Changes requested';
  // The version being answered.
  @IsString() @Length(24, 24) version: string;
}
// Ticking a task.
class DoneDto {
  // Done or not.
  @IsBoolean() done: boolean;
}
// Pausing the agents.
class PauseDto {
  // Paused or not.
  @IsBoolean() paused: boolean;
}
// Updating a lead.
class LeadDto {
  // Stage.
  @IsOptional() @IsIn(STAGES as unknown as string[]) stage?: string;
  // Next step.
  @IsOptional() @IsString() @MaxLength(500) nextStep?: string;
  // When.
  @IsOptional() @Matches(DAY) nextDate?: string | null;
  // Last contact date.
  @IsOptional() @Matches(DAY) contactedOn?: string;
}

// digest: hash a value.
const digest = (v: string) => createHash('sha256').update(v).digest();
// same: compare two secrets without leaking timing.
const same = (a: string, b: string) => timingSafeEqual(digest(a), digest(b));

/** The founder's home screen. Only the founder can open or use it. There is no route here that pays, sends to a client or publishes. */
@Controller('command-centre')
@Roles('FOUNDER')
export class CommandCentreController {
  private log = new Logger('CommandCentre');
  constructor(
    private notion: StudioNotion,
    private finance: FinanceSummaryService,
    private audit: AuditService,
    private telegram: Telegram,
    private notifications: NotificationsService,
  ) {}

  /** Each block stands alone: if one source fails, it says so and the others still work. */
  // block: load one section, catching its errors.
  private async block<T>(load: () => Promise<T>) {
    // Try it.
    try {
      // Success.
      return { ok: true as const, updatedAt: new Date().toISOString(), data: await load() };
      // Failure:
    } catch (e) {
      // log unexpected errors,
      if (!(e instanceof HttpException)) this.log.error((e as Error).message);
      // and show a safe message.
      return {
        ok: false as const,
        updatedAt: null,
        error: e instanceof HttpException ? e.message : 'This could not be loaded. Try again in a moment.',
      };
    }
  }

  @Get()
  async overview() {
    const [decisions, tasks, leads, projects, agents, money, notifications] = await Promise.all([
      this.block(() => this.notion.decisions()),
      this.block(() => this.notion.tasks()),
      // GET the whole home screen.
      this.block(() => this.notion.leads()),
      // Load every section at once.
      this.block(() => this.notion.projects()),
      this.block(async () => {
        const [s, runs] = await Promise.all([this.notion.switches(), this.notion.runs()]);
        return { paused: s.paused, departments: s.departments, runs };
      }),
      this.block(async () => {
        // Agent switches and recent runs.
        const f = await this.finance.build();
        return {
          sampleData: f.sampleData,
          provisional: f.provisional,
          // Money figures.
          latestLedgerEntry: f.latestLedgerEntry,
          // Only what the screen needs.
          warnings: f.warnings,
          cash: f.cash,
          thisMonth: f.thisMonth,
          overdue: f.overdue,
          notYetDue: { count: f.notYetDue.count, total: f.notYetDue.total },
          lowest: f.forecast.lowest,
          projects: f.projects,
        };
      }),
      this.block(() => this.status()),
    ]);
    return {
      today: lagosDay(),
      // Telegram status.
      notionConnected: this.notion.connected,
      decisions,
      // Return it all.
      tasks,
      leads,
      projects,
      agents,
      money,
      notifications,
    };
  }

  private async status() {
    const s = await this.telegram.saved();
    return {
      botReady: !!config.telegram.botToken,
      // status: how notifications are set up.
      connected: await this.telegram.connected(),
      // Saved settings.
      lastSentAt: s.lastSentAt ?? null,
      lastError: s.lastError ?? null,
      instant: !!config.studio.notionWebhookToken,
      daily: config.financeSummary.cronSecret.length >= 32,
      // Shown once to the founder, who pastes it into Notion and Vercel. Never shown again after that.
      notionToken: config.studio.notionWebhookToken ? null : (s.notionToken ?? null),
    };
  }

  @Post('decisions/:id')
  @HttpCode(200)
  async decide(
    @Param('id') id: string,
    @Body() dto: DecideDto,
    @CurrentUser() u: AuthUser,
    // POST: answer a decision.
    @Ip() ip?: string,
  ) {
    // Save it in Notion.
    const d = await this.notion.decide(id, dto.version, dto.decision);
    // Wording for the log.
    const did = { Approved: 'approved', Declined: 'declined', 'Changes requested': 'asked for changes to' }[
      dto.decision
    ];
    // Audit line.
    await this.audit.log({
      userId: u.id,
      action: 'studio.decision',
      entity: 'StudioApproval',
      entityId: d.id,
      summary: `${u.name} ${did} “${d.action ?? 'MISSING'}”.`,
      data: { ...d, decision: dto.decision },
      ip,
    });
    return { ok: true };
  }

  @Post('tasks/:id')
  @HttpCode(200)
  async taskDone(
    @Param('id') id: string,
    @Body() dto: DoneDto,
    @CurrentUser() u: AuthUser,
    // POST: tick or reopen a task.
    @Ip() ip?: string,
  ) {
    const t = await this.notion.setTaskDone(id, dto.done);
    await this.audit.log({
      userId: u.id,
      action: 'studio.task',
      // Save in Notion.
      entity: 'StudioTask',
      // Audit line.
      entityId: t.id,
      summary: `${u.name} ${dto.done ? 'finished' : 'reopened'} the task “${t.title ?? 'MISSING'}”.`,
      ip,
    });
    return { ok: true };
  }

  @Post('leads/:id')
  @HttpCode(200)
  async leadUpdate(
    @Param('id') id: string,
    @Body() dto: LeadDto,
    @CurrentUser() u: AuthUser,
    // POST: update a lead.
    @Ip() ip?: string,
  ) {
    // No future contact dates.
    if (dto.contactedOn && dto.contactedOn > lagosDay())
      throw new BadRequestException('The contact date cannot be in the future.');
    // Save in Notion.
    const l = await this.notion.updateLead(id, dto);
    // Audit line.
    await this.audit.log({
      userId: u.id,
      action: 'studio.lead',
      entity: 'StudioLead',
      entityId: l.id,
      summary: `${u.name} updated the lead “${l.name ?? 'MISSING'}”.`,
      data: { ...dto },
      ip,
    });
    return { ok: true };
  }

  @Post('agents/pause')
  @HttpCode(200)
  // POST: pause or resume the agents.
  async pause(@Body() dto: PauseDto, @CurrentUser() u: AuthUser, @Ip() ip?: string) {
    // Save the switch.
    const was = await this.notion.setPaused(dto.paused);
    // Log only a real change.
    if (was !== dto.paused)
      await this.audit.log({
        userId: u.id,
        action: 'studio.pause',
        entity: 'StudioSetting',
        summary: `${u.name} ${dto.paused ? 'paused all agents' : 'let the agents run again'}.`,
        ip,
      });
    return { paused: dto.paused };
  }

  @Post('telegram/start')
  @HttpCode(200)
  // POST: begin linking Telegram.
  telegramStart() {
    return this.telegram.startLink();
  }

  @Post('telegram/finish')
  @HttpCode(200)
  // POST: confirm the link.
  async telegramFinish(@CurrentUser() u: AuthUser, @Ip() ip?: string) {
    // Finish it.
    await this.telegram.finishLink();
    // Audit line.
    await this.audit.log({
      userId: u.id,
      action: 'studio.telegram',
      entity: 'StudioSetting',
      summary: `${u.name} connected Telegram notifications.`,
      ip,
    });
    return { ok: true };
  }

  @Post('telegram/test')
  @HttpCode(200)
  // POST: send a test message.
  async telegramTest() {
    await this.telegram.send('Test message from NexCove Ledger. Notifications are working.');
    return { ok: true };
  }

  @Post('telegram/disconnect')
  @HttpCode(200)
  // POST: unlink Telegram.
  async telegramDisconnect(@CurrentUser() u: AuthUser, @Ip() ip?: string) {
    // Remove it.
    await this.telegram.disconnect();
    // Audit line.
    await this.audit.log({
      userId: u.id,
      action: 'studio.telegram',
      entity: 'StudioSetting',
      summary: `${u.name} disconnected Telegram notifications.`,
      ip,
    });
    return { ok: true };
  }
}

// Where the daily check and Notion call in.
@Controller('notifications')
export class NotificationsController {
  constructor(
    private notifications: NotificationsService,
    private telegram: Telegram,
  ) {}

  /** The daily check. Vercel sends CRON_SECRET. */
  @Public()
  @Get('run')
  // GET: run the daily check.
  async run(@Headers('authorization') auth?: string) {
    // The shared secret.
    const { cronSecret } = config.financeSummary;
    // Off if not set.
    if (cronSecret.length < 32) throw new NotFoundException();
    // Must match.
    if (!same(auth ?? '', `Bearer ${cronSecret}`)) throw new UnauthorizedException();
    // Run it.
    return this.notifications.check();
  }

  /**
   * Notion calls this when a studio record changes. The message is only a signal to look again:
   * nothing in it is read or trusted, so a false call cannot create a notification.
   */
  @Public()
  @Post('notion')
  @HttpCode(200)
  @Throttle({ default: { limit: 120, ttl: 60_000 } })
  // POST from Notion.
  async notion(@Req() req: Request & { rawBody?: Buffer }, @Headers('x-notion-signature') sig?: string) {
    // The signing secret.
    const secret = config.studio.notionWebhookToken;
    if (!secret) {
      // First contact from Notion: keep its code so the founder can copy it from the Command centre.
      // The one-time code.
      const token = (req.body as { verification_token?: unknown } | undefined)?.verification_token;
      // Must look right.
      if (typeof token !== 'string' || !/^[\w-]{10,200}$/.test(token)) throw new NotFoundException();
      // Keep it for the founder.
      await this.telegram.save({ notionToken: token });
      return { received: true };
    }
    // Afterwards every call must be signed.
    if (
      !req.rawBody ||
      !same(sig ?? '', `sha256=${createHmac('sha256', secret).update(req.rawBody).digest('hex')}`)
    )
      throw new UnauthorizedException();
    // Look for news.
    const r = await this.notifications.check();
    // Notion tries again later when we answer with an error.
    // Ask Notion to retry.
    if (r.notionFailed) throw new ServiceUnavailableException('Some records could not be read.');
    return { received: true };
  }
}
