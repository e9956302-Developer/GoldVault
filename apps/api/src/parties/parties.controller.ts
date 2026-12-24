import { Body, Controller, Delete, Get, Param, Patch, Post, Query } from '@nestjs/common';
import { IsArray, IsBoolean, IsIn, IsNumberString, IsOptional, IsString, IsUUID, MinLength, ValidateNested } from 'class-validator';
import { Type } from 'class-transformer';
import { PartiesService } from './parties.service';
import { CurrentUser } from '../auth/decorators';
import { AuthedUser } from '../auth/auth.types';

class PartyOpeningDto {
  @IsOptional() @IsNumberString() gold?: string;
  @IsOptional() @IsNumberString() amount?: string;
  @IsOptional() @IsIn(['party_owes', 'we_owe']) direction?: 'party_owes' | 'we_owe';
  @IsOptional() @IsUUID() counterId?: string;
}

class PartyDto {
  @IsString() @MinLength(1) name: string;
  @IsOptional() @IsString() mobile?: string;
  @IsOptional() @IsString() cnic?: string;
  @IsOptional() @IsString() address?: string;
  @IsOptional() @IsBoolean() is_customer?: boolean;
  @IsOptional() @IsBoolean() is_vendor?: boolean;
  @IsOptional() @IsBoolean() is_refiner?: boolean;
  @IsOptional() @IsBoolean() is_bullion_dealer?: boolean;
  // Party Types (owner, 16 Dec 2026): when present the party's types
  // become exactly these and the role flags sync from them; when
  // absent, flags alone drive the system-type joins (legacy).
  @IsOptional() @IsArray() @IsUUID('all', { each: true }) type_ids?: string[];
  @IsOptional() @ValidateNested() @Type(() => PartyOpeningDto) opening?: PartyOpeningDto;
}
class DeleteDto {
  @IsString() @MinLength(3) reason: string;
}

@Controller('parties')
export class PartiesController {
  constructor(private readonly parties: PartiesService) {}

  @Get()
  list(@CurrentUser() user: AuthedUser, @Query('search') search = '', @Query('limit') limit = '50', @Query('offset') offset = '0', @Query('deleted') deleted = '', @Query('picker') picker = '') {
    return this.parties.list(user, search, Math.min(Number(limit) || 50, 10000), Number(offset) || 0, deleted === '1', picker === '1');
  }
  @Get(':id/balance')
  balance(@CurrentUser() user: AuthedUser, @Param('id') id: string,
          @Query('counterId') counterId?: string, @Query('counterSessionId') counterSessionId?: string,
          @Query('branchId') branchId?: string) {
    return this.parties.balancePreview(user, id, { counterId, counterSessionId, branchId });
  }
  @Get('summary')
  summary(@CurrentUser() user: AuthedUser) {
    return this.parties.summary(user);
  }
  @Post()
  create(@CurrentUser() user: AuthedUser, @Body() dto: PartyDto) {
    return this.parties.create(user, dto as any);
  }
  @Patch(':id')
  update(@CurrentUser() user: AuthedUser, @Param('id') id: string, @Body() dto: Partial<PartyDto>) {
    return this.parties.update(user, id, dto as any);
  }
  @Delete(':id')
  softDelete(@CurrentUser() user: AuthedUser, @Param('id') id: string, @Body() dto: DeleteDto) {
    return this.parties.softDelete(user, id, dto.reason);
  }
  @Post(':id/restore')
  restore(@CurrentUser() user: AuthedUser, @Param('id') id: string) {
    return this.parties.restore(user, id);
  }
  @Get(':id/history')
  history(@CurrentUser() user: AuthedUser, @Param('id') id: string) {
    return this.parties.history(user, id);
  }
}
