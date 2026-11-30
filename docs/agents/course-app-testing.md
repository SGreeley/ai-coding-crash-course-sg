# Course app testing

## Production smoke test

From the repo root, run `npm run test:smoke`. It builds the production app,
seeds a temporary SQLite database, and sends requests through the production
React Router handler. It checks instructor and admin access, direct page and
route-data denials, the filtered roster, month pagination, and the existing
ratings, feedback, and lesson discussion routes. The command removes its test
database on exit.

## Instructor Analytics in Edge

Use a disposable checkout with dependencies installed. Run `npm run db:seed`
and `npm run dev` there. The seed replaces the checkout's `data.db`.

1. Sign in as `sarah.chen@ralph.dev`. Open **Introduction to TypeScript** from
   **My Courses**, then open **Student Roster** and follow **Analytics**.
2. Tab through **Start date**, **End date**, **Apply dates**, and **Clear dates**.
   Submit a reversed range and confirm the error is associated with both fields
   and the entered dates are retained. Apply a valid range and follow
   **View students in this date range**. Confirm the roster shows the same UTC
   dates and student count. Return to Analytics and clear the range.
3. Apply a range covering more than five years and including a seeded
   enrollment. Activate **Next months** and **Previous months** with Enter.
   Confirm the month page changes while the date range and enrollment total
   stay consistent. Apply a valid range with zero matches and check the
   empty-state message.
4. Sign out and sign in as `alex.rivera@ralph.dev`. From **Manage Courses**,
   open Analytics for the same course and verify the same results.

## JAWS listening check

1. Bring the test tab in Edge to the foreground before sending keys. In browse
   mode use Ctrl+Home, then 1, to verify the course heading. Tab through the
   date controls and listen for the labels, associated error, range, and
   enrollment count. Pause briefly after applying or clearing dates for the
   live announcement.
2. On a view with enrollments, use T in browse mode to reach each report table.
   Use Ctrl+Alt+Right and Ctrl+Alt+Down to check that JAWS reads the captions
   and headers with the data. On a paginated report, activate **Next months**
   and verify the new page number is announced.
3. To read Speech History, press the JAWS key plus Space, then H. Speech History
   is a snapshot. Close it with Escape or Alt+F4, run the next test action in
   Edge, then reopen Speech History to see the new utterances. Capture only
   the utterances from the test. Use a live listening check if the automation
   records the window title without the speech text.
