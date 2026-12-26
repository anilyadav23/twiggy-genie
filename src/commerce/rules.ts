import type {
  Allergen,
  Cart,
  City,
  Diet,
  Dish,
  Restaurant,
  User,
} from "../generated/prisma/client.js";

export class CommerceError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
    public details?: object,
  ) {
    super(message);
  }
}

export const profileSelect = {
  city: true,
  lat: true,
  lng: true,
  diet: true,
  allergens: true,
  budget: true,
} as const;
export type Profile = Pick<User, keyof typeof profileSelect>;
export type Limits = Pick<
  Cart,
  "requestedDiet" | "extraAllergens" | "maxTotal" | "maxEtaMinutes"
>;
export type Restrictions = {
  diet?: Diet;
  allergens?: Allergen[];
  maxTotal?: number;
  maxEtaMinutes?: number;
};

export const noLimits: Limits = {
  requestedDiet: null,
  extraAllergens: [],
  maxTotal: null,
  maxEtaMinutes: null,
};

// All four sets of permitted dish types are nested, from smallest to largest.
const rank: Record<Diet, number> = {
  jain: 0,
  veg: 1,
  eggetarian: 2,
  nonveg: 3,
};
function stricter(a: Diet | null, b?: Diet) {
  if (!a) return b ?? null;
  return b && rank[b] < rank[a] ? b : a;
}
function lower(a: number | null, b?: number) {
  return b === undefined ? a : Math.min(a ?? b, b);
}
export function narrow(limits: Limits, request: Restrictions = {}): Limits {
  return {
    requestedDiet: stricter(limits.requestedDiet, request.diet),
    extraAllergens: [
      ...new Set([...limits.extraAllergens, ...(request.allergens ?? [])]),
    ],
    maxTotal: lower(limits.maxTotal, request.maxTotal),
    maxEtaMinutes: lower(limits.maxEtaMinutes, request.maxEtaMinutes),
  };
}

export function effectiveRules(profile: Profile, limits: Limits) {
  return {
    diet: stricter(limits.requestedDiet, profile.diet) ?? profile.diet,
    allergens: [...new Set([...profile.allergens, ...limits.extraAllergens])],
    maxTotal: Math.min(profile.budget, limits.maxTotal ?? profile.budget),
    maxEtaMinutes: limits.maxEtaMinutes,
  };
}
export type Rules = ReturnType<typeof effectiveRules>;

export function dishIssue(
  dish: Pick<Dish, "vegType" | "jainFriendly" | "allergens">,
  rules: Pick<Rules, "diet" | "allergens">,
) {
  if (!Array.isArray(dish.allergens)) return "UNKNOWN_ALLERGENS";
  if (
    dish.allergens.some((a) => rules.allergens.includes(a)) ||
    (dish.vegType === "egg" && rules.allergens.includes("egg"))
  )
    return "ALLERGEN_CONFLICT";
  switch (dish.vegType) {
    case "veg":
      return rules.diet === "jain" && !dish.jainFriendly
        ? "DIET_CONFLICT"
        : null;
    case "egg":
      return rules.diet === "eggetarian" || rules.diet === "nonveg"
        ? null
        : "DIET_CONFLICT";
    case "nonveg":
      return rules.diet === "nonveg" ? null : "DIET_CONFLICT";
    default:
      return "DIET_CONFLICT";
  }
}

// Fixed v1 city centroids, including closed listings. Never infer a precise address.
export const centers: Record<City, [number, number]> = {
  Bengaluru: [12.96801, 77.5871],
  Chennai: [13.06893, 80.27467],
  Delhi: [28.62248, 77.21457],
  Hyderabad: [17.38923, 78.48036],
  Mumbai: [19.05897, 72.87822],
  Pune: [18.51159, 73.87447],
};
const radians = (degrees: number) => (degrees * Math.PI) / 180;
const speedKmh = 20;
export function delivery(
  profile: Pick<Profile, "lat" | "lng" | "city">,
  restaurant: Pick<Restaurant, "lat" | "lng">,
) {
  const { lat: addressLat, lng: addressLng } = profile;
  const exact = addressLat !== null && addressLng !== null;
  const [lat, lng] = exact ? [addressLat, addressLng] : centers[profile.city];
  const a =
    Math.sin(radians(restaurant.lat - lat) / 2) ** 2 +
    Math.cos(radians(lat)) *
      Math.cos(radians(restaurant.lat)) *
      Math.sin(radians(restaurant.lng - lng) / 2) ** 2;
  const km = 2 * 6371 * Math.asin(Math.sqrt(Math.min(1, a)));
  return {
    distanceKm: Number(km.toFixed(2)),
    travelMinutes: Math.ceil((km * 60) / speedKmh),
    locationSource: exact ? "profile" : "city_centroid",
  };
}

// Only structured catalogue fields cross the commerce boundary.
export const restaurantSelect = {
  id: true,
  name: true,
  city: true,
  cuisine: true,
  lat: true,
  lng: true,
  rating: true,
  openHours: true,
  isOpen: true,
  priceBand: true,
} as const;
export type Listing = Pick<Restaurant, keyof typeof restaurantSelect>;
export function describeRestaurant(profile: Profile, restaurant: Listing) {
  const { id, name, city, cuisine, rating, openHours, isOpen, priceBand } =
    restaurant;
  return {
    id,
    name,
    city,
    cuisine,
    rating,
    openHours,
    isOpen,
    priceBand,
    ...delivery(profile, restaurant),
  };
}
export function describeDish(dish: Dish, travelMinutes: number) {
  const {
    id,
    restaurantId,
    name,
    price,
    rating,
    vegType,
    jainFriendly,
    spiceLevel,
    allergens,
    prepMinutes,
  } = dish;
  return {
    id,
    restaurantId,
    name,
    price,
    rating,
    vegType,
    jainFriendly,
    spiceLevel,
    allergens,
    prepMinutes,
    etaMinutes: prepMinutes + travelMinutes,
  };
}
