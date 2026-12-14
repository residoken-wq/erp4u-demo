import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Công nợ phải thu đầu kỳ của khách hàng (chuyển đổi dữ liệu từ hệ thống cũ).
 * Mỗi khách tối đa 1 dòng (unique customer_id) để không cộng 2 lần.
 */
export class CustomerOpeningBalances1795318830000 implements MigrationInterface {
  name = 'CustomerOpeningBalances1795318830000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `CREATE TABLE "customer_opening_balances" ("id" SERIAL NOT NULL, "customer_id" integer NOT NULL, "code" character varying(50) NOT NULL, "amount" numeric(15,2) NOT NULL, "as_of_date" date NOT NULL, "document" character varying(250), "note" text, "request_key" character varying(100), "created_by" character varying(150), "updated_by" character varying(150), "created_at" TIMESTAMP NOT NULL DEFAULT now(), "updated_at" TIMESTAMP NOT NULL DEFAULT now(), CONSTRAINT "UQ_customer_opening_balances_code" UNIQUE ("code"), CONSTRAINT "UQ_customer_opening_balances_customer_id" UNIQUE ("customer_id"), CONSTRAINT "PK_customer_opening_balances_id" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `ALTER TABLE "customer_opening_balances" ADD CONSTRAINT "FK_customer_opening_balances_customer" FOREIGN KEY ("customer_id") REFERENCES "customers"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "customer_opening_balances" DROP CONSTRAINT "FK_customer_opening_balances_customer"`,
    );
    await queryRunner.query(`DROP TABLE "customer_opening_balances"`);
  }
}
