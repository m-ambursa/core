import { Body, Controller, Get, HttpCode, Param, Post, Query } from '@nestjs/common';
import { ApprovalStatus } from '@prisma/client';
import { IsIn, IsOptional, IsString, MaxLength } from 'class-validator';
import { AuthUser, CurrentUser, FINANCE, MANAGEMENT, Roles } from '../common/decorators';
import { ApprovalsService } from './approvals.service';

class DecideDto {
  @IsIn(['APPROVE', 'REJECT']) decision: 'APPROVE' | 'REJECT';
  @IsOptional() @IsString() @MaxLength(1000) comment?: string;
}

/** Lists requests waiting for a decision, and records approve or reject. */
@Controller('approvals')
export class ApprovalsController {
  constructor(private approvals: ApprovalsService) {}

  @Get()
  @Roles(...MANAGEMENT)
  list(@CurrentUser() user: AuthUser, @Query('status') status?: ApprovalStatus) {
    return this.approvals.list(
      status && ['PENDING', 'APPROVED', 'REJECTED'].includes(status) ? status : undefined,
      user,
    );
  }

  @Post(':id/decide')
  @HttpCode(200)
  @Roles(...FINANCE)
  decide(@Param('id') id: string, @Body() dto: DecideDto, @CurrentUser() user: AuthUser) {
    return this.approvals.decide(id, dto.decision, dto.comment, user);
  }
}
