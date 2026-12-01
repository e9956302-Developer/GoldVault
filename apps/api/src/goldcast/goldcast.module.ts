import { Module } from '@nestjs/common';
import { GoldCastController } from './goldcast.controller';
import { GoldCastService } from './goldcast.service';

@Module({ controllers: [GoldCastController], providers: [GoldCastService] })
export class GoldCastModule {}
