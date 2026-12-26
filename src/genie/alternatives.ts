import { localPlan, type Plan } from "./planner.js";
import type { Cart } from "./protocol.js";

export type Retry = { version: number; plan: Plan; prompt?: string };
const alternative =
  /^(?:show(?: me)? |find |try )?(?:alternatives?|other (?:dishes|options)|something else|aur options)(?: for (\d+|one|two|three|four|five|six|seven|eight|nine|ten))?(?: (under|within|below|up to) (?:₹|rs\.? ?|inr )?(\d[\d,]*))?[.!?]*$/;

// A missed search grants no cart authority. Only an explicit follow-up may
// drop its dish/restaurant filter. Unspecified constraints stay in effect.
export function retrySearch(
  message: string,
  retry: Retry | undefined,
  cart: Cart,
): Plan | string | undefined {
  // Also accept a direct answer to a request for a different quantity or cap.
  const reply =
    retry && /^(?:for |under |within |below |up to )/.test(message)
      ? "show alternatives " + message
      : message;
  const match = alternative.exec(reply);
  if (!match) return;
  if (!retry || cart.version !== retry.version)
    return "Which dish or cuisine should I search for?";
  const { plan } = retry;
  const edit = localPlan(reply);
  if (match[1] && (!edit.quantity || edit.quantity > 99))
    return "How many servings would you like, between 1 and 99?";
  if (match[2] && (!edit.maxTotal || edit.maxTotal < 1))
    return "What total budget should I use?";
  return {
    intent: "browse",
    diet: plan.diet,
    allergens: plan.allergens,
    maxEtaMinutes: plan.maxEtaMinutes,
    minSpice: plan.minSpice,
    maxSpice: plan.maxSpice,
    maxTotal: match[2] ? edit.maxTotal : plan.maxTotal,
    quantity: match[1] ? edit.quantity : plan.quantity,
  };
}
