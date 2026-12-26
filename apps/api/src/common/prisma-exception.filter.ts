import { ArgumentsHost, Catch, ExceptionFilter, HttpStatus, Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { Response } from 'express';

/** Turns known database errors into messages people can understand. */
@Catch(Prisma.PrismaClientKnownRequestError)
export class PrismaExceptionFilter implements ExceptionFilter {
  private log = new Logger('Prisma');

  catch(e: Prisma.PrismaClientKnownRequestError, host: ArgumentsHost) {
    const res = host.switchToHttp().getResponse<Response>();
    if (e.code === 'P2002')
      return res
        .status(HttpStatus.CONFLICT)
        .json({ statusCode: 409, message: 'That record already exists.' });
    if (e.code === 'P2025')
      return res
        .status(HttpStatus.NOT_FOUND)
        .json({ statusCode: 404, message: 'The record was not found. It may have been removed.' });
    if (e.code === 'P2003')
      return res
        .status(HttpStatus.BAD_REQUEST)
        .json({ statusCode: 400, message: 'A linked record does not exist.' });
    this.log.error(`${e.code}: ${e.message}`);
    return res.status(500).json({
      statusCode: 500,
      message: 'Something went wrong on our side. Try again, and contact support if it keeps happening.',
    });
  }
}
