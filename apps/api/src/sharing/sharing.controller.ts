import { Body, Controller, Get, Param, Post, Query, Res } from '@nestjs/common';
import { IsBoolean, IsIn, IsOptional, IsString } from 'class-validator';
import { Response } from 'express';
import { SharingService } from './sharing.service';
import { CurrentUser } from '../auth/decorators';
import { AuthedUser } from '../auth/auth.types';

class SettingsDto {
  @IsOptional() @IsBoolean() shareWithinCompany?: boolean;
  @IsOptional() @IsBoolean() shareCrossCompany?: boolean;
  @IsOptional() @IsBoolean() shareWatermark?: boolean;
}
class FlagDto {
  @IsString() productId: string;
  @IsIn(['within', 'cross']) scope: 'within' | 'cross';
  @IsBoolean() shared: boolean;
  @IsOptional() @IsString() category?: string;
}
class GrantDto {
  @IsString() companyId: string;
  @IsBoolean() canShareOut: boolean;
  @IsBoolean() canReceiveIn: boolean;
}

@Controller('sharing')
export class SharingController {
  constructor(private readonly svc: SharingService) {}

  @Get('settings')
  settings(@CurrentUser() user: AuthedUser) { return this.svc.companySettings(user); }
  @Post('settings')
  updateSettings(@CurrentUser() user: AuthedUser, @Body() dto: SettingsDto) { return this.svc.updateCompanySettings(user, dto); }
  @Post('flag')
  flag(@CurrentUser() user: AuthedUser, @Body() dto: FlagDto) { return this.svc.flag(user, dto); }
  @Get('library')
  library(@CurrentUser() user: AuthedUser, @Query('category') category?: string) { return this.svc.library(user, category); }
  @Get('library/:productId/photo')
  async libraryPhoto(@CurrentUser() user: AuthedUser, @Param('productId') productId: string, @Res() res: Response) {
    const photo = await this.svc.libraryPhoto(user, productId);
    res.setHeader('Content-Type', photo.mimeType);
    res.setHeader('Content-Disposition', `inline; filename="${photo.fileName}"`);
    if (photo.watermark) res.setHeader('X-Design-Source', photo.watermark);
    res.send(photo.data);
  }
  @Post('import')
  importCard(@CurrentUser() user: AuthedUser, @Body() dto: { productId: string }) { return this.svc.importCard(user, dto.productId); }
  @Get('grants')
  listGrants(@CurrentUser() user: AuthedUser) { return this.svc.listGrants(user); }
  @Post('grants')
  setGrant(@CurrentUser() user: AuthedUser, @Body() dto: GrantDto) { return this.svc.setGrant(user, dto); }
  @Get('activity')
  activity(@CurrentUser() user: AuthedUser) { return this.svc.activity(user); }
}
