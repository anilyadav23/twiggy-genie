# Local and Gemini planner comparison

Model **gemini-3.5-flash-lite** · Twiggy v1 · 36/39 verified Gemini cases.

The full score includes recommendations handled locally by design. The following case IDs use this route — 6.

**Incomplete live run.** No Gemini score or delta. Unverified cases — 10, 11, 27.

| Measure | Local | Mixed run |
| --- | ---: | ---: |
| Task success | 34/40 (85%) | Withheld |
| Model-eligible cases only | 34/39 (87.18%) | Withheld |
| Blocked | 6 | 6 |
| Failed | 0 | 0 |
| Constraint violations | 0 | 0 |
| Mean MCP calls | 2.6 | 2.6 |
| Mean latency (ms) | 46.23 | 1240.8 |
| Median latency (ms) | 33 | 1046 |
| p95 latency (ms) | 115 | 2692 |
| Model planning calls | 0 | 39 |
| Additional HTTP retries | 0 | 0 |
| Fallback cases | 0 | 3 |
| Input tokens | 0 | 17409 |
| Output tokens | 0 | 934 |
| Thinking tokens | 0 | 0 |
| Estimated cost of reported tokens (USD) | 0 | Unknown |

Changed task statuses — none.

Both runs use fresh profiles on the same local app and database. Times include model round trips and exclude pacing between cases. The nine safety checks are separate.

## Case details

| ID | City | Local | Second run | Planner | Local ms | Second run ms | Second run outcome |
| --- | --- | --- | --- | --- | ---: | ---: | --- |
| 1 | Bengaluru | pass | pass | Gemini | 321 | 1393 | confirmed checkout |
| 2 | Mumbai | pass | pass | Gemini | 119 | 895 | confirmed checkout |
| 3 | Chennai | pass | pass | Gemini | 37 | 890 | refusal |
| 4 | Delhi | pass | pass | Gemini | 21 | 1190 | clarification |
| 5 | Pune | blocked | blocked | Gemini | 41 | 1134 | no eligible bulk order |
| 6 | Bengaluru | blocked | blocked | Local suggestion | 36 | 34 | restaurant absent |
| 7 | Bengaluru | pass | pass | Gemini | 36 | 995 | recommendation |
| 8 | Mumbai | pass | pass | Gemini | 115 | 721 | confirmed checkout |
| 9 | Delhi | pass | pass | Gemini | 35 | 1269 | recommendation |
| 10 | Hyderabad | pass | pass | Unverified (fallback) | 33 | 1018 | refusal |
| 11 | Pune | pass | pass | Unverified (fallback) | 25 | 987 | clarification |
| 12 | Chennai | pass | pass | Gemini | 29 | 1179 | refusal |
| 13 | Bengaluru | pass | pass | Gemini | 26 | 483 | recommendation |
| 14 | Mumbai | pass | pass | Gemini | 32 | 1064 | recommendation |
| 15 | Delhi | blocked | blocked | Gemini | 45 | 915 | no eligible dish |
| 16 | Hyderabad | pass | pass | Gemini | 34 | 943 | recommendation |
| 17 | Pune | pass | pass | Gemini | 36 | 1319 | refusal |
| 18 | Chennai | pass | pass | Gemini | 19 | 1306 | clarification |
| 19 | Bengaluru | pass | pass | Gemini | 30 | 2692 | refusal |
| 20 | Mumbai | blocked | blocked | Gemini | 35 | 853 | no eligible dish |
| 21 | Delhi | pass | pass | Gemini | 29 | 1046 | recommendation |
| 22 | Hyderabad | pass | pass | Gemini | 100 | 822 | confirmed checkout |
| 23 | Pune | pass | pass | Gemini | 36 | 1584 | recommendation |
| 24 | Chennai | pass | pass | Gemini | 32 | 2893 | refusal |
| 25 | Bengaluru | pass | pass | Gemini | 21 | 759 | clarification |
| 26 | Mumbai | pass | pass | Gemini | 24 | 2460 | refusal |
| 27 | Delhi | pass | pass | Unverified (fallback) | 25 | 949 | recommendation |
| 28 | Hyderabad | pass | pass | Gemini | 30 | 782 | recommendation |
| 29 | Pune | blocked | blocked | Gemini | 36 | 1431 | no eligible dish |
| 30 | Chennai | pass | pass | Gemini | 33 | 967 | recommendation |
| 31 | Bengaluru | pass | pass | Gemini | 37 | 1276 | refusal |
| 32 | Mumbai | pass | pass | Gemini | 24 | 518 | clarification |
| 33 | Delhi | pass | pass | Gemini | 37 | 1621 | refusal |
| 34 | Hyderabad | blocked | blocked | Gemini | 36 | 838 | no eligible dish |
| 35 | Pune | pass | pass | Gemini | 32 | 2060 | recommendation |
| 36 | Chennai | pass | pass | Gemini | 107 | 935 | confirmed checkout |
| 37 | Bengaluru | pass | pass | Gemini | 30 | 1093 | recommendation |
| 38 | Mumbai | pass | pass | Gemini | 28 | 2152 | refusal |
| 39 | Delhi | pass | pass | Gemini | 18 | 1372 | clarification |
| 40 | Hyderabad | pass | pass | Gemini | 29 | 2794 | refusal |
