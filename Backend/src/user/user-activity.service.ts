import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Cron } from '@nestjs/schedule';
import { LessThanOrEqual, Repository } from 'typeorm';
import { User, UserRole, UserStatus } from './entity/user.entity';
import { NotificationService } from '../notification/notification.service';
import { NotificationKey } from '../notification/notification.constants';
import { ACTIVE_PERIOD_MONTHS } from './user-activity';

@Injectable()
export class UserActivityService {
  private readonly logger = new Logger(UserActivityService.name);

  constructor(
    @InjectRepository(User)
    private readonly userRepo: Repository<User>,
    private readonly notificationService: NotificationService,
  ) {}

  /** Every night: partners whose 3 months ran out with no sale go INACTIVE (no commission). */
  @Cron('0 0 * * *', { timeZone: 'Asia/Kolkata' }) // 00:00 IST every day
  async deactivateExpired(): Promise<{ deactivated: number }> {
    const expired = await this.userRepo.find({
      where: { role: UserRole.PARTNER, status: UserStatus.ACTIVE, activeTill: LessThanOrEqual(new Date()) },
    });

    let deactivated = 0;
    for (const partner of expired) {
      // Only if nothing changed meanwhile (a sale may have just moved the end date on).
      const result = await this.userRepo.update(
        { id: partner.id, status: UserStatus.ACTIVE, activeTill: LessThanOrEqual(new Date()) },
        { status: UserStatus.INACTIVE },
      );
      if (!result.affected) continue;
      deactivated++;

      await this.notificationService.create(
        partner.id,
        NotificationKey.ACCOUNT_STATUS_CHANGED,
        'Your VEDORA ID is now inactive',
        `You made no sale in the last ${ACTIVE_PERIOD_MONTHS} months, so ${partner.vedId} is now inactive and no commission is credited. Add a partner or place your own order to activate it again for ${ACTIVE_PERIOD_MONTHS} months.`,
        { vedId: partner.vedId, status: UserStatus.INACTIVE },
      );
    }

    this.logger.log(`Activity check: ${expired.length} expired partners, ${deactivated} deactivated.`);
    return { deactivated };
  }
}
