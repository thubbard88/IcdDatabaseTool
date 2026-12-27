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
