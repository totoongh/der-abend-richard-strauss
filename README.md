# Der Abend · Richard Strauss

Interaktive Web-Inszenierung von Richard Strauss’ **Der Abend**, op. 34 Nr. 1, nach dem Gedicht von Friedrich Schiller.

## Entwicklung

```bash
npm install
npm run dev
```

Weitere Prüfungen:

```bash
npm test
npm run build
```

Die Anwendung verwendet die lokale Aufnahme `public/audio/der-abend.mp3`. Text- und Szenenwechsel werden in `src/cues.ts` zur Aufnahme kalibriert.

## Veröffentlichung

Pushes auf `main` werden über GitHub Actions automatisch getestet, gebaut und auf GitHub Pages veröffentlicht.
