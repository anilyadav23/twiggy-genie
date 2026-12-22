-- Additional restrictions from the current order can only narrow profile rules.
ALTER TABLE "Cart"
  ADD COLUMN "requestedDiet" "Diet",
  ADD COLUMN "extraAllergens" "Allergen"[] NOT NULL DEFAULT ARRAY[]::"Allergen"[],
  ADD COLUMN "maxTotal" INTEGER CHECK ("maxTotal" > 0),
  ADD COLUMN "maxEtaMinutes" INTEGER CHECK ("maxEtaMinutes" > 0);
