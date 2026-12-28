import { CallHandler, ExecutionContext, Injectable, NestInterceptor } from '@nestjs/common';
import { concatMap, from, map, Observable } from 'rxjs';
import { NotificationsService } from './notifications.service';

// Addresses that change money records.
const MONEY =
  /^\/(webhooks\/bachs|payments|settlements|expenses|approvals|invoices|quotations|transactions|portal)(\/|\?|$)/;

/** After a successful change to money records, check whether there is something to tell the founder. */
@Injectable()
export class NotifyInterceptor implements NestInterceptor {
  constructor(private notifications: NotificationsService) {}
  // intercept: runs around every request.
  intercept(ctx: ExecutionContext, next: CallHandler): Observable<unknown> {
    // The request.
    const req = ctx.switchToHttp().getRequest();
    // Ignore reads and unrelated addresses.
    if (req.method === 'GET' || !MONEY.test(req.url)) return next.handle();
    // Otherwise, after success, check for news.
    return next
      .handle()
      .pipe(concatMap((v) => from(this.notifications.afterLedgerChange()).pipe(map(() => v))));
  }
}
