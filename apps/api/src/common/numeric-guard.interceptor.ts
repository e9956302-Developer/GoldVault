import { BadRequestException, CallHandler, ExecutionContext, Injectable, NestInterceptor } from '@nestjs/common';
import { Observable } from 'rxjs';
import { validateNumericPayload, validateTypedPayload } from './validate';

/**
 * Global numeric + typed guard (owner, 16 Dec 2026): every field where a
 * number is expected is checked server-side before DTO/service logic
 * runs — format, sign, decimal places and sane upper bound per field
 * class — and every mobile/CNIC/email field only accepts that type of
 * data (PK mobile 03XX-XXXXXXX, CNIC XXXXX-XXXXXXX-X, valid email),
 * normalised in place to the canonical form. All errors return together
 * (field + rule + format guidance). Runs as an interceptor so it
 * precedes the ValidationPipe.
 */
@Injectable()
export class NumericGuardInterceptor implements NestInterceptor {
  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const req = context.switchToHttp().getRequest();
    const urlPath: string = req?.url ?? req?.path ?? '';
    const errors = [
      ...validateNumericPayload(req?.body, urlPath),
      ...validateNumericPayload(req?.query, urlPath),
      ...validateTypedPayload(req?.body),
    ];
    if (errors.length > 0) throw new BadRequestException(errors);
    return next.handle();
  }
}
