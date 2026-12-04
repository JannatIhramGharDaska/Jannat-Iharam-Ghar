-- CreateTable
CREATE TABLE "AdminPushSubscription" (
    "id" TEXT NOT NULL,
    "adminId" TEXT NOT NULL,
    "endpoint" TEXT NOT NULL,
    "p256dh" TEXT NOT NULL,
    "auth" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AdminPushSubscription_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "OrderPushJob" (
    "orderId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "nextAttempt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "leaseUntil" TIMESTAMP(3),
    "leaseToken" TEXT,
    "initialized" BOOLEAN NOT NULL DEFAULT false,
    "finishedAt" TIMESTAMP(3),

    CONSTRAINT "OrderPushJob_pkey" PRIMARY KEY ("orderId")
);

-- CreateTable
CREATE TABLE "OrderPushDelivery" (
    "orderId" TEXT NOT NULL,
    "subscriptionId" TEXT NOT NULL,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "nextAttempt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finishedAt" TIMESTAMP(3),

    CONSTRAINT "OrderPushDelivery_pkey" PRIMARY KEY ("orderId","subscriptionId")
);

-- CreateTable
CREATE TABLE "AdminPushRateLimit" (
    "key" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "count" INTEGER NOT NULL,

    CONSTRAINT "AdminPushRateLimit_pkey" PRIMARY KEY ("key")
);

-- CreateIndex
CREATE UNIQUE INDEX "AdminPushSubscription_endpoint_key" ON "AdminPushSubscription"("endpoint");

-- CreateIndex
CREATE INDEX "AdminPushSubscription_adminId_idx" ON "AdminPushSubscription"("adminId");

-- CreateIndex
CREATE INDEX "OrderPushJob_finishedAt_nextAttempt_idx" ON "OrderPushJob"("finishedAt", "nextAttempt");

-- CreateIndex
CREATE INDEX "OrderPushJob_createdAt_idx" ON "OrderPushJob"("createdAt");

-- CreateIndex
CREATE INDEX "OrderPushDelivery_subscriptionId_idx" ON "OrderPushDelivery"("subscriptionId");

-- CreateIndex
CREATE INDEX "AdminPushRateLimit_expiresAt_idx" ON "AdminPushRateLimit"("expiresAt");

-- AddForeignKey
ALTER TABLE "AdminPushSubscription" ADD CONSTRAINT "AdminPushSubscription_adminId_fkey" FOREIGN KEY ("adminId") REFERENCES "Admin"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OrderPushJob" ADD CONSTRAINT "OrderPushJob_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "Order"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OrderPushDelivery" ADD CONSTRAINT "OrderPushDelivery_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "OrderPushJob"("orderId") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OrderPushDelivery" ADD CONSTRAINT "OrderPushDelivery_subscriptionId_fkey" FOREIGN KEY ("subscriptionId") REFERENCES "AdminPushSubscription"("id") ON DELETE CASCADE ON UPDATE CASCADE;
