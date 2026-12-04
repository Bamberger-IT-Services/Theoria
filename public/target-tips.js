// Verständliche Hinweise zu Fehlermeldungen beim Verbindungstest. Reiner Text, ohne Abhängigkeiten.
const TIPS = [
  [/Anmeldung abgelehnt/i, "Benutzername und Passwort noch einmal aus dem Kundenmenü Ihres Anbieters kopieren. Oft hat der FTP- oder SFTP-Zugang einen eigenen Benutzernamen, der vom Login ins Kundenmenü abweicht."],
  [/Name nicht auflösbar|Server nicht erreichbar \((ENOTFOUND|EAI_AGAIN)/i, "Der Servername ist falsch geschrieben oder noch nicht im Netz bekannt. Schreibweise prüfen. Bei einer ganz neuen Domain kann es einige Stunden dauern."],
  [/Zertifikat/i, "Der Servername muss genau zu dem passen, was der Anbieter für FTPS nennt. Diesen Namen als Host eintragen."],
  [/nicht erreichbar|Verbindung geschlossen|Zeitüberschreitung|timeout/i, "Servername und Port noch einmal aus dem Kundenmenü übernehmen (SFTP meist 22, FTPS meist 21). Neue Zugänge schalten manche Anbieter erst nach einigen Minuten frei."],
  [/Ordner nicht anlegbar|nicht schreibbar|nicht löschbar|Rechte/i, "Der Zielordner liegt außerhalb dessen, was dieser Zugang darf. Den Ordner so eintragen, wie der Anbieter ihn nennt, z. B. mit /htdocs oder /public_html davor."],
  [/leitet weiter|Weiterleitung/i, "Die öffentliche Adresse führt zu einer anderen Adresse. Öffnen Sie sie im Browser und tragen Sie die Adresse ein, die dort nach dem Aufruf in der Adresszeile steht, meist fehlt https:// oder www."],
  [/öffentliche Adresse|nicht abrufbar|Testdatei/i, "Die öffentliche Adresse passt nicht zum Zielordner, oder HTTPS ist beim Anbieter noch nicht aktiv. Beides prüfen: Die Adresse muss genau den Zielordner im Browser öffnen."],
  [/Zugangsdaten nicht lesbar|SECRET_KEY/i, "Das Passwort muss neu eingegeben werden."],
];

/** Kurzer Rat zu einer Fehlermeldung, oder leerer Text, wenn die Meldung schon reicht. */
export function targetTip(message) {
  const text = String(message ?? "");
  for (const [pattern, tip] of TIPS) if (pattern.test(text)) return tip;
  return "";
}
