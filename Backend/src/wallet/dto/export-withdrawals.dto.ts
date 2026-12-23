import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsBoolean, IsEmail, IsEnum, IsOptional } from 'class-validator';
import { WithdrawalStatus } from '../entity/withdrawal.entity';

export class ExportWithdrawalsDto {
  @ApiPropertyOptional({
    enum: WithdrawalStatus,
    default: WithdrawalStatus.PENDING,
    description: 'Withdrawal status to export (defaults to PENDING)',
  })
  @IsOptional()
  @IsEnum(WithdrawalStatus)
  status?: WithdrawalStatus;

  @ApiPropertyOptional({
    default: false,
    description: 'When true, sends the generated Excel file to email once ready',
  })
  @IsOptional()
  @IsBoolean()
  deliverByEmail?: boolean;

  @ApiPropertyOptional({
    example: 'finance@vedoraofficial.com',
    description: 'Optional recipient email override; defaults to requesting Admin email',
  })
  @IsOptional()
  @IsEmail()
  emailTo?: string;
}
