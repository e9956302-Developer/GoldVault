import { Global, Module } from '@nestjs/common';
import { NumberingService } from './numbering/numbering.service';
import { CountersService } from './counters/counters.service';
import { CountersController } from './counters/counters.controller';
import { PartiesService } from './parties/parties.service';
import { PartiesController } from './parties/parties.controller';
import { OpeningsService } from './openings/openings.service';
import { OpeningsController } from './openings/openings.controller';

@Global()
@Module({
  controllers: [CountersController, PartiesController, OpeningsController],
  providers: [NumberingService, CountersService, PartiesService, OpeningsService],
  exports: [NumberingService],
})
export class FoundationModule {}
