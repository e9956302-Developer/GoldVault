import { Module } from '@nestjs/common';
import { CastCalculatorController } from './cast-calculator.controller';
import { CastCalculatorService } from './cast-calculator.service';

@Module({ controllers: [CastCalculatorController], providers: [CastCalculatorService] })
export class CastCalculatorModule {}
