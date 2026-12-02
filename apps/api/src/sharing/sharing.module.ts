import { Module } from '@nestjs/common';
import { SharingController } from './sharing.controller';
import { SharingService } from './sharing.service';
import { AttachmentsModule } from '../attachments/attachments.module';

@Module({ imports: [AttachmentsModule], controllers: [SharingController], providers: [SharingService] })
export class SharingModule {}
