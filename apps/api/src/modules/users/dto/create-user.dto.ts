import { IsEmail, IsIn, IsOptional, IsString, MinLength, ValidateIf } from 'class-validator';
import type { Role } from '../../auth/auth.types.js';
import { INVITATION_ROLES, ROLES } from '../../auth/auth.types.js';

export class CreateUserDto {
  @IsEmail() email!: string;
  @IsString() @MinLength(2) fullName!: string;
  @ValidateIf((dto: CreateUserDto) => !INVITATION_ROLES.includes(dto.role) || dto.password !== undefined)
  @IsString() @MinLength(8) password?: string;
  @IsIn(ROLES) role!: Role;
  @IsOptional() @IsString() company?: string;
}
