# BunkMaster frontend

React and Vite. Set `VITE_API_URL` to the backend address, then `npm install` and `npm run dev`.
Setup and deployment are in the backend folder's `SETUP.md`.

## Changing the colours

Every colour comes from the list at the top of `src/styles/global.css`. Change it there and the whole site follows:

| Name | Used for |
|---|---|
| `--ink`, `--ink-1`, `--ink-2`, `--ink-3` | page background, cards, raised areas, tracks |
| `--paper` | main text |
| `--ghost`, `--ghost-2` | quieter text |
| `--signal`, `--signal-2` | main accent and buttons, also "missed" |
| `--go` | safe, present |
| `--caution` | on the line, highlights |

The matching `-glow` values and `--line` values sit next to them.
