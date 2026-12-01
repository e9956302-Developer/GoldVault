import { Module } from '@nestjs/common';
import { GoldCashController } from './goldcash.controller';
import { GoldCashService } from './goldcash.service';

@Module({ controllers: [GoldCashController], providers: [GoldCashService] })
export class GoldCashModule {}
