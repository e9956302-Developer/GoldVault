import { Body, Controller, Get, Param, Patch, Post, Req } from '@nestjs/common';
import { IsEmail, IsOptional, IsString, MaxLength, MinLength } from 'class-validator';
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
class RefreshDto {
  @IsString() @MinLength(1) refreshToken: string;
}
class UpdateProfileDto {
  @IsOptional() @IsString() @MaxLength(120) name?: string;
  @IsOptional() @IsString() @MaxLength(120) fullName?: string;
  @IsOptional() @IsString() @MaxLength(30) phone?: string | null;
  // Light/Dark mode (owner, 16 Dec 2026): 'light' | 'dark', validated
  // in the service so the error names the allowed values.
  @IsOptional() @IsString() @MaxLength(10) uiMode?: string;
}
class ChangePasswordDto {
  @IsString() @MinLength(1) currentPassword: string;
  @IsString() @MinLength(8) newPassword: string;
  @IsOptional() @IsString() confirmPassword?: string;
}
class TotpResetStartDto {
  @IsString() @MinLength(1) currentPassword: string;
  @IsOptional() @IsString() totpCode?: string;
}
class TotpResetConfirmDto {
  @IsOptional() @IsString() secret?: string;
  @IsString() @MinLength(1) code: string;
}

function ctxOf(req: Request) {
  return { ip: req.ip ?? null, userAgent: req.headers['user-agent'] ?? null };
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
  logout(@CurrentUser() user: AuthedUser, @Req() req: Request) {
    return this.auth.logout(user, ctxOf(req));
  }

  @Public()
  @Post('refresh')
  refresh(@Body() dto: RefreshDto, @Req() req: Request) {
    return this.auth.refresh(dto.refreshToken, {
      ip: req.ip ?? null,
      userAgent: req.headers['user-agent'] ?? null,
      deviceToken: (req.headers['x-device-token'] as string) ?? null,
    });
  }

  @Get('sessions')
  sessions(@CurrentUser() user: AuthedUser) {
    return this.auth.mySessions(user);
  }

  @Post('sessions/:id/revoke')
  revokeSession(@CurrentUser() user: AuthedUser, @Param('id') id: string) {
    return this.auth.revokeSession(user, id);
  }

  @Get('me')
  me(@CurrentUser() user: AuthedUser) {
    return this.auth.me(user);
  }

  @Get('profile')
  profile(@CurrentUser() user: AuthedUser) {
    return this.auth.myProfile(user);
  }

  @Patch('profile')
  updateProfile(@CurrentUser() user: AuthedUser, @Body() dto: UpdateProfileDto, @Req() req: Request) {
    return this.auth.updateProfile(user, dto, ctxOf(req));
  }

  @Post(['change-password', 'reset-password'])
  changePassword(@CurrentUser() user: AuthedUser, @Body() dto: ChangePasswordDto, @Req() req: Request) {
    return this.auth.changePassword(user, dto, ctxOf(req));
  }

  @Post('totp/reset/start')
  totpResetStart(@CurrentUser() user: AuthedUser, @Body() dto: TotpResetStartDto, @Req() req: Request) {
    return this.auth.totpResetStart(user, dto, ctxOf(req));
  }

  @Post('totp/reset/confirm')
  totpResetConfirm(@CurrentUser() user: AuthedUser, @Body() dto: TotpResetConfirmDto, @Req() req: Request) {
    return this.auth.totpResetConfirm(user, dto, ctxOf(req));
  }

  @Post('totp/reset/cancel')
  totpResetCancel(@CurrentUser() user: AuthedUser) {
    return this.auth.totpResetCancel(user);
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
