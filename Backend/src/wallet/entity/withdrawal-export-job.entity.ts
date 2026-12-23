import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  ManyToOne,
  JoinColumn,
  CreateDateColumn,
  UpdateDateColumn,
  Index,
} from 'typeorm';
import { User } from '../../user/entity/user.entity';
import { WithdrawalStatus } from './withdrawal.entity';

export enum WithdrawalExportStatus {
  QUEUED = 'QUEUED',
  PROCESSING = 'PROCESSING',
  READY = 'READY',
  FAILED = 'FAILED',
  EXPIRED = 'EXPIRED',
}

@Entity('withdrawal_export_jobs')
@Index('IDX_withdrawal_export_jobs_status_created_at', ['status', 'createdAt'])
export class WithdrawalExportJob {
  @PrimaryGeneratedColumn('increment', { type: 'bigint' })
  id: number;

  @Column({ name: 'requested_by_user_id', type: 'int' })
  requestedByUserId: number;

  @ManyToOne(() => User, { onDelete: 'CASCADE', nullable: false })
  @JoinColumn({ name: 'requested_by_user_id' })
  requestedByUser: User;

  @Column({ type: 'varchar', length: 20, default: WithdrawalExportStatus.QUEUED })
  status: WithdrawalExportStatus;

  @Column({ name: 'filter_status', type: 'varchar', length: 20, default: WithdrawalStatus.PENDING })
  filterStatus: WithdrawalStatus;

  @Column({ name: 'deliver_by_email', type: 'boolean', default: false })
  deliverByEmail: boolean;

  @Column({ name: 'email_to', type: 'varchar', length: 255, nullable: true })
  emailTo: string | null;

  @Column({ name: 'emailed_at', type: 'timestamptz', precision: 3, nullable: true })
  emailedAt: Date | null;

  @Column({ name: 'total_rows', type: 'int', default: 0 })
  totalRows: number;

  @Column({ name: 'processed_rows', type: 'int', default: 0 })
  processedRows: number;

  @Column({ name: 'file_name', type: 'varchar', length: 255 })
  fileName: string;

  @Column({ name: 'file_path', type: 'text', nullable: true })
  filePath: string | null;

  @Column({ name: 'file_size_bytes', type: 'bigint', nullable: true })
  fileSizeBytes: number | null;

  @Column({ name: 'error_message', type: 'text', nullable: true })
  errorMessage: string | null;

  @Column({ name: 'expires_at', type: 'timestamptz', precision: 3, nullable: true })
  expiresAt: Date | null;

  @Column({ name: 'completed_at', type: 'timestamptz', precision: 3, nullable: true })
  completedAt: Date | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz', precision: 3 })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz', precision: 3 })
  updatedAt: Date;
}
