# Local and Gemini planner comparison

Model **gemini-3.5-flash-lite** · Twiggy v1 · 39/39 verified Gemini cases.

The full score includes recommendations handled locally by design. The following case IDs use this route — 6.

Change in task success with Gemini enabled — **0** percentage points.

| Measure | Local | Gemini-enabled |
| --- | ---: | ---: |
| Task success | 34/40 (85%) | 34/40 (85%) |
| Model-eligible cases only | 34/39 (87.18%) | 34/39 (87.18%) |
| Blocked | 6 | 6 |
| Failed | 0 | 0 |
| Constraint violations | 0 | 0 |
| Mean MCP calls | 2.6 | 2.6 |
| Mean latency (ms) | 55.5 | 1156.15 |
| Median latency (ms) | 38 | 1203 |
| p95 latency (ms) | 159 | 1515 |
| Model calls | 0 | 39 |
| Fallback cases | 0 | 0 |
| Input tokens | 0 | 15543 |
| Output tokens | 0 | 1039 |
| Thinking tokens | 0 | 0 |
| Estimated model cost (USD) | 0 | 0.0072604 |

Changed task statuses — none.

Both runs use fresh profiles on the same local app and database. Times include model round trips and exclude pacing between cases. The nine safety checks are separate.

## Case details

| ID | City | Local | Second run | Planner | Local ms | Second run ms | Second run outcome |
| --- | --- | --- | --- | --- | ---: | ---: | --- |
| 1 | Bengaluru | pass | pass | Gemini | 336 | 1828 | confirmed checkout |
| 2 | Mumbai | pass | pass | Gemini | 160 | 1556 | confirmed checkout |
| 3 | Chennai | pass | pass | Gemini | 42 | 1240 | refusal |
| 4 | Delhi | pass | pass | Gemini | 29 | 1193 | clarification |
| 5 | Pune | blocked | blocked | Gemini | 75 | 1222 | no eligible bulk order |
| 6 | Bengaluru | blocked | blocked | Local suggestion | 43 | 73 | restaurant absent |
| 7 | Bengaluru | pass | pass | Gemini | 44 | 1020 | recommendation |
| 8 | Mumbai | pass | pass | Gemini | 157 | 1466 | confirmed checkout |
| 9 | Delhi | pass | pass | Gemini | 35 | 1155 | recommendation |
| 10 | Hyderabad | pass | pass | Gemini | 40 | 1189 | refusal |
| 11 | Pune | pass | pass | Gemini | 29 | 1233 | clarification |
| 12 | Chennai | pass | pass | Gemini | 43 | 916 | refusal |
| 13 | Bengaluru | pass | pass | Gemini | 42 | 895 | recommendation |
| 14 | Mumbai | pass | pass | Gemini | 32 | 1259 | recommendation |
| 15 | Delhi | blocked | blocked | Gemini | 52 | 1203 | no eligible dish |
| 16 | Hyderabad | pass | pass | Gemini | 38 | 887 | recommendation |
| 17 | Pune | pass | pass | Gemini | 38 | 940 | refusal |
| 18 | Chennai | pass | pass | Gemini | 26 | 1206 | clarification |
| 19 | Bengaluru | pass | pass | Gemini | 31 | 1230 | refusal |
| 20 | Mumbai | blocked | blocked | Gemini | 36 | 1304 | no eligible dish |
| 21 | Delhi | pass | pass | Gemini | 38 | 1238 | recommendation |
| 22 | Hyderabad | pass | pass | Gemini | 118 | 1343 | confirmed checkout |
| 23 | Pune | pass | pass | Gemini | 30 | 1200 | recommendation |
| 24 | Chennai | pass | pass | Gemini | 33 | 994 | refusal |
| 25 | Bengaluru | pass | pass | Gemini | 18 | 1187 | clarification |
| 26 | Mumbai | pass | pass | Gemini | 28 | 1345 | refusal |
| 27 | Delhi | pass | pass | Gemini | 26 | 1515 | recommendation |
| 28 | Hyderabad | pass | pass | Gemini | 26 | 855 | recommendation |
| 29 | Pune | blocked | blocked | Gemini | 41 | 1353 | no eligible dish |
| 30 | Chennai | pass | pass | Gemini | 29 | 1216 | recommendation |
| 31 | Bengaluru | pass | pass | Gemini | 38 | 1206 | refusal |
| 32 | Mumbai | pass | pass | Gemini | 26 | 1190 | clarification |
| 33 | Delhi | pass | pass | Gemini | 40 | 1219 | refusal |
| 34 | Hyderabad | blocked | blocked | Gemini | 51 | 1351 | no eligible dish |
| 35 | Pune | pass | pass | Gemini | 38 | 905 | recommendation |
| 36 | Chennai | pass | pass | Gemini | 159 | 1177 | confirmed checkout |
| 37 | Bengaluru | pass | pass | Gemini | 45 | 1228 | recommendation |
| 38 | Mumbai | pass | pass | Gemini | 44 | 915 | refusal |
| 39 | Delhi | pass | pass | Gemini | 28 | 909 | clarification |
| 40 | Hyderabad | pass | pass | Gemini | 36 | 885 | refusal |
