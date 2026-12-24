import { Column, Entity, JoinColumn, OneToOne, PrimaryGeneratedColumn, Unique, UpdateDateColumn } from 'typeorm';
import { UserGroup } from '../../users/entities/user-group.entity';
import type { DashboardLayoutSchema } from './dashboard-layout.schema';

/** Bố cục dashboard theo vai trò (role = nhóm quyền `user_groups`). Chỉ có hiệu lực khi tenant có gói STUDIO. */
@Entity('dashboard_layouts')
@Unique('UQ_dashboard_layouts_role_id', ['role_id'])
export class DashboardLayout {
  @PrimaryGeneratedColumn({ primaryKeyConstraintName: 'PK_dashboard_layouts_id' })
  id: number;

  @Column({ type: 'int' })
  role_id: number;

  @OneToOne(() => UserGroup, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'role_id', foreignKeyConstraintName: 'FK_dashboard_layouts_role_id' })
  role: UserGroup;

  @Column({ type: 'jsonb' })
  layout: DashboardLayoutSchema;

  @Column({ type: 'int', nullable: true })
  updated_by: number | null;

  @UpdateDateColumn()
  updated_at: Date;
}
