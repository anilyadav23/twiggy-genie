ALTER TABLE "Cart" ADD COLUMN "groupHash" CHAR(64), ADD COLUMN "groupUntil" TIMESTAMP(3);
CREATE UNIQUE INDEX "Cart_groupHash_key" ON "Cart"("groupHash");
