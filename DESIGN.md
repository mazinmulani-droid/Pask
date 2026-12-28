# Pask design

Style reference: [Discord on Refero](https://styles.refero.design/style/faec4b0c-cf93-4150-97de-0a8e7eed1840). We borrow its colours and rules, not its logo, fonts or pictures.

**Idea:** dark chat panels in layers, with one bright "blurple" for the main action.

**Where the colours live:** `frontend/src/index.css` (variables at the top)

| Use | Colour |
|---|---|
| Page | `#17191c` |
| Server list | `#1e2124` |
| Panels | `#23272a` |
| Inputs | `#2c2f33` |
| Main text | `#ffffff` |
| Quiet text | `#99aab5` |
| Main button | `#5865f2` |
| Button hover | `#3442d9` |
| Online | `#57f287` |

## Rules

- Blurple is for main buttons, switches that are on and the open server.
- Each layer is a little lighter than the one behind it.
- Small controls have 8px corners, panels 16px.

## What we changed from the reference

Discord uses its own fonts; we use Inter, and IBM Plex Mono for codes. We skip the big cartoon headings because this is the app, not a marketing page.
