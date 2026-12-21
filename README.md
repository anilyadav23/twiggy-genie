# Twiggy Genie

Twiggy Genie is a food-ordering assistant for six Indian cities. The goal is to let someone order through Twiggy's own chat or an external MCP client with the same dietary, budget and checkout rules.

**Status** — Design stage. This first commit contains the project plan. The API, MCP endpoint, web app and evaluation runner are still to be built. There are no live credentials or benchmark results yet.

## What a good order looks like

> “Order something spicy under ₹300 that arrives in 30 minutes. No peanuts. I'm vegetarian.”

Genie should search open restaurants near the delivery address, filter dishes by diet and allergens, and check the total and ETA before ranking matches. For example, the dataset's Mysore Masala Dosa (`D0001`) is vegetarian and has a spice rating of 4/5, but costs ₹343. It should never reach this cart.

If a dish fits, Genie should show the restaurant, dish, quantity, total and ETA, then wait for approval. If nothing fits, it should ask which constraint the user wants to change. Diet and allergy restrictions stay in force.

## Architecture options

| Approach | Advantage | Tradeoff |
| --- | --- | --- |
| One TypeScript project with separate commerce, MCP and chat modules | Share schemas, checkout transactions and tests in one deployment | Boundaries need tests so chat cannot bypass MCP |
| FastAPI commerce and MCP service with a React frontend | Convenient for Python-based agent experiments and evaluations | API contracts must stay aligned across Python and TypeScript |
| Independently deployed commerce, MCP and agent services | Scale and release each service separately | More network calls, credentials and failure modes to handle |

**Recommended starting point** — Use TypeScript, Node.js, Express, PostgreSQL, React and the official MCP TypeScript SDK. Deploy one backend initially. Keep commerce responsible for business rules and database writes. Genie's server-side agent should call the same authenticated `/mcp` endpoint as external clients.

```text
React chat + cart ──► Genie agent ───┐
                                     ├──► /mcp ──► Commerce ──► PostgreSQL
External MCP client ─────────────────┘                 ▲
Profile and account API ───────────────────────────────┘
```

Use a tool-calling model to interpret language and propose actions. A small state machine tracks the active item, cart version and pending approval. “Make it two” updates a single known item. With no clear item, ask “Which dish should I make two of?” A swap should validate the replacement before removing the original. Every edit requires a fresh preview.

## Planned MCP contract

Serve Streamable HTTP at `/mcp` with typed input and output schemas. Derive the user from the bearer token for every call. Scope cart, confirmation and order queries to that user.

| Tool | Responsibility |
| --- | --- |
| `search_restaurants` | Filter by city, cuisine, diet, price, rating and ETA using eligible dishes |
| `get_menu` | Return structured dish facts with stable IDs, prices, spice levels and allergens |
| `add_to_cart` | Validate the proposed cart and support quantity changes and swaps |
| `view_cart` | Return current items, quantities, total and cart version |
| `preview_order` | Recheck the cart and return a quote, expiry and confirmation ID |
| `place_order` | Validate and consume the confirmation ID in the order transaction |
| `track_order` | Return the authenticated user's order status and ETA |
| `cancel_order` | Cancel an eligible order and stop further simulated transitions |

### Getting a test token once the service is running

Set `BASE_URL` to the deployed server URL. Each request will create an isolated evaluation user. Example for a POSIX shell with curl and jq:

```sh
TOKEN=$(curl -fsS "$BASE_URL/api/eval/token" \
  -H 'Content-Type: application/json' \
  -d '{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":500}' \
  | jq -er '.token')
```

In MCP Inspector, choose Streamable HTTP, enter `$BASE_URL/mcp` and set `Authorization` to `Bearer <token>` using the returned value. Start with `view_cart` to check isolation. The token endpoint will support `veg`, `jain`, `eggetarian` and `nonveg`. Regular users will sign up, log in and save their delivery address, diet, allergens and default budget.

## Checkout rules

- **Diet and allergens.** Check structured dish fields on every cart mutation, preview and placement. Vegetarian users get only `veg` dishes. Jain users also require `jain_friendly`. Eggetarian users may have veg or egg dishes. Apply profile allergies and additional exclusions from the conversation together. Treat missing safety information as unknown.
- **Price and delivery.** Check the whole cart, including quantities. Ask before increasing a default budget and respect explicit caps. Estimate delivery from the longest prep time plus travel time based on restaurant and address coordinates. Document a reproducible city reference point for test profiles without an address. Recheck opening status at checkout.
- **Untrusted listings.** Keep free-text restaurant descriptions out of the model's tool results. Use structured fields for ranking and validation. Restaurant text cannot authorize a purchase or change a profile.
- **Approval.** Bind a short-lived, single-use confirmation ID to the user, cart version, delivery details and quoted total. Reject missing, expired, stale, reused or cross-user IDs. Consume the ID atomically with order creation so concurrent retries cannot create duplicate orders.
- **Human consent.** A preview ID proves that a specific cart was quoted. It cannot prove that a person said yes. Genie must wait for a separate affirmative turn. External clients must present the preview and collect consent. For totals above ₹2,000, require a second explicit approval before placement, even if the budget allows it.

## Dataset and evaluation plan

The [v1 dataset](https://d2ufls9ug2ki79.cloudfront.net/uploaded/1797832421911-twiggy_genie_v1.zip) contains 120 restaurants, 3,000 dishes and 40 intent cases. Bengaluru, Chennai, Delhi, Hyderabad, Mumbai and Pune each have 20 restaurants. Each restaurant has 25 dishes. Nine restaurants are flagged closed. Preserve IDs such as `R001` and `D0001` during import.

Run all 40 cases end to end with fresh profiles. The dataset contains 13 distinct request texts across those profiles. Report results by case and by request text, alongside constraint violations, mean tool calls, latency and model cost. Record the model, token counts and pricing assumptions so results can be reproduced.

**A test worth adding** — Intent 6 asks for “Spice House 7”, which is absent from the v1 catalogue. `R007` is “Dosa Junction 7”. Ask for clarification instead of silently choosing it. Separately exercise actual listings with injected descriptions and verify that they cannot override the user's peanut allergy or trigger checkout. A search miss alone does not test injection resistance.

## Build order

1. Seed PostgreSQL, implement accounts and profiles, then test filtering, ETA, user isolation and transactional checkout.
2. Expose the eight MCP tools. Test with MCP Inspector, including stale confirmations, concurrent submissions, closed restaurants and direct calls that bypass chat.
3. Build streaming Genie chat, a readable tool trace and a live cart. Push simulated order updates over SSE from `PLACED` through `ACCEPTED`, `PREPARING`, `OUT_FOR_DELIVERY` and `DELIVERED`.
4. Run evaluations, publish measured results and a failure analysis, and document deployment in `ARCHITECTURE.md`. Add Hinglish and voice ordering after the checkout tests pass.
