import 'reflect-metadata';
import { BadRequestException, ValidationPipe } from '@nestjs/common';
import { NumericGuardInterceptor } from './common/numeric-guard.interceptor';
import { numericFieldLabel } from './common/validate';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';

async function bootstrap() {
  const app = await NestFactory.create(AppModule);
  // The web app is served from a different origin than the API, so CORS must
  // be enabled or the browser blocks every call ("Failed to fetch" on the
  // login screen). Auth is a Bearer token (not cookies), so reflecting the
  // request origin is safe; CORS_ORIGINS (comma-separated) can lock it down.
  const corsOrigins = (process.env.CORS_ORIGINS ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  app.enableCors({
    origin: corsOrigins.length > 0 ? corsOrigins : true,
    credentials: true,
    allowedHeaders: ['Content-Type', 'Authorization', 'x-device-token'],
    methods: ['GET', 'POST', 'PATCH', 'PUT', 'DELETE', 'OPTIONS'],
  });
  app.setGlobalPrefix('api');
  // Numeric checks everywhere (owner, 16 Dec 2026): guard runs before the
  // DTO pipe; DTO errors name the field + rule and arrive all together.
  app.useGlobalInterceptors(new NumericGuardInterceptor());
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      transform: true,
      exceptionFactory: (errors) => {
        const messages: string[] = [];
        const collect = (list: typeof errors, prefix: string) => {
          for (const e of list) {
            const label = `${prefix}${numericFieldLabel(e.property)}`;
            for (const [rule, message] of Object.entries(e.constraints ?? {})) {
              if (rule === 'isNumberString' || rule === 'isNumber') messages.push(`${label} must be a number`);
              else if (rule === 'isInt') messages.push(`${label} must be a whole number`);
              else messages.push(message.replace(e.property, label));
            }
            if (e.children?.length) collect(e.children, prefix);
          }
        };
        collect(errors, '');
        return new BadRequestException(messages.length ? messages : ['Invalid request']);
      },
    }),
  );
  const port = Number(process.env.PORT ?? 3001);
  await app.listen(port);
  // eslint-disable-next-line no-console
  console.log(`GoldVault API listening on :${port}`);
}
bootstrap();
