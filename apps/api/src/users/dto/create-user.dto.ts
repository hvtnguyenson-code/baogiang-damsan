import { Type } from 'class-transformer';
import { IsIn, IsString, Length, ValidateIf, ValidateNested } from 'class-validator';
import { SCHOOL_ACCOUNT_ROLES, type SchoolAccountRole } from '@baogiang/contracts';
import { StaffProfileDto } from './staff-profile.dto';

export class CreateUserDto {
  @IsString()
  @Length(1, 100)
  username!: string;

  @IsString()
  @Length(1, 1024)
  password!: string;

  @ValidateIf((_object, value) => value !== undefined)
  @IsIn(SCHOOL_ACCOUNT_ROLES)
  schoolRole?: SchoolAccountRole;

  @ValidateIf((_object, value) => value !== undefined)
  @ValidateNested()
  @Type(() => StaffProfileDto)
  profile?: StaffProfileDto;
}
