import { CallHandler, ExecutionContext, Injectable, NestInterceptor } from '@nestjs/common';
import { concatMap, from, map, Observable } from 'rxjs';
import { NotificationsService } from './notifications.service';

const MONEY =
  /^\/(webhooks\/bachs|payments|settlements|expenses|approvals|invoices|quotations|transactions|portal)(\/|\?|$)/;

/** After a successful change to money records, check whether there is something to tell the founder. */
@Injectable()
export class NotifyInterceptor implements NestInterceptor {
  constructor(private notifications: NotificationsService) {}
  intercept(ctx: ExecutionContext, next: CallHandler): Observable<unknown> {
    const req = ctx.switchToHttp().getRequest();
    if (req.method === 'GET' || !MONEY.test(req.url)) return next.handle();
    return next
      .handle()
      .pipe(concatMap((v) => from(this.notifications.afterLedgerChange()).pipe(map(() => v))));
  }
}
