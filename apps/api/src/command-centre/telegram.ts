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

// Where the settings are kept.
const KEY = 'telegram';
// How long a link code lasts.
const LINK_MINUTES = 15;
// What is stored.
interface Saved {
  // Your chat.
  chatId?: string;
  // One-time code.
  code?: string;
  // When it was made.
  codeAt?: string;
  // Last message time.
  lastSentAt?: string;
  // Last problem.
  lastError?: string | null;
  // Notion's signing code.
  notionToken?: string;
}

/** One private Telegram bot that writes to one person. It only sends: nothing typed in Telegram can approve or change anything. */
@Injectable()
export class Telegram {
  constructor(private prisma: PrismaService) {}

  // saved: read the settings.
  async saved(): Promise<Saved> {
    return (
      ((await this.prisma.setting.findUnique({ where: { key: KEY } }))?.value as Saved | undefined) ?? {}
    );
  }
  // save: merge in changes.
  async save(patch: Saved) {
    const value = { ...(await this.saved()), ...patch } as Prisma.InputJsonValue;
    await this.prisma.setting.upsert({ where: { key: KEY }, create: { key: KEY, value }, update: { value } });
  }

  // call: one request to Telegram.
  private async call(method: string, body: unknown): Promise<unknown> {
    // Needs the bot token.
    if (!config.telegram.botToken) throw new ServiceUnavailableException('Telegram is not set up yet.');
    // The bot token is part of Telegram's address, so errors never include the address.
    // Send, with a time limit.
    const res = await fetch(`${config.telegram.baseUrl}/bot${config.telegram.botToken}/${method}`, {
      method: 'POST',
      signal: AbortSignal.timeout(8_000),
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    }).catch(() => null);
    // Read the answer.
    const data = (await res?.json().catch(() => null)) as { ok?: boolean; result?: unknown } | null;
    // Turn failures into plain messages.
    if (!res) throw new BadGatewayException('Telegram did not answer. Try again in a moment.');
    if (res.status === 401 || res.status === 404)
      throw new BadGatewayException('Telegram refused the bot token.');
    if (res.status === 403)
      throw new BadGatewayException('Telegram could not deliver the message. Open the bot and press Start.');
    if (!res.ok || !data?.ok) throw new BadGatewayException(`Telegram returned an error (${res.status}).`);
    return data.result;
  }

  // connected: is everything set?
  async connected() {
    return !!config.telegram.botToken && !!(await this.saved()).chatId;
  }

  // send: message the linked chat.
  async send(text: string) {
    // The chat.
    const { chatId } = await this.saved();
    if (!chatId) throw new BadRequestException('Telegram is not connected yet.');
    // Send without link previews.
    await this.call('sendMessage', {
      chat_id: chatId,
      text: text.slice(0, 4000),
      link_preview_options: { is_disabled: true },
    });
  }

  /** A one-time link proves that the chat belongs to whoever is signed in here. */
  // startLink: make a one-time link.
  async startLink() {
    // The bot's name.
    const me = (await this.call('getMe', {})) as { username: string };
    // Random code.
    const code = randomBytes(16).toString('hex');
    // Remember it.
    await this.save({ code, codeAt: new Date().toISOString() });
    // The link to open.
    return { url: `https://t.me/${me.username}?start=${code}`, bot: me.username };
  }

  // finishLink: confirm the link was used.
  async finishLink() {
    // The code.
    const { code, codeAt } = await this.saved();
    // Not expired.
    if (!code || !codeAt || Date.now() - new Date(codeAt).getTime() > LINK_MINUTES * 60_000)
      throw new BadRequestException('The link has expired. Start again.');
    // Recent messages to the bot.
    const updates = (await this.call('getUpdates', { allowed_updates: ['message'], limit: 100 })) as {
      message?: { text?: string; chat?: { id: number; type: string } };
    }[];
    // The one carrying our code, in a private chat.
    const hit = updates.find(
      (u) => u.message?.text === `/start ${code}` && u.message.chat?.type === 'private',
    );
    // Not found yet.
    if (!hit)
      throw new BadRequestException(
        'We have not seen you in Telegram yet. Open the link, press Start, then try again.',
      );
    // Remember the chat.
    await this.save({
      chatId: String(hit.message!.chat!.id),
      code: undefined,
      codeAt: undefined,
      lastError: null,
    });
    // Say hello.
    await this.send(
      'NexCove Ledger is connected. You will get your notifications here.\n\nTo approve or decline anything, open the Command centre. Replies here do nothing.',
    );
  }

  // disconnect: forget the chat.
  async disconnect() {
    await this.save({ chatId: undefined, code: undefined, codeAt: undefined });
  }
}
