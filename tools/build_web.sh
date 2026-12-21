#!/bin/sh
# Kopierar dashboarden från tillägget till mobilsidan (Vercel: mappen public/).
# Kör efter ändringar i extension/dashboard.* eller lib.js/store.js.
set -e
cd "$(dirname "$0")/.."
for f in lib.js store.js dashboard.js dashboard.css icon128.png; do cp "extension/$f" "public/$f"; done
sed 's#<title>FC27 Trading Radar</title>#<title>FC27 Trading Radar</title>\n<link rel="icon" href="icon128.png">\n<link rel="apple-touch-icon" href="icon128.png">#' extension/dashboard.html > public/index.html
echo "public/ uppdaterad"
