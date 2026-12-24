import { Module } from '@nestjs/common';
import { ReadyMadeSalesController } from './readymadesales.controller';
import { ReadyMadeSalesService } from './readymadesales.service';
import { CounterStockTransfersController } from '../stock-transfers/counter-stock-transfers.controller';
import { CounterStockTransfersService } from '../stock-transfers/counter-stock-transfers.service';

@Module({
  controllers: [ReadyMadeSalesController, CounterStockTransfersController],
  providers: [ReadyMadeSalesService, CounterStockTransfersService],
})
export class ReadyMadeSalesModule {}
