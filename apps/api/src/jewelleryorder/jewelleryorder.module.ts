import { Module } from '@nestjs/common';
import { JewelleryOrderController } from './jewelleryorder.controller';
import { JewelleryOrderService } from './jewelleryorder.service';

@Module({ controllers: [JewelleryOrderController], providers: [JewelleryOrderService] })
export class JewelleryOrderModule {}
