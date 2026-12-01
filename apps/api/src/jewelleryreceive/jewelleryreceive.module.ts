import { Module } from '@nestjs/common';
import { JewelleryReceiveController } from './jewelleryreceive.controller';
import { JewelleryReceiveService } from './jewelleryreceive.service';

@Module({ controllers: [JewelleryReceiveController], providers: [JewelleryReceiveService] })
export class JewelleryReceiveModule {}
