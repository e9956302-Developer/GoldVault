import { Body, Controller, Delete, Get, Param, Post, Query, Res, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { IsOptional, IsString } from 'class-validator';
import { Response } from 'express';
import { AttachmentsService } from './attachments.service';
import { CurrentUser } from '../auth/decorators';
import { AuthedUser } from '../auth/auth.types';

class UploadDto {
  @IsString() entityTable: string;
  @IsString() entityId: string;
  @IsOptional() @IsString() kind?: string;
  @IsOptional() @IsString() caption?: string;
}
class DeleteDto { @IsString() reason: string; }

@Controller('attachments')
export class AttachmentsController {
  constructor(private readonly svc: AttachmentsService) {}

  @Post()
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 10 * 1024 * 1024 } }))
  upload(@CurrentUser() user: AuthedUser, @Body() dto: UploadDto, @UploadedFile() file: any) {
    return this.svc.upload(user, dto, file);
  }
  @Get()
  list(@CurrentUser() user: AuthedUser, @Query('entityTable') entityTable: string, @Query('entityId') entityId: string) {
    return this.svc.list(user, entityTable, entityId);
  }
  @Get(':id/file')
  async download(@CurrentUser() user: AuthedUser, @Param('id') id: string, @Res() res: Response) {
    const file = await this.svc.download(user, id);
    res.setHeader('Content-Type', file.mimeType);
    res.setHeader('Content-Disposition', `inline; filename="${file.fileName}"`);
    res.send(file.data);
  }
  @Delete(':id')
  remove(@CurrentUser() user: AuthedUser, @Param('id') id: string, @Body() dto: DeleteDto) {
    return this.svc.remove(user, id, dto.reason);
  }
  @Post(':id/restore')
  restore(@CurrentUser() user: AuthedUser, @Param('id') id: string) {
    return this.svc.restore(user, id);
  }
}
