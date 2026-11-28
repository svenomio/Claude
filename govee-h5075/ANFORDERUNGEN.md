# Govee H5075 – Anforderungen und Testplan

## Ziel
Android-App für den bereits vorhandenen Bluetooth-LE-Sensor **H5075_9F29**.
Die App soll nicht nur Momentanwerte zeigen, sondern Messungen dokumentieren und historische Verläufe als Diagramme darstellen.

## Funktionen
1. Sensor über Bluetooth LE finden und Temperatur in **°C** sowie relative Luftfeuchte in **%** anzeigen.
2. Jede empfangene Messung lokal mit Zeitstempel speichern (z. B. SQLite/Room), damit sie nach einem Neustart erhalten bleibt.
3. Zwei zeitbasierte Diagramme: Temperatur und relative Luftfeuchtigkeit; auswählbare Zeiträume **24 Stunden, 7 Tage, 30 Tage**. Fehlende Messungen als Lücken und nicht als erfundene Messpunkte darstellen.
4. Bei 40 % beziehungsweise 50 % Luftfeuchtigkeit Orientierung zur Zielspanne anzeigen, aber keine medizinische Diagnose.
5. Optional CSV-Export der lokal gespeicherten Daten.
6. Prüfen, ob gespeicherte historische Messwerte aus dem Sensor selbst ausgelesen werden können. **BLE-Advertising liefert zunächst nur Livewerte**; historische Daten aus dem Govee-Speicher benötigen eventuell eine proprietäre GATT-Übertragung und dürfen nicht als bereits implementiert beschrieben werden.

## Umsetzung in Schritten
**Phase 1**: Debug-APK erfolgreich bauen und Sensor H5075_9F29 auf Android mit tatsächlichen BLE-Daten testen.
**Phase 2**: Lokale Zeitreihen-Speicherung, Diagramme, CSV, Tests.
**Phase 3 (optional)**: Historie direkt aus Sensor abrufen, sofern Protokoll ermittelt und getestet.

## Qualität / Dokumentation
- README: Aufbau, Berechtigungen, Build, Installation, Bedienung, Datenhaltung.
- Technische Grenzen und verwendetes BLE-Protokoll dokumentieren.
- Build-Status und Teststatus getrennt dokumentieren: GitHub Actions-Erfolg ist **kein** Nachweis für funktionierendes Bluetooth auf dem echten Telefon.
- Es darf nicht behauptet werden, frühere Messungen aus dem Sensor abrufen zu können, bevor das verifiziert ist.
- Keine Änderungen an anderen Projekten oder Branches.
