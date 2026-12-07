# nuwanmina.lk social stats

`social-stats.json` feeds the live statistics section on https://nuwanmina.lk (served through nuwanmina.lk/data/social-stats.json).
Only real numbers are stored, exactly as each platform reports them.

## How it updates
- **Daily (Claude scheduled task):** reads the numbers from the Facebook and Instagram professional dashboards and the TikTok profile, and appends one row to `history`.
- **Every 6 hours (GitHub Action, official APIs):** runs for each platform whose secrets are set (Settings → Secrets and variables → Actions). Platforms without secrets are skipped and keep their dashboard numbers.

| Platform | Official API | Secrets |
|---|---|---|
| YouTube | YouTube Data API v3 | `YT_API_KEY`, `YT_CHANNEL_ID` |
| Instagram | Instagram API with Instagram Login (professional account) | `IG_ACCESS_TOKEN` (long-lived, refreshed by the Action) |
| TikTok | TikTok Display API (scopes `user.info.stats`, `video.list`) | `TT_CLIENT_KEY`, `TT_CLIENT_SECRET`, `TT_REFRESH_TOKEN` |
| Facebook | none for personal/professional-mode profiles | — (dashboard only) |

Secrets live only in GitHub Actions; they never reach the website or this file.
