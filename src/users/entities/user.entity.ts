import { EncryptionTransformer } from '../../common/encryption/encryption.transformer';
import { Entity, Index, Column, PrimaryGeneratedColumn, ManyToOne, JoinColumn, CreateDateColumn, UpdateDateColumn } from 'typeorm';
import { UserGroup } from './user-group.entity';

@Entity('users')
@Index('IDX_users_password_reset_hash', ['password_reset_hash'], { unique: true, where: 'password_reset_hash IS NOT NULL' })
export class User {
  @PrimaryGeneratedColumn()
  id: number;

  @Column({ unique: true })
  username: string;

  @Column({ select: false }) // Không trả về password khi query thường
  password: string;

  @Column()
  full_name: string;

  @Column({ type: 'text', nullable: true, transformer: new EncryptionTransformer() }) email: string;

  @Column({ default: true })
  is_active: boolean;

  @ManyToOne(() => UserGroup, (group) => group.users)
  @JoinColumn({ name: 'group_id' })
  group: UserGroup;

  @Column({ nullable: true })
  group_id: number;

  @Column({ type: 'timestamp', nullable: true })
  last_activity_at: Date;

  @Column({ type: 'text', nullable: true, transformer: new EncryptionTransformer() }) ip_address: string;

  @Column({ nullable: true })
  device_info: string;

  @CreateDateColumn() created_at: Date;
  @UpdateDateColumn() updated_at: Date;

  @Column({ type: 'varchar', length: 64, nullable: true, select: false })
  password_reset_hash: string | null;

  @Column({ type: 'timestamptz', nullable: true, select: false })
  password_reset_expires_at: Date | null;

  @Column({ type: 'integer', default: 0, select: false })
  session_version: number;
}