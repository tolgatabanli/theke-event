# Dateiformate (schema_version 1)

Contract between the public event page and the private manager app.
Any breaking change bumps `schema_version`.

## `menu.json` (written by manager app, published in this repo)

```json
{
  "schema_version": 1,
  "updated": "2026-12-02",
  "currency": "EUR",
  "drinks": [
    { "id": "bier-05", "name": "Bier 0,5 l", "category": "Bier", "price": 2.5 }
  ]
}
```

- `id`: stable key, never reused for a different drink.
- `price`: euros, number.
- Optional `"active": false` hides a drink on the page.
- Contains **no** recipes, stock, or people.

## Event export (downloaded by workers, imported by manager app)

```json
{
  "schema_version": 1,
  "type": "bar-event",
  "export_id": "0b6c…",
  "created_at": "2026-12-05T01:12:44.000Z",
  "menu_updated": "2026-12-02",
  "event": {
    "kind": "regular",
    "date": "2026-12-04"
  },
  "guests_estimate": 120,
  "workers": ["Tolga", "Mo"],
  "sales_mode": "live",
  "sales": [
    { "drink_id": "bier-05", "name": "Bier 0,5 l", "price": 2.5, "count": 40 },
    { "drink_id": "shot", "name": "Shot", "price": 1.5, "special_price": 0, "count": 30 }
  ],
  "specials": {
    "items": [
      { "drink_id": "shot", "name": "Shot", "normal_price": 1.5, "special_price": 0 }
    ],
    "note": "Erstis bekommen einen Gratis-Shot"
  },
  "notes": "Fass Bier um 23 Uhr leer"
}
```

- `event.kind = "regular"`: `date` is always a Friday, no times.
- `event.kind = "special"`: adds `name`, `responsible`, `open`, `close`
  (local time, `YYYY-MM-DDTHH:MM`); `date` = date of `open`.
- `sales[].count`: all units of that drink sold tonight.
- A special replaces a drink's price **for the whole night**. Such rows carry
  `special_price`; expected revenue = `count × (special_price ?? price)`.
  At most one special per drink.
- `price` / `normal_price`: menu price at the time of the event.
- `export_id`: same for every re-export of the same evening on the same device;
  lets the manager app tell "newer version of the same event" from a new event.
- `workers`: free text, matched to the private staff list in the manager app.
- Staff drinks are not recorded.
