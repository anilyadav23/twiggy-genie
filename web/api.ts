import type {
  Cart,
  Order,
  Event,
  Offer,
  SuggestionContext,
  Approval,
  ToolEvent,
} from "../src/genie/protocol.js";
export type Profile = {
  email: string | null;
  city: string;
  address: string | null;
  diet: string;
  budget: number;
  allergens: string[];
  isEval: boolean;
};
export type Past = {
  id: string;
  restaurant: { name: string };
  total: number;
  createdAt: string;
  status: string;
};
export type Snapshot = {
  cart: Cart;
  orders: Past[];
  mode: string;
  groupUntil: string | null;
};
export type Entry = {
  id: string;
  question: string;
  text: string;
  tools: ToolEvent[];
  approval?: Approval;
  offers?: Offer[];
  quantity?: number;
  alternatives?: string;
  context?: SuggestionContext;
  order?: Order;
  error?: boolean;
};
export const defaults = {
  city: "Bengaluru",
  budget: 500,
  diet: "veg",
  allergens: ["peanut"],
};
export const diets: Record<string, string> = {
  veg: "Vegetarian",
  nonveg: "Non-vegetarian",
  jain: "Jain",
  eggetarian: "Eggetarian",
};
export const cities = [
  "Bengaluru",
  "Mumbai",
  "Pune",
  "Chennai",
  "Hyderabad",
  "Delhi",
];
export const allergens = [
  "dairy",
  "egg",
  "gluten",
  "peanut",
  "shellfish",
  "soy",
  "tree_nut",
];
export const getToken = () => sessionStorage.getItem("twiggy-token");
export const setToken = (token: string) =>
  sessionStorage.setItem("twiggy-token", token);
async function fetchApi(path: string, body?: object, signal?: AbortSignal) {
  const token = getToken();
  const response = await fetch("/api/" + path, {
    method: body ? (path === "profile" ? "PATCH" : "POST") : "GET",
    headers: {
      ...(token ? { Authorization: "Bearer " + token } : {}),
      ...(body ? { "Content-Type": "application/json" } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
    signal,
  });
  if (!response.ok) {
    if (
      response.status === 401 &&
      token === getToken() &&
      !path.startsWith("auth/")
    ) {
      sessionStorage.removeItem("twiggy-token");
      throw Error("Your session ended. Reload to reconnect.");
    }
    const failure = await response.json().catch(() => ({}));
    throw Error(
      failure.issues?.[0]?.message ??
        failure.error ??
        "Connection failed. Please try again.",
    );
  }
  return response;
}
export async function api<T>(path: string, body?: object): Promise<T> {
  const res = await fetchApi(path, body);
  return res.status === 204 ? (undefined as T) : res.json();
}
export async function events(
  path: string,
  body: object | undefined,
  signal: AbortSignal,
  update: (event: Event) => void,
) {
  const res = await fetchApi("genie/" + path, body, signal);
  if (!res.body) throw Error("Chat stream unavailable.");
  const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
  let buffer = "",
    complete = false;
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += value;
    const chunks = buffer.split("\n\n");
    buffer = chunks.pop() ?? "";
    for (const chunk of chunks) {
      if (!chunk.startsWith("data: ")) continue;
      const event = JSON.parse(chunk.slice(6)) as Event;
      if (event.type === "done") complete = true;
      update(event);
    }
  }
  if (!complete)
    throw Error("Connection interrupted. Check your cart before retrying.");
}
