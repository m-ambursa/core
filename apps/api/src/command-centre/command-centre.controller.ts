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

const DAY = /^\d{4}-\d{2}-\d{2}$/;
class DecideDto {
  @IsIn(['Approved', 'Declined', 'Changes requested']) decision:
    'Approved' | 'Declined' | 'Changes requested';
  @IsString() @Length(24, 24) version: string;
}
class DoneDto {
  @IsBoolean() done: boolean;
}
class PauseDto {
  @IsBoolean() paused: boolean;
}
class LeadDto {
  @IsOptional() @IsIn(STAGES as unknown as string[]) stage?: string;
  @IsOptional() @IsString() @MaxLength(500) nextStep?: string;
  @IsOptional() @Matches(DAY) nextDate?: string | null;
  @IsOptional() @Matches(DAY) contactedOn?: string;
}

const digest = (v: string) => createHash('sha256').update(v).digest();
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
  private async block<T>(load: () => Promise<T>) {
    try {
      return { ok: true as const, updatedAt: new Date().toISOString(), data: await load() };
    } catch (e) {
      if (!(e instanceof HttpException)) this.log.error((e as Error).message);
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
      this.block(() => this.notion.leads()),
      this.block(() => this.notion.projects()),
      this.block(async () => {
        const [s, runs] = await Promise.all([this.notion.switches(), this.notion.runs()]);
        return { paused: s.paused, departments: s.departments, runs };
      }),
      this.block(async () => {
        const f = await this.finance.build();
        return {
          sampleData: f.sampleData,
          provisional: f.provisional,
          latestLedgerEntry: f.latestLedgerEntry,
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
      notionConnected: this.notion.connected,
      decisions,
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
      connected: await this.telegram.connected(),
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
    @Ip() ip?: string,
  ) {
    const d = await this.notion.decide(id, dto.version, dto.decision);
    const did = { Approved: 'approved', Declined: 'declined', 'Changes requested': 'asked for changes to' }[
      dto.decision
    ];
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
    @Ip() ip?: string,
  ) {
    const t = await this.notion.setTaskDone(id, dto.done);
    await this.audit.log({
      userId: u.id,
      action: 'studio.task',
      entity: 'StudioTask',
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
    @Ip() ip?: string,
  ) {
    if (dto.contactedOn && dto.contactedOn > lagosDay())
      throw new BadRequestException('The contact date cannot be in the future.');
    const l = await this.notion.updateLead(id, dto);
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
  async pause(@Body() dto: PauseDto, @CurrentUser() u: AuthUser, @Ip() ip?: string) {
    const was = await this.notion.setPaused(dto.paused);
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
  telegramStart() {
    return this.telegram.startLink();
  }

  @Post('telegram/finish')
  @HttpCode(200)
  async telegramFinish(@CurrentUser() u: AuthUser, @Ip() ip?: string) {
    await this.telegram.finishLink();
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
  async telegramTest() {
    await this.telegram.send('Test message from NexCove Ledger. Notifications are working.');
    return { ok: true };
  }

  @Post('telegram/disconnect')
  @HttpCode(200)
  async telegramDisconnect(@CurrentUser() u: AuthUser, @Ip() ip?: string) {
    await this.telegram.disconnect();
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

@Controller('notifications')
export class NotificationsController {
  constructor(
    private notifications: NotificationsService,
    private telegram: Telegram,
  ) {}

  /** The daily check. Vercel sends CRON_SECRET. */
  @Public()
  @Get('run')
  async run(@Headers('authorization') auth?: string) {
    const { cronSecret } = config.financeSummary;
    if (cronSecret.length < 32) throw new NotFoundException();
    if (!same(auth ?? '', `Bearer ${cronSecret}`)) throw new UnauthorizedException();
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
  async notion(@Req() req: Request & { rawBody?: Buffer }, @Headers('x-notion-signature') sig?: string) {
    const secret = config.studio.notionWebhookToken;
    if (!secret) {
      // First contact from Notion: keep its code so the founder can copy it from the Command centre.
      const token = (req.body as { verification_token?: unknown } | undefined)?.verification_token;
      if (typeof token !== 'string' || !/^[\w-]{10,200}$/.test(token)) throw new NotFoundException();
      await this.telegram.save({ notionToken: token });
      return { received: true };
    }
    if (
      !req.rawBody ||
      !same(sig ?? '', `sha256=${createHmac('sha256', secret).update(req.rawBody).digest('hex')}`)
    )
      throw new UnauthorizedException();
    const r = await this.notifications.check();
    // Notion tries again later when we answer with an error.
    if (r.notionFailed) throw new ServiceUnavailableException('Some records could not be read.');
    return { received: true };
  }
}
