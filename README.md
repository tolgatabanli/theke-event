# Theke – Abendbericht

**Live page:** https://tolgatabanli.github.io/theke-event/

Public page where the people behind the Theke record an evening (event, team, drinks sold,
specials, notes) and download a JSON file for the bar managers.

- Plain HTML/CSS/JS, no build step, hosted on GitHub Pages.
- Everything typed is saved in the browser (localStorage) until "Neues Event starten".
- No personal data is published here: `menu.json` only holds drinks and prices.
- File formats: see [FORMAT.md](FORMAT.md).

## Update the drink list

The private manager app writes `menu.json`. Commit and push it; the page picks it up on the next load.
Drinks can also be hidden by adding `"active": false`.

## Run locally

```bash
python3 -m http.server 8765
```

Then open http://localhost:8765 (opening `index.html` directly from disk can't load `menu.json`).

## Publishing

GitHub Pages serves this repository from `main` / root. Every push goes live after about a minute
at https://tolgatabanli.github.io/theke-event/. Workers who already have the page open need to reload it once.
