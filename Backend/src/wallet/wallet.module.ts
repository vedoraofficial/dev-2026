import { Module, forwardRef } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Wallet } from './entity/wallet.entity';
import { WalletTransaction } from './entity/wallet-transaction.entity';
import { Withdrawal } from './entity/withdrawal.entity';
import { WalletTopup } from './entity/wallet-topup.entity';
import { WithdrawalExportJob } from './entity/withdrawal-export-job.entity';
import { UserBank } from '../user/entity/user-bank.entity';
import { User } from '../user/entity/user.entity';
import { NotificationModule } from '../notification/notification.module';
import { PaymentModule } from '../payment/payment.module';
import { PayoutModule } from '../payout/payout.module';
import { WalletService } from './wallet.service';
import { WithdrawalExportService } from './withdrawal-export.service';
import { WalletController } from './wallet.controller';

@Module({
  imports: [
    TypeOrmModule.forFeature([
      Wallet,
      WalletTransaction,
      Withdrawal,
      WithdrawalExportJob,
      UserBank,
      User,
      WalletTopup,
    ]),
    NotificationModule,
    forwardRef(() => PaymentModule),
    PayoutModule,
  ],
  controllers: [WalletController],
  providers: [WalletService, WithdrawalExportService],
  exports: [WalletService, WithdrawalExportService],
})
export class WalletModule {}
