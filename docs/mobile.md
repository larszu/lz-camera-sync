# Handy-Apps (iOS / Android)

Die Oberfläche und die ganze Kamera-Logik (`src/core`) laufen im Web-View unverändert. Je Plattform kommt ein natives Plugin dazu, das `window.lzHost` bereitstellt – dieselbe Form wie in Electron (`electron/ptp-host.d.ts`): Bytes schreiben, Bytes lesen, schließen.

- `native/lz-host` – das Capacitor-Plugin, ein eigenes Paket im Repo (`file:`-Abhängigkeit)
- `src/native/host.ts` – macht aus den Plugin-Aufrufen `window.lzHost`; Bytes gehen als Base64 über die Brücke
- `scripts/cap-prepare.mjs` – ergänzt nach jedem `cap sync`, was das erzeugte Projekt für das Plugin braucht

## Bauen

Die Plattformprojekte `android/` und `ios/` werden erzeugt und nicht eingecheckt.

```bash
npm run build
npx cap add android && npx cap sync android   # braucht Android-SDK und JDK 21
npx @capacitor/assets generate --android          # App-Icon aus assets/icon.png
cd android && ./gradlew :lz-host:testDebugUnitTest :app:assembleDebug
```

`assets/icon.png` ist das App-Icon aus [larszu/lz-icons](https://github.com/larszu/lz-icons) (1024 px, App-Fassung mit Rand). Ohne den `generate`-Lauf trägt die App das Capacitor-Standardicon.

## Android

| Teil | Umsetzung | Geprüft |
| --- | --- | --- |
| USB | `UsbManager`, Bulk-Transfer auf das Still-Image-Interface (Klasse 6), Stücke zu 16 KB; Android fragt je Kamera um Erlaubnis | Stückelung im Java-Test; mit einer Kamera am Handy **noch nicht** |
| WLAN | TCP über das Netz, in dem die Kamera ist – auch wenn es kein Internet hat und das Handy über Mobilfunk online ist | Emulator gegen simulierte Kamera; am Handy **noch nicht** |
| SSH-Tunnel | [jsch](https://github.com/mwiede/jsch): `aes128-ctr`, Tastatur-interaktive Anmeldung, Weiterleitung auf `localhost:15740`, Fingerprint-Prüfung, ein Anmeldeversuch | Emulator gegen lokalen SSH-Server (ed25519- und RSA-Schlüssel) |
| Kamerasuche | SSDP auf jeder Netzwerkschnittstelle, wie `electron/discovery.cjs` | Auswertung im Java-Test; die Suche im echten Netz **noch nicht** |
| Anmeldungen | AES-GCM, Schlüssel im Android Keystore | Emulator |
| Timecode ablesen | ML Kit-Texterkennung, Modell in der App; die Handykamera läuft im Web-View, jede Lesung bekommt die Aufnahmezeit des Bilds | Emulator mit gezeichnetem, laufendem Timecode (7 Bilder Versatz erkannt); vor einem echten Kameradisplay **noch nicht** |
| Export | Speichern-Dialog von Android, weil der Web-View nicht herunterladen kann | nur gebaut |

`npm run android:check` startet simulierte Kameras am Rechner und bedient die installierte Debug-App im Emulator: Verbinden, Sichern, Fehlerfälle. In der CI läuft das bei jedem Pull Request (Android 15).

**Noch zu prüfen mit Handy und FX3:** USB-Erlaubnis und vollständiger Job über USB-C, WLAN mit und ohne Zugriffsauthentifizierung, automatische Suche, Verhalten wenn die App in den Hintergrund geht, Timecode vom FX3-Display ablesen (Spiegelungen, Flimmern, tatsächliche Genauigkeit gegen zwei verkabelt gejammte Kameras).

ML Kit bringt einen Dienst mit, der Nutzungszahlen an Google meldet. `native/lz-host/android/src/main/AndroidManifest.xml` nimmt ihn heraus, die CI prüft das am fertigen Manifest.

## iOS

| Teil | Umsetzung | Geprüft |
| --- | --- | --- |
| WLAN | TCP über `Network.framework`, nie über Mobilfunk; fehlt die Erlaubnis fürs lokale Netz, sagt die App das | Swift-Tests gegen lokalen Server, Simulator gegen simulierte Kamera; am iPhone **noch nicht** |
| Anmeldungen | Schlüsselbund, nur auf diesem Gerät | Simulator |
| Timecode ablesen | Vision-Texterkennung | Simulator mit gezeichnetem Timecode |
| Export | Speichern-Dialog von iOS | nur gebaut |

```bash
npm run build
node scripts/cap-add-ios.mjs && npx cap sync ios   # Xcode; CocoaPods wird nicht gebraucht
```

`npm run ios:check -- <App.app> <Simulator-UDID>` prüft im Simulator dasselbe wie unter Android. Der Web-View hat dort keine Fernsteuerung, deshalb bekommt eine Kopie der App ein kleines Skript, das seine Aufträge über das TCP des Plugins holt.

Was fehlt:

- **SSH-Tunnel** (Kameras mit Zugriffsauthentifizierung, ab Werk an): Die FX3 nimmt nur `aes128-ctr` und nur die Tastatur-interaktive Anmeldung. Apples `swift-nio-ssh` bietet diese Anmeldeart nicht an; es braucht libssh2 mit einer Krypto-Bibliothek als eigenes Binärpaket. Bis dahin: Zugriffsauthentifizierung an der Kamera ausschalten, die App sagt das auch.
- **Kamerasuche**: Multicast braucht eine Freigabe von Apple (`com.apple.developer.networking.multicast`) und damit ein Entwicklerkonto. Bis dahin die IP von Hand eingeben.
- **USB**: iOS gibt Apps keinen Roh-Zugriff auf USB-Bulk-Endpunkte. Möglicher Weg: `ImageCaptureCore` mit `ICCameraDevice.requestSendPTPCommand`, das einzelne PTP-Transaktionen durchreicht. Dann implementiert das Plugin direkt `PtpTransport.transaction` statt einer Byte-Leitung. Ob iOS das für eine FX3 am USB-C-iPhone zulässt, ist ungeprüft.
- **Verteilung**: braucht ein Apple-Entwicklerkonto. Das Release baut deshalb keine iOS-App.

## Pairing per NFC (Issue #1)

Die FX3 hat laut [Sony-Hilfe](https://helpguide.sony.net/ilc/2210/v1/en/contents/TP1000887604.html) eine NFC-Funktion, sie verbindet aber ab Firmware 2.0 kein Smartphone mehr. Für schnelles Verbinden am Set: Kamera per USB anstecken (Android) oder von der App im WLAN finden lassen.
