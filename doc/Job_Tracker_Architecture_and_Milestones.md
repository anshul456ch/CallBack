# Job Tracker: Architecture and Milestones

Version 1 · 31 December 2026 · Story IDs refer to the Requirements doc

## Approach

One shared Blood codebase, offline first, with no backend. Business rules are pure code that can be tested without a screen. Each platform adds only a thin adapter.

```
UI (pkg/ui, ui.web)
        |
App logic (messages and state)
        |
Core (jobs, actions, search, sorting, validation)
        |
Services: Store | Clock | Files | Notifier
        |
Adapters: Web | Android | iOS | Test fakes
```

## Modules

- `core/`: data rules, phone number cleanup, Today sorting, duplicate and overlap checks.
- `store/`: save, load, schema version and migration.
- `export/`: JSON backup and .ics calendar files.
- `ui/`: Today, Jobs, Job detail, Quick add, Settings.
- `platform/`: storage, file sharing and notifications for each target.

## Data model

| Record | Fields |
| --- | --- |
| Job | id, company, role, source, salary, location, status, createdAt |
| Contact | id, jobId, name, phone, email |
| Event | id, jobId, type, time, text |
| Action | id, jobId, type, dueAt, done |
| Interview | id, jobId, round, startsAt, duration, mode, link, result |

Store times in UTC and show them in the phone’s time zone. The backup file carries a schema version.

## Cost and platform limits

| Target | Free route | Limit |
| --- | --- | --- |
| Web | Run on your computer; optionally GitHub Pages from a public repo | Public site, but your data stays in your browser. Never commit backups. |
| Android | Build an APK and install on your own phone | Google is adding developer verification for sideloaded apps; installing over USB (ADB) is exempt. |
| iOS | Xcode with a free Apple ID, on your own iPhone | Needs a Mac. The install expires after 7 days and must be rebuilt. No App Store. |

Blood builds only a static library for iOS, so a small Xcode shell app is needed. If you have no Mac, use the web version on iPhone. Opening it on a phone away from your computer needs the free hosting option.

The Antigravity plan you use has its own limits; stay on the free tier to keep spend at ₹0.

## Test-driven rules

1. Write the test from a story, and see it fail.
2. Write the smallest code that passes.
3. Tidy up, then run `blood check` and `blood test`.
4. Use a fake clock and in-memory storage in tests.
5. Commit after each passing story.
6. Pin the Blood version. Upgrade only between milestones.

## Milestones

| # | Build | Stories | Done when |
| --- | --- | --- | --- |
| M0 | Spike: a button, a text field, saved data on web and Android | US-15 | Text survives restart on both. |
| M1 | Core rules | US-01 to 04, 07, 13 | Unit tests pass, including phone formats and date boundaries. |
| M2 | Storage and backup | US-15, 16 | Round trip is identical; a bad file changes nothing. |
| M3 | Web screens: add, search, detail, Today | US-01 to 08 | A call is logged in under 30 seconds. |
| M4 | Interviews and calendar export | US-09, 11, 12 | Alerts appear on a real phone. |
| M5 | Summary, delete, polish; start daily use | US-14, 17 | One week of real use with no lost data. |
| M6 | Android app and notifications | US-10 | Alert fires with the app closed. |
| M7 | iOS app and notifications | US-10 | Runs on your iPhone. |

## Main risk and fallback

Blood is early pre-alpha, and browser storage, mobile text input and notifications are not yet proven for this app. M0 tests the first two. If it is not working after 2 days, switch to a TypeScript installable web app and keep the same stories, data model and milestones.

## Prompt for Antigravity

> Read the Blood skill at https://github.com/anomalyco/blood. Read the attached Requirements and Architecture docs. Do milestone M0 only. Write failing tests first, then code. Use no paid services. Stop and report results before the next milestone.
