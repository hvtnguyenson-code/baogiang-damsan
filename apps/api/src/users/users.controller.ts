import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Query, Req, UseGuards } from '@nestjs/common';
import { UserDeletePreflightResponse, UserDeleteResponse, UserManagementListResponse, UserManagementRecord } from '@baogiang/contracts';
import { CsrfOriginGuard } from '../auth/csrf-origin.guard';
import { SessionAuthGuard } from '../auth/session-auth.guard';
import { AuthenticatedRequest } from '../auth/auth.types';
import { requestMeta } from '../auth/auth-http';
import { CapabilityGuard } from '../authorization/capability.guard';
import { CapabilityAuthorizationService } from '../authorization/capability-authorization.service';
import { RequireCapability, RequireCapabilities } from '../authorization/require-capability.decorator';
import { CreateUserDto } from './dto/create-user.dto';
import { SetSchoolRoleDto } from './dto/set-school-role.dto';
import { ListUsersDto } from './dto/list-users.dto';
import { UpdateUserDto } from './dto/update-user.dto';
import { ResetUserPasswordDto } from './dto/reset-user-password.dto';
import { UsersService } from './users.service';
import { UserDeleteService } from './user-delete.service';
import { DeleteUserDto } from './dto/delete-user.dto';

@Controller('users')
@RequireCapability('USER_MANAGE', { scope: 'SCHOOL_WIDE' })
export class UsersController {
  constructor(private readonly users: UsersService, private readonly userDelete: UserDeleteService,
    private readonly authorization: CapabilityAuthorizationService) {}

  @Get(':id/delete-preflight')
  @UseGuards(SessionAuthGuard, CapabilityGuard)
  deletePreflight(@Param('id', ParseUUIDPipe) id: string, @Req() request: AuthenticatedRequest): Promise<UserDeletePreflightResponse> {
    return this.userDelete.preflight(id, request.auth!.user.id);
  }

  @Delete(':id')
  @RequireCapabilities(
    { capabilityKey: 'USER_MANAGE', scope: 'SCHOOL_WIDE' },
    { capabilityKey: 'SYSTEM_ADMIN', scope: 'SCHOOL_WIDE' },
  )
  @UseGuards(SessionAuthGuard, CsrfOriginGuard, CapabilityGuard)
  delete(@Param('id', ParseUUIDPipe) id: string, @Body() dto: DeleteUserDto, @Req() request: AuthenticatedRequest): Promise<UserDeleteResponse> {
    return this.userDelete.delete(id, dto.confirmUsername, request.auth!.user.id, requestMeta(request));
  }

  @Get()
  @UseGuards(SessionAuthGuard, CapabilityGuard)
  list(@Query() query: ListUsersDto): Promise<UserManagementListResponse> { return this.users.list(query); }

  @Post()
  @UseGuards(SessionAuthGuard, CsrfOriginGuard, CapabilityGuard)
  create(@Body() dto: CreateUserDto, @Req() request: AuthenticatedRequest): Promise<UserManagementRecord> {
    return this.users.create(dto, request.auth!.user.id, requestMeta(request), this.authorization);
  }

  @Get(':id')
  @UseGuards(SessionAuthGuard, CapabilityGuard)
  get(@Param('id', new ParseUUIDPipe()) id: string): Promise<UserManagementRecord> { return this.users.get(id); }

  @Patch(':id')
  @UseGuards(SessionAuthGuard, CsrfOriginGuard, CapabilityGuard)
  update(@Param('id', new ParseUUIDPipe()) id: string, @Body() dto: UpdateUserDto, @Req() request: AuthenticatedRequest): Promise<UserManagementRecord> {
    return this.users.update(id, dto, request.auth!.user.id, requestMeta(request));
  }

  @Post(':id/school-role')
  @HttpCode(200)
  @RequireCapabilities(
    { capabilityKey: 'USER_MANAGE', scope: 'SCHOOL_WIDE' },
    { capabilityKey: 'CAPABILITY_GRANT', scope: 'SCHOOL_WIDE' },
  )
  @UseGuards(SessionAuthGuard, CsrfOriginGuard, CapabilityGuard)
  setSchoolRole(@Param('id', ParseUUIDPipe) id: string, @Body() dto: SetSchoolRoleDto, @Req() request: AuthenticatedRequest): Promise<UserManagementRecord> {
    return this.users.setSchoolRole(id, dto.schoolRole, dto.isTeachingStaff, request.auth!.user.id, requestMeta(request), this.authorization);
  }

  @Post(':id/activate')
  @HttpCode(200)
  @UseGuards(SessionAuthGuard, CsrfOriginGuard, CapabilityGuard)
  activate(@Param('id', new ParseUUIDPipe()) id: string, @Req() request: AuthenticatedRequest): Promise<UserManagementRecord> {
    return this.users.activate(id, request.auth!.user.id, requestMeta(request));
  }

  @Post(':id/activate-teacher')
  @HttpCode(200)
  @RequireCapabilities(
    { capabilityKey: 'USER_MANAGE', scope: 'SCHOOL_WIDE' },
    { capabilityKey: 'CAPABILITY_GRANT', scope: 'SCHOOL_WIDE' },
  )
  @UseGuards(SessionAuthGuard, CsrfOriginGuard, CapabilityGuard)
  activateTeacher(@Param('id', ParseUUIDPipe) id: string, @Req() request: AuthenticatedRequest): Promise<UserManagementRecord> {
    return this.users.activateTeacher(id, request.auth!.user.id, requestMeta(request), this.authorization);
  }

  @Post(':id/disable')
  @HttpCode(200)
  @UseGuards(SessionAuthGuard, CsrfOriginGuard, CapabilityGuard)
  disable(@Param('id', new ParseUUIDPipe()) id: string, @Req() request: AuthenticatedRequest): Promise<UserManagementRecord> {
    return this.users.disable(id, request.auth!.user.id, requestMeta(request));
  }

  // Password resets are more sensitive than routine user management.
  // The method-level requirements override the class metadata, so both
  // USER_MANAGE and SYSTEM_ADMIN must be listed explicitly (ALL semantics).
  @Post(':id/reset-password')
  @HttpCode(200)
  @RequireCapabilities(
    { capabilityKey: 'USER_MANAGE', scope: 'SCHOOL_WIDE' },
    { capabilityKey: 'SYSTEM_ADMIN', scope: 'SCHOOL_WIDE' },
  )
  @UseGuards(SessionAuthGuard, CsrfOriginGuard, CapabilityGuard)
  resetPassword(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ResetUserPasswordDto,
    @Req() request: AuthenticatedRequest,
  ): Promise<UserManagementRecord> {
    return this.users.resetPassword(id, dto, request.auth!.user.id, requestMeta(request));
  }

  @Post(':id/unlock')
  @HttpCode(200)
  @UseGuards(SessionAuthGuard, CsrfOriginGuard, CapabilityGuard)
  unlock(@Param('id', new ParseUUIDPipe()) id: string, @Req() request: AuthenticatedRequest): Promise<UserManagementRecord> {
    return this.users.unlock(id, request.auth!.user.id, requestMeta(request));
  }
}
