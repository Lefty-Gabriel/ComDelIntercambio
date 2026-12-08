import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import {
  HotmartAdminController,
  HotmartController,
} from './hotmart.controller.js';
import { HotmartService } from './hotmart.service.js';

@Module({
  imports: [AuthModule],
  controllers: [HotmartController, HotmartAdminController],
  providers: [HotmartService],
})
export class HotmartModule {}
