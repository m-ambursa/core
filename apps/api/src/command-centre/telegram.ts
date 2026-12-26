import {
  BadGatewayException,
  BadRequestException,
  Injectable,
  ServiceUnavailableException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { randomBytes } from 'node:crypto';
import { config } from '../config';
import { PrismaService } from '../core/prisma.service';

const KEY = 'telegram';
const LINK_MINUTES = 15;
interface Saved {
  chatId?: string;
  code?: string;
  codeAt?: string;
  lastSentAt?: string;
  lastError?: string | null;
  notionToken?: string;
}

/** One private Telegram bot that writes to one person. It only sends: nothing typed in Telegram can approve or change anything. */
@Injectable()
export class Telegram {
  constructor(private prisma: PrismaService) {}

  async saved(): Promise<Saved> {
    return (
      ((await this.prisma.setting.findUnique({ where: { key: KEY } }))?.value as Saved | undefined) ?? {}
    );
  }
  async save(patch: Saved) {
    const value = { ...(await this.saved()), ...patch } as Prisma.InputJsonValue;
    await this.prisma.setting.upsert({ where: { key: KEY }, create: { key: KEY, value }, update: { value } });
  }

  private async call(method: string, body: unknown): Promise<unknown> {
    if (!config.telegram.botToken) throw new ServiceUnavailableException('Telegram is not set up yet.');
    // The bot token is part of Telegram's address, so errors never include the address.
    const res = await fetch(`${config.telegram.baseUrl}/bot${config.telegram.botToken}/${method}`, {
      method: 'POST',
      signal: AbortSignal.timeout(8_000),
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    }).catch(() => null);
    const data = (await res?.json().catch(() => null)) as { ok?: boolean; result?: unknown } | null;
    if (!res) throw new BadGatewayException('Telegram did not answer. Try again in a moment.');
    if (res.status === 401 || res.status === 404)
      throw new BadGatewayException('Telegram refused the bot token.');
    if (res.status === 403)
      throw new BadGatewayException('Telegram could not deliver the message. Open the bot and press Start.');
    if (!res.ok || !data?.ok) throw new BadGatewayException(`Telegram returned an error (${res.status}).`);
    return data.result;
  }

  async connected() {
    return !!config.telegram.botToken && !!(await this.saved()).chatId;
  }

  async send(text: string) {
    const { chatId } = await this.saved();
    if (!chatId) throw new BadRequestException('Telegram is not connected yet.');
    await this.call('sendMessage', {
      chat_id: chatId,
      text: text.slice(0, 4000),
      link_preview_options: { is_disabled: true },
    });
  }

  /** A one-time link proves that the chat belongs to whoever is signed in here. */
  async startLink() {
    const me = (await this.call('getMe', {})) as { username: string };
    const code = randomBytes(16).toString('hex');
    await this.save({ code, codeAt: new Date().toISOString() });
    return { url: `https://t.me/${me.username}?start=${code}`, bot: me.username };
  }

  async finishLink() {
    const { code, codeAt } = await this.saved();
    if (!code || !codeAt || Date.now() - new Date(codeAt).getTime() > LINK_MINUTES * 60_000)
      throw new BadRequestException('The link has expired. Start again.');
    const updates = (await this.call('getUpdates', { allowed_updates: ['message'], limit: 100 })) as {
      message?: { text?: string; chat?: { id: number; type: string } };
    }[];
    const hit = updates.find(
      (u) => u.message?.text === `/start ${code}` && u.message.chat?.type === 'private',
    );
    if (!hit)
      throw new BadRequestException(
        'We have not seen you in Telegram yet. Open the link, press Start, then try again.',
      );
    await this.save({
      chatId: String(hit.message!.chat!.id),
      code: undefined,
      codeAt: undefined,
      lastError: null,
    });
    await this.send(
      'NexCove Ledger is connected. You will get your notifications here.\n\nTo approve or decline anything, open the Command centre. Replies here do nothing.',
    );
  }

  async disconnect() {
    await this.save({ chatId: undefined, code: undefined, codeAt: undefined });
  }
}
