// Sicherheitsprotokoll als JSON-Zeilen auf der Konsole (Rotation über Docker).
// Nie Passwörter, Schlüssel, Sitzungskennungen oder Bildinhalte übergeben.
const FORBIDDEN = /pass|secret|key|token|cookie|session|image|data/i;
export function logEvent(event, fields = {}) {
  const entry = { time: new Date().toISOString(), event };
  for (const [name, value] of Object.entries(fields)) {
    if (FORBIDDEN.test(name)) continue; // Schutz gegen versehentliche Weitergabe
    if (value === undefined) continue;
    entry[name] = typeof value === "string" ? value.slice(0, 200) : value;
  }
  console.log(JSON.stringify(entry));
}
