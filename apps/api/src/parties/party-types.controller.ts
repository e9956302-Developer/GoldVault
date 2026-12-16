import { Body, Controller, Delete, Get, Param, Patch, Post, Query } from '@nestjs/common';
import { IsOptional, IsString, MinLength } from 'class-validator';
import { PartyTypesService } from './party-types.service';
import { CurrentUser } from '../auth/decorators';
import { AuthedUser } from '../auth/auth.types';

class PartyTypeDto {
  @IsString() @MinLength(1) name: string;
  @IsOptional() @IsString() code?: string | null;
}
class PartyTypeUpdateDto {
  @IsOptional() @IsString() @MinLength(1) name?: string;
  @IsOptional() @IsString() code?: string | null;
}
class DeleteDto {
  @IsString() @MinLength(3) reason: string;
}

@Controller('party-types')
export class PartyTypesController {
  constructor(private readonly partyTypes: PartyTypesService) {}

  @Get()
  list(@CurrentUser() user: AuthedUser, @Query('search') search = '', @Query('deleted') deleted = '') {
    return this.partyTypes.list(user, search, deleted === '1' || deleted === 'true');
  }
  @Get('summary')
  summary(@CurrentUser() user: AuthedUser) {
    return this.partyTypes.summary(user);
  }
  @Post()
  create(@CurrentUser() user: AuthedUser, @Body() dto: PartyTypeDto) {
    return this.partyTypes.create(user, dto);
  }
  @Patch(':id')
  update(@CurrentUser() user: AuthedUser, @Param('id') id: string, @Body() dto: PartyTypeUpdateDto) {
    return this.partyTypes.update(user, id, dto);
  }
  @Delete(':id')
  softDelete(@CurrentUser() user: AuthedUser, @Param('id') id: string, @Body() dto: DeleteDto) {
    return this.partyTypes.softDelete(user, id, dto.reason);
  }
  @Post(':id/restore')
  restore(@CurrentUser() user: AuthedUser, @Param('id') id: string) {
    return this.partyTypes.restore(user, id);
  }
  @Get(':id/history')
  history(@CurrentUser() user: AuthedUser, @Param('id') id: string) {
    return this.partyTypes.history(user, id);
  }
}
