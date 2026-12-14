import { Column, CreateDateColumn, Entity, PrimaryColumn } from 'typeorm';

@Entity('portal_write_requests')
export class PortalWriteRequest {
    @PrimaryColumn({ type: 'varchar', length: 64, primaryKeyConstraintName: 'PK_portal_write_requests' })
    key_hash: string;

    @Column({ type: 'varchar', length: 64 })
    request_hash: string;

    @Column({ type: 'jsonb' })
    response: unknown;

    /** Để dọn bản ghi chống lặp cũ theo thời gian. */
    @CreateDateColumn()
    created_at: Date;
}
