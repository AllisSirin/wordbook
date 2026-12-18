# Dictionary relay (Cloudflare Workers, free)

The national dictionaries cannot be called straight from a web page, so this small relay calls them for the app and keeps your keys private.

## One-time setup (about 15 minutes)

1. Get keys (free). Either one is enough; both is best.
   - Standard Korean Dictionary: https://stdict.korean.go.kr/openapi/openApiInfo.do
   - Urimalsaem: https://opendict.korean.go.kr/service/openApiInfo
   Sign up, request an Open API key, and copy it.
2. Create a free Cloudflare account: https://dash.cloudflare.com/sign-up (no credit card).
3. Workers & Pages > Create > Create Worker. Name it, for example, wordbook-dict. Deploy the sample, then Edit code.
4. Replace all the code with the contents of `worker.js` and Deploy.
5. Settings > Variables and Secrets > Add, type Secret:
   - `STDICT_KEY` = your Standard Korean Dictionary key
   - `OPENDICT_KEY` = your Urimalsaem key
   Deploy again after adding.
6. Copy the worker address (https://wordbook-dict.<you>.workers.dev). In the app: Settings > Korean dictionaries > paste it > Test.

## Notes
- Only the app's addresses listed at the top of `worker.js` are allowed. If you host the app somewhere else, add that address there.
- Answers are cached for a day, so repeated lookups do not use up the daily quota.
- Test shows "no key set" when a secret is missing, the dictionary's own message (for example "Unregistered key") when it turns the key down, and "no result" when the answer was not in the expected shape. Turned-down answers are not cached, so a fixed key works right away.
- With Wrangler instead of the dashboard: in this folder run `npx wrangler deploy`, then `npx wrangler secret put STDICT_KEY` and `npx wrangler secret put OPENDICT_KEY`.
