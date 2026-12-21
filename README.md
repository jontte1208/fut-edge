# FUT EDGE v1

Trading-assistent för EA FC 27 Ultimate Team, konsolmarknaden (PS + Xbox).
Hittar specialkort som fallit minst 10 % på 6 timmar och räknar ut maxpris
att snipea för samt säljpris, enligt metoden i EnaffCoins video
"This FC27 Trading Method Makes You Millions".

Appen loggar aldrig in på EA och rör aldrig transfermarknaden. Du köper och
säljer själv.

## Så fungerar det

```
GitHub Actions (var 30:e min)          Vercel
  collector/collect.py   ──►  gren "data"  ──►  api/data.js  ──►  public/index.html
  - FUT.GG CDN-manifest        latest.json        (läser med token)    (mobil + dator)
  - konsolprisfil (1 st)       history.json.gz
  - Momentum 6h, sida 1-2
```

Fyra små anrop per körning. Graf- och försäljningsanropet på FUT.GG är
skyddat och används inte. I stället bygger appen en egen prishistorik.

## Analysen (collector/analysis.py)

| Steg | Regel | Källa |
|---|---|---|
| Kandidater | Specialkort, fall minst 5 % på 6 h (10 % markeras rött) | Videon 1:07 |
| Golv / tak | 20:e och 80:e percentilen av egen 72 h-historik (spikar ignoreras) | Videon 1:41 |
| Säljpris | Taket, avrundat ned till giltigt prissteg | Videon 2:48 |
| Max köp | Säljpris minus 10 %, avrundat ned | Videon 3:27 |
| Netto | Säljpris minus 5 % EA-skatt (avrundad uppåt) minus köppris | |
| Fallande kniv | Median sista 24 h minst 8 % under första 24 h ger UNDVIK | Egen regel |
| TOTW | Flaggas och döljs som standard | Videon 0:48 |
| Budget | Max kortpris = budget / 5 | Videon 0:32 |
| Gruppen faller | Ikoner/Heroes/TOTW/promos: median −5 % på 24 h eller −4 % på 6 h ger VÄNTA | Egen regel |
| Följer marknaden | Kortet har inte fallit minst 4 %-enheter mer än sin grupp: högst BEVAKA | Egen regel |
| Tajming | Ingen KÖP fredag 16–19 (svensk tid) eller 24 h före händelser i `collector/events.json` | Veckocykeln |

Signaler: KÖP (pris vid eller under max köp), BEVAKA (inom 5 %),
KOLLA GRAF (köpläge men under 24 h egen historik), VÄNTA, UNDVIK.

**Score 0–100 är preliminär.** Vikterna är valda för hand och inte testade.
De ska ersättas när backtesting finns (v2). Inga sannolikheter eller
försäljningstider visas, eftersom appen inte har försäljningsdata.

## Installation (cirka 15 minuter)

### 1. Skapa ett privat repo på GitHub

Skapa `fut-edge` som **privat** repo och ladda upp filerna:

```bash
cd fut-edge
git remote add origin https://github.com/jontte1208/fut-edge.git
git push -u origin main
```

### 2. Starta insamlingen

På GitHub: **Actions** → **Samla priser** → **Run workflow**.
Efter cirka en minut finns grenen `data` med `latest.json`.
Därefter körs workflowet automatiskt var 30:e minut.

Ett privat repo har 2 000 gratisminuter per månad i GitHub Actions.
30 minuters intervall ger ungefär 1 450 minuter per månad, så det ryms.

### 3. Skapa en läs-token

GitHub → Settings → Developer settings → **Fine-grained tokens** → Generate:

- Repository access: bara `fut-edge`
- Permissions: **Contents: Read-only**

### 4. Lägg upp dashboarden på Vercel

Vercel → Add New → Project → importera `fut-edge`. Framework: **Other**.

Under **Environment Variables**:

| Namn | Värde |
|---|---|
| `GH_REPO` | `jontte1208/fut-edge` |
| `GH_TOKEN` | token från steg 3 |
| `DASHBOARD_KEY` | valfritt lösenord, t.ex. en lång slumpsträng |

Deploya. Öppna sedan `https://<ditt-projekt>.vercel.app/?key=DIN_NYCKEL`
en gång per enhet. Nyckeln sparas i webbläsaren.

På iPhone: Safari → Dela → **Lägg till på hemskärmen**.

`vercel.json` stänger av deploy för grenen `data`, så datauppdateringarna
förbrukar inte dina Vercel-deployer.

## Chrome-tillägg (dator)

Tillägget lägger en FE-knapp nere till höger på fut.gg och öppnas automatiskt
på kortsidor. Varje kort får ett besked: **BRA KÖP**, **BEVAKA** eller **AVSTÅ**,
plus max köp (snipe) och listpris. Under det en checklista:

| Kontroll | Läser från sidan | Stoppar köp när |
|---|---|---|
| Mönster | grafen som visas | taket nåtts bara en gång eller intervallet är för smalt |
| Trend | grafen | kursen faller stadigt (fallande kniv) |
| Spik | grafen | taket kommer från en uppgång som vänt |
| Läge | Lowest BIN / Live Auctions | priset ligger över max köp |
| Marginal | uträknat | under 3 % efter skatt |
| Säljer | Recent Sales | under 2 försäljningar per timme |
| Konkurrens | Live Auctions | många listade under ditt säljpris |
| Korttyp | Rarity / Added On | TOTW, eller nytt promokort som kan vara i packs |
| Egen data | FUT EDGE-historiken | historiken varnar |

Säljmålet är grafens tak, men aldrig högre än vad kortet faktiskt säljer
för enligt Recent Sales. På Momentum-sidan får korten en FE-etikett.

Tillägget läser bara sidan du själv har öppen och gör inga egna anrop mot
FUT.GG. Trösklarna är startvärden från videons metod, inte bevisat optimala.

Installation:

1. Packa upp `fut-edge-extension.zip` (eller använd mappen `extension/`).
2. Chrome → `chrome://extensions` → slå på **Utvecklarläge** → **Läs in okomprimerat** → välj mappen.
3. Köpbeskedet på kortsidor fungerar direkt. För kandidatlistan: högerklicka på FE-ikonen → **Alternativ** och klistra in en GitHub-token (fine-grained, bara `fut-edge`, Contents: Read-only) och din budget. Vercel behövs inte för tillägget.

## Lokalt

```bash
python3 -m unittest discover -s tests        # tester
python3 collector/collect.py --data-dir data # en körning
```

## Begränsningar

- Första dygnet finns ingen egen graf. Signalerna bygger då på priset före
  6h-fallet och visar högst KOLLA GRAF.
- Prisfilen är FUT.GG:s lägsta-BIN-priser, inte genomförda försäljningar.
- GitHub kan försena schemalagda körningar med 5–30 minuter vid hög last.
- Om FUT.GG ändrar sina filer slutar insamlingen. Felet syns då i dashboarden.
- Användningen bygger på det tillstånd du har fått från FUT.GG. Håll
  anropstakten låg och publicera inte deras data offentligt.

## Plan

- **v1 (denna):** insamling, analys, dashboard.
- **v2:** logga dina köp och sälj, statistik, varning när ett ägt kort faller.
- **v3:** backtesting av alla rekommendationer (15 min – 48 h), jämförelse
  mellan videons strategi och varianter, vikter som bygger på data.
