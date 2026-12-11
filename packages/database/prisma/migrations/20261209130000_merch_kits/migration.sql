CREATE TYPE "KitKind" AS ENUM ('READY_MADE','CUSTOM');
CREATE TYPE "KitStatus" AS ENUM ('DRAFT','ACTIVE','HIDDEN');
CREATE TABLE "MerchKit" ("id" TEXT NOT NULL PRIMARY KEY,"slug" TEXT NOT NULL UNIQUE,"name" TEXT NOT NULL,"description" TEXT,"kind" "KitKind" NOT NULL,"status" "KitStatus" NOT NULL DEFAULT 'DRAFT',"featured" BOOLEAN NOT NULL DEFAULT false,"userId" TEXT,"items" JSONB NOT NULL,"createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,"updatedAt" TIMESTAMP(3) NOT NULL,
CONSTRAINT "MerchKit_owner_check" CHECK (("kind"='READY_MADE' AND "userId" IS NULL) OR ("kind"='CUSTOM' AND "userId" IS NOT NULL AND NOT "featured" AND "status"='DRAFT')),
CONSTRAINT "MerchKit_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE);
CREATE INDEX "MerchKit_kind_status_featured_idx" ON "MerchKit"("kind","status","featured");
CREATE INDEX "MerchKit_userId_updatedAt_idx" ON "MerchKit"("userId","updatedAt");
ALTER TABLE "Cart" ADD COLUMN "kitGroups" JSONB NOT NULL DEFAULT '[]';
