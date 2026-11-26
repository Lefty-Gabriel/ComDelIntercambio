import { IsUUID, ValidateIf } from 'class-validator';
export class AssignMentorDto {
  @ValidateIf((_, value) => value !== null)
  @IsUUID()
  mentorId!: string | null;
}
