import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { ConfigModule } from '@nestjs/config';
import { DbModule } from './db/db.module';
import { AuditModule } from './audit/audit.module';
import { AuthModule } from './auth/auth.module';
import { ModulesModule } from './modules/modules.module';
import { FoundationModule } from './foundation.module';
import { HealthController } from './health.controller';
import { PostingModule } from './posting/posting.module';
import { GoldCashModule } from './goldcash/goldcash.module';
import { GoldCastModule } from './goldcast/goldcast.module';
import { GoldCastJewelleryModule } from './goldcastjewellery/goldcastjewellery.module';
import { JewelleryOrderModule } from './jewelleryorder/jewelleryorder.module';
import { JewelleryReceiveModule } from './jewelleryreceive/jewelleryreceive.module';
import { ExpensesModule } from './expenses/expenses.module';
import { ConversionsModule } from './conversions/conversions.module';
import { AuthGuard } from './auth/auth.guard';

@Module({
  imports: [ConfigModule.forRoot({ isGlobal: true }), DbModule, AuditModule, AuthModule, ModulesModule, FoundationModule, PostingModule, GoldCashModule, GoldCastModule, GoldCastJewelleryModule, JewelleryOrderModule, JewelleryReceiveModule, ExpensesModule, ConversionsModule],
  controllers: [HealthController],
  providers: [{ provide: APP_GUARD, useClass: AuthGuard }],
})
export class AppModule {}
