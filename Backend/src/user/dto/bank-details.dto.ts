import { ApiProperty } from '@nestjs/swagger';
import { IsBoolean, IsNotEmpty, IsOptional, IsString, Matches, MaxLength } from 'class-validator';

export class AddBankDetailsDto {
  @ApiProperty({ example: 'Rahul Sharma', description: 'Name as registered in the bank' })
  @IsString()
  @IsNotEmpty()
  accountHolderName: string;

  @ApiProperty({ example: '12345678901234', description: 'Bank account number' })
  @IsString()
  @IsNotEmpty()
  accountNumber: string;

  @ApiProperty({ example: 'HDFC Bank', description: 'Name of the bank' })
  @IsString()
  @IsNotEmpty()
  bankName: string;

  @ApiProperty({ example: 'HDFC0001234', description: 'Bank IFSC Code' })
  @IsString()
  @IsNotEmpty()
  ifscCode: string;

  @ApiProperty({ example: 'Shivajinagar, Pune', description: 'Bank branch' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(150)
  branch: string;

  @ApiProperty({ example: '9876543210', description: 'Mobile number registered with the bank' })
  @Matches(/^[6-9]\d{9}$/, { message: 'Enter a valid 10-digit mobile number.' })
  mobile: string;

  @ApiProperty({ example: true, description: 'Set as primary bank account', required: false })
  @IsBoolean()
  @IsOptional()
  isPrimary?: boolean;
}
