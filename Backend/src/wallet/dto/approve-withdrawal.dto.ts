import { IsOptional, IsString, MaxLength } from 'class-validator';
import { ApiPropertyOptional } from '@nestjs/swagger';

export class ApproveWithdrawalDto {
  @ApiPropertyOptional({ description: 'UTR / reference number of the bank transfer', example: 'HDFCN52026122312345' })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  utr?: string;
}
