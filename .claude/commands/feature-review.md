# Feature Review – Usability & Flow

Run a complete usability and flow review for a new or changed feature.

**Usage:** `/feature-review <feature name or short description>`

If it is unclear which feature is meant, ask briefly: What is the feature called, what should it make possible, and who are its primary users?

## Step 1 – Understand the context

Read first:
- `CLAUDE.md` (architecture, API endpoints, auth concept)
- `DESIGN_CONVENTIONS.md` (core principles, navigation, toolbars)
- Relevant sections of `frontend/index.html` and the feature module of the area (`frontend/*.js`)
- Relevant sections of `backend/app/` (existing endpoints, schemas, CRUD)

Summarise in 2–3 sentences what the feature does and what it is good for.

---

## Step 2 – User flow analysis

Describe the complete flow as numbered steps:

```
1. Entry point:  Where/how does the user reach the feature?
2. Main action:  What is the core interaction?
3. In between:   What happens during the process?
4. Success:      What does the user see when it is done?
5. Return:       How does the user get back to the main view?
```

Then check:

- [ ] **Entry reachable?** The entry point is the FAB, the main menu or a clear action – or does the user have to search for it?
- [ ] **Primary action visible?** The most important action is reachable without scrolling and without a menu
- [ ] **Clear way back?** There is always a "Cancel" or "Back" path without data loss
- [ ] **Maximum depth:** The flow has at most 3 screen levels (main view → detail → modal/sheet)
- [ ] **Keyboard/input:** If there are forms – are `inputmode`, `enterkeyhint`, `autocapitalize`, `autocomplete` set correctly?

---

## Step 3 – Completeness of the UI states

For every new view or component: are all states covered?

| State | Present? | Description / location |
|---|---|---|
| **Empty** | ✅ / ❌ | Clear message + call to action, no empty layout |
| **Loading** | ✅ / ❌ | Skeleton or spinner, never blank space without feedback |
| **Error** | ✅ / ❌ | `[What happened.] [How to fix it.]` – no technical error code |
| **Offline** | ✅ / ❌ | Limitations visible, outbox hint where relevant |
| **Success** | ✅ / ❌ | Confirmation without a blocking modal (toast or inline) |
| **Destructive action** | ✅ / ❌ | Confirmation dialog with a verb button + "Cancel" |

Mark missing states as **critical findings**.

---

## Step 4 – Consistency with existing patterns

- [ ] **Navigation:** Does the feature use the bottom bar, top bar, drawer or modal the way `DESIGN_CONVENTIONS.md` describes?
- [ ] **Forms:** Same structure as the existing sheets (add/edit booking): label → input → error message below the field?
- [ ] **Confirm/cancel:** Buttons in the same order as in the existing dialogs (primary action on top, cancel below it)?
- [ ] **Swipe gestures:** Swipe-to-delete on list items only – not on other surfaces?
- [ ] **Toast, not alert:** Success and info messages as a toast (`aria-live`), no `window.alert()`
- [ ] **Same terminology:** in German UI copy "Buchung" instead of "Transaktion", "Tippen" instead of "Klicken" in all new texts

---

## Step 5 – Backend & data flow review

- [ ] Does the feature need new API endpoints? If so: added in `app/routers/<domain>.py`, `schemas.py`, `app/crud/<domain>.py`, with `user_id` filtering?
- [ ] New database fields? → Alembic revision required, no manual `ALTER TABLE`
- [ ] Writes go through the `api()` helper → automatically outbox-capable
- [ ] Reads cached or tolerant of being offline?
- [ ] Auth: every new endpoint has the matching dependency (`CurrentUser`, `ReadUser`, `ImportUser`, `AdminUser`)

---

## Step 6 – Accessibility (feature-specific)

- [ ] New interactive elements: touch target ≥ 44×44 px
- [ ] Dynamic content (results, status): `aria-live="polite"` set
- [ ] Modals/sheets: focus trap + focus returned on close
- [ ] Icon-only buttons: `aria-label` stating the purpose
- [ ] New animations respect `prefers-reduced-motion`

---

## Step 7 – Final assessment

Rate the feature in three categories:

**Critical (must be fixed before the merge)**
→ Missing error states, missing accessibility, navigation without a way back, no offline handling for writes

**Important (should be fixed in the same PR)**
→ Inconsistent patterns, missing empty states, wrong terminology

**Optional (can become a follow-up issue)**
→ Suggestions for improvement, alternative flows, nice-to-have states

Give a clear recommendation: **Merge-ready / Needs work / Fundamental problem**.

---

## Step 8 – Result file

**Always** write the report to a new file `docs/FEATURE_REVIEW_<feature-slug>_<YYYY-MM-DD>.md` (slug: kebab-case short name of the feature, date of today). Format template: `docs/FEATURE_REVIEW_neue-buchung-tags_2026-08-23.md`.

Required structure of the file:

- Header with date, feature name, scope (changed/relevant files + line counts), basis (`DESIGN_CONVENTIONS.md`, `CLAUDE.md`)
- Note: "Checkboxes to tick off while working through this. Order follows priority (critical → polish)."
- Short feature summary (2–3 sentences) from step 1
- Table of the UI states from step 3 as its own section
- Findings sorted by priority (critical → important → optional), numbered
- Each item with `### [ ] N. Title`, location, short problem description and a concrete fix snippet
- Final recommendation (Merge-ready / Needs work / Fundamental problem) plus a summary table (count per priority)

The file only records the findings — no fixes in the code on your own initiative. Then commit and push to the branch (see the branch rules in the session context); the user ticks off the items while working through them.
