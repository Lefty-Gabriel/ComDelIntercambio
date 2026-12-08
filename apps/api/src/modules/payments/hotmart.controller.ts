import {
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  UseGuards,
} from '@nestjs/common';
import type { AuthenticatedUser } from '../auth/auth.types.js';
import { CurrentUser } from '../auth/decorators/current-user.decorator.js';
import { Roles } from '../auth/decorators/roles.decorator.js';
import { JwtAuthGuard } from '../auth/jwt-auth.guard.js';
import { RolesGuard } from '../auth/roles.guard.js';
import { HotmartService, SaveHotmartOfferDto } from './hotmart.service.js';

@Controller('payments/hotmart')
export class HotmartController {
  constructor(private readonly hotmart: HotmartService) {}

  @Get('catalog')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('estudiante')
  catalog(@CurrentUser() user: AuthenticatedUser) {
    return this.hotmart.catalog(user.id);
  }

  @Post('webhook')
  @HttpCode(200)
  webhook(
    @Headers('x-hotmart-hottok') token: string | undefined,
    @Body() payload: unknown,
  ) {
    return this.hotmart.receive(token, payload);
  }
}

@Controller('admin/courses/:courseId/hotmart')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('admin')
export class HotmartAdminController {
  constructor(private readonly hotmart: HotmartService) {}

  @Get()
  configuration(@Param('courseId', ParseUUIDPipe) courseId: string) {
    return this.hotmart.configuration(courseId);
  }

  @Put()
  save(
    @Param('courseId', ParseUUIDPipe) courseId: string,
    @Body() input: SaveHotmartOfferDto,
  ) {
    return this.hotmart.save(courseId, input);
  }
}
