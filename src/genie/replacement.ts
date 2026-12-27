import type { Cart, Dish } from "./protocol.js";
import type { Plan } from "./planner.js";

const base = (name: string) =>
  name
    .toLowerCase()
    .replace(/\s*\((regular|special|large|combo)\)$/, "")
    .trim();
function family(name: string) {
  // Prefer the defining ingredient or dish over a generic word like masala.
  return (
    name.match(
      /\b(biryani|dosa|paneer|idli|vada|rice|noodles|paratha|salad|roll|chicken|dal|thali)\b/,
    )?.[1] ?? name
  );
}

export function replacement(cart: Cart, old: Dish, menu: Dish[], plan: Plan) {
  const original = base(old.name);
  const sameDish = (d: Dish) => base(d.name) === original;
  const occupied = new Set(cart.items.map((i) => i.dish.id));
  const candidates = menu.filter((d) => {
    if (occupied.has(d.id) || d.restaurantId !== old.restaurantId) return false;
    if (plan.spiceChange === "milder" && d.spiceLevel >= old.spiceLevel)
      return false;
    if (plan.spiceChange === "hotter" && d.spiceLevel <= old.spiceLevel)
      return false;
    // For an explicit replacement the catalogue already matched the name
    // or cuisine. A relative edit must preserve the original kind of food.
    if (plan.dish) return true;
    return (
      d.vegType === old.vegType &&
      (!old.jainFriendly || d.jainFriendly) &&
      family(base(d.name)) === family(original)
    );
  });
  return candidates.sort(
    (a, b) =>
      Number(sameDish(b)) - Number(sameDish(a)) ||
      Number(a.price > old.price) - Number(b.price > old.price) ||
      Math.abs(a.spiceLevel - old.spiceLevel) -
        Math.abs(b.spiceLevel - old.spiceLevel) ||
      a.price - b.price ||
      b.rating - a.rating ||
      a.id.localeCompare(b.id),
  )[0];
}
