# Coming back to where you were

Issue #412. [inspector.md](inspector.md) says how pages, selection and history work. This page says what comes back, and where it is kept.

## What was there, and what was missing

History, views, scroll and focus are held in `lib/router.tsx` for one opening of one project. Each entry of the history has the address (with the selected record), the screen's `useView` values and a `Spot` (scroll, scrolling boxes, focus).

| Table | Record | Filters, sorting, columns | Gap before #412 |
|---|---|---|---|
| Signals, Installed LRUs | address | `useView` | no named views |
| Timing delays | memory of the page | one memory for all visits | not part of the history; no named views |
| Signal bindings, Endpoints | address and `useView` | `useView` | no named views |
| Routing | `useView` | `useView` | no named views |
| Requirements | address | `keepView` | no named views |
| Checks | review memory | one memory for all visits | filter not part of the history; no named views |
| Health | address | none | rows not known by ID |
| Messages, Changes | address | search in `useView` | nothing to name: a search alone |
| All | | | a removed row left the focus nowhere; a removed record left an empty page |

Scroll and focus came back on every screen. Bookmarks (pinned) and recent objects are in the side bar, kept for each project in the workspace storage of the editor (`extension/explorerMemory.ts`).

## How it works now

- **One place for coming back.** `lib/returnSpot.ts` knows a row by its `data-place`, or else by the heading of its table row. It remembers the rows around it. Where the row is gone, the nearest one has the keyboard, and `GoneLine` (components/ReturnBar.tsx) says it in one line. A screen that says it itself marks its line with `data-gone`. A table that draws only the rows in sight is left alone.
- **A page of a removed record**, reached by Back or Forward, gives way to the list it was opened from (`listInstead` in `lib/router.tsx`), for Signals, Messages and Installed LRUs.
- **Filters belong to the place in the history.** The Timing view and what the list of Checks is narrowed to are `useView` values now.
- **Named views** are `components/NamedViews.tsx` over `lib/namedViews.ts`. A table gives it its view as it is, the standard one, and how to apply one. They are kept in the storage of the editor's page (`localStorage`), by data folder, as the endpoints that are shown are. Without a folder they last as long as the project is open.
- Checks, Health, Messages and Changes have no named views: they have no sorting or columns, and at most one filter.
- **Keys.** Everything is a button, list or field reached with Tab. Enter keeps a name and Escape leaves the field. No key of VS Code is taken.
