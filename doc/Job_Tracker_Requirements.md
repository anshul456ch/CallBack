# Job Tracker: Requirements

Version 1 · 31 December 2026

## Goal

Never miss a call back, email reply or interview while job hunting. One screen answers: what do I need to do today?

## Constraints

- Total cost: ₹0. No paid hosting, API, database or store account.
- Works offline. Data stays on the device.
- Targets: web first, then Android, then iOS.
- Built in Blood (early pre-alpha), with test-driven development.
- One user, no login.

## Priority

**Must** is needed for first use. **Should** follows once the basics work. **Later** is out of version 1.

## Epic 1: Capture calls

**US-01 · Quick add (Must).** As a job seeker, I want to save a call in under 30 seconds so I don’t forget it.

- Only company or phone number is required.
- Optional: HR name, role, source (Naukri, LinkedIn, referral, other), salary, location, notes.

**US-02 · Missed call (Must).** As a job seeker, I want to log a missed call so I return it.

- One tap marks it missed and creates a call-back action, due in 1 hour by default. I can change the time.

**US-03 · Find by number (Must).** I want to search a phone number so I know who is calling.

- Matches with or without +91, spaces or dashes.
- Also searches company and HR name.

**US-04 · Duplicate warning (Should).** I want a warning when a number or company and role already exists, with a choice to open it or add anyway.

## Epic 2: Remember details

**US-05 · Timeline (Must).** I want a dated history of calls, emails and notes for each job so I know what was said.

**US-06 · Paste email (Must).** I want to paste an email or message into a job so details are in one place.

## Epic 3: Follow up

**US-07 · Next action (Must).** I want a next action with date and time on every open job.

- Types: call back, send resume, reply to email, attend interview, follow up.
- Open jobs with no action are flagged.

**US-08 · Today view (Must).** I want overdue items first, then today’s items by time.

- I can mark an item done or move it to another time.

**US-09 · Calendar export (Must).** I want to add an action or interview to my phone calendar so I get alerts without a server.

- Creates an .ics file with alerts 1 day and 1 hour before.

**US-10 · App notifications (Should).** On Android and iOS, I want local notifications for due actions.

## Epic 4: Interviews

**US-11 · Schedule interview (Must).** I want to save round, date, time, mode, link or address and contact.

- Overlapping interviews show a warning.

**US-12 · Outcome (Must).** After an interview, I want to record the result and next step. A missed interview creates an action to ask for a new slot.

## Epic 5: Track progress

**US-13 · Status (Must).** I want each job marked Called, Applied, Interview, Offer or Closed, and to filter by it.

**US-14 · Weekly summary (Should).** I want counts of calls, applications and interviews for the week.

## Epic 6: Keep data safe

**US-15 · Persistence (Must).** My data must survive closing and reopening the app.

**US-16 · Backup and restore (Must).** I want to export and import a file, to protect data and move it between devices.

- A bad file is rejected and existing data stays unchanged.
- The app reminds me if the last backup is over 7 days old.

**US-17 · Delete (Should).** I want to delete a job after confirming.

## Later

- Automatic call log or email reading (needs sensitive permissions).
- Automatic sync between devices.
- Naukri or LinkedIn integration.
