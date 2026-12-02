import { Module } from '@nestjs/common';
import { OldGoldPurchaseController } from './oldgoldpurchase.controller';
import { OldGoldPurchaseService } from './oldgoldpurchase.service';

@Module({ controllers: [OldGoldPurchaseController], providers: [OldGoldPurchaseService] })
export class OldGoldPurchaseModule {}
