import { narrow, noLimits, type Restrictions } from "../commerce/rules.js";
import type { Plan } from "./planner.js";

// Personal limits outlive an empty cart. Prices, delivery times and servings
// belong to a particular meal and must never leak into the next one.
export type Preferences = Pick<Restrictions, "diet" | "allergens">;

export function ingredientQuestion(text: string) {
  return (
    /^(?:is |are |does |do these |kya )/.test(text) &&
    !/\b(?:i(?:'m| am) allergic|my allergy|without|bina|avoid|no)\b/.test(text)
  );
}

// An unlabelled allergy cannot safely be resolved by choosing another dish.
// Do not mistake a casual "no thanks" for such a declaration.
export function unverifiedDiet(text: string, plan: Plan) {
  return (
    !ingredientQuestion(text) &&
    (/\b(?:vegan|kosher|halal)\b/.test(text) ||
      (plan.unknownRestriction &&
        /\b(?:allerg\w*|sesame|mustard|onions?|garlic|coconut|fish|corn)\b/.test(
          text,
        )))
  );
}

export function mergePreferences(
  previous: Preferences | undefined,
  incoming: Preferences,
): Preferences {
  const { requestedDiet, extraAllergens } = narrow(
    {
      ...noLimits,
      requestedDiet: previous?.diet ?? null,
      extraAllergens: previous?.allergens ?? [],
    },
    { diet: incoming.diet, allergens: incoming.allergens },
  );
  return { diet: requestedDiet ?? undefined, allergens: extraAllergens };
}

export function constrained(plan: Plan, preferences?: Preferences): Plan {
  return preferences
    ? { ...plan, ...mergePreferences(preferences, plan) }
    : plan;
}

export function preferenceNote(prefs: Preferences | undefined, hi: boolean) {
  if (!prefs) return "";
  const exclusions = prefs.allergens
    ?.map((a) => a.replaceAll("_", " "))
    .join(", ");
  const diet = prefs.diet && prefs.diet !== "nonveg" ? prefs.diet : "";
  const limits = [diet, exclusions ? (hi ? "bina " : "no ") + exclusions : ""]
    .filter(Boolean)
    .join(" · ");
  return limits
    ? (hi ? " Is chat mein " : " I’ll keep these limits for this chat · ") +
        limits +
        (hi ? " yaad rakhunga." : ".")
    : "";
}
