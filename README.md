# FC27 Trading Radar (FUT EDGE v2)

Beslutsstöd för **manuell** trading i EA FC 27 Ultimate Team på **konsol** (PS + Xbox).
Verktyget loggar aldrig in på EA, rör aldrig transfermarknaden och köper eller säljer
aldrig något. Du gör alla köp och sälj själv.

## Hur det hänger ihop

```
GitHub Actions (var 30:e min)                Din Chrome
┌─────────────────────────────┐              ┌──────────────────────────────────┐
│ collector/collect.py        │   gren       │ Tillägget "FC27 Trading Radar"   │
│  FUT.GG publik prisfil      │──"data"────▶ │  dashboard (radar, portfölj …)   │
│  FUT.GG Momentum (namn/typ) │  cards.json  │  panel på FUTBIN och FUT.GG      │
│  egen historik 8 dygn       │  paper.json  │  läser FUTBIN-sidor du öppnar    │
│  engine.py: 3 strategier,   │  backtest    │  notiser om nya köpsignaler      │
│  marknadsläge, score        │              └──────────────────────────────────┘
└─────────────────────────────┘              Mobil (valfritt): samma dashboard via Vercel
```

## Datakällor

| Källa | Hur | Status |
|---|---|---|
| FUT.GG prisfil (CDN, alla kort, konsol) | 1 anrop/30 min från GitHub | fungerar |
| FUT.GG Momentum 6h (specialkort: namn, typ, betyg) | 4 sidor/30 min | fungerar |
| FUT.GG spelarsida (graf, Recent Sales) | läses i din webbläsare när du öppnar sidan | fungerar sedan v0.4 |
| FUTBIN Popular | läses i din webbläsare när du öppnar sidan | byggd och testad mot kopierad sidstruktur |
| FUTBIN Market (index, vinnare/förlorare) | läses i din webbläsare | byggd och testad mot kopierad sidstruktur |
| FUTBIN spelarsida (pris, lägsta BIN, intervall) | läses i din webbläsare | byggd och testad mot kopierad sidstruktur |
| FUTBIN försäljningar (fliken Market och sidan Sales) | läses i din webbläsare, styr listpriset i Lazy och Pass i 2 h | byggd och testad mot kopierad sidstruktur |

Insamlaren hämtar **aldrig** något från FUTBIN (FUTBIN:s villkor förbjuder skrapning),
och den hämtar inget från FUT.GG:s skyddade endpoints (signerade URL:er och Cloudflare).
FUTBIN-delen körs bara i din webbläsare, på sidor du själv har öppnat.

**Kortmatchning:** FUTBIN:s kortbild heter t.ex. `p100853338.png`, och 100853338 är
samma id som FUT.GG använder för samma kortversion. Korten matchas på det id:t, aldrig
på namn, så olika versioner av samma spelare blandas inte ihop.

**Det här finns inte i datakällorna och visas därför inte:** försäljningsvolym, utbud,
om kortet finns i packs och förväntad försäljningstid. Likviditet visas som en
uppskattning (hur ofta lägsta pris ändras mellan mätningar) och är märkt så.

## Strategierna (collector/engine.py)

Alla priser avrundas till giltiga prissteg och räknas efter 5 % skatt.

* **Netto** = Säljpris − 5 % skatt − Köp
* **Max köp** = Säljpris × 0,95 − krav på vinst, avrundat nedåt

| Strategi | Säljpris | Krav | Villkor (alla måste gälla) |
|---|---|---|---|
| SAFE FLIP | median senaste 24 h (högst P80) − 3 % säkerhetsmarginal | ≥5 % ROI och ≥500 netto | ≥12 h historik, ingen fallande trend, inget pågående fall, svängning <40 %, ingen avvikande data |
| SLOW FLIP | marknadspris + påslag enligt band (lägsta nivån) | ≥1 000 netto | nära lokal botten (≤P30), inget pågående fall, popularitet bekräftad via FUTBIN Popular |
| REBOUND | halva vägen tillbaka mot taket (P80) | ≥1 000 och ≥5 % ROI | ≥24 h graf, tydligt fall, tak bekräftat (≥2 toppar), högre botten, inget fall senaste timmen, inte >15 % under tidigare botten, inget bekräftat ras >25 % (ny version/SBC), korttypen faller inte, inte >35 % ras på 24 h |

Påslagsbanden för slow flip (10–20k: 500–1 000 osv.) är hypoteser, inte bevisat optimala.
**Viktigt:** att köpa till marknadspris 50 000 och lista på 52 000 ger −600 efter skatt.
Slow flip kräver därför att du snipar under marknaden; radarn visar exakt hur lågt (max köp).

## Trading Score och signaler

Viktat betyg 0–100 (ingen sannolikhet): popularitet 20, trend 15, återhämtning 15,
likviditet 15, netto/ROI 15, stabilitet 10, marknadsrisk 10. Saknas en del (t.ex.
popularitet innan du öppnat FUTBIN Popular) räknas den inte som noll, utan resten vägs om.

90–100 STRONG BUY · 80–89 BUY · 70–79 WATCH · 60–69 HOLD/WAIT · <60 AVOID

Köpsignal stoppas (blir WATCH) när: strategins villkor inte uppfylls, datapålitligheten
är låg, datan är äldre än 75 min, marknaden kraschar, eller innehåll släpps inom 24 h.
Datapålitlighet (HÖG/MEDEL/LÅG) visas separat och bygger på historikens längd, antal
mätningar, datans ålder och avvikelser.

## Marknadsläge

Räknas på alla spårade kort ≥5 000 (median 6 h och 24 h, andel som fallit >5 %), och
FUTBIN Index 100 om du öppnat FUTBIN Market de senaste 3 timmarna.

| Läge | Effekt |
|---|---|
| BULLISH / STABLE | normalt |
| VOLATILE / OKÄNT | +2 % vinstkrav, halverat antal |
| MARKET CRASH | inga köpsignaler, antal 0 |

## Bankrulle (ändras i dashboarden)

Budget 2 000 000 · 25 % reserv som aldrig investeras · max 5 % per spelare (7,5 % vid
STRONG BUY) · max 30 % per korttyp. Max antal = det minsta av gränserna, justerat för
marknadsläget.

## Paper trading och backtest

* **Paper trading:** varje köpsignal där marknadspriset redan låg under max köp loggas
  automatiskt och följs framåt (vinst om lägsta pris når säljpriset, förlust vid exit,
  annars utgången efter 72 h). Snipe-köp ingår inte.
* **Backtest:** var 6:e timme körs samma motor på historiken avklippt vid varje tidpunkt
  (ingen framåtblick). Kräver minst 36 h historik. Ett test på slumpmässiga priser ger
  förlust, vilket är rätt: motorn hittar inte vinst där det inte finns något mönster.

Inga resultat visas förrän det finns riktig data.

## Installation

### 1. Insamlingen (redan klar)
Repot `jontte1208/fut-edge` kör GitHub Actions var 30:e minut och publicerar till grenen
`data`. Inget mer att göra.

### 2. Token för att läsa din data
1. GitHub → Settings → Developer settings → Fine-grained tokens → Generate new token.
2. Repository access: *Only select repositories* → `fut-edge`.
3. Permissions → Contents: **Read-only**. Inget annat.
4. Kopiera token.

### 3. Chrome-tillägget
1. Ta bort den gamla versionen (FUT EDGE) under `chrome://extensions`.
2. Packa upp `fc27-trading-radar.zip`, t.ex. till `Skrivbord\fc27-trading-radar`.
   Mappen ska innehålla `manifest.json` direkt.
3. Chrome → `chrome://extensions` → slå på **Utvecklarläge** → **Läs in okomprimerat tillägg** → välj mappen.
4. Klicka på tilläggsikonen → dashboarden öppnas → **Inställningar** → klistra in token → Spara.
   (Token måste läggas in igen eftersom det är ett nytt tillägg.)

### 4. Använd
1. Valfritt: öppna **futbin.com/27/popular** (popularitet vägs in i 24 h). Alla köplistor fungerar utan FUTBIN.
2. Valfritt: öppna **futbin.com/market** när du börjar en session (FUTBIN-index i marknadsläget).
3. Öppna dashboarden: **Radar** visar topp 10. Klicka på ett kort för max köp, sälj,
   stresstest, exit och skäl. Klicka på talen för att kopiera.
4. Gå till konsolen och gör köpet själv. Logga det med **Logga köp** och markera **Sålt** när det sålt.
5. På FUTBIN- och FUT.GG-spelarsidor visar panelen (knappen nere till höger) radarns besked direkt.
   På båda visar den också de högst fem bästa flipparna just nu, och på futbin.com/market ett besked för varje kort i Top Losers.
   Bara konsolpriser läses, aldrig PC.

### 5. Mobil (valfritt)
Samma dashboard finns i `public/`. Importera repot i Vercel och sätt `GH_REPO`, `GH_TOKEN`
och `DASHBOARD_KEY`. Öppna sedan `https://<din-sida>.vercel.app/?key=DIN_NYCKEL`.
FUTBIN-data och notiser finns bara i Chrome-tillägget.

## Utveckling

```
npm install          # jsdom för tester av FUTBIN-läsaren
npm test             # 52 Python-tester + tilläggets tester
./tools/build_web.sh # kopiera dashboarden till public/ efter ändringar
python3 collector/collect.py --data-dir data --backtest
```

Versioner taggas i Git (`v2.0.0` …). Grenen `data` skrivs om av insamlingen varje körning.

## Begränsningar

* Ingen garanterad vinst. Alla trösklar är startvärden som ska prövas mot paper trading.
* Mätningar ungefär var 30:e minut, så 15-minutersförändring finns inte (30 min visas).
* FUTBIN-läsaren är testad mot en kopia av sidornas struktur, inte mot live-sidan i Chrome.
  Ändrar FUTBIN sin sida kan läsaren behöva justeras; panelen säger då att den inte hittar data.
* Priset från FUT.GG är lägsta BIN enligt dem; jämför alltid på konsolen innan köp.
