import { Controller, Get, Query } from '@nestjs/common';
import { Public } from '../auth/decorators';
import { MarketService } from './market.service';

/** Public market rates for the landing page (REQ-126) — no sign-in needed. */
@Controller('market')
export class MarketController {
  constructor(private readonly market: MarketService) {}

  @Public()
  @Get('rates')
  rates() {
    return this.market.getRates();
  }

  @Public()
  @Get('history')
  history(@Query('range') range = 'daily') {
    return this.market.getHistory(range);
  }
}
