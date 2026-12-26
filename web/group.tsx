import React, { useEffect, useRef, useState } from "react";
import {
  UsersRound,
  Link2,
  Check,
  Copy,
  Plus,
  X,
  Search,
  ShoppingBag,
  Clock3,
  ArrowRight,
  LoaderCircle,
} from "lucide-react";
import { api, allergens, diets } from "./api";
import type { Cart } from "../src/genie/protocol";
import { Brand } from "./visuals";
import "./group.css";

type Invite = { invite: string; groupUntil: string };
const clock = (date: string) =>
  new Date(date).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
export function Share({
  cart,
  until,
  change,
  busy,
}: {
  cart?: Cart;
  until: string | null;
  change: (v: string | null) => void;
  busy: boolean;
}) {
  const [open, toggle] = useState(false);
  const [loading, wait] = useState(false);
  const [note, notify] = useState("");
  const [link, setLink] = useState<Invite>();
  const active =
    !!until && Date.parse(until) > Date.now() && !!cart?.items.length;
  const url =
    active && link?.groupUntil === until && link
      ? location.origin + "/#join=" + link.invite
      : "";
  async function manage(start: boolean) {
    if (!cart || loading) return;
    wait(true);
    notify("");
    try {
      if (start) {
        const value = await api<Invite>("group/start", {
          version: cart.version,
        });
        setLink(value);
        change(value.groupUntil);
      } else {
        await api("group/end", {});
        setLink(undefined);
        change(null);
        toggle(false);
      }
    } catch (e) {
      notify((e as Error).message);
    } finally {
      wait(false);
    }
  }
  async function copy() {
    try {
      await navigator.clipboard.writeText(url);
      notify("Link copied");
    } catch {
      notify("Select the link above to copy it manually.");
    }
  }
  return (
    <div className={"shareBox" + (active ? " sharing" : "")}>
      <button
        className="shareToggle"
        disabled={!cart || busy}
        aria-expanded={open}
        onClick={() => {
          toggle(!open);
          notify("");
        }}
      >
        <UsersRound size={17} />
        {active ? "Group order open" : "Start a group order"}
        {open ? (
          <X size={16} />
        ) : active ? (
          <span className="pulseDot" />
        ) : (
          <ArrowRight size={16} />
        )}
      </button>
      {open && (
        <div className="shareDetails">
          {!cart?.items.length ? (
            <p>
              Add a dish to pick a restaurant. Then share a link so friends can
              add to this cart.
            </p>
          ) : (
            <>
              <p>
                Anyone with the link can see the cart and add dishes from{" "}
                {cart.restaurant?.name}. Only you can edit quantities or check
                out.
              </p>
              {active && (
                <p className="groupTime">
                  <Clock3 size={14} /> Open until {clock(until!)} · Updates
                  automatically
                </p>
              )}
              {url && (
                <input
                  aria-label="Group invitation link"
                  value={url}
                  readOnly
                  onFocus={(e) => e.currentTarget.select()}
                />
              )}
              <div className="shareActions">
                {url ? (
                  <button className="primary" onClick={copy}>
                    {note === "Link copied" ? (
                      <Check size={15} />
                    ) : (
                      <Copy size={15} />
                    )}
                    Copy link
                  </button>
                ) : (
                  <button
                    className="primary"
                    disabled={loading || busy || !cart.valid}
                    onClick={() => manage(true)}
                  >
                    <Link2 size={15} />
                    {active ? "Replace link" : "Create link"}
                  </button>
                )}
                {active && (
                  <button
                    className="endLink"
                    disabled={loading || busy}
                    onClick={() => manage(false)}
                  >
                    Close group
                  </button>
                )}
              </div>
              {active && !url && (
                <p>Replacing the link will disconnect the old one.</p>
              )}
              {!active && <p>Links last up to one hour.</p>}
              {note && <p role="status">{note}</p>}
            </>
          )}
        </div>
      )}
    </div>
  );
}

type Shared = {
  version: number;
  restaurant: string;
  cuisine: string;
  groupUntil: string;
  total: number;
  items: { name: string; lineTotal: number; quantity: number }[];
  menu: {
    id: string;
    name: string;
    price: number;
    spiceLevel: number;
    vegType: string;
    jainFriendly: boolean;
    allergens: string[];
    available: boolean;
  }[];
};
export function Guest({ invite }: { invite: string }) {
  const [group, show] = useState<Shared>();
  const [diet, choose] = useState("nonveg");
  const [avoid, exclude] = useState<string[]>([]);
  const [filter, search] = useState("");
  const [error, warn] = useState("");
  const [note, notify] = useState("");
  const [busy, adding] = useState("");
  const [ready, loaded] = useState(false);
  const seq = useRef(0);
  const settings = { invite, diet, allergens: avoid };
  async function refresh() {
    const n = ++seq.current;
    try {
      const result = await api<Shared>("group/view", settings);
      if (n === seq.current) {
        show(result);
        loaded(true);
      }
    } catch (e) {
      if (n === seq.current) {
        show(undefined);
        warn((e as Error).message);
        loaded(true);
      }
    }
  }
  useEffect(() => {
    warn("");
    show(undefined);
    loaded(false);
    void refresh();
    return () => {
      seq.current++;
    };
  }, [invite, diet, avoid]);
  useEffect(() => {
    if (!group || busy) return;
    const timer = setInterval(() => {
      if (!document.hidden) void refresh();
    }, 5000);
    return () => clearInterval(timer);
  }, [group, busy]);
  async function add(item: Shared["menu"][number]) {
    if (!group || busy) return;
    seq.current++;
    adding(item.id);
    warn("");
    notify("");
    try {
      await api("group/add", {
        ...settings,
        dishId: item.id,
        version: group.version,
      });
      notify("Added " + item.name + " to the group cart.");
    } catch (e) {
      warn((e as Error).message);
    } finally {
      await refresh();
      adding("");
    }
  }
  const menu =
    group?.menu.filter((d) =>
      d.name.toLowerCase().includes(filter.trim().toLowerCase()),
    ) ?? [];
  return (
    <div className="guest">
      <header>
        <div className="head">
          <Brand />
          <span className="guestBadge">
            <UsersRound size={17} />
            Group order
          </span>
          <a href="/">Leave group</a>
        </div>
      </header>
      {!group && ready ? (
        <div className="gone">
          <UsersRound size={38} />
          <h2>Group unavailable</h2>
          <p>{error || "Ask the host for a new link."}</p>
          <a href="/" className="primary">
            Open Genie
          </a>
        </div>
      ) : (
        <div className="groupLayout">
          <section className="groupMenu">
            <div className="groupHero">
              <div>
                <span className="groupTime">
                  <Clock3 size={15} />
                  {group
                    ? "Open until " + clock(group.groupUntil)
                    : "Opening group…"}
                </span>
                <h2>{group?.restaurant ?? "Group order"}</h2>
                <p>
                  Pick your dishes. The host will review and place the order.
                </p>
              </div>
              <img src="/genie.png" alt="" />
            </div>
            <div className="groupFilters">
              <label>
                <Search size={17} />
                <input
                  placeholder="Search this menu"
                  aria-label="Search this menu"
                  value={filter}
                  onChange={(e) => search(e.target.value)}
                />
              </label>
              <select
                disabled={!!busy}
                aria-label="Your diet"
                value={diet}
                onChange={(e) => choose(e.target.value)}
              >
                {Object.entries(diets).map(([d, n]) => (
                  <option key={d} value={d}>
                    {d === "nonveg" ? "All dishes" : n}
                  </option>
                ))}
              </select>
            </div>
            <details
              className="exclusions"
              open={avoid.length > 0 || undefined}
            >
              <summary>
                Exclude allergens{avoid.length ? " (" + avoid.length + ")" : ""}
              </summary>
              <div>
                {allergens.map((a) => (
                  <button
                    key={a}
                    disabled={!!busy}
                    aria-pressed={avoid.includes(a)}
                    onClick={() =>
                      exclude(
                        avoid.includes(a)
                          ? avoid.filter((v) => v !== a)
                          : [...avoid, a],
                      )
                    }
                  >
                    {a.replace("_", " ")}
                  </button>
                ))}
              </div>
            </details>
            <div aria-live="polite" className="groupFeedback">
              {error ? <p className="error">{error}</p> : note}
            </div>
            {ready && !menu.length && (
              <p className="groupBlank">
                No matching dishes. Try another search or ask the host about the
                cart budget.
              </p>
            )}
            {menu.map((d) => (
              <div className="menuItem" key={d.id}>
                <div>
                  <b>
                    <i className={"diet " + d.vegType} />
                    {d.name}
                  </b>
                  <p>
                    ₹{d.price} · Spice {d.spiceLevel}/5
                    {d.jainFriendly ? " · Jain-friendly" : ""}
                  </p>
                  <small>
                    Listed allergens ·{" "}
                    {d.allergens.join(", ").replaceAll("_", " ") || "None"}
                  </small>
                </div>
                <button
                  className="secondary"
                  disabled={!!busy || !d.available}
                  aria-label={"Add " + d.name}
                  onClick={() => add(d)}
                >
                  {busy === d.id ? (
                    <LoaderCircle className="animate-spin" size={16} />
                  ) : d.available ? (
                    <>
                      <Plus size={16} />
                      Add
                    </>
                  ) : (
                    "At limit"
                  )}
                </button>
              </div>
            ))}
          </section>
          <section className="guestCart">
            <h3>
              <ShoppingBag size={19} /> Group cart{" "}
              <span className="count">
                {group?.items.reduce((s, i) => s + i.quantity, 0) ?? 0}
              </span>
            </h3>
            {group?.items.map((i, n) => (
              <div className="row" key={n}>
                <span>
                  {i.quantity} × {i.name}
                </span>
                <b>₹{i.lineTotal}</b>
              </div>
            ))}
            <div className="row groupTotal">
              <strong>Group total</strong>
              <strong>₹{group?.total ?? 0}</strong>
            </div>
            <p>
              Each tap adds one serving. Ask the host to change or remove an
              item.
            </p>
          </section>
        </div>
      )}
    </div>
  );
}
