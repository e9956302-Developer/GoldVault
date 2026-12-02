import { Module } from '@nestjs/common';
import { ReadyMadeSalesController } from './readymadesales.controller';
import { ReadyMadeSalesService } from './readymadesales.service';

@Module({ controllers: [ReadyMadeSalesController], providers: [ReadyMadeSalesService] })
export class ReadyMadeSalesModule {}
