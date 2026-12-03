import { Body, Controller, Get, Post, Req } from '@nestjs/common';
import { IsEmail, IsOptional, IsString, MinLength } from 'class-validator';
import { Request } from 'express';
import { AuthService } from './auth.service';
import { CurrentUser, Public } from './decorators';
import { AuthedUser } from './auth.types';

class LoginDto {
  @IsEmail() email: string;
  @IsString() @MinLength(1) password: string;
  @IsOptional() @IsString() totpCode?: string;
}
class TotpConfirmDto {
  @IsString() secret: string;
  @IsString() code: string;
}
class LabelDeviceDto {
  @IsString() deviceId: string;
  @IsString() @MinLength(1) label: string;
}

@Controller('auth')
export class AuthController {
  constructor(private readonly auth: AuthService) {}

  @Public()
  @Post('login')
  login(@Body() dto: LoginDto, @Req() req: Request) {
    return this.auth.login(dto.email, dto.password, dto.totpCode, {
      ip: req.ip ?? null,
      userAgent: req.headers['user-agent'] ?? null,
      deviceToken: (req.headers['x-device-token'] as string) ?? null,
    });
  }

  @Post('logout')
  logout(@CurrentUser() user: AuthedUser) {
    return this.auth.logout(user);
  }

  @Get('me')
  me(@CurrentUser() user: AuthedUser) {
    return user;
  }

  @Post('totp/enroll')
  totpEnroll(@CurrentUser() user: AuthedUser) {
    return this.auth.totpEnroll(user);
  }

  @Post('totp/confirm')
  totpConfirm(@CurrentUser() user: AuthedUser, @Body() dto: TotpConfirmDto) {
    return this.auth.totpConfirm(user, dto.secret, dto.code);
  }

  @Post('totp/recovery-codes')
  recoveryCodes(@CurrentUser() user: AuthedUser) {
    return this.auth.generateRecoveryCodes(user);
  }

  @Post('device/label')
  labelDevice(@CurrentUser() user: AuthedUser, @Body() dto: LabelDeviceDto) {
    return this.auth.labelDevice(user, dto.deviceId, dto.label);
  }
}
