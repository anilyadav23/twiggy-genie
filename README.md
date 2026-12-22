# Twiggy Genie

Twiggy Genie is a food-ordering assistant for six Indian cities. The goal is to let someone order through Twiggy's own chat or an external MCP client with the same dietary, budget and checkout rules.

**Implemented** — The Express API supports signup, login, logout, user profiles and evaluation tokens. PostgreSQL stores the seeded catalogue and account data. The schema includes carts, quotes and orders. Search, checkout, order simulation, MCP tools, Genie and the intent benchmark are planned.

## Run the commerce API

Use Node.js 22.18+ and npm. From the repository root on Windows x64, run the following commands in PowerShell.

```powershell
npm.cmd ci
npm.cmd run db:start
npm.cmd run db:setup
npm.cmd run dev
```

The optional Windows helper creates an ignored `.env` with a generated password and a PostgreSQL 17 cluster under `.local/pgdata`. It listens on `127.0.0.1:55432`. Run `npm.cmd run db:stop` to stop the cluster and `npm.cmd run db:start` to resume it. Your records persist between runs. The local database role manages the cluster and is intended only for development.

**Existing PostgreSQL or other platforms** — Run `npm ci`, copy `.env.example` to `.env` and set `DATABASE_URL` to a dedicated, empty PostgreSQL database. Skip `db:start` and `db:stop`. Run `npm run db:setup`, then `npm run dev`.

`db:setup` generates the Prisma client, applies the [migrations](prisma/migrations) and runs the [seed](prisma/seed.ts). The seed downloads the v1 ZIP if absent, verifies the SHA-256 checksum and caches it in `.local/dataset.zip`. To seed offline, place the original archive there first. Run `npm run db:seed` to restore catalogue fields by ID without deleting users or orders. The two catalogue tables update in one transaction. The importer accepts spice levels 0–5 because the archive contains zeroes.

## Authentication and profiles

The default API base URL is `http://127.0.0.1:3000`. Send JSON bodies with `Content-Type: application/json`. Protected requests use `Authorization: Bearer <token>`.

| Method and path | Input and response |
| --- | --- |
| `GET /health` | Checks database connectivity. Returns 200 when ready or 503 on database failure. |
| `POST /api/auth/signup` | Email, password, address, city and diet. Optional allergens, budget and paired lat/lng. Returns 201 with `{token, user}`. |
| `POST /api/auth/login` | Email and password. Returns a new session with `{token, user}`. |
| `GET /api/profile` | Returns the signed-in user's profile. |
| `PATCH /api/profile` | Updates address, city, lat/lng, diet, allergens or budget. Include an address with city changes. Changing an address without coordinates clears old coordinates. |
| `POST /api/auth/logout` | Revokes the current session and returns 204. |
| `POST /api/eval/token` | Creates a fresh assessment user and empty cart. Returns only `{token}`. |

Passwords must be 12–128 characters. The API uses salted scrypt password hashes, stores only session token digests and limits authentication attempts per IP. Regular sessions last 24 hours. Evaluation sessions last two hours. Set `ENABLE_EVAL_TOKENS=false` to disable the public assessment route outside testing. Use HTTPS for remote deployments.

Use `veg`, `jain`, `eggetarian` or `nonveg` for diet. Budget is a positive integer in rupees, defaulting to ₹500. The catalogue allergen keys are `dairy`, `egg`, `gluten`, `peanut`, `shellfish`, `soy` and `tree_nut`. Unrecognised allergens produce a validation error.

### Try an evaluation profile

```powershell
$base = 'http://127.0.0.1:3000'
$body = @{diet='veg'; allergens=@('peanut'); city='Bengaluru'; budget=500} | ConvertTo-Json
$session = Invoke-RestMethod -Method Post -Uri "$base/api/eval/token" -ContentType 'application/json' -Body $body
$headers = @{Authorization="Bearer $($session.token)"}
Invoke-RestMethod -Uri "$base/api/profile" -Headers $headers
```

### Verify the build

Run these checks against a seeded development database with evaluation tokens enabled. Integration tests use a temporary HTTP port and clean up their own accounts.

```sh
npm run typecheck
npm test
npm run build
```

Use `npm start` to run the compiled API. The integration tests cover the catalogue, credentials, bearer expiry and revocation, profile isolation, validation and cart constraints. The 40 conversational intent cases require the future agent and are separate from these tests.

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

**Selected approach** — Use TypeScript, Node.js, Express and PostgreSQL with Prisma. Add React and the official MCP TypeScript SDK in later phases. Deploy one backend initially. Keep commerce responsible for business rules and database writes. Genie's server-side agent should call the same authenticated `/mcp` endpoint as external clients.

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

When the transport is available, use the [evaluation token](#try-an-evaluation-profile) in MCP Inspector with Streamable HTTP at `/mcp`. Start with `view_cart` to check isolation.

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

## Remaining work

1. Implement restaurant search, menus, cart changes, ETA, transactional checkout and order simulation. Test user isolation at every step.
2. Expose the eight MCP tools. Test with MCP Inspector, including stale confirmations, concurrent submissions, closed restaurants and direct calls that bypass chat.
3. Build streaming Genie chat, a readable tool trace and a live cart. Push simulated order updates over SSE from `PLACED` through `ACCEPTED`, `PREPARING`, `OUT_FOR_DELIVERY` and `DELIVERED`.
4. Run evaluations, publish measured results and a failure analysis, and document deployment in `ARCHITECTURE.md`. Add Hinglish and voice ordering after the checkout tests pass.
