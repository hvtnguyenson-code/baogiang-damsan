import { ArrayMaxSize, ArrayUnique, IsArray, IsIn, IsOptional, IsUUID, Matches } from 'class-validator';
import { B1RoleCommandInput, B1SubjectLeaderCommand } from './b1-role-command-writer';

export class B1SubjectLeaderContextQueryDto {
  @IsUUID('4')
  subjectGroupId!: string;
}

export class B1SubjectLeaderCommandDto implements B1SubjectLeaderCommand {
  @IsIn(['APPOINT', 'DISMISS'])
  operation!: 'APPOINT' | 'DISMISS';

  @IsUUID('4')
  targetUserId!: string;

  @IsUUID('4')
  subjectGroupId!: string;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(20)
  @ArrayUnique()
  @IsUUID('4', { each: true })
  subjectIds?: string[];

  @IsOptional()
  @IsUUID('4')
  expectedAppointmentId?: string;

  @Matches(/^[A-Za-z0-9][A-Za-z0-9._:-]{7,127}$/)
  requestKey!: string;
}

/**
 * Client input carries concurrency tokens only; actor authority is taken
 * exclusively from the authenticated server-side session.
 */
export class B1RoleOperabilityQueryDto {
  @IsIn(['PRINCIPAL', 'VICE_PRINCIPAL_ACADEMIC'])
  role!: 'PRINCIPAL' | 'VICE_PRINCIPAL_ACADEMIC';

  @IsUUID('4')
  targetUserId!: string;
}

export class B1RoleCommandContextQueryDto {
  @IsIn(['PRINCIPAL', 'VICE_PRINCIPAL_ACADEMIC'])
  role!: 'PRINCIPAL' | 'VICE_PRINCIPAL_ACADEMIC';
}

export class B1RoleCommandDto implements B1RoleCommandInput {
  @IsIn(['APPOINT', 'DISMISS', 'TRANSFER'])
  operation!: 'APPOINT' | 'DISMISS' | 'TRANSFER';

  @IsIn(['PRINCIPAL', 'VICE_PRINCIPAL_ACADEMIC'])
  role!: 'PRINCIPAL' | 'VICE_PRINCIPAL_ACADEMIC';

  @IsUUID('4')
  targetUserId!: string;

  @IsOptional()
  @IsUUID('4')
  previousUserId?: string;

  @IsOptional()
  @IsUUID('4')
  expectedAppointmentId?: string;

  @Matches(/^[1-9][0-9]{0,17}$/)
  expectedSeatVersion!: string;

  @Matches(/^(0|[1-9][0-9]{0,18})$/)
  expectedAuthorizationEpoch!: string;

  @Matches(/^[A-Za-z0-9][A-Za-z0-9._:-]{7,127}$/)
  requestKey!: string;
}
