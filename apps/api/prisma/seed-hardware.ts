/* eslint-disable no-console */
// Loads the NexCove Hardware starter catalogue (17 categories, generic product types, no prices)
// through the real import service, when the catalogue is empty. Safe to run again.
import { NestFactory } from '@nestjs/core';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { AppModule } from '../src/app.module';
import { PrismaService } from '../src/core/prisma.service';
import { CatalogueService } from '../src/hardware/catalogue.service';

export async function seedHardwareCatalogue() {
  const app = await NestFactory.createApplicationContext(AppModule, { logger: ['error', 'warn'] });
  try {
    const prisma = app.get(PrismaService);
    if ((await prisma.product.count()) > 0 || (await prisma.productCategory.count()) > 0)
      return console.log('Hardware catalogue skipped: it already has categories or products.');
    const founder = await prisma.user.findFirstOrThrow({
      where: { role: 'FOUNDER' },
      orderBy: { createdAt: 'asc' },
    });
    const csv = readFileSync(join(__dirname, 'data', 'hardware-starter-catalogue.csv'), 'utf8');
    const r = await app.get(CatalogueService).import(
      { csv, commit: true },
      {
        id: founder.id,
        email: founder.email,
        name: founder.name,
        role: founder.role,
        totpEnabled: founder.totpEnabled,
      },
    );
    console.log(
      `Hardware starter catalogue: ${r.summary.create} products in ${r.summary.newCategories.length} categories and subcategories.`,
    );
  } finally {
    await app.close();
  }
}
