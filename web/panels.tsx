import React, { useState, type FormEvent } from "react";
import {
  ChevronRight,
  ShoppingBag,
  Minus,
  Plus,
  Trash2,
  Leaf,
  ShieldCheck,
  Wallet,
  ArrowRight,
  Clock3,
  Pencil,
  X,
  LogOut,
  Settings2,
  ReceiptText,
} from "lucide-react";
import {
  api,
  type Profile,
  type Past,
  cities,
  diets,
  allergens,
  defaults,
  setToken,
} from "./api";
import type { Cart, Turn } from "../src/genie/protocol";
import { EmptyBag } from "./visuals";
import { Share } from "./group";
export type Panel = "profile" | "orders" | "login" | "signup" | "cart" | null;
export type Send = (turn: Turn, label: string) => void;
const title = (s: string) =>
  s.charAt(0).toUpperCase() + s.slice(1).replaceAll("_", " ");
export function Basket({
  until,
  change,
  cart,
  profile,
  panel,
  send,
  busy,
  close,
}: {
  cart?: Cart;
  until: string | null;
  change: (v: string | null) => void;
  profile: Profile;
  panel: (v: Panel) => void;
  send: Send;
  busy: boolean;
  close: () => void;
}) {
  const count = cart?.items.reduce((n, i) => n + i.quantity, 0) ?? 0;
  const prefs = cart?.items.length ? cart.rules : undefined;
  const exclusions = prefs?.allergens ?? profile.allergens;
  return (
    <>
      <div className="basketTitle flex items-center gap-3">
        <ShoppingBag size={23} />
        <h2>Your cart</h2>
        <span className="count">{count}</span>
        <button
          className="mobile ml-auto"
          aria-label="Close cart"
          onClick={close}
        >
          <X />
        </button>
      </div>
      <div className="basketContent">
        <Share cart={cart} until={until} change={change} busy={busy} />
        {!cart || !count ? (
          <div className="empty">
            <EmptyBag />
            <h3>Your cart is empty</h3>
            <p>
              Find something you love with Genie
              <br />
              and it’ll appear here.
            </p>
          </div>
        ) : (
          <div className="filled">
            <h3>{cart.restaurant?.name}</h3>
            <p className="flex items-center gap-1.5">
              <Clock3 size={15} /> {cart.etaMinutes} min delivery ·{" "}
              {cart.restaurant?.cuisine}
            </p>
            {cart.items.map(({ dish, quantity, lineTotal }) => {
              const set = (n: number) =>
                send(
                  {
                    kind: "edit",
                    dishId: dish.id,
                    version: cart.version,
                    quantity: n,
                  },
                  n
                    ? "Make it " + n + " × " + dish.name
                    : "Remove " + dish.name,
                );
              return (
                <div key={dish.id} className="line">
                  <div className="flex justify-between gap-2">
                    <b>
                      <i className={"diet " + dish.vegType} />
                      {dish.name}
                    </b>
                    <b>₹{lineTotal}</b>
                  </div>
                  <div className="flex items-center justify-between mt-3">
                    <div className="stepper">
                      <button
                        aria-label={"Decrease " + dish.name}
                        disabled={busy}
                        onClick={() => set(quantity - 1)}
                      >
                        {quantity === 1 ? (
                          <Trash2 size={14} />
                        ) : (
                          <Minus size={14} />
                        )}
                      </button>
                      {quantity}
                      <button
                        aria-label={"Increase " + dish.name}
                        disabled={quantity === 99 || busy}
                        onClick={() => set(quantity + 1)}
                      >
                        <Plus size={14} />
                      </button>
                    </div>
                    <small>₹{dish.price} each</small>
                  </div>
                </div>
              );
            })}
            <div className="total flex justify-between">
              <span>Item total</span>₹{cart.total}
            </div>
            {cart.issues.map((issue, i) => (
              <p className="error" key={i}>
                {title(issue.code.toLowerCase())}. Please review your cart.
              </p>
            ))}
            <button
              className="primary w-full"
              disabled={busy || !cart.valid}
              onClick={() => send({ kind: "preview" }, "Review my cart")}
            >
              Review order <ArrowRight size={17} />
            </button>
          </div>
        )}
      </div>
      <div className="prefs">
        <div className="flex items-center justify-between">
          <h3>Your preferences</h3>
          <button disabled={busy} onClick={() => panel("profile")}>
            <Pencil size={14} />
            Edit
          </button>
        </div>
        <div>
          <span>
            <Leaf />
            Diet
          </span>
          <b>{diets[prefs?.diet ?? profile.diet]}</b>
        </div>
        <div>
          <span>
            <ShieldCheck />
            Avoid
          </span>
          <b>
            {exclusions.length ? exclusions.map(title).join(", ") : "None set"}
          </b>
        </div>
        <div>
          <span>
            <Wallet />
            Budget
          </span>
          <b>₹{prefs?.maxTotal ?? profile.budget}</b>
        </div>
      </div>
    </>
  );
}

export function Modal({
  view,
  profile,
  orders,
  panel,
  update,
  track,
}: {
  view: Panel;
  profile: Profile;
  orders: Past[];
  panel: (v: Panel) => void;
  update: (user: Profile) => void;
  track: (id: string) => void;
}) {
  const [form, formSet] = useState(
    view === "signup"
      ? { ...profile, ...defaults, address: "", allergens: [] }
      : profile,
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const isAuth = view === "signup" || view === "login";
  async function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const data = new FormData(e.currentTarget);
    const { diet, city, budget, allergens, address } = form;
    const fields = {
      diet,
      city,
      budget,
      allergens,
      ...(view === "signup" ||
      (address?.trim() && address.trim() !== profile.address) ||
      city !== profile.city
        ? { address: address?.trim() || "Evaluation delivery in " + city }
        : {}),
    };
    setBusy(true);
    try {
      if (isAuth) {
        const res = await api<{ token: string }>("auth/" + view, {
          email: data.get("email"),
          password: data.get("password"),
          ...(view === "signup" ? fields : {}),
        });
        setToken(res.token);
        location.reload();
      } else update(await api<Profile>("profile", fields));
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="overlay" onClick={() => panel(null)}>
      <div
        role="dialog"
        aria-modal="true"
        className="dialog"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between mb-5">
          <h2>
            {view === "orders"
              ? "Your orders"
              : view === "profile"
                ? "Your preferences"
                : view === "login"
                  ? "Sign in"
                  : "Create account"}
          </h2>
          <button onClick={() => panel(null)} aria-label="Close">
            <X size={21} />
          </button>
        </div>
        {view === "orders" ? (
          <>
            {!orders.length && (
              <p>No orders yet. Your simulated orders will appear here.</p>
            )}
            {orders.map((o) => (
              <button
                className="history"
                key={o.id}
                onClick={() => track(o.id)}
              >
                <ReceiptText />
                <span className="grow text-left">
                  <b>{o.restaurant.name}</b>
                  <br />
                  <small>
                    {new Date(o.createdAt).toLocaleDateString()} ·{" "}
                    {title(o.status.toLowerCase())}
                  </small>
                </span>
                ₹{o.total}
                <ChevronRight size={18} />
              </button>
            ))}
          </>
        ) : (
          <form onSubmit={save}>
            {isAuth && (
              <>
                <label>
                  Email
                  <input
                    required
                    type="email"
                    name="email"
                    autoComplete="email"
                  />
                </label>
                <label>
                  Password
                  <input
                    required
                    type="password"
                    name="password"
                    minLength={12}
                    placeholder="At least 12 characters"
                    autoComplete={
                      view === "login" ? "current-password" : "new-password"
                    }
                  />
                </label>
              </>
            )}
            {view !== "login" && (
              <>
                <label>
                  Delivery city
                  <select
                    value={form.city}
                    onChange={(e) =>
                      formSet({ ...form, city: e.target.value, address: "" })
                    }
                  >
                    {cities.map((c) => (
                      <option key={c}>{c}</option>
                    ))}
                  </select>
                </label>
                <label>
                  Delivery address
                  <input
                    placeholder={
                      form.isEval
                        ? "City centre for this demo"
                        : "Street address"
                    }
                    required={!form.isEval || view === "signup"}
                    value={form.address ?? ""}
                    onChange={(e) =>
                      formSet({ ...form, address: e.target.value })
                    }
                  />
                </label>
                <div className="grid grid-cols-2 gap-4">
                  <label>
                    Diet
                    <select
                      value={form.diet}
                      onChange={(e) =>
                        formSet({ ...form, diet: e.target.value })
                      }
                    >
                      {Object.entries(diets).map(([id, d]) => (
                        <option key={id} value={id}>
                          {d}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label>
                    Budget (₹)
                    <input
                      type="number"
                      min={1}
                      required
                      value={form.budget || ""}
                      onChange={(e) =>
                        formSet({ ...form, budget: Number(e.target.value) })
                      }
                    />
                  </label>
                </div>
                <fieldset>
                  <legend>Allergens to avoid</legend>
                  <div className="flex flex-wrap gap-2">
                    {allergens.map((a) => (
                      <button
                        type="button"
                        key={a}
                        aria-pressed={form.allergens.includes(a)}
                        onClick={() =>
                          formSet({
                            ...form,
                            allergens: form.allergens.includes(a)
                              ? form.allergens.filter((v) => v !== a)
                              : [...form.allergens, a],
                          })
                        }
                      >
                        {title(a)}
                      </button>
                    ))}
                  </div>
                </fieldset>
              </>
            )}
            {error && <p className="error">{error}</p>}
            <button disabled={busy} className="primary w-full mt-5">
              {isAuth
                ? view === "login"
                  ? "Sign in"
                  : "Create account"
                : "Save preferences"}
            </button>
            {isAuth ? (
              <button
                type="button"
                className="link"
                onClick={() => panel(view === "signup" ? "login" : "signup")}
              >
                {view === "login"
                  ? "New to Twiggy? Create an account"
                  : "Already have an account? Sign in"}
              </button>
            ) : profile.isEval ? (
              <button
                type="button"
                className="link"
                onClick={() => panel("login")}
              >
                Using demo profile · Sign in
              </button>
            ) : (
              <button
                type="button"
                className="link"
                onClick={async () => {
                  await api("auth/logout", {});
                  sessionStorage.removeItem("twiggy-token");
                  location.reload();
                }}
              >
                <LogOut size={14} />
                Sign out · {profile.email}
              </button>
            )}
          </form>
        )}
      </div>
    </div>
  );
}
