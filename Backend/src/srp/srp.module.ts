import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { SrpWallet } from './entity/srp-wallet.entity';
import { SrpLedger } from './entity/srp-ledger.entity';
import { SrpService } from './srp.service';
import { SrpController } from './srp.controller';

@Module({
  imports: [TypeOrmModule.forFeature([SrpWallet, SrpLedger])],
  controllers: [SrpController],
  providers: [SrpService],
  exports: [SrpService],
})
export class SrpModule {}
