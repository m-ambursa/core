import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Query,
  Res,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import type { Response } from 'express';
import { memoryStorage } from 'multer';
import { SettingsService } from '../core/settings.service';
import { AuditService } from '../core/audit.service';
import { AuthUser, CurrentUser, HW_COSTS, HW_EDIT, HW_PRICE, HW_VIEW, Roles } from '../common/decorators';
import { UPLOAD_MAX_BYTES } from '../common/storage';
import { CatalogueService, IMAGE_TYPES } from './catalogue.service';
import {
  CategoryDto,
  HardwareSettingsDto,
  ImportDto,
  PriceCalcDto,
  ProductDto,
  StatusDto,
  SupplierDto,
  SupplierProductDto,
  SupplierQuoteDto,
} from './hardware.dto';
import { price } from './pricing';
import { D, r2 } from '../common/money';
import { SuppliersService } from './suppliers.service';

const EDIT_OR_PRICE = [...new Set([...HW_EDIT, ...HW_PRICE])];
type ListQ = {
  search?: string;
  categoryId?: string;
  status?: string;
  availability?: string;
  visibility?: string;
  page?: string;
  pageSize?: string;
};

function sendCsv(res: Response, name: string, csv: string) {
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="${name}"`);
  res.setHeader('Cache-Control', 'private, no-store');
  res.send(csv);
}

@Controller('hardware/categories')
export class HardwareCategoriesController {
  constructor(private catalogue: CatalogueService) {}

  @Get()
  @Roles(...HW_VIEW)
  tree() {
    return this.catalogue.categoryTree();
  }

  @Post()
  @Roles(...HW_EDIT)
  create(@Body() dto: CategoryDto, @CurrentUser() u: AuthUser) {
    return this.catalogue.createCategory(dto, u);
  }

  @Patch(':id')
  @Roles(...HW_EDIT)
  update(@Param('id') id: string, @Body() dto: CategoryDto, @CurrentUser() u: AuthUser) {
    return this.catalogue.updateCategory(id, dto, u);
  }

  @Delete(':id')
  @Roles(...HW_EDIT)
  remove(@Param('id') id: string, @CurrentUser() u: AuthUser) {
    return this.catalogue.deleteCategory(id, u);
  }
}

@Controller('hardware/products')
export class HardwareProductsController {
  constructor(
    private catalogue: CatalogueService,
    private suppliers: SuppliersService,
  ) {}

  @Get()
  @Roles(...HW_VIEW)
  list(@Query() q: ListQ, @CurrentUser() u: AuthUser) {
    return this.catalogue.list(q, u);
  }

  @Get('export.csv')
  @Roles(...HW_VIEW)
  async export(@Query() q: ListQ, @CurrentUser() u: AuthUser, @Res() res: Response) {
    sendCsv(
      res,
      `nexcove-hardware-products-${new Date().toISOString().slice(0, 10)}.csv`,
      await this.catalogue.export(q, u),
    );
  }

  @Get('import-template.csv')
  @Roles(...HW_EDIT)
  template(@Res() res: Response) {
    sendCsv(res, 'nexcove-hardware-import-template.csv', this.catalogue.importTemplate());
  }

  @Post('import')
  @Roles(...HW_EDIT)
  import(@Body() dto: ImportDto, @CurrentUser() u: AuthUser) {
    return this.catalogue.import(dto, u);
  }

  @Get(':id')
  @Roles(...HW_VIEW)
  get(@Param('id') id: string, @CurrentUser() u: AuthUser) {
    return this.catalogue.get(id, u);
  }

  @Get(':id/comparison')
  @Roles(...HW_COSTS)
  compare(
    @Param('id') id: string,
    @Query() q: { transport?: string; handling?: string; other?: string; quantity?: string },
  ) {
    return this.suppliers.compare(id, q);
  }

  @Post()
  @Roles(...HW_EDIT)
  create(@Body() dto: ProductDto, @CurrentUser() u: AuthUser) {
    return this.catalogue.create(dto, u);
  }

  @Patch(':id')
  @Roles(...EDIT_OR_PRICE)
  update(@Param('id') id: string, @Body() dto: ProductDto, @CurrentUser() u: AuthUser) {
    return this.catalogue.update(id, dto, u);
  }

  @Post(':id/status')
  @Roles(...HW_EDIT)
  status(@Param('id') id: string, @Body() dto: StatusDto, @CurrentUser() u: AuthUser) {
    return this.catalogue.setStatus(id, dto.status, u);
  }

  @Post(':id/images')
  @Roles(...HW_EDIT)
  @UseInterceptors(
    FileInterceptor('file', {
      limits: { fileSize: UPLOAD_MAX_BYTES, files: 1 },
      fileFilter: (_req, file, cb) =>
        IMAGE_TYPES.has(file.mimetype)
          ? cb(null, true)
          : cb(new BadRequestException('Upload a JPG, PNG or WebP image up to 4 MB.'), false),
      storage: memoryStorage(),
    }),
  )
  addImage(@Param('id') id: string, @UploadedFile() file: Express.Multer.File, @CurrentUser() u: AuthUser) {
    if (!file) throw new BadRequestException('Choose an image to upload.');
    return this.catalogue.addImage(id, file, u);
  }

  @Delete(':id/images/:imageId')
  @Roles(...HW_EDIT)
  removeImage(@Param('id') id: string, @Param('imageId') imageId: string, @CurrentUser() u: AuthUser) {
    return this.catalogue.removeImage(id, imageId, u);
  }

  @Get(':id/images/:imageId')
  @Roles(...HW_VIEW)
  async image(@Param('id') id: string, @Param('imageId') imageId: string, @Res() res: Response) {
    const { stream, contentType } = await this.catalogue.openImage(id, imageId);
    res.setHeader('Content-Type', contentType);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'private, max-age=3600');
    stream.on('error', () => res.destroy());
    stream.pipe(res);
  }
}

@Controller('hardware/suppliers')
export class HardwareSuppliersController {
  constructor(private suppliers: SuppliersService) {}

  @Get()
  @Roles(...HW_COSTS)
  list(@Query() q: { search?: string; status?: string; categoryId?: string }) {
    return this.suppliers.list(q);
  }

  @Get(':id')
  @Roles(...HW_COSTS)
  get(@Param('id') id: string) {
    return this.suppliers.get(id);
  }

  @Post()
  @Roles(...HW_EDIT)
  create(@Body() dto: SupplierDto, @CurrentUser() u: AuthUser) {
    return this.suppliers.create(dto, u);
  }

  @Patch(':id')
  @Roles(...HW_EDIT)
  update(@Param('id') id: string, @Body() dto: SupplierDto, @CurrentUser() u: AuthUser) {
    return this.suppliers.update(id, dto, u);
  }
}

@Controller('hardware/supplier-products')
export class HardwareSupplierProductsController {
  constructor(private suppliers: SuppliersService) {}

  @Post()
  @Roles(...HW_EDIT)
  link(@Body() dto: SupplierProductDto, @CurrentUser() u: AuthUser) {
    return this.suppliers.link(dto, u);
  }

  @Patch(':id')
  @Roles(...HW_EDIT)
  update(@Param('id') id: string, @Body() dto: SupplierProductDto, @CurrentUser() u: AuthUser) {
    return this.suppliers.updateLink(id, dto, u);
  }

  @Get(':id/quotes')
  @Roles(...HW_COSTS)
  quotes(@Param('id') id: string) {
    return this.suppliers.quotes(id);
  }

  /** Supplier quotes are append-only: there is deliberately no update or delete route. */
  @Post(':id/quotes')
  @Roles(...HW_EDIT)
  addQuote(@Param('id') id: string, @Body() dto: SupplierQuoteDto, @CurrentUser() u: AuthUser) {
    return this.suppliers.addQuote(id, dto, u);
  }
}

@Controller('hardware')
export class HardwareMiscController {
  constructor(
    private settings: SettingsService,
    private audit: AuditService,
  ) {}

  @Post('pricing/calculate')
  @Roles(...HW_COSTS)
  async calculate(@Body() dto: PriceCalcDto) {
    const r = price(dto);
    const [{ vatRate }, { minMarginPercent }] = await Promise.all([
      this.settings.get('policy'),
      this.settings.get('hardware'),
    ]);
    const vat = r2(D(r.sellingPrice).times(vatRate).dividedBy(100));
    return {
      ...r,
      vatRate,
      vatAmount: vat.toFixed(2),
      priceIncVat: r2(D(r.sellingPrice).plus(vat)).toFixed(2),
      minMarginPercent,
      belowMinimum: r.marginPercent !== null && r.marginPercent < minMarginPercent,
      priceAtMinMargin: r2(D(r.landedCost).dividedBy(1 - minMarginPercent / 100)).toFixed(2),
    };
  }

  @Get('settings')
  @Roles(...HW_COSTS)
  getSettings() {
    return this.settings.get('hardware');
  }

  @Patch('settings')
  @Roles('FOUNDER')
  async setSettings(@Body() dto: HardwareSettingsDto, @CurrentUser() u: AuthUser) {
    const v = (await this.settings.set('hardware', dto)) as {
      minMarginPercent: number;
      staleQuoteDays: number;
    };
    await this.audit.log({
      userId: u.id,
      action: 'settings.hardware',
      entity: 'Setting',
      entityId: 'hardware',
      summary: `${u.name} set the hardware minimum margin to ${v.minMarginPercent}% and stale quotes to ${v.staleQuoteDays} days.`,
    });
    return v;
  }
}
