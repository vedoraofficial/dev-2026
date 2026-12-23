import { EntityManager } from 'typeorm';
import { User, UserRole, UserStatus } from './entity/user.entity';

/** A partner's ID stays active this many months after activation, and again after a sale. */
export const ACTIVE_PERIOD_MONTHS = 3;

/** `from` + 3 months (14 Dec → 14 Mar); a day past the month's end is the last day (30 Nov → 28 Feb). */
export function activeTillFrom(from: Date): Date {
  const till = new Date(from);
  const day = till.getDate();
  till.setDate(1);
  till.setMonth(till.getMonth() + ACTIVE_PERIOD_MONTHS);
  const lastDay = new Date(till.getFullYear(), till.getMonth() + 1, 0).getDate();
  till.setDate(Math.min(day, lastDay));
  return till;
}

/** What a sale did to the seller's ID: switched it back on, moved its end date, or nothing. */
export type SaleEffect = 'REACTIVATED' | 'EXTENDED' | null;

/**
 * A sale was made by this partner or in their team, 5 levels down (a partner added there paid and
 * got activated, or someone paid an order of their own). Active: the first sale in the current
 * 3 months moves the end date 3 months on (14 Mar → 14 Jun) — more sales in the same 3 months add
 * nothing. Inactive: the ID is active
 * again for 3 months from today. Blocked / pending IDs, Founders and Admin are left alone.
 */
export async function recordSale(manager: EntityManager, userId: number, at = new Date()): Promise<SaleEffect> {
  const userRepo = manager.getRepository(User);
  const user = await userRepo.findOne({ where: { id: userId } });
  if (!user || user.role !== UserRole.PARTNER) return null;

  if (user.status === UserStatus.INACTIVE) {
    await userRepo.update(user.id, { status: UserStatus.ACTIVE, activeTill: activeTillFrom(at) });
    return 'REACTIVATED';
  }
  if (user.status !== UserStatus.ACTIVE) return null;

  const till = user.activeTill && new Date(user.activeTill) > at ? new Date(user.activeTill) : null;
  if (!till) {
    await userRepo.update(user.id, { activeTill: activeTillFrom(at) });
    return 'EXTENDED';
  }
  // Already moved on in this period: the end date is more than 3 months away.
  if (till > activeTillFrom(at)) return null;
  await userRepo.update(user.id, { activeTill: activeTillFrom(till) });
  return 'EXTENDED';
}
