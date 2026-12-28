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

// Roles that may edit products or prices.
const EDIT_OR_PRICE = [...new Set([...HW_EDIT, ...HW_PRICE])];
// Filters accepted by the product list.
type ListQ = {
  search?: string;
  categoryId?: string;
  status?: string;
  availability?: string;
  visibility?: string;
  page?: string;
  pageSize?: string;
};

// sendCsv: download a spreadsheet file.
function sendCsv(res: Response, name: string, csv: string) {
  // It is CSV.
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  // Save it under this name.
  res.setHeader('Content-Disposition', `attachment; filename="${name}"`);
  // Never cache it.
  res.setHeader('Cache-Control', 'private, no-store');
  // Send it.
  res.send(csv);
}

@Controller('hardware/categories')
// Product categories.
export class HardwareCategoriesController {
  constructor(private catalogue: CatalogueService) {}

  @Get()
  @Roles(...HW_VIEW)
  // GET the category tree.
  tree() {
    return this.catalogue.categoryTree();
  }

  @Post()
  @Roles(...HW_EDIT)
  // POST a new category.
  create(@Body() dto: CategoryDto, @CurrentUser() u: AuthUser) {
    return this.catalogue.createCategory(dto, u);
  }

  @Patch(':id')
  @Roles(...HW_EDIT)
  // PATCH a category.
  update(@Param('id') id: string, @Body() dto: CategoryDto, @CurrentUser() u: AuthUser) {
    return this.catalogue.updateCategory(id, dto, u);
  }

  @Delete(':id')
  @Roles(...HW_EDIT)
  // DELETE a category.
  remove(@Param('id') id: string, @CurrentUser() u: AuthUser) {
    return this.catalogue.deleteCategory(id, u);
  }
}

@Controller('hardware/products')
// Products.
export class HardwareProductsController {
  constructor(
    private catalogue: CatalogueService,
    private suppliers: SuppliersService,
  ) {}

  @Get()
  @Roles(...HW_VIEW)
  // GET the product list.
  list(@Query() q: ListQ, @CurrentUser() u: AuthUser) {
    return this.catalogue.list(q, u);
  }

  @Get('export.csv')
  @Roles(...HW_VIEW)
  // GET the list as a file.
  async export(@Query() q: ListQ, @CurrentUser() u: AuthUser, @Res() res: Response) {
    // Send it,
    sendCsv(
      res,
      // named with today's date.
      `nexcove-hardware-products-${new Date().toISOString().slice(0, 10)}.csv`,
      await this.catalogue.export(q, u),
    );
  }

  @Get('import-template.csv')
  @Roles(...HW_EDIT)
  // GET the blank import file.
  template(@Res() res: Response) {
    // Send it.
    sendCsv(res, 'nexcove-hardware-import-template.csv', this.catalogue.importTemplate());
  }

  @Post('import')
  @Roles(...HW_EDIT)
  // POST an import.
  import(@Body() dto: ImportDto, @CurrentUser() u: AuthUser) {
    // Run it.
    return this.catalogue.import(dto, u);
  }

  @Get(':id')
  @Roles(...HW_VIEW)
  // GET one product.
  get(@Param('id') id: string, @CurrentUser() u: AuthUser) {
    return this.catalogue.get(id, u);
  }

  @Get(':id/comparison')
  @Roles(...HW_COSTS)
  // GET supplier comparison; cost roles only.
  compare(
    @Param('id') id: string,
    @Query() q: { transport?: string; handling?: string; other?: string; quantity?: string },
  ) {
    // Compare.
    return this.suppliers.compare(id, q);
  }

  @Post()
  @Roles(...HW_EDIT)
  // POST a new product.
  create(@Body() dto: ProductDto, @CurrentUser() u: AuthUser) {
    return this.catalogue.create(dto, u);
  }

  @Patch(':id')
  @Roles(...EDIT_OR_PRICE)
  // PATCH a product.
  update(@Param('id') id: string, @Body() dto: ProductDto, @CurrentUser() u: AuthUser) {
    return this.catalogue.update(id, dto, u);
  }

  @Post(':id/status')
  @Roles(...HW_EDIT)
  // POST archive or restore.
  status(@Param('id') id: string, @Body() dto: StatusDto, @CurrentUser() u: AuthUser) {
    return this.catalogue.setStatus(id, dto.status, u);
  }

  @Post(':id/images')
  @Roles(...HW_EDIT)
  // POST a product image.
  @UseInterceptors(
    FileInterceptor('file', {
      // One file, size limited.
      limits: { fileSize: UPLOAD_MAX_BYTES, files: 1 },
      fileFilter: (_req, file, cb) =>
        IMAGE_TYPES.has(file.mimetype)
          ? cb(null, true)
          : // Images only.
            cb(new BadRequestException('Upload a JPG, PNG or WebP image up to 4 MB.'), false),
      storage: memoryStorage(),
    }),
  )
  addImage(@Param('id') id: string, @UploadedFile() file: Express.Multer.File, @CurrentUser() u: AuthUser) {
    if (!file) throw new BadRequestException('Choose an image to upload.');
    // A file is required.
    return this.catalogue.addImage(id, file, u);
  }
  // Save it.

  @Delete(':id/images/:imageId')
  @Roles(...HW_EDIT)
  removeImage(@Param('id') id: string, @Param('imageId') imageId: string, @CurrentUser() u: AuthUser) {
    return this.catalogue.removeImage(id, imageId, u);
    // DELETE an image.
  }

  @Get(':id/images/:imageId')
  @Roles(...HW_VIEW)
  async image(@Param('id') id: string, @Param('imageId') imageId: string, @Res() res: Response) {
    const { stream, contentType } = await this.catalogue.openImage(id, imageId);
    // GET an image.
    res.setHeader('Content-Type', contentType);
    // Open it.
    res.setHeader('X-Content-Type-Options', 'nosniff');
    // Set its type.
    res.setHeader('Cache-Control', 'private, max-age=3600');
    // Browsers must not guess another type.
    stream.on('error', () => res.destroy());
    // Private cache for an hour.
    stream.pipe(res);
    // Stop on read errors.
  }
  // Send it.
}

@Controller('hardware/suppliers')
// Suppliers.
export class HardwareSuppliersController {
  constructor(private suppliers: SuppliersService) {}

  @Get()
  @Roles(...HW_COSTS)
  list(@Query() q: { search?: string; status?: string; categoryId?: string }) {
    return this.suppliers.list(q);
    // GET the supplier list.
  }

  @Get(':id')
  @Roles(...HW_COSTS)
  get(@Param('id') id: string) {
    return this.suppliers.get(id);
    // GET one supplier.
  }

  @Post()
  @Roles(...HW_EDIT)
  create(@Body() dto: SupplierDto, @CurrentUser() u: AuthUser) {
    return this.suppliers.create(dto, u);
    // POST a new supplier.
  }

  @Patch(':id')
  @Roles(...HW_EDIT)
  update(@Param('id') id: string, @Body() dto: SupplierDto, @CurrentUser() u: AuthUser) {
    return this.suppliers.update(id, dto, u);
    // PATCH a supplier.
  }
}

@Controller('hardware/supplier-products')
export class HardwareSupplierProductsController {
  constructor(private suppliers: SuppliersService) {}
  // Which supplier sells which product.

  @Post()
  @Roles(...HW_EDIT)
  link(@Body() dto: SupplierProductDto, @CurrentUser() u: AuthUser) {
    return this.suppliers.link(dto, u);
    // POST a link between them.
  }

  @Patch(':id')
  @Roles(...HW_EDIT)
  update(@Param('id') id: string, @Body() dto: SupplierProductDto, @CurrentUser() u: AuthUser) {
    return this.suppliers.updateLink(id, dto, u);
    // PATCH that link.
  }

  @Get(':id/quotes')
  @Roles(...HW_COSTS)
  quotes(@Param('id') id: string) {
    return this.suppliers.quotes(id);
    // GET its price history.
  }

  /** Supplier quotes are append-only: there is deliberately no update or delete route. */
  @Post(':id/quotes')
  @Roles(...HW_EDIT)
  addQuote(@Param('id') id: string, @Body() dto: SupplierQuoteDto, @CurrentUser() u: AuthUser) {
    return this.suppliers.addQuote(id, dto, u);
    // POST a new supplier price.
  }
}

@Controller('hardware')
// Pricing tools and settings.
export class HardwareMiscController {
  constructor(
    private settings: SettingsService,
    private audit: AuditService,
  ) {}

  @Post('pricing/calculate')
  @Roles(...HW_COSTS)
  // POST calculate a price.
  async calculate(@Body() dto: PriceCalcDto) {
    // Work it out.
    const r = price(dto);
    // Read VAT and minimum margin.
    const [{ vatRate }, { minMarginPercent }] = await Promise.all([
      this.settings.get('policy'),
      this.settings.get('hardware'),
    ]);
    // VAT on the price.
    const vat = r2(D(r.sellingPrice).times(vatRate).dividedBy(100));
    // Return the result with VAT and margin checks.
    return {
      ...r,
      vatRate,
      vatAmount: vat.toFixed(2),
      priceIncVat: r2(D(r.sellingPrice).plus(vat)).toFixed(2),
      minMarginPercent,
      belowMinimum: r.marginPercent !== null && r.marginPercent < minMarginPercent,
      // The price that would just meet the minimum.
      priceAtMinMargin: r2(D(r.landedCost).dividedBy(1 - minMarginPercent / 100)).toFixed(2),
    };
  }

  @Get('settings')
  @Roles(...HW_COSTS)
  // GET hardware settings.
  getSettings() {
    // Return them.
    return this.settings.get('hardware');
  }

  @Patch('settings')
  @Roles('FOUNDER')
  // PATCH hardware settings; Founder only.
  async setSettings(@Body() dto: HardwareSettingsDto, @CurrentUser() u: AuthUser) {
    // Save them,
    const v = (await this.settings.set('hardware', dto)) as {
      minMarginPercent: number;
      staleQuoteDays: number;
    };
    // and record the change.
    await this.audit.log({
      userId: u.id,
      action: 'settings.hardware',
      entity: 'Setting',
      entityId: 'hardware',
      summary: `${u.name} set the hardware minimum margin to ${v.minMarginPercent}% and stale quotes to ${v.staleQuoteDays} days.`,
    });
    // Return the new values.
    return v;
  }
}
