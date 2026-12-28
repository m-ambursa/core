/* eslint-disable no-console */
// Loads the NexCove Hardware starter catalogue (17 categories, generic product types, no prices)
// through the real import service, when the catalogue is empty. Safe to run again.
import { NestFactory } from '@nestjs/core';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { AppModule } from '../src/app.module';
import { PrismaService } from '../src/core/prisma.service';
import { CatalogueService } from '../src/hardware/catalogue.service';

// seedHardwareCatalogue: import the starter list into an empty catalogue.
export async function seedHardwareCatalogue() {
  // Start the app without a web server.
  const app = await NestFactory.createApplicationContext(AppModule, { logger: ['error', 'warn'] });
  try {
    // Database.
    const prisma = app.get(PrismaService);
    // Leave an existing catalogue alone.
    if ((await prisma.product.count()) > 0 || (await prisma.productCategory.count()) > 0)
      return console.log('Hardware catalogue skipped: it already has categories or products.');
    // Record the import as done by the Founder.
    const founder = await prisma.user.findFirstOrThrow({
      where: { role: 'FOUNDER' },
      orderBy: { createdAt: 'asc' },
    });
    // Read the spreadsheet.
    const csv = readFileSync(join(__dirname, 'data', 'hardware-starter-catalogue.csv'), 'utf8');
    // Import it.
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
    // Say what was added.
    console.log(
      `Hardware starter catalogue: ${r.summary.create} products in ${r.summary.newCategories.length} categories and subcategories.`,
    );
    // Always shut down.
  } finally {
    await app.close();
  }
}
