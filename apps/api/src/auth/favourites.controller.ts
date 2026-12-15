import { Body, Controller, Delete, Get, Post, Put } from '@nestjs/common';
import { IsArray, IsOptional, IsString, MaxLength } from 'class-validator';
import { FavouritesService } from './favourites.service';
import { CurrentUser } from './decorators';
import { AuthedUser } from './auth.types';

class FavouriteDto {
  /** Side-menu href, e.g. '/gold-cast' (a page_key alias also works). */
  @IsOptional() @IsString() @MaxLength(120) href?: string;
  @IsOptional() @IsString() @MaxLength(120) page_key?: string;
  @IsOptional() @IsString() @MaxLength(120) pageKey?: string;
}

class ReorderFavouritesDto {
  @IsArray() @IsString({ each: true }) hrefs: string[];
}

/**
 * Sidebar favourites (owner plan 15 Dec 2026). Under /auth so every
 * panel (SaaS Admin / Owner / Employee) shares it and the subscription
 * gate allowlists it like the rest of the account surface. Scoped to
 * the signed-in account only; grant-filtered server-side.
 */
@Controller('auth/favourites')
export class FavouritesController {
  constructor(private readonly favourites: FavouritesService) {}

  @Get()
  list(@CurrentUser() user: AuthedUser) {
    return this.favourites.list(user);
  }

  @Post()
  pin(@CurrentUser() user: AuthedUser, @Body() dto: FavouriteDto) {
    return this.favourites.pin(user, dto.href ?? dto.page_key ?? dto.pageKey ?? '');
  }

  @Post('unpin')
  unpin(@CurrentUser() user: AuthedUser, @Body() dto: FavouriteDto) {
    return this.favourites.unpin(user, dto.href ?? dto.page_key ?? dto.pageKey ?? '');
  }

  @Delete()
  remove(@CurrentUser() user: AuthedUser, @Body() dto: FavouriteDto) {
    return this.favourites.unpin(user, dto?.href ?? dto?.page_key ?? dto?.pageKey ?? '');
  }

  @Put('order')
  reorder(@CurrentUser() user: AuthedUser, @Body() dto: ReorderFavouritesDto) {
    return this.favourites.reorder(user, dto.hrefs);
  }
}
