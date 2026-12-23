import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import * as ExcelJS from 'exceljs';
import * as fs from 'fs';
import * as path from 'path';
import {
  WithdrawalExportService,
  buildWithdrawalExportFileName,
} from './withdrawal-export.service';
import { WithdrawalStatus } from './entity/withdrawal.entity';
import { WithdrawalExportStatus } from './entity/withdrawal-export-job.entity';

describe('WithdrawalExportService', () => {
  const createdFilePaths: string[] = [];

  let service: WithdrawalExportService;
  let mockDataSource: any;
  let mockWithdrawalRepo: any;
  let mockJobRepo: any;
  let mockUserRepo: any;
  let mockNotificationService: any;
  let mockMailService: any;

  beforeEach(() => {
    mockDataSource = {
      createQueryRunner: vi.fn(),
      transaction: vi.fn(),
    };
    mockWithdrawalRepo = {
      count: vi.fn().mockResolvedValue(3),
      createQueryBuilder: vi.fn(),
    };
    mockJobRepo = {
      findOne: vi.fn().mockResolvedValue(null),
      find: vi.fn().mockResolvedValue([]),
      count: vi.fn().mockResolvedValue(0),
      create: vi.fn((data) => ({ id: 77, ...data })),
      save: vi.fn(async (entity) => entity),
      update: vi.fn().mockResolvedValue({}),
    };
    mockUserRepo = {
      findOne: vi.fn().mockResolvedValue({ id: 1, email: 'admin@vedoraofficial.com' }),
    };
    mockNotificationService = {
      create: vi.fn().mockResolvedValue({}),
    };
    mockMailService = {
      sendWithdrawalExportReadyEmail: vi.fn().mockResolvedValue({ success: true }),
    };

    service = new WithdrawalExportService(
      mockDataSource,
      mockWithdrawalRepo,
      mockJobRepo,
      mockUserRepo,
      mockNotificationService,
      mockMailService,
    );
  });

  afterEach(async () => {
    for (const p of createdFilePaths.splice(0)) {
      await fs.promises.unlink(p).catch(() => {});
    }
    vi.restoreAllMocks();
  });

  it('builds IST timestamped filename without illegal Windows characters', () => {
    // 2026-12-23T08:45:09Z -> 2026-12-23 14:15:09 IST
    const date = new Date('2026-12-23T08:45:09.000Z');
    const name = buildWithdrawalExportFileName(WithdrawalStatus.PENDING, date);
    expect(name).toBe('pending-withdrawals-2026-12-23_14-15-09-IST.xlsx');
    expect(name).not.toContain(':');
  });

  it('deduplicates active export requests for the same status', async () => {
    mockJobRepo.findOne.mockResolvedValue({
      id: 55,
      status: WithdrawalExportStatus.PROCESSING,
      filterStatus: WithdrawalStatus.PENDING,
      deliverByEmail: false,
      emailTo: null,
      emailedAt: null,
      totalRows: 100,
      processedRows: 40,
      fileName: 'pending-withdrawals-2026-12-23_14-10-00-IST.xlsx',
      fileSizeBytes: null,
      errorMessage: null,
      expiresAt: null,
      completedAt: null,
      createdAt: new Date(),
    });

    const res = await service.requestExport(1, { status: WithdrawalStatus.PENDING });
    expect(res.deduplicated).toBe(true);
    expect(res.job.id).toBe(55);
    expect(mockJobRepo.save).not.toHaveBeenCalled();
  });

  it('streams batched PENDING withdrawals to a valid .xlsx preserving leading zeros and triggers email', async () => {
    const batch1 = [
      {
        withdrawalId: '10',
        createdAt: new Date('2026-12-23T08:30:00Z'),
        amountPaise: '150050',
        status: WithdrawalStatus.PENDING,
        vedId: 'VED000010',
        partnerName: 'Asha Patil',
        mobile: '09876543210',
        email: 'asha@example.com',
        pan: 'ABCDE1234F',
        accountHolderName: 'Asha Patil',
        verifiedName: 'ASHA PATIL',
        bankName: 'HDFC Bank',
        accountNumber: '0001234567890',
        ifscCode: 'HDFC0000123',
        branch: 'Shivajinagar',
        bankMobile: '9876500000',
        verificationStatus: 'VERIFIED',
      },
      {
        withdrawalId: '11',
        createdAt: new Date('2026-12-23T08:35:00Z'),
        amountPaise: '250000',
        status: WithdrawalStatus.PENDING,
        vedId: 'VED000011',
        partnerName: 'Rahul Joshi',
        mobile: '9822001122',
        email: 'rahul@example.com',
        pan: null,
        accountHolderName: 'Rahul Joshi',
        verifiedName: null,
        bankName: 'SBI',
        accountNumber: '300099887766',
        ifscCode: 'SBIN0000456',
        verificationStatus: 'VERIFIED',
      },
    ];
    const batch2 = [
      {
        withdrawalId: '12',
        createdAt: new Date('2026-12-23T08:40:00Z'),
        amountPaise: '50000',
        status: WithdrawalStatus.PENDING,
        vedId: 'VED000012',
        partnerName: 'Meera Kulkarni',
        mobile: '9911223344',
        email: 'meera@example.com',
        pan: 'PQRSX5678K',
        accountHolderName: 'Meera Kulkarni',
        verifiedName: 'MEERA KULKARNI',
        bankName: 'ICICI Bank',
        accountNumber: '004411223344',
        ifscCode: 'ICIC0000789',
        verificationStatus: 'VERIFIED',
      },
    ];

    const getRawMany = vi
      .fn()
      .mockResolvedValueOnce(batch1)
      .mockResolvedValueOnce(batch2);

    const qb = {
      innerJoin: vi.fn().mockReturnThis(),
      leftJoin: vi.fn().mockReturnThis(),
      select: vi.fn().mockReturnThis(),
      where: vi.fn().mockReturnThis(),
      andWhere: vi.fn().mockReturnThis(),
      orderBy: vi.fn().mockReturnThis(),
      limit: vi.fn().mockReturnThis(),
      getRawMany,
    };
    mockWithdrawalRepo.createQueryBuilder.mockReturnValue(qb);

    const job: any = {
      id: 901,
      requestedByUserId: 1,
      status: WithdrawalExportStatus.PROCESSING,
      filterStatus: WithdrawalStatus.PENDING,
      deliverByEmail: true,
      emailTo: 'finance@vedoraofficial.com',
      fileName: 'pending-withdrawals-2026-12-23_14-15-00-IST.xlsx',
      createdAt: new Date('2026-12-23T08:45:00Z'),
    };

    const expectedPath = path.resolve(process.cwd(), 'storage', 'exports', `901-${job.fileName}`);
    createdFilePaths.push(expectedPath);

    await service.executeJob(job, { batchSize: 2, skipYield: true });

    expect(getRawMany).toHaveBeenCalledTimes(2);
    expect(fs.existsSync(expectedPath)).toBe(true);

    const wb = new ExcelJS.Workbook();
    await wb.xlsx.readFile(expectedPath);
    const sheet = wb.getWorksheet('Pending Withdrawals');
    expect(sheet).toBeDefined();
    expect(sheet!.rowCount).toBe(4); // 1 header + 3 rows

    const row1 = sheet!.getRow(2);
    expect(row1.getCell(1).value).toBe(10);
    expect(row1.getCell(8).value).toBe(1500.5);
    expect(row1.getCell(12).value).toBe('0001234567890');
    expect(row1.getCell(14).value).toBe('Shivajinagar');
    expect(row1.getCell(15).value).toBe('9876500000');

    expect(mockNotificationService.create).toHaveBeenCalledTimes(1);
    expect(mockMailService.sendWithdrawalExportReadyEmail).toHaveBeenCalledWith(
      'finance@vedoraofficial.com',
      expect.objectContaining({
        fileName: job.fileName,
        filePath: expectedPath,
        totalRows: 3,
      }),
    );

    expect(mockJobRepo.update).toHaveBeenCalledWith(
      901,
      expect.objectContaining({
        status: WithdrawalExportStatus.READY,
        totalRows: 3,
        processedRows: 3,
      }),
    );
  });
});
