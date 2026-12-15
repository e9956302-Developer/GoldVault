import { BadRequestException, CallHandler, ExecutionContext, Injectable, NestInterceptor } from '@nestjs/common';
import { Observable } from 'rxjs';
import { validateNumericPayload } from './validate';

/**
 * Global numeric guard (owner, 16 Dec 2026): every field where a number is
 * expected is checked server-side before DTO/service logic runs — format,
 * sign, decimal places and sane upper bound per field class — with all
 * errors returned together (field + rule). Comma grouping is normalised
 * in place so DTO number-string checks see the plain value. Runs as an
 * interceptor so it precedes the ValidationPipe.
 */
@Injectable()
export class NumericGuardInterceptor implements NestInterceptor {
  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const req = context.switchToHttp().getRequest();
    const urlPath: string = req?.url ?? req?.path ?? '';
    const errors = [
      ...validateNumericPayload(req?.body, urlPath),
      ...validateNumericPayload(req?.query, urlPath),
    ];
    if (errors.length > 0) throw new BadRequestException(errors);
    return next.handle();
  }
}
