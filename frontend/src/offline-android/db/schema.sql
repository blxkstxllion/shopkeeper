-- Fully offline Android edition — initial schema (migration 1).
--
-- Mirrors the REAL, already-working SQLite schema EF Core generated for the desktop
-- Offline Edition (backend/src/ShopKeeper.Api.Local/Persistence/Migrations/Sqlite/
-- AppDbContextModelSnapshot.cs), extracted entity-by-entity rather than re-derived from
-- the Postgres snapshot, specifically so the business-logic port maps 1:1 onto
-- known-correct structure. Restricted to the entities this single-owner, single-branch
-- edition actually uses — RefreshToken, PaystackWebhookEvent, PendingInvitation,
-- JoinRequest, BusinessUser, ScheduledReport, Role/RolePermission/Permission are all
-- dropped (see the plan's "Explicitly Skipped/Simplified" section).
--
-- Money columns are TEXT, not REAL/INTEGER: this matches the real app exactly (EF's
-- SQLite provider stores `decimal` as TEXT to avoid float precision loss) and preserves
-- schema fidelity. All arithmetic still happens in integer cents - see db/money.ts,
-- which is the ONLY place that parses a money TEXT column into a number and back. Never
-- do arithmetic on a money column's raw TEXT value directly.
--
-- A handful of *UserId/EntityId/ReferenceId columns below have no FOREIGN KEY, exactly
-- matching the real schema - confirmed by reading the real EF snapshot's relationship
-- pass in full: these are either polymorphic references (ReferenceId/ReferenceType
-- pairs that can point at different tables) or simply never had a DB-level FK in the
-- original app. Don't "fix" this into a stricter schema than the real app has.

CREATE TABLE "Businesses" (
    "Id" TEXT NOT NULL PRIMARY KEY,
    "BusinessType" TEXT NOT NULL,
    "BusinessTypeOther" TEXT NULL,
    "ColorTheme" TEXT NOT NULL,
    "Country" TEXT NOT NULL,
    "CreatedAt" TEXT NOT NULL,
    "CurrencyCode" TEXT NOT NULL,
    "Description" TEXT NULL,
    "HasUnlimitedInventoryAddOn" INTEGER NOT NULL,
    "IsActive" INTEGER NOT NULL,
    "LegalName" TEXT NULL,
    "LogoUrl" TEXT NULL,
    "Name" TEXT NOT NULL,
    "OnboardingCompleted" INTEGER NOT NULL,
    "OnboardingCompletedAt" TEXT NULL,
    "OnboardingStep" INTEGER NOT NULL,
    "OwnerBio" TEXT NULL,
    "PlanTier" TEXT NOT NULL,
    "TimeZone" TEXT NOT NULL,
    "UpdatedAt" TEXT NOT NULL
);

CREATE TABLE "Users" (
    "Id" TEXT NOT NULL PRIMARY KEY,
    "CreatedAt" TEXT NOT NULL,
    "Email" TEXT NOT NULL,
    "EmailVerificationEnforced" INTEGER NOT NULL,
    "FailedLoginAttempts" INTEGER NOT NULL,
    "FirstName" TEXT NOT NULL,
    "IsActive" INTEGER NOT NULL,
    "IsEmailVerified" INTEGER NOT NULL,
    "LastLoginAt" TEXT NULL,
    "LastName" TEXT NOT NULL,
    "PasswordHash" TEXT NOT NULL,
    "PhoneNumber" TEXT NULL,
    "PhotoUrl" TEXT NULL,
    "TwoFactorEnabled" INTEGER NOT NULL,
    "UpdatedAt" TEXT NOT NULL
);
CREATE UNIQUE INDEX "IX_Users_Email" ON "Users" ("Email");

CREATE TABLE "Branches" (
    "Id" TEXT NOT NULL PRIMARY KEY,
    "Address" TEXT NULL,
    "BusinessId" TEXT NOT NULL,
    "City" TEXT NULL,
    "Code" TEXT NOT NULL,
    "Country" TEXT NULL,
    "CreatedAt" TEXT NOT NULL,
    "Email" TEXT NULL,
    "IsActive" INTEGER NOT NULL,
    "IsMainBranch" INTEGER NOT NULL,
    "Name" TEXT NOT NULL,
    "Phone" TEXT NULL,
    "UpdatedAt" TEXT NOT NULL,
    CONSTRAINT "FK_Branches_Businesses_BusinessId" FOREIGN KEY ("BusinessId") REFERENCES "Businesses" ("Id") ON DELETE CASCADE
);
CREATE UNIQUE INDEX "IX_Branches_BusinessId_Code" ON "Branches" ("BusinessId", "Code");

CREATE TABLE "BusinessSettings" (
    "Id" TEXT NOT NULL PRIMARY KEY,
    "BusinessId" TEXT NOT NULL,
    "CreatedAt" TEXT NOT NULL,
    "FiscalYearStartMonth" INTEGER NOT NULL,
    "Goals" TEXT NULL,
    "JoinCode" TEXT NULL,
    "NextRefundNumber" INTEGER NOT NULL,
    "NextSaleNumber" INTEGER NOT NULL,
    "RowVersion" INTEGER NOT NULL,
    "TaxEnabled" INTEGER NOT NULL,
    "TaxIdNumber" TEXT NULL,
    "TaxInclusivePricing" INTEGER NOT NULL,
    "TaxRatePercent" TEXT NOT NULL,
    "UpdatedAt" TEXT NOT NULL,
    CONSTRAINT "FK_BusinessSettings_Businesses_BusinessId" FOREIGN KEY ("BusinessId") REFERENCES "Businesses" ("Id") ON DELETE CASCADE
);
CREATE UNIQUE INDEX "IX_BusinessSettings_BusinessId" ON "BusinessSettings" ("BusinessId");

CREATE TABLE "Customers" (
    "Id" TEXT NOT NULL PRIMARY KEY,
    "Address" TEXT NULL,
    "BusinessId" TEXT NOT NULL,
    "CreatedAt" TEXT NOT NULL,
    "CurrentBalance" TEXT NOT NULL,
    "Email" TEXT NULL,
    "IsActive" INTEGER NOT NULL,
    "Name" TEXT NOT NULL,
    "Phone" TEXT NULL,
    "RowVersion" INTEGER NOT NULL,
    "UpdatedAt" TEXT NOT NULL,
    CONSTRAINT "FK_Customers_Businesses_BusinessId" FOREIGN KEY ("BusinessId") REFERENCES "Businesses" ("Id") ON DELETE CASCADE
);
CREATE INDEX "IX_Customers_BusinessId_Name" ON "Customers" ("BusinessId", "Name");

CREATE TABLE "CustomerLedgerEntries" (
    "Id" TEXT NOT NULL PRIMARY KEY,
    "Amount" TEXT NOT NULL,
    "BalanceAfter" TEXT NOT NULL,
    "BusinessId" TEXT NOT NULL,
    "ClientRequestId" TEXT NULL,
    "CreatedAt" TEXT NOT NULL,
    "CreatedByUserId" TEXT NOT NULL,
    "CustomerId" TEXT NOT NULL,
    "Method" TEXT NULL,
    "Note" TEXT NULL,
    "ReferenceId" TEXT NOT NULL,
    "ReferenceNumber" TEXT NULL,
    "ReferenceType" TEXT NOT NULL,
    "Type" TEXT NOT NULL,
    "UpdatedAt" TEXT NOT NULL,
    CONSTRAINT "FK_CustomerLedgerEntries_Businesses_BusinessId" FOREIGN KEY ("BusinessId") REFERENCES "Businesses" ("Id") ON DELETE CASCADE,
    CONSTRAINT "FK_CustomerLedgerEntries_Customers_CustomerId" FOREIGN KEY ("CustomerId") REFERENCES "Customers" ("Id") ON DELETE RESTRICT
);
CREATE INDEX "IX_CustomerLedgerEntries_CustomerId" ON "CustomerLedgerEntries" ("CustomerId");
CREATE UNIQUE INDEX "IX_CustomerLedgerEntries_BusinessId_ClientRequestId" ON "CustomerLedgerEntries" ("BusinessId", "ClientRequestId") WHERE "ClientRequestId" IS NOT NULL;
CREATE INDEX "IX_CustomerLedgerEntries_BusinessId_CustomerId_CreatedAt" ON "CustomerLedgerEntries" ("BusinessId", "CustomerId", "CreatedAt");

CREATE TABLE "Suppliers" (
    "Id" TEXT NOT NULL PRIMARY KEY,
    "Address" TEXT NULL,
    "BusinessId" TEXT NOT NULL,
    "ContactName" TEXT NULL,
    "CreatedAt" TEXT NOT NULL,
    "Email" TEXT NULL,
    "IsActive" INTEGER NOT NULL,
    "Name" TEXT NOT NULL,
    "Phone" TEXT NULL,
    "UpdatedAt" TEXT NOT NULL,
    CONSTRAINT "FK_Suppliers_Businesses_BusinessId" FOREIGN KEY ("BusinessId") REFERENCES "Businesses" ("Id") ON DELETE CASCADE
);
CREATE INDEX "IX_Suppliers_BusinessId_Name" ON "Suppliers" ("BusinessId", "Name");

CREATE TABLE "ProductCategories" (
    "Id" TEXT NOT NULL PRIMARY KEY,
    "BusinessId" TEXT NOT NULL,
    "CreatedAt" TEXT NOT NULL,
    "Description" TEXT NULL,
    "IsActive" INTEGER NOT NULL,
    "Name" TEXT NOT NULL,
    "UpdatedAt" TEXT NOT NULL,
    CONSTRAINT "FK_ProductCategories_Businesses_BusinessId" FOREIGN KEY ("BusinessId") REFERENCES "Businesses" ("Id") ON DELETE CASCADE
);
CREATE INDEX "IX_ProductCategories_BusinessId_Name" ON "ProductCategories" ("BusinessId", "Name");

CREATE TABLE "Products" (
    "Id" TEXT NOT NULL PRIMARY KEY,
    "Barcode" TEXT NULL,
    "BusinessId" TEXT NOT NULL,
    "CategoryId" TEXT NULL,
    "CostPrice" TEXT NOT NULL,
    "CreatedAt" TEXT NOT NULL,
    "Description" TEXT NULL,
    "ImageUrl" TEXT NULL,
    "IsActive" INTEGER NOT NULL,
    "MinimumStock" INTEGER NOT NULL,
    "Name" TEXT NOT NULL,
    "SellingPrice" TEXT NOT NULL,
    "Sku" TEXT NOT NULL,
    "SupplierId" TEXT NULL,
    "TrackInventory" INTEGER NOT NULL,
    "UpdatedAt" TEXT NOT NULL,
    CONSTRAINT "FK_Products_Businesses_BusinessId" FOREIGN KEY ("BusinessId") REFERENCES "Businesses" ("Id") ON DELETE CASCADE,
    CONSTRAINT "FK_Products_ProductCategories_CategoryId" FOREIGN KEY ("CategoryId") REFERENCES "ProductCategories" ("Id") ON DELETE SET NULL,
    CONSTRAINT "FK_Products_Suppliers_SupplierId" FOREIGN KEY ("SupplierId") REFERENCES "Suppliers" ("Id") ON DELETE SET NULL
);
CREATE INDEX "IX_Products_CategoryId" ON "Products" ("CategoryId");
CREATE INDEX "IX_Products_SupplierId" ON "Products" ("SupplierId");
CREATE INDEX "IX_Products_BusinessId_Barcode" ON "Products" ("BusinessId", "Barcode");
CREATE INDEX "IX_Products_BusinessId_Name" ON "Products" ("BusinessId", "Name");
CREATE UNIQUE INDEX "IX_Products_BusinessId_Sku" ON "Products" ("BusinessId", "Sku");

CREATE TABLE "ProductStocks" (
    "Id" TEXT NOT NULL PRIMARY KEY,
    "BranchId" TEXT NOT NULL,
    "BusinessId" TEXT NOT NULL,
    "CreatedAt" TEXT NOT NULL,
    "ProductId" TEXT NOT NULL,
    "QuantityOnHand" INTEGER NOT NULL,
    "RowVersion" INTEGER NOT NULL,
    "UpdatedAt" TEXT NOT NULL,
    CONSTRAINT "FK_ProductStocks_Branches_BranchId" FOREIGN KEY ("BranchId") REFERENCES "Branches" ("Id") ON DELETE CASCADE,
    CONSTRAINT "FK_ProductStocks_Businesses_BusinessId" FOREIGN KEY ("BusinessId") REFERENCES "Businesses" ("Id") ON DELETE CASCADE,
    CONSTRAINT "FK_ProductStocks_Products_ProductId" FOREIGN KEY ("ProductId") REFERENCES "Products" ("Id") ON DELETE CASCADE
);
CREATE INDEX "IX_ProductStocks_BranchId" ON "ProductStocks" ("BranchId");
CREATE INDEX "IX_ProductStocks_BusinessId" ON "ProductStocks" ("BusinessId");
CREATE UNIQUE INDEX "IX_ProductStocks_ProductId_BranchId" ON "ProductStocks" ("ProductId", "BranchId");

CREATE TABLE "InventoryTransactions" (
    "Id" TEXT NOT NULL PRIMARY KEY,
    "BranchId" TEXT NOT NULL,
    "BusinessId" TEXT NOT NULL,
    "CreatedAt" TEXT NOT NULL,
    "CreatedByUserId" TEXT NOT NULL,
    "ProductId" TEXT NOT NULL,
    "QuantityAfter" INTEGER NOT NULL,
    "QuantityChange" INTEGER NOT NULL,
    "Reason" TEXT NOT NULL,
    "ReferenceId" TEXT NULL,
    "ReferenceType" TEXT NULL,
    "Type" TEXT NOT NULL,
    "UpdatedAt" TEXT NOT NULL,
    CONSTRAINT "FK_InventoryTransactions_Branches_BranchId" FOREIGN KEY ("BranchId") REFERENCES "Branches" ("Id") ON DELETE RESTRICT,
    CONSTRAINT "FK_InventoryTransactions_Businesses_BusinessId" FOREIGN KEY ("BusinessId") REFERENCES "Businesses" ("Id") ON DELETE CASCADE,
    CONSTRAINT "FK_InventoryTransactions_Products_ProductId" FOREIGN KEY ("ProductId") REFERENCES "Products" ("Id") ON DELETE RESTRICT
);
CREATE INDEX "IX_InventoryTransactions_BranchId" ON "InventoryTransactions" ("BranchId");
CREATE INDEX "IX_InventoryTransactions_ProductId" ON "InventoryTransactions" ("ProductId");
CREATE INDEX "IX_InventoryTransactions_BusinessId_ProductId_BranchId_CreatedAt" ON "InventoryTransactions" ("BusinessId", "ProductId", "BranchId", "CreatedAt");

CREATE TABLE "Sales" (
    "Id" TEXT NOT NULL PRIMARY KEY,
    "BranchId" TEXT NOT NULL,
    "BusinessId" TEXT NOT NULL,
    "CashierUserId" TEXT NOT NULL,
    "ClientRequestId" TEXT NULL,
    "CreatedAt" TEXT NOT NULL,
    "CustomerId" TEXT NULL,
    "DiscountAmount" TEXT NOT NULL,
    "GrossProfit" TEXT NOT NULL,
    "SaleNumber" TEXT NOT NULL,
    "Status" TEXT NOT NULL,
    "Subtotal" TEXT NOT NULL,
    "TaxAmount" TEXT NOT NULL,
    "Total" TEXT NOT NULL,
    "TotalCost" TEXT NOT NULL,
    "UpdatedAt" TEXT NOT NULL,
    "VoidReason" TEXT NULL,
    "VoidedAt" TEXT NULL,
    "VoidedByUserId" TEXT NULL,
    CONSTRAINT "FK_Sales_Branches_BranchId" FOREIGN KEY ("BranchId") REFERENCES "Branches" ("Id") ON DELETE RESTRICT,
    CONSTRAINT "FK_Sales_Businesses_BusinessId" FOREIGN KEY ("BusinessId") REFERENCES "Businesses" ("Id") ON DELETE CASCADE,
    CONSTRAINT "FK_Sales_Users_CashierUserId" FOREIGN KEY ("CashierUserId") REFERENCES "Users" ("Id") ON DELETE RESTRICT,
    CONSTRAINT "FK_Sales_Customers_CustomerId" FOREIGN KEY ("CustomerId") REFERENCES "Customers" ("Id") ON DELETE SET NULL
);
CREATE INDEX "IX_Sales_BranchId" ON "Sales" ("BranchId");
CREATE INDEX "IX_Sales_CashierUserId" ON "Sales" ("CashierUserId");
CREATE INDEX "IX_Sales_CustomerId" ON "Sales" ("CustomerId");
CREATE UNIQUE INDEX "IX_Sales_BusinessId_ClientRequestId" ON "Sales" ("BusinessId", "ClientRequestId") WHERE "ClientRequestId" IS NOT NULL;
CREATE UNIQUE INDEX "IX_Sales_BusinessId_SaleNumber" ON "Sales" ("BusinessId", "SaleNumber");
CREATE INDEX "IX_Sales_BusinessId_BranchId_CreatedAt" ON "Sales" ("BusinessId", "BranchId", "CreatedAt");

CREATE TABLE "SaleItems" (
    "Id" TEXT NOT NULL PRIMARY KEY,
    "CreatedAt" TEXT NOT NULL,
    "DiscountAmount" TEXT NOT NULL,
    "LineCost" TEXT NOT NULL,
    "LineProfit" TEXT NOT NULL,
    "LineRevenue" TEXT NOT NULL,
    "NetLineValue" TEXT NOT NULL,
    "ProductId" TEXT NOT NULL,
    "ProductNameSnapshot" TEXT NOT NULL,
    "Quantity" INTEGER NOT NULL,
    "RefundedQuantity" INTEGER NOT NULL,
    "SaleId" TEXT NOT NULL,
    "SkuSnapshot" TEXT NOT NULL,
    "UnitCost" TEXT NOT NULL,
    "UnitPrice" TEXT NOT NULL,
    "UpdatedAt" TEXT NOT NULL,
    CONSTRAINT "FK_SaleItems_Products_ProductId" FOREIGN KEY ("ProductId") REFERENCES "Products" ("Id") ON DELETE RESTRICT,
    CONSTRAINT "FK_SaleItems_Sales_SaleId" FOREIGN KEY ("SaleId") REFERENCES "Sales" ("Id") ON DELETE CASCADE
);
CREATE INDEX "IX_SaleItems_ProductId" ON "SaleItems" ("ProductId");
CREATE INDEX "IX_SaleItems_SaleId" ON "SaleItems" ("SaleId");

CREATE TABLE "Payments" (
    "Id" TEXT NOT NULL PRIMARY KEY,
    "Amount" TEXT NOT NULL,
    "BusinessId" TEXT NOT NULL,
    "CreatedAt" TEXT NOT NULL,
    "Method" TEXT NOT NULL,
    "ReferenceNumber" TEXT NULL,
    "SaleId" TEXT NOT NULL,
    "UpdatedAt" TEXT NOT NULL,
    CONSTRAINT "FK_Payments_Businesses_BusinessId" FOREIGN KEY ("BusinessId") REFERENCES "Businesses" ("Id") ON DELETE CASCADE,
    CONSTRAINT "FK_Payments_Sales_SaleId" FOREIGN KEY ("SaleId") REFERENCES "Sales" ("Id") ON DELETE CASCADE
);
CREATE INDEX "IX_Payments_BusinessId" ON "Payments" ("BusinessId");
CREATE INDEX "IX_Payments_SaleId" ON "Payments" ("SaleId");

CREATE TABLE "Refunds" (
    "Id" TEXT NOT NULL PRIMARY KEY,
    "AmountAppliedToBalance" TEXT NOT NULL,
    "BranchId" TEXT NOT NULL,
    "BusinessId" TEXT NOT NULL,
    "ClientRequestId" TEXT NULL,
    "CreatedAt" TEXT NOT NULL,
    "ProcessedByUserId" TEXT NOT NULL,
    "Reason" TEXT NOT NULL,
    "RefundNumber" TEXT NOT NULL,
    "SaleId" TEXT NOT NULL,
    "TotalAmount" TEXT NOT NULL,
    "UpdatedAt" TEXT NOT NULL,
    CONSTRAINT "FK_Refunds_Branches_BranchId" FOREIGN KEY ("BranchId") REFERENCES "Branches" ("Id") ON DELETE RESTRICT,
    CONSTRAINT "FK_Refunds_Businesses_BusinessId" FOREIGN KEY ("BusinessId") REFERENCES "Businesses" ("Id") ON DELETE CASCADE,
    CONSTRAINT "FK_Refunds_Sales_SaleId" FOREIGN KEY ("SaleId") REFERENCES "Sales" ("Id") ON DELETE RESTRICT
);
CREATE INDEX "IX_Refunds_BranchId" ON "Refunds" ("BranchId");
CREATE INDEX "IX_Refunds_SaleId" ON "Refunds" ("SaleId");
CREATE UNIQUE INDEX "IX_Refunds_BusinessId_ClientRequestId" ON "Refunds" ("BusinessId", "ClientRequestId") WHERE "ClientRequestId" IS NOT NULL;
CREATE UNIQUE INDEX "IX_Refunds_BusinessId_RefundNumber" ON "Refunds" ("BusinessId", "RefundNumber");

CREATE TABLE "RefundItems" (
    "Id" TEXT NOT NULL PRIMARY KEY,
    "Amount" TEXT NOT NULL,
    "CreatedAt" TEXT NOT NULL,
    "Quantity" INTEGER NOT NULL,
    "RefundId" TEXT NOT NULL,
    "SaleItemId" TEXT NOT NULL,
    "UpdatedAt" TEXT NOT NULL,
    CONSTRAINT "FK_RefundItems_Refunds_RefundId" FOREIGN KEY ("RefundId") REFERENCES "Refunds" ("Id") ON DELETE CASCADE,
    CONSTRAINT "FK_RefundItems_SaleItems_SaleItemId" FOREIGN KEY ("SaleItemId") REFERENCES "SaleItems" ("Id") ON DELETE RESTRICT
);
CREATE INDEX "IX_RefundItems_RefundId" ON "RefundItems" ("RefundId");
CREATE INDEX "IX_RefundItems_SaleItemId" ON "RefundItems" ("SaleItemId");

CREATE TABLE "ExpenseCategories" (
    "Id" TEXT NOT NULL PRIMARY KEY,
    "BusinessId" TEXT NOT NULL,
    "CreatedAt" TEXT NOT NULL,
    "Description" TEXT NULL,
    "IsActive" INTEGER NOT NULL,
    "Name" TEXT NOT NULL,
    "UpdatedAt" TEXT NOT NULL,
    CONSTRAINT "FK_ExpenseCategories_Businesses_BusinessId" FOREIGN KEY ("BusinessId") REFERENCES "Businesses" ("Id") ON DELETE CASCADE
);
CREATE INDEX "IX_ExpenseCategories_BusinessId_Name" ON "ExpenseCategories" ("BusinessId", "Name");

CREATE TABLE "Expenses" (
    "Id" TEXT NOT NULL PRIMARY KEY,
    "Amount" TEXT NOT NULL,
    "BranchId" TEXT NULL,
    "BusinessId" TEXT NOT NULL,
    "CreatedAt" TEXT NOT NULL,
    "CreatedByUserId" TEXT NOT NULL,
    "Description" TEXT NULL,
    "ExpenseCategoryId" TEXT NOT NULL,
    "ExpenseDate" TEXT NOT NULL,
    "IsActive" INTEGER NOT NULL,
    "UpdatedAt" TEXT NOT NULL,
    CONSTRAINT "FK_Expenses_Branches_BranchId" FOREIGN KEY ("BranchId") REFERENCES "Branches" ("Id") ON DELETE SET NULL,
    CONSTRAINT "FK_Expenses_Businesses_BusinessId" FOREIGN KEY ("BusinessId") REFERENCES "Businesses" ("Id") ON DELETE CASCADE,
    CONSTRAINT "FK_Expenses_Users_CreatedByUserId" FOREIGN KEY ("CreatedByUserId") REFERENCES "Users" ("Id") ON DELETE RESTRICT,
    CONSTRAINT "FK_Expenses_ExpenseCategories_ExpenseCategoryId" FOREIGN KEY ("ExpenseCategoryId") REFERENCES "ExpenseCategories" ("Id") ON DELETE RESTRICT
);
CREATE INDEX "IX_Expenses_BranchId" ON "Expenses" ("BranchId");
CREATE INDEX "IX_Expenses_CreatedByUserId" ON "Expenses" ("CreatedByUserId");
CREATE INDEX "IX_Expenses_ExpenseCategoryId" ON "Expenses" ("ExpenseCategoryId");
CREATE INDEX "IX_Expenses_BusinessId_ExpenseDate" ON "Expenses" ("BusinessId", "ExpenseDate");

CREATE TABLE "AuditLogs" (
    "Id" TEXT NOT NULL PRIMARY KEY,
    "Action" TEXT NOT NULL,
    "BusinessId" TEXT NULL,
    "CreatedAt" TEXT NOT NULL,
    "EntityId" TEXT NULL,
    "EntityType" TEXT NULL,
    "IpAddress" TEXT NULL,
    "NewValue" TEXT NULL,
    "PreviousValue" TEXT NULL,
    "UpdatedAt" TEXT NOT NULL,
    "UserAgent" TEXT NULL,
    "UserId" TEXT NULL
);
CREATE INDEX "IX_AuditLogs_BusinessId_CreatedAt" ON "AuditLogs" ("BusinessId", "CreatedAt");

CREATE TABLE "Notifications" (
    "Id" TEXT NOT NULL PRIMARY KEY,
    "BusinessId" TEXT NOT NULL,
    "CreatedAt" TEXT NOT NULL,
    "Link" TEXT NULL,
    "Message" TEXT NOT NULL,
    "ReadAt" TEXT NULL,
    "Title" TEXT NOT NULL,
    "Type" TEXT NOT NULL,
    "UpdatedAt" TEXT NOT NULL,
    "UserId" TEXT NOT NULL,
    CONSTRAINT "FK_Notifications_Businesses_BusinessId" FOREIGN KEY ("BusinessId") REFERENCES "Businesses" ("Id") ON DELETE CASCADE,
    CONSTRAINT "FK_Notifications_Users_UserId" FOREIGN KEY ("UserId") REFERENCES "Users" ("Id") ON DELETE CASCADE
);
CREATE INDEX "IX_Notifications_BusinessId" ON "Notifications" ("BusinessId");
CREATE INDEX "IX_Notifications_UserId_ReadAt_CreatedAt" ON "Notifications" ("UserId", "ReadAt", "CreatedAt");

CREATE TABLE "NotificationPreferences" (
    "Id" TEXT NOT NULL PRIMARY KEY,
    "BusinessId" TEXT NOT NULL,
    "CreatedAt" TEXT NOT NULL,
    "NotifyOnDailyReminder" INTEGER NOT NULL DEFAULT 1,
    "NotifyOnJoinRequest" INTEGER NOT NULL,
    "NotifyOnLowStock" INTEGER NOT NULL,
    "NotifyOnPersonalReminder" INTEGER NOT NULL DEFAULT 1,
    "UpdatedAt" TEXT NOT NULL,
    "UserId" TEXT NOT NULL,
    CONSTRAINT "FK_NotificationPreferences_Businesses_BusinessId" FOREIGN KEY ("BusinessId") REFERENCES "Businesses" ("Id") ON DELETE CASCADE,
    CONSTRAINT "FK_NotificationPreferences_Users_UserId" FOREIGN KEY ("UserId") REFERENCES "Users" ("Id") ON DELETE CASCADE
);
CREATE INDEX "IX_NotificationPreferences_UserId" ON "NotificationPreferences" ("UserId");
CREATE UNIQUE INDEX "IX_NotificationPreferences_BusinessId_UserId" ON "NotificationPreferences" ("BusinessId", "UserId");

CREATE TABLE "PersonalReminders" (
    "Id" TEXT NOT NULL PRIMARY KEY,
    "BusinessId" TEXT NOT NULL,
    "CreatedAt" TEXT NOT NULL,
    "DueAt" TEXT NOT NULL,
    "Message" TEXT NOT NULL,
    "TriggeredAt" TEXT NULL,
    "UpdatedAt" TEXT NOT NULL,
    "UserId" TEXT NOT NULL,
    CONSTRAINT "FK_PersonalReminders_Businesses_BusinessId" FOREIGN KEY ("BusinessId") REFERENCES "Businesses" ("Id") ON DELETE CASCADE,
    CONSTRAINT "FK_PersonalReminders_Users_UserId" FOREIGN KEY ("UserId") REFERENCES "Users" ("Id") ON DELETE CASCADE
);
CREATE INDEX "IX_PersonalReminders_BusinessId" ON "PersonalReminders" ("BusinessId");
CREATE INDEX "IX_PersonalReminders_UserId_TriggeredAt_DueAt" ON "PersonalReminders" ("UserId", "TriggeredAt", "DueAt");

CREATE TABLE "IdempotencyKeys" (
    "Id" TEXT NOT NULL PRIMARY KEY,
    "BusinessId" TEXT NOT NULL,
    "ClientRequestId" TEXT NOT NULL,
    "CreatedAt" TEXT NOT NULL,
    "RequestType" TEXT NOT NULL,
    "ResponseJson" TEXT NOT NULL,
    "UpdatedAt" TEXT NOT NULL
);
CREATE UNIQUE INDEX "IX_IdempotencyKeys_BusinessId_ClientRequestId" ON "IdempotencyKeys" ("BusinessId", "ClientRequestId");

-- Device-local only: no BusinessId, no FK - exists before any Business row does (first
-- launch, before setup has run). Matches LocalAppSettings' desktop doc comment exactly.
CREATE TABLE "LocalAppSettings" (
    "Id" TEXT NOT NULL PRIMARY KEY,
    "CreatedAt" TEXT NOT NULL,
    "FailedUnlockAttempts" INTEGER NOT NULL,
    "PinHash" TEXT NOT NULL,
    "SetupCompletedAt" TEXT NOT NULL,
    "StoreName" TEXT NOT NULL,
    "UnlockLockedUntil" TEXT NULL,
    "UpdatedAt" TEXT NOT NULL
);
