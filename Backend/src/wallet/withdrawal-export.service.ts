import {
  Injectable,
  Logger,
  NotFoundException,
  BadRequestException,
  OnModuleInit,
  Optional,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Cron, CronExpression } from '@nestjs/schedule';
import { DataSource, In, LessThan, Repository } from 'typeorm';
import * as ExcelJS from 'exceljs';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { Withdrawal, WithdrawalStatus } from './entity/withdrawal.entity';
import {
  WithdrawalExportJob,
  WithdrawalExportStatus,
} from './entity/withdrawal-export-job.entity';
import { User } from '../user/entity/user.entity';
import { ExportWithdrawalsDto } from './dto/export-withdrawals.dto';
import { NotificationService } from '../notification/notification.service';
import { NotificationKey } from '../notification/notification.constants';
import { MailService } from '../notification/mail.service';

const EXPORT_ADVISORY_LOCK_ID = 948271;
const DEFAULT_BATCH_SIZE = 200;
const EXPORT_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours
const HIGH_HEAP_BYTES = 280 * 1024 * 1024;

export interface ExportJobView {
  id: number;
  status: WithdrawalExportStatus;
  filterStatus: WithdrawalStatus;
  deliverByEmail: boolean;
  emailTo: string | null;
  emailedAt: Date | null;
  totalRows: number;
  processedRows: number;
  fileName: string;
  fileSizeBytes: number | null;
  errorMessage: string | null;
  expiresAt: Date | null;
  completedAt: Date | null;
  createdAt: Date;
}

function getIstParts(date: Date) {
  const formatter = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  });
  const parts: Record<string, string> = {};
  for (const part of formatter.formatToParts(date)) {
    if (part.type !== 'literal') {
      parts[part.type] = part.value;
    }
  }
  return {
    year: parts.year,
    month: parts.month,
    day: parts.day,
    hour: parts.hour === '24' ? '00' : parts.hour,
    minute: parts.minute,
    second: parts.second,
  };
}

export function buildWithdrawalExportFileName(filterStatus: string, requestedAt: Date): string {
  const p = getIstParts(requestedAt);
  const stamp = `${p.year}-${p.month}-${p.day}_${p.hour}-${p.minute}-${p.second}-IST`;
  return `${filterStatus.toLowerCase()}-withdrawals-${stamp}.xlsx`;
}

export function formatIstDateTime(date: Date | string): string {
  const d = typeof date === 'string' ? new Date(date) : date;
  const p = getIstParts(d);
  return `${p.year}-${p.month}-${p.day} ${p.hour}:${p.minute}:${p.second} IST`;
}

@Injectable()
export class WithdrawalExportService implements OnModuleInit {
  private readonly logger = new Logger(WithdrawalExportService.name);
  private readonly exportsDir = path.resolve(process.cwd(), 'storage', 'exports');
  private isWorkerActive = false;

  constructor(
    private readonly dataSource: DataSource,
    @InjectRepository(Withdrawal)
    private readonly withdrawalRepo: Repository<Withdrawal>,
    @InjectRepository(WithdrawalExportJob)
    private readonly jobRepo: Repository<WithdrawalExportJob>,
    @InjectRepository(User)
    private readonly userRepo: Repository<User>,
    @Optional()
    private readonly notificationService?: NotificationService,
    @Optional()
    private readonly mailService?: MailService,
  ) {}

  async onModuleInit(): Promise<void> {
    await fs.promises.mkdir(this.exportsDir, { recursive: true });

    // Recover any interrupted jobs from a previous server restart so the queue never gets stuck.
    await this.jobRepo.update(
      { status: WithdrawalExportStatus.PROCESSING },
      {
        status: WithdrawalExportStatus.FAILED,
        errorMessage: 'Export interrupted by server restart. Please trigger a new export.',
        completedAt: new Date(),
      },
    );

    const queuedCount = await this.jobRepo.count({
      where: { status: WithdrawalExportStatus.QUEUED },
    });
    if (queuedCount > 0) {
      setImmediate(() => {
        void this.processQueue();
      });
    }
  }

  /**
   * Queues an async streaming Excel export and returns the job immediately (non-blocking).
   * Deduplicates if an active QUEUED/PROCESSING job already exists for the same filter.
   */
  async requestExport(
    requestedByUserId: number,
    dto: ExportWithdrawalsDto,
  ): Promise<{ deduplicated: boolean; job: ExportJobView }> {
    const filterStatus = dto.status ?? WithdrawalStatus.PENDING;
    const deliverByEmail = Boolean(dto.deliverByEmail);

    let resolvedEmail: string | null = null;
    if (deliverByEmail) {
      resolvedEmail = dto.emailTo?.trim() || null;
      if (!resolvedEmail) {
        const admin = await this.userRepo.findOne({
          where: { id: requestedByUserId },
          select: { id: true, email: true },
        });
        resolvedEmail = admin?.email ?? null;
      }
      if (!resolvedEmail) {
        throw new BadRequestException(
          'No recipient email found for your account. Please supply emailTo.',
        );
      }
    }

    const activeCutoff = new Date(Date.now() - 30 * 60 * 1000);
    const existingActive = await this.jobRepo.findOne({
      where: {
        filterStatus,
        status: In([WithdrawalExportStatus.QUEUED, WithdrawalExportStatus.PROCESSING]),
      },
      order: { createdAt: 'DESC' },
    });

    if (existingActive && existingActive.createdAt > activeCutoff) {
      if (
        deliverByEmail &&
        resolvedEmail &&
        existingActive.status === WithdrawalExportStatus.QUEUED &&
        !existingActive.deliverByEmail
      ) {
        await this.jobRepo.update(existingActive.id, {
          deliverByEmail: true,
          emailTo: resolvedEmail,
        });
        existingActive.deliverByEmail = true;
        existingActive.emailTo = resolvedEmail;
      }
      return { deduplicated: true, job: this.toView(existingActive) };
    }

    const totalRows = await this.withdrawalRepo.count({ where: { status: filterStatus } });
    const requestedAt = new Date();
    const fileName = buildWithdrawalExportFileName(filterStatus, requestedAt);

    const job = this.jobRepo.create({
      requestedByUserId,
      status: WithdrawalExportStatus.QUEUED,
      filterStatus,
      deliverByEmail,
      emailTo: resolvedEmail,
      totalRows,
      processedRows: 0,
      fileName,
      createdAt: requestedAt,
    });

    const saved = await this.jobRepo.save(job);

    setImmediate(() => {
      void this.processQueue();
    });

    return { deduplicated: false, job: this.toView(saved) };
  }

  async listJobs(limit = 20): Promise<ExportJobView[]> {
    const jobs = await this.jobRepo.find({
      order: { createdAt: 'DESC' },
      take: limit,
    });
    return jobs.map((j) => this.toView(j));
  }

  async getJob(jobId: number): Promise<ExportJobView> {
    const job = await this.jobRepo.findOne({ where: { id: jobId } });
    if (!job) {
      throw new NotFoundException(`Export job #${jobId} not found.`);
    }
    return this.toView(job);
  }

  async getDownloadResource(
    jobId: number,
  ): Promise<{ stream: fs.ReadStream; fileName: string; fileSizeBytes: number | null }> {
    const job = await this.jobRepo.findOne({ where: { id: jobId } });
    if (!job) {
      throw new NotFoundException(`Export job #${jobId} not found.`);
    }
    if (job.status === WithdrawalExportStatus.EXPIRED) {
      throw new BadRequestException('This export file has expired. Please start a new export.');
    }
    if (job.status !== WithdrawalExportStatus.READY || !job.filePath) {
      throw new BadRequestException(
        `Export is currently ${job.status}. Wait until it is READY to download.`,
      );
    }
    if (job.expiresAt && job.expiresAt.getTime() < Date.now()) {
      await this.jobRepo.update(job.id, { status: WithdrawalExportStatus.EXPIRED });
      throw new BadRequestException('This export file has expired. Please start a new export.');
    }
    if (!fs.existsSync(job.filePath)) {
      throw new NotFoundException(
        'Export file is no longer available on disk. Please generate a new export.',
      );
    }

    return {
      stream: fs.createReadStream(job.filePath),
      fileName: job.fileName,
      fileSizeBytes: job.fileSizeBytes ? Number(job.fileSizeBytes) : null,
    };
  }

  /**
   * Processes queued jobs one at a time across the VM using a Postgres advisory lock
   * so PM2 cluster workers never run competing Excel builds simultaneously.
   */
  async processQueue(): Promise<void> {
    if (this.isWorkerActive) return;
    this.isWorkerActive = true;

    const lockRunner = this.dataSource.createQueryRunner();
    let hasAdvisoryLock = false;

    try {
      await lockRunner.connect();
      const lockRows = await lockRunner.query(
        'SELECT pg_try_advisory_lock($1) AS locked',
        [EXPORT_ADVISORY_LOCK_ID],
      );
      hasAdvisoryLock = Boolean(lockRows?.[0]?.locked);
      if (!hasAdvisoryLock) return;

      while (true) {
        const nextJob = await this.claimNextQueuedJob();
        if (!nextJob) break;
        await this.executeJob(nextJob);
      }
    } catch (err: any) {
      this.logger.error(`Withdrawal export queue error: ${err?.message || err}`);
    } finally {
      if (hasAdvisoryLock) {
        await lockRunner
          .query('SELECT pg_advisory_unlock($1)', [EXPORT_ADVISORY_LOCK_ID])
          .catch(() => {});
      }
      await lockRunner.release().catch(() => {});
      this.isWorkerActive = false;
    }
  }

  private async claimNextQueuedJob(): Promise<WithdrawalExportJob | null> {
    return this.dataSource.transaction(async (manager) => {
      const repo = manager.getRepository(WithdrawalExportJob);
      const queued = await repo
        .createQueryBuilder('j')
        .setLock('pessimistic_write')
        .where('j.status = :status', { status: WithdrawalExportStatus.QUEUED })
        .orderBy('j.createdAt', 'ASC')
        .getOne();

      if (!queued) return null;

      queued.status = WithdrawalExportStatus.PROCESSING;
      await repo.save(queued);
      return queued;
    });
  }

  /**
   * Streams database batches into an ExcelJS WorkbookWriter on disk, pausing between
   * batches when CPU/memory/event-loop load is elevated.
   */
  async executeJob(
    job: WithdrawalExportJob,
    options: { batchSize?: number; skipYield?: boolean } = {},
  ): Promise<void> {
    const batchSize = options.batchSize ?? DEFAULT_BATCH_SIZE;
    await fs.promises.mkdir(this.exportsDir, { recursive: true });
    const filePath = path.join(this.exportsDir, `${job.id}-${job.fileName}`);

    try {
      const totalRows = await this.withdrawalRepo.count({
        where: { status: job.filterStatus },
      });
      await this.jobRepo.update(job.id, { totalRows, processedRows: 0, filePath });

      const workbook = new ExcelJS.stream.xlsx.WorkbookWriter({
        filename: filePath,
        useStyles: true,
        useSharedStrings: false,
      });

      const sheetName = `${job.filterStatus.charAt(0)}${job.filterStatus.slice(1).toLowerCase()} Withdrawals`;
      const worksheet = workbook.addWorksheet(sheetName);
      worksheet.columns = [
        { header: 'Withdrawal ID', key: 'withdrawalId', width: 15 },
        { header: 'Requested At (IST)', key: 'requestedAt', width: 24 },
        { header: 'VED ID', key: 'vedId', width: 15 },
        { header: 'Partner Name', key: 'partnerName', width: 24 },
        { header: 'Mobile', key: 'mobile', width: 16, style: { numFmt: '@' } },
        { header: 'Email', key: 'email', width: 28 },
        { header: 'PAN', key: 'pan', width: 14 },
        { header: 'Amount (INR)', key: 'amountInr', width: 16, style: { numFmt: '₹#,##0.00' } },
        { header: 'Account Holder Name', key: 'accountHolderName', width: 24 },
        { header: 'Verified Bank Name', key: 'verifiedName', width: 24 },
        { header: 'Bank Name', key: 'bankName', width: 24 },
        { header: 'Account Number', key: 'accountNumber', width: 22, style: { numFmt: '@' } },
        { header: 'IFSC Code', key: 'ifscCode', width: 15 },
        { header: 'Branch', key: 'branch', width: 24 },
        { header: 'Bank Mobile', key: 'bankMobile', width: 16, style: { numFmt: '@' } },
        { header: 'Bank Verification', key: 'verificationStatus', width: 18 },
        { header: 'Status', key: 'status', width: 14 },
      ];

      worksheet.getRow(1).font = { bold: true };
      worksheet.getRow(1).commit();

      let lastId = 0;
      let processedRows = 0;

      while (true) {
        const rows = await this.withdrawalRepo
          .createQueryBuilder('w')
          .innerJoin('w.user', 'u')
          .leftJoin('w.bank', 'b')
          .select([
            'w.id AS "withdrawalId"',
            'w.created_at AS "createdAt"',
            'w.amount AS "amountPaise"',
            'w.status AS "status"',
            'u.ved_id AS "vedId"',
            'u.name AS "partnerName"',
            'u.mobile AS "mobile"',
            'u.email AS "email"',
            'u.pan_number AS "pan"',
            'b.account_holder_name AS "accountHolderName"',
            'b.verified_name AS "verifiedName"',
            'b.bank_name AS "bankName"',
            'b.account_number AS "accountNumber"',
            'b.ifsc_code AS "ifscCode"',
            'b.branch AS "branch"',
            'b.mobile AS "bankMobile"',
            'b.verification_status AS "verificationStatus"',
          ])
          .where('w.status = :status', { status: job.filterStatus })
          .andWhere('w.id > :lastId', { lastId })
          .orderBy('w.id', 'ASC')
          .limit(batchSize)
          .getRawMany();

        if (rows.length === 0) break;

        for (const r of rows) {
          const excelRow = worksheet.addRow({
            withdrawalId: Number(r.withdrawalId),
            requestedAt: r.createdAt ? formatIstDateTime(r.createdAt) : '',
            vedId: r.vedId ?? '',
            partnerName: r.partnerName ?? '',
            mobile: r.mobile ? String(r.mobile) : '',
            email: r.email ?? '',
            pan: r.pan ?? '',
            amountInr: Number(r.amountPaise || 0) / 100,
            accountHolderName: r.accountHolderName ?? '',
            verifiedName: r.verifiedName ?? '',
            bankName: r.bankName ?? '',
            accountNumber: r.accountNumber ? String(r.accountNumber) : '',
            ifscCode: r.ifscCode ?? '',
            branch: r.branch ?? '',
            bankMobile: r.bankMobile ? String(r.bankMobile) : '',
            verificationStatus: r.verificationStatus ?? '',
            status: r.status ?? '',
          });

          // Force text storage on mobile & accountNumber so Excel preserves leading zeros
          excelRow.getCell('mobile').numFmt = '@';
          excelRow.getCell('accountNumber').numFmt = '@';
          excelRow.commit();

          lastId = Number(r.withdrawalId);
          processedRows++;
        }

        await this.jobRepo.update(job.id, { processedRows });

        if (rows.length < batchSize) break;
        if (!options.skipYield) {
          await this.yieldForSystemLoad();
        }
      }

      await workbook.commit();

      const stats = await fs.promises.stat(filePath);
      const completedAt = new Date();
      const expiresAt = new Date(completedAt.getTime() + EXPORT_TTL_MS);

      await this.jobRepo.update(job.id, {
        status: WithdrawalExportStatus.READY,
        totalRows: processedRows,
        processedRows,
        fileSizeBytes: stats.size,
        completedAt,
        expiresAt,
      });

      this.logger.log(
        `[WithdrawalExport] Job #${job.id} ready: ${job.fileName} (${processedRows} rows, ${stats.size} bytes)`,
      );

      if (this.notificationService) {
        await this.notificationService
          .create(
            job.requestedByUserId,
            NotificationKey.ADMIN_WITHDRAWAL_EXPORT_READY,
            `Withdrawals Excel ready (${processedRows} rows)`,
            `${job.fileName} is ready to download from Admin Withdrawals.`,
            { exportJobId: Number(job.id), fileName: job.fileName, totalRows: processedRows },
          )
          .catch(() => {});
      }

      if (job.deliverByEmail && job.emailTo && this.mailService) {
        const mailRes = await this.mailService.sendWithdrawalExportReadyEmail(job.emailTo, {
          fileName: job.fileName,
          filePath,
          totalRows: processedRows,
          filterStatus: job.filterStatus,
          requestedAtIst: formatIstDateTime(job.createdAt),
        });
        if (mailRes.success) {
          await this.jobRepo.update(job.id, { emailedAt: new Date() });
        }
      }
    } catch (err: any) {
      this.logger.error(`[WithdrawalExport] Job #${job.id} failed: ${err?.message || err}`);
      await fs.promises.unlink(filePath).catch(() => {});
      await this.jobRepo.update(job.id, {
        status: WithdrawalExportStatus.FAILED,
        errorMessage: err?.message || 'Unexpected error generating Excel file.',
        filePath: null,
        completedAt: new Date(),
      });
    }
  }

  /**
   * Adaptive pacing between batches: keeps the Node event loop free and sleeps longer
   * whenever CPU load, event-loop lag, or V8 heap memory indicates the VM is busy.
   */
  protected async yieldForSystemLoad(): Promise<void> {
    const start = performance.now();
    await new Promise<void>((resolve) => setImmediate(resolve));
    const eventLoopLagMs = performance.now() - start;

    const cpus = Math.max(1, os.cpus().length);
    const normalizedCpuLoad = os.loadavg()[0] / cpus;
    const heapUsed = process.memoryUsage().heapUsed;

    const isMachineBusy =
      normalizedCpuLoad > 0.7 || heapUsed > HIGH_HEAP_BYTES || eventLoopLagMs > 40;

    const cooldownMs = isMachineBusy ? 350 : 25;
    await new Promise<void>((resolve) => setTimeout(resolve, cooldownMs));
  }

  @Cron(CronExpression.EVERY_DAY_AT_3AM)
  async cleanupExpiredExports(): Promise<number> {
    const now = new Date();
    const expiredJobs = await this.jobRepo.find({
      where: {
        status: In([WithdrawalExportStatus.READY, WithdrawalExportStatus.FAILED]),
        expiresAt: LessThan(now),
      },
    });

    let cleaned = 0;
    for (const job of expiredJobs) {
      if (job.filePath) {
        await fs.promises.unlink(job.filePath).catch(() => {});
      }
      await this.jobRepo.update(job.id, {
        status: WithdrawalExportStatus.EXPIRED,
        filePath: null,
      });
      cleaned++;
    }

    if (cleaned > 0) {
      this.logger.log(`[WithdrawalExport] Cleaned up ${cleaned} expired export files.`);
    }
    return cleaned;
  }

  private toView(job: WithdrawalExportJob): ExportJobView {
    return {
      id: Number(job.id),
      status: job.status,
      filterStatus: job.filterStatus,
      deliverByEmail: Boolean(job.deliverByEmail),
      emailTo: job.emailTo,
      emailedAt: job.emailedAt,
      totalRows: Number(job.totalRows || 0),
      processedRows: Number(job.processedRows || 0),
      fileName: job.fileName,
      fileSizeBytes: job.fileSizeBytes !== null && job.fileSizeBytes !== undefined
        ? Number(job.fileSizeBytes)
        : null,
      errorMessage: job.errorMessage,
      expiresAt: job.expiresAt,
      completedAt: job.completedAt,
      createdAt: job.createdAt,
    };
  }
}
