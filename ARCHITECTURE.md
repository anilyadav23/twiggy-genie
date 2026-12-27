# Twiggy Genie architecture

Twiggy is a simulated ordering service for six cities. One Node.js process serves the React build, Express API, Genie agent and Streamable HTTP MCP endpoint. PostgreSQL 17 stores the catalogue, identities, carts, quotes and orders. Keeping one commerce implementation means a request through Genie and one through an external client reach the same validation and transaction code.

## Architecture trade-offs

| Decision | Benefit | Cost and mitigation |
| --- | --- | --- |
| Keep commerce, MCP and Genie in one TypeScript deployment | The app and external clients share input schemas, pricing, dietary checks and checkout transactions. | The modules deploy together and share failures. [MCP tests](test/mcp.test.ts) verify the public contract independently from the UI. |
| Use linked SDK transports on Vercel and Streamable HTTP for external clients | Genie uses the tool server with the authenticated user inside a single function invocation. External clients can reach the standard endpoint. | A successful internal call cannot verify public routing or bearer handling. [The deployed smoke test](scripts/smoke.mjs) also connects through the public endpoint. |
| Let Gemini interpret requests while application code controls cart writes and approval | Natural language can guide a search without giving the model authority to approve a charge. A local planner handles provider downtime. | Model calls add latency and can change between runs. Local parsing handles fewer phrasings. [Paired evaluations](eval/comparison.md) expose fallback cases and withhold incomplete model scores. |
| Store versioned quotes, session state and rate windows in PostgreSQL | Approval, dietary context and limits work across function instances. A transaction prevents two checkouts from consuming one quote. | Extra reads and writes add latency. Short leases and transactions keep connections available during model requests. Users must review a new quote after an edit. |
| Stream chat and tracking over SSE and advance simulated orders from timestamps | One-way updates work over HTTP and order status can catch up after a cold start. | Streams can disconnect. Reopening the order reads its current state. On Vercel, stored status may lag until the next read. |
| Use city coordinates for weather and a distance estimate for travel | Recommendations can use local conditions without sending a street address to a weather service. | City forecasts and straight-line distance miss neighborhood conditions and traffic. Time-based suggestions still work when weather is unavailable. |

## Request paths

```mermaid
flowchart LR
    Web[React chat and cart] -->|HTTPS and SSE| Genie[Genie routes]
    Web -->|Account and preferences| API[Express REST API]
    Guest[Invitation page] -->|View or add with invite| API
    Genie -->|Optional plan_meal| Model[Gemini]
    Genie -->|Authenticated SDK transport| MCP[MCP server]
    External[External MCP client] -->|Streamable HTTPS with bearer| MCP
    MCP --> Commerce[Commerce services]
    API --> Commerce
    Commerce --> DB[(PostgreSQL)]
    API -->|Accounts and sessions| DB
    Genie -->|Recent orders for signed-in user| DB
    Genie -->|City centroid only| Weather[Open-Meteo or MET Norway]
    Sim[Order simulator] --> DB
```

- [Express](src/app.ts) serves `dist/web` and handles authentication. Browser tokens live in session storage. Passwords use salted scrypt. The database stores SHA-256 digests of high-entropy bearer tokens. Sessions expire after 24 hours for regular users and two hours for evaluation users. Logout deletes the session.
- [MCP transport](src/mcp/http.ts) authenticates every POST and checks any supplied browser Origin against an exact allowlist. Native clients may omit Origin. The stateless transport answers with JSON. Each [tool](src/mcp/tools.ts) receives the authenticated user ID from the server. Strict schemas exclude caller-supplied identities. Clients may discover all eight tools via `tools/list`.
- [Genie's SDK bridge](src/genie/bridge.ts) connects on loopback using the listening socket's port on Render and local servers. Vercel functions use the SDK's linked in-memory transports with the same MCP tool definitions and authenticated user ID. External clients use Streamable HTTP at `/mcp` in both deployments. The bridge validates structured tool outputs before emitting summaries or cart events. The orders panel lists up to ten of the current user's orders. Opening one invokes `track_order`.
- Chat and tracking use authenticated fetch streams with SSE framing. The server emits tool starts, completions, results and incremental reply text. It polls the tracking tool every two seconds until completion, cancellation or disconnect. The web app refreshes the cart when focused and periodically while visible.

## How Genie chooses an action

[The planner](src/genie/planner.ts) extracts quantities, dish terms, restaurant names, exclusions, budget and ETA. Without a key it uses local rules. With a key, Gemini receives the request and cart dish names and can propose one typed meal plan. When relevant, the input also includes the previous search term, quantity and question type. Unsupported or timed-out answers fall back to the local parser. The API key stays on the server. The user message itself can contain personal information, so users should use the profile form for addresses.

[Dialogue handling](src/genie/dialogue.ts) keeps the session’s current offers, focused option, previously displayed dish IDs and any unresolved question. It binds edits and selections to a cart version. Questions use actual menu and cart data. A model can suggest a comparison or option number for inspection. Only explicit selections can add a displayed item. Refinements combine the current filters with the previous constraints and return new choices. Personal rankings, order history, checkout approvals and full transcripts stay out of the planner request.

[The agent](src/genie/agent.ts) asks one question when the request or target item is ambiguous. A browse request returns choices. An explicit order can add an eligible dish and prepare a quote. A request for a named restaurant requires an exact match before a menu lookup. Quantity edits require an unambiguous cart item. Replacements use an atomic swap. Each edit invalidates the previous approval.

The agent recognizes consent separately from meal planning. Restaurant descriptions are excluded from catalogue results, and the planner cannot invoke placement or cancellation. A model response cannot supply an approval nonce or promote a browsing request to a cart write. A direct command for a recognized dish can reach a preview even when Gemini suggests browsing. Meal times and diet descriptions alone do not become dish names. If an otherwise vague request lacks a food term that the user actually supplied, Genie asks for clarification.

Specific dish requests use the catalogue's `dishName` filter, avoiding accidental matches on restaurant branding. A failed search can keep one [follow-up search](src/genie/alternatives.ts) in the authenticated conversation. It carries effective restrictions and a cart version. A price check can identify a smaller affordable quantity without adding anything. A reply to this question only searches. The customer must select an offer, review the new quote and then confirm it. The server consumes pending context on the next turn. An authenticated `POST /api/genie/reset` discards that session’s conversation without deleting its cart.

Planning has a 12-second deadline. The planner retries HTTP 502, 503 or 504 at most twice within that deadline. A Retry-After header, rate limit or rejected request leads to local planning immediately. Only the model request is retried. The evaluation reports extra attempts separately and withholds the live score if the planner falls back.

### Dietary limits and substitutions

[Session preferences](src/genie/preferences.ts) store only the strictest diet and the union of recognized exclusions. Clearing a cart resets meal limits such as price, quantity and ETA. The conversation keeps dietary restrictions until reset, logout or expiry. A declaration on a nonempty cart also tightens its rules under the account lock and advances its version. Older quotes become stale. The user can remove a conflicting item. Group members inherit the cart rules. A profile change is the way to set durable limits across clients.

Genie checks the preview against the session again because a different client can refill the cart. A known unsupported allergy pauses ordering in Genie for that conversation. The catalogue offers no guarantees about omitted ingredients.

[Replacement selection](src/genie/replacement.ts) checks the menu against the current rules and the budget available for all replacement servings. A relative edit preserves the dish family, vegetarian classification and any Jain suitability. It must move spice in the requested direction. Exact variants rank first. When the cart line or substitute is unclear, Genie keeps the item and asks one question. A successful edit streams its result before requesting a new quote.

## Order history and recommendations

[Personalization](src/genie/suggestions.ts) runs on demand, including when Gemini is configured. Genie processes personal requests locally. It reads only the authenticated account’s latest 30 delivered orders in the current city, selecting dish IDs and cuisine. A dish earns one count per order regardless of quantity. A group order belongs to its host. Memory is derived from order records, with no additional profile store or migration.

Genie uses `view_cart` and either `get_menu` for a single restaurant or `search_restaurants` with `includeDishes` for the city. The same filters enforce dietary restrictions, spice, time and remaining budget before ranking. A usual must match an eligible dish ID. Last-time requests use only the most recent delivery. Selecting a suggestion invokes the usual cart version check, price and profile validation, preview and confirmation process.

For personal picks, an exact dish earns three points per past delivery up to six, and a cuisine earns half a point per delivery up to two. A mealtime pairing earns four and a weather pairing earns three. The time in India selects breakfast from 05:00, lunch from 11:00, evening snacks from 16:00, dinner from 19:00 and late-night food from 23:00. Explicit meal requests take precedence. Rain favours warm dishes, temperatures of at least 30°C favour lighter choices, and temperatures of 20°C or less favour warm meals. Rating, ETA, price and ID settle ties. Size variants are grouped for variety.

[Weather lookups](src/genie/weather.ts) request temperature and precipitation from [Open-Meteo](https://open-meteo.com/en/docs) at fixed city coordinates. When that request fails or the reading differs from server time by over 45 minutes, Genie checks the current forecast hour from [MET Norway](https://api.met.no/weatherapi/locationforecast/2.0/documentation). The server respects forecast expiry and revalidates with the last modification time. Both providers have a 2.5-second timeout each. Concurrent requests share a lookup by city, successful results last up to 15 minutes and failures retry after two minutes. If neither provider returns valid data, the ranking omits the weather signal. Tests and evaluations disable external weather. [Ranking tests](test/suggestions.test.ts) use controlled data, while the deployment smoke test reports the provider or fallback.

## Voice and Hinglish

[Voice input](web/dictation.ts) starts on a microphone tap. With Gemini configured, the browser records up to 20 seconds locally. The timer stops the microphone without submitting anything. Only **Transcribe with Gemini** triggers decoding, resampling and upload. Discarding releases the microphone and keeps any existing draft. Switching tabs cancels the active session. A cancellation after upload cannot retract audio already sent.

The authenticated [transcription route](src/genie/transcription.ts) accepts `en-IN` or `hi-IN` and a maximum of 640,044 bytes of [16 kHz mono PCM WAV](src/genie/wave.ts). It limits requests to 12 per IP per minute, rejects invalid headers, short clips and near-silence, then requests a structured transcript from Gemini with `store: false` and an 18-second timeout. The request excludes commerce tools, profile, cart and chat history. Twiggy does not persist the audio. Gemini processing uses the configured provider account and quota.

Hinglish uses a single request for a mixed-script original and a Latin-script rendering. The server rejects conflicting approvals, question marks, lost negatives and dropped recognized dietary terms. If the original is already in Latin script, it takes precedence. Both renderings can share the same recognition error. Spoken amounts are parsed after the user sends the draft.

Browser dictation is the fallback and may process audio remotely. Only final recognition segments enter the editable draft. Repeating a recording replaces its unedited text. Only sending that text enters the normal chat and confirmation flow. [Spoken replies](web/voice.ts) use the browser’s speech synthesizer. In Hinglish mode the client formats structured previews, offers and order status in Devanagari for Hindi voices, or Roman Hindi for English voices. No extra model request is needed. The client omits the address and replaces expired, superseded or changed previews with a reminder to review the cart.

[Language rules](src/genie/hinglish.ts) distinguish short replies such as “ha” or “ker do” from explicit checkout phrases such as “Yes, place it.” The agent interprets a short affirmative against the last question. It can show alternatives, ask which of several suggestions to select, or add one unambiguous offer for review. An explicit checkout phrase cannot select a suggestion. A question such as “haan?” or a conditional “Yes, place it only if…” consumes the pending opportunity without placing an order. Checkout always requires a separate affirmative with the matching one-use nonce, a current quote and any second approval required by the total.

## Group orders

The host owns a single cart and all checkout authority. [Group routes](src/commerce/group.ts) use the same commerce functions as MCP. No guest receives a host bearer token.

- Authenticated `POST /api/group/start` accepts the current cart version and requires a valid, nonempty cart. It returns a random 32-byte invitation once. The cart stores its unique SHA-256 digest and an expiry capped by one hour and the issuing session's expiry. Starting again rotates it. `POST /api/group/end` revokes it.
- The [invitation page](web/group.tsx) reads `#join=…` from the URL fragment and sends the invite in the JSON body of rate-limited `POST /api/group/view` and `POST /api/group/add` calls. The response exposes the restaurant, eligible menu, cart lines, total, version and expiry. Treat the link as private. Anyone who receives it can contribute until it closes.
- Each operation rechecks the digest and expiry under the host account lock. Additions require a matching version and one permitted dish from the current restaurant. The host's profile and cart limits apply, plus any supplied guest preferences and the guest's saved diet and allergens when authenticated. Guest preferences do not change other people's choices.
- A guest edit increments the version and invalidates checkout. The host UI polls every four seconds while sharing and hides obsolete approvals. The server rejects stale versions even before the next poll. Emptying the cart and checking out revoke access inside the cart transaction. [Integration tests](test/group.test.ts) cover racing edits, revoked links, stale previews and dietary constraints.

## Data model

The [Prisma schema](prisma/schema.prisma) and [migrations](prisma/migrations) define the constraints. The diagram shows the main ownership and catalogue relationships.

```mermaid
erDiagram
    User ||--o{ Session : authenticates
    User ||--|| Cart : owns
    User ||--o{ Order : places
    Restaurant ||--o{ Dish : offers
    Restaurant |o--o{ Cart : supplies
    Cart ||--o{ CartItem : contains
    Dish ||--o{ CartItem : selected
    Cart ||--o{ Confirmation : quotes
    Confirmation ||--o| Order : authorizes
    Restaurant ||--o{ Order : fulfills
    Order ||--|{ OrderItem : records
    Dish ||--o{ OrderItem : references
```

- **User and Session.** The user holds the address, diet, exclusions, budget and profile version. Each login has its own token digest, expiry and temporary conversation state.
- **Cart and CartItem.** An empty cart has no restaurant. Composite foreign keys keep every item at the selected restaurant. Group invitations use an expiring digest on the host cart. Guests can add eligible items but cannot approve an order.
- **Confirmation and Order.** Each quote binds the user, cart and profile versions, amount, expiry and a digest of the quote. An order can consume that quote once. Order items preserve the purchased names, unit prices and quantities. Historical suggestions use delivered orders.
- **RequestWindow.** This separate table stores a hashed scope and network key, a counter and an expiry. Its lifecycle is independent of a user session.

## Data integrity and checkout

A user owns sessions, one cart and many orders. The cart holds items from one restaurant. The profile sets a minimum level of dietary restriction and a maximum spend. [Commerce rules](src/commerce/rules.ts) union allergen exclusions, use the stricter diet and lower caps, and check each dish. ETA is the longest preparation time plus rounded-up travel minutes at 20 km/h using great-circle distance to the supplied coordinates or a fixed city centroid.

```mermaid
sequenceDiagram
    participant U as User
    participant G as Genie
    participant M as MCP and commerce
    participant P as PostgreSQL
    G->>M: preview_order
    M->>P: Validate cart and save five-minute quote
    M-->>G: Quote with confirmation ID
    G-->>U: Items, amount, address, ETA and one-use nonce
    U->>G: Yes with current nonce
    G->>M: place_order with confirmed and confirmation ID
    opt Total above ₹2,000
        M-->>G: Challenge, no order yet
        G-->>U: Show total again with new nonce
        U->>G: Second yes
        G->>M: place_order with original ID and challenge
    end
    M->>P: Revalidate, consume quote, save order and clear cart atomically
    M-->>G: Receipt
    G-->>U: Order and live status
```

The [checkout transaction](src/commerce/checkout.ts) locks the account and stabilizes the catalogue rows. It binds a random confirmation ID to the owner, cart and profile versions, expiry, total and a digest of the quote. It rechecks availability, allergies, diet, ETA and budget at placement. A conditional update claims an unused, unexpired quote. A unique order reference and transactional cart clearing protect concurrent retries. If a response is lost, inspect the order history before retrying.

A database quote proves what the service validated. An external client must still collect human consent. Genie keeps the confirmation ID and challenge server-side, requires an affirmative turn and consumes the previous pending opportunity on every new turn. The [test suite](test/genie.test.ts) exercises stale and cross-session approvals and the second challenge.

## Runtime and operations

Vercel serves Vite’s static output and routes the commerce API, MCP and health check to [one Node function](api/index.mjs) in Singapore. The production build [applies migrations and seeds Neon](scripts/vercel-database.mjs) using a direct connection. A small connection pool per warm instance uses the pooled URL at runtime. Order tracking, cancellation, dashboard reads and recommendations advance the relevant simulated orders from stored timestamps. No background process or scheduled keep-alive is required.

The [Render Blueprint](render.yaml) runs one public web service and a separate PostgreSQL database in Singapore, with public database access disabled. Render terminates TLS and routes to the assigned port. The app trusts one proxy hop on Render. It defaults the MCP browser allowlist to the Render URL unless `MCP_ALLOWED_ORIGINS` overrides it. The health route checks database connectivity. A [smoke test](scripts/smoke.mjs) separately exercises the seeded menu, authenticated protocol, SSE and a preview without placing an order.

The build installs the locked dependencies, generates Prisma, builds the API and UI, and caches the checksum-verified dataset. Startup applies committed migrations and seeds only an empty catalogue. A partial catalogue stops startup for inspection. A complete catalogue remains untouched across restarts. Use explicit `npm run db:seed` for an intentional catalogue refresh. Never reset a deployed database to fix a failed migration.

The [simulator](src/commerce/orders.ts) advances orders through PLACED, ACCEPTED, PREPARING, OUT_FOR_DELIVERY and DELIVERED. Each ETA minute takes two seconds. Persistent timestamps allow catch-up after sleep. Only PLACED and ACCEPTED orders can be cancelled. Updates check the previous status to protect concurrent cancellation.

### Limits and recovery

- [Conversation state](src/genie/session.ts) lives on the PostgreSQL session row. A conditional update leases one turn at a time. The lease expires in five minutes after a crash, and a stale writer cannot overwrite a newer turn. Chat context becomes unusable after 30 idle minutes or session expiry. Reset clears it and logout deletes the session. Quotes have independent expiry and consumption checks.
- Production and Vercel instances share [fixed rate windows](src/rate-store.ts) in PostgreSQL for authentication, evaluation tokens, guest carts, chat and transcription. Each key hashes the route scope and client network identifier. An atomic upsert increments or restarts the window. Expired counters are reclaimed opportunistically. Development uses in-process counters.
- The public test token route is deliberately enabled for the challenge. It creates separate simulated accounts. Rate limits reduce abuse but do not bound total model spend. Apply provider quotas before enabling Gemini. Disable evaluation tokens outside the assessment and schedule data retention before accepting real customer information.
- This configuration is for a demo. [Render's free tier](https://render.com/docs/free) sleeps after inactivity and free databases expire after 30 days. Plan backups and a persistent database before relying on it. There are no payments or real deliveries.
- After a deployment, run the smoke test and inspect the deployment and application logs on failure. Keep secrets and bearer tokens out of logs. Roll back to a schema-compatible application version or fix forward with a reviewed migration. Database changes survive application rollbacks.
- [Local results](eval/results.md) and the [paired comparison](eval/comparison.md) cover all 40 supplied profiles. The README documents grading, nine additional safety checks, latency, model usage and limitations.
