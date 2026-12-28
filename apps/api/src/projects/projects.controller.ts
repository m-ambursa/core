import { BadRequestException, Body, Controller, Get, Param, Patch, Post } from '@nestjs/common';
import { AuthUser, CurrentUser, MANAGEMENT, Roles } from '../common/decorators';
import { MilestoneDto, ProjectDto } from './projects.dto';
import { ProjectsService } from './projects.service';

/** Web addresses for projects and milestones. The work is in ProjectsService. */
@Controller('projects')
export class ProjectsController {
  constructor(private projects: ProjectsService) {}

  @Get()
  // GET the list.
  list(@CurrentUser() user: AuthUser) {
    return this.projects.list(user);
  }

  @Get(':id')
  // GET one project.
  get(@Param('id') id: string, @CurrentUser() user: AuthUser) {
    return this.projects.get(id, user);
  }

  @Post()
  @Roles(...MANAGEMENT)
  // POST a new project.
  create(@Body() dto: ProjectDto, @CurrentUser() user: AuthUser) {
    // Client and name are required.
    if (!dto.clientId || !dto.name)
      throw new BadRequestException('Choose a client and enter a project name.');
    return this.projects.create(dto, user);
  }

  @Patch(':id')
  @Roles(...MANAGEMENT)
  // PATCH a project.
  update(@Param('id') id: string, @Body() dto: ProjectDto, @CurrentUser() user: AuthUser) {
    return this.projects.update(id, dto, user);
  }

  @Post(':id/milestones')
  @Roles(...MANAGEMENT)
  // POST a milestone.
  milestone(@Param('id') id: string, @Body() dto: MilestoneDto, @CurrentUser() user: AuthUser) {
    return this.projects.addMilestone(id, dto, user);
  }
}
