# PROJECT_CONTEXT – lz-camera-sync
Stand 2026-12-16 · erzeugt aus Issues, PRs, Doku, git log, Memory (keine Chats) · Verifikationsstatus je Punkt: getestet / nur gebaut / unklar

## Zweck, Zielgruppe, Reife, Version
- Mehrere Sony-Kameras (zuerst FX3, auch A7 IV) sichern, angleichen und jeder Kamera ihre eigenen Einstellungen zurückgeben; Job in vier Schritten Verbinden, Sichern, Angleichen, Zurückgeben (README; Memory: lz-camera-sync).
- Zielgruppe: Videografen und Teams mit mehreren Kameras je Auftrag (README). Öffentlich seit 2026-10-06, proprietär ("source available", kostenlos nutzbar) (PR #8; README "Licence").
- Technik: kein Sony-SDK, direkt PTP mit Sony-Vendor-Erweiterung; gesamte Logik in `src/core` (reines TypeScript), Plattform liefert nur Byte-Leitungen über `window.lzHost`; Electron, Capacitor, React 19, Vite (README; Memory).
- Version: neuestes Release v0.7.0 vom 2026-10-28 (Releases; PR #31/#32). Danach nur Kontakt-Commit 2026-12-14 (aa0327b). Reife: frühe 0.x, Desktop an echter FX3 geprüft, mobil nicht fertig.

## Entscheidungen (Datum, Quelle, wer: Nutzer/KI)
- 2026-10-04..06: Kein Sony-SDK, PTP direkt wie lz-camera-bridge, eine TypeScript-Codebasis für Desktop und Handy (PR #2; Memory; Nutzer-Ziel, KI-Umsetzung).
- 2026-10-06: Öffentlich mit proprietärer Lizenz wie cable-planner (PR #8; Memory; Nutzer).
- 2026-10-07 (PR #11): Geführter Job mit Fortschrittsleiste, einer Hauptaktion und Kacheln mit Checkpoints; gewünscht "intuitiv, fast Gamification" (Memory; Nutzer). Ausnahme von der sonstigen Regel "leise Gamification" (Memory).
- Schritte wirken nur auf Kameras, die sie brauchen; eine Kamera mit globalem Setup wird nie neu gesichert, damit keine private Sicherung überschrieben wird (README; Memory).
- Zoom- und Fokuspositionen sowie Tasten (0xD2C0–0xD2FF) werden nie geschrieben (README "How it talks").
- Jeder Schreibvorgang wartet auf Bestätigung, weil die FX3 Werte erst ca. 250 ms später meldet (PR #18; Issue #3 Kommentar; Fund an echter FX3).
- 2026-10-09 (v0.6.0, PR #29): zwei Stile, "Modern" Standard, "Klassisch" (lzm-web-Werkzeugstil) muss umschaltbar bleiben (PR #29; Memory; Nutzer: "so modern wie möglich, nicht an die alte CI halten").
- 2026-10-28 (v0.7.0, PR #32): blauer Akzent statt Bernstein/Gelb (PR #32; Memory; Nutzer).
- 2026-10-09 (PR #25): Setups für mehrere Kameratypen (`GlobalSetup.byModel`); eingebautes Profil nur FX3, weitere Typen erscheinen erst nach erster Verbindung (Memory).
- Releases per v-Tag über release.yml, Version wird dort per `npm version` aus dem Tag gesetzt (release.yml); `npmRebuild: false` wegen usb/C++17 (Memory).

## Abgelehnt oder verworfen (mit Grund)
- Geschlossene Issues #4 und #7 sind COMPLETED, nicht verworfen (gh issue list). Ausdrücklich Abgelehntes: unbelegt.
- NFC-Pairing (Issue #1 Idee): FX3 hat nach aktuellem Stand kein NFC; stattdessen USB bzw. IP/QR aus dem Kameramenü (docs/mobile.md). Keine formelle Ablehnung.

## Bekannte Bugs und Grenzen
- Android und iOS: native Plugins fehlen; Android-Build läuft mit simulierten Kameras, iOS hat kein Roh-USB, APK debug-signiert (README "Platforms"; #5, #6; Memory).
- macOS-Build ad-hoc signiert, nicht notarisiert; Windows braucht WinUSB-Treiber (README).
- Unter Hardware offen: Werte hinter dem Belichtungsmodus, USB, mehrere Kameras gleichzeitig (README "Checked on a real camera"; #3).
- Eingebautes Kameraprofil nur FX3 (Memory).
- Fund 2026-10-07: FX3 bestätigt Schreibwerte verzögert; in PR #18 behoben (Beleg PR #18).
- Dependabot-Lauf "glob" auf main zuletzt fehlgeschlagen (gh run list, 2026-12-16), Ursache ungeprüft.

## Verifikationsstand je Kernfunktion
| Funktion | Stand | Beleg |
| --- | --- | --- |
| Lesen aller Eigenschaften (369 gelesen, 119 schreibbar) | getestet an echter FX3, FW 7.00, WLAN+SSH | README; Issue #3 Kommentar; PR #17 |
| Kompletter Job an einem Gehäuse (Sichern 118 Werte, Angleichen, Zurückgeben, danach identisch) | getestet an echter FX3 | README; Issue #3 |
| FX3 + A7 IV gemeinsam: Autofund, Livebild, LUT in User16 und zurück | getestet laut README, einmalig | README |
| USB an echter Kamera | unklar / offen | #3; README "Open on the body" |
| Mehrere Kameras gleichzeitig am echten Gerät | offen | README; #3 |
| Werte hinter dem Belichtungsmodus | getestet nur im Simulator; an Kamera offen | PR #13; README |
| Simulierte Kameras: USB-Framing, PTP/IP, SSH-Tunnel | getestet (Vitest, 3 Testdateien) | `npm test`; ptpip.test.ts, sync.test.ts |
| PTP/IP-Zugangs-Authentifizierung per SSH | getestet an echter FX3 | #7 (closed); README |
| Desktop-Builds (dmg, exe, AppImage), Selbstupdate | nur gebaut; Selbstupdate unklar | release.yml; PR #22 |
| Android-APK (Simulation) | nur gebaut | README; docs/mobile.md |
| CI auf main | unklar: nur release.yml (Tag: npm test, build, Pakete); keine Push-/PR-Tests | .github/workflows |

## Abhängigkeiten zu anderen LZ-Repos
- lz-camera-bridge: gleicher PTP-Weg; deren Portierung ist auseinandergelaufen, gemeinsames Paket geplant (#24, Gegenstück lz-camera-bridge#84).
- cable-planner: Kameradaten für `catalog.ts` sollen von dort kommen (#24, cable-planner#1024).
- lz-multicam-sync: gleiches Prinzip Timecode-Ablesen (#34).
- Gestaltung nach lzm-web (PR #10).

## Offene Punkte (Issues)
- #1 "Ui": Aufbau wie Tentacle-App, NFC-Pairing (alt; UI weitgehend umgesetzt durch PR #11/#29, Issue nicht geschlossen).
- #3 Erster Test an echter FX3 (USB): teilweise erledigt (WLAN), USB und Rest offen.
- #5 Android: natives Plugin USB/TCP. #6 iOS: WLAN-Plugin, USB prüfen.
- #24 Sony-PTP-Kern als eigenes öffentliches Paket herauslösen (Vorschlag).
- #30 Kamera-Szenen: Paint-Schnappschuss Export/Import/Zurückspielen (Idee).
- #34 Timecode der FX3 per Handykamera ablesen, Versatz zeigen; vorher prüfen, ob FX3 den Timecode direkt per PTP liefert (Idee).
- Offene Dependabot-PRs #35 bis #39 (vitest, cross-spawn, fast-uri, undici, electron).

## Widersprüche Doku/Code
- package.json steht auf "version": "0.1.0", neuestes Release ist v0.7.0; die Version wird erst im Release-Workflow aus dem Tag gesetzt (package.json; release.yml; Releases).
- Memory (Stand 2026-10-06) nennt "noch nichts an echter FX3 geprüft" und v0.1.0/v0.1.1; überholt durch PR #17 und README "Checked on a real camera" und v0.7.0.
- Issue #3 verlangt Ergebnis "in README unter Noch nicht geprüft"; README hat stattdessen den Abschnitt "Checked on a real camera" (README).
