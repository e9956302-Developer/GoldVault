import { Module } from '@nestjs/common';
import { NumberingService } from '../numbering/numbering.service';
import { PartyBalanceTransfersController } from './party-balance-transfers.controller';
import { PartyBalanceTransfersService } from './party-balance-transfers.service';

/** Db/Audit/Posting are global modules; NumberingService is
 *  stateless, provided here so this lane touches no shared module. */
@Module({
  controllers: [PartyBalanceTransfersController],
  providers: [PartyBalanceTransfersService, NumberingService],
})
export class PartyBalanceTransfersModule {}
