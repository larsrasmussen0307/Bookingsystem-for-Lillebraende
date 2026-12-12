# Bookingsystem for Lillebrænde

Fælles booking af sommerhuset Lillebrænde for tre familier + udlejning.
Kører gratis på Cloudflare Workers med en D1-database (SQLite).

## Hvad kan den
- Månedskalender (én skærm på 13" MacBook, virker på mobil), bladr med ‹ ›, piletaster eller swipe
- Farver: Line & Lars grøn, Bønne & Christina gul, Christian & Gry rød, Udlejning grå
- Alle kan se kalenderen; login (ét User ID per familie) for at booke i egen farve eller som udlejning
- Første login med startkode → vælg eget password (8 tegn, store+små bogstaver, tal). Husker enheden i et år
- Servicemeddelelse nederst og link til Facebook-gruppen "4850 Stubbekøbing – Vi hjælper hinanden"
- Indstillinger: skift password, eksport/import af .ics, Google Kalender-abonnement, nøgle til ChatGPT/Claude

## User ID'er
| Familie | User ID |
|---|---|
| Line & Lars | `linelars` |
| Bønne & Christina | `bonnechristina` |
| Christian & Gry | `christiangry` |

## Drift (ingen egen computer)
Koden ligger i et privat GitHub-repo, der er koblet til Cloudflare (Workers & Pages → Create → Import a repository).
Hver gang der pushes til `main`, bygger og udgiver Cloudflare automatisk.
- Databasen (D1 "lillebraende") oprettes automatisk ved første udgivelse.
- Tabeller og startkoder oprettes automatisk ved første besøg på siden.

## Nye startkoder
`npm run startkoder` laver nye koder og skriver kun deres hash i `src/seed.js` → commit og push.
Koderne virker kun for familier, der ikke har valgt eget password endnu. Nulstil en familie ved at køre
`UPDATE users SET pw_hash = NULL WHERE id = 'linelars';` i D1-konsollen i Cloudflare og derefter åbne siden.

## Baggrundstegning
Lars' stregtegning er Lars' sepia-tegning, gemt som `public/lillebraende.webp`. Styrken justeres med `opacity` under `.backdrop` i `public/app.css`.

## Til ChatGPT / Claude
- MCP-adresse (Claude-connector / ChatGPT udviklertilstand): `https://<adresse>/mcp/<nøgle>`
- REST: `https://<adresse>/openapi.json`, `Authorization: Bearer <nøgle>`
- Nøglen laves under Indstillinger → ChatGPT / Claude.

## Lokal udvikling
`npm run dev` → http://localhost:8787
