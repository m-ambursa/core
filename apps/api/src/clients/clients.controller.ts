import { BadRequestException, Body, Controller, Get, Param, Patch, Post, Query } from '@nestjs/common';
import { AuthUser, CurrentUser, MANAGEMENT, Roles } from '../common/decorators';
import { ClientDto } from './clients.dto';
import { ClientsService } from './clients.service';

/** Web addresses for client records. The work is in ClientsService. */
@Controller('clients')
export class ClientsController {
  constructor(private clients: ClientsService) {}

  @Get()
  @Roles(...MANAGEMENT)
  list(@Query('search') search?: string) {
    return this.clients.list(search);
  }

  @Get(':id')
  @Roles(...MANAGEMENT)
  get(@Param('id') id: string) {
    return this.clients.get(id);
  }

  @Post()
  @Roles(...MANAGEMENT)
  create(@Body() dto: ClientDto, @CurrentUser() user: AuthUser) {
    if (!dto.name) throw new BadRequestException('Enter the company name.');
    return this.clients.create(dto, user);
  }

  @Patch(':id')
  @Roles(...MANAGEMENT)
  update(@Param('id') id: string, @Body() dto: ClientDto, @CurrentUser() user: AuthUser) {
    return this.clients.update(id, dto, user);
  }
}
