import { Column, CreateDateColumn, DeleteDateColumn, Entity, PrimaryGeneratedColumn, Unique, UpdateDateColumn } from 'typeorm';
import type { PaperSize, PrintDocType, PrintTemplateSchema } from '../common/print-template/schema';

@Entity('print_templates')
@Unique('UQ_print_templates_uuid', ['uuid'])
export class PrintTemplate {
  @PrimaryGeneratedColumn({ primaryKeyConstraintName: 'PK_print_templates' })
  id: number;

  @Column('uuid', { default: () => 'uuid_generate_v4()' })
  uuid: string;

  @Column()
  name: string;

  @Column('varchar')
  doc_type: PrintDocType;

  @Column('varchar')
  paper: PaperSize;

  @Column('jsonb')
  schema: PrintTemplateSchema;

  @Column({ default: false })
  is_default: boolean;

  @Column('int', { nullable: true })
  created_by: number;

  @Column('int', { nullable: true })
  updated_by: number;

  @CreateDateColumn()
  created_at: Date;

  @UpdateDateColumn()
  updated_at: Date;

  @DeleteDateColumn()
  deleted_at: Date;
}
