import { ArgumentsHost, Catch, ExceptionFilter, HttpStatus, Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { Response } from 'express';

/** Turns known database errors into messages people can understand. */
@Catch(Prisma.PrismaClientKnownRequestError)
export class PrismaExceptionFilter implements ExceptionFilter {
  // Writes errors to the server log under "Prisma".
  private log = new Logger('Prisma');

  // catch: runs when the database rejects something.
  catch(e: Prisma.PrismaClientKnownRequestError, host: ArgumentsHost) {
    // The reply we are going to send.
    const res = host.switchToHttp().getResponse<Response>();
    // A value that must be unique already exists.
    if (e.code === 'P2002')
      // Answer "conflict".
      return res
        .status(HttpStatus.CONFLICT)
        .json({ statusCode: 409, message: 'That record already exists.' });
    // The record to change was not found.
    if (e.code === 'P2025')
      // Answer "not found".
      return res
        .status(HttpStatus.NOT_FOUND)
        .json({ statusCode: 404, message: 'The record was not found. It may have been removed.' });
    // A record it points to does not exist.
    if (e.code === 'P2003')
      // Answer "bad request".
      return res
        .status(HttpStatus.BAD_REQUEST)
        .json({ statusCode: 400, message: 'A linked record does not exist.' });
    // Anything else: log the detail for us.
    this.log.error(`${e.code}: ${e.message}`);
    // Show the person a plain message without internal detail.
    return res.status(500).json({
      statusCode: 500,
      message: 'Something went wrong on our side. Try again, and contact support if it keeps happening.',
    });
  }
}
