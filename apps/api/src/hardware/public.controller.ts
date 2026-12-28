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
import {
  ArrayMaxSize,
  IsArray,
  IsEmail,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateNested,
} from 'class-validator';
import { createHash } from 'node:crypto';
import type { Request, Response } from 'express';
import { PrismaService } from '../core/prisma.service';
import { Public } from '../common/decorators';
import { D, r2 } from '../common/money';
import { openFile } from '../common/storage';
import { IMAGE_TYPES } from './catalogue.service';
import { SalesService } from './sales.service';

// Start of every public address.
const BASE = 'public/v1/hardware';

// One item a visitor asks about.
class EnquiryItemDto {
  // Product.
  @IsString() @MaxLength(120) product: string;
  // How many.
  @IsOptional() @IsInt() @Min(1) @Max(100_000) quantity?: number;
}

// The website's enquiry form.
class PublicEnquiryDto {
  // Name.
  @IsString() @MinLength(2) @MaxLength(120) name: string;
  // Company.
  @IsOptional() @IsString() @MaxLength(160) company?: string;
  // Email.
  @IsOptional() @IsEmail() email?: string;
  // Phone.
  @IsOptional() @IsString() @MaxLength(40) phone?: string;
  // Message.
  @IsString() @MinLength(5) @MaxLength(2000) message: string;
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(30)
  @ValidateNested({ each: true })
  @Type(() => EnquiryItemDto)
  // Items asked about.
  items?: EnquiryItemDto[];
  /** Honeypot: a real visitor never sees this field, so it arrives empty. */
  @IsOptional() @IsString() @MaxLength(200) website?: string;
  /** Milliseconds the form was open. */
  @IsOptional() @IsNumber() elapsedMs?: number;
}

// allow: let one website read the reply.
function allow(res: Response, origin: string) {
  // Name the website.
  res.setHeader('Access-Control-Allow-Origin', origin);
  // Caches must keep one copy per website.
  res.setHeader('Vary', 'Origin');
}

/** Checks the website's API key, and that a browser is calling from one of its own addresses. */
@Injectable()
export class ApiKeyGuard implements CanActivate {
  constructor(private prisma: PrismaService) {}

  // canActivate: check the caller.
  async canActivate(ctx: ExecutionContext) {
    // The request.
    const req = ctx.switchToHttp().getRequest<Request>();
    // The key sent with it.
    const key = req.headers['x-api-key'];
    // It must be present and long enough.
    if (typeof key !== 'string' || key.length < 20)
      throw new UnauthorizedException('An API key is required.');
    // Find it by fingerprint.
    const client = await this.prisma.apiClient.findUnique({
      where: { keyHash: createHash('sha256').update(key).digest('hex') },
    });
    // It must be active.
    if (!client?.active) throw new UnauthorizedException('That API key is not valid.');
    // Browsers say which site they are on.
    const origin = req.headers.origin;
    // If so,
    if (origin) {
      // it must be a listed one.
      if (!client.allowedOrigins.includes(origin))
        throw new ForbiddenException('This website address is not allowed.');
      // Allow it.
      allow(ctx.switchToHttp().getResponse<Response>(), origin);
    }
    // Note last use, at most once a minute.
    if (!client.lastUsedAt || Date.now() - client.lastUsedAt.getTime() > 60_000)
      await this.prisma.apiClient.update({ where: { id: client.id }, data: { lastUsedAt: new Date() } });
    // Let it through.
    return true;
  }
}

/**
 * Only these columns are ever read for the public website. Costs, suppliers, margins, notes and
 * customers are never selected, so they cannot be sent by mistake.
 */
// The only product fields the public may see.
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

// Which products are public.
const VISIBLE: Prisma.ProductWhereInput = {
  status: 'ACTIVE',
  publicVisible: true,
  availability: { not: 'DISCONTINUED' },
  category: { publicVisible: true },
};

// publicView: shape a product for the website.
function publicView(p: Prisma.ProductGetPayload<{ select: typeof PUBLIC_PRODUCT }>) {
  // Separate the price settings.
  const { showPublicPrice, sellingPrice, currency, images, ...rest } = p;
  // Return the rest,
  return {
    ...rest,
    // with a price only if it may be shown,
    price:
      showPublicPrice && sellingPrice
        ? { amount: r2(D(sellingPrice)).toFixed(2), currency, vatIncluded: false }
        : null,
    // and image links.
    images: images.map((i) => ({ url: `/${BASE}/images/${i.id}`, alt: i.alt })),
  };
}

@Controller(BASE)
@Public()
@Throttle({ default: { limit: 120, ttl: 60_000 } })
// The public catalogue.
export class PublicCatalogueController {
  constructor(
    // Services used.
    private prisma: PrismaService,
    private sales: SalesService,
  ) {}

  /** Browsers ask first. The key is checked on the real request that follows. */
  // OPTIONS: the browser's permission check.
  @Options('{*path}')
  @HttpCode(204)
  // preflight: answer it.
  async preflight(@Req() req: Request, @Res() res: Response) {
    // The calling site.
    const origin = req.headers.origin;
    // If any active key lists it,
    if (
      origin &&
      (await this.prisma.apiClient.count({ where: { active: true, allowedOrigins: { has: origin } } }))
    ) {
      // allow it.
      allow(res, origin);
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST');
      res.setHeader('Access-Control-Allow-Headers', 'x-api-key, content-type');
      res.setHeader('Access-Control-Max-Age', '600');
    }
    // Empty reply.
    res.status(204).end();
  }

  @Get('categories')
  @UseGuards(ApiKeyGuard)
  // GET categories.
  async categories() {
    // Public ones, in order.
    const rows = await this.prisma.productCategory.findMany({
      where: { publicVisible: true },
      orderBy: [{ sort: 'asc' }, { name: 'asc' }],
      select: { id: true, parentId: true, slug: true, name: true, description: true },
    });
    // Id to slug.
    const slugs = new Map(rows.map((r) => [r.id, r.slug]));
    // Give each its parent's slug.
    return rows.map(({ id, parentId, ...r }) => ({
      ...r,
      parent: parentId ? (slugs.get(parentId) ?? null) : null,
    }));
  }

  @Get('products')
  @UseGuards(ApiKeyGuard)
  // GET products.
  async products(@Query() q: { category?: string; search?: string; page?: string }) {
    // Public products only.
    const where: Prisma.ProductWhereInput = { ...VISIBLE };
    // Filter by category.
    if (typeof q.category === 'string') where.category = { publicVisible: true, slug: q.category };
    // Search text.
    const s = typeof q.search === 'string' ? q.search.trim().slice(0, 80) : '';
    // Match name, brand or model.
    if (s) where.OR = ['name', 'brand', 'model'].map((f) => ({ [f]: { contains: s, mode: 'insensitive' } }));
    // Page number.
    const page = Math.max(1, Math.floor(Number(q.page)) || 1);
    // Count and fetch 24.
    const [total, rows] = await Promise.all([
      this.prisma.product.count({ where }),
      this.prisma.product.findMany({
        where,
        select: PUBLIC_PRODUCT,
        orderBy: { name: 'asc' },
        skip: (page - 1) * 24,
        take: 24,
      }),
    ]);
    // Return the page.
    return { page, pageSize: 24, total, products: rows.map(publicView) };
  }

  @Get('products/:slug')
  @UseGuards(ApiKeyGuard)
  // GET one product.
  async product(@Param('slug') slug: string) {
    // Find it among public ones.
    const p = await this.prisma.product.findFirst({ where: { ...VISIBLE, slug }, select: PUBLIC_PRODUCT });
    // Not found.
    if (!p) throw new NotFoundException('Product not found.');
    // Return it.
    return publicView(p);
  }

  /** Images of public products only. No key, so an <img> tag can load them. */
  @Get('images/:id')
  // GET a product image.
  async image(@Param('id') id: string, @Res() res: Response) {
    // Only for public products.
    const img = await this.prisma.productImage.findFirst({ where: { id, product: VISIBLE } });
    // Not found.
    if (!img) throw new NotFoundException('Image not found.');
    // Open the file.
    const { stream, contentType } = await openFile('products', img.path, IMAGE_TYPES);
    // Its type.
    res.setHeader('Content-Type', contentType);
    // Cache for an hour.
    res.setHeader('Cache-Control', 'public, max-age=3600');
    // Other sites may display it.
    res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
    // Stop on read errors.
    stream.on('error', () => res.destroy());
    // Send it.
    stream.pipe(res);
  }

  @Post('enquiries')
  @UseGuards(ApiKeyGuard)
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  // POST an enquiry, 5 a minute.
  async enquiry(@Body() dto: PublicEnquiryDto) {
    // A filled honeypot or an instant submit is a robot. Answer as if it worked.
    // Ignore robots.
    if (dto.website || (dto.elapsedMs !== undefined && dto.elapsedMs < 2000)) return { received: true };
    // A way to reply is required.
    if (!dto.email && !dto.phone) throw new ForbiddenException('Give an email address or a phone number.');
    // Drop the robot checks.
    const { website: _w, elapsedMs: _e, items, ...fields } = dto;
    // Save it as a website enquiry.
    await this.sales.createEnquiry(
      { ...fields, items: items?.map((i) => ({ product: i.product, quantity: i.quantity ?? 1 })) },
      'website',
    );
    // Confirm.
    return { received: true };
  }
}
