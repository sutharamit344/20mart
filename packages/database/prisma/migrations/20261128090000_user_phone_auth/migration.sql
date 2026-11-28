-- Mobile number + OTP sign-in (Firebase Phone Auth). Nullable; existing rows unaffected.
ALTER TABLE "User" ADD COLUMN "phoneNumber" TEXT;
ALTER TABLE "User" ADD COLUMN "phoneVerifiedAt" TIMESTAMP(3);
CREATE UNIQUE INDEX "User_phoneNumber_key" ON "User"("phoneNumber");
