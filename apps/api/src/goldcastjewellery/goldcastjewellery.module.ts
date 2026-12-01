import { Module } from '@nestjs/common';
import { GoldCastJewelleryController } from './goldcastjewellery.controller';
import { GoldCastJewelleryService } from './goldcastjewellery.service';

@Module({ controllers: [GoldCastJewelleryController], providers: [GoldCastJewelleryService] })
export class GoldCastJewelleryModule {}
