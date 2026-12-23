import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { EntityManager, Repository } from 'typeorm';
import { SrpWallet } from './entity/srp-wallet.entity';
import { SrpLedger, SrpReason, SrpTransactionType } from './entity/srp-ledger.entity';

/** 10 SRP = 1 month (shown as "months redeemable"). SRP no longer decides whether an ID is active. */
const MONTHLY_AUTO_DEDUCT_AMOUNT = 10;

@Injectable()
export class SrpService {
  constructor(
    @InjectRepository(SrpWallet)
    private readonly srpWalletRepo: Repository<SrpWallet>,
    @InjectRepository(SrpLedger)
    private readonly srpLedgerRepo: Repository<SrpLedger>,
  ) {}

  async ensureWallet(userId: number, manager?: EntityManager): Promise<SrpWallet> {
    const repo = manager ? manager.getRepository(SrpWallet) : this.srpWalletRepo;
    const existing = await repo.findOne({ where: { userId } });
    if (existing) return existing;
    return repo.save(repo.create({ userId }));
  }

  /** Credits SRP into `userId`'s wallet and records the ledger entry. Always inside the caller's transaction when `manager` is passed. */
  async credit(
    userId: number,
    amount: number,
    reason: SrpReason,
    referenceType: string,
    referenceId: string,
    manager: EntityManager,
    description?: string,
  ): Promise<SrpLedger> {
    const walletRepo = manager.getRepository(SrpWallet);
    const ledgerRepo = manager.getRepository(SrpLedger);

    let wallet = await walletRepo
      .createQueryBuilder('wallet')
      .setLock('pessimistic_write')
      .where('wallet.user_id = :userId', { userId })
      .getOne();
    if (!wallet) {
      wallet = await this.ensureWallet(userId, manager);
    }

    const newBalance = wallet.balance + amount;
    await walletRepo.update(wallet.id, {
      balance: newBalance,
      totalEarned: wallet.totalEarned + amount,
    });

    return ledgerRepo.save(
      ledgerRepo.create({
        userId,
        type: SrpTransactionType.EARN,
        reason,
        amount,
        balanceAfter: newBalance,
        referenceType,
        referenceId,
        description: description ?? null,
      }),
    );
  }

  async getSummary(userId: number) {
    const wallet = await this.ensureWallet(userId);
    return {
      balance: wallet.balance,
      totalEarned: wallet.totalEarned,
      totalRedeemed: wallet.totalRedeemed,
      monthsRedeemable: Math.floor(wallet.balance / MONTHLY_AUTO_DEDUCT_AMOUNT),
    };
  }

  async getLedger(userId: number, limit = 200) {
    const rows = await this.srpLedgerRepo.find({
      where: { userId },
      order: { createdAt: 'DESC' },
      take: Math.min(Math.max(limit, 1), 500),
    });
    return rows.map((r) => ({
      id: Number(r.id),
      type: r.type,
      reason: r.reason,
      amount: r.amount,
      balanceAfter: r.balanceAfter,
      referenceType: r.referenceType,
      referenceId: r.referenceId,
      description: r.description,
      createdAt: r.createdAt,
    }));
  }
}
