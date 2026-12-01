import { Controller, Get } from '@nestjs/common';
import { Public } from './auth/decorators';

/** Public health probe for the host platform (Render health checks need a 2xx). */
@Controller('health')
export class HealthController {
  @Public()
  @Get()
  health() {
    return { status: 'ok', service: 'goldvault-api' };
  }
}
