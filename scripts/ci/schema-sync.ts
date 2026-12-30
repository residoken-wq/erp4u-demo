import 'reflect-metadata';
import { DataSource } from 'typeorm';
import { ENTITIES } from '../../src/database/entities';
import { buildDataSourceOptions } from '../../src/database/data-source';

// Index theo biểu thức: TypeORM không khai báo được ở entity nên phải tạo thêm ở đây.
// Bước so schema vẫn đối chiếu định nghĩa này với migration OrderLookupIndexes.
const migrationOnlyIndexes = [
  `CREATE INDEX "IDX_transactions_allocations_ref_code" ON "transactions" USING gin (jsonb_path_query_array(allocations, '$[*].refCode'))`,
];

async function main() {
  const ds = new DataSource(
    buildDataSourceOptions(process.env, {
      entities: ENTITIES,
      migrations: [],
      synchronize: true,
    }),
  );

  await ds.initialize();
  try {
    for (const sql of migrationOnlyIndexes) await ds.query(sql);
    console.log(
      `Schema synchronized to ${process.env.DB_DATABASE || 'erp4u_db'} (${ds.entityMetadatas.length} entities).`,
    );
  } finally {
    await ds.destroy();
  }
}

main().catch((err) => {
  console.error('schema-sync failed:', err);
  process.exit(1);
});
