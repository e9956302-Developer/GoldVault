import { Module } from '@nestjs/common';
import { MeltingController } from './melting.controller';
import { MeltingService } from './melting.service';

@Module({ controllers: [MeltingController], providers: [MeltingService] })
export class MeltingModule {}
