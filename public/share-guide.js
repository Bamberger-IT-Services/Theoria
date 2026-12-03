// Erklärende Texte im Dialog „Teilen und exportieren“ in einfacher Sprache. Reiner Text, ohne Abhängigkeiten.

/** Wofür man den Link-Reiter braucht: kurze Antworten statt Fachbegriffe. */
export const LINK_USES = [
  ["Per E-Mail oder Nachricht schicken", "Den öffentlichen Link kopieren und einfügen. Wer ihn öffnet, sieht den Rundgang, ohne etwas zu installieren."],
  ["Auf deiner Website zeigen", "Den Einbettungscode kopieren und in eine Seite einfügen. Der Rundgang erscheint dann mitten auf der Seite."],
  ["Aushängen oder drucken", "Den QR-Code herunterladen. Wer ihn mit dem Handy scannt, kommt zum Rundgang."],
];

/** Schritte zum Einbetten, für Menschen, die noch nie HTML eingefügt haben. */
export const EMBED_STEPS = [
  "Unten bei „Erlaubte Einbettungs-Domains“ die Adresse deiner Website eintragen, z. B. https://www.deine-firma.de, und speichern. Sonst bleibt der Rahmen leer.",
  "Hier „Code kopieren“ wählen.",
  "In deiner Website die Seite bearbeiten und einen Baustein „Individuelles HTML“ (WordPress) oder „HTML“ bzw. „Code einbetten“ (Homepage-Baukasten) einfügen. Den Code dort einfügen.",
  "Die Seite speichern und ansehen. Der Rundgang erscheint. Bleibt der Rahmen leer, fehlt die Adresse aus Schritt 1.",
];

export const NO_SITE_NOTICE =
  "Noch keine Website freigegeben. Trage unten bei „Erlaubte Einbettungs-Domains“ die Adresse deiner Website ein, sonst bleibt der Rahmen auf ihr leer. Für den Link und den QR-Code ist das nicht nötig.";

/** Haben schon Websites die Erlaubnis? info.embed stammt aus /api/distribution. */
export function hasEmbedSites(info) {
  const e = info?.embed;
  return !e || e.allowedOrigins?.length > 0 || e.fixedOrigins?.length > 0;
}

/** Was nach dem Herunterladen kommt: Pakete liegen erst auf dem Rechner, nicht im Internet. */
export function packageNext(type, operation) {
  if (type === "html")
    return {
      title: "Und danach",
      steps: [
        "Die Datei liegt jetzt auf deinem Rechner. Zum Ansehen im Browser öffnen.",
        "Weitergeben kannst du sie per E-Mail oder USB-Stick. Auf einer Website funktioniert sie nicht, dafür das ZIP verwenden.",
      ],
    };
  const own =
    operation === "helios" || operation === "webserver"
      ? "Du brauchst das ZIP nur, wenn der Rundgang zusätzlich auf einer anderen Website liegen soll. Für den Link und das Einbetten reicht „Link und Einbetten“."
      : "Einfacher: Mit „Auf Webserver hochladen“ erledigt die Anwendung die Schritte 2 und 3 für dich und hält den Rundgang bei jeder Änderung aktuell.";
  return {
    title: "Und danach: so kommt das ZIP ins Internet",
    steps: [
      "Das ZIP entpacken. Es entsteht ein Ordner mit allen Dateien des Rundgangs.",
      "Den Inhalt des Ordners auf deinen Webspace oder Server kopieren, samt der versteckten Datei .htaccess.",
      "Die Adresse im Browser öffnen. Der Rundgang erscheint.",
    ],
    note: own,
  };
}
