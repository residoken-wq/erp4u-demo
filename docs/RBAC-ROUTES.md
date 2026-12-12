# Bảng Kiểm Kê Phân Quyền Route (RBAC Route Inventory)

> Tự động tạo bởi `npm run rbac:inventory` vào lúc 2026-12-07T18:10:51.908Z

## Tổng quan theo tầng

- **Tổng số route**: 655
- **PERM** (Phân quyền chi tiết): 542
- **AUTH** (Chỉ cần đăng nhập): 70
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
| `GET` | `/auth/rbac/report` | `PERM` | SYSTEM:view | `CORE` | [src/auth/rbac.controller.ts:51](../src/auth/rbac.controller.ts:51) |
| `GET` | `/auth/rbac/unclassified` | `PERM` | SYSTEM:view | `CORE` | [src/auth/rbac.controller.ts:63](../src/auth/rbac.controller.ts:63) |
| `POST` | `/auth/reset-password` | `PUBLIC` | - | `CORE` | [src/auth/password-reset.controller.ts:25](../src/auth/password-reset.controller.ts:25) |
| `GET` | `/categories` | `PERM` | PRODUCT:view | `CORE` | [src/categories/categories.controller.ts:13](../src/categories/categories.controller.ts:13) |
| `POST` | `/categories` | `PERM` | PRODUCT:create | `CORE` | [src/categories/categories.controller.ts:17](../src/categories/categories.controller.ts:17) |
| `DELETE` | `/categories/:id` | `PERM` | PRODUCT:delete | `CORE` | [src/categories/categories.controller.ts:23](../src/categories/categories.controller.ts:23) |
| `GET` | `/categories/:id` | `PERM` | PRODUCT:view | `CORE` | [src/categories/categories.controller.ts:15](../src/categories/categories.controller.ts:15) |
| `PUT` | `/categories/:id` | `PERM` | PRODUCT:update | `CORE` | [src/categories/categories.controller.ts:21](../src/categories/categories.controller.ts:21) |
| `POST` | `/categories/:id/sync-size` | `PERM` | PRODUCT:update | `CORE` | [src/categories/categories.controller.ts:19](../src/categories/categories.controller.ts:19) |
| `GET` | `/customers` | `PERM` | SALES:view | `CORE` | [src/customers/customers.controller.ts:36](../src/customers/customers.controller.ts:36) |
| `POST` | `/customers` | `PERM` | SALES:create | `CORE` | [src/customers/customers.controller.ts:31](../src/customers/customers.controller.ts:31) |
| `DELETE` | `/customers/:id` | `PERM` | SALES:delete | `CORE` | [src/customers/customers.controller.ts:67](../src/customers/customers.controller.ts:67) |
| `GET` | `/customers/:id` | `PERM` | SALES:view | `CORE` | [src/customers/customers.controller.ts:57](../src/customers/customers.controller.ts:57) |
| `PUT` | `/customers/:id` | `PERM` | SALES:update | `CORE` | [src/customers/customers.controller.ts:62](../src/customers/customers.controller.ts:62) |
| `PUT` | `/customers/:id/bod-follow-up` | `PERM` | SALES:update | `CORE` | [src/customers/customers.controller.ts:98](../src/customers/customers.controller.ts:98) |
| `POST` | `/customers/:id/comment` | `PERM` | SALES:create | `CORE` | [src/customers/customers.controller.ts:111](../src/customers/customers.controller.ts:111) |
| `GET` | `/customers/:id/comments` | `PERM` | SALES:view | `CORE` | [src/customers/customers.controller.ts:105](../src/customers/customers.controller.ts:105) |
| `POST` | `/customers/:id/convert-to-customer` | `PERM` | SALES:update | `CORE` | [src/customers/customers.controller.ts:69](../src/customers/customers.controller.ts:69) |
| `GET` | `/customers/:id/credits` | `PERM` | FINANCE:view | `CORE` | [src/customers/customers.controller.ts:118](../src/customers/customers.controller.ts:118) |
| `POST` | `/customers/:id/credits` | `PERM` | FINANCE:create | `CORE` | [src/customers/customers.controller.ts:125](../src/customers/customers.controller.ts:125) |
| `POST` | `/customers/:id/follow` | `PERM` | SALES:create | `CORE` | [src/customers/customers.controller.ts:86](../src/customers/customers.controller.ts:86) |
| `POST` | `/customers/:id/impersonate` | `PERM` | SALES:update | `CORE` | [src/customers/customers.controller.ts:78](../src/customers/customers.controller.ts:78) |
| `GET` | `/customers/:id/orders` | `PERM` | SALES:view | `CORE` | [src/customers/customers.controller.ts:92](../src/customers/customers.controller.ts:92) |
| `GET` | `/customers/:id/portrait-360` | `PERM` | SALES:view | `CORE` | [src/customers/customers.controller.ts:142](../src/customers/customers.controller.ts:142) |
| `PUT` | `/customers/:id/portrait-notes` | `PERM` | SALES:update | `CORE` | [src/customers/customers.controller.ts:156](../src/customers/customers.controller.ts:156) |
| `GET` | `/customers/check-duplicate` | `PERM` | SALES:view | `CORE` | [src/customers/customers.controller.ts:50](../src/customers/customers.controller.ts:50) |
| `GET` | `/discussions` | `AUTH` | AUTH | `PROJECTS` | [src/discussions/discussions.controller.ts:33](../src/discussions/discussions.controller.ts:33) |
| `POST` | `/discussions` | `AUTH` | AUTH | `PROJECTS` | [src/discussions/discussions.controller.ts:56](../src/discussions/discussions.controller.ts:56) |
| `DELETE` | `/discussions/:id` | `AUTH` | AUTH | `PROJECTS` | [src/discussions/discussions.controller.ts:68](../src/discussions/discussions.controller.ts:68) |
| `GET` | `/discussions/:id` | `AUTH` | AUTH | `PROJECTS` | [src/discussions/discussions.controller.ts:50](../src/discussions/discussions.controller.ts:50) |
| `PUT` | `/discussions/:id` | `AUTH` | AUTH | `PROJECTS` | [src/discussions/discussions.controller.ts:62](../src/discussions/discussions.controller.ts:62) |
| `POST` | `/discussions/:id/comments` | `AUTH` | AUTH | `PROJECTS` | [src/discussions/discussions.controller.ts:81](../src/discussions/discussions.controller.ts:81) |
| `PUT` | `/discussions/:id/pin` | `AUTH` | AUTH | `PROJECTS` | [src/discussions/discussions.controller.ts:74](../src/discussions/discussions.controller.ts:74) |
| `DELETE` | `/discussions/comments/:commentId` | `AUTH` | AUTH | `PROJECTS` | [src/discussions/discussions.controller.ts:93](../src/discussions/discussions.controller.ts:93) |
| `PUT` | `/discussions/comments/:commentId` | `AUTH` | AUTH | `PROJECTS` | [src/discussions/discussions.controller.ts:87](../src/discussions/discussions.controller.ts:87) |
| `GET` | `/finance/cash-accounts` | `PERM` | FINANCE:view | `FINANCE` | [src/finance/cash-accounts.controller.ts:30](../src/finance/cash-accounts.controller.ts:30) |
| `POST` | `/finance/cash-accounts` | `PERM` | FINANCE:create | `FINANCE` | [src/finance/cash-accounts.controller.ts:141](../src/finance/cash-accounts.controller.ts:141) |
| `DELETE` | `/finance/cash-accounts/:id` | `PERM` | FINANCE:delete | `FINANCE` | [src/finance/cash-accounts.controller.ts:162](../src/finance/cash-accounts.controller.ts:162) |
| `GET` | `/finance/cash-accounts/:id` | `PERM` | FINANCE:view | `FINANCE` | [src/finance/cash-accounts.controller.ts:134](../src/finance/cash-accounts.controller.ts:134) |
| `PUT` | `/finance/cash-accounts/:id` | `PERM` | FINANCE:update | `FINANCE` | [src/finance/cash-accounts.controller.ts:148](../src/finance/cash-accounts.controller.ts:148) |
| `POST` | `/finance/cash-accounts/:id/set-default` | `PERM` | FINANCE:update | `FINANCE` | [src/finance/cash-accounts.controller.ts:155](../src/finance/cash-accounts.controller.ts:155) |
| `POST` | `/finance/cash-accounts/allocate` | `PERM` | FINANCE:update | `FINANCE` | [src/finance/cash-accounts.controller.ts:127](../src/finance/cash-accounts.controller.ts:127) |
| `GET` | `/finance/cash-accounts/allocation-logs` | `PERM` | FINANCE:view | `FINANCE` | [src/finance/cash-accounts.controller.ts:120](../src/finance/cash-accounts.controller.ts:120) |
| `GET` | `/finance/cash-accounts/defaults` | `PERM` | FINANCE:view | `FINANCE` | [src/finance/cash-accounts.controller.ts:47](../src/finance/cash-accounts.controller.ts:47) |
| `PUT` | `/finance/cash-accounts/defaults` | `PERM` | FINANCE:update | `FINANCE` | [src/finance/cash-accounts.controller.ts:54](../src/finance/cash-accounts.controller.ts:54) |
| `GET` | `/finance/cash-accounts/ledger` | `PERM` | FINANCE:view | `FINANCE` | [src/finance/cash-accounts.controller.ts:61](../src/finance/cash-accounts.controller.ts:61) |
| `GET` | `/finance/cash-accounts/ledger/export` | `PERM` | FINANCE:view | `FINANCE` | [src/finance/cash-accounts.controller.ts:80](../src/finance/cash-accounts.controller.ts:80) |
| `GET` | `/finance/cash-accounts/unclassified` | `PERM` | FINANCE:view | `FINANCE` | [src/finance/cash-accounts.controller.ts:103](../src/finance/cash-accounts.controller.ts:103) |
| `GET` | `/finance/cash-flow/alerts` | `PERM` | FINANCE:view | `FINANCE` | [src/finance/cash-flow.controller.ts:66](../src/finance/cash-flow.controller.ts:66) |
| `GET` | `/finance/cash-flow/chart` | `PERM` | FINANCE:view | `FINANCE` | [src/finance/cash-flow.controller.ts:32](../src/finance/cash-flow.controller.ts:32) |
| `GET` | `/finance/cash-flow/payables` | `PERM` | FINANCE:view | `FINANCE` | [src/finance/cash-flow.controller.ts:55](../src/finance/cash-flow.controller.ts:55) |
| `GET` | `/finance/cash-flow/receivables` | `PERM` | FINANCE:view | `FINANCE` | [src/finance/cash-flow.controller.ts:44](../src/finance/cash-flow.controller.ts:44) |
| `GET` | `/finance/cash-flow/summary` | `PERM` | FINANCE:view | `FINANCE` | [src/finance/cash-flow.controller.ts:21](../src/finance/cash-flow.controller.ts:21) |
| `GET` | `/finance/categories` | `PERM` | FINANCE:view | `FINANCE` | [src/finance/finance.controller.ts:28](../src/finance/finance.controller.ts:28) |
| `POST` | `/finance/categories` | `PERM` | FINANCE:create | `FINANCE` | [src/finance/finance.controller.ts:29](../src/finance/finance.controller.ts:29) |
| `DELETE` | `/finance/categories/:id` | `PERM` | FINANCE:delete | `FINANCE` | [src/finance/finance.controller.ts:31](../src/finance/finance.controller.ts:31) |
| `PUT` | `/finance/categories/:id` | `PERM` | FINANCE:update | `FINANCE` | [src/finance/finance.controller.ts:30](../src/finance/finance.controller.ts:30) |
| `POST` | `/finance/credit-offsets` | `PERM` | FINANCE:create | `FINANCE` | [src/finance/finance.controller.ts:212](../src/finance/finance.controller.ts:212) |
| `POST` | `/finance/credit-offsets/:creditId/reverse` | `PERM` | FINANCE:update | `FINANCE` | [src/finance/finance.controller.ts:244](../src/finance/finance.controller.ts:244) |
| `POST` | `/finance/credit-offsets/by-transaction/:transactionId/reverse` | `PERM` | FINANCE:update | `FINANCE` | [src/finance/finance.controller.ts:224](../src/finance/finance.controller.ts:224) |
| `GET` | `/finance/credit-offsets/customer/:customerId` | `PERM` | FINANCE:view | `FINANCE` | [src/finance/finance.controller.ts:202](../src/finance/finance.controller.ts:202) |
| `POST` | `/finance/delivery-expense/:deliveryId` | `PERM` | FINANCE:create | `FINANCE` | [src/finance/finance.controller.ts:67](../src/finance/finance.controller.ts:67) |
| `POST` | `/finance/delivery-expense/batch` | `PERM` | FINANCE:create | `FINANCE` | [src/finance/finance.controller.ts:58](../src/finance/finance.controller.ts:58) |
| `GET` | `/finance/history/:refCode` | `PERM` | FINANCE:view | `FINANCE` | [src/finance/finance.controller.ts:94](../src/finance/finance.controller.ts:94) |
| `POST` | `/finance/payment` | `PERM` | FINANCE:create | `FINANCE` | [src/finance/finance.controller.ts:102](../src/finance/finance.controller.ts:102) |
| `POST` | `/finance/payment/bulk-po` | `PERM` | FINANCE:create | `FINANCE` | [src/finance/finance.controller.ts:128](../src/finance/finance.controller.ts:128) |
| `POST` | `/finance/payment/fix-mapping` | `PERM` | FINANCE:update | `FINANCE` | [src/finance/finance.controller.ts:136](../src/finance/finance.controller.ts:136) |
| `POST` | `/finance/payment/po` | `PERM` | FINANCE:create | `FINANCE` | [src/finance/finance.controller.ts:120](../src/finance/finance.controller.ts:120) |
| `GET` | `/finance/periods` | `PERM` | FINANCE:view | `FINANCE` | [src/finance/accounting-periods.controller.ts:27](../src/finance/accounting-periods.controller.ts:27) |
| `GET` | `/finance/periods/:periodKey` | `PERM` | FINANCE:view | `FINANCE` | [src/finance/accounting-periods.controller.ts:47](../src/finance/accounting-periods.controller.ts:47) |
| `POST` | `/finance/periods/:periodKey/lock` | `PERM` | FINANCE:update | `FINANCE` | [src/finance/accounting-periods.controller.ts:72](../src/finance/accounting-periods.controller.ts:72) |
| `PUT` | `/finance/periods/:periodKey/reconciliation` | `PERM` | FINANCE:update | `FINANCE` | [src/finance/accounting-periods.controller.ts:54](../src/finance/accounting-periods.controller.ts:54) |
| `POST` | `/finance/periods/:periodKey/reopen` | `PERM` | FINANCE:delete | `FINANCE` | [src/finance/accounting-periods.controller.ts:83](../src/finance/accounting-periods.controller.ts:83) |
| `GET` | `/finance/periods/audit-logs` | `PERM` | FINANCE:view | `FINANCE` | [src/finance/accounting-periods.controller.ts:34](../src/finance/accounting-periods.controller.ts:34) |
| `GET` | `/finance/report` | `PERM` | FINANCE:view | `FINANCE` | [src/finance/finance.controller.ts:78](../src/finance/finance.controller.ts:78) |
| `GET` | `/finance/sales-returns` | `PERM` | FINANCE:view | `FINANCE` | [src/finance/finance.controller.ts:144](../src/finance/finance.controller.ts:144) |
| `POST` | `/finance/sales-returns/:id/settle` | `PERM` | FINANCE:update | `FINANCE` | [src/finance/finance.controller.ts:167](../src/finance/finance.controller.ts:167) |
| `GET` | `/finance/sales-returns/:id/settlement-summary` | `PERM` | FINANCE:view | `FINANCE` | [src/finance/finance.controller.ts:157](../src/finance/finance.controller.ts:157) |
| `POST` | `/finance/sales-returns/:id/vat` | `PERM` | FINANCE:update | `FINANCE` | [src/finance/finance.controller.ts:187](../src/finance/finance.controller.ts:187) |
| `GET` | `/finance/so-profit` | `PERM` | FINANCE:view | `FINANCE` | [src/finance/finance.controller.ts:85](../src/finance/finance.controller.ts:85) |
| `GET` | `/finance/summary` | `PERM` | FINANCE:view | `FINANCE` | [src/finance/finance.controller.ts:27](../src/finance/finance.controller.ts:27) |
| `POST` | `/finance/suppliers/:id/apply-credit` | `PERM` | FINANCE:create | `FINANCE` | [src/finance/finance.controller.ts:113](../src/finance/finance.controller.ts:113) |
| `POST` | `/finance/suppliers/:id/debt-adjustment` | `PERM` | FINANCE:create | `FINANCE` | [src/finance/finance.controller.ts:106](../src/finance/finance.controller.ts:106) |
| `GET` | `/finance/transactions` | `PERM` | FINANCE:view | `FINANCE` | [src/finance/finance.controller.ts:33](../src/finance/finance.controller.ts:33) |
| `POST` | `/finance/transactions` | `PERM` | FINANCE:create | `FINANCE` | [src/finance/finance.controller.ts:44](../src/finance/finance.controller.ts:44) |
| `DELETE` | `/finance/transactions/:id` | `PERM` | FINANCE:delete | `FINANCE` | [src/finance/finance.controller.ts:46](../src/finance/finance.controller.ts:46) |
| `PUT` | `/finance/transactions/:id` | `PERM` | FINANCE:update | `FINANCE` | [src/finance/finance.controller.ts:45](../src/finance/finance.controller.ts:45) |
| `PUT` | `/finance/transactions/:id/approve` | `PERM` | FINANCE:update | `FINANCE` | [src/finance/finance.controller.ts:48](../src/finance/finance.controller.ts:48) |
| `GET` | `/health` | `PUBLIC` | - | `CORE` | [src/app.controller.ts:22](../src/app.controller.ts:22) |
| `POST` | `/help/feedback` | `AUTH` | AUTH | `CORE` | [src/help/help.controller.ts:39](../src/help/help.controller.ts:39) |
| `GET` | `/help/feedback/summary` | `PERM` | SYSTEM:view | `CORE` | [src/help/help.controller.ts:62](../src/help/help.controller.ts:62) |
| `POST` | `/hr/assessments/:id/approve-interview` | `PERM` | HR:update | `HR` | [src/hr/hr.controller.ts:410](../src/hr/hr.controller.ts:410) |
| `POST` | `/hr/assessments/:id/reject` | `PERM` | HR:update | `HR` | [src/hr/hr.controller.ts:421](../src/hr/hr.controller.ts:421) |
| `GET` | `/hr/assets` | `PERM` | HR:view | `HR` | [src/hr/hr.controller.ts:213](../src/hr/hr.controller.ts:213) |
| `POST` | `/hr/assets` | `PERM` | HR:create | `HR` | [src/hr/hr.controller.ts:220](../src/hr/hr.controller.ts:220) |
| `DELETE` | `/hr/assets/:id` | `PERM` | HR:delete | `HR` | [src/hr/hr.controller.ts:234](../src/hr/hr.controller.ts:234) |
| `PUT` | `/hr/assets/:id` | `PERM` | HR:update | `HR` | [src/hr/hr.controller.ts:227](../src/hr/hr.controller.ts:227) |
| `GET` | `/hr/attendances` | `PERM` | HR:view | `HR` | [src/hr/hr.controller.ts:90](../src/hr/hr.controller.ts:90) |
| `POST` | `/hr/attendances` | `PERM` | HR:create | `HR` | [src/hr/hr.controller.ts:119](../src/hr/hr.controller.ts:119) |
| `DELETE` | `/hr/attendances/:id` | `PERM` | HR:delete | `HR` | [src/hr/hr.controller.ts:133](../src/hr/hr.controller.ts:133) |
| `PUT` | `/hr/attendances/:id` | `PERM` | HR:update | `HR` | [src/hr/hr.controller.ts:126](../src/hr/hr.controller.ts:126) |
| `GET` | `/hr/balance/:employeeId` | `PERM` | HR:view | `HR` | [src/hr/hr.controller.ts:201](../src/hr/hr.controller.ts:201) |
| `POST` | `/hr/check-in` | `PERM` | HR:create | `HR` | [src/hr/hr.controller.ts:105](../src/hr/hr.controller.ts:105) |
| `POST` | `/hr/check-out` | `PERM` | HR:create | `HR` | [src/hr/hr.controller.ts:112](../src/hr/hr.controller.ts:112) |
| `GET` | `/hr/employee-reviews` | `PERM` | HR:view | `HR` | [src/hr/hr.controller.ts:520](../src/hr/hr.controller.ts:520) |
| `POST` | `/hr/employee-reviews/:id/submit` | `PERM` | HR:create | `HR` | [src/hr/hr.controller.ts:533](../src/hr/hr.controller.ts:533) |
| `GET` | `/hr/employees` | `PERM` | HR:view | `HR` | [src/hr/hr.controller.ts:47](../src/hr/hr.controller.ts:47) |
| `POST` | `/hr/employees` | `PERM` | HR:create | `HR` | [src/hr/hr.controller.ts:68](../src/hr/hr.controller.ts:68) |
| `DELETE` | `/hr/employees/:id` | `PERM` | HR:delete | `HR` | [src/hr/hr.controller.ts:82](../src/hr/hr.controller.ts:82) |
| `GET` | `/hr/employees/:id` | `PERM` | HR:view | `HR` | [src/hr/hr.controller.ts:61](../src/hr/hr.controller.ts:61) |
| `PUT` | `/hr/employees/:id` | `PERM` | HR:update | `HR` | [src/hr/hr.controller.ts:75](../src/hr/hr.controller.ts:75) |
| `GET` | `/hr/employees/by-user/:userId` | `PERM` | HR:view | `HR` | [src/hr/hr.controller.ts:54](../src/hr/hr.controller.ts:54) |
| `GET` | `/hr/entitlements` | `PERM` | HR:view | `HR` | [src/hr/hr.controller.ts:174](../src/hr/hr.controller.ts:174) |
| `POST` | `/hr/entitlements` | `PERM` | HR:create | `HR` | [src/hr/hr.controller.ts:187](../src/hr/hr.controller.ts:187) |
| `PUT` | `/hr/entitlements/:id` | `PERM` | HR:update | `HR` | [src/hr/hr.controller.ts:194](../src/hr/hr.controller.ts:194) |
| `GET` | `/hr/leaves` | `PERM` | HR:view | `HR` | [src/hr/hr.controller.ts:141](../src/hr/hr.controller.ts:141) |
| `POST` | `/hr/leaves` | `PERM` | HR:create | `HR` | [src/hr/hr.controller.ts:148](../src/hr/hr.controller.ts:148) |
| `DELETE` | `/hr/leaves/:id` | `PERM` | HR:delete | `HR` | [src/hr/hr.controller.ts:166](../src/hr/hr.controller.ts:166) |
| `PUT` | `/hr/leaves/:id/approve` | `PERM` | HR:update | `HR` | [src/hr/hr.controller.ts:155](../src/hr/hr.controller.ts:155) |
| `GET` | `/hr/me` | `AUTH` | selfOr(HR:view) | `HR` | [src/hr/hr-me.controller.ts:38](../src/hr/hr-me.controller.ts:38) |
| `GET` | `/hr/me/assets` | `AUTH` | selfOr(HR:view) | `HR` | [src/hr/hr-me.controller.ts:143](../src/hr/hr-me.controller.ts:143) |
| `GET` | `/hr/me/attendances` | `AUTH` | selfOr(HR:view) | `HR` | [src/hr/hr-me.controller.ts:44](../src/hr/hr-me.controller.ts:44) |
| `GET` | `/hr/me/attendances/:id` | `AUTH` | selfOr(HR:view) | `HR` | [src/hr/hr-me.controller.ts:59](../src/hr/hr-me.controller.ts:59) |
| `GET` | `/hr/me/balance` | `AUTH` | selfOr(HR:view) | `HR` | [src/hr/hr-me.controller.ts:150](../src/hr/hr-me.controller.ts:150) |
| `POST` | `/hr/me/check-in` | `AUTH` | selfOr(HR:create) | `HR` | [src/hr/hr-me.controller.ts:161](../src/hr/hr-me.controller.ts:161) |
| `POST` | `/hr/me/check-out` | `AUTH` | selfOr(HR:create) | `HR` | [src/hr/hr-me.controller.ts:168](../src/hr/hr-me.controller.ts:168) |
| `GET` | `/hr/me/leaves` | `AUTH` | selfOr(HR:view) | `HR` | [src/hr/hr-me.controller.ts:73](../src/hr/hr-me.controller.ts:73) |
| `POST` | `/hr/me/leaves` | `AUTH` | selfOr(HR:create) | `HR` | [src/hr/hr-me.controller.ts:98](../src/hr/hr-me.controller.ts:98) |
| `GET` | `/hr/me/leaves/:id` | `AUTH` | selfOr(HR:view) | `HR` | [src/hr/hr-me.controller.ts:84](../src/hr/hr-me.controller.ts:84) |
| `GET` | `/hr/me/payslips` | `AUTH` | selfOr(HR:view) | `HR` | [src/hr/hr-me.controller.ts:114](../src/hr/hr-me.controller.ts:114) |
| `GET` | `/hr/me/payslips/:id` | `AUTH` | selfOr(HR:view) | `HR` | [src/hr/hr-me.controller.ts:129](../src/hr/hr-me.controller.ts:129) |
| `GET` | `/hr/me/reviews` | `AUTH` | selfOr(HR:view) | `HR` | [src/hr/hr-me.controller.ts:175](../src/hr/hr-me.controller.ts:175) |
| `POST` | `/hr/me/reviews/:id/submit` | `AUTH` | selfOr(HR:create) | `HR` | [src/hr/hr-me.controller.ts:182](../src/hr/hr-me.controller.ts:182) |
| `GET` | `/hr/payslips` | `PERM` | HR:view | `HR` | [src/hr/hr.controller.ts:242](../src/hr/hr.controller.ts:242) |
| `POST` | `/hr/payslips` | `PERM` | HR:create | `HR` | [src/hr/hr.controller.ts:257](../src/hr/hr.controller.ts:257) |
| `DELETE` | `/hr/payslips/:id` | `PERM` | HR:delete | `HR` | [src/hr/hr.controller.ts:271](../src/hr/hr.controller.ts:271) |
| `PUT` | `/hr/payslips/:id` | `PERM` | HR:update | `HR` | [src/hr/hr.controller.ts:264](../src/hr/hr.controller.ts:264) |
| `GET` | `/hr/recruitment/assessments/:candidateId` | `PERM` | HR:view | `HR` | [src/hr/hr.controller.ts:389](../src/hr/hr.controller.ts:389) |
| `PUT` | `/hr/recruitment/assessments/:id` | `PERM` | HR:update | `HR` | [src/hr/hr.controller.ts:403](../src/hr/hr.controller.ts:403) |
| `POST` | `/hr/recruitment/assessments/:id/approve-interview` | `PERM` | HR:update | `HR` | [src/hr/hr.controller.ts:410](../src/hr/hr.controller.ts:410) |
| `POST` | `/hr/recruitment/assessments/:id/evaluate` | `PERM` | HR:update | `HR` | [src/hr/hr.controller.ts:396](../src/hr/hr.controller.ts:396) |
| `POST` | `/hr/recruitment/assessments/:id/reject` | `PERM` | HR:update | `HR` | [src/hr/hr.controller.ts:421](../src/hr/hr.controller.ts:421) |
| `GET` | `/hr/recruitment/candidates` | `PERM` | HR:view | `HR` | [src/hr/hr.controller.ts:347](../src/hr/hr.controller.ts:347) |
| `POST` | `/hr/recruitment/candidates` | `PERM` | HR:create | `HR` | [src/hr/hr.controller.ts:354](../src/hr/hr.controller.ts:354) |
| `DELETE` | `/hr/recruitment/candidates/:id` | `PERM` | HR:delete | `HR` | [src/hr/hr.controller.ts:368](../src/hr/hr.controller.ts:368) |
| `PUT` | `/hr/recruitment/candidates/:id` | `PERM` | HR:update | `HR` | [src/hr/hr.controller.ts:361](../src/hr/hr.controller.ts:361) |
| `POST` | `/hr/recruitment/candidates/:id/generate-questions` | `PERM` | HR:update | `HR` | [src/hr/hr.controller.ts:382](../src/hr/hr.controller.ts:382) |
| `POST` | `/hr/recruitment/candidates/:id/send-assessment` | `PERM` | HR:update | `HR` | [src/hr/hr.controller.ts:375](../src/hr/hr.controller.ts:375) |
| `GET` | `/hr/recruitment/interviews` | `PERM` | HR:view | `HR` | [src/hr/hr.controller.ts:432](../src/hr/hr.controller.ts:432) |
| `POST` | `/hr/recruitment/interviews` | `PERM` | HR:create | `HR` | [src/hr/hr.controller.ts:439](../src/hr/hr.controller.ts:439) |
| `DELETE` | `/hr/recruitment/interviews/:id` | `PERM` | HR:delete | `HR` | [src/hr/hr.controller.ts:453](../src/hr/hr.controller.ts:453) |
| `PUT` | `/hr/recruitment/interviews/:id` | `PERM` | HR:update | `HR` | [src/hr/hr.controller.ts:446](../src/hr/hr.controller.ts:446) |
| `GET` | `/hr/recruitment/jobs` | `PERM` | HR:view | `HR` | [src/hr/hr.controller.ts:309](../src/hr/hr.controller.ts:309) |
| `POST` | `/hr/recruitment/jobs` | `PERM` | HR:create | `HR` | [src/hr/hr.controller.ts:316](../src/hr/hr.controller.ts:316) |
| `DELETE` | `/hr/recruitment/jobs/:id` | `PERM` | HR:delete | `HR` | [src/hr/hr.controller.ts:330](../src/hr/hr.controller.ts:330) |
| `PUT` | `/hr/recruitment/jobs/:id` | `PERM` | HR:update | `HR` | [src/hr/hr.controller.ts:323](../src/hr/hr.controller.ts:323) |
| `POST` | `/hr/recruitment/jobs/parse-requirements` | `PERM` | HR:create | `HR` | [src/hr/hr.controller.ts:337](../src/hr/hr.controller.ts:337) |
| `GET` | `/hr/review-campaigns` | `PERM` | HR:view | `HR` | [src/hr/hr.controller.ts:491](../src/hr/hr.controller.ts:491) |
| `POST` | `/hr/review-campaigns` | `PERM` | HR:create | `HR` | [src/hr/hr.controller.ts:498](../src/hr/hr.controller.ts:498) |
| `DELETE` | `/hr/review-campaigns/:id` | `PERM` | HR:delete | `HR` | [src/hr/hr.controller.ts:512](../src/hr/hr.controller.ts:512) |
| `PUT` | `/hr/review-campaigns/:id` | `PERM` | HR:update | `HR` | [src/hr/hr.controller.ts:505](../src/hr/hr.controller.ts:505) |
| `GET` | `/hr/review-questions` | `PERM` | HR:view | `HR` | [src/hr/hr.controller.ts:462](../src/hr/hr.controller.ts:462) |
| `POST` | `/hr/review-questions` | `PERM` | HR:create | `HR` | [src/hr/hr.controller.ts:469](../src/hr/hr.controller.ts:469) |
| `POST` | `/hr/review-questions-seed` | `PERM` | HR:create | `HR` | [src/hr/hr.controller.ts:540](../src/hr/hr.controller.ts:540) |
| `DELETE` | `/hr/review-questions/:id` | `PERM` | HR:delete | `HR` | [src/hr/hr.controller.ts:483](../src/hr/hr.controller.ts:483) |
| `PUT` | `/hr/review-questions/:id` | `PERM` | HR:update | `HR` | [src/hr/hr.controller.ts:476](../src/hr/hr.controller.ts:476) |
| `GET` | `/hr/shifts` | `PERM` | HR:view | `HR` | [src/hr/hr.controller.ts:18](../src/hr/hr.controller.ts:18) |
| `POST` | `/hr/shifts` | `PERM` | HR:create | `HR` | [src/hr/hr.controller.ts:25](../src/hr/hr.controller.ts:25) |
| `DELETE` | `/hr/shifts/:id` | `PERM` | HR:delete | `HR` | [src/hr/hr.controller.ts:39](../src/hr/hr.controller.ts:39) |
| `PUT` | `/hr/shifts/:id` | `PERM` | HR:update | `HR` | [src/hr/hr.controller.ts:32](../src/hr/hr.controller.ts:32) |
| `GET` | `/hr/trainings` | `PERM` | HR:view | `HR` | [src/hr/hr.controller.ts:279](../src/hr/hr.controller.ts:279) |
| `POST` | `/hr/trainings` | `PERM` | HR:create | `HR` | [src/hr/hr.controller.ts:286](../src/hr/hr.controller.ts:286) |
| `DELETE` | `/hr/trainings/:id` | `PERM` | HR:delete | `HR` | [src/hr/hr.controller.ts:300](../src/hr/hr.controller.ts:300) |
| `PUT` | `/hr/trainings/:id` | `PERM` | HR:update | `HR` | [src/hr/hr.controller.ts:293](../src/hr/hr.controller.ts:293) |
| `POST` | `/inventory/adjust` | `PERM` | INVENTORY:create | `INVENTORY` | [src/inventory/inventory.controller.ts:50](../src/inventory/inventory.controller.ts:50) |
| `POST` | `/inventory/convert-btp` | `PERM` | INVENTORY:create | `INVENTORY` | [src/inventory/inventory.controller.ts:99](../src/inventory/inventory.controller.ts:99) |
| `POST` | `/inventory/deliveries/:id/confirm` | `PERM` | INVENTORY:create | `INVENTORY` | [src/inventory/inventory.controller.ts:149](../src/inventory/inventory.controller.ts:149) |
| `GET` | `/inventory/deliveries/completed` | `PERM` | INVENTORY:view | `INVENTORY` | [src/inventory/inventory.controller.ts:143](../src/inventory/inventory.controller.ts:143) |
| `GET` | `/inventory/deliveries/pending` | `PERM` | INVENTORY:view | `INVENTORY` | [src/inventory/inventory.controller.ts:137](../src/inventory/inventory.controller.ts:137) |
| `GET` | `/inventory/goods-issue` | `PERM` | INVENTORY:view | `INVENTORY` | [src/inventory/inventory.controller.ts:229](../src/inventory/inventory.controller.ts:229) |
| `POST` | `/inventory/goods-issue` | `PERM` | INVENTORY:create | `INVENTORY` | [src/inventory/inventory.controller.ts:188](../src/inventory/inventory.controller.ts:188) |
| `DELETE` | `/inventory/goods-issue/:id` | `PERM` | INVENTORY:delete | `INVENTORY` | [src/inventory/inventory.controller.ts:256](../src/inventory/inventory.controller.ts:256) |
| `GET` | `/inventory/goods-issue/:id` | `PERM` | INVENTORY:view | `INVENTORY` | [src/inventory/inventory.controller.ts:238](../src/inventory/inventory.controller.ts:238) |
| `PUT` | `/inventory/goods-issue/:id` | `PERM` | INVENTORY:create | `INVENTORY` | [src/inventory/inventory.controller.ts:195](../src/inventory/inventory.controller.ts:195) |
| `POST` | `/inventory/goods-issue/:id/confirm` | `PERM` | INVENTORY:create | `INVENTORY` | [src/inventory/inventory.controller.ts:244](../src/inventory/inventory.controller.ts:244) |
| `POST` | `/inventory/goods-issue/:id/delivered` | `PERM` | INVENTORY:create | `INVENTORY` | [src/inventory/inventory.controller.ts:250](../src/inventory/inventory.controller.ts:250) |
| `POST` | `/inventory/goods-issue/:id/link-po` | `PERM` | INVENTORY:create | `INVENTORY` | [src/inventory/inventory.controller.ts:223](../src/inventory/inventory.controller.ts:223) |
| `GET` | `/inventory/goods-issue/unlinked/:pfoId` | `PERM` | INVENTORY:view | `INVENTORY` | [src/inventory/inventory.controller.ts:202](../src/inventory/inventory.controller.ts:202) |
| `DELETE` | `/inventory/goods-receipt/:id` | `PERM` | INVENTORY:delete | `INVENTORY` | [src/inventory/inventory.controller.ts:130](../src/inventory/inventory.controller.ts:130) |
| `POST` | `/inventory/goods-receipt/:id/confirm` | `PERM` | INVENTORY:create | `INVENTORY` | [src/inventory/inventory.controller.ts:124](../src/inventory/inventory.controller.ts:124) |
| `POST` | `/inventory/goods-receipt/draft` | `PERM` | INVENTORY:create | `INVENTORY` | [src/inventory/inventory.controller.ts:109](../src/inventory/inventory.controller.ts:109) |
| `GET` | `/inventory/goods-receipt/pending` | `PERM` | INVENTORY:view | `INVENTORY` | [src/inventory/inventory.controller.ts:115](../src/inventory/inventory.controller.ts:115) |
| `GET` | `/inventory/goods-receipt/po/:poId` | `PERM` | INVENTORY:view | PURCHASE:view | `INVENTORY` | [src/inventory/inventory.controller.ts:119](../src/inventory/inventory.controller.ts:119) |
| `GET` | `/inventory/history` | `PERM` | INVENTORY:view | `INVENTORY` | [src/inventory/inventory.controller.ts:39](../src/inventory/inventory.controller.ts:39) |
| `GET` | `/inventory/purchase-returns` | `PERM` | INVENTORY:view | PURCHASE:view | PRODUCTION:view | FINANCE:view | `INVENTORY` | [src/inventory/purchase-returns.controller.ts:58](../src/inventory/purchase-returns.controller.ts:58) |
| `POST` | `/inventory/purchase-returns` | `PERM` | PURCHASE:create | INVENTORY:create | PRODUCTION:create | `INVENTORY` | [src/inventory/purchase-returns.controller.ts:156](../src/inventory/purchase-returns.controller.ts:156) |
| `DELETE` | `/inventory/purchase-returns/:id` | `PERM` | PURCHASE:delete | INVENTORY:delete | PRODUCTION:delete | `INVENTORY` | [src/inventory/purchase-returns.controller.ts:263](../src/inventory/purchase-returns.controller.ts:263) |
| `GET` | `/inventory/purchase-returns/:id` | `PERM` | INVENTORY:view | PURCHASE:view | PRODUCTION:view | FINANCE:view | `INVENTORY` | [src/inventory/purchase-returns.controller.ts:134](../src/inventory/purchase-returns.controller.ts:134) |
| `PUT` | `/inventory/purchase-returns/:id` | `PERM` | PURCHASE:update | INVENTORY:update | PRODUCTION:update | `INVENTORY` | [src/inventory/purchase-returns.controller.ts:176](../src/inventory/purchase-returns.controller.ts:176) |
| `POST` | `/inventory/purchase-returns/:id/cancel` | `PERM` | PURCHASE:update | INVENTORY:delete | PRODUCTION:update | `INVENTORY` | [src/inventory/purchase-returns.controller.ts:244](../src/inventory/purchase-returns.controller.ts:244) |
| `POST` | `/inventory/purchase-returns/:id/confirm-stock` | `PERM` | INVENTORY:create | `INVENTORY` | [src/inventory/purchase-returns.controller.ts:209](../src/inventory/purchase-returns.controller.ts:209) |
| `POST` | `/inventory/purchase-returns/:id/settle` | `PERM` | FINANCE:create | FINANCE:update | `INVENTORY` | [src/inventory/purchase-returns.controller.ts:227](../src/inventory/purchase-returns.controller.ts:227) |
| `GET` | `/inventory/purchase-returns/:id/settlement-summary` | `PERM` | FINANCE:view | PURCHASE:view | INVENTORY:view | `INVENTORY` | [src/inventory/purchase-returns.controller.ts:119](../src/inventory/purchase-returns.controller.ts:119) |
| `POST` | `/inventory/purchase-returns/:id/submit` | `PERM` | PURCHASE:update | INVENTORY:create | PRODUCTION:update | `INVENTORY` | [src/inventory/purchase-returns.controller.ts:194](../src/inventory/purchase-returns.controller.ts:194) |
| `GET` | `/inventory/purchase-returns/returnable/goods-issue/:issueId` | `PERM` | INVENTORY:view | PRODUCTION:view | PURCHASE:view | FINANCE:view | `INVENTORY` | [src/inventory/purchase-returns.controller.ts:102](../src/inventory/purchase-returns.controller.ts:102) |
| `GET` | `/inventory/purchase-returns/returnable/po/:poId` | `PERM` | INVENTORY:view | PURCHASE:view | FINANCE:view | `INVENTORY` | [src/inventory/purchase-returns.controller.ts:91](../src/inventory/purchase-returns.controller.ts:91) |
| `POST` | `/inventory/reset` | `PERM` | INVENTORY:delete | `INVENTORY` | [src/inventory/inventory.controller.ts:72](../src/inventory/inventory.controller.ts:72) |
| `GET` | `/inventory/sales-returns` | `PERM` | INVENTORY:view | `INVENTORY` | [src/inventory/inventory.controller.ts:287](../src/inventory/inventory.controller.ts:287) |
| `POST` | `/inventory/sales-returns/:id/receive` | `PERM` | INVENTORY:update | `INVENTORY` | [src/inventory/inventory.controller.ts:299](../src/inventory/inventory.controller.ts:299) |
| `GET` | `/inventory/samples/stocks` | `PERM` | INVENTORY:view | `INVENTORY` | [src/inventory/samples/inventory-samples.controller.ts:74](../src/inventory/samples/inventory-samples.controller.ts:74) |
| `GET` | `/inventory/samples/transactions` | `PERM` | INVENTORY:view | `INVENTORY` | [src/inventory/samples/inventory-samples.controller.ts:15](../src/inventory/samples/inventory-samples.controller.ts:15) |
| `POST` | `/inventory/samples/transactions` | `PERM` | INVENTORY:create | `INVENTORY` | [src/inventory/samples/inventory-samples.controller.ts:21](../src/inventory/samples/inventory-samples.controller.ts:21) |
| `DELETE` | `/inventory/samples/transactions/:id` | `PERM` | INVENTORY:delete | `INVENTORY` | [src/inventory/samples/inventory-samples.controller.ts:68](../src/inventory/samples/inventory-samples.controller.ts:68) |
| `GET` | `/inventory/samples/transactions/:id` | `PERM` | INVENTORY:view | `INVENTORY` | [src/inventory/samples/inventory-samples.controller.ts:56](../src/inventory/samples/inventory-samples.controller.ts:56) |
| `PUT` | `/inventory/samples/transactions/:id` | `PERM` | INVENTORY:update | `INVENTORY` | [src/inventory/samples/inventory-samples.controller.ts:39](../src/inventory/samples/inventory-samples.controller.ts:39) |
| `POST` | `/inventory/samples/transactions/:id/confirm` | `PERM` | INVENTORY:create | `INVENTORY` | [src/inventory/samples/inventory-samples.controller.ts:62](../src/inventory/samples/inventory-samples.controller.ts:62) |
| `GET` | `/inventory/shipping-carriers` | `PERM` | INVENTORY:view | `INVENTORY` | [src/inventory/inventory.controller.ts:160](../src/inventory/inventory.controller.ts:160) |
| `POST` | `/inventory/shipping-carriers` | `PERM` | INVENTORY:create | `INVENTORY` | [src/inventory/inventory.controller.ts:166](../src/inventory/inventory.controller.ts:166) |
| `DELETE` | `/inventory/shipping-carriers/:id` | `PERM` | INVENTORY:delete | `INVENTORY` | [src/inventory/inventory.controller.ts:178](../src/inventory/inventory.controller.ts:178) |
| `PUT` | `/inventory/shipping-carriers/:id` | `PERM` | INVENTORY:update | `INVENTORY` | [src/inventory/inventory.controller.ts:172](../src/inventory/inventory.controller.ts:172) |
| `GET` | `/inventory/stocks` | `PERM` | INVENTORY:view | `INVENTORY` | [src/inventory/inventory.controller.ts:45](../src/inventory/inventory.controller.ts:45) |
| `GET` | `/inventory/supplier-stocks/:supplierId` | `PERM` | INVENTORY:view | `INVENTORY` | [src/inventory/inventory.controller.ts:273](../src/inventory/inventory.controller.ts:273) |
| `GET` | `/inventory/supplier-stocks/all` | `PERM` | INVENTORY:view | `INVENTORY` | [src/inventory/inventory.controller.ts:267](../src/inventory/inventory.controller.ts:267) |
| `POST` | `/inventory/transfer` | `PERM` | INVENTORY:create | `INVENTORY` | [src/inventory/inventory.controller.ts:80](../src/inventory/inventory.controller.ts:80) |
| `GET` | `/inventory/vouchers` | `PERM` | INVENTORY:view | `INVENTORY` | [src/inventory/inventory-vouchers.controller.ts:39](../src/inventory/inventory-vouchers.controller.ts:39) |
| `POST` | `/inventory/vouchers` | `PERM` | INVENTORY:create | `INVENTORY` | [src/inventory/inventory-vouchers.controller.ts:77](../src/inventory/inventory-vouchers.controller.ts:77) |
| `DELETE` | `/inventory/vouchers/:id` | `PERM` | INVENTORY:delete | `INVENTORY` | [src/inventory/inventory-vouchers.controller.ts:157](../src/inventory/inventory-vouchers.controller.ts:157) |
| `GET` | `/inventory/vouchers/:id` | `PERM` | INVENTORY:view | `INVENTORY` | [src/inventory/inventory-vouchers.controller.ts:63](../src/inventory/inventory-vouchers.controller.ts:63) |
| `PATCH` | `/inventory/vouchers/:id` | `PERM` | INVENTORY:update | `INVENTORY` | [src/inventory/inventory-vouchers.controller.ts:101](../src/inventory/inventory-vouchers.controller.ts:101) |
| `PUT` | `/inventory/vouchers/:id` | `PERM` | INVENTORY:update | `INVENTORY` | [src/inventory/inventory-vouchers.controller.ts:87](../src/inventory/inventory-vouchers.controller.ts:87) |
| `PATCH` | `/inventory/vouchers/:id/counts` | `PERM` | INVENTORY:update | `INVENTORY` | [src/inventory/inventory-vouchers.controller.ts:115](../src/inventory/inventory-vouchers.controller.ts:115) |
| `POST` | `/inventory/vouchers/:id/post` | `PERM` | INVENTORY:update | `INVENTORY` | [src/inventory/inventory-vouchers.controller.ts:147](../src/inventory/inventory-vouchers.controller.ts:147) |
| `GET` | `/inventory/vouchers/:id/preview` | `PERM` | INVENTORY:view | `INVENTORY` | [src/inventory/inventory-vouchers.controller.ts:70](../src/inventory/inventory-vouchers.controller.ts:70) |
| `POST` | `/inventory/vouchers/:id/resnapshot` | `PERM` | INVENTORY:update | `INVENTORY` | [src/inventory/inventory-vouchers.controller.ts:129](../src/inventory/inventory-vouchers.controller.ts:129) |
| `POST` | `/inventory/vouchers/preview` | `PERM` | INVENTORY:create | `INVENTORY` | [src/inventory/inventory-vouchers.controller.ts:54](../src/inventory/inventory-vouchers.controller.ts:54) |
| `GET` | `/inventory/warehouses` | `PERM` | INVENTORY:view | `INVENTORY` | [src/inventory/warehouses.controller.ts:34](../src/inventory/warehouses.controller.ts:34) |
| `POST` | `/inventory/warehouses` | `PERM` | INVENTORY:create | `INVENTORY` | [src/inventory/warehouses.controller.ts:56](../src/inventory/warehouses.controller.ts:56) |
| `DELETE` | `/inventory/warehouses/:id` | `PERM` | INVENTORY:delete | `INVENTORY` | [src/inventory/warehouses.controller.ts:88](../src/inventory/warehouses.controller.ts:88) |
| `GET` | `/inventory/warehouses/:id` | `PERM` | INVENTORY:view | `INVENTORY` | [src/inventory/warehouses.controller.ts:49](../src/inventory/warehouses.controller.ts:49) |
| `PATCH` | `/inventory/warehouses/:id` | `PERM` | INVENTORY:update | `INVENTORY` | [src/inventory/warehouses.controller.ts:76](../src/inventory/warehouses.controller.ts:76) |
| `PUT` | `/inventory/warehouses/:id` | `PERM` | INVENTORY:update | `INVENTORY` | [src/inventory/warehouses.controller.ts:64](../src/inventory/warehouses.controller.ts:64) |
| `GET` | `/lookups/cash-accounts` | `AUTH` | AUTH | `CORE` | [src/lookups/lookups.controller.ts:89](../src/lookups/lookups.controller.ts:89) |
| `GET` | `/lookups/categories` | `AUTH` | AUTH | `CORE` | [src/lookups/lookups.controller.ts:58](../src/lookups/lookups.controller.ts:58) |
| `GET` | `/lookups/customers` | `AUTH` | AUTH | `CORE` | [src/lookups/lookups.controller.ts:24](../src/lookups/lookups.controller.ts:24) |
| `GET` | `/lookups/employees` | `AUTH` | AUTH | `CORE` | [src/lookups/lookups.controller.ts:53](../src/lookups/lookups.controller.ts:53) |
| `GET` | `/lookups/materials` | `AUTH` | AUTH | `CORE` | [src/lookups/lookups.controller.ts:63](../src/lookups/lookups.controller.ts:63) |
| `GET` | `/lookups/pfos` | `AUTH` | AUTH | `CORE` | [src/lookups/lookups.controller.ts:114](../src/lookups/lookups.controller.ts:114) |
| `GET` | `/lookups/processes` | `AUTH` | AUTH | `CORE` | [src/lookups/lookups.controller.ts:109](../src/lookups/lookups.controller.ts:109) |
| `GET` | `/lookups/products` | `AUTH` | AUTH | `CORE` | [src/lookups/lookups.controller.ts:19](../src/lookups/lookups.controller.ts:19) |
| `GET` | `/lookups/project-tasks` | `AUTH` | AUTH | `CORE` | [src/lookups/lookups.controller.ts:73](../src/lookups/lookups.controller.ts:73) |
| `GET` | `/lookups/projects` | `AUTH` | AUTH | `CORE` | [src/lookups/lookups.controller.ts:68](../src/lookups/lookups.controller.ts:68) |
| `GET` | `/lookups/purchase-orders` | `AUTH` | AUTH | `CORE` | [src/lookups/lookups.controller.ts:104](../src/lookups/lookups.controller.ts:104) |
| `GET` | `/lookups/sales-orders` | `AUTH` | AUTH | `CORE` | [src/lookups/lookups.controller.ts:94](../src/lookups/lookups.controller.ts:94) |
| `GET` | `/lookups/suppliers` | `AUTH` | AUTH | `CORE` | [src/lookups/lookups.controller.ts:29](../src/lookups/lookups.controller.ts:29) |
| `GET` | `/lookups/user-groups` | `AUTH` | AUTH | `CORE` | [src/lookups/lookups.controller.ts:99](../src/lookups/lookups.controller.ts:99) |
| `GET` | `/lookups/users` | `AUTH` | AUTH | `CORE` | [src/lookups/lookups.controller.ts:14](../src/lookups/lookups.controller.ts:14) |
| `GET` | `/lookups/warehouses` | `AUTH` | AUTH | `CORE` | [src/lookups/lookups.controller.ts:38](../src/lookups/lookups.controller.ts:38) |
| `GET` | `/marketing/campaigns` | `PERM` | MARKETING:view | `MARKETING` | [src/marketing/marketing.controller.ts:25](../src/marketing/marketing.controller.ts:25) |
| `POST` | `/marketing/campaigns` | `PERM` | MARKETING:create | `MARKETING` | [src/marketing/marketing.controller.ts:37](../src/marketing/marketing.controller.ts:37) |
| `DELETE` | `/marketing/campaigns/:id` | `PERM` | MARKETING:delete | `MARKETING` | [src/marketing/marketing.controller.ts:61](../src/marketing/marketing.controller.ts:61) |
| `GET` | `/marketing/campaigns/:id` | `PERM` | MARKETING:view | `MARKETING` | [src/marketing/marketing.controller.ts:31](../src/marketing/marketing.controller.ts:31) |
| `PUT` | `/marketing/campaigns/:id` | `PERM` | MARKETING:update | `MARKETING` | [src/marketing/marketing.controller.ts:43](../src/marketing/marketing.controller.ts:43) |
| `PUT` | `/marketing/campaigns/:id/status` | `PERM` | MARKETING:update | `MARKETING` | [src/marketing/marketing.controller.ts:52](../src/marketing/marketing.controller.ts:52) |
| `GET` | `/marketing/dashboard` | `PERM` | MARKETING:view | `MARKETING` | [src/marketing/marketing.controller.ts:17](../src/marketing/marketing.controller.ts:17) |
| `GET` | `/marketing/segments` | `PERM` | MARKETING:view | `MARKETING` | [src/marketing/marketing.controller.ts:70](../src/marketing/marketing.controller.ts:70) |
| `POST` | `/marketing/segments` | `PERM` | MARKETING:create | `MARKETING` | [src/marketing/marketing.controller.ts:95](../src/marketing/marketing.controller.ts:95) |
| `DELETE` | `/marketing/segments/:id` | `PERM` | MARKETING:delete | `MARKETING` | [src/marketing/marketing.controller.ts:110](../src/marketing/marketing.controller.ts:110) |
| `GET` | `/marketing/segments/:id` | `PERM` | MARKETING:view | `MARKETING` | [src/marketing/marketing.controller.ts:76](../src/marketing/marketing.controller.ts:76) |
| `PUT` | `/marketing/segments/:id` | `PERM` | MARKETING:update | `MARKETING` | [src/marketing/marketing.controller.ts:101](../src/marketing/marketing.controller.ts:101) |
| `POST` | `/marketing/segments/:id/calculate` | `PERM` | MARKETING:view | `MARKETING` | [src/marketing/marketing.controller.ts:88](../src/marketing/marketing.controller.ts:88) |
| `GET` | `/marketing/segments/:id/customers` | `PERM` | MARKETING:view | `MARKETING` | [src/marketing/marketing.controller.ts:82](../src/marketing/marketing.controller.ts:82) |
| `GET` | `/marketing/workflows` | `PERM` | MARKETING:view | `MARKETING` | [src/marketing/marketing.controller.ts:119](../src/marketing/marketing.controller.ts:119) |
| `POST` | `/marketing/workflows` | `PERM` | MARKETING:create | `MARKETING` | [src/marketing/marketing.controller.ts:131](../src/marketing/marketing.controller.ts:131) |
| `DELETE` | `/marketing/workflows/:id` | `PERM` | MARKETING:delete | `MARKETING` | [src/marketing/marketing.controller.ts:155](../src/marketing/marketing.controller.ts:155) |
| `GET` | `/marketing/workflows/:id` | `PERM` | MARKETING:view | `MARKETING` | [src/marketing/marketing.controller.ts:125](../src/marketing/marketing.controller.ts:125) |
| `PUT` | `/marketing/workflows/:id` | `PERM` | MARKETING:update | `MARKETING` | [src/marketing/marketing.controller.ts:137](../src/marketing/marketing.controller.ts:137) |
| `PUT` | `/marketing/workflows/:id/status` | `PERM` | MARKETING:update | `MARKETING` | [src/marketing/marketing.controller.ts:146](../src/marketing/marketing.controller.ts:146) |
| `GET` | `/materials` | `PERM` | INVENTORY:view | PURCHASE:view | `INVENTORY` | [src/materials/materials.controller.ts:17](../src/materials/materials.controller.ts:17) |
| `POST` | `/materials` | `PERM` | INVENTORY:create | `INVENTORY` | [src/materials/materials.controller.ts:21](../src/materials/materials.controller.ts:21) |
| `DELETE` | `/materials/:id` | `PERM` | INVENTORY:delete | `INVENTORY` | [src/materials/materials.controller.ts:29](../src/materials/materials.controller.ts:29) |
| `PUT` | `/materials/:id` | `PERM` | INVENTORY:update | `INVENTORY` | [src/materials/materials.controller.ts:25](../src/materials/materials.controller.ts:25) |
| `GET` | `/me/entitlements` | `AUTH` | AUTH | `CORE` | [src/common/packages/me-entitlements.controller.ts:59](../src/common/packages/me-entitlements.controller.ts:59) |
| `GET` | `/notifications` | `AUTH` | AUTH | `CORE` | [src/notifications/notifications.controller.ts:90](../src/notifications/notifications.controller.ts:90) |
| `POST` | `/notifications/:id/read` | `AUTH` | AUTH | `CORE` | [src/notifications/notifications.controller.ts:95](../src/notifications/notifications.controller.ts:95) |
| `POST` | `/notifications/read-all` | `AUTH` | AUTH | `CORE` | [src/notifications/notifications.controller.ts:101](../src/notifications/notifications.controller.ts:101) |
| `GET` | `/notifications/stream` | `AUTH` | AUTH | `CORE` | [src/notifications/notifications.controller.ts:31](../src/notifications/notifications.controller.ts:31) |
| `GET` | `/planning` | `PERM` | PRODUCTION:view | `PRODUCTION` | [src/planning/planning.controller.ts:33](../src/planning/planning.controller.ts:33) |
| `GET` | `/planning/:id/booking-items` | `PERM` | PRODUCTION:view | `PRODUCTION` | [src/planning/planning.controller.ts:200](../src/planning/planning.controller.ts:200) |
| `POST` | `/planning/:id/confirm-bookings` | `PERM` | PRODUCTION:update | `PRODUCTION` | [src/planning/planning.controller.ts:202](../src/planning/planning.controller.ts:202) |
| `GET` | `/planning/booking-stats` | `PERM` | PRODUCTION:view | `PRODUCTION` | [src/planning/planning.controller.ts:37](../src/planning/planning.controller.ts:37) |
| `GET` | `/planning/bookings` | `PERM` | PRODUCTION:view | `PRODUCTION` | [src/planning/planning.controller.ts:39](../src/planning/planning.controller.ts:39) |
| `POST` | `/planning/bookings/:itemId/revert` | `PERM` | PRODUCTION:update | `PRODUCTION` | [src/planning/planning.controller.ts:204](../src/planning/planning.controller.ts:204) |
| `GET` | `/planning/bookings/:sku` | `PERM` | PRODUCTION:view | `PRODUCTION` | [src/planning/planning.controller.ts:41](../src/planning/planning.controller.ts:41) |
| `GET` | `/planning/demand/gc` | `PERM` | PRODUCTION:view | `PRODUCTION` | [src/planning/planning.controller.ts:55](../src/planning/planning.controller.ts:55) |
| `GET` | `/planning/demand/npl` | `PERM` | PRODUCTION:view | `PRODUCTION` | [src/planning/planning.controller.ts:49](../src/planning/planning.controller.ts:49) |
| `GET` | `/planning/gantt` | `PERM` | PRODUCTION:view | `PRODUCTION` | [src/planning/planning.controller.ts:43](../src/planning/planning.controller.ts:43) |
| `DELETE` | `/planning/pfo/:id` | `PERM` | PRODUCTION:delete | `PRODUCTION` | [src/planning/planning.controller.ts:95](../src/planning/planning.controller.ts:95) |
| `GET` | `/planning/pfo/:id` | `PERM` | PRODUCTION:view | PURCHASE:view | `PRODUCTION` | [src/planning/planning.controller.ts:89](../src/planning/planning.controller.ts:89) |
| `POST` | `/planning/pfo/:id/assign-vendor` | `PERM` | PRODUCTION:create | `PRODUCTION` | [src/planning/planning.controller.ts:149](../src/planning/planning.controller.ts:149) |
| `POST` | `/planning/pfo/:id/calculate-bom` | `PERM` | PRODUCTION:update | `PRODUCTION` | [src/planning/planning.controller.ts:126](../src/planning/planning.controller.ts:126) |
| `PUT` | `/planning/pfo/:id/custom-quantities` | `PERM` | PRODUCTION:update | `PRODUCTION` | [src/planning/planning.controller.ts:113](../src/planning/planning.controller.ts:113) |
| `POST` | `/planning/pfo/:id/generate-pos` | `PERM` | PRODUCTION:create | `PRODUCTION` | [src/planning/planning.controller.ts:162](../src/planning/planning.controller.ts:162) |
| `POST` | `/planning/pfo/:id/milestone` | `PERM` | PRODUCTION:create | `PRODUCTION` | [src/planning/planning.controller.ts:181](../src/planning/planning.controller.ts:181) |
| `GET` | `/planning/pfo/:id/pos` | `PERM` | PRODUCTION:view | `PRODUCTION` | [src/planning/planning.controller.ts:168](../src/planning/planning.controller.ts:168) |
| `GET` | `/planning/pfo/:id/preview-btp` | `PERM` | PRODUCTION:view | `PRODUCTION` | [src/planning/planning.controller.ts:120](../src/planning/planning.controller.ts:120) |
| `POST` | `/planning/pfo/:id/process-routing` | `PERM` | PRODUCTION:create | `PRODUCTION` | [src/planning/planning.controller.ts:155](../src/planning/planning.controller.ts:155) |
| `GET` | `/planning/pfo/:id/pxks` | `PERM` | PRODUCTION:view | `PRODUCTION` | [src/planning/planning.controller.ts:174](../src/planning/planning.controller.ts:174) |
| `GET` | `/planning/pfo/:id/qc` | `PERM` | PRODUCTION:view | `PRODUCTION` | [src/planning/planning.controller.ts:187](../src/planning/planning.controller.ts:187) |
| `POST` | `/planning/pfo/:id/qc` | `PERM` | PRODUCTION:create | `PRODUCTION` | [src/planning/planning.controller.ts:193](../src/planning/planning.controller.ts:193) |
| `PUT` | `/planning/pfo/:id/quantity` | `PERM` | PRODUCTION:update | `PRODUCTION` | [src/planning/planning.controller.ts:107](../src/planning/planning.controller.ts:107) |
| `POST` | `/planning/pfo/:id/request-material` | `PERM` | PRODUCTION:create | `PRODUCTION` | [src/planning/planning.controller.ts:142](../src/planning/planning.controller.ts:142) |
| `POST` | `/planning/pfo/:id/save-requirements` | `PERM` | PRODUCTION:create | `PRODUCTION` | [src/planning/planning.controller.ts:136](../src/planning/planning.controller.ts:136) |
| `PUT` | `/planning/pfo/:id/status` | `PERM` | PRODUCTION:update | `PRODUCTION` | [src/planning/planning.controller.ts:101](../src/planning/planning.controller.ts:101) |
| `POST` | `/planning/pfo/generate` | `PERM` | PRODUCTION:create | `PRODUCTION` | [src/planning/planning.controller.ts:67](../src/planning/planning.controller.ts:67) |
| `POST` | `/planning/pfo/material-issue/:reqId` | `PERM` | PRODUCTION:create | `PRODUCTION` | [src/planning/planning.controller.ts:78](../src/planning/planning.controller.ts:78) |
| `GET` | `/planning/pfo/suggestions` | `PERM` | PRODUCTION:view | `PRODUCTION` | [src/planning/planning.controller.ts:61](../src/planning/planning.controller.ts:61) |
| `GET` | `/planning/suggestion` | `PERM` | PRODUCTION:view | `PRODUCTION` | [src/planning/planning.controller.ts:35](../src/planning/planning.controller.ts:35) |
| `POST` | `/planning/sync-booking-stock` | `PERM` | PRODUCTION:create | `PRODUCTION` | [src/planning/planning.controller.ts:45](../src/planning/planning.controller.ts:45) |
| `GET` | `/processes` | `PERM` | PRODUCTION:view | `PRODUCTION` | [src/processes/processes.controller.ts:12](../src/processes/processes.controller.ts:12) |
| `POST` | `/processes` | `PERM` | PRODUCTION:create | `PRODUCTION` | [src/processes/processes.controller.ts:14](../src/processes/processes.controller.ts:14) |
| `DELETE` | `/processes/:id` | `PERM` | PRODUCTION:delete | `PRODUCTION` | [src/processes/processes.controller.ts:18](../src/processes/processes.controller.ts:18) |
| `PUT` | `/processes/:id` | `PERM` | PRODUCTION:update | `PRODUCTION` | [src/processes/processes.controller.ts:16](../src/processes/processes.controller.ts:16) |
| `POST` | `/processes/seed` | `PERM` | PRODUCTION:create | `PRODUCTION` | [src/processes/processes.controller.ts:21](../src/processes/processes.controller.ts:21) |
| `GET` | `/production/assignments` | `PERM` | PRODUCTION:view | `PRODUCTION` | [src/production/production.controller.ts:159](../src/production/production.controller.ts:159) |
| `POST` | `/production/assignments` | `PERM` | PRODUCTION:create | `PRODUCTION` | [src/production/production.controller.ts:153](../src/production/production.controller.ts:153) |
| `DELETE` | `/production/assignments/:id` | `PERM` | PRODUCTION:delete | `PRODUCTION` | [src/production/production.controller.ts:185](../src/production/production.controller.ts:185) |
| `GET` | `/production/assignments/:id` | `PERM` | PRODUCTION:view | `PRODUCTION` | [src/production/production.controller.ts:173](../src/production/production.controller.ts:173) |
| `PUT` | `/production/assignments/:id` | `PERM` | PRODUCTION:update | `PRODUCTION` | [src/production/production.controller.ts:179](../src/production/production.controller.ts:179) |
| `GET` | `/production/orders` | `PERM` | PRODUCTION:view | `PRODUCTION` | [src/production/production.controller.ts:48](../src/production/production.controller.ts:48) |
| `POST` | `/production/orders` | `PERM` | PRODUCTION:create | `PRODUCTION` | [src/production/production.controller.ts:42](../src/production/production.controller.ts:42) |
| `GET` | `/production/orders/:id` | `PERM` | PRODUCTION:view | `PRODUCTION` | [src/production/production.controller.ts:54](../src/production/production.controller.ts:54) |
| `POST` | `/production/orders/:id/complete` | `PERM` | PRODUCTION:create | `PRODUCTION` | [src/production/production.controller.ts:105](../src/production/production.controller.ts:105) |
| `GET` | `/production/orders/:id/completion-preview` | `PERM` | PRODUCTION:view | `PRODUCTION` | [src/production/production.controller.ts:99](../src/production/production.controller.ts:99) |
| `GET` | `/production/orders/:id/consumptions` | `PERM` | PRODUCTION:view | `PRODUCTION` | [src/production/production.controller.ts:66](../src/production/production.controller.ts:66) |
| `POST` | `/production/orders/:id/consumptions` | `PERM` | PRODUCTION:create | `PRODUCTION` | [src/production/production.controller.ts:80](../src/production/production.controller.ts:80) |
| `POST` | `/production/orders/:id/start` | `PERM` | PRODUCTION:create | `PRODUCTION` | [src/production/production.controller.ts:60](../src/production/production.controller.ts:60) |
| `DELETE` | `/production/steps/:stepId` | `PERM` | PRODUCTION:delete | `PRODUCTION` | [src/production/production.controller.ts:143](../src/production/production.controller.ts:143) |
| `PUT` | `/production/steps/:stepId/status` | `PERM` | PRODUCTION:update | `PRODUCTION` | [src/production/production.controller.ts:137](../src/production/production.controller.ts:137) |
| `GET` | `/production/work-orders/:id` | `PERM` | PRODUCTION:view | `PRODUCTION` | [src/production/production.controller.ts:131](../src/production/production.controller.ts:131) |
| `GET` | `/production/work-orders/plan/:pfoId` | `PERM` | PRODUCTION:view | `PRODUCTION` | [src/production/production.controller.ts:125](../src/production/production.controller.ts:125) |
| `GET` | `/products` | `PERM` | PRODUCT:view | PURCHASE:view | PRODUCTION:view | SALES:view | INVENTORY:view | `CORE` | [src/products/products.controller.ts:59](../src/products/products.controller.ts:59) |
| `POST` | `/products` | `PERM` | PRODUCT:create | `CORE` | [src/products/products.controller.ts:122](../src/products/products.controller.ts:122) |
| `DELETE` | `/products/:id` | `PERM` | PRODUCT:delete | `CORE` | [src/products/products.controller.ts:160](../src/products/products.controller.ts:160) |
| `GET` | `/products/:id` | `PERM` | PRODUCT:view | PURCHASE:view | PRODUCTION:view | SALES:view | INVENTORY:view | `CORE` | [src/products/products.controller.ts:90](../src/products/products.controller.ts:90) |
| `PUT` | `/products/:id` | `PERM` | PRODUCT:update | `CORE` | [src/products/products.controller.ts:141](../src/products/products.controller.ts:141) |
| `POST` | `/products/:id/boms` | `PERM` | PRODUCT:update | `CORE` | [src/products/products.controller.ts:233](../src/products/products.controller.ts:233) |
| `POST` | `/products/:id/components` | `PERM` | PRODUCT:create | `CORE` | [src/products/products.controller.ts:274](../src/products/products.controller.ts:274) |
| `GET` | `/products/:id/logistics` | `PERM` | PRODUCT:view | `CORE` | [src/products/products.controller.ts:183](../src/products/products.controller.ts:183) |
| `POST` | `/products/:id/logistics` | `PERM` | PRODUCT:update | `CORE` | [src/products/products.controller.ts:185](../src/products/products.controller.ts:185) |
| `GET` | `/products/:id/pattern` | `PERM` | PRODUCT:view | `CORE` | [src/products/products.controller.ts:189](../src/products/products.controller.ts:189) |
| `POST` | `/products/:id/pattern` | `PERM` | PRODUCT:update | `CORE` | [src/products/products.controller.ts:191](../src/products/products.controller.ts:191) |
| `GET` | `/products/:id/routings` | `PERM` | PRODUCT:view | PRODUCTION:view | PURCHASE:view | `CORE` | [src/products/products.controller.ts:169](../src/products/products.controller.ts:169) |
| `POST` | `/products/:id/routings` | `PERM` | PRODUCT:update | `CORE` | [src/products/products.controller.ts:180](../src/products/products.controller.ts:180) |
| `GET` | `/products/:id/sales-history` | `PERM` | PRODUCT:view | `CORE` | [src/products/products.controller.ts:331](../src/products/products.controller.ts:331) |
| `POST` | `/products/:id/sync-variants` | `PERM` | PRODUCT:create | `CORE` | [src/products/products.controller.ts:236](../src/products/products.controller.ts:236) |
| `GET` | `/products/:id/website-config` | `PERM` | PRODUCT:view | `WEBSITE` | [src/products/products.controller.ts:195](../src/products/products.controller.ts:195) |
| `POST` | `/products/:id/website-config` | `PERM` | PRODUCT:update | `WEBSITE` | [src/products/products.controller.ts:198](../src/products/products.controller.ts:198) |
| `GET` | `/products/:sku/boms` | `PERM` | PRODUCT:view | PURCHASE:view | PRODUCTION:view | SALES:view | INVENTORY:view | `CORE` | [src/products/products.controller.ts:203](../src/products/products.controller.ts:203) |
| `POST` | `/products/calculate-all-costs` | `PERM` | PRODUCT:update | `CORE` | [src/products/products.controller.ts:324](../src/products/products.controller.ts:324) |
| `GET` | `/products/calculate-cost/:sku` | `PERM` | PRODUCT:view | PRODUCTION:view | `CORE` | [src/products/products.controller.ts:304](../src/products/products.controller.ts:304) |
| `POST` | `/products/calculate-cost/:sku` | `PERM` | PRODUCT:update | `CORE` | [src/products/products.controller.ts:314](../src/products/products.controller.ts:314) |
| `GET` | `/products/combo/:sku` | `PERM` | PRODUCT:view | PURCHASE:view | PRODUCTION:view | SALES:view | INVENTORY:view | `CORE` | [src/products/products.controller.ts:239](../src/products/products.controller.ts:239) |
| `POST` | `/products/combo/add` | `PERM` | PRODUCT:create | `CORE` | [src/products/products.controller.ts:269](../src/products/products.controller.ts:269) |
| `DELETE` | `/products/combo/item/:id` | `PERM` | PRODUCT:delete | `CORE` | [src/products/products.controller.ts:271](../src/products/products.controller.ts:271) |
| `POST` | `/products/copy-bom` | `PERM` | PRODUCT:create | `CORE` | [src/products/products.controller.ts:280](../src/products/products.controller.ts:280) |
| `POST` | `/products/copy-logistics` | `PERM` | PRODUCT:create | `CORE` | [src/products/products.controller.ts:292](../src/products/products.controller.ts:292) |
| `POST` | `/products/copy-routings` | `PERM` | PRODUCT:create | `CORE` | [src/products/products.controller.ts:286](../src/products/products.controller.ts:286) |
| `POST` | `/products/copy-semi-finished` | `PERM` | PRODUCT:create | `CORE` | [src/products/products.controller.ts:298](../src/products/products.controller.ts:298) |
| `POST` | `/products/create-variant` | `PERM` | PRODUCT:create | `CORE` | [src/products/products.controller.ts:163](../src/products/products.controller.ts:163) |
| `GET` | `/products/packing-specs` | `PERM` | PRODUCT:view | `CORE` | [src/products/products.controller.ts:27](../src/products/products.controller.ts:27) |
| `POST` | `/products/packing-specs` | `PERM` | PRODUCT:create | `CORE` | [src/products/products.controller.ts:37](../src/products/products.controller.ts:37) |
| `DELETE` | `/products/packing-specs/:id` | `PERM` | PRODUCT:delete | `CORE` | [src/products/products.controller.ts:51](../src/products/products.controller.ts:51) |
| `PUT` | `/products/packing-specs/:id` | `PERM` | PRODUCT:update | `CORE` | [src/products/products.controller.ts:44](../src/products/products.controller.ts:44) |
| `GET` | `/projects` | `PERM` | PROJECTS:view | `PROJECTS` | [src/projects/projects.controller.ts:36](../src/projects/projects.controller.ts:36) |
| `POST` | `/projects` | `PERM` | PROJECTS:create | `PROJECTS` | [src/projects/projects.controller.ts:50](../src/projects/projects.controller.ts:50) |
| `DELETE` | `/projects/:id` | `PERM` | PROJECTS:delete | `PROJECTS` | [src/projects/projects.controller.ts:64](../src/projects/projects.controller.ts:64) |
| `GET` | `/projects/:id` | `PERM` | PROJECTS:view | `PROJECTS` | [src/projects/projects.controller.ts:43](../src/projects/projects.controller.ts:43) |
| `PUT` | `/projects/:id` | `PERM` | PROJECTS:update | `PROJECTS` | [src/projects/projects.controller.ts:57](../src/projects/projects.controller.ts:57) |
| `GET` | `/projects/:id/cost-summary` | `PERM` | PROJECTS:view | `PROJECTS` | [src/projects/projects.controller.ts:80](../src/projects/projects.controller.ts:80) |
| `POST` | `/projects/:id/milestones` | `PERM` | PROJECTS:create | `PROJECTS` | [src/projects/projects.controller.ts:88](../src/projects/projects.controller.ts:88) |
| `POST` | `/projects/from-so/:soId` | `PERM` | PROJECTS:create | `PROJECTS` | [src/projects/projects.controller.ts:72](../src/projects/projects.controller.ts:72) |
| `DELETE` | `/projects/milestones/:milestoneId` | `PERM` | PROJECTS:delete | `PROJECTS` | [src/projects/projects.controller.ts:106](../src/projects/projects.controller.ts:106) |
| `PUT` | `/projects/milestones/:milestoneId` | `PERM` | PROJECTS:update | `PROJECTS` | [src/projects/projects.controller.ts:95](../src/projects/projects.controller.ts:95) |
| `GET` | `/proxy-image` | `AUTH` | AUTH | `CORE` | [src/app.controller.ts:41](../src/app.controller.ts:41) |
| `POST` | `/public/analytics/ping` | `PUBLIC` | - | `MARKETING` | [src/analytics/analytics.controller.ts:30](../src/analytics/analytics.controller.ts:30) |
| `GET` | `/public/analytics/stats` | `PERM` | CMS:view | `MARKETING` | [src/analytics/analytics.controller.ts:78](../src/analytics/analytics.controller.ts:78) |
| `GET` | `/public/analytics/visitors` | `PERM` | CMS:view | `MARKETING` | [src/analytics/analytics.controller.ts:84](../src/analytics/analytics.controller.ts:84) |
| `GET` | `/public/meta` | `PUBLIC` | - | `core` | [src/public/public.controller.ts:44](../src/public/public.controller.ts:44) |
| `POST` | `/public/portal/custom-order/:slug` | `PUBLIC` | - | `SALES` | [src/public/portal.controller.ts:695](../src/public/portal.controller.ts:695) |
| `GET` | `/public/portal/dashboard/:slug` | `PUBLIC` | - | `SALES` | [src/public/portal.controller.ts:307](../src/public/portal.controller.ts:307) |
| `GET` | `/public/portal/product-stats/:slug` | `PUBLIC` | - | `SALES` | [src/public/portal.controller.ts:629](../src/public/portal.controller.ts:629) |
| `GET` | `/public/portal/promotion/:slug/:id` | `PUBLIC` | - | `SALES` | [src/public/portal.controller.ts:516](../src/public/portal.controller.ts:516) |
| `POST` | `/public/portal/promotion/:slug/:id/order` | `PUBLIC` | - | `SALES` | [src/public/portal.controller.ts:544](../src/public/portal.controller.ts:544) |
| `GET` | `/public/portal/quote/:uuid` | `PUBLIC` | - | `SALES` | [src/public/public.controller.ts:178](../src/public/public.controller.ts:178) |
| `POST` | `/public/portal/quote/:uuid/action` | `PUBLIC` | - | `SALES` | [src/public/public.controller.ts:358](../src/public/public.controller.ts:358) |
| `POST` | `/public/portal/quote/:uuid/comment` | `PUBLIC` | - | `SALES` | [src/public/public.controller.ts:386](../src/public/public.controller.ts:386) |
| `DELETE` | `/public/portal/quote/:uuid/comment/:commentId` | `PUBLIC` | - | `SALES` | [src/public/public.controller.ts:395](../src/public/public.controller.ts:395) |
| `POST` | `/public/portal/reorder/:slug` | `PUBLIC` | - | `SALES` | [src/public/portal.controller.ts:418](../src/public/portal.controller.ts:418) |
| `POST` | `/public/portal/request-otp` | `PUBLIC` | - | `SALES` | [src/public/portal.controller.ts:75](../src/public/portal.controller.ts:75) |
| `GET` | `/public/portal/validate-token` | `PUBLIC` | - | `SALES` | [src/public/portal.controller.ts:496](../src/public/portal.controller.ts:496) |
| `POST` | `/public/portal/verify-otp` | `PUBLIC` | - | `SALES` | [src/public/portal.controller.ts:190](../src/public/portal.controller.ts:190) |
| `GET` | `/public/proxy-image` | `AUTH` | AUTH | `core` | [src/public/public.controller.ts:405](../src/public/public.controller.ts:405) |
| `POST` | `/public/recruitment/apply` | `PUBLIC` | - | `HR` | [src/public/public.controller.ts:77](../src/public/public.controller.ts:77) |
| `GET` | `/public/recruitment/jobs` | `PUBLIC` | - | `HR` | [src/public/public.controller.ts:57](../src/public/public.controller.ts:57) |
| `GET` | `/public/recruitment/jobs/:slug` | `PUBLIC` | - | `HR` | [src/public/public.controller.ts:66](../src/public/public.controller.ts:66) |
| `GET` | `/public/recruitment/portal/:token` | `PUBLIC` | - | `HR` | [src/public/public.controller.ts:112](../src/public/public.controller.ts:112) |
| `POST` | `/public/recruitment/portal/:token/submit-assessment` | `PUBLIC` | - | `HR` | [src/public/public.controller.ts:152](../src/public/public.controller.ts:152) |
| `GET` | `/purchasing` | `PERM` | PURCHASE:view | `INVENTORY` | [src/purchasing/purchasing.controller.ts:28](../src/purchasing/purchasing.controller.ts:28) |
| `POST` | `/purchasing` | `PERM` | PURCHASE:create | `INVENTORY` | [src/purchasing/purchasing.controller.ts:24](../src/purchasing/purchasing.controller.ts:24) |
| `DELETE` | `/purchasing/:id` | `PERM` | PURCHASE:delete | `INVENTORY` | [src/purchasing/purchasing.controller.ts:78](../src/purchasing/purchasing.controller.ts:78) |
| `GET` | `/purchasing/:id` | `PERM` | PURCHASE:view | `INVENTORY` | [src/purchasing/purchasing.controller.ts:47](../src/purchasing/purchasing.controller.ts:47) |
| `PUT` | `/purchasing/:id` | `PERM` | PURCHASE:update | `INVENTORY` | [src/purchasing/purchasing.controller.ts:67](../src/purchasing/purchasing.controller.ts:67) |
| `POST` | `/purchasing/:id/goods-receipt-draft` | `PERM` | PURCHASE:update | `INVENTORY` | [src/purchasing/purchasing.controller.ts:97](../src/purchasing/purchasing.controller.ts:97) |
| `GET` | `/purchasing/:id/outsourcing-materials` | `PERM` | PURCHASE:view | `INVENTORY` | [src/purchasing/purchasing.controller.ts:86](../src/purchasing/purchasing.controller.ts:86) |
| `GET` | `/purchasing/:id/payment-history` | `PERM` | FINANCE:view | `INVENTORY` | [src/purchasing/purchasing.controller.ts:51](../src/purchasing/purchasing.controller.ts:51) |
| `GET` | `/purchasing/:id/payment-summary` | `PERM` | PURCHASE:view | FINANCE:view | `INVENTORY` | [src/purchasing/purchasing.controller.ts:62](../src/purchasing/purchasing.controller.ts:62) |
| `POST` | `/purchasing/:id/receive` | `PERM` | PURCHASE:create | `INVENTORY` | [src/purchasing/purchasing.controller.ts:93](../src/purchasing/purchasing.controller.ts:93) |
| `GET` | `/purchasing/:id/reversal-balance` | `PERM` | PURCHASE:view | `INVENTORY` | [src/purchasing/purchasing.controller.ts:56](../src/purchasing/purchasing.controller.ts:56) |
| `GET` | `/purchasing/available-for-pooling` | `PERM` | PURCHASE:view | `INVENTORY` | [src/purchasing/purchasing.controller.ts:37](../src/purchasing/purchasing.controller.ts:37) |
| `POST` | `/purchasing/batch-delete` | `PERM` | PURCHASE:create | `INVENTORY` | [src/purchasing/purchasing.controller.ts:72](../src/purchasing/purchasing.controller.ts:72) |
| `POST` | `/purchasing/create-pooled` | `PERM` | PURCHASE:create | `INVENTORY` | [src/purchasing/purchasing.controller.ts:41](../src/purchasing/purchasing.controller.ts:41) |
| `GET` | `/purchasing/pooled/:id/aggregate` | `PERM` | PURCHASE:view | `INVENTORY` | [src/purchasing/purchasing.controller.ts:43](../src/purchasing/purchasing.controller.ts:43) |
| `DELETE` | `/purchasing/pooled/all` | `PERM` | PURCHASE:delete | `INVENTORY` | [src/purchasing/purchasing.controller.ts:39](../src/purchasing/purchasing.controller.ts:39) |
| `GET` | `/purchasing/portal/:uuid` | `PUBLIC` | - | `INVENTORY` | [src/purchasing/purchasing.controller.ts:106](../src/purchasing/purchasing.controller.ts:106) |
| `POST` | `/purchasing/portal/:uuid/action` | `PUBLIC` | - | `INVENTORY` | [src/purchasing/purchasing.controller.ts:111](../src/purchasing/purchasing.controller.ts:111) |
| `GET` | `/purchasing/requirements` | `PERM` | PURCHASE:view | `INVENTORY` | [src/purchasing/purchasing.controller.ts:32](../src/purchasing/purchasing.controller.ts:32) |
| `GET` | `/purchasing/supplier-portal/:uuid` | `PUBLIC` | - | `INVENTORY` | [src/purchasing/purchasing.controller.ts:119](../src/purchasing/purchasing.controller.ts:119) |
| `GET` | `/purchasing/supplier-portal/:uuid/outsourcing-materials/:poId` | `PUBLIC` | - | `INVENTORY` | [src/purchasing/purchasing.controller.ts:124](../src/purchasing/purchasing.controller.ts:124) |
| `GET` | `/qc` | `PERM` | PRODUCTION:view | `PRODUCTION` | [src/qc/qc.controller.ts:21](../src/qc/qc.controller.ts:21) |
| `POST` | `/qc` | `PERM` | PRODUCTION:create | `PRODUCTION` | [src/qc/qc.controller.ts:15](../src/qc/qc.controller.ts:15) |
| `DELETE` | `/qc/:id` | `PERM` | PRODUCTION:delete | `PRODUCTION` | [src/qc/qc.controller.ts:81](../src/qc/qc.controller.ts:81) |
| `GET` | `/qc/:id` | `PERM` | PRODUCTION:view | `PRODUCTION` | [src/qc/qc.controller.ts:49](../src/qc/qc.controller.ts:49) |
| `POST` | `/qc/:id/complete` | `PERM` | PRODUCTION:create | `PRODUCTION` | [src/qc/qc.controller.ts:62](../src/qc/qc.controller.ts:62) |
| `POST` | `/qc/:id/defects` | `PERM` | PRODUCTION:create | `PRODUCTION` | [src/qc/qc.controller.ts:69](../src/qc/qc.controller.ts:69) |
| `POST` | `/qc/:id/start` | `PERM` | PRODUCTION:create | `PRODUCTION` | [src/qc/qc.controller.ts:56](../src/qc/qc.controller.ts:56) |
| `DELETE` | `/qc/defects/:defectId` | `PERM` | PRODUCTION:delete | `PRODUCTION` | [src/qc/qc.controller.ts:75](../src/qc/qc.controller.ts:75) |
| `GET` | `/qc/summary` | `PERM` | PRODUCTION:view | `PRODUCTION` | [src/qc/qc.controller.ts:37](../src/qc/qc.controller.ts:37) |
| `GET` | `/qc/supplier/:id/report` | `PERM` | PRODUCTION:view | `PRODUCTION` | [src/qc/qc.controller.ts:43](../src/qc/qc.controller.ts:43) |
| `GET` | `/rbac/mode` | `PERM` | SYSTEM:view | `CORE` | [src/auth/rbac.controller.ts:28](../src/auth/rbac.controller.ts:28) |
| `PUT` | `/rbac/mode` | `PERM` | SYSTEM:update | `CORE` | [src/auth/rbac.controller.ts:35](../src/auth/rbac.controller.ts:35) |
| `GET` | `/rbac/readiness` | `PERM` | SYSTEM:view | `CORE` | [src/auth/rbac.controller.ts:43](../src/auth/rbac.controller.ts:43) |
| `GET` | `/rbac/report` | `PERM` | SYSTEM:view | `CORE` | [src/auth/rbac.controller.ts:51](../src/auth/rbac.controller.ts:51) |
| `GET` | `/rbac/unclassified` | `PERM` | SYSTEM:view | `CORE` | [src/auth/rbac.controller.ts:63](../src/auth/rbac.controller.ts:63) |
| `GET` | `/sales` | `PERM` | SALES:view | `SALES` | [src/sales/sales.controller.ts:292](../src/sales/sales.controller.ts:292) |
| `POST` | `/sales` | `PERM` | SALES:create | `SALES` | [src/sales/sales.controller.ts:287](../src/sales/sales.controller.ts:287) |
| `GET` | `/sales/:code/payment-history` | `PERM` | FINANCE:view | `SALES` | [src/sales/sales.controller.ts:186](../src/sales/sales.controller.ts:186) |
| `GET` | `/sales/:code/payment-summary` | `PERM` | SALES:view | FINANCE:view | `SALES` | [src/sales/sales.controller.ts:191](../src/sales/sales.controller.ts:191) |
| `GET` | `/sales/:code/payments` | `PERM` | FINANCE:view | `SALES` | [src/sales/sales.controller.ts:181](../src/sales/sales.controller.ts:181) |
| `DELETE` | `/sales/:id` | `PERM` | SALES:delete | `SALES` | [src/sales/sales.controller.ts:373](../src/sales/sales.controller.ts:373) |
| `PUT` | `/sales/:id` | `PERM` | SALES:update | `SALES` | [src/sales/sales.controller.ts:307](../src/sales/sales.controller.ts:307) |
| `GET` | `/sales/:id/activities` | `PERM` | SALES:view | `SALES` | [src/sales/sales.controller.ts:163](../src/sales/sales.controller.ts:163) |
| `POST` | `/sales/:id/approve-samples` | `PERM` | SALES:create | `SALES` | [src/sales/sales.controller.ts:343](../src/sales/sales.controller.ts:343) |
| `PUT` | `/sales/:id/bod-follow-up` | `PERM` | SALES:update | `SALES` | [src/sales/sales.controller.ts:327](../src/sales/sales.controller.ts:327) |
| `POST` | `/sales/:id/book-items` | `PERM` | SALES:create | `SALES` | [src/sales/sales.controller.ts:381](../src/sales/sales.controller.ts:381) |
| `POST` | `/sales/:id/cancel` | `PERM` | SALES:create | `SALES` | [src/sales/sales.controller.ts:351](../src/sales/sales.controller.ts:351) |
| `GET` | `/sales/:id/checklist` | `PERM` | SALES:view | `SALES` | [src/sales/sales.controller.ts:392](../src/sales/sales.controller.ts:392) |
| `DELETE` | `/sales/:id/checklist/:itemId` | `PERM` | SALES:delete | `SALES` | [src/sales/sales.controller.ts:431](../src/sales/sales.controller.ts:431) |
| `PUT` | `/sales/:id/checklist/:itemId/note` | `PERM` | SALES:update | `SALES` | [src/sales/sales.controller.ts:421](../src/sales/sales.controller.ts:421) |
| `POST` | `/sales/:id/checklist/add` | `PERM` | SALES:update | `SALES` | [src/sales/sales.controller.ts:414](../src/sales/sales.controller.ts:414) |
| `POST` | `/sales/:id/checklist/init` | `PERM` | SALES:update | `SALES` | [src/sales/sales.controller.ts:396](../src/sales/sales.controller.ts:396) |
| `POST` | `/sales/:id/checklist/sync` | `PERM` | SALES:update | `SALES` | [src/sales/sales.controller.ts:437](../src/sales/sales.controller.ts:437) |
| `POST` | `/sales/:id/checklist/toggle/:itemId` | `PERM` | SALES:update | `SALES` | [src/sales/sales.controller.ts:403](../src/sales/sales.controller.ts:403) |
| `POST` | `/sales/:id/comment` | `PERM` | SALES:create | `SALES` | [src/sales/sales.controller.ts:139](../src/sales/sales.controller.ts:139) |
| `GET` | `/sales/:id/comments` | `PERM` | SALES:view | `SALES` | [src/sales/sales.controller.ts:135](../src/sales/sales.controller.ts:135) |
| `POST` | `/sales/:id/complete` | `PERM` | SALES:create | `SALES` | [src/sales/sales.controller.ts:347](../src/sales/sales.controller.ts:347) |
| `POST` | `/sales/:id/confirm` | `PERM` | SALES:update | `SALES` | [src/sales/sales.controller.ts:314](../src/sales/sales.controller.ts:314) |
| `POST` | `/sales/:id/convert` | `PERM` | SALES:create | `SALES` | [src/sales/sales.controller.ts:322](../src/sales/sales.controller.ts:322) |
| `GET` | `/sales/:id/deliveries` | `PERM` | SALES:view | `SALES` | [src/sales/sales.controller.ts:169](../src/sales/sales.controller.ts:169) |
| `POST` | `/sales/:id/delivery` | `PERM` | SALES:create | `SALES` | [src/sales/sales.controller.ts:173](../src/sales/sales.controller.ts:173) |
| `GET` | `/sales/:id/easyinvoice-pdf` | `PERM` | SALES:view | `SALES` | [src/sales/sales.controller.ts:239](../src/sales/sales.controller.ts:239) |
| `POST` | `/sales/:id/issue-vat-invoice` | `PERM` | SALES:update | FINANCE:update | `SALES` | [src/sales/sales.controller.ts:197](../src/sales/sales.controller.ts:197) |
| `POST` | `/sales/:id/revision` | `PERM` | SALES:create | `SALES` | [src/sales/sales.controller.ts:356](../src/sales/sales.controller.ts:356) |
| `GET` | `/sales/:id/revisions` | `PERM` | SALES:view | `SALES` | [src/sales/sales.controller.ts:362](../src/sales/sales.controller.ts:362) |
| `POST` | `/sales/:id/vat-invoice-email` | `PERM` | SALES:update | FINANCE:update | `SALES` | [src/sales/sales.controller.ts:225](../src/sales/sales.controller.ts:225) |
| `GET` | `/sales/:id/vat-invoice-preview` | `PERM` | SALES:view | `SALES` | [src/sales/sales.controller.ts:218](../src/sales/sales.controller.ts:218) |
| `GET` | `/sales/:id/vat-invoice-status` | `PERM` | SALES:view | `SALES` | [src/sales/sales.controller.ts:204](../src/sales/sales.controller.ts:204) |
| `POST` | `/sales/:id/vat-invoice-status/sync` | `PERM` | SALES:update | FINANCE:update | `SALES` | [src/sales/sales.controller.ts:211](../src/sales/sales.controller.ts:211) |
| `DELETE` | `/sales/:id/vat-invoice/:ikey` | `PERM` | SALES:update | FINANCE:update | `SALES` | [src/sales/sales.controller.ts:232](../src/sales/sales.controller.ts:232) |
| `GET` | `/sales/:idOrCode` | `PERM` | SALES:view | `SALES` | [src/sales/sales.controller.ts:299](../src/sales/sales.controller.ts:299) |
| `GET` | `/sales/:soId/returnable` | `PERM` | SALES:view | INVENTORY:view | FINANCE:view | `SALES` | [src/sales/sales-return.controller.ts:105](../src/sales/sales-return.controller.ts:105) |
| `GET` | `/sales/:soId/returns` | `PERM` | SALES:view | INVENTORY:view | FINANCE:view | `SALES` | [src/sales/sales-return.controller.ts:116](../src/sales/sales-return.controller.ts:116) |
| `POST` | `/sales/:soId/returns` | `PERM` | SALES:create | `SALES` | [src/sales/sales-return.controller.ts:141](../src/sales/sales-return.controller.ts:141) |
| `DELETE` | `/sales/:soId/returns/:id` | `PERM` | SALES:delete | `SALES` | [src/sales/sales-return.controller.ts:170](../src/sales/sales-return.controller.ts:170) |
| `GET` | `/sales/:soId/returns/:id` | `PERM` | SALES:view | INVENTORY:view | FINANCE:view | `SALES` | [src/sales/sales-return.controller.ts:127](../src/sales/sales-return.controller.ts:127) |
| `PATCH` | `/sales/:soId/returns/:id` | `PERM` | SALES:update | `SALES` | [src/sales/sales-return.controller.ts:158](../src/sales/sales-return.controller.ts:158) |
| `POST` | `/sales/:soId/returns/:id/approve` | `PERM` | SALES:update | `SALES` | [src/sales/sales-return.controller.ts:192](../src/sales/sales-return.controller.ts:192) |
| `POST` | `/sales/:soId/returns/:id/cancel` | `PERM` | SALES:update | `SALES` | [src/sales/sales-return.controller.ts:216](../src/sales/sales-return.controller.ts:216) |
| `POST` | `/sales/:soId/returns/:id/reject` | `PERM` | SALES:update | `SALES` | [src/sales/sales-return.controller.ts:204](../src/sales/sales-return.controller.ts:204) |
| `POST` | `/sales/:soId/returns/:id/submit` | `PERM` | SALES:update | `SALES` | [src/sales/sales-return.controller.ts:181](../src/sales/sales-return.controller.ts:181) |
| `GET` | `/sales/:soId/reversal-balance` | `PERM` | SALES:view | FINANCE:view | `SALES` | [src/sales/sales-return.controller.ts:99](../src/sales/sales-return.controller.ts:99) |
| `GET` | `/sales/analytics` | `PERM` | SALES:view | `SALES` | [src/sales/sales.controller.ts:63](../src/sales/sales.controller.ts:63) |
| `POST` | `/sales/analytics/push-reminder` | `PERM` | SALES:update | `SALES` | [src/sales/sales.controller.ts:75](../src/sales/sales.controller.ts:75) |
| `DELETE` | `/sales/comment/:id` | `PERM` | SALES:delete | `SALES` | [src/sales/sales.controller.ts:157](../src/sales/sales.controller.ts:157) |
| `PUT` | `/sales/comment/:id` | `PERM` | SALES:update | `SALES` | [src/sales/sales.controller.ts:145](../src/sales/sales.controller.ts:145) |
| `POST` | `/sales/comment/:id/toggle` | `PERM` | SALES:create | `SALES` | [src/sales/sales.controller.ts:151](../src/sales/sales.controller.ts:151) |
| `DELETE` | `/sales/delivery/:deliveryId` | `PERM` | SALES:delete | `SALES` | [src/sales/sales.controller.ts:366](../src/sales/sales.controller.ts:366) |
| `PUT` | `/sales/delivery/:deliveryId` | `PERM` | SALES:update | `SALES` | [src/sales/sales.controller.ts:177](../src/sales/sales.controller.ts:177) |
| `GET` | `/sales/portal/:uuid` | `PERM` | SALES:view | `SALES` | [src/sales/sales.controller.ts:272](../src/sales/sales.controller.ts:272) |
| `POST` | `/sales/portal/:uuid/action` | `PERM` | SALES:update | `SALES` | [src/sales/sales.controller.ts:274](../src/sales/sales.controller.ts:274) |
| `POST` | `/sales/pos/checkout` | `PERM` | SALES:create | `SALES` | [src/sales/sales.controller.ts:25](../src/sales/sales.controller.ts:25) |
| `GET` | `/sales/price-lists` | `PERM` | SALES:view | `SALES` | [src/sales/sales.controller.ts:38](../src/sales/sales.controller.ts:38) |
| `POST` | `/sales/price-lists` | `PERM` | SALES:create | `SALES` | [src/sales/sales.controller.ts:33](../src/sales/sales.controller.ts:33) |
| `GET` | `/sales/price-lists/:id/rules` | `PERM` | SALES:view | `SALES` | [src/sales/sales.controller.ts:48](../src/sales/sales.controller.ts:48) |
| `POST` | `/sales/price-lists/:id/rules` | `PERM` | SALES:create | `SALES` | [src/sales/sales.controller.ts:43](../src/sales/sales.controller.ts:43) |
| `GET` | `/sales/promotions` | `PERM` | SALES:view | `SALES` | [src/sales/sales.controller.ts:98](../src/sales/sales.controller.ts:98) |
| `POST` | `/sales/promotions` | `PERM` | SALES:create | `SALES` | [src/sales/sales.controller.ts:112](../src/sales/sales.controller.ts:112) |
| `DELETE` | `/sales/promotions/:id` | `PERM` | SALES:delete | `SALES` | [src/sales/sales.controller.ts:124](../src/sales/sales.controller.ts:124) |
| `PUT` | `/sales/promotions/:id` | `PERM` | SALES:update | `SALES` | [src/sales/sales.controller.ts:117](../src/sales/sales.controller.ts:117) |
| `GET` | `/sales/promotions/active` | `PERM` | SALES:view | `SALES` | [src/sales/sales.controller.ts:102](../src/sales/sales.controller.ts:102) |
| `GET` | `/sales/promotions/for-customer/:customerId` | `PERM` | SALES:view | `SALES` | [src/sales/sales.controller.ts:106](../src/sales/sales.controller.ts:106) |
| `DELETE` | `/sales/quote/:id` | `PERM` | SALES:delete | `SALES` | [src/sales/sales.controller.ts:337](../src/sales/sales.controller.ts:337) |
| `PUT` | `/sales/quote/:id` | `PERM` | SALES:update | `SALES` | [src/sales/sales.controller.ts:333](../src/sales/sales.controller.ts:333) |
| `GET` | `/sales/returns` | `PERM` | SALES:view | INVENTORY:view | FINANCE:view | `SALES` | [src/sales/sales-return.controller.ts:57](../src/sales/sales-return.controller.ts:57) |
| `GET` | `/sales/returns/:id` | `PERM` | SALES:view | INVENTORY:view | FINANCE:view | `SALES` | [src/sales/sales-return.controller.ts:76](../src/sales/sales-return.controller.ts:76) |
| `GET` | `/sales/returns/:id/accounting` | `PERM` | SALES:view | INVENTORY:view | FINANCE:view | `SALES` | [src/sales/sales-return.controller.ts:87](../src/sales/sales-return.controller.ts:87) |
| `GET` | `/sales/samples/all` | `PERM` | SALES:view | `SALES` | [src/sales/sales.controller.ts:58](../src/sales/sales.controller.ts:58) |
| `GET` | `/sales/targets` | `PERM` | SALES:view | `SALES` | [src/sales/sales.controller.ts:83](../src/sales/sales.controller.ts:83) |
| `POST` | `/sales/targets` | `PERM` | SALES:update | `SALES` | [src/sales/sales.controller.ts:90](../src/sales/sales.controller.ts:90) |
| `GET` | `/sales/validate-price` | `PERM` | SALES:view | `SALES` | [src/sales/sales.controller.ts:52](../src/sales/sales.controller.ts:52) |
| `GET` | `/shipping/config` | `PERM` | SYSTEM:view | `INVENTORY` | [src/shipping/shipping.controller.ts:256](../src/shipping/shipping.controller.ts:256) |
| `POST` | `/shipping/config` | `PERM` | SYSTEM:create | `INVENTORY` | [src/shipping/shipping.controller.ts:273](../src/shipping/shipping.controller.ts:273) |
| `GET` | `/shipping/deliveries` | `PERM` | SALES:view | INVENTORY:view | `INVENTORY` | [src/shipping/shipping.controller.ts:50](../src/shipping/shipping.controller.ts:50) |
| `POST` | `/shipping/delivery/:deliveryId/cancel-ghtk` | `PERM` | SALES:create | INVENTORY:create | `INVENTORY` | [src/shipping/shipping.controller.ts:312](../src/shipping/shipping.controller.ts:312) |
| `POST` | `/shipping/delivery/:deliveryId/cancel-lalamove` | `PERM` | SALES:create | INVENTORY:create | `INVENTORY` | [src/shipping/shipping.controller.ts:572](../src/shipping/shipping.controller.ts:572) |
| `POST` | `/shipping/delivery/:deliveryId/create-expense` | `PERM` | FINANCE:create | `INVENTORY` | [src/shipping/shipping.controller.ts:501](../src/shipping/shipping.controller.ts:501) |
| `GET` | `/shipping/delivery/:deliveryId/label` | `PERM` | SALES:view | INVENTORY:view | `INVENTORY` | [src/shipping/shipping.controller.ts:324](../src/shipping/shipping.controller.ts:324) |
| `GET` | `/shipping/delivery/:deliveryId/label-pdf` | `PERM` | SALES:view | INVENTORY:view | `INVENTORY` | [src/shipping/shipping.controller.ts:356](../src/shipping/shipping.controller.ts:356) |
| `GET` | `/shipping/delivery/:deliveryId/lalamove-driver/:driverId` | `PERM` | SALES:view | INVENTORY:view | `INVENTORY` | [src/shipping/shipping.controller.ts:525](../src/shipping/shipping.controller.ts:525) |
| `GET` | `/shipping/delivery/:deliveryId/lalamove-order/:orderId` | `PERM` | SALES:view | INVENTORY:view | `INVENTORY` | [src/shipping/shipping.controller.ts:511](../src/shipping/shipping.controller.ts:511) |
| `POST` | `/shipping/delivery/:deliveryId/lalamove-priority-fee` | `PERM` | SALES:create | INVENTORY:create | `INVENTORY` | [src/shipping/shipping.controller.ts:563](../src/shipping/shipping.controller.ts:563) |
| `GET` | `/shipping/delivery/:deliveryId/print-label` | `PERM` | SALES:view | INVENTORY:view | `INVENTORY` | [src/shipping/shipping.controller.ts:346](../src/shipping/shipping.controller.ts:346) |
| `POST` | `/shipping/delivery/:deliveryId/push-ghtk` | `PERM` | SALES:create | INVENTORY:create | `INVENTORY` | [src/shipping/shipping.controller.ts:303](../src/shipping/shipping.controller.ts:303) |
| `POST` | `/shipping/delivery/:deliveryId/push-lalamove` | `PERM` | SALES:create | INVENTORY:create | `INVENTORY` | [src/shipping/shipping.controller.ts:461](../src/shipping/shipping.controller.ts:461) |
| `POST` | `/shipping/delivery/:deliveryId/sync-carrier` | `PERM` | SALES:create | INVENTORY:create | `INVENTORY` | [src/shipping/shipping.controller.ts:476](../src/shipping/shipping.controller.ts:476) |
| `POST` | `/shipping/delivery/:deliveryId/sync-lalamove` | `PERM` | SALES:create | INVENTORY:create | `INVENTORY` | [src/shipping/shipping.controller.ts:470](../src/shipping/shipping.controller.ts:470) |
| `GET` | `/shipping/delivery/:deliveryId/tracking` | `PERM` | SALES:view | INVENTORY:view | `INVENTORY` | [src/shipping/shipping.controller.ts:318](../src/shipping/shipping.controller.ts:318) |
| `POST` | `/shipping/ghtk/estimate-fee` | `PERM` | SALES:view | INVENTORY:view | `INVENTORY` | [src/shipping/shipping.controller.ts:297](../src/shipping/shipping.controller.ts:297) |
| `POST` | `/shipping/ghtk/parse-address` | `PERM` | SALES:view | INVENTORY:view | `INVENTORY` | [src/shipping/shipping.controller.ts:285](../src/shipping/shipping.controller.ts:285) |
| `GET` | `/shipping/ghtk/pick-addresses` | `PERM` | SALES:view | INVENTORY:view | `INVENTORY` | [src/shipping/shipping.controller.ts:291](../src/shipping/shipping.controller.ts:291) |
| `GET` | `/shipping/lalamove/config` | `PERM` | SYSTEM:view | `INVENTORY` | [src/shipping/shipping.controller.ts:402](../src/shipping/shipping.controller.ts:402) |
| `POST` | `/shipping/lalamove/config` | `PERM` | SYSTEM:create | `INVENTORY` | [src/shipping/shipping.controller.ts:425](../src/shipping/shipping.controller.ts:425) |
| `POST` | `/shipping/lalamove/estimate-fee` | `PERM` | SALES:view | INVENTORY:view | `INVENTORY` | [src/shipping/shipping.controller.ts:455](../src/shipping/shipping.controller.ts:455) |
| `POST` | `/shipping/lalamove/geocode` | `PERM` | SALES:view | INVENTORY:view | `INVENTORY` | [src/shipping/shipping.controller.ts:443](../src/shipping/shipping.controller.ts:443) |
| `POST` | `/shipping/lalamove/quotation` | `PERM` | SALES:view | INVENTORY:view | `INVENTORY` | [src/shipping/shipping.controller.ts:449](../src/shipping/shipping.controller.ts:449) |
| `POST` | `/shipping/lalamove/test-connection` | `PERM` | SYSTEM:view | `INVENTORY` | [src/shipping/shipping.controller.ts:431](../src/shipping/shipping.controller.ts:431) |
| `GET` | `/shipping/lalamove/vehicles` | `PERM` | SALES:view | INVENTORY:view | `INVENTORY` | [src/shipping/shipping.controller.ts:437](../src/shipping/shipping.controller.ts:437) |
| `POST` | `/shipping/test-connection` | `PERM` | SYSTEM:view | `INVENTORY` | [src/shipping/shipping.controller.ts:279](../src/shipping/shipping.controller.ts:279) |
| `POST` | `/shipping/webhook/ghtk` | `PUBLIC` | - | `INVENTORY` | [src/shipping/shipping.controller.ts:382](../src/shipping/shipping.controller.ts:382) |
| `GET` | `/shipping/webhook/lalamove` | `PUBLIC` | - | `INVENTORY` | [src/shipping/shipping.controller.ts:578](../src/shipping/shipping.controller.ts:578) |
| `POST` | `/shipping/webhook/lalamove` | `PUBLIC` | - | `INVENTORY` | [src/shipping/shipping.controller.ts:585](../src/shipping/shipping.controller.ts:585) |
| `GET` | `/suppliers` | `PERM` | INVENTORY:view | PURCHASE:view | `CORE` | [src/suppliers/suppliers.controller.ts:24](../src/suppliers/suppliers.controller.ts:24) |
| `POST` | `/suppliers` | `PERM` | INVENTORY:create | PURCHASE:create | `CORE` | [src/suppliers/suppliers.controller.ts:18](../src/suppliers/suppliers.controller.ts:18) |
| `DELETE` | `/suppliers/:id` | `PERM` | INVENTORY:delete | PURCHASE:delete | `CORE` | [src/suppliers/suppliers.controller.ts:50](../src/suppliers/suppliers.controller.ts:50) |
| `GET` | `/suppliers/:id` | `PERM` | INVENTORY:view | PURCHASE:view | `CORE` | [src/suppliers/suppliers.controller.ts:30](../src/suppliers/suppliers.controller.ts:30) |
| `PUT` | `/suppliers/:id` | `PERM` | INVENTORY:update | PURCHASE:update | `CORE` | [src/suppliers/suppliers.controller.ts:44](../src/suppliers/suppliers.controller.ts:44) |
| `POST` | `/suppliers/:id/material-price` | `PERM` | INVENTORY:create | PURCHASE:create | `CORE` | [src/suppliers/suppliers.controller.ts:58](../src/suppliers/suppliers.controller.ts:58) |
| `GET` | `/suppliers/:id/transactions` | `PERM` | INVENTORY:view | PURCHASE:view | `CORE` | [src/suppliers/suppliers.controller.ts:37](../src/suppliers/suppliers.controller.ts:37) |
| `POST` | `/suppliers/check-price` | `PERM` | INVENTORY:view | PURCHASE:view | `CORE` | [src/suppliers/suppliers.controller.ts:77](../src/suppliers/suppliers.controller.ts:77) |
| `DELETE` | `/suppliers/material-price/:id` | `PERM` | INVENTORY:delete | PURCHASE:delete | `CORE` | [src/suppliers/suppliers.controller.ts:64](../src/suppliers/suppliers.controller.ts:64) |
| `POST` | `/suppliers/price` | `PERM` | INVENTORY:create | PURCHASE:create | `CORE` | [src/suppliers/suppliers.controller.ts:71](../src/suppliers/suppliers.controller.ts:71) |
| `GET` | `/system/about-config` | `PERM` | CMS:view | `CORE` | [src/system/system.controller.ts:163](../src/system/system.controller.ts:163) |
| `POST` | `/system/about-config` | `PERM` | CMS:create | `CORE` | [src/system/system.controller.ts:167](../src/system/system.controller.ts:167) |
| `GET` | `/system/api-tokens` | `PERM` | USERS:view | `CORE` | [src/system/system.controller.ts:86](../src/system/system.controller.ts:86) |
| `POST` | `/system/api-tokens` | `PERM` | USERS:create | `CORE` | [src/system/system.controller.ts:94](../src/system/system.controller.ts:94) |
| `DELETE` | `/system/api-tokens/:id` | `PERM` | USERS:delete | `CORE` | [src/system/system.controller.ts:102](../src/system/system.controller.ts:102) |
| `GET` | `/system/company` | `PUBLIC` | - | `CORE` | [src/system/system.controller.ts:45](../src/system/system.controller.ts:45) |
| `POST` | `/system/company` | `PERM` | SYSTEM:create | `CORE` | [src/system/system.controller.ts:51](../src/system/system.controller.ts:51) |
| `POST` | `/system/config` | `PERM` | SYSTEM:update | `CORE` | [src/system/system.controller.ts:121](../src/system/system.controller.ts:121) |
| `GET` | `/system/config/:key` | `AUTH` | AUTH | `CORE` | [src/system/system.controller.ts:110](../src/system/system.controller.ts:110) |
| `GET` | `/system/dashboard/stats` | `PERM` | DASHBOARD:view | `CORE` | [src/system/dashboard.controller.ts:21](../src/system/dashboard.controller.ts:21) |
| `GET` | `/system/easyinvoice` | `PERM` | SYSTEM:view | `CORE` | [src/system/system.controller.ts:64](../src/system/system.controller.ts:64) |
| `POST` | `/system/easyinvoice` | `PERM` | SYSTEM:create | `CORE` | [src/system/system.controller.ts:70](../src/system/system.controller.ts:70) |
| `GET` | `/system/email-templates` | `PERM` | SYSTEM:view | `CORE` | [src/system/system.controller.ts:141](../src/system/system.controller.ts:141) |
| `POST` | `/system/email-templates` | `PERM` | SYSTEM:create | `CORE` | [src/system/system.controller.ts:145](../src/system/system.controller.ts:145) |
| `DELETE` | `/system/email-templates/:id` | `PERM` | SYSTEM:delete | `CORE` | [src/system/system.controller.ts:149](../src/system/system.controller.ts:149) |
| `GET` | `/system/home-config` | `PERM` | CMS:view | `CORE` | [src/system/system.controller.ts:154](../src/system/system.controller.ts:154) |
| `POST` | `/system/home-config` | `PERM` | CMS:create | `CORE` | [src/system/system.controller.ts:158](../src/system/system.controller.ts:158) |
| `GET` | `/system/logs` | `PERM` | USERS:view | `CORE` | [src/system/system.controller.ts:76](../src/system/system.controller.ts:76) |
| `GET` | `/system/seller-info` | `AUTH` | AUTH | `CORE` | [src/system/system.controller.ts:57](../src/system/system.controller.ts:57) |
| `GET` | `/system/setup-checklist` | `PERM` | SYSTEM:view | SYSTEM:update | `CORE` | [src/system/system.controller.ts:15](../src/system/system.controller.ts:15) |
| `PATCH` | `/system/setup-checklist/:step` | `PERM` | SYSTEM:update | `CORE` | [src/system/system.controller.ts:21](../src/system/system.controller.ts:21) |
| `GET` | `/system/smtp` | `PERM` | SYSTEM:view | `CORE` | [src/system/system.controller.ts:27](../src/system/system.controller.ts:27) |
| `POST` | `/system/smtp` | `PERM` | SYSTEM:create | `CORE` | [src/system/system.controller.ts:33](../src/system/system.controller.ts:33) |
| `POST` | `/system/smtp/test` | `PERM` | SYSTEM:create | `CORE` | [src/system/system.controller.ts:39](../src/system/system.controller.ts:39) |
| `GET` | `/system/so-project-template` | `PERM` | SYSTEM:view | `CORE` | [src/system/system.controller.ts:172](../src/system/system.controller.ts:172) |
| `POST` | `/system/so-project-template` | `PERM` | SYSTEM:create | `CORE` | [src/system/system.controller.ts:176](../src/system/system.controller.ts:176) |
| `GET` | `/system/subscription` | `AUTH` | AUTH | `CORE` | [src/system/system-subscription.controller.ts:36](../src/system/system-subscription.controller.ts:36) |
| `GET` | `/system/templates` | `PERM` | SYSTEM:view | SALES:view | `CORE` | [src/system/system.controller.ts:128](../src/system/system.controller.ts:128) |
| `POST` | `/system/templates` | `PERM` | SYSTEM:create | `CORE` | [src/system/system.controller.ts:132](../src/system/system.controller.ts:132) |
| `DELETE` | `/system/templates/:id` | `PERM` | SYSTEM:delete | `CORE` | [src/system/system.controller.ts:136](../src/system/system.controller.ts:136) |
| `GET` | `/tasks` | `AUTH` | AUTH | `CORE` | [src/tasks/tasks.controller.ts:24](../src/tasks/tasks.controller.ts:24) |
| `POST` | `/tasks` | `AUTH` | AUTH | `CORE` | [src/tasks/tasks.controller.ts:42](../src/tasks/tasks.controller.ts:42) |
| `DELETE` | `/tasks/:id` | `AUTH` | AUTH | `CORE` | [src/tasks/tasks.controller.ts:54](../src/tasks/tasks.controller.ts:54) |
| `PUT` | `/tasks/:id` | `AUTH` | AUTH | `CORE` | [src/tasks/tasks.controller.ts:48](../src/tasks/tasks.controller.ts:48) |
| `GET` | `/tasks/:id/logs` | `AUTH` | AUTH | `CORE` | [src/tasks/tasks.controller.ts:72](../src/tasks/tasks.controller.ts:72) |
| `POST` | `/tasks/:id/start-timer` | `AUTH` | AUTH | `CORE` | [src/tasks/tasks.controller.ts:60](../src/tasks/tasks.controller.ts:60) |
| `POST` | `/tasks/:id/stop-timer` | `AUTH` | AUTH | `CORE` | [src/tasks/tasks.controller.ts:66](../src/tasks/tasks.controller.ts:66) |
| `GET` | `/test` | `PUBLIC` | - | `CORE` | [src/app.controller.ts:16](../src/app.controller.ts:16) |
| `POST` | `/upload/boms` | `PERM` | INVENTORY:create | PRODUCT:create | `CORE` | [src/upload/upload.controller.ts:166](../src/upload/upload.controller.ts:166) |
| `POST` | `/upload/combos` | `PERM` | PRODUCT:create | `CORE` | [src/upload/upload.controller.ts:174](../src/upload/upload.controller.ts:174) |
| `POST` | `/upload/customers` | `PERM` | SALES:create | `CORE` | [src/upload/upload.controller.ts:183](../src/upload/upload.controller.ts:183) |
| `POST` | `/upload/file` | `AUTH` | AUTH | `CORE` | [src/upload/upload.controller.ts:210](../src/upload/upload.controller.ts:210) |
| `DELETE` | `/upload/files/:filename` | `PERM` | CMS:delete | `CORE` | [src/upload/upload.controller.ts:311](../src/upload/upload.controller.ts:311) |
| `GET` | `/upload/files/:filename` | `PUBLIC` | - | `CORE` | [src/upload/upload.controller.ts:305](../src/upload/upload.controller.ts:305) |
| `GET` | `/upload/files/b2b/:filename` | `PUBLIC` | - | `CORE` | [src/upload/upload.controller.ts:272](../src/upload/upload.controller.ts:272) |
| `GET` | `/upload/files/original/:filename` | `PUBLIC` | - | `CORE` | [src/upload/upload.controller.ts:266](../src/upload/upload.controller.ts:266) |
| `POST` | `/upload/image` | `AUTH` | AUTH | `CORE` | [src/upload/upload.controller.ts:140](../src/upload/upload.controller.ts:140) |
| `GET` | `/upload/list` | `PERM` | CMS:view | `CORE` | [src/upload/upload.controller.ts:30](../src/upload/upload.controller.ts:30) |
| `POST` | `/upload/materials` | `PERM` | INVENTORY:create | PRODUCT:create | `CORE` | [src/upload/upload.controller.ts:129](../src/upload/upload.controller.ts:129) |
| `POST` | `/upload/products` | `PERM` | PRODUCT:create | `CORE` | [src/upload/upload.controller.ts:148](../src/upload/upload.controller.ts:148) |
| `POST` | `/upload/sales` | `PERM` | SALES:create | `CORE` | [src/upload/upload.controller.ts:201](../src/upload/upload.controller.ts:201) |
| `POST` | `/upload/suppliers` | `PERM` | INVENTORY:create | `CORE` | [src/upload/upload.controller.ts:192](../src/upload/upload.controller.ts:192) |
| `GET` | `/upload/template/:type` | `AUTH` | AUTH | `CORE` | [src/upload/upload.controller.ts:278](../src/upload/upload.controller.ts:278) |
| `GET` | `/upload/usage` | `PERM` | CMS:view | `CORE` | [src/upload/upload.controller.ts:37](../src/upload/upload.controller.ts:37) |
| `GET` | `/upload/watermark/b2b/config` | `PUBLIC` | - | `CORE` | [src/upload/upload.controller.ts:248](../src/upload/upload.controller.ts:248) |
| `POST` | `/upload/watermark/b2b/config` | `PERM` | CMS:create | `CORE` | [src/upload/upload.controller.ts:254](../src/upload/upload.controller.ts:254) |
| `POST` | `/upload/watermark/b2b/image` | `PERM` | CMS:create | `CORE` | [src/upload/upload.controller.ts:240](../src/upload/upload.controller.ts:240) |
| `GET` | `/upload/watermark/config` | `PERM` | CMS:view | `CORE` | [src/upload/upload.controller.ts:227](../src/upload/upload.controller.ts:227) |
| `POST` | `/upload/watermark/config` | `PERM` | CMS:create | `CORE` | [src/upload/upload.controller.ts:233](../src/upload/upload.controller.ts:233) |
| `POST` | `/upload/watermark/image` | `PERM` | CMS:create | `CORE` | [src/upload/upload.controller.ts:219](../src/upload/upload.controller.ts:219) |
| `POST` | `/upload/watermark/regenerate` | `PERM` | CMS:create | `CORE` | [src/upload/upload.controller.ts:260](../src/upload/upload.controller.ts:260) |
| `GET` | `/users` | `AUTH` | AUTH | `CORE` | [src/users/users.controller.ts:37](../src/users/users.controller.ts:37) |
| `POST` | `/users` | `PERM` | USERS:create | `CORE` | [src/users/users.controller.ts:69](../src/users/users.controller.ts:69) |
| `DELETE` | `/users/:id` | `PERM` | USERS:delete | `CORE` | [src/users/users.controller.ts:83](../src/users/users.controller.ts:83) |
| `PUT` | `/users/:id` | `PERM` | USERS:update | `CORE` | [src/users/users.controller.ts:76](../src/users/users.controller.ts:76) |
| `POST` | `/users/:id/change-password` | `AUTH` | AUTH | `CORE` | [src/users/users.controller.ts:90](../src/users/users.controller.ts:90) |
| `GET` | `/users/groups` | `PERM` | USERS:view | `CORE` | [src/users/users.controller.ts:102](../src/users/users.controller.ts:102) |
| `POST` | `/users/groups` | `PERM` | USERS:create | `CORE` | [src/users/users.controller.ts:116](../src/users/users.controller.ts:116) |
| `GET` | `/users/groups/:id` | `PERM` | USERS:view | `CORE` | [src/users/users.controller.ts:109](../src/users/users.controller.ts:109) |
| `POST` | `/users/groups/:id/permissions` | `PERM` | USERS:create | `CORE` | [src/users/users.controller.ts:124](../src/users/users.controller.ts:124) |
| `POST` | `/users/groups/:id/update` | `PERM` | USERS:create | `CORE` | [src/users/users.controller.ts:137](../src/users/users.controller.ts:137) |
| `GET` | `/users/online` | `AUTH` | AUTH | `CORE` | [src/users/users.controller.ts:54](../src/users/users.controller.ts:54) |
