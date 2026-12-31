#!/bin/sh
# Kopierar dashboarden från tillägget till mobilsidan (mappen public/, för GitHub Pages och Vercel).
# Kör efter ändringar i extension/dashboard.* eller lib.js/store.js.
set -e
cd "$(dirname "$0")/.."
for f in lib.js methods.js store.js checkcards.js dashboard.js dashboard.css icon128.png; do cp "extension/$f" "public/$f"; done
sed 's#<title>FC27 Trading Radar</title>#<title>FC27 Trading Radar</title>\n<link rel="icon" href="icon128.png">\n<link rel="apple-touch-icon" href="icon128.png">\n<meta name="apple-mobile-web-app-capable" content="yes">\n<meta name="mobile-web-app-capable" content="yes">\n<meta name="apple-mobile-web-app-title" content="FC27 Radar">\n<meta name="theme-color" content="\#0b0f14">#' extension/dashboard.html > public/index.html
echo "public/ uppdaterad"
