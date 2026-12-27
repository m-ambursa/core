import {
  CanActivate,
  Controller,
  ExecutionContext,
  Get,
  Injectable,
  NotFoundException,
  Options,
  Param,
  Post,
  Query,
  Req,
  Res,
  Body,
  HttpCode,
  UnauthorizedException,
  UseGuards,
  ForbiddenException,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { Prisma } from '@prisma/client';
import { Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsEmail, IsInt, IsNumber, IsOptional, IsString, Max, MaxLength, Min, MinLength, ValidateNested } from 'class-validator';
import { createHash } from 'node:crypto';
import type { Request, Response } from 'express';
import { PrismaService } from '../core/prisma.service';
import { Public } from '../common/decorators';
import { D, r2 } from '../common/money';
import { openFile } from '../common/storage';
import { IMAGE_TYPES } from './catalogue.service';
import { SalesService } from './sales.service';

const BASE = 'public/v1/hardware';

class EnquiryItemDto {
  @IsString() @MaxLength(120) product: string;
  @IsOptional() @IsInt() @Min(1) @Max(100_000) quantity?: number;
}

class PublicEnquiryDto {
  @IsString() @MinLength(2) @MaxLength(120) name: string;
  @IsOptional() @IsString() @MaxLength(160) company?: string;
  @IsOptional() @IsEmail() email?: string;
  @IsOptional() @IsString() @MaxLength(40) phone?: string;
  @IsString() @MinLength(5) @MaxLength(2000) message: string;
  @IsOptional() @IsArray() @ArrayMaxSize(30) @ValidateNested({ each: true }) @Type(() => EnquiryItemDto) items?: EnquiryItemDto[];
  /** Honeypot: a real visitor never sees this field, so it arrives empty. */
  @IsOptional() @IsString() @MaxLength(200) website?: string;
  /** Milliseconds the form was open. */
  @IsOptional() @IsNumber() elapsedMs?: number;
}

function allow(res: Response, origin: string) {
  res.setHeader('Access-Control-Allow-Origin', origin);
  res.setHeader('Vary', 'Origin');
}

/** Checks the website's API key, and that a browser is calling from one of its own addresses. */
@Injectable()
export class ApiKeyGuard implements CanActivate {
  constructor(private prisma: PrismaService) {}

  async canActivate(ctx: ExecutionContext) {
    const req = ctx.switchToHttp().getRequest<Request>();
    const key = req.headers['x-api-key'];
    if (typeof key !== 'string' || key.length < 20) throw new UnauthorizedException('An API key is required.');
    const client = await this.prisma.apiClient.findUnique({
      where: { keyHash: createHash('sha256').update(key).digest('hex') },
    });
    if (!client?.active) throw new UnauthorizedException('That API key is not valid.');
    const origin = req.headers.origin;
    if (origin) {
      if (!client.allowedOrigins.includes(origin)) throw new ForbiddenException('This website address is not allowed.');
      allow(ctx.switchToHttp().getResponse<Response>(), origin);
    }
    if (!client.lastUsedAt || Date.now() - client.lastUsedAt.getTime() > 60_000)
      await this.prisma.apiClient.update({ where: { id: client.id }, data: { lastUsedAt: new Date() } });
    return true;
  }
}

/**
 * Only these columns are ever read for the public website. Costs, suppliers, margins, notes and
 * customers are never selected, so they cannot be sent by mistake.
 */
const PUBLIC_PRODUCT = {
  slug: true,
  name: true,
  brand: true,
  model: true,
  description: true,
  specs: true,
  availability: true,
  showPublicPrice: true,
  sellingPrice: true,
  currency: true,
  category: { select: { slug: true, name: true } },
  images: { select: { id: true, alt: true }, orderBy: { sort: 'asc' } },
} satisfies Prisma.ProductSelect;

const VISIBLE: Prisma.ProductWhereInput = {
  status: 'ACTIVE',
  publicVisible: true,
  availability: { not: 'DISCONTINUED' },
  category: { publicVisible: true },
};

function publicView(p: Prisma.ProductGetPayload<{ select: typeof PUBLIC_PRODUCT }>) {
  const { showPublicPrice, sellingPrice, currency, images, ...rest } = p;
  return {
    ...rest,
    price: showPublicPrice && sellingPrice ? { amount: r2(D(sellingPrice)).toFixed(2), currency, vatIncluded: false } : null,
    images: images.map((i) => ({ url: `/${BASE}/images/${i.id}`, alt: i.alt })),
  };
}

@Controller(BASE)
@Public()
@Throttle({ default: { limit: 120, ttl: 60_000 } })
export class PublicCatalogueController {
  constructor(
    private prisma: PrismaService,
    private sales: SalesService,
  ) {}

  /** Browsers ask first. The key is checked on the real request that follows. */
  @Options('{*path}')
  @HttpCode(204)
  async preflight(@Req() req: Request, @Res() res: Response) {
    const origin = req.headers.origin;
    if (origin && (await this.prisma.apiClient.count({ where: { active: true, allowedOrigins: { has: origin } } }))) {
      allow(res, origin);
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST');
      res.setHeader('Access-Control-Allow-Headers', 'x-api-key, content-type');
      res.setHeader('Access-Control-Max-Age', '600');
    }
    res.status(204).end();
  }

  @Get('categories')
  @UseGuards(ApiKeyGuard)
  async categories() {
    const rows = await this.prisma.productCategory.findMany({
      where: { publicVisible: true },
      orderBy: [{ sort: 'asc' }, { name: 'asc' }],
      select: { id: true, parentId: true, slug: true, name: true, description: true },
    });
    const slugs = new Map(rows.map((r) => [r.id, r.slug]));
    return rows.map(({ id, parentId, ...r }) => ({ ...r, parent: parentId ? (slugs.get(parentId) ?? null) : null }));
  }

  @Get('products')
  @UseGuards(ApiKeyGuard)
  async products(@Query() q: { category?: string; search?: string; page?: string }) {
    const where: Prisma.ProductWhereInput = { ...VISIBLE };
    if (typeof q.category === 'string') where.category = { publicVisible: true, slug: q.category };
    const s = typeof q.search === 'string' ? q.search.trim().slice(0, 80) : '';
    if (s) where.OR = ['name', 'brand', 'model'].map((f) => ({ [f]: { contains: s, mode: 'insensitive' } }));
    const page = Math.max(1, Math.floor(Number(q.page)) || 1);
    const [total, rows] = await Promise.all([
      this.prisma.product.count({ where }),
      this.prisma.product.findMany({ where, select: PUBLIC_PRODUCT, orderBy: { name: 'asc' }, skip: (page - 1) * 24, take: 24 }),
    ]);
    return { page, pageSize: 24, total, products: rows.map(publicView) };
  }

  @Get('products/:slug')
  @UseGuards(ApiKeyGuard)
  async product(@Param('slug') slug: string) {
    const p = await this.prisma.product.findFirst({ where: { ...VISIBLE, slug }, select: PUBLIC_PRODUCT });
    if (!p) throw new NotFoundException('Product not found.');
    return publicView(p);
  }

  /** Images of public products only. No key, so an <img> tag can load them. */
  @Get('images/:id')
  async image(@Param('id') id: string, @Res() res: Response) {
    const img = await this.prisma.productImage.findFirst({ where: { id, product: VISIBLE } });
    if (!img) throw new NotFoundException('Image not found.');
    const { stream, contentType } = await openFile('products', img.path, IMAGE_TYPES);
    res.setHeader('Content-Type', contentType);
    res.setHeader('Cache-Control', 'public, max-age=3600');
    res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
    stream.on('error', () => res.destroy());
    stream.pipe(res);
  }

  @Post('enquiries')
  @UseGuards(ApiKeyGuard)
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  async enquiry(@Body() dto: PublicEnquiryDto) {
    // A filled honeypot or an instant submit is a robot. Answer as if it worked.
    if (dto.website || (dto.elapsedMs !== undefined && dto.elapsedMs < 2000)) return { received: true };
    if (!dto.email && !dto.phone) throw new ForbiddenException('Give an email address or a phone number.');
    const { website: _w, elapsedMs: _e, items, ...fields } = dto;
    await this.sales.createEnquiry(
      { ...fields, items: items?.map((i) => ({ product: i.product, quantity: i.quantity ?? 1 })) },
      'website',
    );
    return { received: true };
  }
}
