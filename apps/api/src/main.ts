import { Logger, ValidationPipe } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import cookieParser from 'cookie-parser';
import helmet from 'helmet';
import { AppModule } from './app.module';
import { assertConfig, config } from './config';
import { PrismaExceptionFilter } from './common/prisma-exception.filter';

/** Builds the API. Used by the local server, by Vercel (api/index.js) and by the tests. */
export async function createApp() {
  assertConfig();
  // rawBody lets the Bachs webhook verify its HMAC against the exact bytes received.
  const app = await NestFactory.create<NestExpressApplication>(AppModule, {
    rawBody: true,
    logger: ['error', 'warn', 'log'],
  });
  app.set('trust proxy', 1);
  app.use(helmet());
  app.use(cookieParser());
  app.useBodyParser('json', { limit: '3mb' });
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }));
  app.useGlobalFilters(new PrismaExceptionFilter());
  app.enableShutdownHooks();
  return app;
}

async function bootstrap() {
  const app = await createApp();
  await app.listen(config.port);
  new Logger('Bootstrap').log(`NexCove Ledger API listening on :${config.port}`);
}

if (require.main === module) {
  bootstrap().catch((e) => {
    console.error(e instanceof Error ? e.message : e);
    process.exit(1);
  });
}
