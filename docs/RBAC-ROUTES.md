# Bảng Kiểm Kê Phân Quyền Route (RBAC Route Inventory)

> Tự động tạo bởi `npm run rbac:inventory` vào lúc 2026-12-31T09:15:48.276Z

## Tổng quan theo tầng

- **Tổng số route**: 764
- **PERM** (Phân quyền chi tiết): 642
- **AUTH** (Chỉ cần đăng nhập): 79
- **PUBLIC** (Công khai): 38
- **APIKEY** (Xác thực qua API Key): 5
- **LEGACY** (Decorator cũ @RequirePermission): 0
- **UNCLASSIFIED** (Chưa phân loại): 0

## Danh sách chi tiết các Route

| Phương thức | Đường dẫn (Path) | Tầng | Module/Action | Gói | File:Dòng |
|---|---|---|---|---|---|
| `GET` | `/announcements` | `PERM` | USERS:view | `CORE` | [src/announcements/announcements.controller.ts:16](../src/announcements/announcements.controller.ts:16) |
| `POST` | `/announcements` | `PERM` | USERS:create | `CORE` | [src/announcements/announcements.controller.ts:35](../src/announcements/announcements.controller.ts:35) |
| `DELETE` | `/announcements/:id` | `PERM` | USERS:delete | `CORE` | [src/announcements/announcements.controller.ts:50](../src/announcements/announcements.controller.ts:50) |
| `GET` | `/announcements/:id` | `PERM` | USERS:view | `CORE` | [src/announcements/announcements.controller.ts:29](../src/announcements/announcements.controller.ts:29) |
| `PUT` | `/announcements/:id` | `PERM` | USERS:update | `CORE` | [src/announcements/announcements.controller.ts:44](../src/announcements/announcements.controller.ts:44) |
| `POST` | `/announcements/:id/read` | `AUTH` | AUTH | `CORE` | [src/announcements/announcements.controller.ts:94](../src/announcements/announcements.controller.ts:94) |
| `GET` | `/announcements/user/active` | `AUTH` | AUTH | `CORE` | [src/announcements/announcements.controller.ts:61](../src/announcements/announcements.controller.ts:61) |
| `POST` | `/announcements/user/read-all` | `AUTH` | AUTH | `CORE` | [src/announcements/announcements.controller.ts:105](../src/announcements/announcements.controller.ts:105) |
| `GET` | `/announcements/user/unread` | `AUTH` | AUTH | `CORE` | [src/announcements/announcements.controller.ts:72](../src/announcements/announcements.controller.ts:72) |
| `GET` | `/announcements/user/unread-count` | `AUTH` | AUTH | `CORE` | [src/announcements/announcements.controller.ts:83](../src/announcements/announcements.controller.ts:83) |
| `GET` | `/api/v1/agent/customers` | `APIKEY` | - | `CORE` | [src/system/agent-api.controller.ts:50](../src/system/agent-api.controller.ts:50) |
| `GET` | `/api/v1/agent/inventory` | `APIKEY` | - | `CORE` | [src/system/agent-api.controller.ts:29](../src/system/agent-api.controller.ts:29) |
| `GET` | `/api/v1/agent/mrp/needs` | `APIKEY` | - | `CORE` | [src/system/agent-api.controller.ts:38](../src/system/agent-api.controller.ts:38) |
| `GET` | `/api/v1/agent/orders` | `APIKEY` | - | `CORE` | [src/system/agent-api.controller.ts:13](../src/system/agent-api.controller.ts:13) |
| `GET` | `/api/v1/agent/orders/:id` | `APIKEY` | - | `CORE` | [src/system/agent-api.controller.ts:23](../src/system/agent-api.controller.ts:23) |
| `POST` | `/auth/forgot-password` | `PUBLIC` | - | `CORE` | [src/auth/password-reset.controller.ts:18](../src/auth/password-reset.controller.ts:18) |
| `POST` | `/auth/login` | `PUBLIC` | - | `CORE` | [src/auth/auth.controller.ts:29](../src/auth/auth.controller.ts:29) |
| `GET` | `/auth/me` | `AUTH` | AUTH | `CORE` | [src/auth/auth.controller.ts:80](../src/auth/auth.controller.ts:80) |
| `GET` | `/auth/password-reset-availability` | `PUBLIC` | - | `CORE` | [src/auth/password-reset.controller.ts:11](../src/auth/password-reset.controller.ts:11) |
| `GET` | `/auth/permission-catalog` | `AUTH` | AUTH | `CORE` | [src/auth/auth.controller.ts:73](../src/auth/auth.controller.ts:73) |
| `GET` | `/auth/rbac/mode` | `PERM` | SYSTEM:view | `CORE` | [src/auth/rbac.controller.ts:29](../src/auth/rbac.controller.ts:29) |
| `PUT` | `/auth/rbac/mode` | `PERM` | SYSTEM:update | `CORE` | [src/auth/rbac.controller.ts:36](../src/auth/rbac.controller.ts:36) |
| `GET` | `/auth/rbac/readiness` | `PERM` | SYSTEM:view | `CORE` | [src/auth/rbac.controller.ts:44](../src/auth/rbac.controller.ts:44) |
| `GET` | `/auth/rbac/report` | `PERM` | SYSTEM:update | `CORE` | [src/auth/rbac.controller.ts:52](../src/auth/rbac.controller.ts:52) |
| `GET` | `/auth/rbac/unclassified` | `PERM` | SYSTEM:view | `CORE` | [src/auth/rbac.controller.ts:64](../src/auth/rbac.controller.ts:64) |
| `POST` | `/auth/reset-password` | `PUBLIC` | - | `CORE` | [src/auth/password-reset.controller.ts:25](../src/auth/password-reset.controller.ts:25) |
| `GET` | `/categories` | `PERM` | PRODUCT:view | `CORE` | [src/categories/categories.controller.ts:14](../src/categories/categories.controller.ts:14) |
| `POST` | `/categories` | `PERM` | PRODUCT:create | `CORE` | [src/categories/categories.controller.ts:18](../src/categories/categories.controller.ts:18) |
| `DELETE` | `/categories/:id` | `PERM` | PRODUCT:delete | `CORE` | [src/categories/categories.controller.ts:24](../src/categories/categories.controller.ts:24) |
| `GET` | `/categories/:id` | `PERM` | PRODUCT:view | `CORE` | [src/categories/categories.controller.ts:16](../src/categories/categories.controller.ts:16) |
| `PUT` | `/categories/:id` | `PERM` | PRODUCT:update | `CORE` | [src/categories/categories.controller.ts:22](../src/categories/categories.controller.ts:22) |
| `POST` | `/categories/:id/sync-size` | `PERM` | PRODUCT:update | `CORE` | [src/categories/categories.controller.ts:20](../src/categories/categories.controller.ts:20) |
| `GET` | `/customer-debts/:customerId/ledger` | `PERM` | FINANCE:view | `CORE` | [src/customers/customer-opening-balances.controller.ts:114](../src/customers/customer-opening-balances.controller.ts:114) |
| `GET` | `/customer-debts/conversion-date` | `PERM` | FINANCE:view | `CORE` | [src/customers/customer-opening-balances.controller.ts:53](../src/customers/customer-opening-balances.controller.ts:53) |
| `PUT` | `/customer-debts/conversion-date` | `PERM` | SYSTEM:update | `CORE` | [src/customers/customer-opening-balances.controller.ts:60](../src/customers/customer-opening-balances.controller.ts:60) |
| `POST` | `/customer-debts/conversion-date/lock` | `PERM` | SYSTEM:update | `CORE` | [src/customers/customer-opening-balances.controller.ts:67](../src/customers/customer-opening-balances.controller.ts:67) |
| `GET` | `/customer-debts/opening-balances` | `PERM` | FINANCE:view | `CORE` | [src/customers/customer-opening-balances.controller.ts:74](../src/customers/customer-opening-balances.controller.ts:74) |
| `DELETE` | `/customer-debts/opening-balances/:customerId` | `PERM` | FINANCE:delete | `CORE` | [src/customers/customer-opening-balances.controller.ts:107](../src/customers/customer-opening-balances.controller.ts:107) |
| `PUT` | `/customer-debts/opening-balances/:customerId` | `PERM` | FINANCE:create | FINANCE:update | `CORE` | [src/customers/customer-opening-balances.controller.ts:87](../src/customers/customer-opening-balances.controller.ts:87) |
| `GET` | `/customers` | `PERM` | SALES:view | `CORE` | [src/customers/customers.controller.ts:80](../src/customers/customers.controller.ts:80) |
| `POST` | `/customers` | `PERM` | SALES:create | `CORE` | [src/customers/customers.controller.ts:75](../src/customers/customers.controller.ts:75) |
| `DELETE` | `/customers/:id` | `PERM` | SALES:delete | `CORE` | [src/customers/customers.controller.ts:141](../src/customers/customers.controller.ts:141) |
| `GET` | `/customers/:id` | `PERM` | SALES:view | `CORE` | [src/customers/customers.controller.ts:123](../src/customers/customers.controller.ts:123) |
| `PUT` | `/customers/:id` | `PERM` | SALES:update | `CORE` | [src/customers/customers.controller.ts:132](../src/customers/customers.controller.ts:132) |
| `PUT` | `/customers/:id/bod-follow-up` | `PERM` | SALES:update | `CORE` | [src/customers/customers.controller.ts:198](../src/customers/customers.controller.ts:198) |
| `POST` | `/customers/:id/comment` | `PERM` | SALES:create | `CORE` | [src/customers/customers.controller.ts:213](../src/customers/customers.controller.ts:213) |
| `GET` | `/customers/:id/comments` | `PERM` | SALES:view | `CORE` | [src/customers/customers.controller.ts:206](../src/customers/customers.controller.ts:206) |
| `POST` | `/customers/:id/convert-to-customer` | `PERM` | SALES:update | `CORE` | [src/customers/customers.controller.ts:165](../src/customers/customers.controller.ts:165) |
| `GET` | `/customers/:id/credits` | `PERM` | FINANCE:view | `CORE` | [src/customers/customers.controller.ts:221](../src/customers/customers.controller.ts:221) |
| `POST` | `/customers/:id/credits` | `PERM` | FINANCE:create | `CORE` | [src/customers/customers.controller.ts:229](../src/customers/customers.controller.ts:229) |
| `POST` | `/customers/:id/deactivate` | `PERM` | SALES:update | `CORE` | [src/customers/customers.controller.ts:149](../src/customers/customers.controller.ts:149) |
| `POST` | `/customers/:id/follow` | `PERM` | SALES:create | `CORE` | [src/customers/customers.controller.ts:184](../src/customers/customers.controller.ts:184) |
| `POST` | `/customers/:id/impersonate` | `PERM` | SALES:update | `CORE` | [src/customers/customers.controller.ts:175](../src/customers/customers.controller.ts:175) |
| `GET` | `/customers/:id/orders` | `PERM` | SALES:view | `CORE` | [src/customers/customers.controller.ts:191](../src/customers/customers.controller.ts:191) |
| `GET` | `/customers/:id/portrait-360` | `PERM` | SALES:view | `CORE` | [src/customers/customers.controller.ts:247](../src/customers/customers.controller.ts:247) |
| `PUT` | `/customers/:id/portrait-notes` | `PERM` | SALES:update | `CORE` | [src/customers/customers.controller.ts:262](../src/customers/customers.controller.ts:262) |
| `POST` | `/customers/:id/reactivate` | `PERM` | SALES:update | `CORE` | [src/customers/customers.controller.ts:157](../src/customers/customers.controller.ts:157) |
| `GET` | `/customers/check-duplicate` | `PERM` | SALES:view | `CORE` | [src/customers/customers.controller.ts:116](../src/customers/customers.controller.ts:116) |
| `GET` | `/discussions` | `AUTH` | AUTH | `PROJECTS` | [src/discussions/discussions.controller.ts:33](../src/discussions/discussions.controller.ts:33) |
| `POST` | `/discussions` | `AUTH` | AUTH | `PROJECTS` | [src/discussions/discussions.controller.ts:56](../src/discussions/discussions.controller.ts:56) |
| `DELETE` | `/discussions/:id` | `AUTH` | AUTH | `PROJECTS` | [src/discussions/discussions.controller.ts:68](../src/discussions/discussions.controller.ts:68) |
| `GET` | `/discussions/:id` | `AUTH` | AUTH | `PROJECTS` | [src/discussions/discussions.controller.ts:50](../src/discussions/discussions.controller.ts:50) |
| `PUT` | `/discussions/:id` | `AUTH` | AUTH | `PROJECTS` | [src/discussions/discussions.controller.ts:62](../src/discussions/discussions.controller.ts:62) |
| `POST` | `/discussions/:id/comments` | `AUTH` | AUTH | `PROJECTS` | [src/discussions/discussions.controller.ts:81](../src/discussions/discussions.controller.ts:81) |
| `PUT` | `/discussions/:id/pin` | `AUTH` | AUTH | `PROJECTS` | [src/discussions/discussions.controller.ts:74](../src/discussions/discussions.controller.ts:74) |
| `DELETE` | `/discussions/comments/:commentId` | `AUTH` | AUTH | `PROJECTS` | [src/discussions/discussions.controller.ts:93](../src/discussions/discussions.controller.ts:93) |
| `PUT` | `/discussions/comments/:commentId` | `AUTH` | AUTH | `PROJECTS` | [src/discussions/discussions.controller.ts:87](../src/discussions/discussions.controller.ts:87) |
| `GET` | `/files/*` | `AUTH` | AUTH | `CORE` | [src/files/files.controller.ts:45](../src/files/files.controller.ts:45) |
| `GET` | `/files/s/*` | `PUBLIC` | - | `CORE` | [src/files/files.controller.ts:33](../src/files/files.controller.ts:33) |
| `POST` | `/files/sign` | `AUTH` | AUTH | `CORE` | [src/files/files.controller.ts:21](../src/files/files.controller.ts:21) |
| `GET` | `/finance/cash-accounts` | `PERM` | FINANCE:view | `FINANCE` | [src/finance/cash-accounts.controller.ts:35](../src/finance/cash-accounts.controller.ts:35) |
| `POST` | `/finance/cash-accounts` | `PERM` | FINANCE:create | `FINANCE` | [src/finance/cash-accounts.controller.ts:153](../src/finance/cash-accounts.controller.ts:153) |
| `DELETE` | `/finance/cash-accounts/:id` | `PERM` | FINANCE:delete | `FINANCE` | [src/finance/cash-accounts.controller.ts:174](../src/finance/cash-accounts.controller.ts:174) |
| `GET` | `/finance/cash-accounts/:id` | `PERM` | FINANCE:view | `FINANCE` | [src/finance/cash-accounts.controller.ts:146](../src/finance/cash-accounts.controller.ts:146) |
| `PUT` | `/finance/cash-accounts/:id` | `PERM` | FINANCE:update | `FINANCE` | [src/finance/cash-accounts.controller.ts:160](../src/finance/cash-accounts.controller.ts:160) |
| `POST` | `/finance/cash-accounts/:id/set-default` | `PERM` | FINANCE:update | `FINANCE` | [src/finance/cash-accounts.controller.ts:167](../src/finance/cash-accounts.controller.ts:167) |
| `POST` | `/finance/cash-accounts/allocate` | `PERM` | FINANCE:update | `FINANCE` | [src/finance/cash-accounts.controller.ts:138](../src/finance/cash-accounts.controller.ts:138) |
| `GET` | `/finance/cash-accounts/allocation-logs` | `PERM` | FINANCE:view | `FINANCE` | [src/finance/cash-accounts.controller.ts:130](../src/finance/cash-accounts.controller.ts:130) |
| `GET` | `/finance/cash-accounts/defaults` | `PERM` | FINANCE:view | `FINANCE` | [src/finance/cash-accounts.controller.ts:52](../src/finance/cash-accounts.controller.ts:52) |
| `PUT` | `/finance/cash-accounts/defaults` | `PERM` | FINANCE:update | `FINANCE` | [src/finance/cash-accounts.controller.ts:59](../src/finance/cash-accounts.controller.ts:59) |
| `GET` | `/finance/cash-accounts/ledger` | `PERM` | FINANCE:view | `FINANCE` | [src/finance/cash-accounts.controller.ts:66](../src/finance/cash-accounts.controller.ts:66) |
| `GET` | `/finance/cash-accounts/ledger/export` | `PERM` | FINANCE:view | `FINANCE` | [src/finance/cash-accounts.controller.ts:87](../src/finance/cash-accounts.controller.ts:87) |
| `GET` | `/finance/cash-accounts/unclassified` | `PERM` | FINANCE:view | `FINANCE` | [src/finance/cash-accounts.controller.ts:112](../src/finance/cash-accounts.controller.ts:112) |
| `GET` | `/finance/cash-flow/alerts` | `PERM` | FINANCE:view | `FINANCE` | [src/finance/cash-flow.controller.ts:66](../src/finance/cash-flow.controller.ts:66) |
| `GET` | `/finance/cash-flow/chart` | `PERM` | FINANCE:view | `FINANCE` | [src/finance/cash-flow.controller.ts:32](../src/finance/cash-flow.controller.ts:32) |
| `GET` | `/finance/cash-flow/payables` | `PERM` | FINANCE:view | `FINANCE` | [src/finance/cash-flow.controller.ts:55](../src/finance/cash-flow.controller.ts:55) |
| `GET` | `/finance/cash-flow/receivables` | `PERM` | FINANCE:view | `FINANCE` | [src/finance/cash-flow.controller.ts:44](../src/finance/cash-flow.controller.ts:44) |
| `GET` | `/finance/cash-flow/summary` | `PERM` | FINANCE:view | `FINANCE` | [src/finance/cash-flow.controller.ts:21](../src/finance/cash-flow.controller.ts:21) |
| `GET` | `/finance/categories` | `PERM` | FINANCE:view | `FINANCE` | [src/finance/finance.controller.ts:53](../src/finance/finance.controller.ts:53) |
| `POST` | `/finance/categories` | `PERM` | FINANCE:create | `FINANCE` | [src/finance/finance.controller.ts:54](../src/finance/finance.controller.ts:54) |
| `DELETE` | `/finance/categories/:id` | `PERM` | FINANCE:delete | `FINANCE` | [src/finance/finance.controller.ts:56](../src/finance/finance.controller.ts:56) |
| `PUT` | `/finance/categories/:id` | `PERM` | FINANCE:update | `FINANCE` | [src/finance/finance.controller.ts:55](../src/finance/finance.controller.ts:55) |
| `POST` | `/finance/credit-offsets` | `PERM` | FINANCE:create | `FINANCE` | [src/finance/finance.controller.ts:295](../src/finance/finance.controller.ts:295) |
| `POST` | `/finance/credit-offsets/:creditId/reverse` | `PERM` | FINANCE:update | `FINANCE` | [src/finance/finance.controller.ts:327](../src/finance/finance.controller.ts:327) |
| `POST` | `/finance/credit-offsets/by-transaction/:transactionId/reverse` | `PERM` | FINANCE:update | `FINANCE` | [src/finance/finance.controller.ts:307](../src/finance/finance.controller.ts:307) |
| `GET` | `/finance/credit-offsets/customer/:customerId` | `PERM` | FINANCE:view | SALES:view | `FINANCE` | [src/finance/finance.controller.ts:283](../src/finance/finance.controller.ts:283) |
| `POST` | `/finance/delivery-expense/:deliveryId` | `PERM` | FINANCE:create | `FINANCE` | [src/finance/finance.controller.ts:124](../src/finance/finance.controller.ts:124) |
| `POST` | `/finance/delivery-expense/batch` | `PERM` | FINANCE:create | `FINANCE` | [src/finance/finance.controller.ts:114](../src/finance/finance.controller.ts:114) |
| `GET` | `/finance/history/:refCode` | `PERM` | FINANCE:view | `FINANCE` | [src/finance/finance.controller.ts:153](../src/finance/finance.controller.ts:153) |
| `POST` | `/finance/opening-balances/:id/receipts` | `PERM` | FINANCE:create | `FINANCE` | [src/finance/finance.controller.ts:82](../src/finance/finance.controller.ts:82) |
| `POST` | `/finance/payment` | `PERM` | SALES:create | SALES:update | FINANCE:create | `FINANCE` | [src/finance/finance.controller.ts:161](../src/finance/finance.controller.ts:161) |
| `POST` | `/finance/payment/bulk-po` | `PERM` | FINANCE:create | `FINANCE` | [src/finance/finance.controller.ts:196](../src/finance/finance.controller.ts:196) |
| `POST` | `/finance/payment/fix-mapping` | `PERM` | FINANCE:update | `FINANCE` | [src/finance/finance.controller.ts:204](../src/finance/finance.controller.ts:204) |
| `POST` | `/finance/payment/po` | `PERM` | FINANCE:create | `FINANCE` | [src/finance/finance.controller.ts:188](../src/finance/finance.controller.ts:188) |
| `GET` | `/finance/periods` | `PERM` | FINANCE:view | `FINANCE` | [src/finance/accounting-periods.controller.ts:32](../src/finance/accounting-periods.controller.ts:32) |
| `GET` | `/finance/periods/:periodKey` | `PERM` | FINANCE:view | `FINANCE` | [src/finance/accounting-periods.controller.ts:55](../src/finance/accounting-periods.controller.ts:55) |
| `POST` | `/finance/periods/:periodKey/lock` | `PERM` | FINANCE:update | `FINANCE` | [src/finance/accounting-periods.controller.ts:82](../src/finance/accounting-periods.controller.ts:82) |
| `PUT` | `/finance/periods/:periodKey/reconciliation` | `PERM` | FINANCE:update | `FINANCE` | [src/finance/accounting-periods.controller.ts:63](../src/finance/accounting-periods.controller.ts:63) |
| `POST` | `/finance/periods/:periodKey/reopen` | `PERM` | FINANCE:delete | `FINANCE` | [src/finance/accounting-periods.controller.ts:94](../src/finance/accounting-periods.controller.ts:94) |
| `GET` | `/finance/periods/audit-logs` | `PERM` | FINANCE:view | `FINANCE` | [src/finance/accounting-periods.controller.ts:40](../src/finance/accounting-periods.controller.ts:40) |
| `GET` | `/finance/report` | `PERM` | FINANCE:view | `FINANCE` | [src/finance/finance.controller.ts:136](../src/finance/finance.controller.ts:136) |
| `GET` | `/finance/sales-returns` | `PERM` | FINANCE:view | `FINANCE` | [src/finance/finance.controller.ts:212](../src/finance/finance.controller.ts:212) |
| `POST` | `/finance/sales-returns/:id/settle` | `PERM` | FINANCE:update | `FINANCE` | [src/finance/finance.controller.ts:245](../src/finance/finance.controller.ts:245) |
| `GET` | `/finance/sales-returns/:id/settlement-summary` | `PERM` | FINANCE:view | `FINANCE` | [src/finance/finance.controller.ts:234](../src/finance/finance.controller.ts:234) |
| `POST` | `/finance/sales-returns/:id/vat` | `PERM` | FINANCE:update | `FINANCE` | [src/finance/finance.controller.ts:266](../src/finance/finance.controller.ts:266) |
| `GET` | `/finance/so-profit` | `PERM` | FINANCE:view | `FINANCE` | [src/finance/finance.controller.ts:143](../src/finance/finance.controller.ts:143) |
| `GET` | `/finance/summary` | `PERM` | FINANCE:view | `FINANCE` | [src/finance/finance.controller.ts:52](../src/finance/finance.controller.ts:52) |
| `POST` | `/finance/suppliers/:id/apply-credit` | `PERM` | FINANCE:create | `FINANCE` | [src/finance/finance.controller.ts:181](../src/finance/finance.controller.ts:181) |
| `POST` | `/finance/suppliers/:id/debt-adjustment` | `PERM` | FINANCE:create | `FINANCE` | [src/finance/finance.controller.ts:174](../src/finance/finance.controller.ts:174) |
| `GET` | `/finance/transactions` | `PERM` | FINANCE:view | `FINANCE` | [src/finance/finance.controller.ts:58](../src/finance/finance.controller.ts:58) |
| `POST` | `/finance/transactions` | `PERM` | FINANCE:create | `FINANCE` | [src/finance/finance.controller.ts:72](../src/finance/finance.controller.ts:72) |
| `DELETE` | `/finance/transactions/:id` | `PERM` | FINANCE:delete | SALES:update | `FINANCE` | [src/finance/finance.controller.ts:79](../src/finance/finance.controller.ts:79) |
| `PUT` | `/finance/transactions/:id` | `PERM` | FINANCE:update | SALES:update | `FINANCE` | [src/finance/finance.controller.ts:76](../src/finance/finance.controller.ts:76) |
| `POST` | `/finance/transactions/:id/account` | `PERM` | FINANCE:update | `FINANCE` | [src/finance/finance.controller.ts:89](../src/finance/finance.controller.ts:89) |
| `PUT` | `/finance/transactions/:id/approve` | `PERM` | FINANCE:update | `FINANCE` | [src/finance/finance.controller.ts:96](../src/finance/finance.controller.ts:96) |
| `PUT` | `/finance/transactions/:id/return` | `PERM` | FINANCE:update | `FINANCE` | [src/finance/finance.controller.ts:107](../src/finance/finance.controller.ts:107) |
| `GET` | `/health` | `PUBLIC` | - | `CORE` | [src/app.controller.ts:22](../src/app.controller.ts:22) |
| `GET` | `/help/content` | `AUTH` | AUTH | `CORE` | [src/help/help.controller.ts:61](../src/help/help.controller.ts:61) |
| `POST` | `/help/feedback` | `AUTH` | AUTH | `CORE` | [src/help/help.controller.ts:113](../src/help/help.controller.ts:113) |
| `GET` | `/help/feedback/summary` | `PERM` | SYSTEM:view | `CORE` | [src/help/help.controller.ts:136](../src/help/help.controller.ts:136) |
| `POST` | `/hr/assessments/:id/approve-interview` | `PERM` | HR:update | `HR` | [src/hr/hr.controller.ts:557](../src/hr/hr.controller.ts:557) |
| `POST` | `/hr/assessments/:id/reject` | `PERM` | HR:update | `HR` | [src/hr/hr.controller.ts:568](../src/hr/hr.controller.ts:568) |
| `GET` | `/hr/assets` | `PERM` | HR:view | `HR` | [src/hr/hr.controller.ts:274](../src/hr/hr.controller.ts:274) |
| `POST` | `/hr/assets` | `PERM` | HR:create | `HR` | [src/hr/hr.controller.ts:282](../src/hr/hr.controller.ts:282) |
| `DELETE` | `/hr/assets/:id` | `PERM` | HR:delete | `HR` | [src/hr/hr.controller.ts:296](../src/hr/hr.controller.ts:296) |
| `PUT` | `/hr/assets/:id` | `PERM` | HR:update | `HR` | [src/hr/hr.controller.ts:289](../src/hr/hr.controller.ts:289) |
| `GET` | `/hr/attendances` | `PERM` | HR:view | `HR` | [src/hr/hr.controller.ts:122](../src/hr/hr.controller.ts:122) |
| `POST` | `/hr/attendances` | `PERM` | HR:create | `HR` | [src/hr/hr.controller.ts:151](../src/hr/hr.controller.ts:151) |
| `DELETE` | `/hr/attendances/:id` | `PERM` | HR:delete | `HR` | [src/hr/hr.controller.ts:165](../src/hr/hr.controller.ts:165) |
| `PUT` | `/hr/attendances/:id` | `PERM` | HR:update | `HR` | [src/hr/hr.controller.ts:158](../src/hr/hr.controller.ts:158) |
| `GET` | `/hr/balance/:employeeId` | `PERM` | HR:view | `HR` | [src/hr/hr.controller.ts:248](../src/hr/hr.controller.ts:248) |
| `POST` | `/hr/check-in` | `PERM` | HR:create | `HR` | [src/hr/hr.controller.ts:137](../src/hr/hr.controller.ts:137) |
| `POST` | `/hr/check-out` | `PERM` | HR:create | `HR` | [src/hr/hr.controller.ts:144](../src/hr/hr.controller.ts:144) |
| `GET` | `/hr/employee-reviews` | `PERM` | HR:view | `HR` | [src/hr/hr.controller.ts:669](../src/hr/hr.controller.ts:669) |
| `POST` | `/hr/employee-reviews/:id/submit` | `PERM` | HR:create | `HR` | [src/hr/hr.controller.ts:682](../src/hr/hr.controller.ts:682) |
| `GET` | `/hr/employees` | `PERM` | HR:view | `HR` | [src/hr/hr.controller.ts:69](../src/hr/hr.controller.ts:69) |
| `POST` | `/hr/employees` | `PERM` | HR:create | `HR` | [src/hr/hr.controller.ts:93](../src/hr/hr.controller.ts:93) |
| `DELETE` | `/hr/employees/:id` | `PERM` | HR:delete | `HR` | [src/hr/hr.controller.ts:114](../src/hr/hr.controller.ts:114) |
| `GET` | `/hr/employees/:id` | `PERM` | HR:view | `HR` | [src/hr/hr.controller.ts:85](../src/hr/hr.controller.ts:85) |
| `PUT` | `/hr/employees/:id` | `PERM` | HR:update | `HR` | [src/hr/hr.controller.ts:104](../src/hr/hr.controller.ts:104) |
| `GET` | `/hr/employees/by-user/:userId` | `PERM` | HR:view | `HR` | [src/hr/hr.controller.ts:77](../src/hr/hr.controller.ts:77) |
| `GET` | `/hr/entitlements` | `PERM` | HR:view | `HR` | [src/hr/hr.controller.ts:221](../src/hr/hr.controller.ts:221) |
| `POST` | `/hr/entitlements` | `PERM` | HR:create | `HR` | [src/hr/hr.controller.ts:234](../src/hr/hr.controller.ts:234) |
| `PUT` | `/hr/entitlements/:id` | `PERM` | HR:update | `HR` | [src/hr/hr.controller.ts:241](../src/hr/hr.controller.ts:241) |
| `GET` | `/hr/leave-carryover-config` | `PERM` | HR:view | `HR` | [src/hr/hr.controller.ts:259](../src/hr/hr.controller.ts:259) |
| `PUT` | `/hr/leave-carryover-config` | `PERM` | HR:update | `HR` | [src/hr/hr.controller.ts:266](../src/hr/hr.controller.ts:266) |
| `GET` | `/hr/leaves` | `PERM` | HR:view | `HR` | [src/hr/hr.controller.ts:173](../src/hr/hr.controller.ts:173) |
| `POST` | `/hr/leaves` | `PERM` | HR:create | `HR` | [src/hr/hr.controller.ts:195](../src/hr/hr.controller.ts:195) |
| `DELETE` | `/hr/leaves/:id` | `PERM` | HR:delete | `HR` | [src/hr/hr.controller.ts:213](../src/hr/hr.controller.ts:213) |
| `PUT` | `/hr/leaves/:id/approve` | `PERM` | HR:update | `HR` | [src/hr/hr.controller.ts:202](../src/hr/hr.controller.ts:202) |
| `GET` | `/hr/me` | `AUTH` | selfOr(HR:view) | `HR` | [src/hr/hr-me.controller.ts:51](../src/hr/hr-me.controller.ts:51) |
| `GET` | `/hr/me/assets` | `AUTH` | selfOr(HR:view) | `HR` | [src/hr/hr-me.controller.ts:159](../src/hr/hr-me.controller.ts:159) |
| `GET` | `/hr/me/attendances` | `AUTH` | selfOr(HR:view) | `HR` | [src/hr/hr-me.controller.ts:57](../src/hr/hr-me.controller.ts:57) |
| `GET` | `/hr/me/attendances/:id` | `AUTH` | selfOr(HR:view) | `HR` | [src/hr/hr-me.controller.ts:75](../src/hr/hr-me.controller.ts:75) |
| `GET` | `/hr/me/balance` | `AUTH` | selfOr(HR:view) | `HR` | [src/hr/hr-me.controller.ts:166](../src/hr/hr-me.controller.ts:166) |
| `POST` | `/hr/me/check-in` | `AUTH` | selfOr(HR:create) | `HR` | [src/hr/hr-me.controller.ts:177](../src/hr/hr-me.controller.ts:177) |
| `POST` | `/hr/me/check-out` | `AUTH` | selfOr(HR:create) | `HR` | [src/hr/hr-me.controller.ts:184](../src/hr/hr-me.controller.ts:184) |
| `GET` | `/hr/me/leaves` | `AUTH` | selfOr(HR:view) | `HR` | [src/hr/hr-me.controller.ts:89](../src/hr/hr-me.controller.ts:89) |
| `POST` | `/hr/me/leaves` | `AUTH` | selfOr(HR:create) | `HR` | [src/hr/hr-me.controller.ts:114](../src/hr/hr-me.controller.ts:114) |
| `GET` | `/hr/me/leaves/:id` | `AUTH` | selfOr(HR:view) | `HR` | [src/hr/hr-me.controller.ts:100](../src/hr/hr-me.controller.ts:100) |
| `GET` | `/hr/me/payslips` | `AUTH` | selfOr(HR:view) | `HR` | [src/hr/hr-me.controller.ts:130](../src/hr/hr-me.controller.ts:130) |
| `GET` | `/hr/me/payslips/:id` | `AUTH` | selfOr(HR:view) | `HR` | [src/hr/hr-me.controller.ts:145](../src/hr/hr-me.controller.ts:145) |
| `GET` | `/hr/me/reviews` | `AUTH` | selfOr(HR:view) | `HR` | [src/hr/hr-me.controller.ts:191](../src/hr/hr-me.controller.ts:191) |
| `POST` | `/hr/me/reviews/:id/submit` | `AUTH` | selfOr(HR:create) | `HR` | [src/hr/hr-me.controller.ts:199](../src/hr/hr-me.controller.ts:199) |
| `GET` | `/hr/payslips` | `PERM` | HR:view | `HR` | [src/hr/hr.controller.ts:304](../src/hr/hr.controller.ts:304) |
| `POST` | `/hr/payslips` | `PERM` | HR:create | `HR` | [src/hr/hr.controller.ts:359](../src/hr/hr.controller.ts:359) |
| `DELETE` | `/hr/payslips/:id` | `PERM` | HR:delete | `HR` | [src/hr/hr.controller.ts:401](../src/hr/hr.controller.ts:401) |
| `PUT` | `/hr/payslips/:id` | `PERM` | HR:update | `HR` | [src/hr/hr.controller.ts:368](../src/hr/hr.controller.ts:368) |
| `POST` | `/hr/payslips/:id/approve` | `PERM` | HR:update | `HR` | [src/hr/hr.controller.ts:378](../src/hr/hr.controller.ts:378) |
| `POST` | `/hr/payslips/:id/pay` | `PERM` | FINANCE:create | `HR` | [src/hr/hr.controller.ts:393](../src/hr/hr.controller.ts:393) |
| `GET` | `/hr/payslips/approved` | `PERM` | FINANCE:create | `HR` | [src/hr/hr.controller.ts:385](../src/hr/hr.controller.ts:385) |
| `GET` | `/hr/payslips/work-summary` | `PERM` | HR:view | `HR` | [src/hr/hr.controller.ts:333](../src/hr/hr.controller.ts:333) |
| `GET` | `/hr/recruitment/assessments/:candidateId` | `PERM` | HR:view | `HR` | [src/hr/hr.controller.ts:536](../src/hr/hr.controller.ts:536) |
| `PUT` | `/hr/recruitment/assessments/:id` | `PERM` | HR:update | `HR` | [src/hr/hr.controller.ts:550](../src/hr/hr.controller.ts:550) |
| `POST` | `/hr/recruitment/assessments/:id/approve-interview` | `PERM` | HR:update | `HR` | [src/hr/hr.controller.ts:557](../src/hr/hr.controller.ts:557) |
| `POST` | `/hr/recruitment/assessments/:id/evaluate` | `PERM` | HR:update | `HR` | [src/hr/hr.controller.ts:543](../src/hr/hr.controller.ts:543) |
| `POST` | `/hr/recruitment/assessments/:id/reject` | `PERM` | HR:update | `HR` | [src/hr/hr.controller.ts:568](../src/hr/hr.controller.ts:568) |
| `GET` | `/hr/recruitment/candidates` | `PERM` | HR:view | `HR` | [src/hr/hr.controller.ts:478](../src/hr/hr.controller.ts:478) |
| `POST` | `/hr/recruitment/candidates` | `PERM` | HR:create | `HR` | [src/hr/hr.controller.ts:486](../src/hr/hr.controller.ts:486) |
| `DELETE` | `/hr/recruitment/candidates/:id` | `PERM` | HR:delete | `HR` | [src/hr/hr.controller.ts:500](../src/hr/hr.controller.ts:500) |
| `PUT` | `/hr/recruitment/candidates/:id` | `PERM` | HR:update | `HR` | [src/hr/hr.controller.ts:493](../src/hr/hr.controller.ts:493) |
| `GET` | `/hr/recruitment/candidates/:id/email/preview` | `PERM` | HR:update | `HR` | [src/hr/hr.controller.ts:507](../src/hr/hr.controller.ts:507) |
| `POST` | `/hr/recruitment/candidates/:id/email/send` | `PERM` | HR:update | `HR` | [src/hr/hr.controller.ts:515](../src/hr/hr.controller.ts:515) |
| `POST` | `/hr/recruitment/candidates/:id/generate-questions` | `PERM` | HR:update | `HR` | [src/hr/hr.controller.ts:529](../src/hr/hr.controller.ts:529) |
| `POST` | `/hr/recruitment/candidates/:id/send-assessment` | `PERM` | HR:update | `HR` | [src/hr/hr.controller.ts:522](../src/hr/hr.controller.ts:522) |
| `GET` | `/hr/recruitment/interviews` | `PERM` | HR:view | `HR` | [src/hr/hr.controller.ts:579](../src/hr/hr.controller.ts:579) |
| `POST` | `/hr/recruitment/interviews` | `PERM` | HR:create | `HR` | [src/hr/hr.controller.ts:587](../src/hr/hr.controller.ts:587) |
| `DELETE` | `/hr/recruitment/interviews/:id` | `PERM` | HR:delete | `HR` | [src/hr/hr.controller.ts:601](../src/hr/hr.controller.ts:601) |
| `PUT` | `/hr/recruitment/interviews/:id` | `PERM` | HR:update | `HR` | [src/hr/hr.controller.ts:594](../src/hr/hr.controller.ts:594) |
| `GET` | `/hr/recruitment/jobs` | `PERM` | HR:view | `HR` | [src/hr/hr.controller.ts:440](../src/hr/hr.controller.ts:440) |
| `POST` | `/hr/recruitment/jobs` | `PERM` | HR:create | `HR` | [src/hr/hr.controller.ts:447](../src/hr/hr.controller.ts:447) |
| `DELETE` | `/hr/recruitment/jobs/:id` | `PERM` | HR:delete | `HR` | [src/hr/hr.controller.ts:461](../src/hr/hr.controller.ts:461) |
| `PUT` | `/hr/recruitment/jobs/:id` | `PERM` | HR:update | `HR` | [src/hr/hr.controller.ts:454](../src/hr/hr.controller.ts:454) |
| `POST` | `/hr/recruitment/jobs/parse-requirements` | `PERM` | HR:create | `HR` | [src/hr/hr.controller.ts:468](../src/hr/hr.controller.ts:468) |
| `GET` | `/hr/review-campaigns` | `PERM` | HR:view | `HR` | [src/hr/hr.controller.ts:639](../src/hr/hr.controller.ts:639) |
| `POST` | `/hr/review-campaigns` | `PERM` | HR:create | `HR` | [src/hr/hr.controller.ts:647](../src/hr/hr.controller.ts:647) |
| `DELETE` | `/hr/review-campaigns/:id` | `PERM` | HR:delete | `HR` | [src/hr/hr.controller.ts:661](../src/hr/hr.controller.ts:661) |
| `PUT` | `/hr/review-campaigns/:id` | `PERM` | HR:update | `HR` | [src/hr/hr.controller.ts:654](../src/hr/hr.controller.ts:654) |
| `GET` | `/hr/review-questions` | `PERM` | HR:view | `HR` | [src/hr/hr.controller.ts:610](../src/hr/hr.controller.ts:610) |
| `POST` | `/hr/review-questions` | `PERM` | HR:create | `HR` | [src/hr/hr.controller.ts:617](../src/hr/hr.controller.ts:617) |
| `POST` | `/hr/review-questions-seed` | `PERM` | HR:create | `HR` | [src/hr/hr.controller.ts:689](../src/hr/hr.controller.ts:689) |
| `DELETE` | `/hr/review-questions/:id` | `PERM` | HR:delete | `HR` | [src/hr/hr.controller.ts:631](../src/hr/hr.controller.ts:631) |
| `PUT` | `/hr/review-questions/:id` | `PERM` | HR:update | `HR` | [src/hr/hr.controller.ts:624](../src/hr/hr.controller.ts:624) |
| `GET` | `/hr/shifts` | `PERM` | HR:view | `HR` | [src/hr/hr.controller.ts:40](../src/hr/hr.controller.ts:40) |
| `POST` | `/hr/shifts` | `PERM` | HR:create | `HR` | [src/hr/hr.controller.ts:47](../src/hr/hr.controller.ts:47) |
| `DELETE` | `/hr/shifts/:id` | `PERM` | HR:delete | `HR` | [src/hr/hr.controller.ts:61](../src/hr/hr.controller.ts:61) |
| `PUT` | `/hr/shifts/:id` | `PERM` | HR:update | `HR` | [src/hr/hr.controller.ts:54](../src/hr/hr.controller.ts:54) |
| `GET` | `/hr/trainings` | `PERM` | HR:view | `HR` | [src/hr/hr.controller.ts:409](../src/hr/hr.controller.ts:409) |
| `POST` | `/hr/trainings` | `PERM` | HR:create | `HR` | [src/hr/hr.controller.ts:417](../src/hr/hr.controller.ts:417) |
| `DELETE` | `/hr/trainings/:id` | `PERM` | HR:delete | `HR` | [src/hr/hr.controller.ts:431](../src/hr/hr.controller.ts:431) |
| `PUT` | `/hr/trainings/:id` | `PERM` | HR:update | `HR` | [src/hr/hr.controller.ts:424](../src/hr/hr.controller.ts:424) |
| `POST` | `/inventory/adjust` | `PERM` | INVENTORY:create | `INVENTORY` | [src/inventory/inventory.controller.ts:228](../src/inventory/inventory.controller.ts:228) |
| `GET` | `/inventory/adjustment-requests` | `PERM` | INVENTORY:view | `INVENTORY` | [src/inventory/inventory.controller.ts:273](../src/inventory/inventory.controller.ts:273) |
| `POST` | `/inventory/adjustment-requests/:id/approve` | `PERM` | INVENTORY_ADJ_APPROVE:update | `INVENTORY` | [src/inventory/inventory.controller.ts:290](../src/inventory/inventory.controller.ts:290) |
| `POST` | `/inventory/adjustment-requests/:id/reject` | `PERM` | INVENTORY_ADJ_APPROVE:update | `INVENTORY` | [src/inventory/inventory.controller.ts:303](../src/inventory/inventory.controller.ts:303) |
| `GET` | `/inventory/adjustment-requests/settings` | `PERM` | INVENTORY:view | `INVENTORY` | [src/inventory/inventory.controller.ts:282](../src/inventory/inventory.controller.ts:282) |
| `POST` | `/inventory/convert-btp` | `PERM` | INVENTORY:create | `INVENTORY` | [src/inventory/inventory.controller.ts:354](../src/inventory/inventory.controller.ts:354) |
| `POST` | `/inventory/deliveries/:id/confirm` | `PERM` | INVENTORY:create | `INVENTORY` | [src/inventory/inventory.controller.ts:426](../src/inventory/inventory.controller.ts:426) |
| `GET` | `/inventory/deliveries/completed` | `PERM` | INVENTORY:view | `INVENTORY` | [src/inventory/inventory.controller.ts:420](../src/inventory/inventory.controller.ts:420) |
| `GET` | `/inventory/deliveries/pending` | `PERM` | INVENTORY:view | `INVENTORY` | [src/inventory/inventory.controller.ts:406](../src/inventory/inventory.controller.ts:406) |
| `GET` | `/inventory/goods-issue` | `PERM` | INVENTORY:view | `INVENTORY` | [src/inventory/inventory.controller.ts:507](../src/inventory/inventory.controller.ts:507) |
| `POST` | `/inventory/goods-issue` | `PERM` | INVENTORY:create | `INVENTORY` | [src/inventory/inventory.controller.ts:466](../src/inventory/inventory.controller.ts:466) |
| `DELETE` | `/inventory/goods-issue/:id` | `PERM` | INVENTORY:delete | `INVENTORY` | [src/inventory/inventory.controller.ts:540](../src/inventory/inventory.controller.ts:540) |
| `GET` | `/inventory/goods-issue/:id` | `PERM` | INVENTORY:view | `INVENTORY` | [src/inventory/inventory.controller.ts:522](../src/inventory/inventory.controller.ts:522) |
| `PUT` | `/inventory/goods-issue/:id` | `PERM` | INVENTORY:update | `INVENTORY` | [src/inventory/inventory.controller.ts:473](../src/inventory/inventory.controller.ts:473) |
| `POST` | `/inventory/goods-issue/:id/confirm` | `PERM` | INVENTORY:create | `INVENTORY` | [src/inventory/inventory.controller.ts:528](../src/inventory/inventory.controller.ts:528) |
| `POST` | `/inventory/goods-issue/:id/delivered` | `PERM` | INVENTORY:create | `INVENTORY` | [src/inventory/inventory.controller.ts:534](../src/inventory/inventory.controller.ts:534) |
| `POST` | `/inventory/goods-issue/:id/link-po` | `PERM` | INVENTORY:create | `INVENTORY` | [src/inventory/inventory.controller.ts:501](../src/inventory/inventory.controller.ts:501) |
| `GET` | `/inventory/goods-issue/unlinked/:pfoId` | `PERM` | INVENTORY:view | `INVENTORY` | [src/inventory/inventory.controller.ts:480](../src/inventory/inventory.controller.ts:480) |
| `DELETE` | `/inventory/goods-receipt/:id` | `PERM` | INVENTORY:delete | `INVENTORY` | [src/inventory/inventory.controller.ts:399](../src/inventory/inventory.controller.ts:399) |
| `POST` | `/inventory/goods-receipt/:id/confirm` | `PERM` | INVENTORY:create | `INVENTORY` | [src/inventory/inventory.controller.ts:392](../src/inventory/inventory.controller.ts:392) |
| `POST` | `/inventory/goods-receipt/draft` | `PERM` | INVENTORY:create | `INVENTORY` | [src/inventory/inventory.controller.ts:366](../src/inventory/inventory.controller.ts:366) |
| `GET` | `/inventory/goods-receipt/pending` | `PERM` | INVENTORY:view | `INVENTORY` | [src/inventory/inventory.controller.ts:372](../src/inventory/inventory.controller.ts:372) |
| `GET` | `/inventory/goods-receipt/po/:poId` | `PERM` | INVENTORY:view | PURCHASE:view | `INVENTORY` | [src/inventory/inventory.controller.ts:386](../src/inventory/inventory.controller.ts:386) |
| `GET` | `/inventory/history` | `PERM` | INVENTORY:view | `INVENTORY` | [src/inventory/inventory.controller.ts:146](../src/inventory/inventory.controller.ts:146) |
| `GET` | `/inventory/low-stock` | `PERM` | INVENTORY:view | `INVENTORY` | [src/inventory/inventory.controller.ts:191](../src/inventory/inventory.controller.ts:191) |
| `GET` | `/inventory/purchase-returns` | `PERM` | INVENTORY:view | PURCHASE:view | PRODUCTION:view | FINANCE:view | `INVENTORY` | [src/inventory/purchase-returns.controller.ts:62](../src/inventory/purchase-returns.controller.ts:62) |
| `POST` | `/inventory/purchase-returns` | `PERM` | PURCHASE:create | INVENTORY:create | PRODUCTION:create | `INVENTORY` | [src/inventory/purchase-returns.controller.ts:163](../src/inventory/purchase-returns.controller.ts:163) |
| `DELETE` | `/inventory/purchase-returns/:id` | `PERM` | PURCHASE:delete | INVENTORY:delete | PRODUCTION:delete | `INVENTORY` | [src/inventory/purchase-returns.controller.ts:281](../src/inventory/purchase-returns.controller.ts:281) |
| `GET` | `/inventory/purchase-returns/:id` | `PERM` | INVENTORY:view | PURCHASE:view | PRODUCTION:view | FINANCE:view | `INVENTORY` | [src/inventory/purchase-returns.controller.ts:141](../src/inventory/purchase-returns.controller.ts:141) |
| `PUT` | `/inventory/purchase-returns/:id` | `PERM` | PURCHASE:update | INVENTORY:update | PRODUCTION:update | `INVENTORY` | [src/inventory/purchase-returns.controller.ts:181](../src/inventory/purchase-returns.controller.ts:181) |
| `POST` | `/inventory/purchase-returns/:id/cancel` | `PERM` | PURCHASE:update | INVENTORY:delete | PRODUCTION:update | `INVENTORY` | [src/inventory/purchase-returns.controller.ts:262](../src/inventory/purchase-returns.controller.ts:262) |
| `POST` | `/inventory/purchase-returns/:id/confirm-stock` | `PERM` | INVENTORY:create | `INVENTORY` | [src/inventory/purchase-returns.controller.ts:214](../src/inventory/purchase-returns.controller.ts:214) |
| `POST` | `/inventory/purchase-returns/:id/convert-to-debt-offset` | `PERM` | FINANCE:create | FINANCE:update | `INVENTORY` | [src/inventory/purchase-returns.controller.ts:251](../src/inventory/purchase-returns.controller.ts:251) |
| `POST` | `/inventory/purchase-returns/:id/settle` | `PERM` | FINANCE:create | FINANCE:update | `INVENTORY` | [src/inventory/purchase-returns.controller.ts:232](../src/inventory/purchase-returns.controller.ts:232) |
| `GET` | `/inventory/purchase-returns/:id/settlement-summary` | `PERM` | FINANCE:view | PURCHASE:view | INVENTORY:view | `INVENTORY` | [src/inventory/purchase-returns.controller.ts:126](../src/inventory/purchase-returns.controller.ts:126) |
| `POST` | `/inventory/purchase-returns/:id/submit` | `PERM` | PURCHASE:update | INVENTORY:create | PRODUCTION:update | `INVENTORY` | [src/inventory/purchase-returns.controller.ts:199](../src/inventory/purchase-returns.controller.ts:199) |
| `GET` | `/inventory/purchase-returns/returnable/goods-issue/:issueId` | `PERM` | INVENTORY:view | PRODUCTION:view | PURCHASE:view | FINANCE:view | `INVENTORY` | [src/inventory/purchase-returns.controller.ts:109](../src/inventory/purchase-returns.controller.ts:109) |
| `GET` | `/inventory/purchase-returns/returnable/po/:poId` | `PERM` | INVENTORY:view | PURCHASE:view | FINANCE:view | `INVENTORY` | [src/inventory/purchase-returns.controller.ts:98](../src/inventory/purchase-returns.controller.ts:98) |
| `POST` | `/inventory/reset` | `PERM` | INVENTORY:delete | `INVENTORY` | [src/inventory/inventory.controller.ts:316](../src/inventory/inventory.controller.ts:316) |
| `GET` | `/inventory/sales-returns` | `PERM` | INVENTORY:view | `INVENTORY` | [src/inventory/inventory.controller.ts:571](../src/inventory/inventory.controller.ts:571) |
| `POST` | `/inventory/sales-returns/:id/receive` | `PERM` | INVENTORY:update | `INVENTORY` | [src/inventory/inventory.controller.ts:598](../src/inventory/inventory.controller.ts:598) |
| `GET` | `/inventory/samples/stocks` | `PERM` | INVENTORY:view | `INVENTORY` | [src/inventory/samples/inventory-samples.controller.ts:86](../src/inventory/samples/inventory-samples.controller.ts:86) |
| `GET` | `/inventory/samples/transactions` | `PERM` | INVENTORY:view | `INVENTORY` | [src/inventory/samples/inventory-samples.controller.ts:17](../src/inventory/samples/inventory-samples.controller.ts:17) |
| `POST` | `/inventory/samples/transactions` | `PERM` | INVENTORY:create | `INVENTORY` | [src/inventory/samples/inventory-samples.controller.ts:33](../src/inventory/samples/inventory-samples.controller.ts:33) |
| `DELETE` | `/inventory/samples/transactions/:id` | `PERM` | INVENTORY:delete | `INVENTORY` | [src/inventory/samples/inventory-samples.controller.ts:80](../src/inventory/samples/inventory-samples.controller.ts:80) |
| `GET` | `/inventory/samples/transactions/:id` | `PERM` | INVENTORY:view | `INVENTORY` | [src/inventory/samples/inventory-samples.controller.ts:68](../src/inventory/samples/inventory-samples.controller.ts:68) |
| `PUT` | `/inventory/samples/transactions/:id` | `PERM` | INVENTORY:update | `INVENTORY` | [src/inventory/samples/inventory-samples.controller.ts:51](../src/inventory/samples/inventory-samples.controller.ts:51) |
| `POST` | `/inventory/samples/transactions/:id/confirm` | `PERM` | INVENTORY:create | `INVENTORY` | [src/inventory/samples/inventory-samples.controller.ts:74](../src/inventory/samples/inventory-samples.controller.ts:74) |
| `GET` | `/inventory/shipping-carriers` | `PERM` | INVENTORY:view | `INVENTORY` | [src/inventory/inventory.controller.ts:438](../src/inventory/inventory.controller.ts:438) |
| `POST` | `/inventory/shipping-carriers` | `PERM` | INVENTORY:create | `INVENTORY` | [src/inventory/inventory.controller.ts:444](../src/inventory/inventory.controller.ts:444) |
| `DELETE` | `/inventory/shipping-carriers/:id` | `PERM` | INVENTORY:delete | `INVENTORY` | [src/inventory/inventory.controller.ts:456](../src/inventory/inventory.controller.ts:456) |
| `PUT` | `/inventory/shipping-carriers/:id` | `PERM` | INVENTORY:update | `INVENTORY` | [src/inventory/inventory.controller.ts:450](../src/inventory/inventory.controller.ts:450) |
| `GET` | `/inventory/stocks` | `PERM` | INVENTORY:view | `INVENTORY` | [src/inventory/inventory.controller.ts:164](../src/inventory/inventory.controller.ts:164) |
| `GET` | `/inventory/supplier-stocks/:supplierId` | `PERM` | INVENTORY:view | `INVENTORY` | [src/inventory/inventory.controller.ts:557](../src/inventory/inventory.controller.ts:557) |
| `GET` | `/inventory/supplier-stocks/all` | `PERM` | INVENTORY:view | `INVENTORY` | [src/inventory/inventory.controller.ts:551](../src/inventory/inventory.controller.ts:551) |
| `POST` | `/inventory/transfer` | `PERM` | INVENTORY:create | `INVENTORY` | [src/inventory/inventory.controller.ts:324](../src/inventory/inventory.controller.ts:324) |
| `GET` | `/inventory/vouchers` | `PERM` | INVENTORY:view | `INVENTORY` | [src/inventory/inventory-vouchers.controller.ts:56](../src/inventory/inventory-vouchers.controller.ts:56) |
| `POST` | `/inventory/vouchers` | `PERM` | INVENTORY:create | `INVENTORY` | [src/inventory/inventory-vouchers.controller.ts:99](../src/inventory/inventory-vouchers.controller.ts:99) |
| `DELETE` | `/inventory/vouchers/:id` | `PERM` | INVENTORY:delete | `INVENTORY` | [src/inventory/inventory-vouchers.controller.ts:172](../src/inventory/inventory-vouchers.controller.ts:172) |
| `GET` | `/inventory/vouchers/:id` | `PERM` | INVENTORY:view | `INVENTORY` | [src/inventory/inventory-vouchers.controller.ts:85](../src/inventory/inventory-vouchers.controller.ts:85) |
| `PATCH` | `/inventory/vouchers/:id` | `PERM` | INVENTORY:update | `INVENTORY` | [src/inventory/inventory-vouchers.controller.ts:117](../src/inventory/inventory-vouchers.controller.ts:117) |
| `PUT` | `/inventory/vouchers/:id` | `PERM` | INVENTORY:update | `INVENTORY` | [src/inventory/inventory-vouchers.controller.ts:106](../src/inventory/inventory-vouchers.controller.ts:106) |
| `PATCH` | `/inventory/vouchers/:id/counts` | `PERM` | INVENTORY:update | `INVENTORY` | [src/inventory/inventory-vouchers.controller.ts:128](../src/inventory/inventory-vouchers.controller.ts:128) |
| `POST` | `/inventory/vouchers/:id/post` | `PERM` | INVENTORY:update | `INVENTORY` | [src/inventory/inventory-vouchers.controller.ts:154](../src/inventory/inventory-vouchers.controller.ts:154) |
| `GET` | `/inventory/vouchers/:id/preview` | `PERM` | INVENTORY:view | `INVENTORY` | [src/inventory/inventory-vouchers.controller.ts:92](../src/inventory/inventory-vouchers.controller.ts:92) |
| `POST` | `/inventory/vouchers/:id/resnapshot` | `PERM` | INVENTORY:update | `INVENTORY` | [src/inventory/inventory-vouchers.controller.ts:139](../src/inventory/inventory-vouchers.controller.ts:139) |
| `POST` | `/inventory/vouchers/:id/reverse` | `PERM` | INVENTORY:update | `INVENTORY` | [src/inventory/inventory-vouchers.controller.ts:161](../src/inventory/inventory-vouchers.controller.ts:161) |
| `POST` | `/inventory/vouchers/preview` | `PERM` | INVENTORY:create | `INVENTORY` | [src/inventory/inventory-vouchers.controller.ts:76](../src/inventory/inventory-vouchers.controller.ts:76) |
| `GET` | `/inventory/warehouses` | `PERM` | INVENTORY:view | `INVENTORY` | [src/inventory/warehouses.controller.ts:35](../src/inventory/warehouses.controller.ts:35) |
| `POST` | `/inventory/warehouses` | `PERM` | INVENTORY:create | `INVENTORY` | [src/inventory/warehouses.controller.ts:57](../src/inventory/warehouses.controller.ts:57) |
| `DELETE` | `/inventory/warehouses/:id` | `PERM` | INVENTORY:delete | `INVENTORY` | [src/inventory/warehouses.controller.ts:89](../src/inventory/warehouses.controller.ts:89) |
| `GET` | `/inventory/warehouses/:id` | `PERM` | INVENTORY:view | `INVENTORY` | [src/inventory/warehouses.controller.ts:50](../src/inventory/warehouses.controller.ts:50) |
| `PATCH` | `/inventory/warehouses/:id` | `PERM` | INVENTORY:update | `INVENTORY` | [src/inventory/warehouses.controller.ts:77](../src/inventory/warehouses.controller.ts:77) |
| `PUT` | `/inventory/warehouses/:id` | `PERM` | INVENTORY:update | `INVENTORY` | [src/inventory/warehouses.controller.ts:65](../src/inventory/warehouses.controller.ts:65) |
| `GET` | `/lookups/cash-accounts` | `AUTH` | AUTH | `CORE` | [src/lookups/lookups.controller.ts:98](../src/lookups/lookups.controller.ts:98) |
| `GET` | `/lookups/categories` | `AUTH` | AUTH | `CORE` | [src/lookups/lookups.controller.ts:67](../src/lookups/lookups.controller.ts:67) |
| `GET` | `/lookups/customers` | `AUTH` | AUTH | `CORE` | [src/lookups/lookups.controller.ts:33](../src/lookups/lookups.controller.ts:33) |
| `GET` | `/lookups/employees` | `AUTH` | AUTH | `CORE` | [src/lookups/lookups.controller.ts:62](../src/lookups/lookups.controller.ts:62) |
| `GET` | `/lookups/materials` | `AUTH` | AUTH | `CORE` | [src/lookups/lookups.controller.ts:72](../src/lookups/lookups.controller.ts:72) |
| `GET` | `/lookups/pfos` | `AUTH` | AUTH | `CORE` | [src/lookups/lookups.controller.ts:127](../src/lookups/lookups.controller.ts:127) |
| `GET` | `/lookups/processes` | `AUTH` | AUTH | `CORE` | [src/lookups/lookups.controller.ts:122](../src/lookups/lookups.controller.ts:122) |
| `GET` | `/lookups/products` | `AUTH` | AUTH | `CORE` | [src/lookups/lookups.controller.ts:20](../src/lookups/lookups.controller.ts:20) |
| `GET` | `/lookups/project-tasks` | `AUTH` | AUTH | `CORE` | [src/lookups/lookups.controller.ts:82](../src/lookups/lookups.controller.ts:82) |
| `GET` | `/lookups/projects` | `AUTH` | AUTH | `CORE` | [src/lookups/lookups.controller.ts:77](../src/lookups/lookups.controller.ts:77) |
| `GET` | `/lookups/purchase-orders` | `AUTH` | AUTH | `CORE` | [src/lookups/lookups.controller.ts:117](../src/lookups/lookups.controller.ts:117) |
| `GET` | `/lookups/sales-orders` | `AUTH` | AUTH | `CORE` | [src/lookups/lookups.controller.ts:103](../src/lookups/lookups.controller.ts:103) |
| `GET` | `/lookups/suppliers` | `AUTH` | AUTH | `CORE` | [src/lookups/lookups.controller.ts:38](../src/lookups/lookups.controller.ts:38) |
| `GET` | `/lookups/user-groups` | `AUTH` | AUTH | `CORE` | [src/lookups/lookups.controller.ts:112](../src/lookups/lookups.controller.ts:112) |
| `GET` | `/lookups/users` | `AUTH` | AUTH | `CORE` | [src/lookups/lookups.controller.ts:15](../src/lookups/lookups.controller.ts:15) |
| `GET` | `/lookups/warehouses` | `AUTH` | AUTH | `CORE` | [src/lookups/lookups.controller.ts:47](../src/lookups/lookups.controller.ts:47) |
| `GET` | `/marketing/campaigns` | `PERM` | MARKETING:view | `MARKETING` | [src/marketing/marketing.controller.ts:30](../src/marketing/marketing.controller.ts:30) |
| `POST` | `/marketing/campaigns` | `PERM` | MARKETING:create | `MARKETING` | [src/marketing/marketing.controller.ts:43](../src/marketing/marketing.controller.ts:43) |
| `DELETE` | `/marketing/campaigns/:id` | `PERM` | MARKETING:delete | `MARKETING` | [src/marketing/marketing.controller.ts:67](../src/marketing/marketing.controller.ts:67) |
| `GET` | `/marketing/campaigns/:id` | `PERM` | MARKETING:view | `MARKETING` | [src/marketing/marketing.controller.ts:37](../src/marketing/marketing.controller.ts:37) |
| `PUT` | `/marketing/campaigns/:id` | `PERM` | MARKETING:update | `MARKETING` | [src/marketing/marketing.controller.ts:49](../src/marketing/marketing.controller.ts:49) |
| `PUT` | `/marketing/campaigns/:id/status` | `PERM` | MARKETING:update | `MARKETING` | [src/marketing/marketing.controller.ts:58](../src/marketing/marketing.controller.ts:58) |
| `GET` | `/marketing/dashboard` | `PERM` | MARKETING:view | `MARKETING` | [src/marketing/marketing.controller.ts:22](../src/marketing/marketing.controller.ts:22) |
| `GET` | `/marketing/segments` | `PERM` | MARKETING:view | `MARKETING` | [src/marketing/marketing.controller.ts:76](../src/marketing/marketing.controller.ts:76) |
| `POST` | `/marketing/segments` | `PERM` | MARKETING:create | `MARKETING` | [src/marketing/marketing.controller.ts:102](../src/marketing/marketing.controller.ts:102) |
| `DELETE` | `/marketing/segments/:id` | `PERM` | MARKETING:delete | `MARKETING` | [src/marketing/marketing.controller.ts:117](../src/marketing/marketing.controller.ts:117) |
| `GET` | `/marketing/segments/:id` | `PERM` | MARKETING:view | `MARKETING` | [src/marketing/marketing.controller.ts:83](../src/marketing/marketing.controller.ts:83) |
| `PUT` | `/marketing/segments/:id` | `PERM` | MARKETING:update | `MARKETING` | [src/marketing/marketing.controller.ts:108](../src/marketing/marketing.controller.ts:108) |
| `POST` | `/marketing/segments/:id/calculate` | `PERM` | MARKETING:update | `MARKETING` | [src/marketing/marketing.controller.ts:95](../src/marketing/marketing.controller.ts:95) |
| `GET` | `/marketing/segments/:id/customers` | `PERM` | MARKETING:view | `MARKETING` | [src/marketing/marketing.controller.ts:89](../src/marketing/marketing.controller.ts:89) |
| `GET` | `/marketing/workflows` | `PERM` | MARKETING:view | `MARKETING` | [src/marketing/marketing.controller.ts:126](../src/marketing/marketing.controller.ts:126) |
| `POST` | `/marketing/workflows` | `PERM` | MARKETING:create | `MARKETING` | [src/marketing/marketing.controller.ts:138](../src/marketing/marketing.controller.ts:138) |
| `DELETE` | `/marketing/workflows/:id` | `PERM` | MARKETING:delete | `MARKETING` | [src/marketing/marketing.controller.ts:162](../src/marketing/marketing.controller.ts:162) |
| `GET` | `/marketing/workflows/:id` | `PERM` | MARKETING:view | `MARKETING` | [src/marketing/marketing.controller.ts:132](../src/marketing/marketing.controller.ts:132) |
| `PUT` | `/marketing/workflows/:id` | `PERM` | MARKETING:update | `MARKETING` | [src/marketing/marketing.controller.ts:144](../src/marketing/marketing.controller.ts:144) |
| `PUT` | `/marketing/workflows/:id/status` | `PERM` | MARKETING:update | `MARKETING` | [src/marketing/marketing.controller.ts:153](../src/marketing/marketing.controller.ts:153) |
| `GET` | `/materials` | `PERM` | INVENTORY:view | PURCHASE:view | `INVENTORY` | [src/materials/materials.controller.ts:18](../src/materials/materials.controller.ts:18) |
| `POST` | `/materials` | `PERM` | INVENTORY:create | `INVENTORY` | [src/materials/materials.controller.ts:24](../src/materials/materials.controller.ts:24) |
| `DELETE` | `/materials/:id` | `PERM` | INVENTORY:delete | `INVENTORY` | [src/materials/materials.controller.ts:32](../src/materials/materials.controller.ts:32) |
| `PUT` | `/materials/:id` | `PERM` | INVENTORY:update | `INVENTORY` | [src/materials/materials.controller.ts:28](../src/materials/materials.controller.ts:28) |
| `POST` | `/materials/:id/deactivate` | `PERM` | INVENTORY:update | `INVENTORY` | [src/materials/materials.controller.ts:38](../src/materials/materials.controller.ts:38) |
| `POST` | `/materials/:id/reactivate` | `PERM` | INVENTORY:update | `INVENTORY` | [src/materials/materials.controller.ts:44](../src/materials/materials.controller.ts:44) |
| `GET` | `/me/entitlements` | `AUTH` | AUTH | `CORE` | [src/common/packages/me-entitlements.controller.ts:59](../src/common/packages/me-entitlements.controller.ts:59) |
| `GET` | `/notifications` | `AUTH` | AUTH | `CORE` | [src/notifications/notifications.controller.ts:90](../src/notifications/notifications.controller.ts:90) |
| `POST` | `/notifications/:id/read` | `AUTH` | AUTH | `CORE` | [src/notifications/notifications.controller.ts:95](../src/notifications/notifications.controller.ts:95) |
| `POST` | `/notifications/read-all` | `AUTH` | AUTH | `CORE` | [src/notifications/notifications.controller.ts:101](../src/notifications/notifications.controller.ts:101) |
| `GET` | `/notifications/stream` | `AUTH` | AUTH | `CORE` | [src/notifications/notifications.controller.ts:31](../src/notifications/notifications.controller.ts:31) |
| `GET` | `/planning` | `PERM` | PRODUCTION:view | `PRODUCTION` | [src/planning/planning.controller.ts:33](../src/planning/planning.controller.ts:33) |
| `GET` | `/planning/:id/booking-items` | `PERM` | PRODUCTION:view | `PRODUCTION` | [src/planning/planning.controller.ts:217](../src/planning/planning.controller.ts:217) |
| `POST` | `/planning/:id/confirm-bookings` | `PERM` | PRODUCTION:update | `PRODUCTION` | [src/planning/planning.controller.ts:219](../src/planning/planning.controller.ts:219) |
| `GET` | `/planning/booking-stats` | `PERM` | PRODUCTION:view | `PRODUCTION` | [src/planning/planning.controller.ts:44](../src/planning/planning.controller.ts:44) |
| `GET` | `/planning/bookings` | `PERM` | PRODUCTION:view | `PRODUCTION` | [src/planning/planning.controller.ts:46](../src/planning/planning.controller.ts:46) |
| `POST` | `/planning/bookings/:itemId/revert` | `PERM` | PRODUCTION:update | `PRODUCTION` | [src/planning/planning.controller.ts:221](../src/planning/planning.controller.ts:221) |
| `GET` | `/planning/bookings/:sku` | `PERM` | PRODUCTION:view | `PRODUCTION` | [src/planning/planning.controller.ts:48](../src/planning/planning.controller.ts:48) |
| `GET` | `/planning/demand/gc` | `PERM` | PRODUCTION:view | `PRODUCTION` | [src/planning/planning.controller.ts:62](../src/planning/planning.controller.ts:62) |
| `GET` | `/planning/demand/npl` | `PERM` | PRODUCTION:view | `PRODUCTION` | [src/planning/planning.controller.ts:56](../src/planning/planning.controller.ts:56) |
| `GET` | `/planning/gantt` | `PERM` | PRODUCTION:view | `PRODUCTION` | [src/planning/planning.controller.ts:50](../src/planning/planning.controller.ts:50) |
| `DELETE` | `/planning/pfo/:id` | `PERM` | PRODUCTION:delete | `PRODUCTION` | [src/planning/planning.controller.ts:112](../src/planning/planning.controller.ts:112) |
| `GET` | `/planning/pfo/:id` | `PERM` | PRODUCTION:view | PURCHASE:view | `PRODUCTION` | [src/planning/planning.controller.ts:106](../src/planning/planning.controller.ts:106) |
| `POST` | `/planning/pfo/:id/assign-vendor` | `PERM` | PRODUCTION:create | `PRODUCTION` | [src/planning/planning.controller.ts:166](../src/planning/planning.controller.ts:166) |
| `POST` | `/planning/pfo/:id/calculate-bom` | `PERM` | PRODUCTION:update | `PRODUCTION` | [src/planning/planning.controller.ts:143](../src/planning/planning.controller.ts:143) |
| `PUT` | `/planning/pfo/:id/custom-quantities` | `PERM` | PRODUCTION:update | `PRODUCTION` | [src/planning/planning.controller.ts:130](../src/planning/planning.controller.ts:130) |
| `POST` | `/planning/pfo/:id/generate-pos` | `PERM` | PRODUCTION:create | `PRODUCTION` | [src/planning/planning.controller.ts:179](../src/planning/planning.controller.ts:179) |
| `POST` | `/planning/pfo/:id/milestone` | `PERM` | PRODUCTION:create | `PRODUCTION` | [src/planning/planning.controller.ts:198](../src/planning/planning.controller.ts:198) |
| `GET` | `/planning/pfo/:id/pos` | `PERM` | PRODUCTION:view | `PRODUCTION` | [src/planning/planning.controller.ts:185](../src/planning/planning.controller.ts:185) |
| `GET` | `/planning/pfo/:id/preview-btp` | `PERM` | PRODUCTION:view | `PRODUCTION` | [src/planning/planning.controller.ts:137](../src/planning/planning.controller.ts:137) |
| `POST` | `/planning/pfo/:id/process-routing` | `PERM` | PRODUCTION:create | `PRODUCTION` | [src/planning/planning.controller.ts:172](../src/planning/planning.controller.ts:172) |
| `GET` | `/planning/pfo/:id/pxks` | `PERM` | PRODUCTION:view | `PRODUCTION` | [src/planning/planning.controller.ts:191](../src/planning/planning.controller.ts:191) |
| `GET` | `/planning/pfo/:id/qc` | `PERM` | PRODUCTION:view | `PRODUCTION` | [src/planning/planning.controller.ts:204](../src/planning/planning.controller.ts:204) |
| `POST` | `/planning/pfo/:id/qc` | `PERM` | PRODUCTION:create | `PRODUCTION` | [src/planning/planning.controller.ts:210](../src/planning/planning.controller.ts:210) |
| `PUT` | `/planning/pfo/:id/quantity` | `PERM` | PRODUCTION:update | `PRODUCTION` | [src/planning/planning.controller.ts:124](../src/planning/planning.controller.ts:124) |
| `POST` | `/planning/pfo/:id/request-material` | `PERM` | PRODUCTION:create | `PRODUCTION` | [src/planning/planning.controller.ts:159](../src/planning/planning.controller.ts:159) |
| `POST` | `/planning/pfo/:id/save-requirements` | `PERM` | PRODUCTION:create | `PRODUCTION` | [src/planning/planning.controller.ts:153](../src/planning/planning.controller.ts:153) |
| `PUT` | `/planning/pfo/:id/status` | `PERM` | PRODUCTION:update | `PRODUCTION` | [src/planning/planning.controller.ts:118](../src/planning/planning.controller.ts:118) |
| `POST` | `/planning/pfo/generate` | `PERM` | PRODUCTION:create | `PRODUCTION` | [src/planning/planning.controller.ts:74](../src/planning/planning.controller.ts:74) |
| `POST` | `/planning/pfo/material-issue/:reqId` | `PERM` | PRODUCTION:create | `PRODUCTION` | [src/planning/planning.controller.ts:85](../src/planning/planning.controller.ts:85) |
| `GET` | `/planning/pfo/suggestions` | `PERM` | PRODUCTION:view | `PRODUCTION` | [src/planning/planning.controller.ts:68](../src/planning/planning.controller.ts:68) |
| `GET` | `/planning/suggestion` | `PERM` | PRODUCTION:view | `PRODUCTION` | [src/planning/planning.controller.ts:42](../src/planning/planning.controller.ts:42) |
| `POST` | `/planning/sync-booking-stock` | `PERM` | PRODUCTION:create | `PRODUCTION` | [src/planning/planning.controller.ts:52](../src/planning/planning.controller.ts:52) |
| `GET` | `/print-templates` | `AUTH` | AUTH | `CORE` | [src/print-templates/print-templates.controller.ts:15](../src/print-templates/print-templates.controller.ts:15) |
| `GET` | `/print-templates/default` | `AUTH` | AUTH | `CORE` | [src/print-templates/print-templates.controller.ts:21](../src/print-templates/print-templates.controller.ts:21) |
| `PATCH` | `/print-templates/default` | `PERM` | SYSTEM:update | `CORE` | [src/print-templates/print-templates.controller.ts:27](../src/print-templates/print-templates.controller.ts:27) |
| `GET` | `/processes` | `PERM` | PRODUCTION:view | `PRODUCTION` | [src/processes/processes.controller.ts:12](../src/processes/processes.controller.ts:12) |
| `POST` | `/processes` | `PERM` | PRODUCTION:create | `PRODUCTION` | [src/processes/processes.controller.ts:14](../src/processes/processes.controller.ts:14) |
| `DELETE` | `/processes/:id` | `PERM` | PRODUCTION:delete | `PRODUCTION` | [src/processes/processes.controller.ts:18](../src/processes/processes.controller.ts:18) |
| `PUT` | `/processes/:id` | `PERM` | PRODUCTION:update | `PRODUCTION` | [src/processes/processes.controller.ts:16](../src/processes/processes.controller.ts:16) |
| `POST` | `/processes/seed` | `PERM` | PRODUCTION:create | `PRODUCTION` | [src/processes/processes.controller.ts:21](../src/processes/processes.controller.ts:21) |
| `GET` | `/production/assignments` | `PERM` | PRODUCTION:view | `PRODUCTION` | [src/production/production.controller.ts:186](../src/production/production.controller.ts:186) |
| `POST` | `/production/assignments` | `PERM` | PRODUCTION:create | `PRODUCTION` | [src/production/production.controller.ts:180](../src/production/production.controller.ts:180) |
| `DELETE` | `/production/assignments/:id` | `PERM` | PRODUCTION:delete | `PRODUCTION` | [src/production/production.controller.ts:220](../src/production/production.controller.ts:220) |
| `GET` | `/production/assignments/:id` | `PERM` | PRODUCTION:view | `PRODUCTION` | [src/production/production.controller.ts:202](../src/production/production.controller.ts:202) |
| `PUT` | `/production/assignments/:id` | `PERM` | PRODUCTION:update | `PRODUCTION` | [src/production/production.controller.ts:208](../src/production/production.controller.ts:208) |
| `POST` | `/production/assignments/:id/status` | `PERM` | PRODUCTION:update | `PRODUCTION` | [src/production/production.controller.ts:214](../src/production/production.controller.ts:214) |
| `GET` | `/production/orders` | `PERM` | PRODUCTION:view | `PRODUCTION` | [src/production/production.controller.ts:48](../src/production/production.controller.ts:48) |
| `POST` | `/production/orders` | `PERM` | PRODUCTION:create | `PRODUCTION` | [src/production/production.controller.ts:42](../src/production/production.controller.ts:42) |
| `GET` | `/production/orders/:id` | `PERM` | PRODUCTION:view | `PRODUCTION` | [src/production/production.controller.ts:75](../src/production/production.controller.ts:75) |
| `POST` | `/production/orders/:id/cancel` | `PERM` | PRODUCTION:update | `PRODUCTION` | [src/production/production.controller.ts:145](../src/production/production.controller.ts:145) |
| `POST` | `/production/orders/:id/complete` | `PERM` | PRODUCTION:create | `PRODUCTION` | [src/production/production.controller.ts:126](../src/production/production.controller.ts:126) |
| `GET` | `/production/orders/:id/completion-preview` | `PERM` | PRODUCTION:view | `PRODUCTION` | [src/production/production.controller.ts:120](../src/production/production.controller.ts:120) |
| `GET` | `/production/orders/:id/consumptions` | `PERM` | PRODUCTION:view | `PRODUCTION` | [src/production/production.controller.ts:87](../src/production/production.controller.ts:87) |
| `POST` | `/production/orders/:id/consumptions` | `PERM` | PRODUCTION:create | `PRODUCTION` | [src/production/production.controller.ts:101](../src/production/production.controller.ts:101) |
| `POST` | `/production/orders/:id/start` | `PERM` | PRODUCTION:create | `PRODUCTION` | [src/production/production.controller.ts:81](../src/production/production.controller.ts:81) |
| `DELETE` | `/production/steps/:stepId` | `PERM` | PRODUCTION:delete | `PRODUCTION` | [src/production/production.controller.ts:170](../src/production/production.controller.ts:170) |
| `PUT` | `/production/steps/:stepId/status` | `PERM` | PRODUCTION:update | `PRODUCTION` | [src/production/production.controller.ts:164](../src/production/production.controller.ts:164) |
| `GET` | `/production/work-orders/:id` | `PERM` | PRODUCTION:view | `PRODUCTION` | [src/production/production.controller.ts:158](../src/production/production.controller.ts:158) |
| `GET` | `/production/work-orders/plan/:pfoId` | `PERM` | PRODUCTION:view | `PRODUCTION` | [src/production/production.controller.ts:152](../src/production/production.controller.ts:152) |
| `GET` | `/products` | `PERM` | PRODUCT:view | PURCHASE:view | PRODUCTION:view | SALES:view | INVENTORY:view | `CORE` | [src/products/products.controller.ts:92](../src/products/products.controller.ts:92) |
| `POST` | `/products` | `PERM` | PRODUCT:create | `CORE` | [src/products/products.controller.ts:407](../src/products/products.controller.ts:407) |
| `DELETE` | `/products/:id` | `PERM` | PRODUCT:delete | `CORE` | [src/products/products.controller.ts:450](../src/products/products.controller.ts:450) |
| `GET` | `/products/:id` | `PERM` | PRODUCT:view | PURCHASE:view | PRODUCTION:view | SALES:view | INVENTORY:view | `CORE` | [src/products/products.controller.ts:375](../src/products/products.controller.ts:375) |
| `PUT` | `/products/:id` | `PERM` | PRODUCT:update | `CORE` | [src/products/products.controller.ts:426](../src/products/products.controller.ts:426) |
| `POST` | `/products/:id/boms` | `PERM` | PRODUCT:update | `CORE` | [src/products/products.controller.ts:535](../src/products/products.controller.ts:535) |
| `POST` | `/products/:id/components` | `PERM` | PRODUCT:create | `CORE` | [src/products/products.controller.ts:576](../src/products/products.controller.ts:576) |
| `POST` | `/products/:id/deactivate` | `PERM` | PRODUCT:update | `CORE` | [src/products/products.controller.ts:454](../src/products/products.controller.ts:454) |
| `GET` | `/products/:id/descendants` | `PERM` | PRODUCT:view | PURCHASE:view | PRODUCTION:view | SALES:view | INVENTORY:view | `CORE` | [src/products/products.controller.ts:338](../src/products/products.controller.ts:338) |
| `GET` | `/products/:id/logistics` | `PERM` | PRODUCT:view | `CORE` | [src/products/products.controller.ts:485](../src/products/products.controller.ts:485) |
| `POST` | `/products/:id/logistics` | `PERM` | PRODUCT:update | `CORE` | [src/products/products.controller.ts:487](../src/products/products.controller.ts:487) |
| `GET` | `/products/:id/pattern` | `PERM` | PRODUCT:view | `CORE` | [src/products/products.controller.ts:491](../src/products/products.controller.ts:491) |
| `POST` | `/products/:id/pattern` | `PERM` | PRODUCT:update | `CORE` | [src/products/products.controller.ts:493](../src/products/products.controller.ts:493) |
| `POST` | `/products/:id/reactivate` | `PERM` | PRODUCT:update | `CORE` | [src/products/products.controller.ts:459](../src/products/products.controller.ts:459) |
| `GET` | `/products/:id/routings` | `PERM` | PRODUCT:view | PRODUCTION:view | PURCHASE:view | `CORE` | [src/products/products.controller.ts:471](../src/products/products.controller.ts:471) |
| `POST` | `/products/:id/routings` | `PERM` | PRODUCT:update | `CORE` | [src/products/products.controller.ts:482](../src/products/products.controller.ts:482) |
| `GET` | `/products/:id/sales-history` | `PERM` | PRODUCT:view | `CORE` | [src/products/products.controller.ts:636](../src/products/products.controller.ts:636) |
| `POST` | `/products/:id/sync-variants` | `PERM` | PRODUCT:create | `CORE` | [src/products/products.controller.ts:538](../src/products/products.controller.ts:538) |
| `GET` | `/products/:id/variants` | `PERM` | PRODUCT:view | PURCHASE:view | PRODUCTION:view | SALES:view | INVENTORY:view | `CORE` | [src/products/products.controller.ts:301](../src/products/products.controller.ts:301) |
| `GET` | `/products/:id/website-config` | `PERM` | PRODUCT:view | `WEBSITE` | [src/products/products.controller.ts:497](../src/products/products.controller.ts:497) |
| `POST` | `/products/:id/website-config` | `PERM` | PRODUCT:update | `WEBSITE` | [src/products/products.controller.ts:500](../src/products/products.controller.ts:500) |
| `GET` | `/products/:sku/boms` | `PERM` | PRODUCT:view | PURCHASE:view | PRODUCTION:view | SALES:view | INVENTORY:view | `CORE` | [src/products/products.controller.ts:505](../src/products/products.controller.ts:505) |
| `POST` | `/products/calculate-all-costs` | `PERM` | PRODUCT:update | `CORE` | [src/products/products.controller.ts:626](../src/products/products.controller.ts:626) |
| `GET` | `/products/calculate-cost/:sku` | `PERM` | PRODUCT:view | PRODUCTION:view | `CORE` | [src/products/products.controller.ts:606](../src/products/products.controller.ts:606) |
| `POST` | `/products/calculate-cost/:sku` | `PERM` | PRODUCT:update | `CORE` | [src/products/products.controller.ts:616](../src/products/products.controller.ts:616) |
| `GET` | `/products/combo/:sku` | `PERM` | PRODUCT:view | PURCHASE:view | PRODUCTION:view | SALES:view | INVENTORY:view | `CORE` | [src/products/products.controller.ts:541](../src/products/products.controller.ts:541) |
| `POST` | `/products/combo/add` | `PERM` | PRODUCT:create | `CORE` | [src/products/products.controller.ts:571](../src/products/products.controller.ts:571) |
| `DELETE` | `/products/combo/item/:id` | `PERM` | PRODUCT:delete | `CORE` | [src/products/products.controller.ts:573](../src/products/products.controller.ts:573) |
| `POST` | `/products/copy-bom` | `PERM` | PRODUCT:create | `CORE` | [src/products/products.controller.ts:582](../src/products/products.controller.ts:582) |
| `POST` | `/products/copy-logistics` | `PERM` | PRODUCT:create | `CORE` | [src/products/products.controller.ts:594](../src/products/products.controller.ts:594) |
| `POST` | `/products/copy-routings` | `PERM` | PRODUCT:create | `CORE` | [src/products/products.controller.ts:588](../src/products/products.controller.ts:588) |
| `POST` | `/products/copy-semi-finished` | `PERM` | PRODUCT:create | `CORE` | [src/products/products.controller.ts:600](../src/products/products.controller.ts:600) |
| `POST` | `/products/create-variant` | `PERM` | PRODUCT:create | `CORE` | [src/products/products.controller.ts:465](../src/products/products.controller.ts:465) |
| `GET` | `/products/export` | `PERM` | PRODUCT:view | PURCHASE:view | PRODUCTION:view | SALES:view | INVENTORY:view | `CORE` | [src/products/products.controller.ts:167](../src/products/products.controller.ts:167) |
| `GET` | `/products/packing-specs` | `PERM` | PRODUCT:view | `CORE` | [src/products/products.controller.ts:38](../src/products/products.controller.ts:38) |
| `POST` | `/products/packing-specs` | `PERM` | PRODUCT:create | `CORE` | [src/products/products.controller.ts:49](../src/products/products.controller.ts:49) |
| `DELETE` | `/products/packing-specs/:id` | `PERM` | PRODUCT:delete | `CORE` | [src/products/products.controller.ts:63](../src/products/products.controller.ts:63) |
| `PUT` | `/products/packing-specs/:id` | `PERM` | PRODUCT:update | `CORE` | [src/products/products.controller.ts:56](../src/products/products.controller.ts:56) |
| `GET` | `/products/similar` | `PERM` | PRODUCT:view | PURCHASE:view | PRODUCTION:view | SALES:view | INVENTORY:view | `CORE` | [src/products/products.controller.ts:258](../src/products/products.controller.ts:258) |
| `GET` | `/products/summary` | `PERM` | PRODUCT:view | PURCHASE:view | PRODUCTION:view | SALES:view | INVENTORY:view | `CORE` | [src/products/products.controller.ts:216](../src/products/products.controller.ts:216) |
| `GET` | `/projects` | `PERM` | PROJECTS:view | `PROJECTS` | [src/projects/projects.controller.ts:45](../src/projects/projects.controller.ts:45) |
| `POST` | `/projects` | `PERM` | PROJECTS:create | `PROJECTS` | [src/projects/projects.controller.ts:59](../src/projects/projects.controller.ts:59) |
| `DELETE` | `/projects/:id` | `PERM` | PROJECTS:delete | `PROJECTS` | [src/projects/projects.controller.ts:73](../src/projects/projects.controller.ts:73) |
| `GET` | `/projects/:id` | `PERM` | PROJECTS:view | `PROJECTS` | [src/projects/projects.controller.ts:52](../src/projects/projects.controller.ts:52) |
| `PUT` | `/projects/:id` | `PERM` | PROJECTS:update | `PROJECTS` | [src/projects/projects.controller.ts:66](../src/projects/projects.controller.ts:66) |
| `GET` | `/projects/:id/cost-summary` | `PERM` | PROJECTS:view | `PROJECTS` | [src/projects/projects.controller.ts:90](../src/projects/projects.controller.ts:90) |
| `POST` | `/projects/:id/milestones` | `PERM` | PROJECTS:create | `PROJECTS` | [src/projects/projects.controller.ts:99](../src/projects/projects.controller.ts:99) |
| `POST` | `/projects/from-so/:soId` | `PERM` | PROJECTS:create | `PROJECTS` | [src/projects/projects.controller.ts:81](../src/projects/projects.controller.ts:81) |
| `DELETE` | `/projects/milestones/:milestoneId` | `PERM` | PROJECTS:delete | `PROJECTS` | [src/projects/projects.controller.ts:117](../src/projects/projects.controller.ts:117) |
| `PUT` | `/projects/milestones/:milestoneId` | `PERM` | PROJECTS:update | `PROJECTS` | [src/projects/projects.controller.ts:106](../src/projects/projects.controller.ts:106) |
| `GET` | `/proxy-image` | `AUTH` | AUTH | `CORE` | [src/app.controller.ts:41](../src/app.controller.ts:41) |
| `POST` | `/public/analytics/ping` | `PUBLIC` | - | `MARKETING` | [src/analytics/analytics.controller.ts:73](../src/analytics/analytics.controller.ts:73) |
| `GET` | `/public/analytics/stats` | `PERM` | CMS:view | `MARKETING` | [src/analytics/analytics.controller.ts:101](../src/analytics/analytics.controller.ts:101) |
| `GET` | `/public/analytics/visitors` | `PERM` | CMS:view | `MARKETING` | [src/analytics/analytics.controller.ts:107](../src/analytics/analytics.controller.ts:107) |
| `GET` | `/public/meta` | `PUBLIC` | - | `core` | [src/public/public.controller.ts:97](../src/public/public.controller.ts:97) |
| `POST` | `/public/portal/custom-order/:slug` | `PUBLIC` | - | `SALES` | [src/public/portal.controller.ts:969](../src/public/portal.controller.ts:969) |
| `GET` | `/public/portal/dashboard/:slug` | `PUBLIC` | - | `SALES` | [src/public/portal.controller.ts:391](../src/public/portal.controller.ts:391) |
| `GET` | `/public/portal/product-stats/:slug` | `PUBLIC` | - | `SALES` | [src/public/portal.controller.ts:901](../src/public/portal.controller.ts:901) |
| `GET` | `/public/portal/promotion/:slug/:id` | `PUBLIC` | - | `SALES` | [src/public/portal.controller.ts:694](../src/public/portal.controller.ts:694) |
| `POST` | `/public/portal/promotion/:slug/:id/order` | `PUBLIC` | - | `SALES` | [src/public/portal.controller.ts:723](../src/public/portal.controller.ts:723) |
| `GET` | `/public/portal/quote/:uuid` | `PUBLIC` | - | `SALES` | [src/public/public.controller.ts:246](../src/public/public.controller.ts:246) |
| `POST` | `/public/portal/quote/:uuid/action` | `PUBLIC` | - | `SALES` | [src/public/public.controller.ts:481](../src/public/public.controller.ts:481) |
| `POST` | `/public/portal/quote/:uuid/comment` | `PUBLIC` | - | `SALES` | [src/public/public.controller.ts:547](../src/public/public.controller.ts:547) |
| `DELETE` | `/public/portal/quote/:uuid/comment/:commentId` | `PUBLIC` | - | `SALES` | [src/public/public.controller.ts:623](../src/public/public.controller.ts:623) |
| `POST` | `/public/portal/reorder/:slug` | `PUBLIC` | - | `SALES` | [src/public/portal.controller.ts:535](../src/public/portal.controller.ts:535) |
| `POST` | `/public/portal/request-otp` | `PUBLIC` | - | `SALES` | [src/public/portal.controller.ts:156](../src/public/portal.controller.ts:156) |
| `GET` | `/public/portal/validate-token` | `PUBLIC` | - | `SALES` | [src/public/portal.controller.ts:673](../src/public/portal.controller.ts:673) |
| `POST` | `/public/portal/verify-otp` | `PUBLIC` | - | `SALES` | [src/public/portal.controller.ts:260](../src/public/portal.controller.ts:260) |
| `GET` | `/public/proxy-image` | `AUTH` | AUTH | `core` | [src/public/public.controller.ts:633](../src/public/public.controller.ts:633) |
| `POST` | `/public/recruitment/apply` | `PUBLIC` | - | `HR` | [src/public/public.controller.ts:130](../src/public/public.controller.ts:130) |
| `GET` | `/public/recruitment/jobs` | `PUBLIC` | - | `HR` | [src/public/public.controller.ts:110](../src/public/public.controller.ts:110) |
| `GET` | `/public/recruitment/jobs/:slug` | `PUBLIC` | - | `HR` | [src/public/public.controller.ts:119](../src/public/public.controller.ts:119) |
| `GET` | `/public/recruitment/portal/:token` | `PUBLIC` | - | `HR` | [src/public/public.controller.ts:177](../src/public/public.controller.ts:177) |
| `POST` | `/public/recruitment/portal/:token/submit-assessment` | `PUBLIC` | - | `HR` | [src/public/public.controller.ts:220](../src/public/public.controller.ts:220) |
| `GET` | `/purchasing` | `PERM` | PURCHASE:view | `INVENTORY` | [src/purchasing/purchasing.controller.ts:45](../src/purchasing/purchasing.controller.ts:45) |
| `POST` | `/purchasing` | `PERM` | PURCHASE:create | `INVENTORY` | [src/purchasing/purchasing.controller.ts:41](../src/purchasing/purchasing.controller.ts:41) |
| `DELETE` | `/purchasing/:id` | `PERM` | PURCHASE:delete | `INVENTORY` | [src/purchasing/purchasing.controller.ts:169](../src/purchasing/purchasing.controller.ts:169) |
| `GET` | `/purchasing/:id` | `PERM` | PURCHASE:view | `INVENTORY` | [src/purchasing/purchasing.controller.ts:111](../src/purchasing/purchasing.controller.ts:111) |
| `PUT` | `/purchasing/:id` | `PERM` | PURCHASE:update | `INVENTORY` | [src/purchasing/purchasing.controller.ts:133](../src/purchasing/purchasing.controller.ts:133) |
| `POST` | `/purchasing/:id/close-short` | `PERM` | PURCHASE:update | `INVENTORY` | [src/purchasing/purchasing.controller.ts:145](../src/purchasing/purchasing.controller.ts:145) |
| `POST` | `/purchasing/:id/goods-receipt-draft` | `PERM` | PURCHASE:update | `INVENTORY` | [src/purchasing/purchasing.controller.ts:190](../src/purchasing/purchasing.controller.ts:190) |
| `GET` | `/purchasing/:id/outsourcing-materials` | `PERM` | PURCHASE:view | `INVENTORY` | [src/purchasing/purchasing.controller.ts:177](../src/purchasing/purchasing.controller.ts:177) |
| `GET` | `/purchasing/:id/payment-history` | `PERM` | FINANCE:view | `INVENTORY` | [src/purchasing/purchasing.controller.ts:117](../src/purchasing/purchasing.controller.ts:117) |
| `GET` | `/purchasing/:id/payment-summary` | `PERM` | PURCHASE:view | FINANCE:view | `INVENTORY` | [src/purchasing/purchasing.controller.ts:128](../src/purchasing/purchasing.controller.ts:128) |
| `POST` | `/purchasing/:id/portal-link` | `PERM` | PURCHASE:update | `INVENTORY` | [src/purchasing/purchasing.controller.ts:29](../src/purchasing/purchasing.controller.ts:29) |
| `POST` | `/purchasing/:id/qc-extra` | `PERM` | PURCHASE:update | `INVENTORY` | [src/purchasing/purchasing.controller.ts:35](../src/purchasing/purchasing.controller.ts:35) |
| `POST` | `/purchasing/:id/receive` | `PERM` | PURCHASE:create | `INVENTORY` | [src/purchasing/purchasing.controller.ts:184](../src/purchasing/purchasing.controller.ts:184) |
| `GET` | `/purchasing/:id/reversal-balance` | `PERM` | PURCHASE:view | `INVENTORY` | [src/purchasing/purchasing.controller.ts:122](../src/purchasing/purchasing.controller.ts:122) |
| `POST` | `/purchasing/:id/revert-to-draft` | `PERM` | DOC_STATUS_REVERT:update | `INVENTORY` | [src/purchasing/purchasing.controller.ts:153](../src/purchasing/purchasing.controller.ts:153) |
| `POST` | `/purchasing/:id/status` | `PERM` | PURCHASE:update | `INVENTORY` | [src/purchasing/purchasing.controller.ts:137](../src/purchasing/purchasing.controller.ts:137) |
| `GET` | `/purchasing/available-for-pooling` | `PERM` | PURCHASE:view | `INVENTORY` | [src/purchasing/purchasing.controller.ts:99](../src/purchasing/purchasing.controller.ts:99) |
| `POST` | `/purchasing/batch-delete` | `PERM` | PURCHASE:delete | `INVENTORY` | [src/purchasing/purchasing.controller.ts:162](../src/purchasing/purchasing.controller.ts:162) |
| `POST` | `/purchasing/create-pooled` | `PERM` | PURCHASE:create | `INVENTORY` | [src/purchasing/purchasing.controller.ts:103](../src/purchasing/purchasing.controller.ts:103) |
| `GET` | `/purchasing/pooled/:id/aggregate` | `PERM` | PURCHASE:view | `INVENTORY` | [src/purchasing/purchasing.controller.ts:105](../src/purchasing/purchasing.controller.ts:105) |
| `DELETE` | `/purchasing/pooled/all` | `PERM` | PURCHASE:delete | `INVENTORY` | [src/purchasing/purchasing.controller.ts:101](../src/purchasing/purchasing.controller.ts:101) |
| `GET` | `/purchasing/portal/:uuid` | `PUBLIC` | - | `INVENTORY` | [src/purchasing/purchasing.controller.ts:199](../src/purchasing/purchasing.controller.ts:199) |
| `POST` | `/purchasing/portal/:uuid/action` | `PUBLIC` | - | `INVENTORY` | [src/purchasing/purchasing.controller.ts:206](../src/purchasing/purchasing.controller.ts:206) |
| `GET` | `/purchasing/requirements` | `PERM` | PURCHASE:view | `INVENTORY` | [src/purchasing/purchasing.controller.ts:94](../src/purchasing/purchasing.controller.ts:94) |
| `GET` | `/purchasing/supplier-portal/:uuid` | `PUBLIC` | - | `INVENTORY` | [src/purchasing/purchasing.controller.ts:214](../src/purchasing/purchasing.controller.ts:214) |
| `GET` | `/purchasing/supplier-portal/:uuid/outsourcing-materials/:poId` | `PUBLIC` | - | `INVENTORY` | [src/purchasing/purchasing.controller.ts:221](../src/purchasing/purchasing.controller.ts:221) |
| `GET` | `/qc` | `PERM` | PRODUCTION:view | `PRODUCTION` | [src/qc/qc.controller.ts:29](../src/qc/qc.controller.ts:29) |
| `POST` | `/qc` | `PERM` | PRODUCTION:create | `PRODUCTION` | [src/qc/qc.controller.ts:23](../src/qc/qc.controller.ts:23) |
| `DELETE` | `/qc/:id` | `PERM` | PRODUCTION:delete | `PRODUCTION` | [src/qc/qc.controller.ts:130](../src/qc/qc.controller.ts:130) |
| `GET` | `/qc/:id` | `PERM` | PRODUCTION:view | `PRODUCTION` | [src/qc/qc.controller.ts:65](../src/qc/qc.controller.ts:65) |
| `POST` | `/qc/:id/complete` | `PERM` | PRODUCTION:create | `PRODUCTION` | [src/qc/qc.controller.ts:111](../src/qc/qc.controller.ts:111) |
| `POST` | `/qc/:id/defects` | `PERM` | PRODUCTION:create | `PRODUCTION` | [src/qc/qc.controller.ts:118](../src/qc/qc.controller.ts:118) |
| `DELETE` | `/qc/:id/defects/:defectId` | `PERM` | PRODUCTION:delete | `PRODUCTION` | [src/qc/qc.controller.ts:124](../src/qc/qc.controller.ts:124) |
| `POST` | `/qc/:id/start` | `PERM` | PRODUCTION:create | `PRODUCTION` | [src/qc/qc.controller.ts:105](../src/qc/qc.controller.ts:105) |
| `POST` | `/qc/inspections/:id/confirm` | `PERM` | PRODUCTION:update | `PRODUCTION` | [src/qc/qc.controller.ts:88](../src/qc/qc.controller.ts:88) |
| `POST` | `/qc/inspections/:id/create-return-draft` | `PERM` | PRODUCTION:update | `PRODUCTION` | [src/qc/qc.controller.ts:98](../src/qc/qc.controller.ts:98) |
| `PUT` | `/qc/inspections/:id/lines/:lineId/results` | `PERM` | PRODUCTION:create | `PRODUCTION` | [src/qc/qc.controller.ts:78](../src/qc/qc.controller.ts:78) |
| `POST` | `/qc/inspections/from-receipt` | `PERM` | PRODUCTION:create | `PRODUCTION` | [src/qc/qc.controller.ts:72](../src/qc/qc.controller.ts:72) |
| `GET` | `/qc/receipt-options` | `PERM` | PRODUCTION:view | `PRODUCTION` | [src/qc/qc.controller.ts:59](../src/qc/qc.controller.ts:59) |
| `GET` | `/qc/summary` | `PERM` | PRODUCTION:view | `PRODUCTION` | [src/qc/qc.controller.ts:47](../src/qc/qc.controller.ts:47) |
| `GET` | `/qc/supplier/:id/report` | `PERM` | PRODUCTION:view | `PRODUCTION` | [src/qc/qc.controller.ts:53](../src/qc/qc.controller.ts:53) |
| `GET` | `/qc/template-assignments` | `PERM` | PRODUCTION:view | `PRODUCTION` | [src/qc/qc-templates.controller.ts:70](../src/qc/qc-templates.controller.ts:70) |
| `POST` | `/qc/template-assignments` | `PERM` | PRODUCTION:update | `PRODUCTION` | [src/qc/qc-templates.controller.ts:76](../src/qc/qc-templates.controller.ts:76) |
| `DELETE` | `/qc/template-assignments/:id` | `PERM` | PRODUCTION:update | `PRODUCTION` | [src/qc/qc-templates.controller.ts:82](../src/qc/qc-templates.controller.ts:82) |
| `GET` | `/qc/templates` | `PERM` | PRODUCTION:view | `PRODUCTION` | [src/qc/qc-templates.controller.ts:16](../src/qc/qc-templates.controller.ts:16) |
| `POST` | `/qc/templates` | `PERM` | PRODUCTION:update | `PRODUCTION` | [src/qc/qc-templates.controller.ts:45](../src/qc/qc-templates.controller.ts:45) |
| `DELETE` | `/qc/templates/:id` | `PERM` | PRODUCTION:update | `PRODUCTION` | [src/qc/qc-templates.controller.ts:57](../src/qc/qc-templates.controller.ts:57) |
| `GET` | `/qc/templates/:id` | `PERM` | PRODUCTION:view | `PRODUCTION` | [src/qc/qc-templates.controller.ts:39](../src/qc/qc-templates.controller.ts:39) |
| `PUT` | `/qc/templates/:id` | `PERM` | PRODUCTION:update | `PRODUCTION` | [src/qc/qc-templates.controller.ts:51](../src/qc/qc-templates.controller.ts:51) |
| `GET` | `/qc/templates/plan-preview` | `PERM` | PRODUCTION:view | `PRODUCTION` | [src/qc/qc-templates.controller.ts:33](../src/qc/qc-templates.controller.ts:33) |
| `GET` | `/qc/templates/resolve` | `PERM` | PRODUCTION:view | `PRODUCTION` | [src/qc/qc-templates.controller.ts:22](../src/qc/qc-templates.controller.ts:22) |
| `GET` | `/rbac/mode` | `PERM` | SYSTEM:view | `CORE` | [src/auth/rbac.controller.ts:29](../src/auth/rbac.controller.ts:29) |
| `PUT` | `/rbac/mode` | `PERM` | SYSTEM:update | `CORE` | [src/auth/rbac.controller.ts:36](../src/auth/rbac.controller.ts:36) |
| `GET` | `/rbac/readiness` | `PERM` | SYSTEM:view | `CORE` | [src/auth/rbac.controller.ts:44](../src/auth/rbac.controller.ts:44) |
| `GET` | `/rbac/report` | `PERM` | SYSTEM:update | `CORE` | [src/auth/rbac.controller.ts:52](../src/auth/rbac.controller.ts:52) |
| `GET` | `/rbac/unclassified` | `PERM` | SYSTEM:view | `CORE` | [src/auth/rbac.controller.ts:64](../src/auth/rbac.controller.ts:64) |
| `GET` | `/sales` | `PERM` | SALES:view | `SALES` | [src/sales/sales.controller.ts:373](../src/sales/sales.controller.ts:373) |
| `POST` | `/sales` | `PERM` | SALES:create | `SALES` | [src/sales/sales.controller.ts:368](../src/sales/sales.controller.ts:368) |
| `GET` | `/sales/:code/payment-history` | `PERM` | SALES:view | FINANCE:view | `SALES` | [src/sales/sales.controller.ts:256](../src/sales/sales.controller.ts:256) |
| `GET` | `/sales/:code/payment-summary` | `PERM` | SALES:view | FINANCE:view | `SALES` | [src/sales/sales.controller.ts:262](../src/sales/sales.controller.ts:262) |
| `GET` | `/sales/:code/payments` | `PERM` | SALES:view | FINANCE:view | `SALES` | [src/sales/sales.controller.ts:250](../src/sales/sales.controller.ts:250) |
| `DELETE` | `/sales/:id` | `PERM` | SALES:delete | `SALES` | [src/sales/sales.controller.ts:533](../src/sales/sales.controller.ts:533) |
| `PUT` | `/sales/:id` | `PERM` | SALES:update | `SALES` | [src/sales/sales.controller.ts:408](../src/sales/sales.controller.ts:408) |
| `GET` | `/sales/:id/activities` | `PERM` | SALES:view | `SALES` | [src/sales/sales.controller.ts:206](../src/sales/sales.controller.ts:206) |
| `POST` | `/sales/:id/approve-samples` | `PERM` | SALES:update | `SALES` | [src/sales/sales.controller.ts:450](../src/sales/sales.controller.ts:450) |
| `PUT` | `/sales/:id/bod-follow-up` | `PERM` | SALES:update | `SALES` | [src/sales/sales.controller.ts:431](../src/sales/sales.controller.ts:431) |
| `POST` | `/sales/:id/book-items` | `PERM` | SALES:create | `SALES` | [src/sales/sales.controller.ts:542](../src/sales/sales.controller.ts:542) |
| `POST` | `/sales/:id/cancel` | `PERM` | SALES:update | `SALES` | [src/sales/sales.controller.ts:494](../src/sales/sales.controller.ts:494) |
| `GET` | `/sales/:id/checklist` | `PERM` | SALES:view | `SALES` | [src/sales/sales.controller.ts:554](../src/sales/sales.controller.ts:554) |
| `DELETE` | `/sales/:id/checklist/:itemId` | `PERM` | SALES:delete | `SALES` | [src/sales/sales.controller.ts:598](../src/sales/sales.controller.ts:598) |
| `PUT` | `/sales/:id/checklist/:itemId/note` | `PERM` | SALES:update | `SALES` | [src/sales/sales.controller.ts:587](../src/sales/sales.controller.ts:587) |
| `POST` | `/sales/:id/checklist/add` | `PERM` | SALES:update | `SALES` | [src/sales/sales.controller.ts:579](../src/sales/sales.controller.ts:579) |
| `POST` | `/sales/:id/checklist/init` | `PERM` | SALES:update | `SALES` | [src/sales/sales.controller.ts:559](../src/sales/sales.controller.ts:559) |
| `POST` | `/sales/:id/checklist/sync` | `PERM` | SALES:update | `SALES` | [src/sales/sales.controller.ts:605](../src/sales/sales.controller.ts:605) |
| `POST` | `/sales/:id/checklist/toggle/:itemId` | `PERM` | SALES:update | `SALES` | [src/sales/sales.controller.ts:567](../src/sales/sales.controller.ts:567) |
| `POST` | `/sales/:id/comment` | `PERM` | SALES:create | `SALES` | [src/sales/sales.controller.ts:177](../src/sales/sales.controller.ts:177) |
| `GET` | `/sales/:id/comments` | `PERM` | SALES:view | `SALES` | [src/sales/sales.controller.ts:172](../src/sales/sales.controller.ts:172) |
| `POST` | `/sales/:id/complete` | `PERM` | SALES:update | `SALES` | [src/sales/sales.controller.ts:487](../src/sales/sales.controller.ts:487) |
| `POST` | `/sales/:id/confirm` | `PERM` | SALES:update | `SALES` | [src/sales/sales.controller.ts:416](../src/sales/sales.controller.ts:416) |
| `PUT` | `/sales/:id/contract` | `PERM` | SALES:update | `SALES` | [src/sales/sales.controller.ts:501](../src/sales/sales.controller.ts:501) |
| `POST` | `/sales/:id/convert` | `PERM` | SALES:create | `SALES` | [src/sales/sales.controller.ts:425](../src/sales/sales.controller.ts:425) |
| `GET` | `/sales/:id/deliveries` | `PERM` | SALES:view | `SALES` | [src/sales/sales.controller.ts:213](../src/sales/sales.controller.ts:213) |
| `POST` | `/sales/:id/delivery` | `PERM` | SALES:create | `SALES` | [src/sales/sales.controller.ts:218](../src/sales/sales.controller.ts:218) |
| `GET` | `/sales/:id/easyinvoice-pdf` | `PERM` | SALES:view | FINANCE:view | `SALES` | [src/sales/sales.controller.ts:317](../src/sales/sales.controller.ts:317) |
| `POST` | `/sales/:id/issue-vat-invoice` | `PERM` | SALES:update | FINANCE:update | `SALES` | [src/sales/sales.controller.ts:269](../src/sales/sales.controller.ts:269) |
| `POST` | `/sales/:id/mark-deposited` | `PERM` | SALES:update | `SALES` | [src/sales/sales.controller.ts:456](../src/sales/sales.controller.ts:456) |
| `POST` | `/sales/:id/post-create/retry` | `PERM` | SALES:update | `SALES` | [src/sales/sales.controller.ts:85](../src/sales/sales.controller.ts:85) |
| `POST` | `/sales/:id/production-sample-approval` | `PERM` | SALES:update | `SALES` | [src/sales/sales.controller.ts:463](../src/sales/sales.controller.ts:463) |
| `POST` | `/sales/:id/revert-deposit` | `PERM` | DOC_STATUS_REVERT:update | `SALES` | [src/sales/sales.controller.ts:478](../src/sales/sales.controller.ts:478) |
| `POST` | `/sales/:id/revision` | `PERM` | SALES:create | `SALES` | [src/sales/sales.controller.ts:513](../src/sales/sales.controller.ts:513) |
| `GET` | `/sales/:id/revisions` | `PERM` | SALES:view | `SALES` | [src/sales/sales.controller.ts:520](../src/sales/sales.controller.ts:520) |
| `POST` | `/sales/:id/start-production` | `PERM` | SALES:update | `SALES` | [src/sales/sales.controller.ts:471](../src/sales/sales.controller.ts:471) |
| `POST` | `/sales/:id/vat-invoice-email` | `PERM` | SALES:update | FINANCE:update | `SALES` | [src/sales/sales.controller.ts:301](../src/sales/sales.controller.ts:301) |
| `GET` | `/sales/:id/vat-invoice-preview` | `PERM` | SALES:view | `SALES` | [src/sales/sales.controller.ts:293](../src/sales/sales.controller.ts:293) |
| `GET` | `/sales/:id/vat-invoice-status` | `PERM` | SALES:view | `SALES` | [src/sales/sales.controller.ts:277](../src/sales/sales.controller.ts:277) |
| `POST` | `/sales/:id/vat-invoice-status/sync` | `PERM` | SALES:update | FINANCE:update | `SALES` | [src/sales/sales.controller.ts:285](../src/sales/sales.controller.ts:285) |
| `DELETE` | `/sales/:id/vat-invoice/:ikey` | `PERM` | SALES:delete | FINANCE:delete | `SALES` | [src/sales/sales.controller.ts:309](../src/sales/sales.controller.ts:309) |
| `GET` | `/sales/:idOrCode` | `PERM` | SALES:view | `SALES` | [src/sales/sales.controller.ts:399](../src/sales/sales.controller.ts:399) |
| `GET` | `/sales/:soId/returnable` | `PERM` | SALES:view | INVENTORY:view | FINANCE:view | `SALES` | [src/sales/sales-return.controller.ts:143](../src/sales/sales-return.controller.ts:143) |
| `GET` | `/sales/:soId/returns` | `PERM` | SALES:view | INVENTORY:view | FINANCE:view | `SALES` | [src/sales/sales-return.controller.ts:155](../src/sales/sales-return.controller.ts:155) |
| `POST` | `/sales/:soId/returns` | `PERM` | SALES:create | `SALES` | [src/sales/sales-return.controller.ts:182](../src/sales/sales-return.controller.ts:182) |
| `DELETE` | `/sales/:soId/returns/:id` | `PERM` | SALES:delete | `SALES` | [src/sales/sales-return.controller.ts:213](../src/sales/sales-return.controller.ts:213) |
| `GET` | `/sales/:soId/returns/:id` | `PERM` | SALES:view | INVENTORY:view | FINANCE:view | `SALES` | [src/sales/sales-return.controller.ts:167](../src/sales/sales-return.controller.ts:167) |
| `PATCH` | `/sales/:soId/returns/:id` | `PERM` | SALES:update | `SALES` | [src/sales/sales-return.controller.ts:200](../src/sales/sales-return.controller.ts:200) |
| `POST` | `/sales/:soId/returns/:id/approve` | `PERM` | SALES:update | `SALES` | [src/sales/sales-return.controller.ts:237](../src/sales/sales-return.controller.ts:237) |
| `POST` | `/sales/:soId/returns/:id/cancel` | `PERM` | SALES:update | `SALES` | [src/sales/sales-return.controller.ts:263](../src/sales/sales-return.controller.ts:263) |
| `POST` | `/sales/:soId/returns/:id/reject` | `PERM` | SALES:update | `SALES` | [src/sales/sales-return.controller.ts:250](../src/sales/sales-return.controller.ts:250) |
| `POST` | `/sales/:soId/returns/:id/submit` | `PERM` | SALES:update | `SALES` | [src/sales/sales-return.controller.ts:225](../src/sales/sales-return.controller.ts:225) |
| `GET` | `/sales/:soId/reversal-balance` | `PERM` | SALES:view | FINANCE:view | `SALES` | [src/sales/sales-return.controller.ts:136](../src/sales/sales-return.controller.ts:136) |
| `GET` | `/sales/analytics` | `PERM` | SALES:view | `SALES` | [src/sales/sales.controller.ts:95](../src/sales/sales.controller.ts:95) |
| `POST` | `/sales/analytics/push-reminder` | `PERM` | SALES:update | `SALES` | [src/sales/sales.controller.ts:111](../src/sales/sales.controller.ts:111) |
| `DELETE` | `/sales/comment/:id` | `PERM` | SALES:delete | `SALES` | [src/sales/sales.controller.ts:199](../src/sales/sales.controller.ts:199) |
| `PUT` | `/sales/comment/:id` | `PERM` | SALES:update | `SALES` | [src/sales/sales.controller.ts:184](../src/sales/sales.controller.ts:184) |
| `POST` | `/sales/comment/:id/toggle` | `PERM` | SALES:update | `SALES` | [src/sales/sales.controller.ts:191](../src/sales/sales.controller.ts:191) |
| `DELETE` | `/sales/delivery/:deliveryId` | `PERM` | SALES:delete | `SALES` | [src/sales/sales.controller.ts:525](../src/sales/sales.controller.ts:525) |
| `PUT` | `/sales/delivery/:deliveryId` | `PERM` | SALES:update | `SALES` | [src/sales/sales.controller.ts:223](../src/sales/sales.controller.ts:223) |
| `POST` | `/sales/delivery/:deliveryId/approve` | `PERM` | SALES:update | `SALES` | [src/sales/sales.controller.ts:228](../src/sales/sales.controller.ts:228) |
| `POST` | `/sales/delivery/:deliveryId/email` | `PERM` | SALES:update | `SALES` | [src/sales/sales.controller.ts:242](../src/sales/sales.controller.ts:242) |
| `GET` | `/sales/delivery/:deliveryId/email/preview` | `PERM` | SALES:update | `SALES` | [src/sales/sales.controller.ts:234](../src/sales/sales.controller.ts:234) |
| `GET` | `/sales/portal/:uuid` | `PERM` | SALES:view | `SALES` | [src/sales/sales.controller.ts:351](../src/sales/sales.controller.ts:351) |
| `POST` | `/sales/portal/:uuid/action` | `PERM` | SALES:update | `SALES` | [src/sales/sales.controller.ts:355](../src/sales/sales.controller.ts:355) |
| `GET` | `/sales/pos-returns/pending` | `PERM` | POS_RETURN:create | `SALES` | [src/sales/sales-return.controller.ts:66](../src/sales/sales-return.controller.ts:66) |
| `POST` | `/sales/pos/checkout` | `PERM` | SALES:create | `SALES` | [src/sales/sales.controller.ts:40](../src/sales/sales.controller.ts:40) |
| `POST` | `/sales/pos/returns` | `PERM` | POS_RETURN:create | `SALES` | [src/sales/sales-return.controller.ts:80](../src/sales/sales-return.controller.ts:80) |
| `GET` | `/sales/pos/returns/lookup` | `PERM` | POS_RETURN:create | `SALES` | [src/sales/sales-return.controller.ts:59](../src/sales/sales-return.controller.ts:59) |
| `POST` | `/sales/pos/returns/preview` | `PERM` | POS_RETURN:create | `SALES` | [src/sales/sales-return.controller.ts:73](../src/sales/sales-return.controller.ts:73) |
| `GET` | `/sales/pos/shifts` | `PERM` | POS_SHIFT:view | `SALES` | [src/sales/pos-shifts/pos-shifts.controller.ts:45](../src/sales/pos-shifts/pos-shifts.controller.ts:45) |
| `POST` | `/sales/pos/shifts/:id/cash-movements` | `PERM` | POS_SHIFT:create | `SALES` | [src/sales/pos-shifts/pos-shifts.controller.ts:59](../src/sales/pos-shifts/pos-shifts.controller.ts:59) |
| `POST` | `/sales/pos/shifts/:id/close` | `PERM` | POS_SHIFT:update | `SALES` | [src/sales/pos-shifts/pos-shifts.controller.ts:70](../src/sales/pos-shifts/pos-shifts.controller.ts:70) |
| `GET` | `/sales/pos/shifts/:id/summary` | `PERM` | POS_SHIFT:view | `SALES` | [src/sales/pos-shifts/pos-shifts.controller.ts:52](../src/sales/pos-shifts/pos-shifts.controller.ts:52) |
| `GET` | `/sales/pos/shifts/current` | `PERM` | POS_SHIFT:view | `SALES` | [src/sales/pos-shifts/pos-shifts.controller.ts:31](../src/sales/pos-shifts/pos-shifts.controller.ts:31) |
| `POST` | `/sales/pos/shifts/open` | `PERM` | POS_SHIFT:create | `SALES` | [src/sales/pos-shifts/pos-shifts.controller.ts:38](../src/sales/pos-shifts/pos-shifts.controller.ts:38) |
| `GET` | `/sales/post-create/attention` | `PERM` | SALES:view | `SALES` | [src/sales/sales.controller.ts:78](../src/sales/sales.controller.ts:78) |
| `GET` | `/sales/price-lists` | `PERM` | SALES:view | `SALES` | [src/sales/sales.controller.ts:53](../src/sales/sales.controller.ts:53) |
| `POST` | `/sales/price-lists` | `PERM` | SALES:create | `SALES` | [src/sales/sales.controller.ts:48](../src/sales/sales.controller.ts:48) |
| `GET` | `/sales/price-lists/:id/rules` | `PERM` | SALES:view | `SALES` | [src/sales/sales.controller.ts:63](../src/sales/sales.controller.ts:63) |
| `POST` | `/sales/price-lists/:id/rules` | `PERM` | SALES:create | `SALES` | [src/sales/sales.controller.ts:58](../src/sales/sales.controller.ts:58) |
| `GET` | `/sales/promotions` | `PERM` | SALES:view | `SALES` | [src/sales/sales.controller.ts:134](../src/sales/sales.controller.ts:134) |
| `POST` | `/sales/promotions` | `PERM` | SALES:create | `SALES` | [src/sales/sales.controller.ts:149](../src/sales/sales.controller.ts:149) |
| `DELETE` | `/sales/promotions/:id` | `PERM` | SALES:delete | `SALES` | [src/sales/sales.controller.ts:161](../src/sales/sales.controller.ts:161) |
| `PUT` | `/sales/promotions/:id` | `PERM` | SALES:update | `SALES` | [src/sales/sales.controller.ts:154](../src/sales/sales.controller.ts:154) |
| `GET` | `/sales/promotions/active` | `PERM` | SALES:view | `SALES` | [src/sales/sales.controller.ts:138](../src/sales/sales.controller.ts:138) |
| `GET` | `/sales/promotions/for-customer/:customerId` | `PERM` | SALES:view | `SALES` | [src/sales/sales.controller.ts:142](../src/sales/sales.controller.ts:142) |
| `DELETE` | `/sales/quote/:id` | `PERM` | SALES:delete | `SALES` | [src/sales/sales.controller.ts:443](../src/sales/sales.controller.ts:443) |
| `PUT` | `/sales/quote/:id` | `PERM` | SALES:update | `SALES` | [src/sales/sales.controller.ts:438](../src/sales/sales.controller.ts:438) |
| `GET` | `/sales/returns` | `PERM` | SALES:view | INVENTORY:view | FINANCE:view | `SALES` | [src/sales/sales-return.controller.ts:91](../src/sales/sales-return.controller.ts:91) |
| `GET` | `/sales/returns/:id` | `PERM` | SALES:view | INVENTORY:view | FINANCE:view | `SALES` | [src/sales/sales-return.controller.ts:111](../src/sales/sales-return.controller.ts:111) |
| `GET` | `/sales/returns/:id/accounting` | `PERM` | SALES:view | INVENTORY:view | FINANCE:view | `SALES` | [src/sales/sales-return.controller.ts:123](../src/sales/sales-return.controller.ts:123) |
| `GET` | `/sales/samples/all` | `PERM` | SALES:view | `SALES` | [src/sales/sales.controller.ts:73](../src/sales/sales.controller.ts:73) |
| `GET` | `/sales/targets` | `PERM` | SALES:view | `SALES` | [src/sales/sales.controller.ts:119](../src/sales/sales.controller.ts:119) |
| `POST` | `/sales/targets` | `PERM` | SALES:update | `SALES` | [src/sales/sales.controller.ts:126](../src/sales/sales.controller.ts:126) |
| `GET` | `/sales/validate-price` | `PERM` | SALES:view | `SALES` | [src/sales/sales.controller.ts:67](../src/sales/sales.controller.ts:67) |
| `GET` | `/settings/cost-formulas` | `PERM` | COST_FORMULA:view | `INVENTORY` | [src/inventory/cost-formula/cost-formulas.controller.ts:105](../src/inventory/cost-formula/cost-formulas.controller.ts:105) |
| `POST` | `/settings/cost-formulas` | `PERM` | COST_FORMULA:create | `INVENTORY` | [src/inventory/cost-formula/cost-formulas.controller.ts:126](../src/inventory/cost-formula/cost-formulas.controller.ts:126) |
| `GET` | `/settings/cost-formulas/:id` | `PERM` | COST_FORMULA:view | `INVENTORY` | [src/inventory/cost-formula/cost-formulas.controller.ts:119](../src/inventory/cost-formula/cost-formulas.controller.ts:119) |
| `PATCH` | `/settings/cost-formulas/:id` | `PERM` | COST_FORMULA:update | `INVENTORY` | [src/inventory/cost-formula/cost-formulas.controller.ts:149](../src/inventory/cost-formula/cost-formulas.controller.ts:149) |
| `PUT` | `/settings/cost-formulas/:id` | `PERM` | COST_FORMULA:update | `INVENTORY` | [src/inventory/cost-formula/cost-formulas.controller.ts:159](../src/inventory/cost-formula/cost-formulas.controller.ts:159) |
| `POST` | `/settings/cost-formulas/:id/activate` | `PERM` | COST_FORMULA:update | `INVENTORY` | [src/inventory/cost-formula/cost-formulas.controller.ts:180](../src/inventory/cost-formula/cost-formulas.controller.ts:180) |
| `POST` | `/settings/cost-formulas/:id/drafts` | `PERM` | COST_FORMULA:create | COST_FORMULA:update | `INVENTORY` | [src/inventory/cost-formula/cost-formulas.controller.ts:134](../src/inventory/cost-formula/cost-formulas.controller.ts:134) |
| `GET` | `/settings/cost-formulas/:id/history` | `PERM` | COST_FORMULA:view | `INVENTORY` | [src/inventory/cost-formula/cost-formulas.controller.ts:112](../src/inventory/cost-formula/cost-formulas.controller.ts:112) |
| `PATCH` | `/settings/cost-formulas/:id/versions/:versionId` | `PERM` | COST_FORMULA:update | `INVENTORY` | [src/inventory/cost-formula/cost-formulas.controller.ts:169](../src/inventory/cost-formula/cost-formulas.controller.ts:169) |
| `POST` | `/settings/cost-formulas/preview` | `PERM` | COST_FORMULA:view | COST_FORMULA:create | COST_FORMULA:update | `INVENTORY` | [src/inventory/cost-formula/cost-formulas.controller.ts:90](../src/inventory/cost-formula/cost-formulas.controller.ts:90) |
| `GET` | `/settings/cost-formulas/templates` | `PERM` | COST_FORMULA:view | `INVENTORY` | [src/inventory/cost-formula/cost-formulas.controller.ts:83](../src/inventory/cost-formula/cost-formulas.controller.ts:83) |
| `GET` | `/shipping/config` | `PERM` | SYSTEM:view | `INVENTORY` | [src/shipping/shipping.controller.ts:409](../src/shipping/shipping.controller.ts:409) |
| `POST` | `/shipping/config` | `PERM` | SYSTEM:update | `INVENTORY` | [src/shipping/shipping.controller.ts:426](../src/shipping/shipping.controller.ts:426) |
| `GET` | `/shipping/deliveries` | `PERM` | SALES:view | INVENTORY:view | `INVENTORY` | [src/shipping/shipping.controller.ts:288](../src/shipping/shipping.controller.ts:288) |
| `POST` | `/shipping/delivery/:deliveryId/cancel-ghtk` | `PERM` | SALES:update | INVENTORY:update | `INVENTORY` | [src/shipping/shipping.controller.ts:470](../src/shipping/shipping.controller.ts:470) |
| `POST` | `/shipping/delivery/:deliveryId/cancel-lalamove` | `PERM` | SALES:update | INVENTORY:update | `INVENTORY` | [src/shipping/shipping.controller.ts:750](../src/shipping/shipping.controller.ts:750) |
| `POST` | `/shipping/delivery/:deliveryId/create-expense` | `PERM` | FINANCE:create | `INVENTORY` | [src/shipping/shipping.controller.ts:675](../src/shipping/shipping.controller.ts:675) |
| `GET` | `/shipping/delivery/:deliveryId/label` | `PERM` | SALES:view | INVENTORY:view | `INVENTORY` | [src/shipping/shipping.controller.ts:485](../src/shipping/shipping.controller.ts:485) |
| `GET` | `/shipping/delivery/:deliveryId/label-pdf` | `PERM` | SALES:view | INVENTORY:view | `INVENTORY` | [src/shipping/shipping.controller.ts:519](../src/shipping/shipping.controller.ts:519) |
| `GET` | `/shipping/delivery/:deliveryId/lalamove-driver/:driverId` | `PERM` | SALES:view | INVENTORY:view | `INVENTORY` | [src/shipping/shipping.controller.ts:701](../src/shipping/shipping.controller.ts:701) |
| `GET` | `/shipping/delivery/:deliveryId/lalamove-order/:orderId` | `PERM` | SALES:view | INVENTORY:view | `INVENTORY` | [src/shipping/shipping.controller.ts:686](../src/shipping/shipping.controller.ts:686) |
| `POST` | `/shipping/delivery/:deliveryId/lalamove-priority-fee` | `PERM` | SALES:create | INVENTORY:create | `INVENTORY` | [src/shipping/shipping.controller.ts:740](../src/shipping/shipping.controller.ts:740) |
| `GET` | `/shipping/delivery/:deliveryId/print-label` | `PERM` | SALES:view | INVENTORY:view | `INVENTORY` | [src/shipping/shipping.controller.ts:508](../src/shipping/shipping.controller.ts:508) |
| `POST` | `/shipping/delivery/:deliveryId/push-ghtk` | `PERM` | SALES:create | INVENTORY:create | `INVENTORY` | [src/shipping/shipping.controller.ts:460](../src/shipping/shipping.controller.ts:460) |
| `POST` | `/shipping/delivery/:deliveryId/push-lalamove` | `PERM` | SALES:create | INVENTORY:create | `INVENTORY` | [src/shipping/shipping.controller.ts:632](../src/shipping/shipping.controller.ts:632) |
| `POST` | `/shipping/delivery/:deliveryId/sync-carrier` | `PERM` | SALES:create | INVENTORY:create | `INVENTORY` | [src/shipping/shipping.controller.ts:649](../src/shipping/shipping.controller.ts:649) |
| `POST` | `/shipping/delivery/:deliveryId/sync-lalamove` | `PERM` | SALES:create | INVENTORY:create | `INVENTORY` | [src/shipping/shipping.controller.ts:642](../src/shipping/shipping.controller.ts:642) |
| `GET` | `/shipping/delivery/:deliveryId/tracking` | `PERM` | SALES:view | INVENTORY:view | `INVENTORY` | [src/shipping/shipping.controller.ts:478](../src/shipping/shipping.controller.ts:478) |
| `POST` | `/shipping/ghtk/estimate-fee` | `PERM` | SALES:view | INVENTORY:view | `INVENTORY` | [src/shipping/shipping.controller.ts:453](../src/shipping/shipping.controller.ts:453) |
| `POST` | `/shipping/ghtk/parse-address` | `PERM` | SALES:view | INVENTORY:view | `INVENTORY` | [src/shipping/shipping.controller.ts:440](../src/shipping/shipping.controller.ts:440) |
| `GET` | `/shipping/ghtk/pick-addresses` | `PERM` | SALES:view | INVENTORY:view | `INVENTORY` | [src/shipping/shipping.controller.ts:447](../src/shipping/shipping.controller.ts:447) |
| `GET` | `/shipping/lalamove/config` | `PERM` | SYSTEM:view | `INVENTORY` | [src/shipping/shipping.controller.ts:568](../src/shipping/shipping.controller.ts:568) |
| `POST` | `/shipping/lalamove/config` | `PERM` | SYSTEM:update | `INVENTORY` | [src/shipping/shipping.controller.ts:591](../src/shipping/shipping.controller.ts:591) |
| `POST` | `/shipping/lalamove/estimate-fee` | `PERM` | SALES:create | INVENTORY:create | `INVENTORY` | [src/shipping/shipping.controller.ts:625](../src/shipping/shipping.controller.ts:625) |
| `POST` | `/shipping/lalamove/geocode` | `PERM` | SALES:view | INVENTORY:view | `INVENTORY` | [src/shipping/shipping.controller.ts:611](../src/shipping/shipping.controller.ts:611) |
| `POST` | `/shipping/lalamove/quotation` | `PERM` | SALES:create | INVENTORY:create | `INVENTORY` | [src/shipping/shipping.controller.ts:618](../src/shipping/shipping.controller.ts:618) |
| `POST` | `/shipping/lalamove/test-connection` | `PERM` | SYSTEM:update | `INVENTORY` | [src/shipping/shipping.controller.ts:598](../src/shipping/shipping.controller.ts:598) |
| `GET` | `/shipping/lalamove/vehicles` | `PERM` | SALES:view | INVENTORY:view | `INVENTORY` | [src/shipping/shipping.controller.ts:605](../src/shipping/shipping.controller.ts:605) |
| `POST` | `/shipping/test-connection` | `PERM` | SYSTEM:update | `INVENTORY` | [src/shipping/shipping.controller.ts:433](../src/shipping/shipping.controller.ts:433) |
| `POST` | `/shipping/webhook/ghtk` | `PUBLIC` | - | `INVENTORY` | [src/shipping/shipping.controller.ts:546](../src/shipping/shipping.controller.ts:546) |
| `GET` | `/shipping/webhook/lalamove` | `PUBLIC` | - | `INVENTORY` | [src/shipping/shipping.controller.ts:758](../src/shipping/shipping.controller.ts:758) |
| `POST` | `/shipping/webhook/lalamove` | `PUBLIC` | - | `INVENTORY` | [src/shipping/shipping.controller.ts:767](../src/shipping/shipping.controller.ts:767) |
| `GET` | `/suppliers` | `PERM` | INVENTORY:view | PURCHASE:view | `CORE` | [src/suppliers/suppliers.controller.ts:27](../src/suppliers/suppliers.controller.ts:27) |
| `POST` | `/suppliers` | `PERM` | INVENTORY:create | PURCHASE:create | `CORE` | [src/suppliers/suppliers.controller.ts:21](../src/suppliers/suppliers.controller.ts:21) |
| `DELETE` | `/suppliers/:id` | `PERM` | INVENTORY:delete | PURCHASE:delete | `CORE` | [src/suppliers/suppliers.controller.ts:63](../src/suppliers/suppliers.controller.ts:63) |
| `GET` | `/suppliers/:id` | `PERM` | INVENTORY:view | PURCHASE:view | `CORE` | [src/suppliers/suppliers.controller.ts:37](../src/suppliers/suppliers.controller.ts:37) |
| `PUT` | `/suppliers/:id` | `PERM` | INVENTORY:update | PURCHASE:update | `CORE` | [src/suppliers/suppliers.controller.ts:57](../src/suppliers/suppliers.controller.ts:57) |
| `POST` | `/suppliers/:id/deactivate` | `PERM` | INVENTORY:update | PURCHASE:update | `CORE` | [src/suppliers/suppliers.controller.ts:69](../src/suppliers/suppliers.controller.ts:69) |
| `POST` | `/suppliers/:id/material-price` | `PERM` | INVENTORY:create | PURCHASE:create | `CORE` | [src/suppliers/suppliers.controller.ts:83](../src/suppliers/suppliers.controller.ts:83) |
| `POST` | `/suppliers/:id/portal-link` | `PERM` | INVENTORY:update | PURCHASE:update | `CORE` | [src/suppliers/suppliers.controller.ts:51](../src/suppliers/suppliers.controller.ts:51) |
| `POST` | `/suppliers/:id/reactivate` | `PERM` | INVENTORY:update | PURCHASE:update | `CORE` | [src/suppliers/suppliers.controller.ts:75](../src/suppliers/suppliers.controller.ts:75) |
| `GET` | `/suppliers/:id/transactions` | `PERM` | INVENTORY:view | PURCHASE:view | `CORE` | [src/suppliers/suppliers.controller.ts:44](../src/suppliers/suppliers.controller.ts:44) |
| `DELETE` | `/suppliers/:supplierId/routings/:routingId` | `PERM` | INVENTORY:update | PURCHASE:update | `CORE` | [src/suppliers/suppliers.controller.ts:108](../src/suppliers/suppliers.controller.ts:108) |
| `PATCH` | `/suppliers/:supplierId/routings/:routingId` | `PERM` | INVENTORY:update | PURCHASE:update | `CORE` | [src/suppliers/suppliers.controller.ts:102](../src/suppliers/suppliers.controller.ts:102) |
| `POST` | `/suppliers/check-price` | `PERM` | INVENTORY:view | PURCHASE:view | `CORE` | [src/suppliers/suppliers.controller.ts:114](../src/suppliers/suppliers.controller.ts:114) |
| `DELETE` | `/suppliers/material-price/:id` | `PERM` | INVENTORY:delete | PURCHASE:delete | `CORE` | [src/suppliers/suppliers.controller.ts:89](../src/suppliers/suppliers.controller.ts:89) |
| `POST` | `/suppliers/price` | `PERM` | INVENTORY:create | PURCHASE:create | `CORE` | [src/suppliers/suppliers.controller.ts:96](../src/suppliers/suppliers.controller.ts:96) |
| `GET` | `/system/about-config` | `PERM` | CMS:view | `CORE` | [src/system/system.controller.ts:258](../src/system/system.controller.ts:258) |
| `POST` | `/system/about-config` | `PERM` | CMS:update | `CORE` | [src/system/system.controller.ts:262](../src/system/system.controller.ts:262) |
| `GET` | `/system/api-tokens` | `PERM` | USERS:view | `CORE` | [src/system/system.controller.ts:159](../src/system/system.controller.ts:159) |
| `POST` | `/system/api-tokens` | `PERM` | USERS:create | `CORE` | [src/system/system.controller.ts:167](../src/system/system.controller.ts:167) |
| `DELETE` | `/system/api-tokens/:id` | `PERM` | USERS:delete | `CORE` | [src/system/system.controller.ts:175](../src/system/system.controller.ts:175) |
| `GET` | `/system/company` | `PUBLIC` | - | `CORE` | [src/system/system.controller.ts:108](../src/system/system.controller.ts:108) |
| `POST` | `/system/company` | `PERM` | SYSTEM:update | `CORE` | [src/system/system.controller.ts:120](../src/system/system.controller.ts:120) |
| `GET` | `/system/company/internal` | `AUTH` | AUTH | `CORE` | [src/system/system.controller.ts:114](../src/system/system.controller.ts:114) |
| `POST` | `/system/config` | `PERM` | SYSTEM:update | `CORE` | [src/system/system.controller.ts:209](../src/system/system.controller.ts:209) |
| `GET` | `/system/config/:key` | `AUTH` | AUTH | `CORE` | [src/system/system.controller.ts:183](../src/system/system.controller.ts:183) |
| `GET` | `/system/dashboard-layouts/me` | `AUTH` | AUTH | `CORE` | [src/system/dashboard-layout/dashboard-layout.controller.ts:11](../src/system/dashboard-layout/dashboard-layout.controller.ts:11) |
| `GET` | `/system/dashboard-layouts/role/:roleId` | `PERM` | SYSTEM:update | `CORE` | [src/system/dashboard-layout/dashboard-layout.controller.ts:17](../src/system/dashboard-layout/dashboard-layout.controller.ts:17) |
| `GET` | `/system/dashboard/stats` | `PERM` | DASHBOARD:view | `CORE` | [src/system/dashboard.controller.ts:41](../src/system/dashboard.controller.ts:41) |
| `GET` | `/system/easyinvoice` | `PERM` | SYSTEM:view | `CORE` | [src/system/system.controller.ts:133](../src/system/system.controller.ts:133) |
| `POST` | `/system/easyinvoice` | `PERM` | SYSTEM:update | `CORE` | [src/system/system.controller.ts:139](../src/system/system.controller.ts:139) |
| `GET` | `/system/email-templates` | `PERM` | SYSTEM:view | `CORE` | [src/system/system.controller.ts:236](../src/system/system.controller.ts:236) |
| `POST` | `/system/email-templates` | `PERM` | SYSTEM:update | `CORE` | [src/system/system.controller.ts:240](../src/system/system.controller.ts:240) |
| `DELETE` | `/system/email-templates/:id` | `PERM` | SYSTEM:delete | `CORE` | [src/system/system.controller.ts:244](../src/system/system.controller.ts:244) |
| `GET` | `/system/home-config` | `PERM` | CMS:view | `CORE` | [src/system/system.controller.ts:249](../src/system/system.controller.ts:249) |
| `POST` | `/system/home-config` | `PERM` | CMS:update | `CORE` | [src/system/system.controller.ts:253](../src/system/system.controller.ts:253) |
| `GET` | `/system/logs` | `PERM` | USERS:view | `CORE` | [src/system/system.controller.ts:145](../src/system/system.controller.ts:145) |
| `GET` | `/system/sales-owner-scope/audit` | `PERM` | SYSTEM:update | `CORE` | [src/system/system.controller.ts:203](../src/system/system.controller.ts:203) |
| `GET` | `/system/seller-info` | `AUTH` | AUTH | `CORE` | [src/system/system.controller.ts:126](../src/system/system.controller.ts:126) |
| `GET` | `/system/setup-checklist` | `PERM` | SYSTEM:view | SYSTEM:update | `CORE` | [src/system/system.controller.ts:78](../src/system/system.controller.ts:78) |
| `PATCH` | `/system/setup-checklist/:step` | `PERM` | SYSTEM:update | `CORE` | [src/system/system.controller.ts:84](../src/system/system.controller.ts:84) |
| `GET` | `/system/smtp` | `PERM` | SYSTEM:view | `CORE` | [src/system/system.controller.ts:90](../src/system/system.controller.ts:90) |
| `POST` | `/system/smtp` | `PERM` | SYSTEM:update | `CORE` | [src/system/system.controller.ts:96](../src/system/system.controller.ts:96) |
| `POST` | `/system/smtp/test` | `PERM` | SYSTEM:create | `CORE` | [src/system/system.controller.ts:102](../src/system/system.controller.ts:102) |
| `GET` | `/system/so-project-template` | `PERM` | SYSTEM:view | `CORE` | [src/system/system.controller.ts:267](../src/system/system.controller.ts:267) |
| `POST` | `/system/so-project-template` | `PERM` | SYSTEM:update | `CORE` | [src/system/system.controller.ts:271](../src/system/system.controller.ts:271) |
| `GET` | `/system/subscription` | `AUTH` | AUTH | `CORE` | [src/system/system-subscription.controller.ts:38](../src/system/system-subscription.controller.ts:38) |
| `GET` | `/system/subscription/invoices` | `PERM` | SYSTEM:update | FINANCE:view | `CORE` | [src/system/system-subscription.controller.ts:60](../src/system/system-subscription.controller.ts:60) |
| `GET` | `/system/templates` | `PERM` | SYSTEM:view | SALES:view | `CORE` | [src/system/system.controller.ts:219](../src/system/system.controller.ts:219) |
| `POST` | `/system/templates` | `PERM` | SYSTEM:update | `CORE` | [src/system/system.controller.ts:227](../src/system/system.controller.ts:227) |
| `DELETE` | `/system/templates/:id` | `PERM` | SYSTEM:delete | `CORE` | [src/system/system.controller.ts:231](../src/system/system.controller.ts:231) |
| `GET` | `/system/templates/:id` | `PERM` | SYSTEM:view | SALES:view | `CORE` | [src/system/system.controller.ts:223](../src/system/system.controller.ts:223) |
| `GET` | `/tasks` | `AUTH` | AUTH | `CORE` | [src/tasks/tasks.controller.ts:36](../src/tasks/tasks.controller.ts:36) |
| `POST` | `/tasks` | `AUTH` | AUTH | `CORE` | [src/tasks/tasks.controller.ts:72](../src/tasks/tasks.controller.ts:72) |
| `DELETE` | `/tasks/:id` | `AUTH` | AUTH | `CORE` | [src/tasks/tasks.controller.ts:84](../src/tasks/tasks.controller.ts:84) |
| `PUT` | `/tasks/:id` | `AUTH` | AUTH | `CORE` | [src/tasks/tasks.controller.ts:78](../src/tasks/tasks.controller.ts:78) |
| `GET` | `/tasks/:id/logs` | `AUTH` | AUTH | `CORE` | [src/tasks/tasks.controller.ts:102](../src/tasks/tasks.controller.ts:102) |
| `POST` | `/tasks/:id/start-timer` | `AUTH` | AUTH | `CORE` | [src/tasks/tasks.controller.ts:90](../src/tasks/tasks.controller.ts:90) |
| `POST` | `/tasks/:id/stop-timer` | `AUTH` | AUTH | `CORE` | [src/tasks/tasks.controller.ts:96](../src/tasks/tasks.controller.ts:96) |
| `GET` | `/tasks/my-running-timer` | `AUTH` | AUTH | `CORE` | [src/tasks/tasks.controller.ts:66](../src/tasks/tasks.controller.ts:66) |
| `GET` | `/tasks/timers/running` | `AUTH` | AUTH | `CORE` | [src/tasks/tasks.controller.ts:60](../src/tasks/tasks.controller.ts:60) |
| `GET` | `/test` | `PUBLIC` | - | `CORE` | [src/app.controller.ts:16](../src/app.controller.ts:16) |
| `POST` | `/upload/boms` | `PERM` | INVENTORY:create | PRODUCT:create | `CORE` | [src/upload/upload.controller.ts:242](../src/upload/upload.controller.ts:242) |
| `POST` | `/upload/combos` | `PERM` | PRODUCT:create | `CORE` | [src/upload/upload.controller.ts:250](../src/upload/upload.controller.ts:250) |
| `POST` | `/upload/customer-opening-balances` | `PERM` | FINANCE:create | FINANCE:update | `CORE` | [src/upload/upload.controller.ts:268](../src/upload/upload.controller.ts:268) |
| `POST` | `/upload/customers` | `PERM` | SALES:create | `CORE` | [src/upload/upload.controller.ts:259](../src/upload/upload.controller.ts:259) |
| `POST` | `/upload/file` | `AUTH` | AUTH | `CORE` | [src/upload/upload.controller.ts:300](../src/upload/upload.controller.ts:300) |
| `DELETE` | `/upload/files/:filename` | `PERM` | CMS:delete | `CORE` | [src/upload/upload.controller.ts:404](../src/upload/upload.controller.ts:404) |
| `GET` | `/upload/files/:filename` | `PUBLIC` | - | `CORE` | [src/upload/upload.controller.ts:398](../src/upload/upload.controller.ts:398) |
| `GET` | `/upload/files/b2b/:filename` | `PUBLIC` | - | `CORE` | [src/upload/upload.controller.ts:362](../src/upload/upload.controller.ts:362) |
| `POST` | `/upload/image` | `AUTH` | AUTH | `CORE` | [src/upload/upload.controller.ts:213](../src/upload/upload.controller.ts:213) |
| `GET` | `/upload/list` | `PERM` | CMS:view | `CORE` | [src/upload/upload.controller.ts:82](../src/upload/upload.controller.ts:82) |
| `POST` | `/upload/materials` | `PERM` | INVENTORY:create | PRODUCT:create | `CORE` | [src/upload/upload.controller.ts:186](../src/upload/upload.controller.ts:186) |
| `POST` | `/upload/products` | `PERM` | PRODUCT:create | `CORE` | [src/upload/upload.controller.ts:224](../src/upload/upload.controller.ts:224) |
| `POST` | `/upload/sales` | `PERM` | SALES:create | `CORE` | [src/upload/upload.controller.ts:289](../src/upload/upload.controller.ts:289) |
| `POST` | `/upload/suppliers` | `PERM` | INVENTORY:create | `CORE` | [src/upload/upload.controller.ts:280](../src/upload/upload.controller.ts:280) |
| `GET` | `/upload/template/:type` | `AUTH` | AUTH | `CORE` | [src/upload/upload.controller.ts:368](../src/upload/upload.controller.ts:368) |
| `GET` | `/upload/usage` | `PERM` | CMS:view | `CORE` | [src/upload/upload.controller.ts:94](../src/upload/upload.controller.ts:94) |
| `GET` | `/upload/watermark/b2b/config` | `PUBLIC` | - | `CORE` | [src/upload/upload.controller.ts:344](../src/upload/upload.controller.ts:344) |
| `POST` | `/upload/watermark/b2b/config` | `PERM` | CMS:create | `CORE` | [src/upload/upload.controller.ts:350](../src/upload/upload.controller.ts:350) |
| `POST` | `/upload/watermark/b2b/image` | `PERM` | CMS:create | `CORE` | [src/upload/upload.controller.ts:334](../src/upload/upload.controller.ts:334) |
| `GET` | `/upload/watermark/config` | `PERM` | CMS:view | `CORE` | [src/upload/upload.controller.ts:321](../src/upload/upload.controller.ts:321) |
| `POST` | `/upload/watermark/config` | `PERM` | CMS:create | `CORE` | [src/upload/upload.controller.ts:327](../src/upload/upload.controller.ts:327) |
| `POST` | `/upload/watermark/image` | `PERM` | CMS:create | `CORE` | [src/upload/upload.controller.ts:311](../src/upload/upload.controller.ts:311) |
| `POST` | `/upload/watermark/regenerate` | `PERM` | CMS:create | `CORE` | [src/upload/upload.controller.ts:356](../src/upload/upload.controller.ts:356) |
| `GET` | `/users` | `AUTH` | AUTH | `CORE` | [src/users/users.controller.ts:39](../src/users/users.controller.ts:39) |
| `POST` | `/users` | `PERM` | USERS:create | `CORE` | [src/users/users.controller.ts:72](../src/users/users.controller.ts:72) |
| `DELETE` | `/users/:id` | `PERM` | USERS:delete | `CORE` | [src/users/users.controller.ts:86](../src/users/users.controller.ts:86) |
| `PUT` | `/users/:id` | `PERM` | USERS:update | `CORE` | [src/users/users.controller.ts:79](../src/users/users.controller.ts:79) |
| `POST` | `/users/:id/change-password` | `AUTH` | AUTH | `CORE` | [src/users/users.controller.ts:93](../src/users/users.controller.ts:93) |
| `GET` | `/users/groups` | `PERM` | USERS:view | `CORE` | [src/users/users.controller.ts:105](../src/users/users.controller.ts:105) |
| `POST` | `/users/groups` | `PERM` | USERS:create | `CORE` | [src/users/users.controller.ts:119](../src/users/users.controller.ts:119) |
| `GET` | `/users/groups/:id` | `PERM` | USERS:view | `CORE` | [src/users/users.controller.ts:112](../src/users/users.controller.ts:112) |
| `POST` | `/users/groups/:id/permissions` | `PERM` | USERS:update | `CORE` | [src/users/users.controller.ts:127](../src/users/users.controller.ts:127) |
| `POST` | `/users/groups/:id/update` | `PERM` | USERS:update | `CORE` | [src/users/users.controller.ts:140](../src/users/users.controller.ts:140) |
| `GET` | `/users/online` | `AUTH` | AUTH | `CORE` | [src/users/users.controller.ts:56](../src/users/users.controller.ts:56) |
