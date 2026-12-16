import { Module } from '@nestjs/common';
import { PrintingController } from './printing.controller';
import { PrintingService } from './printing.service';
import { AttachmentsModule } from '../attachments/attachments.module';

@Module({
  // AttachmentsModule exports StorageService — the print frame embeds
  // the company logo from attachment storage as a data URI.
  imports: [AttachmentsModule],
  controllers: [PrintingController],
  providers: [PrintingService],
})
export class PrintingModule {}
