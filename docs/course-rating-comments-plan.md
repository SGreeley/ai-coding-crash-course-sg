# Course rating comments implementation plan

Status — implemented on `dev`.

The course app retains its email-only training sign-in. The feedback views enforce access by signed-in role and course assignment. A shared deployment needs verified sign-in before using this feature for confidential feedback.

## Agreed behavior

- Keep one 1–5 star rating per enrolled student and published course. A first-time student must choose and confirm the stars. A student with a saved rating can post either comment and keep their existing stars.
- Give each student two independently optional multiline Markdown fields. The full course title belongs in the rating question, both field labels, the dialog, the save confirmation, and each displayed feedback entry.
- Publish new confirmed ratings as individual public entries, including star-only submissions. Show **Anonymous enrolled student** by default. Students can explicitly opt in to showing their name. Existing ratings stay in the average and become individual entries only after the author explicitly publishes the rating or an accompanying public comment.
- Show newest public entries first on the published course overview. Browse Courses continues to show the average and rating count. Public readers can see a star score, the optional public comment, and the chosen public attribution.
- Send private comments only to the student and the instructor the student sends the comment to. The instructor sees the author's name. The public name choice applies to the public entry. The assigned instructor's private feedback page identifies the course and the student.
- Post or send immediately after confirmation. The student can replace or withdraw either comment after posting. A blank field leaves a prior comment in place. Use a separate, confirmed Remove action to withdraw it. Withdrawal removes the text from future views. It cannot undo a previous reading or copy.
- Let an admin hide a public entry. Its stars still contribute to the average, and the author's edits do not clear the moderation decision.
- See the [course feedback glossary](../GLOSSARY.md) for the domain terms.

## 1. Add storage and preserve existing data

- Keep `course_ratings` as the source of the rating and the existing average. Add `course_rating_publications` with one row per published rating, a nullable Markdown body, an explicit public-name flag defaulting to false, a publication timestamp, and a nullable moderation timestamp. Use a public entry ID that contains no student identifier.
- Add `course_rating_private_comments` with one row per rating, a Markdown body, the instructor ID selected at send time, and the last sent timestamp. Keep this text separate from the public table so public reads can use a narrow query.
- Reference the existing course and student rating pair from both tables and cascade cleanup when the rating is removed. Add an index for public entries ordered by course and publication time and one for private comments by course and recipient.
- Generate an additive Drizzle migration and its metadata. Leave existing ratings without publication rows. Update `scripts/seed.ts` to drop both new tables before the rating table. Verify the generated migration against a database with existing ratings.

## 2. Extend the server-side rating workflow

- Update `app/services/courseRatingService.ts` and the existing course-detail action in `app/routes/courses.$slug.tsx`. Resolve identity from the session and recheck course status, role, and enrollment on the server. Interpret the submitted choices as explicit operations. Validate and save the selected operations in one transaction.
- Confirmed stars create or update the existing rating. A confirmed first rating also creates a public star-only entry when the public comment is blank or skipped. A confirmed public comment on an existing unpublished rating explicitly publishes the entry with the saved stars. A private-only update to an existing aggregate-only rating leaves its public visibility as it was.
- An unchecked operation preserves its saved value. A selected comment with whitespace-only text produces no change. Only an explicit, confirmed Remove operation clears a saved body. Removing public text preserves the individual rating and its attribution. Removing private text deletes the current private comment. Allow a signed-in author to withdraw their existing text if their enrollment eligibility changes. Require current eligibility to post or replace text.
- Apply public attribution when the student explicitly confirms it with a public submission. Support an attribution-only edit from the same dialog. Never reveal a name based on a private-only submission. Keep the first publication timestamp stable on edits and use a stable secondary sort so entries have a predictable order.
- For private comments, show the recipient in the review step and verify that the instructor shown there is still assigned at save time. If ownership changes, keep the author's copy, revoke instructor-area access to comments sent under the prior assignment, and let the author explicitly resend to the new instructor. A replacement should never silently change the recipient.

## 3. Add the public, instructor, and moderation views

- Keep the average on the course overview above a **Course feedback** list. Show a full course title on each public entry and render a clear star score, attribution, and Markdown body when present. Use a bounded, keyboard-accessible **Next page** link if more entries are available. Sort by first publication date, newest first.
- Add a **Private feedback** link in the existing instructor course editor and a dedicated instructor view. Require the signed-in user to match both the current course instructor and the comment's stored recipient. The editor's existing admin override grants no private comment access. Keep private Markdown out of public loader data, HTML, and JSON. Load the author's own private text through an authenticated read when they open the editor. Mark responses carrying private comments as noncacheable.
- Put public moderation behind the existing Admin role in the admin course area. Confirm **Hide public entry** for the full course title on the administration screen. Exclude hidden entries from public results and keep private comments out of that screen.

## 4. Build the accessible edit and review dialog

- Open one modal from **Rate this course** or **Edit your rating**. Use the existing Radix UI dependency for the dialog primitive, the existing textarea and button components, and a native fieldset and radio group for the stars.
- In the edit step, use two labeled multiline textareas, one public and one private. Explain who can read each. Accept up to 5,000 characters of Markdown per field. Normalize line endings for counting, preserve meaningful whitespace, and use the same Unicode count in the browser and on the server. Show a readable count without announcing every keystroke. Keep an over-limit draft intact and identify the affected field.
- In the review step, show the saved or proposed stars, both comment previews, the public name choice, and the private recipient. Give the student a separate way to confirm or decline the stars, public comment, and private comment. Explicitly explain whenever the score itself will appear publicly. **Back to editing** restores the draft. **Cancel** and Escape before submission post nothing and return focus to the opener.
- Give both steps a visible programmatic title with the full course name. Focus the title or step heading when it opens. Keep Tab and Shift+Tab in the modal and preserve native arrow-key navigation in the radio group. Keep focus stable on validation errors, prevent duplicate submits, restore focus to the opener after success, and announce which operations were saved. Follow the [W3C modal dialog pattern](https://www.w3.org/WAI/ARIA/apg/patterns/dialog-modal/).
- Use one safe Markdown renderer for the review and display views. Support paragraphs, line breaks, emphasis, lists, quotes, code and safe text links. Render Markdown as an allowlisted set of elements, treating raw HTML as text. Exclude embedded media and unsafe link schemes. Keep heading levels appropriate to the surrounding page. The existing course-content renderer is for a different input path and has no sanitization step.

## 5. Verify the feature before the next Git checkpoint

- Run the migration against a copy of the existing database. Check that existing stars and averages survive, nothing becomes an individual entry automatically, and both comment records are removed when their rating is deleted.
- Add tests for first-time stars required, all valid comment combinations, selective confirmation, legacy publication, blank versus explicit removal, edits after posting, moderation, duplicate saves, and the 5,000-character boundary. Test split-attribution and instructor reassignment cases, including reassignment between preview and submit.
- Test the server access rules with two enrolled students, a guest, the assigned instructor, an unrelated instructor, and an admin. Verify that the public response contains neither private text nor anonymous authors' IDs or names. Verify that the admin can hide public feedback without affecting the average.
- Exercise the complete flow in Edge with JAWS. Check the course name, radio group, both multiline field labels, the confirmation choices, keyboard focus, cancellation, the save announcement, and reading formatted public and private text. Include Markdown safety regression tests with representative inert inputs.
- Run `npm run typecheck`, `npm test`, and `npm run build`. On a local production build, verify ordinary student sign-in, posting, public visibility, instructor-only private feedback, and DevUI staying disabled.
