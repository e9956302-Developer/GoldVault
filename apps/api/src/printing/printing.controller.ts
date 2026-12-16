import { Body, Controller, Delete, Get, Param, Post, Query, Res } from '@nestjs/common';
import { IsBoolean, IsIn, IsOptional, IsString, MinLength } from 'class-validator';
import { Response } from 'express';
import { PrintingService } from './printing.service';
import { CurrentUser } from '../auth/decorators';
import { AuthedUser } from '../auth/auth.types';

class DeleteTemplateDto {
  @IsString() @MinLength(1) reason: string;
}
class SaveTemplateDto {
  @IsOptional() @IsString() id?: string;
  @IsString() docType: string;
  @IsString() name: string;
  @IsString() htmlBody: string;
  @IsOptional() @IsString() css?: string;
  @IsOptional() @IsIn(['A4', 'A5', 'thermal80']) paperSize?: string;
  @IsOptional() @IsBoolean() isActive?: boolean;
  @IsOptional() @IsString() branchId?: string;
}

@Controller('print')
export class PrintingController {
  constructor(private readonly svc: PrintingService) {}

  @Get('templates')
  listTemplates(@CurrentUser() user: AuthedUser, @Query('docType') docType?: string, @Query('deleted') deleted?: string, @Query('branchId') branchId?: string) {
    return this.svc.listTemplates(user, docType, deleted === '1', branchId);
  }
  @Get('templates/:id')
  getTemplate(@CurrentUser() user: AuthedUser, @Param('id') id: string) { return this.svc.getTemplate(user, id); }
  @Post('templates')
  saveTemplate(@CurrentUser() user: AuthedUser, @Body() dto: SaveTemplateDto) { return this.svc.saveTemplate(user, dto); }
  @Delete('templates/:id')
  deleteTemplate(@CurrentUser() user: AuthedUser, @Param('id') id: string, @Body() dto: DeleteTemplateDto) {
    return this.svc.deleteTemplate(user, id, dto.reason);
  }
  @Post('templates/:id/restore')
  restoreTemplate(@CurrentUser() user: AuthedUser, @Param('id') id: string) { return this.svc.restoreTemplate(user, id); }
  @Post('templates/:id/restore-sample')
  restoreSampleTemplate(@CurrentUser() user: AuthedUser, @Param('id') id: string) { return this.svc.restoreSampleTemplate(user, id); }

  @Get('data/:docType/:docId')
  printData(@CurrentUser() user: AuthedUser, @Param('docType') docType: string, @Param('docId') docId: string,
            @Query('paper') paper?: string) {
    return this.svc.printData(user, docType, docId, paper);
  }

  // ?paper=thermal80|A5|A4 overrides the template's paper for this render
  // (print popup Thermal default + A5 tab); invalid values are a 400 from
  // the service. Applies to the PDF exactly as to the HTML.
  @Get('voucher/:docType/:docId')
  async voucher(@CurrentUser() user: AuthedUser, @Param('docType') docType: string,
                @Param('docId') docId: string, @Query('format') format: string | undefined,
                @Query('paper') paper: string | undefined,
                @Res() res: Response) {
    if (format === 'pdf') {
      const pdf = await this.svc.renderVoucherPdf(user, docType, docId, paper);
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', `inline; filename="${docType}-${docId}.pdf"`);
      res.send(pdf);
      return;
    }
    const { html } = await this.svc.renderVoucher(user, docType, docId, paper);
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.send(html);
  }
}
