import { Controller, Get, Request, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags, ApiOperation } from '@nestjs/swagger';
import { AuthGuard } from '@nestjs/passport';
import { SrpService } from './srp.service';

@ApiTags('SRP')
@Controller('srp')
export class SrpController {
  constructor(private readonly srpService: SrpService) {}

  @Get()
  @UseGuards(AuthGuard('jwt'))
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Get my SRP wallet summary (balance, earned, redeemed)' })
  async getMySummary(@Request() req: any) {
    return this.srpService.getSummary(req.user.sub);
  }

  @Get('ledger')
  @UseGuards(AuthGuard('jwt'))
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Get my SRP ledger (newest first)' })
  async getMyLedger(@Request() req: any) {
    return this.srpService.getLedger(req.user.sub);
  }
}
