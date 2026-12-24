import { Global, Module } from '@nestjs/common';
import { NumberingService } from './numbering/numbering.service';
import { CountersService } from './counters/counters.service';
import { AdminCountersController, CountersController } from './counters/counters.controller';
import { PartiesService } from './parties/parties.service';
import { PartiesController } from './parties/parties.controller';
import { PartyTypesService } from './parties/party-types.service';
import { PartyTypesController } from './parties/party-types.controller';
import { OpeningsService } from './openings/openings.service';
import { OpeningsController } from './openings/openings.controller';
import { ProductsService } from './products/products.service';
import { ProductsController, ProductCategoriesController } from './products/products.controller';

@Global()
@Module({
  controllers: [CountersController, AdminCountersController, PartiesController, PartyTypesController, OpeningsController, ProductsController, ProductCategoriesController],
  providers: [NumberingService, CountersService, PartiesService, PartyTypesService, OpeningsService, ProductsService],
  exports: [NumberingService],
})
export class FoundationModule {}
