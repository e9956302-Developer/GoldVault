import { Module } from '@nestjs/common';
import { GoldRatesController } from './gold-rates.controller';
import { GoldRatesService } from './gold-rates.service';
import { AuditModule } from '../audit/audit.module';

@Module({
  imports: [AuditModule],
  controllers: [GoldRatesController],
  providers: [GoldRatesService],
})
export class GoldRatesModule {}
