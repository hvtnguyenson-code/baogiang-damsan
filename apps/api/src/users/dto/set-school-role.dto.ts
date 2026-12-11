import { IsBoolean, IsIn } from 'class-validator';
import { SCHOOL_ACCOUNT_ROLES, type SchoolAccountRole } from '@baogiang/contracts';

export class SetSchoolRoleDto {
  @IsIn(SCHOOL_ACCOUNT_ROLES)
  schoolRole!: SchoolAccountRole;

  @IsBoolean()
  isTeachingStaff!: boolean;
}
