// Texte je Betriebsart (operation aus /api/distribution). Reiner Text, ohne Abhängigkeiten.
// helios: Helios liefert die Rundgänge aus. webserver: Die Installation bringt einen Webserver mit.
// standalone: kein eigener Webserver, Ziel ist ein Hoster oder ein eigener Server.

/** Zeile der eingebauten Auslieferung in der Zielliste. */
export function builtInTarget(info) {
  const base = info?.publicBase ? info.publicBase.replace(/^https?:\/\//, "") + "/r/…" : "";
  if (info?.operation === "helios") return { title: "Helios (eingebaut)", text: base ? "Links unter " + base : "Links unter /r/… über die Helios-Adresse" };
  if (info?.operation === "webserver") return { title: "Webserver dieser Installation (eingebaut)", text: base ? "Links unter " + base : "Links unter /r/… über den mitinstallierten Webserver" };
  return { title: "Dieser Dienst (eingebaut)", text: info?.configured && base ? "Links unter " + base : "Links unter /r/… über den Reverse-Proxy" };
}

/** Leerer Zustand des Reiters „Auf Webserver hochladen“, wenn noch kein Ziel geprüft ist. */
export function emptyUpload(info, hasTargets) {
  const own = {
    helios: {
      title: "Helios liefert deinen Rundgang aus",
      text: "Du musst keinen Webserver einrichten. Nach dem Veröffentlichen steht der Link im Reiter „Link und Einbetten“. Nur wenn du zusätzlich eine Kopie auf einem eigenen Webserver brauchst, richtest du hier ein Ziel ein.",
      steps: [],
    },
    webserver: {
      title: "Der Webserver dieser Installation liefert deinen Rundgang aus",
      text: "Du musst nichts einrichten. Nach dem Veröffentlichen steht der Link im Reiter „Link und Einbetten“. Nur wenn du zusätzlich eine Kopie auf einem anderen Webserver brauchst, richtest du hier ein Ziel ein.",
      steps: [],
    },
  }[info?.operation];
  if (own) return { ...own, optional: true };
  return {
    title: hasTargets ? "Noch kein geprüftes Ziel" : "Noch kein Webserver eingerichtet",
    text: hasTargets
      ? "Ein Ziel wird erst nach einem erfolgreichen Verbindungstest angeboten. Öffne es unter „Ziel einrichten“ und teste es."
      : "Mit einem Ziel lädt die Anwendung deinen Rundgang selbst auf deinen Webserver. Du richtest es einmal ein, dann steht es allen Rundgängen zur Verfügung.",
    steps: [
      "Webspace bei einem Anbieter mieten, falls du noch keinen hast. Er braucht SFTP oder FTPS und HTTPS.",
      "Im Kundenmenü des Anbieters die Zugangsdaten anlegen: Servername, Benutzername, Passwort.",
      "Hier „Ziel einrichten“ wählen, die Angaben eintragen und die Verbindung testen.",
    ],
    optional: false,
  };
}
