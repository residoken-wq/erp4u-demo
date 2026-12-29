# Bảng Kiểm Kê Phân Quyền Route (RBAC Route Inventory)

> Tự động tạo bởi `npm run rbac:inventory` vào lúc 2026-12-29T18:38:54.129Z

## Tổng quan theo tầng

- **Tổng số route**: 757
- **PERM** (Phân quyền chi tiết): 635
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
| `GET` | `/auth/rbac/mode` | `PERM` | SYSTEM:view | `CORE` | [src/auth/rbac.controller.ts:28](../src/auth/rbac.controller.ts:28) |
| `PUT` | `/auth/rbac/mode` | `PERM` | SYSTEM:update | `CORE` | [src/auth/rbac.controller.ts:35](../src/auth/rbac.controller.ts:35) |
| `GET` | `/auth/rbac/readiness` | `PERM` | SYSTEM:view | `CORE` | [src/auth/rbac.controller.ts:43](../src/auth/rbac.controller.ts:43) |
| `GET` | `/auth/rbac/report` | `PERM` | SYSTEM:update | `CORE` | [src/auth/rbac.controller.ts:51](../src/auth/rbac.controller.ts:51) |
| `GET` | `/auth/rbac/unclassified` | `PERM` | SYSTEM:view | `CORE` | [src/auth/rbac.controller.ts:63](../src/auth/rbac.controller.ts:63) |
| `POST` | `/auth/reset-password` | `PUBLIC` | - | `CORE` | [src/auth/password-reset.controller.ts:25](../src/auth/password-reset.controller.ts:25) |
| `GET` | `/categories` | `PERM` | PRODUCT:view | `CORE` | [src/categories/categories.controller.ts:14](../src/categories/categories.controller.ts:14) |
| `POST` | `/categories` | `PERM` | PRODUCT:create | `CORE` | [src/categories/categories.controller.ts:18](../src/categories/categories.controller.ts:18) |
| `DELETE` | `/categories/:id` | `PERM` | PRODUCT:delete | `CORE` | [src/categories/categories.controller.ts:24](../src/categories/categories.controller.ts:24) |
| `GET` | `/categories/:id` | `PERM` | PRODUCT:view | `CORE` | [src/categories/categories.controller.ts:16](../src/categories/categories.controller.ts:16) |
| `PUT` | `/categories/:id` | `PERM` | PRODUCT:update | `CORE` | [src/categories/categories.controller.ts:22](../src/categories/categories.controller.ts:22) |
| `POST` | `/categories/:id/sync-size` | `PERM` | PRODUCT:update | `CORE` | [src/categories/categories.controller.ts:20](../src/categories/categories.controller.ts:20) |
| `GET` | `/customer-debts/:customerId/ledger` | `PERM` | FINANCE:view | `CORE` | [src/customers/customer-opening-balances.controller.ts:70](../src/customers/customer-opening-balances.controller.ts:70) |
| `GET` | `/customer-debts/conversion-date` | `PERM` | FINANCE:view | `CORE` | [src/customers/customer-opening-balances.controller.ts:15](../src/customers/customer-opening-balances.controller.ts:15) |
| `PUT` | `/customer-debts/conversion-date` | `PERM` | SYSTEM:update | `CORE` | [src/customers/customer-opening-balances.controller.ts:22](../src/customers/customer-opening-balances.controller.ts:22) |
| `POST` | `/customer-debts/conversion-date/lock` | `PERM` | SYSTEM:update | `CORE` | [src/customers/customer-opening-balances.controller.ts:29](../src/customers/customer-opening-balances.controller.ts:29) |
| `GET` | `/customer-debts/opening-balances` | `PERM` | FINANCE:view | `CORE` | [src/customers/customer-opening-balances.controller.ts:36](../src/customers/customer-opening-balances.controller.ts:36) |
| `DELETE` | `/customer-debts/opening-balances/:customerId` | `PERM` | FINANCE:delete | `CORE` | [src/customers/customer-opening-balances.controller.ts:63](../src/customers/customer-opening-balances.controller.ts:63) |
| `PUT` | `/customer-debts/opening-balances/:customerId` | `PERM` | FINANCE:create | FINANCE:update | `CORE` | [src/customers/customer-opening-balances.controller.ts:43](../src/customers/customer-opening-balances.controller.ts:43) |
| `GET` | `/customers` | `PERM` | SALES:view | `CORE` | [src/customers/customers.controller.ts:83](../src/customers/customers.controller.ts:83) |
| `POST` | `/customers` | `PERM` | SALES:create | `CORE` | [src/customers/customers.controller.ts:78](../src/customers/customers.controller.ts:78) |
| `DELETE` | `/customers/:id` | `PERM` | SALES:delete | `CORE` | [src/customers/customers.controller.ts:144](../src/customers/customers.controller.ts:144) |
| `GET` | `/customers/:id` | `PERM` | SALES:view | `CORE` | [src/customers/customers.controller.ts:126](../src/customers/customers.controller.ts:126) |
| `PUT` | `/customers/:id` | `PERM` | SALES:update | `CORE` | [src/customers/customers.controller.ts:135](../src/customers/customers.controller.ts:135) |
| `PUT` | `/customers/:id/bod-follow-up` | `PERM` | SALES:update | `CORE` | [src/customers/customers.controller.ts:202](../src/customers/customers.controller.ts:202) |
| `POST` | `/customers/:id/comment` | `PERM` | SALES:create | `CORE` | [src/customers/customers.controller.ts:217](../src/customers/customers.controller.ts:217) |
| `GET` | `/customers/:id/comments` | `PERM` | SALES:view | `CORE` | [src/customers/customers.controller.ts:210](../src/customers/customers.controller.ts:210) |
| `POST` | `/customers/:id/convert-to-customer` | `PERM` | SALES:update | `CORE` | [src/customers/customers.controller.ts:168](../src/customers/customers.controller.ts:168) |
| `GET` | `/customers/:id/credits` | `PERM` | FINANCE:view | `CORE` | [src/customers/customers.controller.ts:225](../src/customers/customers.controller.ts:225) |
| `POST` | `/customers/:id/credits` | `PERM` | FINANCE:create | `CORE` | [src/customers/customers.controller.ts:233](../src/customers/customers.controller.ts:233) |
| `POST` | `/customers/:id/deactivate` | `PERM` | SALES:update | `CORE` | [src/customers/customers.controller.ts:152](../src/customers/customers.controller.ts:152) |
| `POST` | `/customers/:id/follow` | `PERM` | SALES:create | `CORE` | [src/customers/customers.controller.ts:187](../src/customers/customers.controller.ts:187) |
| `POST` | `/customers/:id/impersonate` | `PERM` | SALES:update | `CORE` | [src/customers/customers.controller.ts:178](../src/customers/customers.controller.ts:178) |
| `GET` | `/customers/:id/orders` | `PERM` | SALES:view | `CORE` | [src/customers/customers.controller.ts:194](../src/customers/customers.controller.ts:194) |
| `GET` | `/customers/:id/portrait-360` | `PERM` | SALES:view | `CORE` | [src/customers/customers.controller.ts:251](../src/customers/customers.controller.ts:251) |
| `PUT` | `/customers/:id/portrait-notes` | `PERM` | SALES:update | `CORE` | [src/customers/customers.controller.ts:266](../src/customers/customers.controller.ts:266) |
| `POST` | `/customers/:id/reactivate` | `PERM` | SALES:update | `CORE` | [src/customers/customers.controller.ts:160](../src/customers/customers.controller.ts:160) |
| `GET` | `/customers/check-duplicate` | `PERM` | SALES:view | `CORE` | [src/customers/customers.controller.ts:119](../src/customers/customers.controller.ts:119) |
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
| `GET` | `/finance/categories` | `PERM` | FINANCE:view | `FINANCE` | [src/finance/finance.controller.ts:51](../src/finance/finance.controller.ts:51) |
| `POST` | `/finance/categories` | `PERM` | FINANCE:create | `FINANCE` | [src/finance/finance.controller.ts:52](../src/finance/finance.controller.ts:52) |
| `DELETE` | `/finance/categories/:id` | `PERM` | FINANCE:delete | `FINANCE` | [src/finance/finance.controller.ts:54](../src/finance/finance.controller.ts:54) |
| `PUT` | `/finance/categories/:id` | `PERM` | FINANCE:update | `FINANCE` | [src/finance/finance.controller.ts:53](../src/finance/finance.controller.ts:53) |
| `POST` | `/finance/credit-offsets` | `PERM` | FINANCE:create | `FINANCE` | [src/finance/finance.controller.ts:270](../src/finance/finance.controller.ts:270) |
| `POST` | `/finance/credit-offsets/:creditId/reverse` | `PERM` | FINANCE:update | `FINANCE` | [src/finance/finance.controller.ts:302](../src/finance/finance.controller.ts:302) |
| `POST` | `/finance/credit-offsets/by-transaction/:transactionId/reverse` | `PERM` | FINANCE:update | `FINANCE` | [src/finance/finance.controller.ts:282](../src/finance/finance.controller.ts:282) |
| `GET` | `/finance/credit-offsets/customer/:customerId` | `PERM` | FINANCE:view | `FINANCE` | [src/finance/finance.controller.ts:258](../src/finance/finance.controller.ts:258) |
| `POST` | `/finance/delivery-expense/:deliveryId` | `PERM` | FINANCE:create | `FINANCE` | [src/finance/finance.controller.ts:110](../src/finance/finance.controller.ts:110) |
| `POST` | `/finance/delivery-expense/batch` | `PERM` | FINANCE:create | `FINANCE` | [src/finance/finance.controller.ts:100](../src/finance/finance.controller.ts:100) |
| `GET` | `/finance/history/:refCode` | `PERM` | FINANCE:view | `FINANCE` | [src/finance/finance.controller.ts:139](../src/finance/finance.controller.ts:139) |
| `POST` | `/finance/opening-balances/:id/receipts` | `PERM` | FINANCE:create | `FINANCE` | [src/finance/finance.controller.ts:75](../src/finance/finance.controller.ts:75) |
| `POST` | `/finance/payment` | `PERM` | FINANCE:create | `FINANCE` | [src/finance/finance.controller.ts:147](../src/finance/finance.controller.ts:147) |
| `POST` | `/finance/payment/bulk-po` | `PERM` | FINANCE:create | `FINANCE` | [src/finance/finance.controller.ts:176](../src/finance/finance.controller.ts:176) |
| `POST` | `/finance/payment/fix-mapping` | `PERM` | FINANCE:update | `FINANCE` | [src/finance/finance.controller.ts:184](../src/finance/finance.controller.ts:184) |
| `POST` | `/finance/payment/po` | `PERM` | FINANCE:create | `FINANCE` | [src/finance/finance.controller.ts:168](../src/finance/finance.controller.ts:168) |
| `GET` | `/finance/periods` | `PERM` | FINANCE:view | `FINANCE` | [src/finance/accounting-periods.controller.ts:32](../src/finance/accounting-periods.controller.ts:32) |
| `GET` | `/finance/periods/:periodKey` | `PERM` | FINANCE:view | `FINANCE` | [src/finance/accounting-periods.controller.ts:55](../src/finance/accounting-periods.controller.ts:55) |
| `POST` | `/finance/periods/:periodKey/lock` | `PERM` | FINANCE:update | `FINANCE` | [src/finance/accounting-periods.controller.ts:82](../src/finance/accounting-periods.controller.ts:82) |
| `PUT` | `/finance/periods/:periodKey/reconciliation` | `PERM` | FINANCE:update | `FINANCE` | [src/finance/accounting-periods.controller.ts:63](../src/finance/accounting-periods.controller.ts:63) |
| `POST` | `/finance/periods/:periodKey/reopen` | `PERM` | FINANCE:delete | `FINANCE` | [src/finance/accounting-periods.controller.ts:94](../src/finance/accounting-periods.controller.ts:94) |
| `GET` | `/finance/periods/audit-logs` | `PERM` | FINANCE:view | `FINANCE` | [src/finance/accounting-periods.controller.ts:40](../src/finance/accounting-periods.controller.ts:40) |
| `GET` | `/finance/report` | `PERM` | FINANCE:view | `FINANCE` | [src/finance/finance.controller.ts:122](../src/finance/finance.controller.ts:122) |
| `GET` | `/finance/sales-returns` | `PERM` | FINANCE:view | `FINANCE` | [src/finance/finance.controller.ts:192](../src/finance/finance.controller.ts:192) |
| `POST` | `/finance/sales-returns/:id/settle` | `PERM` | FINANCE:update | `FINANCE` | [src/finance/finance.controller.ts:221](../src/finance/finance.controller.ts:221) |
| `GET` | `/finance/sales-returns/:id/settlement-summary` | `PERM` | FINANCE:view | `FINANCE` | [src/finance/finance.controller.ts:210](../src/finance/finance.controller.ts:210) |
| `POST` | `/finance/sales-returns/:id/vat` | `PERM` | FINANCE:update | `FINANCE` | [src/finance/finance.controller.ts:242](../src/finance/finance.controller.ts:242) |
| `GET` | `/finance/so-profit` | `PERM` | FINANCE:view | `FINANCE` | [src/finance/finance.controller.ts:129](../src/finance/finance.controller.ts:129) |
| `GET` | `/finance/summary` | `PERM` | FINANCE:view | `FINANCE` | [src/finance/finance.controller.ts:50](../src/finance/finance.controller.ts:50) |
| `POST` | `/finance/suppliers/:id/apply-credit` | `PERM` | FINANCE:create | `FINANCE` | [src/finance/finance.controller.ts:161](../src/finance/finance.controller.ts:161) |
| `POST` | `/finance/suppliers/:id/debt-adjustment` | `PERM` | FINANCE:create | `FINANCE` | [src/finance/finance.controller.ts:154](../src/finance/finance.controller.ts:154) |
| `GET` | `/finance/transactions` | `PERM` | FINANCE:view | `FINANCE` | [src/finance/finance.controller.ts:56](../src/finance/finance.controller.ts:56) |
| `POST` | `/finance/transactions` | `PERM` | FINANCE:create | `FINANCE` | [src/finance/finance.controller.ts:68](../src/finance/finance.controller.ts:68) |
| `DELETE` | `/finance/transactions/:id` | `PERM` | FINANCE:delete | `FINANCE` | [src/finance/finance.controller.ts:72](../src/finance/finance.controller.ts:72) |
| `PUT` | `/finance/transactions/:id` | `PERM` | FINANCE:update | `FINANCE` | [src/finance/finance.controller.ts:69](../src/finance/finance.controller.ts:69) |
| `POST` | `/finance/transactions/:id/account` | `PERM` | FINANCE:update | `FINANCE` | [src/finance/finance.controller.ts:82](../src/finance/finance.controller.ts:82) |
| `PUT` | `/finance/transactions/:id/approve` | `PERM` | FINANCE:update | `FINANCE` | [src/finance/finance.controller.ts:89](../src/finance/finance.controller.ts:89) |
| `GET` | `/health` | `PUBLIC` | - | `CORE` | [src/app.controller.ts:22](../src/app.controller.ts:22) |
| `GET` | `/help/content` | `AUTH` | AUTH | `CORE` | [src/help/help.controller.ts:61](../src/help/help.controller.ts:61) |
| `POST` | `/help/feedback` | `AUTH` | AUTH | `CORE` | [src/help/help.controller.ts:113](../src/help/help.controller.ts:113) |
| `GET` | `/help/feedback/summary` | `PERM` | SYSTEM:view | `CORE` | [src/help/help.controller.ts:136](../src/help/help.controller.ts:136) |
| `POST` | `/hr/assessments/:id/approve-interview` | `PERM` | HR:update | `HR` | [src/hr/hr.controller.ts:543](../src/hr/hr.controller.ts:543) |
| `POST` | `/hr/assessments/:id/reject` | `PERM` | HR:update | `HR` | [src/hr/hr.controller.ts:554](../src/hr/hr.controller.ts:554) |
| `GET` | `/hr/assets` | `PERM` | HR:view | `HR` | [src/hr/hr.controller.ts:260](../src/hr/hr.controller.ts:260) |
| `POST` | `/hr/assets` | `PERM` | HR:create | `HR` | [src/hr/hr.controller.ts:268](../src/hr/hr.controller.ts:268) |
| `DELETE` | `/hr/assets/:id` | `PERM` | HR:delete | `HR` | [src/hr/hr.controller.ts:282](../src/hr/hr.controller.ts:282) |
| `PUT` | `/hr/assets/:id` | `PERM` | HR:update | `HR` | [src/hr/hr.controller.ts:275](../src/hr/hr.controller.ts:275) |
| `GET` | `/hr/attendances` | `PERM` | HR:view | `HR` | [src/hr/hr.controller.ts:122](../src/hr/hr.controller.ts:122) |
| `POST` | `/hr/attendances` | `PERM` | HR:create | `HR` | [src/hr/hr.controller.ts:151](../src/hr/hr.controller.ts:151) |
| `DELETE` | `/hr/attendances/:id` | `PERM` | HR:delete | `HR` | [src/hr/hr.controller.ts:165](../src/hr/hr.controller.ts:165) |
| `PUT` | `/hr/attendances/:id` | `PERM` | HR:update | `HR` | [src/hr/hr.controller.ts:158](../src/hr/hr.controller.ts:158) |
| `GET` | `/hr/balance/:employeeId` | `PERM` | HR:view | `HR` | [src/hr/hr.controller.ts:248](../src/hr/hr.controller.ts:248) |
| `POST` | `/hr/check-in` | `PERM` | HR:create | `HR` | [src/hr/hr.controller.ts:137](../src/hr/hr.controller.ts:137) |
| `POST` | `/hr/check-out` | `PERM` | HR:create | `HR` | [src/hr/hr.controller.ts:144](../src/hr/hr.controller.ts:144) |
| `GET` | `/hr/employee-reviews` | `PERM` | HR:view | `HR` | [src/hr/hr.controller.ts:655](../src/hr/hr.controller.ts:655) |
| `POST` | `/hr/employee-reviews/:id/submit` | `PERM` | HR:create | `HR` | [src/hr/hr.controller.ts:668](../src/hr/hr.controller.ts:668) |
| `GET` | `/hr/employees` | `PERM` | HR:view | `HR` | [src/hr/hr.controller.ts:69](../src/hr/hr.controller.ts:69) |
| `POST` | `/hr/employees` | `PERM` | HR:create | `HR` | [src/hr/hr.controller.ts:93](../src/hr/hr.controller.ts:93) |
| `DELETE` | `/hr/employees/:id` | `PERM` | HR:delete | `HR` | [src/hr/hr.controller.ts:114](../src/hr/hr.controller.ts:114) |
| `GET` | `/hr/employees/:id` | `PERM` | HR:view | `HR` | [src/hr/hr.controller.ts:85](../src/hr/hr.controller.ts:85) |
| `PUT` | `/hr/employees/:id` | `PERM` | HR:update | `HR` | [src/hr/hr.controller.ts:104](../src/hr/hr.controller.ts:104) |
| `GET` | `/hr/employees/by-user/:userId` | `PERM` | HR:view | `HR` | [src/hr/hr.controller.ts:77](../src/hr/hr.controller.ts:77) |
| `GET` | `/hr/entitlements` | `PERM` | HR:view | `HR` | [src/hr/hr.controller.ts:221](../src/hr/hr.controller.ts:221) |
| `POST` | `/hr/entitlements` | `PERM` | HR:create | `HR` | [src/hr/hr.controller.ts:234](../src/hr/hr.controller.ts:234) |
| `PUT` | `/hr/entitlements/:id` | `PERM` | HR:update | `HR` | [src/hr/hr.controller.ts:241](../src/hr/hr.controller.ts:241) |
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
| `GET` | `/hr/payslips` | `PERM` | HR:view | `HR` | [src/hr/hr.controller.ts:290](../src/hr/hr.controller.ts:290) |
| `POST` | `/hr/payslips` | `PERM` | HR:create | `HR` | [src/hr/hr.controller.ts:345](../src/hr/hr.controller.ts:345) |
| `DELETE` | `/hr/payslips/:id` | `PERM` | HR:delete | `HR` | [src/hr/hr.controller.ts:387](../src/hr/hr.controller.ts:387) |
| `PUT` | `/hr/payslips/:id` | `PERM` | HR:update | `HR` | [src/hr/hr.controller.ts:354](../src/hr/hr.controller.ts:354) |
| `POST` | `/hr/payslips/:id/approve` | `PERM` | HR:update | `HR` | [src/hr/hr.controller.ts:364](../src/hr/hr.controller.ts:364) |
| `POST` | `/hr/payslips/:id/pay` | `PERM` | FINANCE:create | `HR` | [src/hr/hr.controller.ts:379](../src/hr/hr.controller.ts:379) |
| `GET` | `/hr/payslips/approved` | `PERM` | FINANCE:create | `HR` | [src/hr/hr.controller.ts:371](../src/hr/hr.controller.ts:371) |
| `GET` | `/hr/payslips/work-summary` | `PERM` | HR:view | `HR` | [src/hr/hr.controller.ts:319](../src/hr/hr.controller.ts:319) |
| `GET` | `/hr/recruitment/assessments/:candidateId` | `PERM` | HR:view | `HR` | [src/hr/hr.controller.ts:522](../src/hr/hr.controller.ts:522) |
| `PUT` | `/hr/recruitment/assessments/:id` | `PERM` | HR:update | `HR` | [src/hr/hr.controller.ts:536](../src/hr/hr.controller.ts:536) |
| `POST` | `/hr/recruitment/assessments/:id/approve-interview` | `PERM` | HR:update | `HR` | [src/hr/hr.controller.ts:543](../src/hr/hr.controller.ts:543) |
| `POST` | `/hr/recruitment/assessments/:id/evaluate` | `PERM` | HR:update | `HR` | [src/hr/hr.controller.ts:529](../src/hr/hr.controller.ts:529) |
| `POST` | `/hr/recruitment/assessments/:id/reject` | `PERM` | HR:update | `HR` | [src/hr/hr.controller.ts:554](../src/hr/hr.controller.ts:554) |
| `GET` | `/hr/recruitment/candidates` | `PERM` | HR:view | `HR` | [src/hr/hr.controller.ts:464](../src/hr/hr.controller.ts:464) |
| `POST` | `/hr/recruitment/candidates` | `PERM` | HR:create | `HR` | [src/hr/hr.controller.ts:472](../src/hr/hr.controller.ts:472) |
| `DELETE` | `/hr/recruitment/candidates/:id` | `PERM` | HR:delete | `HR` | [src/hr/hr.controller.ts:486](../src/hr/hr.controller.ts:486) |
| `PUT` | `/hr/recruitment/candidates/:id` | `PERM` | HR:update | `HR` | [src/hr/hr.controller.ts:479](../src/hr/hr.controller.ts:479) |
| `GET` | `/hr/recruitment/candidates/:id/email/preview` | `PERM` | HR:update | `HR` | [src/hr/hr.controller.ts:493](../src/hr/hr.controller.ts:493) |
| `POST` | `/hr/recruitment/candidates/:id/email/send` | `PERM` | HR:update | `HR` | [src/hr/hr.controller.ts:501](../src/hr/hr.controller.ts:501) |
| `POST` | `/hr/recruitment/candidates/:id/generate-questions` | `PERM` | HR:update | `HR` | [src/hr/hr.controller.ts:515](../src/hr/hr.controller.ts:515) |
| `POST` | `/hr/recruitment/candidates/:id/send-assessment` | `PERM` | HR:update | `HR` | [src/hr/hr.controller.ts:508](../src/hr/hr.controller.ts:508) |
| `GET` | `/hr/recruitment/interviews` | `PERM` | HR:view | `HR` | [src/hr/hr.controller.ts:565](../src/hr/hr.controller.ts:565) |
| `POST` | `/hr/recruitment/interviews` | `PERM` | HR:create | `HR` | [src/hr/hr.controller.ts:573](../src/hr/hr.controller.ts:573) |
| `DELETE` | `/hr/recruitment/interviews/:id` | `PERM` | HR:delete | `HR` | [src/hr/hr.controller.ts:587](../src/hr/hr.controller.ts:587) |
| `PUT` | `/hr/recruitment/interviews/:id` | `PERM` | HR:update | `HR` | [src/hr/hr.controller.ts:580](../src/hr/hr.controller.ts:580) |
| `GET` | `/hr/recruitment/jobs` | `PERM` | HR:view | `HR` | [src/hr/hr.controller.ts:426](../src/hr/hr.controller.ts:426) |
| `POST` | `/hr/recruitment/jobs` | `PERM` | HR:create | `HR` | [src/hr/hr.controller.ts:433](../src/hr/hr.controller.ts:433) |
| `DELETE` | `/hr/recruitment/jobs/:id` | `PERM` | HR:delete | `HR` | [src/hr/hr.controller.ts:447](../src/hr/hr.controller.ts:447) |
| `PUT` | `/hr/recruitment/jobs/:id` | `PERM` | HR:update | `HR` | [src/hr/hr.controller.ts:440](../src/hr/hr.controller.ts:440) |
| `POST` | `/hr/recruitment/jobs/parse-requirements` | `PERM` | HR:create | `HR` | [src/hr/hr.controller.ts:454](../src/hr/hr.controller.ts:454) |
| `GET` | `/hr/review-campaigns` | `PERM` | HR:view | `HR` | [src/hr/hr.controller.ts:625](../src/hr/hr.controller.ts:625) |
| `POST` | `/hr/review-campaigns` | `PERM` | HR:create | `HR` | [src/hr/hr.controller.ts:633](../src/hr/hr.controller.ts:633) |
| `DELETE` | `/hr/review-campaigns/:id` | `PERM` | HR:delete | `HR` | [src/hr/hr.controller.ts:647](../src/hr/hr.controller.ts:647) |
| `PUT` | `/hr/review-campaigns/:id` | `PERM` | HR:update | `HR` | [src/hr/hr.controller.ts:640](../src/hr/hr.controller.ts:640) |
| `GET` | `/hr/review-questions` | `PERM` | HR:view | `HR` | [src/hr/hr.controller.ts:596](../src/hr/hr.controller.ts:596) |
| `POST` | `/hr/review-questions` | `PERM` | HR:create | `HR` | [src/hr/hr.controller.ts:603](../src/hr/hr.controller.ts:603) |
| `POST` | `/hr/review-questions-seed` | `PERM` | HR:create | `HR` | [src/hr/hr.controller.ts:675](../src/hr/hr.controller.ts:675) |
| `DELETE` | `/hr/review-questions/:id` | `PERM` | HR:delete | `HR` | [src/hr/hr.controller.ts:617](../src/hr/hr.controller.ts:617) |
| `PUT` | `/hr/review-questions/:id` | `PERM` | HR:update | `HR` | [src/hr/hr.controller.ts:610](../src/hr/hr.controller.ts:610) |
| `GET` | `/hr/shifts` | `PERM` | HR:view | `HR` | [src/hr/hr.controller.ts:40](../src/hr/hr.controller.ts:40) |
| `POST` | `/hr/shifts` | `PERM` | HR:create | `HR` | [src/hr/hr.controller.ts:47](../src/hr/hr.controller.ts:47) |
| `DELETE` | `/hr/shifts/:id` | `PERM` | HR:delete | `HR` | [src/hr/hr.controller.ts:61](../src/hr/hr.controller.ts:61) |
| `PUT` | `/hr/shifts/:id` | `PERM` | HR:update | `HR` | [src/hr/hr.controller.ts:54](../src/hr/hr.controller.ts:54) |
| `GET` | `/hr/trainings` | `PERM` | HR:view | `HR` | [src/hr/hr.controller.ts:395](../src/hr/hr.controller.ts:395) |
| `POST` | `/hr/trainings` | `PERM` | HR:create | `HR` | [src/hr/hr.controller.ts:403](../src/hr/hr.controller.ts:403) |
| `DELETE` | `/hr/trainings/:id` | `PERM` | HR:delete | `HR` | [src/hr/hr.controller.ts:417](../src/hr/hr.controller.ts:417) |
| `PUT` | `/hr/trainings/:id` | `PERM` | HR:update | `HR` | [src/hr/hr.controller.ts:410](../src/hr/hr.controller.ts:410) |
| `POST` | `/inventory/adjust` | `PERM` | INVENTORY:create | `INVENTORY` | [src/inventory/inventory.controller.ts:104](../src/inventory/inventory.controller.ts:104) |
| `GET` | `/inventory/adjustment-requests` | `PERM` | INVENTORY:view | `INVENTORY` | [src/inventory/inventory.controller.ts:149](../src/inventory/inventory.controller.ts:149) |
| `POST` | `/inventory/adjustment-requests/:id/approve` | `PERM` | INVENTORY_ADJ_APPROVE:update | `INVENTORY` | [src/inventory/inventory.controller.ts:165](../src/inventory/inventory.controller.ts:165) |
| `POST` | `/inventory/adjustment-requests/:id/reject` | `PERM` | INVENTORY_ADJ_APPROVE:update | `INVENTORY` | [src/inventory/inventory.controller.ts:178](../src/inventory/inventory.controller.ts:178) |
| `GET` | `/inventory/adjustment-requests/settings` | `PERM` | INVENTORY:view | `INVENTORY` | [src/inventory/inventory.controller.ts:157](../src/inventory/inventory.controller.ts:157) |
| `POST` | `/inventory/convert-btp` | `PERM` | INVENTORY:create | `INVENTORY` | [src/inventory/inventory.controller.ts:229](../src/inventory/inventory.controller.ts:229) |
| `POST` | `/inventory/deliveries/:id/confirm` | `PERM` | INVENTORY:create | `INVENTORY` | [src/inventory/inventory.controller.ts:287](../src/inventory/inventory.controller.ts:287) |
| `GET` | `/inventory/deliveries/completed` | `PERM` | INVENTORY:view | `INVENTORY` | [src/inventory/inventory.controller.ts:281](../src/inventory/inventory.controller.ts:281) |
| `GET` | `/inventory/deliveries/pending` | `PERM` | INVENTORY:view | `INVENTORY` | [src/inventory/inventory.controller.ts:275](../src/inventory/inventory.controller.ts:275) |
| `GET` | `/inventory/goods-issue` | `PERM` | INVENTORY:view | `INVENTORY` | [src/inventory/inventory.controller.ts:367](../src/inventory/inventory.controller.ts:367) |
| `POST` | `/inventory/goods-issue` | `PERM` | INVENTORY:create | `INVENTORY` | [src/inventory/inventory.controller.ts:326](../src/inventory/inventory.controller.ts:326) |
| `DELETE` | `/inventory/goods-issue/:id` | `PERM` | INVENTORY:delete | `INVENTORY` | [src/inventory/inventory.controller.ts:400](../src/inventory/inventory.controller.ts:400) |
| `GET` | `/inventory/goods-issue/:id` | `PERM` | INVENTORY:view | `INVENTORY` | [src/inventory/inventory.controller.ts:382](../src/inventory/inventory.controller.ts:382) |
| `PUT` | `/inventory/goods-issue/:id` | `PERM` | INVENTORY:update | `INVENTORY` | [src/inventory/inventory.controller.ts:333](../src/inventory/inventory.controller.ts:333) |
| `POST` | `/inventory/goods-issue/:id/confirm` | `PERM` | INVENTORY:create | `INVENTORY` | [src/inventory/inventory.controller.ts:388](../src/inventory/inventory.controller.ts:388) |
| `POST` | `/inventory/goods-issue/:id/delivered` | `PERM` | INVENTORY:create | `INVENTORY` | [src/inventory/inventory.controller.ts:394](../src/inventory/inventory.controller.ts:394) |
| `POST` | `/inventory/goods-issue/:id/link-po` | `PERM` | INVENTORY:create | `INVENTORY` | [src/inventory/inventory.controller.ts:361](../src/inventory/inventory.controller.ts:361) |
| `GET` | `/inventory/goods-issue/unlinked/:pfoId` | `PERM` | INVENTORY:view | `INVENTORY` | [src/inventory/inventory.controller.ts:340](../src/inventory/inventory.controller.ts:340) |
| `DELETE` | `/inventory/goods-receipt/:id` | `PERM` | INVENTORY:delete | `INVENTORY` | [src/inventory/inventory.controller.ts:268](../src/inventory/inventory.controller.ts:268) |
| `POST` | `/inventory/goods-receipt/:id/confirm` | `PERM` | INVENTORY:create | `INVENTORY` | [src/inventory/inventory.controller.ts:261](../src/inventory/inventory.controller.ts:261) |
| `POST` | `/inventory/goods-receipt/draft` | `PERM` | INVENTORY:create | `INVENTORY` | [src/inventory/inventory.controller.ts:241](../src/inventory/inventory.controller.ts:241) |
| `GET` | `/inventory/goods-receipt/pending` | `PERM` | INVENTORY:view | `INVENTORY` | [src/inventory/inventory.controller.ts:247](../src/inventory/inventory.controller.ts:247) |
| `GET` | `/inventory/goods-receipt/po/:poId` | `PERM` | INVENTORY:view | PURCHASE:view | `INVENTORY` | [src/inventory/inventory.controller.ts:255](../src/inventory/inventory.controller.ts:255) |
| `GET` | `/inventory/history` | `PERM` | INVENTORY:view | `INVENTORY` | [src/inventory/inventory.controller.ts:57](../src/inventory/inventory.controller.ts:57) |
| `GET` | `/inventory/purchase-returns` | `PERM` | INVENTORY:view | PURCHASE:view | PRODUCTION:view | FINANCE:view | `INVENTORY` | [src/inventory/purchase-returns.controller.ts:73](../src/inventory/purchase-returns.controller.ts:73) |
| `POST` | `/inventory/purchase-returns` | `PERM` | PURCHASE:create | INVENTORY:create | PRODUCTION:create | `INVENTORY` | [src/inventory/purchase-returns.controller.ts:174](../src/inventory/purchase-returns.controller.ts:174) |
| `DELETE` | `/inventory/purchase-returns/:id` | `PERM` | PURCHASE:delete | INVENTORY:delete | PRODUCTION:delete | `INVENTORY` | [src/inventory/purchase-returns.controller.ts:293](../src/inventory/purchase-returns.controller.ts:293) |
| `GET` | `/inventory/purchase-returns/:id` | `PERM` | INVENTORY:view | PURCHASE:view | PRODUCTION:view | FINANCE:view | `INVENTORY` | [src/inventory/purchase-returns.controller.ts:152](../src/inventory/purchase-returns.controller.ts:152) |
| `PUT` | `/inventory/purchase-returns/:id` | `PERM` | PURCHASE:update | INVENTORY:update | PRODUCTION:update | `INVENTORY` | [src/inventory/purchase-returns.controller.ts:192](../src/inventory/purchase-returns.controller.ts:192) |
| `POST` | `/inventory/purchase-returns/:id/cancel` | `PERM` | PURCHASE:update | INVENTORY:delete | PRODUCTION:update | `INVENTORY` | [src/inventory/purchase-returns.controller.ts:274](../src/inventory/purchase-returns.controller.ts:274) |
| `POST` | `/inventory/purchase-returns/:id/confirm-stock` | `PERM` | INVENTORY:create | `INVENTORY` | [src/inventory/purchase-returns.controller.ts:226](../src/inventory/purchase-returns.controller.ts:226) |
| `POST` | `/inventory/purchase-returns/:id/convert-to-debt-offset` | `PERM` | FINANCE:create | FINANCE:update | `INVENTORY` | [src/inventory/purchase-returns.controller.ts:263](../src/inventory/purchase-returns.controller.ts:263) |
| `POST` | `/inventory/purchase-returns/:id/settle` | `PERM` | FINANCE:create | FINANCE:update | `INVENTORY` | [src/inventory/purchase-returns.controller.ts:244](../src/inventory/purchase-returns.controller.ts:244) |
| `GET` | `/inventory/purchase-returns/:id/settlement-summary` | `PERM` | FINANCE:view | PURCHASE:view | INVENTORY:view | `INVENTORY` | [src/inventory/purchase-returns.controller.ts:137](../src/inventory/purchase-returns.controller.ts:137) |
| `POST` | `/inventory/purchase-returns/:id/submit` | `PERM` | PURCHASE:update | INVENTORY:create | PRODUCTION:update | `INVENTORY` | [src/inventory/purchase-returns.controller.ts:211](../src/inventory/purchase-returns.controller.ts:211) |
| `GET` | `/inventory/purchase-returns/returnable/goods-issue/:issueId` | `PERM` | INVENTORY:view | PRODUCTION:view | PURCHASE:view | FINANCE:view | `INVENTORY` | [src/inventory/purchase-returns.controller.ts:120](../src/inventory/purchase-returns.controller.ts:120) |
| `GET` | `/inventory/purchase-returns/returnable/po/:poId` | `PERM` | INVENTORY:view | PURCHASE:view | FINANCE:view | `INVENTORY` | [src/inventory/purchase-returns.controller.ts:109](../src/inventory/purchase-returns.controller.ts:109) |
| `POST` | `/inventory/reset` | `PERM` | INVENTORY:delete | `INVENTORY` | [src/inventory/inventory.controller.ts:191](../src/inventory/inventory.controller.ts:191) |
| `GET` | `/inventory/sales-returns` | `PERM` | INVENTORY:view | `INVENTORY` | [src/inventory/inventory.controller.ts:431](../src/inventory/inventory.controller.ts:431) |
| `POST` | `/inventory/sales-returns/:id/receive` | `PERM` | INVENTORY:update | `INVENTORY` | [src/inventory/inventory.controller.ts:458](../src/inventory/inventory.controller.ts:458) |
| `GET` | `/inventory/samples/stocks` | `PERM` | INVENTORY:view | `INVENTORY` | [src/inventory/samples/inventory-samples.controller.ts:97](../src/inventory/samples/inventory-samples.controller.ts:97) |
| `GET` | `/inventory/samples/transactions` | `PERM` | INVENTORY:view | `INVENTORY` | [src/inventory/samples/inventory-samples.controller.ts:26](../src/inventory/samples/inventory-samples.controller.ts:26) |
| `POST` | `/inventory/samples/transactions` | `PERM` | INVENTORY:create | `INVENTORY` | [src/inventory/samples/inventory-samples.controller.ts:44](../src/inventory/samples/inventory-samples.controller.ts:44) |
| `DELETE` | `/inventory/samples/transactions/:id` | `PERM` | INVENTORY:delete | `INVENTORY` | [src/inventory/samples/inventory-samples.controller.ts:91](../src/inventory/samples/inventory-samples.controller.ts:91) |
| `GET` | `/inventory/samples/transactions/:id` | `PERM` | INVENTORY:view | `INVENTORY` | [src/inventory/samples/inventory-samples.controller.ts:79](../src/inventory/samples/inventory-samples.controller.ts:79) |
| `PUT` | `/inventory/samples/transactions/:id` | `PERM` | INVENTORY:update | `INVENTORY` | [src/inventory/samples/inventory-samples.controller.ts:62](../src/inventory/samples/inventory-samples.controller.ts:62) |
| `POST` | `/inventory/samples/transactions/:id/confirm` | `PERM` | INVENTORY:create | `INVENTORY` | [src/inventory/samples/inventory-samples.controller.ts:85](../src/inventory/samples/inventory-samples.controller.ts:85) |
| `GET` | `/inventory/shipping-carriers` | `PERM` | INVENTORY:view | `INVENTORY` | [src/inventory/inventory.controller.ts:298](../src/inventory/inventory.controller.ts:298) |
| `POST` | `/inventory/shipping-carriers` | `PERM` | INVENTORY:create | `INVENTORY` | [src/inventory/inventory.controller.ts:304](../src/inventory/inventory.controller.ts:304) |
| `DELETE` | `/inventory/shipping-carriers/:id` | `PERM` | INVENTORY:delete | `INVENTORY` | [src/inventory/inventory.controller.ts:316](../src/inventory/inventory.controller.ts:316) |
| `PUT` | `/inventory/shipping-carriers/:id` | `PERM` | INVENTORY:update | `INVENTORY` | [src/inventory/inventory.controller.ts:310](../src/inventory/inventory.controller.ts:310) |
| `GET` | `/inventory/stocks` | `PERM` | INVENTORY:view | `INVENTORY` | [src/inventory/inventory.controller.ts:63](../src/inventory/inventory.controller.ts:63) |
| `GET` | `/inventory/supplier-stocks/:supplierId` | `PERM` | INVENTORY:view | `INVENTORY` | [src/inventory/inventory.controller.ts:417](../src/inventory/inventory.controller.ts:417) |
| `GET` | `/inventory/supplier-stocks/all` | `PERM` | INVENTORY:view | `INVENTORY` | [src/inventory/inventory.controller.ts:411](../src/inventory/inventory.controller.ts:411) |
| `POST` | `/inventory/transfer` | `PERM` | INVENTORY:create | `INVENTORY` | [src/inventory/inventory.controller.ts:199](../src/inventory/inventory.controller.ts:199) |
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
| `GET` | `/lookups/cash-accounts` | `AUTH` | AUTH | `CORE` | [src/lookups/lookups.controller.ts:97](../src/lookups/lookups.controller.ts:97) |
| `GET` | `/lookups/categories` | `AUTH` | AUTH | `CORE` | [src/lookups/lookups.controller.ts:66](../src/lookups/lookups.controller.ts:66) |
| `GET` | `/lookups/customers` | `AUTH` | AUTH | `CORE` | [src/lookups/lookups.controller.ts:32](../src/lookups/lookups.controller.ts:32) |
| `GET` | `/lookups/employees` | `AUTH` | AUTH | `CORE` | [src/lookups/lookups.controller.ts:61](../src/lookups/lookups.controller.ts:61) |
| `GET` | `/lookups/materials` | `AUTH` | AUTH | `CORE` | [src/lookups/lookups.controller.ts:71](../src/lookups/lookups.controller.ts:71) |
| `GET` | `/lookups/pfos` | `AUTH` | AUTH | `CORE` | [src/lookups/lookups.controller.ts:122](../src/lookups/lookups.controller.ts:122) |
| `GET` | `/lookups/processes` | `AUTH` | AUTH | `CORE` | [src/lookups/lookups.controller.ts:117](../src/lookups/lookups.controller.ts:117) |
| `GET` | `/lookups/products` | `AUTH` | AUTH | `CORE` | [src/lookups/lookups.controller.ts:19](../src/lookups/lookups.controller.ts:19) |
| `GET` | `/lookups/project-tasks` | `AUTH` | AUTH | `CORE` | [src/lookups/lookups.controller.ts:81](../src/lookups/lookups.controller.ts:81) |
| `GET` | `/lookups/projects` | `AUTH` | AUTH | `CORE` | [src/lookups/lookups.controller.ts:76](../src/lookups/lookups.controller.ts:76) |
| `GET` | `/lookups/purchase-orders` | `AUTH` | AUTH | `CORE` | [src/lookups/lookups.controller.ts:112](../src/lookups/lookups.controller.ts:112) |
| `GET` | `/lookups/sales-orders` | `AUTH` | AUTH | `CORE` | [src/lookups/lookups.controller.ts:102](../src/lookups/lookups.controller.ts:102) |
| `GET` | `/lookups/suppliers` | `AUTH` | AUTH | `CORE` | [src/lookups/lookups.controller.ts:37](../src/lookups/lookups.controller.ts:37) |
| `GET` | `/lookups/user-groups` | `AUTH` | AUTH | `CORE` | [src/lookups/lookups.controller.ts:107](../src/lookups/lookups.controller.ts:107) |
| `GET` | `/lookups/users` | `AUTH` | AUTH | `CORE` | [src/lookups/lookups.controller.ts:14](../src/lookups/lookups.controller.ts:14) |
| `GET` | `/lookups/warehouses` | `AUTH` | AUTH | `CORE` | [src/lookups/lookups.controller.ts:46](../src/lookups/lookups.controller.ts:46) |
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
| `GET` | `/planning/:id/booking-items` | `PERM` | PRODUCTION:view | `PRODUCTION` | [src/planning/planning.controller.ts:215](../src/planning/planning.controller.ts:215) |
| `POST` | `/planning/:id/confirm-bookings` | `PERM` | PRODUCTION:update | `PRODUCTION` | [src/planning/planning.controller.ts:217](../src/planning/planning.controller.ts:217) |
| `GET` | `/planning/booking-stats` | `PERM` | PRODUCTION:view | `PRODUCTION` | [src/planning/planning.controller.ts:42](../src/planning/planning.controller.ts:42) |
| `GET` | `/planning/bookings` | `PERM` | PRODUCTION:view | `PRODUCTION` | [src/planning/planning.controller.ts:44](../src/planning/planning.controller.ts:44) |
| `POST` | `/planning/bookings/:itemId/revert` | `PERM` | PRODUCTION:update | `PRODUCTION` | [src/planning/planning.controller.ts:219](../src/planning/planning.controller.ts:219) |
| `GET` | `/planning/bookings/:sku` | `PERM` | PRODUCTION:view | `PRODUCTION` | [src/planning/planning.controller.ts:46](../src/planning/planning.controller.ts:46) |
| `GET` | `/planning/demand/gc` | `PERM` | PRODUCTION:view | `PRODUCTION` | [src/planning/planning.controller.ts:60](../src/planning/planning.controller.ts:60) |
| `GET` | `/planning/demand/npl` | `PERM` | PRODUCTION:view | `PRODUCTION` | [src/planning/planning.controller.ts:54](../src/planning/planning.controller.ts:54) |
| `GET` | `/planning/gantt` | `PERM` | PRODUCTION:view | `PRODUCTION` | [src/planning/planning.controller.ts:48](../src/planning/planning.controller.ts:48) |
| `DELETE` | `/planning/pfo/:id` | `PERM` | PRODUCTION:delete | `PRODUCTION` | [src/planning/planning.controller.ts:110](../src/planning/planning.controller.ts:110) |
| `GET` | `/planning/pfo/:id` | `PERM` | PRODUCTION:view | PURCHASE:view | `PRODUCTION` | [src/planning/planning.controller.ts:104](../src/planning/planning.controller.ts:104) |
| `POST` | `/planning/pfo/:id/assign-vendor` | `PERM` | PRODUCTION:create | `PRODUCTION` | [src/planning/planning.controller.ts:164](../src/planning/planning.controller.ts:164) |
| `POST` | `/planning/pfo/:id/calculate-bom` | `PERM` | PRODUCTION:update | `PRODUCTION` | [src/planning/planning.controller.ts:141](../src/planning/planning.controller.ts:141) |
| `PUT` | `/planning/pfo/:id/custom-quantities` | `PERM` | PRODUCTION:update | `PRODUCTION` | [src/planning/planning.controller.ts:128](../src/planning/planning.controller.ts:128) |
| `POST` | `/planning/pfo/:id/generate-pos` | `PERM` | PRODUCTION:create | `PRODUCTION` | [src/planning/planning.controller.ts:177](../src/planning/planning.controller.ts:177) |
| `POST` | `/planning/pfo/:id/milestone` | `PERM` | PRODUCTION:create | `PRODUCTION` | [src/planning/planning.controller.ts:196](../src/planning/planning.controller.ts:196) |
| `GET` | `/planning/pfo/:id/pos` | `PERM` | PRODUCTION:view | `PRODUCTION` | [src/planning/planning.controller.ts:183](../src/planning/planning.controller.ts:183) |
| `GET` | `/planning/pfo/:id/preview-btp` | `PERM` | PRODUCTION:view | `PRODUCTION` | [src/planning/planning.controller.ts:135](../src/planning/planning.controller.ts:135) |
| `POST` | `/planning/pfo/:id/process-routing` | `PERM` | PRODUCTION:create | `PRODUCTION` | [src/planning/planning.controller.ts:170](../src/planning/planning.controller.ts:170) |
| `GET` | `/planning/pfo/:id/pxks` | `PERM` | PRODUCTION:view | `PRODUCTION` | [src/planning/planning.controller.ts:189](../src/planning/planning.controller.ts:189) |
| `GET` | `/planning/pfo/:id/qc` | `PERM` | PRODUCTION:view | `PRODUCTION` | [src/planning/planning.controller.ts:202](../src/planning/planning.controller.ts:202) |
| `POST` | `/planning/pfo/:id/qc` | `PERM` | PRODUCTION:create | `PRODUCTION` | [src/planning/planning.controller.ts:208](../src/planning/planning.controller.ts:208) |
| `PUT` | `/planning/pfo/:id/quantity` | `PERM` | PRODUCTION:update | `PRODUCTION` | [src/planning/planning.controller.ts:122](../src/planning/planning.controller.ts:122) |
| `POST` | `/planning/pfo/:id/request-material` | `PERM` | PRODUCTION:create | `PRODUCTION` | [src/planning/planning.controller.ts:157](../src/planning/planning.controller.ts:157) |
| `POST` | `/planning/pfo/:id/save-requirements` | `PERM` | PRODUCTION:create | `PRODUCTION` | [src/planning/planning.controller.ts:151](../src/planning/planning.controller.ts:151) |
| `PUT` | `/planning/pfo/:id/status` | `PERM` | PRODUCTION:update | `PRODUCTION` | [src/planning/planning.controller.ts:116](../src/planning/planning.controller.ts:116) |
| `POST` | `/planning/pfo/generate` | `PERM` | PRODUCTION:create | `PRODUCTION` | [src/planning/planning.controller.ts:72](../src/planning/planning.controller.ts:72) |
| `POST` | `/planning/pfo/material-issue/:reqId` | `PERM` | PRODUCTION:create | `PRODUCTION` | [src/planning/planning.controller.ts:83](../src/planning/planning.controller.ts:83) |
| `GET` | `/planning/pfo/suggestions` | `PERM` | PRODUCTION:view | `PRODUCTION` | [src/planning/planning.controller.ts:66](../src/planning/planning.controller.ts:66) |
| `GET` | `/planning/suggestion` | `PERM` | PRODUCTION:view | `PRODUCTION` | [src/planning/planning.controller.ts:40](../src/planning/planning.controller.ts:40) |
| `POST` | `/planning/sync-booking-stock` | `PERM` | PRODUCTION:create | `PRODUCTION` | [src/planning/planning.controller.ts:50](../src/planning/planning.controller.ts:50) |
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
| `POST` | `/public/portal/custom-order/:slug` | `PUBLIC` | - | `SALES` | [src/public/portal.controller.ts:894](../src/public/portal.controller.ts:894) |
| `GET` | `/public/portal/dashboard/:slug` | `PUBLIC` | - | `SALES` | [src/public/portal.controller.ts:350](../src/public/portal.controller.ts:350) |
| `GET` | `/public/portal/product-stats/:slug` | `PUBLIC` | - | `SALES` | [src/public/portal.controller.ts:827](../src/public/portal.controller.ts:827) |
| `GET` | `/public/portal/promotion/:slug/:id` | `PUBLIC` | - | `SALES` | [src/public/portal.controller.ts:620](../src/public/portal.controller.ts:620) |
| `POST` | `/public/portal/promotion/:slug/:id/order` | `PUBLIC` | - | `SALES` | [src/public/portal.controller.ts:649](../src/public/portal.controller.ts:649) |
| `GET` | `/public/portal/quote/:uuid` | `PUBLIC` | - | `SALES` | [src/public/public.controller.ts:246](../src/public/public.controller.ts:246) |
| `POST` | `/public/portal/quote/:uuid/action` | `PUBLIC` | - | `SALES` | [src/public/public.controller.ts:479](../src/public/public.controller.ts:479) |
| `POST` | `/public/portal/quote/:uuid/comment` | `PUBLIC` | - | `SALES` | [src/public/public.controller.ts:545](../src/public/public.controller.ts:545) |
| `DELETE` | `/public/portal/quote/:uuid/comment/:commentId` | `PUBLIC` | - | `SALES` | [src/public/public.controller.ts:621](../src/public/public.controller.ts:621) |
| `POST` | `/public/portal/reorder/:slug` | `PUBLIC` | - | `SALES` | [src/public/portal.controller.ts:461](../src/public/portal.controller.ts:461) |
| `POST` | `/public/portal/request-otp` | `PUBLIC` | - | `SALES` | [src/public/portal.controller.ts:118](../src/public/portal.controller.ts:118) |
| `GET` | `/public/portal/validate-token` | `PUBLIC` | - | `SALES` | [src/public/portal.controller.ts:599](../src/public/portal.controller.ts:599) |
| `POST` | `/public/portal/verify-otp` | `PUBLIC` | - | `SALES` | [src/public/portal.controller.ts:232](../src/public/portal.controller.ts:232) |
| `GET` | `/public/proxy-image` | `AUTH` | AUTH | `core` | [src/public/public.controller.ts:631](../src/public/public.controller.ts:631) |
| `POST` | `/public/recruitment/apply` | `PUBLIC` | - | `HR` | [src/public/public.controller.ts:130](../src/public/public.controller.ts:130) |
| `GET` | `/public/recruitment/jobs` | `PUBLIC` | - | `HR` | [src/public/public.controller.ts:110](../src/public/public.controller.ts:110) |
| `GET` | `/public/recruitment/jobs/:slug` | `PUBLIC` | - | `HR` | [src/public/public.controller.ts:119](../src/public/public.controller.ts:119) |
| `GET` | `/public/recruitment/portal/:token` | `PUBLIC` | - | `HR` | [src/public/public.controller.ts:177](../src/public/public.controller.ts:177) |
| `POST` | `/public/recruitment/portal/:token/submit-assessment` | `PUBLIC` | - | `HR` | [src/public/public.controller.ts:220](../src/public/public.controller.ts:220) |
| `GET` | `/purchasing` | `PERM` | PURCHASE:view | `INVENTORY` | [src/purchasing/purchasing.controller.ts:41](../src/purchasing/purchasing.controller.ts:41) |
| `POST` | `/purchasing` | `PERM` | PURCHASE:create | `INVENTORY` | [src/purchasing/purchasing.controller.ts:37](../src/purchasing/purchasing.controller.ts:37) |
| `DELETE` | `/purchasing/:id` | `PERM` | PURCHASE:delete | `INVENTORY` | [src/purchasing/purchasing.controller.ts:130](../src/purchasing/purchasing.controller.ts:130) |
| `GET` | `/purchasing/:id` | `PERM` | PURCHASE:view | `INVENTORY` | [src/purchasing/purchasing.controller.ts:72](../src/purchasing/purchasing.controller.ts:72) |
| `PUT` | `/purchasing/:id` | `PERM` | PURCHASE:update | `INVENTORY` | [src/purchasing/purchasing.controller.ts:94](../src/purchasing/purchasing.controller.ts:94) |
| `POST` | `/purchasing/:id/close-short` | `PERM` | PURCHASE:update | `INVENTORY` | [src/purchasing/purchasing.controller.ts:106](../src/purchasing/purchasing.controller.ts:106) |
| `POST` | `/purchasing/:id/goods-receipt-draft` | `PERM` | PURCHASE:update | `INVENTORY` | [src/purchasing/purchasing.controller.ts:151](../src/purchasing/purchasing.controller.ts:151) |
| `GET` | `/purchasing/:id/outsourcing-materials` | `PERM` | PURCHASE:view | `INVENTORY` | [src/purchasing/purchasing.controller.ts:138](../src/purchasing/purchasing.controller.ts:138) |
| `GET` | `/purchasing/:id/payment-history` | `PERM` | FINANCE:view | `INVENTORY` | [src/purchasing/purchasing.controller.ts:78](../src/purchasing/purchasing.controller.ts:78) |
| `GET` | `/purchasing/:id/payment-summary` | `PERM` | PURCHASE:view | FINANCE:view | `INVENTORY` | [src/purchasing/purchasing.controller.ts:89](../src/purchasing/purchasing.controller.ts:89) |
| `POST` | `/purchasing/:id/receive` | `PERM` | PURCHASE:create | `INVENTORY` | [src/purchasing/purchasing.controller.ts:145](../src/purchasing/purchasing.controller.ts:145) |
| `GET` | `/purchasing/:id/reversal-balance` | `PERM` | PURCHASE:view | `INVENTORY` | [src/purchasing/purchasing.controller.ts:83](../src/purchasing/purchasing.controller.ts:83) |
| `POST` | `/purchasing/:id/revert-to-draft` | `PERM` | DOC_STATUS_REVERT:update | `INVENTORY` | [src/purchasing/purchasing.controller.ts:114](../src/purchasing/purchasing.controller.ts:114) |
| `POST` | `/purchasing/:id/status` | `PERM` | PURCHASE:update | `INVENTORY` | [src/purchasing/purchasing.controller.ts:98](../src/purchasing/purchasing.controller.ts:98) |
| `GET` | `/purchasing/available-for-pooling` | `PERM` | PURCHASE:view | `INVENTORY` | [src/purchasing/purchasing.controller.ts:60](../src/purchasing/purchasing.controller.ts:60) |
| `POST` | `/purchasing/batch-delete` | `PERM` | PURCHASE:delete | `INVENTORY` | [src/purchasing/purchasing.controller.ts:123](../src/purchasing/purchasing.controller.ts:123) |
| `POST` | `/purchasing/create-pooled` | `PERM` | PURCHASE:create | `INVENTORY` | [src/purchasing/purchasing.controller.ts:64](../src/purchasing/purchasing.controller.ts:64) |
| `GET` | `/purchasing/pooled/:id/aggregate` | `PERM` | PURCHASE:view | `INVENTORY` | [src/purchasing/purchasing.controller.ts:66](../src/purchasing/purchasing.controller.ts:66) |
| `DELETE` | `/purchasing/pooled/all` | `PERM` | PURCHASE:delete | `INVENTORY` | [src/purchasing/purchasing.controller.ts:62](../src/purchasing/purchasing.controller.ts:62) |
| `GET` | `/purchasing/portal/:uuid` | `PUBLIC` | - | `INVENTORY` | [src/purchasing/purchasing.controller.ts:160](../src/purchasing/purchasing.controller.ts:160) |
| `POST` | `/purchasing/portal/:uuid/action` | `PUBLIC` | - | `INVENTORY` | [src/purchasing/purchasing.controller.ts:167](../src/purchasing/purchasing.controller.ts:167) |
| `GET` | `/purchasing/requirements` | `PERM` | PURCHASE:view | `INVENTORY` | [src/purchasing/purchasing.controller.ts:55](../src/purchasing/purchasing.controller.ts:55) |
| `GET` | `/purchasing/supplier-portal/:uuid` | `PUBLIC` | - | `INVENTORY` | [src/purchasing/purchasing.controller.ts:175](../src/purchasing/purchasing.controller.ts:175) |
| `GET` | `/purchasing/supplier-portal/:uuid/outsourcing-materials/:poId` | `PUBLIC` | - | `INVENTORY` | [src/purchasing/purchasing.controller.ts:182](../src/purchasing/purchasing.controller.ts:182) |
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
| `GET` | `/rbac/mode` | `PERM` | SYSTEM:view | `CORE` | [src/auth/rbac.controller.ts:28](../src/auth/rbac.controller.ts:28) |
| `PUT` | `/rbac/mode` | `PERM` | SYSTEM:update | `CORE` | [src/auth/rbac.controller.ts:35](../src/auth/rbac.controller.ts:35) |
| `GET` | `/rbac/readiness` | `PERM` | SYSTEM:view | `CORE` | [src/auth/rbac.controller.ts:43](../src/auth/rbac.controller.ts:43) |
| `GET` | `/rbac/report` | `PERM` | SYSTEM:update | `CORE` | [src/auth/rbac.controller.ts:51](../src/auth/rbac.controller.ts:51) |
| `GET` | `/rbac/unclassified` | `PERM` | SYSTEM:view | `CORE` | [src/auth/rbac.controller.ts:63](../src/auth/rbac.controller.ts:63) |
| `GET` | `/sales` | `PERM` | SALES:view | `SALES` | [src/sales/sales.controller.ts:372](../src/sales/sales.controller.ts:372) |
| `POST` | `/sales` | `PERM` | SALES:create | `SALES` | [src/sales/sales.controller.ts:367](../src/sales/sales.controller.ts:367) |
| `GET` | `/sales/:code/payment-history` | `PERM` | FINANCE:view | `SALES` | [src/sales/sales.controller.ts:255](../src/sales/sales.controller.ts:255) |
| `GET` | `/sales/:code/payment-summary` | `PERM` | SALES:view | FINANCE:view | `SALES` | [src/sales/sales.controller.ts:261](../src/sales/sales.controller.ts:261) |
| `GET` | `/sales/:code/payments` | `PERM` | FINANCE:view | `SALES` | [src/sales/sales.controller.ts:249](../src/sales/sales.controller.ts:249) |
| `DELETE` | `/sales/:id` | `PERM` | SALES:delete | `SALES` | [src/sales/sales.controller.ts:520](../src/sales/sales.controller.ts:520) |
| `PUT` | `/sales/:id` | `PERM` | SALES:update | `SALES` | [src/sales/sales.controller.ts:395](../src/sales/sales.controller.ts:395) |
| `GET` | `/sales/:id/activities` | `PERM` | SALES:view | `SALES` | [src/sales/sales.controller.ts:205](../src/sales/sales.controller.ts:205) |
| `POST` | `/sales/:id/approve-samples` | `PERM` | SALES:update | `SALES` | [src/sales/sales.controller.ts:437](../src/sales/sales.controller.ts:437) |
| `PUT` | `/sales/:id/bod-follow-up` | `PERM` | SALES:update | `SALES` | [src/sales/sales.controller.ts:418](../src/sales/sales.controller.ts:418) |
| `POST` | `/sales/:id/book-items` | `PERM` | SALES:create | `SALES` | [src/sales/sales.controller.ts:529](../src/sales/sales.controller.ts:529) |
| `POST` | `/sales/:id/cancel` | `PERM` | SALES:update | `SALES` | [src/sales/sales.controller.ts:481](../src/sales/sales.controller.ts:481) |
| `GET` | `/sales/:id/checklist` | `PERM` | SALES:view | `SALES` | [src/sales/sales.controller.ts:541](../src/sales/sales.controller.ts:541) |
| `DELETE` | `/sales/:id/checklist/:itemId` | `PERM` | SALES:delete | `SALES` | [src/sales/sales.controller.ts:585](../src/sales/sales.controller.ts:585) |
| `PUT` | `/sales/:id/checklist/:itemId/note` | `PERM` | SALES:update | `SALES` | [src/sales/sales.controller.ts:574](../src/sales/sales.controller.ts:574) |
| `POST` | `/sales/:id/checklist/add` | `PERM` | SALES:update | `SALES` | [src/sales/sales.controller.ts:566](../src/sales/sales.controller.ts:566) |
| `POST` | `/sales/:id/checklist/init` | `PERM` | SALES:update | `SALES` | [src/sales/sales.controller.ts:546](../src/sales/sales.controller.ts:546) |
| `POST` | `/sales/:id/checklist/sync` | `PERM` | SALES:update | `SALES` | [src/sales/sales.controller.ts:592](../src/sales/sales.controller.ts:592) |
| `POST` | `/sales/:id/checklist/toggle/:itemId` | `PERM` | SALES:update | `SALES` | [src/sales/sales.controller.ts:554](../src/sales/sales.controller.ts:554) |
| `POST` | `/sales/:id/comment` | `PERM` | SALES:create | `SALES` | [src/sales/sales.controller.ts:176](../src/sales/sales.controller.ts:176) |
| `GET` | `/sales/:id/comments` | `PERM` | SALES:view | `SALES` | [src/sales/sales.controller.ts:171](../src/sales/sales.controller.ts:171) |
| `POST` | `/sales/:id/complete` | `PERM` | SALES:update | `SALES` | [src/sales/sales.controller.ts:474](../src/sales/sales.controller.ts:474) |
| `POST` | `/sales/:id/confirm` | `PERM` | SALES:update | `SALES` | [src/sales/sales.controller.ts:403](../src/sales/sales.controller.ts:403) |
| `PUT` | `/sales/:id/contract` | `PERM` | SALES:update | `SALES` | [src/sales/sales.controller.ts:488](../src/sales/sales.controller.ts:488) |
| `POST` | `/sales/:id/convert` | `PERM` | SALES:create | `SALES` | [src/sales/sales.controller.ts:412](../src/sales/sales.controller.ts:412) |
| `GET` | `/sales/:id/deliveries` | `PERM` | SALES:view | `SALES` | [src/sales/sales.controller.ts:212](../src/sales/sales.controller.ts:212) |
| `POST` | `/sales/:id/delivery` | `PERM` | SALES:create | `SALES` | [src/sales/sales.controller.ts:217](../src/sales/sales.controller.ts:217) |
| `GET` | `/sales/:id/easyinvoice-pdf` | `PERM` | SALES:view | FINANCE:view | `SALES` | [src/sales/sales.controller.ts:316](../src/sales/sales.controller.ts:316) |
| `POST` | `/sales/:id/issue-vat-invoice` | `PERM` | SALES:update | FINANCE:update | `SALES` | [src/sales/sales.controller.ts:268](../src/sales/sales.controller.ts:268) |
| `POST` | `/sales/:id/mark-deposited` | `PERM` | SALES:update | `SALES` | [src/sales/sales.controller.ts:443](../src/sales/sales.controller.ts:443) |
| `POST` | `/sales/:id/post-create/retry` | `PERM` | SALES:update | `SALES` | [src/sales/sales.controller.ts:84](../src/sales/sales.controller.ts:84) |
| `POST` | `/sales/:id/production-sample-approval` | `PERM` | SALES:update | `SALES` | [src/sales/sales.controller.ts:450](../src/sales/sales.controller.ts:450) |
| `POST` | `/sales/:id/revert-deposit` | `PERM` | DOC_STATUS_REVERT:update | `SALES` | [src/sales/sales.controller.ts:465](../src/sales/sales.controller.ts:465) |
| `POST` | `/sales/:id/revision` | `PERM` | SALES:create | `SALES` | [src/sales/sales.controller.ts:500](../src/sales/sales.controller.ts:500) |
| `GET` | `/sales/:id/revisions` | `PERM` | SALES:view | `SALES` | [src/sales/sales.controller.ts:507](../src/sales/sales.controller.ts:507) |
| `POST` | `/sales/:id/start-production` | `PERM` | SALES:update | `SALES` | [src/sales/sales.controller.ts:458](../src/sales/sales.controller.ts:458) |
| `POST` | `/sales/:id/vat-invoice-email` | `PERM` | SALES:update | FINANCE:update | `SALES` | [src/sales/sales.controller.ts:300](../src/sales/sales.controller.ts:300) |
| `GET` | `/sales/:id/vat-invoice-preview` | `PERM` | SALES:view | `SALES` | [src/sales/sales.controller.ts:292](../src/sales/sales.controller.ts:292) |
| `GET` | `/sales/:id/vat-invoice-status` | `PERM` | SALES:view | `SALES` | [src/sales/sales.controller.ts:276](../src/sales/sales.controller.ts:276) |
| `POST` | `/sales/:id/vat-invoice-status/sync` | `PERM` | SALES:update | FINANCE:update | `SALES` | [src/sales/sales.controller.ts:284](../src/sales/sales.controller.ts:284) |
| `DELETE` | `/sales/:id/vat-invoice/:ikey` | `PERM` | SALES:delete | FINANCE:delete | `SALES` | [src/sales/sales.controller.ts:308](../src/sales/sales.controller.ts:308) |
| `GET` | `/sales/:idOrCode` | `PERM` | SALES:view | `SALES` | [src/sales/sales.controller.ts:386](../src/sales/sales.controller.ts:386) |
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
| `GET` | `/sales/analytics` | `PERM` | SALES:view | `SALES` | [src/sales/sales.controller.ts:94](../src/sales/sales.controller.ts:94) |
| `POST` | `/sales/analytics/push-reminder` | `PERM` | SALES:update | `SALES` | [src/sales/sales.controller.ts:110](../src/sales/sales.controller.ts:110) |
| `DELETE` | `/sales/comment/:id` | `PERM` | SALES:delete | `SALES` | [src/sales/sales.controller.ts:198](../src/sales/sales.controller.ts:198) |
| `PUT` | `/sales/comment/:id` | `PERM` | SALES:update | `SALES` | [src/sales/sales.controller.ts:183](../src/sales/sales.controller.ts:183) |
| `POST` | `/sales/comment/:id/toggle` | `PERM` | SALES:update | `SALES` | [src/sales/sales.controller.ts:190](../src/sales/sales.controller.ts:190) |
| `DELETE` | `/sales/delivery/:deliveryId` | `PERM` | SALES:delete | `SALES` | [src/sales/sales.controller.ts:512](../src/sales/sales.controller.ts:512) |
| `PUT` | `/sales/delivery/:deliveryId` | `PERM` | SALES:update | `SALES` | [src/sales/sales.controller.ts:222](../src/sales/sales.controller.ts:222) |
| `POST` | `/sales/delivery/:deliveryId/approve` | `PERM` | SALES:update | `SALES` | [src/sales/sales.controller.ts:227](../src/sales/sales.controller.ts:227) |
| `POST` | `/sales/delivery/:deliveryId/email` | `PERM` | SALES:update | `SALES` | [src/sales/sales.controller.ts:241](../src/sales/sales.controller.ts:241) |
| `GET` | `/sales/delivery/:deliveryId/email/preview` | `PERM` | SALES:update | `SALES` | [src/sales/sales.controller.ts:233](../src/sales/sales.controller.ts:233) |
| `GET` | `/sales/portal/:uuid` | `PERM` | SALES:view | `SALES` | [src/sales/sales.controller.ts:350](../src/sales/sales.controller.ts:350) |
| `POST` | `/sales/portal/:uuid/action` | `PERM` | SALES:update | `SALES` | [src/sales/sales.controller.ts:354](../src/sales/sales.controller.ts:354) |
| `GET` | `/sales/pos-returns/pending` | `PERM` | POS_RETURN:create | `SALES` | [src/sales/sales-return.controller.ts:66](../src/sales/sales-return.controller.ts:66) |
| `POST` | `/sales/pos/checkout` | `PERM` | SALES:create | `SALES` | [src/sales/sales.controller.ts:39](../src/sales/sales.controller.ts:39) |
| `POST` | `/sales/pos/returns` | `PERM` | POS_RETURN:create | `SALES` | [src/sales/sales-return.controller.ts:80](../src/sales/sales-return.controller.ts:80) |
| `GET` | `/sales/pos/returns/lookup` | `PERM` | POS_RETURN:create | `SALES` | [src/sales/sales-return.controller.ts:59](../src/sales/sales-return.controller.ts:59) |
| `POST` | `/sales/pos/returns/preview` | `PERM` | POS_RETURN:create | `SALES` | [src/sales/sales-return.controller.ts:73](../src/sales/sales-return.controller.ts:73) |
| `GET` | `/sales/pos/shifts` | `PERM` | POS_SHIFT:view | `SALES` | [src/sales/pos-shifts/pos-shifts.controller.ts:45](../src/sales/pos-shifts/pos-shifts.controller.ts:45) |
| `POST` | `/sales/pos/shifts/:id/cash-movements` | `PERM` | POS_SHIFT:create | `SALES` | [src/sales/pos-shifts/pos-shifts.controller.ts:59](../src/sales/pos-shifts/pos-shifts.controller.ts:59) |
| `POST` | `/sales/pos/shifts/:id/close` | `PERM` | POS_SHIFT:update | `SALES` | [src/sales/pos-shifts/pos-shifts.controller.ts:70](../src/sales/pos-shifts/pos-shifts.controller.ts:70) |
| `GET` | `/sales/pos/shifts/:id/summary` | `PERM` | POS_SHIFT:view | `SALES` | [src/sales/pos-shifts/pos-shifts.controller.ts:52](../src/sales/pos-shifts/pos-shifts.controller.ts:52) |
| `GET` | `/sales/pos/shifts/current` | `PERM` | POS_SHIFT:view | `SALES` | [src/sales/pos-shifts/pos-shifts.controller.ts:31](../src/sales/pos-shifts/pos-shifts.controller.ts:31) |
| `POST` | `/sales/pos/shifts/open` | `PERM` | POS_SHIFT:create | `SALES` | [src/sales/pos-shifts/pos-shifts.controller.ts:38](../src/sales/pos-shifts/pos-shifts.controller.ts:38) |
| `GET` | `/sales/post-create/attention` | `PERM` | SALES:view | `SALES` | [src/sales/sales.controller.ts:77](../src/sales/sales.controller.ts:77) |
| `GET` | `/sales/price-lists` | `PERM` | SALES:view | `SALES` | [src/sales/sales.controller.ts:52](../src/sales/sales.controller.ts:52) |
| `POST` | `/sales/price-lists` | `PERM` | SALES:create | `SALES` | [src/sales/sales.controller.ts:47](../src/sales/sales.controller.ts:47) |
| `GET` | `/sales/price-lists/:id/rules` | `PERM` | SALES:view | `SALES` | [src/sales/sales.controller.ts:62](../src/sales/sales.controller.ts:62) |
| `POST` | `/sales/price-lists/:id/rules` | `PERM` | SALES:create | `SALES` | [src/sales/sales.controller.ts:57](../src/sales/sales.controller.ts:57) |
| `GET` | `/sales/promotions` | `PERM` | SALES:view | `SALES` | [src/sales/sales.controller.ts:133](../src/sales/sales.controller.ts:133) |
| `POST` | `/sales/promotions` | `PERM` | SALES:create | `SALES` | [src/sales/sales.controller.ts:148](../src/sales/sales.controller.ts:148) |
| `DELETE` | `/sales/promotions/:id` | `PERM` | SALES:delete | `SALES` | [src/sales/sales.controller.ts:160](../src/sales/sales.controller.ts:160) |
| `PUT` | `/sales/promotions/:id` | `PERM` | SALES:update | `SALES` | [src/sales/sales.controller.ts:153](../src/sales/sales.controller.ts:153) |
| `GET` | `/sales/promotions/active` | `PERM` | SALES:view | `SALES` | [src/sales/sales.controller.ts:137](../src/sales/sales.controller.ts:137) |
| `GET` | `/sales/promotions/for-customer/:customerId` | `PERM` | SALES:view | `SALES` | [src/sales/sales.controller.ts:141](../src/sales/sales.controller.ts:141) |
| `DELETE` | `/sales/quote/:id` | `PERM` | SALES:delete | `SALES` | [src/sales/sales.controller.ts:430](../src/sales/sales.controller.ts:430) |
| `PUT` | `/sales/quote/:id` | `PERM` | SALES:update | `SALES` | [src/sales/sales.controller.ts:425](../src/sales/sales.controller.ts:425) |
| `GET` | `/sales/returns` | `PERM` | SALES:view | INVENTORY:view | FINANCE:view | `SALES` | [src/sales/sales-return.controller.ts:91](../src/sales/sales-return.controller.ts:91) |
| `GET` | `/sales/returns/:id` | `PERM` | SALES:view | INVENTORY:view | FINANCE:view | `SALES` | [src/sales/sales-return.controller.ts:111](../src/sales/sales-return.controller.ts:111) |
| `GET` | `/sales/returns/:id/accounting` | `PERM` | SALES:view | INVENTORY:view | FINANCE:view | `SALES` | [src/sales/sales-return.controller.ts:123](../src/sales/sales-return.controller.ts:123) |
| `GET` | `/sales/samples/all` | `PERM` | SALES:view | `SALES` | [src/sales/sales.controller.ts:72](../src/sales/sales.controller.ts:72) |
| `GET` | `/sales/targets` | `PERM` | SALES:view | `SALES` | [src/sales/sales.controller.ts:118](../src/sales/sales.controller.ts:118) |
| `POST` | `/sales/targets` | `PERM` | SALES:update | `SALES` | [src/sales/sales.controller.ts:125](../src/sales/sales.controller.ts:125) |
| `GET` | `/sales/validate-price` | `PERM` | SALES:view | `SALES` | [src/sales/sales.controller.ts:66](../src/sales/sales.controller.ts:66) |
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
| `GET` | `/shipping/config` | `PERM` | SYSTEM:view | `INVENTORY` | [src/shipping/shipping.controller.ts:379](../src/shipping/shipping.controller.ts:379) |
| `POST` | `/shipping/config` | `PERM` | SYSTEM:update | `INVENTORY` | [src/shipping/shipping.controller.ts:396](../src/shipping/shipping.controller.ts:396) |
| `GET` | `/shipping/deliveries` | `PERM` | SALES:view | INVENTORY:view | `INVENTORY` | [src/shipping/shipping.controller.ts:259](../src/shipping/shipping.controller.ts:259) |
| `POST` | `/shipping/delivery/:deliveryId/cancel-ghtk` | `PERM` | SALES:update | INVENTORY:update | `INVENTORY` | [src/shipping/shipping.controller.ts:440](../src/shipping/shipping.controller.ts:440) |
| `POST` | `/shipping/delivery/:deliveryId/cancel-lalamove` | `PERM` | SALES:update | INVENTORY:update | `INVENTORY` | [src/shipping/shipping.controller.ts:720](../src/shipping/shipping.controller.ts:720) |
| `POST` | `/shipping/delivery/:deliveryId/create-expense` | `PERM` | FINANCE:create | `INVENTORY` | [src/shipping/shipping.controller.ts:645](../src/shipping/shipping.controller.ts:645) |
| `GET` | `/shipping/delivery/:deliveryId/label` | `PERM` | SALES:view | INVENTORY:view | `INVENTORY` | [src/shipping/shipping.controller.ts:455](../src/shipping/shipping.controller.ts:455) |
| `GET` | `/shipping/delivery/:deliveryId/label-pdf` | `PERM` | SALES:view | INVENTORY:view | `INVENTORY` | [src/shipping/shipping.controller.ts:489](../src/shipping/shipping.controller.ts:489) |
| `GET` | `/shipping/delivery/:deliveryId/lalamove-driver/:driverId` | `PERM` | SALES:view | INVENTORY:view | `INVENTORY` | [src/shipping/shipping.controller.ts:671](../src/shipping/shipping.controller.ts:671) |
| `GET` | `/shipping/delivery/:deliveryId/lalamove-order/:orderId` | `PERM` | SALES:view | INVENTORY:view | `INVENTORY` | [src/shipping/shipping.controller.ts:656](../src/shipping/shipping.controller.ts:656) |
| `POST` | `/shipping/delivery/:deliveryId/lalamove-priority-fee` | `PERM` | SALES:create | INVENTORY:create | `INVENTORY` | [src/shipping/shipping.controller.ts:710](../src/shipping/shipping.controller.ts:710) |
| `GET` | `/shipping/delivery/:deliveryId/print-label` | `PERM` | SALES:view | INVENTORY:view | `INVENTORY` | [src/shipping/shipping.controller.ts:478](../src/shipping/shipping.controller.ts:478) |
| `POST` | `/shipping/delivery/:deliveryId/push-ghtk` | `PERM` | SALES:create | INVENTORY:create | `INVENTORY` | [src/shipping/shipping.controller.ts:430](../src/shipping/shipping.controller.ts:430) |
| `POST` | `/shipping/delivery/:deliveryId/push-lalamove` | `PERM` | SALES:create | INVENTORY:create | `INVENTORY` | [src/shipping/shipping.controller.ts:602](../src/shipping/shipping.controller.ts:602) |
| `POST` | `/shipping/delivery/:deliveryId/sync-carrier` | `PERM` | SALES:create | INVENTORY:create | `INVENTORY` | [src/shipping/shipping.controller.ts:619](../src/shipping/shipping.controller.ts:619) |
| `POST` | `/shipping/delivery/:deliveryId/sync-lalamove` | `PERM` | SALES:create | INVENTORY:create | `INVENTORY` | [src/shipping/shipping.controller.ts:612](../src/shipping/shipping.controller.ts:612) |
| `GET` | `/shipping/delivery/:deliveryId/tracking` | `PERM` | SALES:view | INVENTORY:view | `INVENTORY` | [src/shipping/shipping.controller.ts:448](../src/shipping/shipping.controller.ts:448) |
| `POST` | `/shipping/ghtk/estimate-fee` | `PERM` | SALES:view | INVENTORY:view | `INVENTORY` | [src/shipping/shipping.controller.ts:423](../src/shipping/shipping.controller.ts:423) |
| `POST` | `/shipping/ghtk/parse-address` | `PERM` | SALES:view | INVENTORY:view | `INVENTORY` | [src/shipping/shipping.controller.ts:410](../src/shipping/shipping.controller.ts:410) |
| `GET` | `/shipping/ghtk/pick-addresses` | `PERM` | SALES:view | INVENTORY:view | `INVENTORY` | [src/shipping/shipping.controller.ts:417](../src/shipping/shipping.controller.ts:417) |
| `GET` | `/shipping/lalamove/config` | `PERM` | SYSTEM:view | `INVENTORY` | [src/shipping/shipping.controller.ts:538](../src/shipping/shipping.controller.ts:538) |
| `POST` | `/shipping/lalamove/config` | `PERM` | SYSTEM:update | `INVENTORY` | [src/shipping/shipping.controller.ts:561](../src/shipping/shipping.controller.ts:561) |
| `POST` | `/shipping/lalamove/estimate-fee` | `PERM` | SALES:create | INVENTORY:create | `INVENTORY` | [src/shipping/shipping.controller.ts:595](../src/shipping/shipping.controller.ts:595) |
| `POST` | `/shipping/lalamove/geocode` | `PERM` | SALES:view | INVENTORY:view | `INVENTORY` | [src/shipping/shipping.controller.ts:581](../src/shipping/shipping.controller.ts:581) |
| `POST` | `/shipping/lalamove/quotation` | `PERM` | SALES:create | INVENTORY:create | `INVENTORY` | [src/shipping/shipping.controller.ts:588](../src/shipping/shipping.controller.ts:588) |
| `POST` | `/shipping/lalamove/test-connection` | `PERM` | SYSTEM:update | `INVENTORY` | [src/shipping/shipping.controller.ts:568](../src/shipping/shipping.controller.ts:568) |
| `GET` | `/shipping/lalamove/vehicles` | `PERM` | SALES:view | INVENTORY:view | `INVENTORY` | [src/shipping/shipping.controller.ts:575](../src/shipping/shipping.controller.ts:575) |
| `POST` | `/shipping/test-connection` | `PERM` | SYSTEM:update | `INVENTORY` | [src/shipping/shipping.controller.ts:403](../src/shipping/shipping.controller.ts:403) |
| `POST` | `/shipping/webhook/ghtk` | `PUBLIC` | - | `INVENTORY` | [src/shipping/shipping.controller.ts:516](../src/shipping/shipping.controller.ts:516) |
| `GET` | `/shipping/webhook/lalamove` | `PUBLIC` | - | `INVENTORY` | [src/shipping/shipping.controller.ts:728](../src/shipping/shipping.controller.ts:728) |
| `POST` | `/shipping/webhook/lalamove` | `PUBLIC` | - | `INVENTORY` | [src/shipping/shipping.controller.ts:737](../src/shipping/shipping.controller.ts:737) |
| `GET` | `/suppliers` | `PERM` | INVENTORY:view | PURCHASE:view | `CORE` | [src/suppliers/suppliers.controller.ts:34](../src/suppliers/suppliers.controller.ts:34) |
| `POST` | `/suppliers` | `PERM` | INVENTORY:create | PURCHASE:create | `CORE` | [src/suppliers/suppliers.controller.ts:28](../src/suppliers/suppliers.controller.ts:28) |
| `DELETE` | `/suppliers/:id` | `PERM` | INVENTORY:delete | PURCHASE:delete | `CORE` | [src/suppliers/suppliers.controller.ts:64](../src/suppliers/suppliers.controller.ts:64) |
| `GET` | `/suppliers/:id` | `PERM` | INVENTORY:view | PURCHASE:view | `CORE` | [src/suppliers/suppliers.controller.ts:44](../src/suppliers/suppliers.controller.ts:44) |
| `PUT` | `/suppliers/:id` | `PERM` | INVENTORY:update | PURCHASE:update | `CORE` | [src/suppliers/suppliers.controller.ts:58](../src/suppliers/suppliers.controller.ts:58) |
| `POST` | `/suppliers/:id/deactivate` | `PERM` | INVENTORY:update | PURCHASE:update | `CORE` | [src/suppliers/suppliers.controller.ts:70](../src/suppliers/suppliers.controller.ts:70) |
| `POST` | `/suppliers/:id/material-price` | `PERM` | INVENTORY:create | PURCHASE:create | `CORE` | [src/suppliers/suppliers.controller.ts:84](../src/suppliers/suppliers.controller.ts:84) |
| `POST` | `/suppliers/:id/reactivate` | `PERM` | INVENTORY:update | PURCHASE:update | `CORE` | [src/suppliers/suppliers.controller.ts:76](../src/suppliers/suppliers.controller.ts:76) |
| `GET` | `/suppliers/:id/transactions` | `PERM` | INVENTORY:view | PURCHASE:view | `CORE` | [src/suppliers/suppliers.controller.ts:51](../src/suppliers/suppliers.controller.ts:51) |
| `DELETE` | `/suppliers/:supplierId/routings/:routingId` | `PERM` | INVENTORY:update | PURCHASE:update | `CORE` | [src/suppliers/suppliers.controller.ts:109](../src/suppliers/suppliers.controller.ts:109) |
| `PATCH` | `/suppliers/:supplierId/routings/:routingId` | `PERM` | INVENTORY:update | PURCHASE:update | `CORE` | [src/suppliers/suppliers.controller.ts:103](../src/suppliers/suppliers.controller.ts:103) |
| `POST` | `/suppliers/check-price` | `PERM` | INVENTORY:view | PURCHASE:view | `CORE` | [src/suppliers/suppliers.controller.ts:115](../src/suppliers/suppliers.controller.ts:115) |
| `DELETE` | `/suppliers/material-price/:id` | `PERM` | INVENTORY:delete | PURCHASE:delete | `CORE` | [src/suppliers/suppliers.controller.ts:90](../src/suppliers/suppliers.controller.ts:90) |
| `POST` | `/suppliers/price` | `PERM` | INVENTORY:create | PURCHASE:create | `CORE` | [src/suppliers/suppliers.controller.ts:97](../src/suppliers/suppliers.controller.ts:97) |
| `GET` | `/system/about-config` | `PERM` | CMS:view | `CORE` | [src/system/system.controller.ts:231](../src/system/system.controller.ts:231) |
| `POST` | `/system/about-config` | `PERM` | CMS:update | `CORE` | [src/system/system.controller.ts:235](../src/system/system.controller.ts:235) |
| `GET` | `/system/api-tokens` | `PERM` | USERS:view | `CORE` | [src/system/system.controller.ts:132](../src/system/system.controller.ts:132) |
| `POST` | `/system/api-tokens` | `PERM` | USERS:create | `CORE` | [src/system/system.controller.ts:140](../src/system/system.controller.ts:140) |
| `DELETE` | `/system/api-tokens/:id` | `PERM` | USERS:delete | `CORE` | [src/system/system.controller.ts:148](../src/system/system.controller.ts:148) |
| `GET` | `/system/company` | `PUBLIC` | - | `CORE` | [src/system/system.controller.ts:85](../src/system/system.controller.ts:85) |
| `POST` | `/system/company` | `PERM` | SYSTEM:update | `CORE` | [src/system/system.controller.ts:97](../src/system/system.controller.ts:97) |
| `GET` | `/system/company/internal` | `AUTH` | AUTH | `CORE` | [src/system/system.controller.ts:91](../src/system/system.controller.ts:91) |
| `POST` | `/system/config` | `PERM` | SYSTEM:update | `CORE` | [src/system/system.controller.ts:182](../src/system/system.controller.ts:182) |
| `GET` | `/system/config/:key` | `AUTH` | AUTH | `CORE` | [src/system/system.controller.ts:156](../src/system/system.controller.ts:156) |
| `GET` | `/system/dashboard-layouts/me` | `AUTH` | AUTH | `CORE` | [src/system/dashboard-layout/dashboard-layout.controller.ts:11](../src/system/dashboard-layout/dashboard-layout.controller.ts:11) |
| `GET` | `/system/dashboard-layouts/role/:roleId` | `PERM` | SYSTEM:update | `CORE` | [src/system/dashboard-layout/dashboard-layout.controller.ts:17](../src/system/dashboard-layout/dashboard-layout.controller.ts:17) |
| `GET` | `/system/dashboard/stats` | `PERM` | DASHBOARD:view | `CORE` | [src/system/dashboard.controller.ts:40](../src/system/dashboard.controller.ts:40) |
| `GET` | `/system/easyinvoice` | `PERM` | SYSTEM:view | `CORE` | [src/system/system.controller.ts:110](../src/system/system.controller.ts:110) |
| `POST` | `/system/easyinvoice` | `PERM` | SYSTEM:update | `CORE` | [src/system/system.controller.ts:116](../src/system/system.controller.ts:116) |
| `GET` | `/system/email-templates` | `PERM` | SYSTEM:view | `CORE` | [src/system/system.controller.ts:209](../src/system/system.controller.ts:209) |
| `POST` | `/system/email-templates` | `PERM` | SYSTEM:update | `CORE` | [src/system/system.controller.ts:213](../src/system/system.controller.ts:213) |
| `DELETE` | `/system/email-templates/:id` | `PERM` | SYSTEM:delete | `CORE` | [src/system/system.controller.ts:217](../src/system/system.controller.ts:217) |
| `GET` | `/system/home-config` | `PERM` | CMS:view | `CORE` | [src/system/system.controller.ts:222](../src/system/system.controller.ts:222) |
| `POST` | `/system/home-config` | `PERM` | CMS:update | `CORE` | [src/system/system.controller.ts:226](../src/system/system.controller.ts:226) |
| `GET` | `/system/logs` | `PERM` | USERS:view | `CORE` | [src/system/system.controller.ts:122](../src/system/system.controller.ts:122) |
| `GET` | `/system/sales-owner-scope/audit` | `PERM` | SYSTEM:update | `CORE` | [src/system/system.controller.ts:176](../src/system/system.controller.ts:176) |
| `GET` | `/system/seller-info` | `AUTH` | AUTH | `CORE` | [src/system/system.controller.ts:103](../src/system/system.controller.ts:103) |
| `GET` | `/system/setup-checklist` | `PERM` | SYSTEM:view | SYSTEM:update | `CORE` | [src/system/system.controller.ts:55](../src/system/system.controller.ts:55) |
| `PATCH` | `/system/setup-checklist/:step` | `PERM` | SYSTEM:update | `CORE` | [src/system/system.controller.ts:61](../src/system/system.controller.ts:61) |
| `GET` | `/system/smtp` | `PERM` | SYSTEM:view | `CORE` | [src/system/system.controller.ts:67](../src/system/system.controller.ts:67) |
| `POST` | `/system/smtp` | `PERM` | SYSTEM:update | `CORE` | [src/system/system.controller.ts:73](../src/system/system.controller.ts:73) |
| `POST` | `/system/smtp/test` | `PERM` | SYSTEM:create | `CORE` | [src/system/system.controller.ts:79](../src/system/system.controller.ts:79) |
| `GET` | `/system/so-project-template` | `PERM` | SYSTEM:view | `CORE` | [src/system/system.controller.ts:240](../src/system/system.controller.ts:240) |
| `POST` | `/system/so-project-template` | `PERM` | SYSTEM:update | `CORE` | [src/system/system.controller.ts:244](../src/system/system.controller.ts:244) |
| `GET` | `/system/subscription` | `AUTH` | AUTH | `CORE` | [src/system/system-subscription.controller.ts:38](../src/system/system-subscription.controller.ts:38) |
| `GET` | `/system/subscription/invoices` | `PERM` | SYSTEM:update | FINANCE:view | `CORE` | [src/system/system-subscription.controller.ts:60](../src/system/system-subscription.controller.ts:60) |
| `GET` | `/system/templates` | `PERM` | SYSTEM:view | SALES:view | `CORE` | [src/system/system.controller.ts:192](../src/system/system.controller.ts:192) |
| `POST` | `/system/templates` | `PERM` | SYSTEM:update | `CORE` | [src/system/system.controller.ts:200](../src/system/system.controller.ts:200) |
| `DELETE` | `/system/templates/:id` | `PERM` | SYSTEM:delete | `CORE` | [src/system/system.controller.ts:204](../src/system/system.controller.ts:204) |
| `GET` | `/system/templates/:id` | `PERM` | SYSTEM:view | SALES:view | `CORE` | [src/system/system.controller.ts:196](../src/system/system.controller.ts:196) |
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
| `GET` | `/users` | `AUTH` | AUTH | `CORE` | [src/users/users.controller.ts:38](../src/users/users.controller.ts:38) |
| `POST` | `/users` | `PERM` | USERS:create | `CORE` | [src/users/users.controller.ts:70](../src/users/users.controller.ts:70) |
| `DELETE` | `/users/:id` | `PERM` | USERS:delete | `CORE` | [src/users/users.controller.ts:84](../src/users/users.controller.ts:84) |
| `PUT` | `/users/:id` | `PERM` | USERS:update | `CORE` | [src/users/users.controller.ts:77](../src/users/users.controller.ts:77) |
| `POST` | `/users/:id/change-password` | `AUTH` | AUTH | `CORE` | [src/users/users.controller.ts:91](../src/users/users.controller.ts:91) |
| `GET` | `/users/groups` | `PERM` | USERS:view | `CORE` | [src/users/users.controller.ts:103](../src/users/users.controller.ts:103) |
| `POST` | `/users/groups` | `PERM` | USERS:create | `CORE` | [src/users/users.controller.ts:117](../src/users/users.controller.ts:117) |
| `GET` | `/users/groups/:id` | `PERM` | USERS:view | `CORE` | [src/users/users.controller.ts:110](../src/users/users.controller.ts:110) |
| `POST` | `/users/groups/:id/permissions` | `PERM` | USERS:update | `CORE` | [src/users/users.controller.ts:125](../src/users/users.controller.ts:125) |
| `POST` | `/users/groups/:id/update` | `PERM` | USERS:update | `CORE` | [src/users/users.controller.ts:138](../src/users/users.controller.ts:138) |
| `GET` | `/users/online` | `AUTH` | AUTH | `CORE` | [src/users/users.controller.ts:55](../src/users/users.controller.ts:55) |
