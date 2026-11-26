import { IsUUID, IsOptional, IsString, Matches, MaxLength, MinLength } from 'class-validator';

export class CreateCourseDto {
  @IsOptional() @IsString() category?: string;
  @IsOptional() @IsString() level?: string;
  @IsOptional() @IsUUID() docenteId?: string;
  @IsOptional()
  @IsString()
  @Matches(/\S/, { message: 'Escribe un tipo de contenido válido' })
  @MaxLength(80)
  contentType?: string;

  @IsString()
  @MinLength(3)
  title!: string;

  @IsOptional()
  @IsString()
  description?: string;
}
