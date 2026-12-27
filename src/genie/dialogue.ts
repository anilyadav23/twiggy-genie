import { narrow } from "../commerce/rules.js";
import { localPlan, type Plan } from "./planner.js";
import type { Cart, Offer } from "./protocol.js";
import type { RequestKind, mealFor } from "./suggestions.js";

export type Suggestions = {
  offers: Offer[];
  plan: Plan;
  version: number;
  focus?: number;
  kind?: RequestKind;
  meal?: ReturnType<typeof mealFor>;
  seen?: string[];
};
export type Clarification = {
  plan: Plan;
  version: number;
  field: "food" | "line" | "quantity" | "replacement";
};

// The dialogue stores only a structured search and the actual choices. Keep
// identifiers for checkout out of it. A reference can select an offer for
// preview, but it can never act as an answer to a checkout prompt.
const ordinals: Record<string, number> = {
  first: 0,
  "1": 0,
  "1st": 0,
  one: 0,
  pehla: 0,
  pahla: 0,
  second: 1,
  "2": 1,
  "2nd": 1,
  two: 1,
  doosra: 1,
  dusra: 1,
  third: 2,
  "3": 2,
  "3rd": 2,
  three: 2,
  teesra: 2,
  tisra: 2,
};
const pointing =
  /^(?:it|this|that|that one|this one|the same one|wahi|yeh|isko|ise|usko|woh wala)$/;
const comparison =
  /\b(?:cheap(?:er|est)|least expensive|lowest price|sasta|sasti|fast(?:er|est)|quick(?:er|est)|jaldi|highest rated|best rated|least spicy|mildest|spiciest)\b/;
const details =
  /\b(?:which|tell me|what|how|is|does|can you|compare|details|about|cost|price|total|rating|spice level|allerg\w*|contains?|ingredients?|eta|delivery time|kitne|kitna|kaunsa|kaun sa|batao|kya)\b|\?/;
const newLimit =
  /\b(?:under|within|without|bina|instead|rather|only|se kam|ke andar|budget|avoid|exclude|allergic|no|nahi|allergy to)\b/;

function clean(text: string) {
  return text
    .replace(/(\d),(?=\d{3}\b)/g, "$1")
    .replace(/[,!.?]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^(?:actually|please|okay|ok|haan|yeah|yes) /, "")
    .replace(/ please$/, "");
}
function reference(text: string) {
  return text
    .replace(
      /^(?:i(?:'ll| will) (?:have|take)|let['’]s (?:go with|do)|go with|give me|add|order|choose|pick|take|select|mujhe) /,
      "",
    )
    .replace(
      /(?: to (?:my |the )?cart| add karo| kar do| ker do| chahiye| lena hai)$/,
      "",
    )
    .replace(/^(?:the |option (?:number )?|number )/, "")
    .trim();
}
function ordinal(text: string) {
  const term = text.replace(/ (?:one|option|item|wala|wali)$/, "");
  return Object.hasOwn(ordinals, term) ? ordinals[term] : undefined;
}
function describe(o: Offer, quantity: number, hi: boolean, message: string) {
  const d = o.dish;
  const amount = quantity > 1 ? quantity + " × " : "";
  const label = amount + d.name + " · " + o.restaurant;
  const allergens = d.allergens.length
    ? d.allergens.join(", ").replaceAll("_", " ")
    : hi
      ? "koi listed nahi"
      : "none listed";
  const facts = [
    {
      pattern:
        /\b(cheap\w*|sast[ai]|price|cost|how much|kitne ka|kitna paisa|total|expensive)\b/,
      value: "₹" + d.price * quantity,
    },
    {
      pattern: /\b(eta|fast\w*|quick\w*|delivery|time|how long|when|jaldi)\b/,
      value: d.etaMinutes + " min",
    },
    {
      pattern: /\b(veg\w*|nonveg|jain|diet)\b/,
      value: d.vegType + (d.jainFriendly ? " · Jain-friendly" : ""),
    },
    { pattern: /\b(rating|rated|stars)\b/, value: d.rating + "/5" },
    {
      pattern: /\b(spic\w*|mild\w*|teekha|tikha)\b/,
      value: "Spice " + d.spiceLevel + "/5",
    },
    {
      pattern:
        /\b(allerg\w*|contains?|ingredients?|nuts?|peanuts?|dairy|milk|eggs?|gluten|soy|moongfali)\b/,
      value: "Allergens · " + allergens,
    },
  ];
  const relevant = facts.filter((f) => f.pattern.test(message));
  return (
    [label, ...(relevant.length ? relevant : facts).map((f) => f.value)].join(
      " · ",
    ) + "."
  );
}

export type Reference =
  | { kind: "choose"; index: number }
  | { kind: "answer"; text: string; focus?: number };
export function resolveOffer(
  message: string,
  prev: Suggestions,
  hi: boolean,
  interpretation?: Pick<Plan, "compareBy" | "inspectOption">,
): Reference | undefined {
  const { offers, plan } = prev;
  const text = clean(message);
  const ref = reference(text);
  const choose = (index: number): Reference =>
    offers[index] ? { kind: "choose", index } : ask();
  const ask = (): Reference => ({
    kind: "answer",
    text: hi ? "Kaunsa option chahiye?" : "Which option do you mean?",
  });
  const answer = (index: number): Reference => {
    const item = offers[index];
    if (!item) return ask();
    return {
      kind: "answer",
      focus: index,
      text:
        "Option " +
        (index + 1) +
        " · " +
        describe(item, plan.quantity ?? 1, hi, message) +
        (hi ? " Isko cart mein daaloon?" : " Should I add this one?"),
    };
  };
  const question = !!interpretation || details.test(message);
  const index = ordinal(ref);
  if (newLimit.test(text)) return;
  if (interpretation?.inspectOption)
    return answer(interpretation.inspectOption - 1);
  if (/^(?:one|two|three)$/.test(text)) return ask();
  if (index !== undefined) return question ? answer(index) : choose(index);
  if (pointing.test(ref)) {
    const i = prev.focus ?? (offers.length === 1 ? 0 : undefined);
    return i === undefined ? ask() : question ? answer(i) : choose(i);
  }
  const metric = interpretation?.compareBy ?? text.match(comparison)?.[0];
  if (
    metric &&
    (question ||
      [
        metric,
        metric + " one",
        metric + " option",
        metric + " wala",
        metric + " wali",
        "sabse " + metric + " wala",
      ].includes(ref))
  ) {
    const score = ({ dish }: Offer) =>
      /fast|quick|jaldi/.test(metric)
        ? dish.etaMinutes
        : /rated/.test(metric)
          ? -dish.rating
          : /spiciest/.test(metric)
            ? -dish.spiceLevel
            : /spicy|mild/.test(metric)
              ? dish.spiceLevel
              : dish.price;
    const best = Math.min(...offers.map(score));
    const matches = offers.flatMap((o, i) => (score(o) === best ? [i] : []));
    if (matches.length !== 1)
      return {
        kind: "answer",
        text:
          (hi ? "In options mein tie hai" : "These options are tied") +
          " (" +
          matches.map((i) => i + 1).join(", ") +
          "). " +
          (hi ? "Kaunsa chahiye?" : "Which one would you like?"),
      };
    const i = matches[0]!;
    return question || metric === text ? answer(i) : choose(i);
  }
  if (question) {
    const mention = text.match(
      /\b(first|second|third|1st|2nd|3rd|pehla|dusra|doosra|teesra|option [123])\b/,
    )?.[0];
    if (mention) return answer(ordinal(mention.replace("option ", ""))!);
    if (
      /\b(price|cost|how much|how long|eta|details|tell me more|spice|spicy|teekha|rating|allerg\w*|ingredients?|contains?|delivery|kitna|kitne|batao|veg|jain|peanuts?|dairy|milk|eggs?|gluten|soy|moongfali)\b/.test(
        text,
      ) &&
      (/\b(it|that|this|one|them|these|those|iska|uska|iski|uski)\b/.test(
        text,
      ) ||
        text.split(" ").length <= 3)
    ) {
      if (prev.focus !== undefined || offers.length === 1)
        return answer(prev.focus ?? 0);
      return {
        kind: "answer",
        text: offers
          .map(
            (o, i) =>
              i + 1 + ". " + describe(o, plan.quantity ?? 1, hi, message),
          )
          .join("\n"),
      };
    }
  }
}

// A refinement always produces a new list. A new dish or quantity needs
// another explicit selection. Never silently relax exclusions or diet.
export function refineSearch(previous: Plan, change: Plan): Plan {
  const limits = narrow(
    {
      requestedDiet: previous.diet ?? null,
      extraAllergens: previous.allergens ?? [],
      maxTotal: previous.maxTotal ?? null,
      maxEtaMinutes: previous.maxEtaMinutes ?? null,
    },
    change,
  );
  const spice =
    change.minSpice !== undefined || change.maxSpice !== undefined
      ? change
      : previous;
  return {
    intent: "browse",
    dish: change.dish ?? previous.dish,
    restaurant: change.restaurant ?? previous.restaurant,
    diet: limits.requestedDiet ?? undefined,
    allergens: limits.extraAllergens,
    maxTotal: limits.maxTotal ?? undefined,
    maxEtaMinutes: limits.maxEtaMinutes ?? undefined,
    minSpice: spice.minSpice,
    maxSpice: spice.maxSpice,
    quantity: change.quantity ?? previous.quantity,
    unknownRestriction: change.unknownRestriction,
  };
}

export function moreOptions(text: string) {
  return /^(?:(?:can you |could you )?(?:show me |show |give me |find )?)?(?:more(?: options| dishes| like these)?|other (?:options|dishes)|alternatives|something else|anything else|what else(?: do you have)?|aur (?:kuch|options|dikhao)|kuch aur)(?: dikhao| dikha do| please)?$/.test(
    clean(text),
  );
}

export function refinement(text: string, prior: Plan) {
  const cleaned = clean(text);
  const change = localPlan(
    cleaned.replace(/^instead (?:of that )?| instead$/g, ""),
  );
  if (
    change.unknownRestriction ||
    change.intent === "remove" ||
    change.intent === "add"
  )
    return;
  if (change.intent === "set" && change.quantity && !change.target)
    return refineSearch(prior, change);
  if (
    /^(?:(?:make it|something|thoda|a bit|a little) )?(?:milder|less spicy|less spice|mild|kam (?:teekha|tikha|spicy)|spicier|more spicy|zyada teekha)(?: please| kar do| karo)?$/.test(
      cleaned,
    )
  )
    return refineSearch(
      prior,
      /spicier|more spicy|zyada/.test(cleaned)
        ? { intent: "browse", minSpice: 4 }
        : { intent: "browse", maxSpice: 2 },
    );
  const restriction =
    change.maxTotal !== undefined ||
    change.maxEtaMinutes !== undefined ||
    change.diet ||
    change.allergens?.length ||
    change.maxSpice !== undefined ||
    change.minSpice !== undefined;
  if (
    (restriction &&
      !change.dish &&
      !change.restaurant &&
      change.intent !== "swap") ||
    (change.dish &&
      /^(?:what about|how about|instead|actually|rather|maybe)[, ]| instead[?]?$/.test(
        text,
      ))
  )
    return refineSearch(prior, change);
}

export function answerClarification(
  text: string,
  previous: Clarification,
  cart: Cart,
): Plan | undefined {
  if (previous.version !== cart.version) return;
  const reply = clean(text);
  if (previous.field === "replacement") {
    const answer = localPlan(reply);
    if (
      answer.dish &&
      !answer.unknownRestriction &&
      !/[?]|\b(?:or|ya|not|don['’]?t|never|if|unless|mat|nahi|show|suggest|whether|would|should|can|could|what|which)\b/i.test(
        text,
      ) &&
      ["add", "browse"].includes(answer.intent)
    )
      return {
        ...refineSearch(previous.plan, answer),
        intent: "swap",
        target: previous.plan.target,
        spiceChange: previous.plan.spiceChange,
      };
  }
  if (previous.field === "line") {
    const index = ordinal(reference(reply));
    const named = cart.items.filter((i) =>
      i.dish.name.toLowerCase().includes(reply),
    );
    const line =
      index !== undefined
        ? cart.items[index]
        : named.length === 1
          ? named[0]
          : undefined;
    if (line && !text.includes("?"))
      return { ...previous.plan, target: line.dish.name.toLowerCase() };
  }
  if (
    previous.field === "quantity" &&
    /^(?:\d{1,2}|one|two|three|four|five|six|seven|eight|nine|ten|ek|do|teen|chaar|paanch)$/.test(
      reply,
    )
  )
    return {
      ...previous.plan,
      quantity: localPlan("make it " + reply).quantity,
    };
  if (previous.field === "food") {
    const answer = localPlan(text);
    if (
      answer.intent === "set" &&
      answer.quantity &&
      !answer.target &&
      !cart.items.length
    )
      return { ...refineSearch(previous.plan, answer), intent: "clarify" };
    if (answer.dish && (answer.intent === "browse" || answer.intent === "add"))
      return refineSearch(previous.plan, answer);
    if (
      answer.intent === "clarify" &&
      (answer.diet || answer.allergens?.length)
    )
      return { ...refineSearch(previous.plan, answer), intent: "clarify" };
    if (answer.intent === "browse") return refinement(text, previous.plan);
  }
}

export function cartDetails(message: string, cart: Cart, hi: boolean) {
  if (
    !cart.restaurant ||
    !cart.items.length ||
    !details.test(message) ||
    newLimit.test(message)
  )
    return;
  if (
    !/\b(it|that|this|my cart|my order|these|isme|ismein|yeh|kitna|iska)\b/.test(
      message,
    )
  )
    return;
  if (
    !/\b(spic\w*|teekha|tikha|veg|vegetarian|jain|allerg\w*|contains?|ingredients?|nuts?|peanuts?|dairy|milk|eggs?|soy|gluten|moongfali|rating)\b/.test(
      message,
    )
  )
    return;
  const restaurant = cart.restaurant.name;
  return cart.items
    .map(({ dish, quantity }) =>
      describe({ dish, restaurant }, quantity, hi, message),
    )
    .join("\n");
}

export function cartSummary(cart: Cart, hi: boolean) {
  if (!cart.items.length)
    return hi ? "Cart ab khaali hai." : "Your cart is empty.";
  const lines = cart.items
    .map((i) => i.quantity + " × " + i.dish.name + " (₹" + i.lineTotal + ")")
    .join(", ");
  return (
    lines +
    ". Total ₹" +
    cart.total +
    (cart.etaMinutes === null ? "" : " · " + cart.etaMinutes + " min") +
    "."
  );
}
