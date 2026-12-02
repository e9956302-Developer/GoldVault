import { Body, Controller, Get, Param, Post, Query, Res } from '@nestjs/common';
import { IsBoolean, IsIn, IsOptional, IsString } from 'class-validator';
import { Response } from 'express';
import { PrintingService } from './printing.service';
import { CurrentUser } from '../auth/decorators';
import { AuthedUser } from '../auth/auth.types';

class SaveTemplateDto {
  @IsOptional() @IsString() id?: string;
  @IsString() docType: string;
  @IsString() name: string;
  @IsString() htmlBody: string;
  @IsOptional() @IsString() css?: string;
  @IsOptional() @IsIn(['A4', 'A5', 'thermal80']) paperSize?: string;
  @IsOptional() @IsBoolean() isActive?: boolean;
}

@Controller('print')
export class PrintingController {
  constructor(private readonly svc: PrintingService) {}

  @Get('templates')
  listTemplates(@CurrentUser() user: AuthedUser, @Query('docType') docType?: string) {
    return this.svc.listTemplates(user, docType);
  }
  @Post('templates')
  saveTemplate(@CurrentUser() user: AuthedUser, @Body() dto: SaveTemplateDto) { return this.svc.saveTemplate(user, dto); }

  @Get('voucher/:docType/:docId')
  async voucher(@CurrentUser() user: AuthedUser, @Param('docType') docType: string,
                @Param('docId') docId: string, @Query('format') format: string | undefined,
                @Res() res: Response) {
    if (format === 'pdf') {
      const pdf = await this.svc.renderVoucherPdf(user, docType, docId);
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', `inline; filename="${docType}-${docId}.pdf"`);
      res.send(pdf);
      return;
    }
    const { html } = await this.svc.renderVoucher(user, docType, docId);
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.send(html);
  }
}
