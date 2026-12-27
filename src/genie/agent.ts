import { randomUUID } from "node:crypto";
import { dishIssue, narrow } from "../commerce/rules.js";
import type { Approval, Cart, Emit, Offer, Turn } from "./protocol.js";
import { type Call, ToolFailure } from "./bridge.js";
import { localPlan, planTurn, type Plan } from "./planner.js";
import {
  mealFor,
  rankOffers,
  requestKind,
  type Context,
  type RequestKind,
  type Candidate,
} from "./suggestions.js";
import { command, isHinglish } from "./hinglish.js";
import { retrySearch, type Retry } from "./alternatives.js";
import {
  constrained,
  ingredientQuestion,
  mergePreferences,
  preferenceNote,
  type Preferences,
} from "./preferences.js";
import { replacement } from "./replacement.js";
import {
  answerClarification,
  cartDetails,
  cartSummary,
  moreOptions,
  refinement,
  refineSearch,
  resolveOffer,
  type Clarification,
  type Suggestions,
} from "./dialogue.js";

type Pending = {
  approval: Approval;
  confirmationId: string;
  challengeId?: string;
};
export type Conversation = {
  unverifiedDiet?: boolean;
  preferences?: Preferences;
  clarification?: Clarification;
  retry?: Retry;
  hinglish?: boolean;
  pending?: Pending;
  suggestions?: Suggestions;
  orderId?: string;
};
const cuisines = new Set([
  "south indian",
  "north indian",
  "street food",
  "chinese",
  "healthy",
  "seafood",
  "desserts",
]);
const foodFilter = (term?: string) =>
  term && cuisines.has(term.toLowerCase())
    ? { cuisine: term }
    : { dishName: term };
const errors: Record<string, string> = {
  ALLERGEN_CONFLICT:
    "That dish conflicts with an allergy. I left your cart unchanged.",
  DIET_CONFLICT:
    "That dish conflicts with your diet. I left your cart unchanged.",
  BUDGET_EXCEEDED:
    "That would exceed your cart budget. I left the quantities unchanged.",
  ETA_EXCEEDED:
    "That dish would arrive too late. Try a different dish or a longer delivery time.",
  STALE_CART: "Your cart changed. Please check the latest items and try again.",
  EMPTY_CART: "Your cart is empty. What would you like to add?",
  RESTAURANT_CLOSED:
    "That restaurant is closed. Which dish should I look for elsewhere?",
  CANCELLATION_CLOSED:
    "Preparation has already started, so this order can no longer be cancelled.",
  RESTAURANT_MISMATCH:
    "The cart can hold dishes from one restaurant. Clear it before switching.",
  ORDER_NOT_FOUND: "I couldn’t find that order in your account.",
};
export function explain(error: unknown, hindi = false) {
  if (hindi && error instanceof ToolFailure) {
    if (error.message === "BUDGET_EXCEEDED")
      return "Yeh budget se zyada hai. Cart mein koi badlav nahi hua.";
    if (
      error.message === "ALLERGEN_CONFLICT" ||
      error.message === "DIET_CONFLICT"
    )
      return "Yeh dish aapki diet ya allergy ke liye theek nahi hai.";
    if (
      error.message.includes("CONFIRMATION") ||
      error.message === "STALE_CART"
    )
      return "Cart phir se review kijiye. Purani approval ab valid nahi hai.";
  }
  if (error instanceof ToolFailure)
    return (
      errors[error.message] ??
      (error.message.includes("CONFIRMATION")
        ? "That approval is no longer valid. Review your cart again."
        : "I couldn’t complete that request. Please check the cart before retrying.")
    );
  return "I lost contact with the ordering service. Check the cart and your orders before trying again.";
}

export async function respond(
  input: Turn,
  state: Conversation,
  call: Call,
  emit: Emit,
  contextFor: (kind: RequestKind) => Promise<Context>,
): Promise<string> {
  const pending = state.pending;
  const previous = state.suggestions;
  const clarification = state.clarification;
  const retry = state.retry;
  const raw = input.kind === "text" ? command(input.message) : "";
  // A short answer belongs to the last question. An old approval token
  // cannot double as permission to change the cart or retry a search.
  const shortReply =
    raw === "yes" && input.kind === "text" && !input.nonce && !pending;
  const message =
    shortReply && retry?.prompt ? retry.prompt.toLowerCase() : raw;
  const approving = message === "yes" || message === "confirm";
  if (input.kind === "text") {
    if (isHinglish(input.message)) state.hinglish = true;
    else if (!approving && !/^(no|first|second|third|[123])$/.test(message))
      state.hinglish = false;
  }
  const hi = state.hinglish ?? false;
  // Every new turn consumes the pending opportunity, including a rejection or an edit.
  state.pending = undefined;
  state.clarification = undefined;
  state.suggestions = undefined;
  state.retry = undefined;
  if (
    state.unverifiedDiet &&
    input.kind !== "cancel" &&
    input.kind !== "track" &&
    !(input.kind === "edit" && !input.quantity) &&
    !/^(?:(?:empty|clear) (?:the |my )?cart|track|status|cancel (?:my )?order|view cart)$/.test(
      message,
    )
  )
    return hi
      ? "Menu se aapki diet ya allergy verify nahi ho sakti. Is chat mein order rok diya hai. Galti hui ho toh New chat shuru karein."
      : "This menu can’t verify your dietary restriction, so I’ve paused ordering in this chat. If this was a mistake, start a new chat.";
  function ask(data: Pending) {
    state.pending = data;
    emit({ type: "approval", approval: data.approval });
    if (hi)
      return data.approval.extra
        ? "Total ₹2,000 se zyada hai. ₹" +
            data.approval.total +
            " ke liye dobara haan boliye."
        : "Cart check kar lijiye. Kya main order place kar doon?";
    return data.approval.extra
      ? "Your total is above ₹2,000. Please confirm ₹" +
          data.approval.total +
          " once more."
      : "Please review your cart. Should I place this order?";
  }
  async function preview() {
    const q = await call("preview_order");
    // The cart could have been filled through another client after being
    // cleared. Only present an approval if the chat limits also hold.
    const limits = mergePreferences(state.preferences, q.rules);
    for (const item of q.items) {
      const issue = dishIssue(item.dish, {
        diet: limits.diet ?? q.rules.diet,
        allergens: limits.allergens ?? [],
      });
      if (issue) throw new ToolFailure(issue);
    }
    return ask({
      confirmationId: q.confirmationId,
      approval: {
        nonce: randomUUID(),
        version: q.version,
        total: q.total,
        extra: false,
        restaurant: q.restaurant?.name ?? "",
        expiresAt: q.expiresAt,
        address: q.delivery.address,
        items: q.items,
        etaMinutes: q.etaMinutes,
      },
    });
  }
  if (shortReply && previous && approving) {
    const selected =
      previous.focus ?? (previous.offers.length === 1 ? 0 : undefined);
    if (selected !== undefined)
      return addOffer(
        previous.offers[selected]!,
        previous.plan,
        previous.version,
      );
    state.suggestions = previous;
    emit({
      type: "offers",
      offers: previous.offers,
      quantity: previous.plan.quantity ?? 1,
    });
    return hi ? "Kaunsa option add karoon?" : "Which option should I add?";
  }
  if (input.kind === "text" && approving) {
    if (!pending || input.nonce !== pending.approval.nonce)
      return hi
        ? "Pehle apna cart review kijiye."
        : "There’s no active preview to approve. Review your cart first.";
    const result = await call("place_order", {
      confirmationId: pending.confirmationId,
      confirmed: true,
      challengeId: pending.challengeId,
    });
    if (result.status === "EXTRA_CONFIRMATION_REQUIRED")
      return ask({
        ...pending,
        challengeId: result.challengeId,
        approval: { ...pending.approval, extra: true, nonce: randomUUID() },
      });
    const order = await call("track_order", { orderId: result.orderId });
    state.orderId = order.orderId;
    emit({ type: "order", order });
    await call("view_cart");
    if (hi)
      return (
        order.restaurant.name +
        " par order place ho gaya! Updates yahin milenge."
      );
    return (
      "Order placed at " +
      order.restaurant.name +
      "! I’ll keep you updated here."
    );
  }
  // A question, qualification or correction must not reach the meal planner
  // as an instruction to add something or approve the current cart.
  if (
    pending &&
    /^(?:yes|yeah|yep|yup|sure|ok(?:ay)?|(?:ji )?haa?n?(?: ?ji)?|k[ae]?r ?do|karo|theek hai|thik hai|bilkul|confirm|place it|go ahead)\b/.test(
      message,
    )
  )
    return hi
      ? "Order place nahi hua. Cart dobara check kijiye."
      : "I haven’t placed an order. Review your cart again to confirm.";
  async function status(orderId: string, cancel = false) {
    const order = await call(cancel ? "cancel_order" : "track_order", {
      orderId,
    });
    state.orderId = order.orderId;
    emit({ type: "order", order });
    if (hi)
      return (
        "Aapka order status hai " +
        order.status.toLowerCase().replaceAll("_", " ") +
        "."
      );
    return (
      "Your order is " + order.status.toLowerCase().replaceAll("_", " ") + "."
    );
  }
  if (input.kind === "cancel") return status(input.orderId, true);
  if (input.kind === "track") return status(input.orderId);
  if (input.kind === "preview") return preview();
  if (input.kind === "edit") {
    const cart = await call("add_to_cart", {
      action: input.quantity ? "set" : "remove",
      dishId: input.dishId,
      quantity: input.quantity || undefined,
      constraints: input.quantity ? state.preferences : undefined,
      expectedVersion: input.version,
    });
    return cart.items.length && cart.valid && !state.unverifiedDiet
      ? preview()
      : "I updated your cart.";
  }
  async function addOffer(offer: Offer, plan: Plan, version: number) {
    await call("add_to_cart", {
      dishId: offer.dish.id,
      quantity: plan.quantity ?? 1,
      expectedVersion: version,
      constraints: limits(constrained(plan, state.preferences)),
    });
    emit({
      type: "text",
      text: hi
        ? offer.dish.name + " cart mein add ho gaya. "
        : "Added " + offer.dish.name + " to your cart. ",
    });
    return preview();
  }
  if (input.kind === "choose") {
    const offer = previous?.offers.find((o) => o.dish.id === input.dishId);
    if (!offer || !previous)
      return "Those suggestions are out of date. What should I look for now?";
    return addOffer(offer, previous.plan, previous.version);
  }
  if (
    /^(no|no thanks|not now|stop|never mind|nevermind|cancel)[!. ]*$/.test(
      message,
    )
  )
    return hi
      ? "Theek hai, order place nahi hua."
      : "Okay, I haven’t placed an order.";
  if (
    /^(track|where is|status|order status|track my|cancel my order|cancel order)\b/.test(
      message,
    )
  ) {
    return state.orderId
      ? status(state.orderId, /^cancel (my )?order[.! ]*$/.test(message))
      : "I don’t see an order yet.";
  }
  if (
    /^(checkout|preview|review( my)?( cart| order)?|place my order)[!. ]*$/.test(
      message,
    )
  )
    return preview();
  if (/^(clear|empty) (the |my )?cart[!. ]*$/.test(message)) {
    await call("add_to_cart", { action: "clear" });
    return (
      (hi ? "Cart ab khaali hai." : "Your cart is empty now.") +
      preferenceNote(state.preferences, hi)
    );
  }
  if (
    /\b(?:(?:do not|don['’]?t|never|not ready to|please don['’]?t) (?:order|add|place|buy|checkout|confirm)|(?:order|add) mat (?:kar|karo|karna)|mat (?:mangwao|mangao))\b/.test(
      message,
    )
  )
    return hi
      ? "Theek hai. Cart mein koi badlav nahi hua."
      : "I haven’t changed the cart or placed an order. Which options would you like to see?";
  if (
    /^(?:hi|hey|hello|hey genie|hello genie|namaste|help|what can you do|how does this work)[!?]*$/.test(
      message,
    )
  ) {
    state.suggestions = previous;
    state.clarification = clarification;
    state.retry = retry;
    return hi || message.startsWith("namaste")
      ? "Namaste! Main dishes aur delivery time compare kar sakta hoon. Aap kya khana chahenge?"
      : "Hi! I can find dishes, compare prices and delivery times, or change your cart. What would you like to eat?";
  }
  if (
    /^(?:thanks|thank you|thank you so much|shukriya|dhanyavaad)$/.test(message)
  ) {
    state.suggestions = previous;
    state.clarification = clarification;
    state.retry = retry;
    return hi ? "Khushi hui!" : "You’re welcome!";
  }
  if (/\b(vegan|kosher|halal)\b/.test(message))
    return "I can’t verify that requirement from this menu. I haven’t added anything.";
  if (previous) {
    const ref = resolveOffer(message, previous, hi);
    if (ref?.kind === "choose")
      return addOffer(
        previous.offers[ref.index]!,
        previous.plan,
        previous.version,
      );
    if (ref?.kind === "answer") {
      state.suggestions = { ...previous, focus: ref.focus };
      return ref.text;
    }
  }
  const cart = await call("view_cart");
  const info = cartDetails(message, cart, hi);
  const cartQuestion =
    /^(?:(?:show|view|open|what's in|what is in|check) (?:me )?)?(?:my |the )?cart\??$/.test(
      message,
    );
  if (
    info ||
    cartQuestion ||
    (cart.items.length &&
      /^(?:what(?:'s| is) (?:the |my )?(?:total|eta|delivery time)|how much(?: is it| is the total| will it cost)?|how long(?: will it take)?|when will it arrive|kitna (?:time lagega|hua)|total batao|eta|total)\??$/.test(
        message,
      ))
  ) {
    const summary = info ?? cartSummary(cart, hi);
    if (pending && cart.valid && pending.approval.version === cart.version)
      return summary + " " + (await preview());
    if (previous?.version === cart.version) state.suggestions = previous;
    return summary;
  }
  const answer =
    clarification && answerClarification(message, clarification, cart);
  const explicitKind = requestKind(message.replace(/[?!]+$/, ""));
  const seen =
    previous && moreOptions(message)
      ? [...(previous.seen ?? []), ...previous.offers.map((o) => o.dish.id)]
      : undefined;
  const unseen = (dish: Offer["dish"]) => !seen?.includes(dish.id);
  const changes =
    !explicitKind && previous
      ? seen
        ? previous.plan
        : refinement(message, previous.plan)
      : undefined;
  if (changes && previous?.version !== cart.version) return errors.STALE_CART!;
  const revised = answer ?? changes ?? retrySearch(message, retry, cart);
  if (typeof revised === "string") return revised;
  // Keep past orders, weather and personal ranking out of the model. Memory
  // requests only offer choices, even when phrased as "order my usual".
  const kind = explicitKind ?? (changes ? previous?.kind : undefined);
  const context = previous?.kind
    ? undefined
    : (previous ??
      (clarification?.field === "food" ? clarification : undefined));
  const { plan: proposed, mode } = revised
    ? { plan: revised, mode: "local" as const }
    : kind
      ? {
          plan: {
            ...localPlan(
              message.replace(
                /\bfrom (?:my )?(past orders|order history|last time)\b/g,
                "",
              ),
            ),
            intent: "browse" as const,
          },
          mode: "local" as const,
        }
      : await planTurn(
          message,
          cart.items.map((i) => i.dish.name),
          process.env.GEMINI_API_KEY,
          fetch,
          context && {
            dish: context.plan.dish,
            quantity: context.plan.quantity,
            question: previous ? "choose" : "food",
          },
        );
  emit({ type: "mode", mode });
  const plan = constrained(proposed, state.preferences);
  // Gemini may point to a displayed option, but only local code computes
  // prices, times and ratings. A model reference never selects a cart item.
  if (
    previous &&
    context &&
    mode === "gemini" &&
    (plan.compareBy || plan.inspectOption) &&
    !plan.continueSearch &&
    !plan.unknownRestriction &&
    !proposed.allergens?.length &&
    !proposed.diet &&
    !plan.maxTotal &&
    !plan.maxEtaMinutes
  ) {
    if (previous.version !== cart.version) return errors.STALE_CART!;
    const ref = resolveOffer(message, previous, hi, plan);
    if (ref?.kind === "answer") {
      state.suggestions = { ...previous, focus: ref.focus };
      return ref.text;
    }
  }
  if (
    context &&
    plan.continueSearch &&
    ["browse", "clarify"].includes(plan.intent) &&
    !plan.unknownRestriction
  ) {
    if (context.version !== cart.version) return errors.STALE_CART!;
    Object.assign(plan, refineSearch(context.plan, plan));
  }
  if (plan.unknownRestriction)
    return "I can’t verify every ingredient you’ve excluded from this menu. I left the cart unchanged.";
  if (
    !ingredientQuestion(message) &&
    (proposed.allergens?.length ||
      (proposed.diet && proposed.diet !== "nonveg"))
  )
    state.preferences = mergePreferences(state.preferences, proposed);
  if (plan.intent === "clarify") {
    state.clarification = { field: "food", version: cart.version, plan };
    if (plan.quantity && !plan.dish)
      return hi
        ? plan.quantity + " servings ke liye kaunsi dish chahiye?"
        : "Which dish should I look for (" + plan.quantity + " servings)?";
    return hi
      ? "Aapko kaunsi dish ya cuisine chahiye?"
      : "What kind of dish or cuisine are you in the mood for?";
  }
  if (
    !Number.isSafeInteger(plan.quantity ?? 1) ||
    (plan.quantity ?? 1) < 1 ||
    (plan.quantity ?? 1) > 99
  )
    return "How many servings would you like, between 1 and 99?";
  if ((plan.maxTotal ?? 1) <= 0) return "What total budget should I use?";
  if ((plan.maxEtaMinutes ?? 1) < 1 || (plan.maxEtaMinutes ?? 1) > 1440)
    return "How many minutes can you allow for delivery today?";
  const rules = narrow(
    {
      requestedDiet: cart.rules.diet,
      extraAllergens: cart.rules.allergens,
      maxEtaMinutes: cart.rules.maxEtaMinutes,
      maxTotal: cart.rules.maxTotal,
    },
    plan,
  );
  const restrictions = {
    diet: rules.requestedDiet,
    excludeAllergens: rules.extraAllergens,
    maxEtaMinutes: rules.maxEtaMinutes ?? undefined,
  };
  if (["set", "swap", "remove"].includes(plan.intent)) {
    const line = targetLine(cart, plan.target);
    if (!line) {
      if (cart.items.length) {
        state.clarification = { field: "line", version: cart.version, plan };
        const choices = cart.items
          .map((i, index) => index + 1 + ". " + i.dish.name)
          .join(", ");
        return (
          (hi
            ? "Kaunsi dish badalni hai? "
            : "Which dish would you like to change? ") + choices
        );
      }
      return hi
        ? "Kaunsi dish badalni hai?"
        : "Which dish would you like to change?";
    }
    if (plan.intent === "set" && !plan.quantity) {
      state.clarification = { field: "quantity", version: cart.version, plan };
      return "How many servings would you like?";
    }
    let replacementDishId: string | undefined;
    if (plan.intent === "swap") {
      const milder = plan.spiceChange === "milder";
      const hotter = plan.spiceChange === "hotter";
      function askReplacement() {
        state.clarification = {
          field: "replacement",
          version: cart.version,
          plan: { ...plan, target: line!.dish.name.toLowerCase() },
        };
        return hi
          ? line!.dish.name +
              " ko abhi nahi badla. Iski jagah kaunsi dish chahiye?"
          : "I kept " +
              line!.dish.name +
              " in your cart. Which dish would you like instead?";
      }
      if (!plan.dish && !plan.spiceChange) return askReplacement();
      if (hotter && line.dish.spiceLevel === 5)
        return "That dish is already at the highest spice level.";
      if (milder && !line.dish.spiceLevel)
        return "That dish is already at the mildest spice level.";
      const replacementBudget = Math.floor(
        ((rules.maxTotal ?? cart.rules.maxTotal) -
          cart.total +
          line.lineTotal) /
          (plan.quantity ?? line.quantity),
      );
      if (replacementBudget < 1) return errors.BUDGET_EXCEEDED!;
      const menu = await call("get_menu", {
        restaurantId: line.dish.restaurantId,
        ...foodFilter(plan.dish),
        maxSpice: milder ? line.dish.spiceLevel - 1 : plan.maxSpice,
        ...restrictions,
        minSpice: hotter ? line.dish.spiceLevel + 1 : plan.minSpice,
        maxPrice: replacementBudget,
      });
      replacementDishId = replacement(cart, line.dish, menu.dishes, plan)?.id;
      if (!replacementDishId) return askReplacement();
    }
    const updated = await call("add_to_cart", {
      action: plan.intent,
      dishId: line.dish.id,
      replacementDishId,
      quantity: plan.intent === "remove" ? undefined : plan.quantity,
      expectedVersion: cart.version,
      constraints: plan.intent === "remove" ? undefined : limits(plan),
    });
    if (replacementDishId) {
      const changed = updated.items.find(
        (i) => i.dish.id === replacementDishId,
      )!;
      emit({
        type: "text",
        text: hi
          ? line.dish.name + " ki jagah " + changed.dish.name + " add kiya. "
          : "Swapped " +
            line.dish.name +
            " for " +
            changed.dish.name +
            " (spice " +
            changed.dish.spiceLevel +
            "/5, ₹" +
            changed.lineTotal +
            "). ",
      });
    }
    return updated.items.length && updated.valid
      ? preview()
      : "I updated your cart.";
  }

  const budget =
    Math.min(cart.rules.maxTotal, plan.maxTotal ?? Infinity) - cart.total;
  const maxPrice = Math.floor(budget / (plan.quantity ?? 1));
  if (maxPrice < 1)
    return "That would exceed your budget. Remove an item or reduce the quantity first.";
  const filters = {
    ...foodFilter(plan.dish),
    ...restrictions,
    maxPrice,
    minSpice: plan.minSpice,
    maxSpice: plan.maxSpice,
    sort: restrictions.maxEtaMinutes ? "eta" : "rating",
  };
  let offers: Offer[];
  let restaurant = cart.restaurant;
  function exhausted() {
    state.clarification = {
      field: "food",
      plan: { ...plan, dish: undefined, restaurant: undefined },
      version: cart.version,
    };
    return hi
      ? "Inhi preferences mein aur options nahi mile. Kaunsi aur dish dikhaun?"
      : "There are no more matches with those preferences. What other dish would you like to try?";
  }
  function rememberMiss(prompt?: string) {
    // Bind the miss to the effective limits, even if the profile is later loosened.
    state.retry = {
      plan: {
        ...plan,
        diet: rules.requestedDiet ?? undefined,
        allergens: rules.extraAllergens,
        maxEtaMinutes: rules.maxEtaMinutes ?? undefined,
        maxTotal: rules.maxTotal ?? undefined,
      },
      version: cart.version,
      prompt,
    };
    if (prompt) emit({ type: "alternatives", prompt });
  }
  if (
    kind &&
    (!cart.valid ||
      (rules.maxEtaMinutes !== null &&
        (cart.etaMinutes ?? 0) > rules.maxEtaMinutes) ||
      cart.items.some((i) =>
        dishIssue(i.dish, {
          diet: rules.requestedDiet ?? cart.rules.diet,
          allergens: rules.extraAllergens,
        }),
      ))
  )
    return "Please review the items already in your cart before asking for more suggestions.";
  if (plan.restaurant) {
    if (plan.restaurant.length > 100)
      return "Which restaurant should I search for?";
    if (restaurant && restaurant.name.toLowerCase() !== plan.restaurant)
      return errors.RESTAURANT_MISMATCH!;
    if (!restaurant) {
      const found = await call("search_restaurants", {
        ...filters,
        q: plan.restaurant,
      });
      restaurant =
        found.restaurants.find(
          (r) => r.name.toLowerCase() === plan.restaurant,
        ) ?? null;
      if (!restaurant) {
        rememberMiss("Show alternatives");
        return "I couldn’t find a matching open restaurant with that name and your preferences. Would you like to see other restaurants?";
      }
    }
  }
  if (kind) {
    const candidates: Candidate[] = [];
    if (restaurant) {
      const menu = await call("get_menu", {
        restaurantId: restaurant.id,
        ...filters,
      });
      for (const dish of menu.dishes)
        candidates.push({
          dish,
          restaurant: menu.restaurant.name,
          cuisine: menu.restaurant.cuisine,
        });
    } else {
      const result = await call("search_restaurants", {
        ...filters,
        includeDishes: true,
      });
      for (const r of result.restaurants)
        for (const dish of r.dishes ?? [r.topDish])
          candidates.push({ dish, restaurant: r.name, cuisine: r.cuisine });
    }
    const context = await contextFor(kind);
    const meal = changes && previous?.meal ? previous.meal : mealFor(message);
    const counts = new Map(cart.items.map((i) => [i.dish.id, i.quantity]));
    offers = rankOffers(
      candidates.filter(
        (c) =>
          unseen(c.dish) &&
          (counts.get(c.dish.id) ?? 0) + (plan.quantity ?? 1) <= 99,
      ),
      context,
      kind,
      meal,
    );
    if (seen && !offers.length) return exhausted();
    if (kind !== "suggest" && !offers.length) {
      if (!context.past.length)
        return hi
          ? "Is shehar mein abhi koi delivery nahi hui. “Kuch suggest karo” bolkar dekhiye."
          : "I don’t have a delivered order for you in " +
              context.city +
              " yet. Try “Suggest something for " +
              meal +
              "”.";
      return "None of those past dishes fit the current menu, cart and preferences. Try “Suggest something for me”.";
    }
    if (offers.length) {
      state.suggestions = {
        offers,
        plan,
        version: cart.version,
        kind,
        meal,
        seen,
      };
      emit({
        type: "offers",
        offers,
        quantity: plan.quantity ?? 1,
        context:
          kind === "suggest"
            ? { city: context.city, meal, weather: context.weather }
            : undefined,
      });
      if (hi) return "Yeh aapke liye options hain. Kaunsa add karoon?";
      if (kind === "last")
        return "Here’s what’s available from your last delivery. Which dish would you like?";
      if (kind === "usual")
        return offers.length === 1
          ? "You’ve ordered this before. Tap Add to review it again."
          : "These are dishes you’ve ordered before. Which would you like again?";
      return "Here are my picks for " + meal + ". Which would you like to add?";
    }
  } else if (restaurant) {
    const menu = await call("get_menu", {
      restaurantId: restaurant.id,
      ...filters,
    });
    offers = menu.dishes
      .filter(unseen)
      .slice(0, 3)
      .map((dish) => ({ dish, restaurant: menu.restaurant.name }));
  } else {
    const { restaurants } = await call(
      "search_restaurants",
      seen ? { ...filters, includeDishes: true } : filters,
    );
    offers = restaurants
      .flatMap((r) =>
        (r.dishes ?? [r.topDish])
          .filter(unseen)
          .map((dish) => ({ dish, restaurant: r.name })),
      )
      .slice(0, 3);
  }
  if (!offers.length) {
    if (seen) return exhausted();
    const quantity = plan.quantity ?? 1;
    // Before suggesting a smaller party, establish what the budget actually
    // covers. Look only within the same restrictions and remaining budget.
    let affordable = quantity;
    if (quantity > 1 || plan.maxTotal !== undefined || revised) {
      const otherFilters = {
        ...restrictions,
        minSpice: plan.minSpice,
        maxSpice: plan.maxSpice,
        maxPrice: budget,
        sort: "price",
      };
      const prices = cart.restaurant
        ? (
            await call("get_menu", {
              ...otherFilters,
              restaurantId: cart.restaurant.id,
            })
          ).dishes.map((d) => d.price)
        : (await call("search_restaurants", otherFilters)).restaurants.map(
            (r) => r.minPrice,
          );
      affordable = prices.length ? Math.floor(budget / Math.min(...prices)) : 0;
    }
    const prompt =
      affordable === 0
        ? undefined
        : affordable < quantity
          ? "Show alternatives for " + affordable
          : "Show alternatives";
    rememberMiss(prompt);
    if (hi)
      return (
        "Aapki preferences ke hisaab se koi match nahi mila." +
        (rules.extraAllergens.length
          ? " Maine " +
            rules.extraAllergens.join(", ") +
            " wali dishes hata di hain."
          : "") +
        (affordable === 0
          ? " Kya aap budget ya delivery time badalna chahenge?"
          : affordable < quantity
            ? " Kya " + affordable + " servings ke liye options dikhaun?"
            : " Kya aur try karein?")
      );
    const restrictionsText = rules.extraAllergens.length
      ? " I excluded dishes containing " +
        rules.extraAllergens.map((a) => a.replaceAll("_", " ")).join(", ") +
        "."
      : "";
    const price =
      (quantity > 1 ? " for " + quantity + " servings" : "") +
      " within ₹" +
      budget;
    const explanation =
      "I couldn’t find a match" + price + "." + restrictionsText;
    if (!affordable)
      return (
        explanation +
        " No other dishes meet all those limits. What budget should I try instead?"
      );
    if (affordable < quantity)
      return (
        explanation +
        " The budget covers at most " +
        affordable +
        (affordable === 1 ? " serving." : " servings.") +
        " Would you like to see those options?"
      );
    return (
      explanation +
      (quantity > 1
        ? " Would you like other dishes for the same number of people?"
        : " Would you like to see other dishes?")
    );
  }
  if (plan.intent === "add" && offers[0])
    return addOffer(offers[0], plan, cart.version);
  state.suggestions = { offers, plan, version: cart.version, seen };
  emit({ type: "offers", offers, quantity: plan.quantity ?? 1 });
  if (hi)
    return offers.length === 1
      ? "Ek option mila hai. Add dabakar cart check kijiye."
      : "Yeh options mile hain. Kaunsa add karoon?";
  return offers.length === 1
    ? "I found one option that fits. Tap Add to review it in your cart."
    : "Here are a few options that fit your preferences. Which one would you like?";
}
function limits({ allergens, diet, maxTotal, maxEtaMinutes }: Plan) {
  return { allergens, diet, maxTotal, maxEtaMinutes };
}
function targetLine(cart: Cart, target?: string) {
  const matches = target
    ? cart.items.filter((i) =>
        i.dish.name.toLowerCase().includes(target.toLowerCase()),
      )
    : cart.items;
  return matches.length === 1 ? matches[0] : undefined;
}
