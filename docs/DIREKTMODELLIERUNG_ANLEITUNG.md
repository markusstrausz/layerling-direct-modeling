# Direktmodellierung in Layerling

Diese Anleitung beschreibt die Direktmodellierung in dieser Projektversion.
Sie bearbeitet unterstützte CAD-Körper mit dem vorhandenen Geometriekernel,
nicht nur deren Bildschirmdarstellung. Nicht jede Geometrie und nicht jede
Operation wird unterstützt; beachte die [Einschränkungen](#einschränkungen).

## Überblick und Entwicklungsstand

Neben dem **klassischen Modus** gibt es die **Direktmodellierung**. Hier
wählst du eine geeignete Fläche oder ein erkanntes Merkmal und veränderst
es, ohne ausschließlich die ursprünglichen Formparameter zu bearbeiten.
Eine Vorschau zeigt die beabsichtigte Änderung; erst **Anwenden** übernimmt
sie. `Esc` oder **Abbrechen** verwirft die Vorschau. Der Moduswechsel selbst
verändert keine Geometrie.

| Funktion | Aktueller Umfang |
| --- | --- |
| Fläche verschieben | Unterstützte ebene Flächen entlang ihrer Normalen ziehen oder einen Abstand eingeben |
| Fläche drehen oder erweitern | Vorschau und numerische Eingabe für begrenzte Geometrien |
| Fase oder Verrundung ändern | Bei bestimmten erkannten STEP-Quadern die Breite beziehungsweise den Radius ändern; Ziehen ist für die unterstützte Verrundung möglich |
| Bohrung oder Tasche ändern | Bei bestimmten erkannten STEP-Quadern den Durchmesser einer Durchgangsbohrung oder die Tiefe einer rechteckigen Blindtasche ändern; Ziehen ist für die unterstützte Bohrung möglich |
| Fläche skizzieren | Auf einer geeigneten Fläche skizzieren und einen unterstützten Ausgangskörper durchschneiden |
| Merkmale untersuchen | Unterstützte Quadermerkmale und ihre Maße anzeigen, ohne sie zu verändern |
| Verlauf und Dateien | Bestätigte Änderungen rückgängig machen oder wiederholen, `.lyl` speichern und STEP exportieren |

Die Bearbeitung bestehender Merkmale ist auf getestete Fälle und bestimmte
unabhängige Kombinationen beschränkt. Allgemeine B-Rep-Kantenbewegung und
beliebige importierte Topologie sind nicht implementiert. Die Zielrichtung
ist von Werkzeugen wie DesignSpark Mechanical und SpaceClaim inspiriert;
deren Funktionsumfang wird nicht beansprucht.

## Programm starten

Im Projektordner PowerShell öffnen. Node.js ab Version 22.18 wird benötigt.
Beim ersten Start die Abhängigkeiten installieren:

```powershell
npm install
```

Danach den Entwicklungsserver starten:

```powershell
npm run dev
```

Die im Terminal angezeigte Adresse im Browser öffnen, normalerweise
`http://localhost:3000`. Das Terminal während der Arbeit geöffnet lassen;
`Strg+C` beendet den Server. Läuft bereits ein Server für dieses Projekt,
kann dessen Adresse stattdessen geöffnet werden.

## 1. Modus wählen

Einen Entwurf öffnen oder neu anlegen und im 3D-Editor rechts oben
**Direktmodellierung** wählen. Über **Klassisch** gelangst du zur bisherigen
Bedienung zurück. Der Moduswechsel selbst verändert die Geometrie nicht;
eine laufende Vorschau solltest du zuvor anwenden oder abbrechen.

![Layerling mit Quader und ausgewähltem Direktmodellierungsmodus](media/direktmodellierung-modus.png)

*Der Umschalter steht rechts oben über den Werkzeughinweisen.*

## 2. Eine Fläche verschieben

1. Einen einfachen, nicht gedrehten Quader erstellen und die Einheit
   **mm** wählen.
2. **Direktmodellierung** aktivieren und eine ebene Fläche anklicken.
3. **Move** wählen. Die Fläche mit dem Manipulator ziehen oder im Feld
   **Fläche entlang ihrer Normalen verschieben (mm)** einen Abstand eingeben.
   Auch der Schieberegler zeigt eine Vorschau.
4. Die Vorschau prüfen und **Anwenden** wählen. **Abbrechen** oder `Esc`
   verwirft die aktuelle Änderung.

![Ausgewählte Fläche mit numerischer Verschiebevorschau und Anwenden-Schaltfläche](media/direktmodellierung-flaeche.png)

*Hier wird eine Flächenverschiebung um 10 mm vorgeschaut. Die Beschriftungen
Move, Rotate face und Extend face erscheinen derzeit auch auf Deutsch
auf Englisch.*

### Beispiel: Quader verlängern

Erstelle einen Quader mit **100 × 60 × 40 mm**. Wähle die Stirnfläche am
positiven Ende der 100-mm-X-Richtung und gib bei **Move** `20` ein. Die
Vorschau sollte **120 × 60 × 40 mm** zeigen. Bestätige mit **Anwenden**.
Das Vorzeichen bezieht sich auf die Flächennormale; prüfe daher stets die
Vorschau, bevor du bestätigst.

**Rotate face** und **Extend face** bieten für unterstützte Flächen weitere
Vorschauen. Die Drehung verwendet die im Bedienfeld angegebene Achse und
einen Winkel in Grad; die Erweiterung wird in Millimetern eingegeben.
Abhängig von Körper und Ausgangsfläche können diese Operationen abgelehnt
werden. Sie sind keine allgemeine Bearbeitung beliebiger Flächen.

## 3. Skizze auf einer Fläche und Durchbruch

1. Im Direktmodus **Skizze aus Fläche** anklicken. Eine vorhandene
   Direktmodellierungs-Auswahl oder -Vorschau wird dabei verworfen.
2. Die gewünschte **ebene Fläche erneut anklicken**. Ihre Außenkontur wird
   in die neue Skizze projiziert. `Esc` bricht die Flächenauswahl ab.
3. Für eine einfache Öffnung den automatisch projizierten Außenumriss in
   der Skizze auswählen und löschen. Eine vollständig geschlossene innere
   Kontur zeichnen, zum Beispiel ein Rechteck oder einen Kreis.
4. Bei **Extrusionsskizze** auf **Durch alles schneiden** klicken.
   Geschnitten werden die gefüllten Skizzenbereiche nach innen durch den
   Ausgangskörper.

![Flächenskizze mit projizierter Kontur und der Schaltfläche Durch alles schneiden](media/direktmodellierung-skizze.png)

*Die Aufnahme zeigt die automatisch projizierte Außenkontur vor dem
Zeichnen einer eigenen Öffnung. Sie muss für das beschriebene Loch entfernt
werden.*

Der Schnitt bearbeitet nur den Ausgangskörper. Das Ergebnis muss ein
gültiger einzelner Volumenkörper bleiben; etwa vollständig verbrauchte oder
getrennte Ergebnisse werden abgelehnt. Die ursprüngliche parametrische Form
wird durch einen STEP-gestützten CAD-Körper ersetzt.

## 4. Verrundung oder Bohrung ändern

Diese Funktion gilt nur für die unten beschriebenen erkannten STEP-Körper.

1. Im Direktmodus die **gekrümmte Fläche** der Verrundung oder der
   Durchgangsbohrung anklicken und die Erkennung abwarten.
2. Bei erkannter Geometrie erscheint **Verrundungsradius (mm)** bzw.
   **Bohrungsdurchmesser (mm)**. Die gekrümmte Fläche erneut ziehen oder
   den gewünschten Wert direkt eingeben.
3. Die Vorschau prüfen und **Anwenden** wählen; `Esc` oder **Abbrechen**
   verwirft sie. Vor einem weiteren Ziehen die laufende Vorschau zuerst
   anwenden oder verwerfen.

![Erkannte Verrundung mit numerischem Radius und Anwenden-Schaltfläche](media/direktmodellierung-verrundung.png)

*Beispiel einer Radiusvorschau; die Bohrung verwendet entsprechend ein
Durchmesserfeld. Ziehen entgegen der Flächennormale vergrößert den Radius.*

Für einzeln erkannte Fasen und rechteckige Blindtaschen stehen unter
entsprechenden Voraussetzungen ebenfalls numerische Eingaben zur Verfügung;
das beschriebene Ziehen gilt für Verrundungen und Durchgangsbohrungen.

### Merkmale nur untersuchen

Die Aktion **Quadermerkmale untersuchen (nur lesen)** zeigt bei unterstützten
STEP-Körpern erkannte Merkmale, deren Maße und Topologieangaben. Sie ändert
den Körper nicht und schaltet nicht automatisch die Bearbeitung aller
gefundenen Merkmale frei. Beispielsweise wurden bestimmte Körper mit zwei
unabhängigen Taschen nur lesend erkannt.

## 5. Rückgängig, speichern und STEP exportieren

- **Rückgängig** und **Wiederholen** im Verlauf setzen bestätigte
  Bearbeitungsschritte zurück beziehungsweise stellen sie wieder her.
  Eine nicht bestätigte Vorschau stattdessen mit `Esc` verwerfen.
- Die übliche Entwurfsspeicherung verwenden und zusätzlich eine
  **`.lyl`-Sicherung** anlegen. Browserdaten können verloren gehen, wenn
  Browserdaten gelöscht werden; eine lokale Sicherung schützt davor.
- Über **Datei → Exportieren** STEP als Format wählen und exportieren.
  STEP dient der Weitergabe der CAD-Geometrie; für den vollständigen
  Layerling-Entwurf zusätzlich die `.lyl`-Sicherung behalten.
- Zu **Klassisch** zurückwechseln und die Maße erneut kontrollieren.

Weitere Einzelheiten zu Speicherort und Export stehen in
[Dateien, Speichern und Weitergeben](guide/de/12-dateien-und-speichern.md).

## Einschränkungen

- Flächenverschiebung, Drehung und Erweiterung unterstützen nur bestimmte
  Geometrien und Ausgangszustände. Allgemeines Verschieben beliebiger
  B-Rep-Kanten oder Bearbeiten beliebiger importierter Topologie ist nicht
  implementiert.
- Die Erkennung zum Ändern bestehender Merkmale ist eng begrenzt: ein
  einzelnes Merkmal auf einem geeigneten STEP-Quader, etwa eine konstante
  konvexe Kantenverrundung oder eine vollständig enthaltene zylindrische
  Durchgangsbohrung. Bei einem achsenparallelen STEP-Quader können auch
  mehrere voneinander unabhängige parallele Durchgangsbohrungen enthalten
  sein; deren Durchmesser können einzeln geändert werden. Berührungen,
  Überschneidungen und seitlich ausbrechende Bohrungen werden abgelehnt.
  Bei geeigneten unabhängigen Merkmalspaaren lassen sich außerdem Bohrung
  neben Fase, Fase neben Verrundung und Taschentiefe neben Durchgangsbohrung
  ändern. Andere Kombinationen und Sackbohrungen werden nicht allgemein unterstützt.
- Skalierte, gespiegelte, als Objekt gedrehte, gruppierte, gesperrte oder
  anderweitig veränderte Körper können bei dieser Merkmalserkennung
  abgelehnt werden. Nicht jede gekrümmte Fläche wird vollständig
  hervorgehoben.
- Bei einem ungültigen oder nicht unterstützten Ergebnis nicht erzwingen:
  Vorschau abbrechen, Ausgangskörper prüfen und gegebenenfalls eine
  einfachere Geometrie verwenden. Vor Änderungen eine Sicherung anlegen.

Eine genauere Übersicht über unterstützte Fälle und den tatsächlichen
Teststand steht in [DIRECT_MODELING_FEATURE_STATUS.md](DIRECT_MODELING_FEATURE_STATUS.md).

## Geometrie und Sicherheit

Die unterstützten Operationen verwenden den vorhandenen Geometriekernel und
ändern CAD-Geometrie statt nur die angezeigte Dreiecksoberfläche. Für die
begrenzte STEP-Merkmalsbearbeitung werden geeignete Merkmale untersucht und
rekonstruiert. Dabei kommen unter anderem geometrische Vergleiche und
Prüfungen auf einen gültigen einzelnen Volumenkörper zum Einsatz.

Nicht unterstützte oder ungültige Ergebnisse werden abgelehnt. Diese
Prüfungen belegen die jeweils implementierten und getesteten Fälle, nicht
die sichere Bearbeitung beliebiger B-Rep-Topologie.

## Nachgewiesene Tests und nächste Schritte

Der Quader aus dem Beispiel wurde im Browser mit numerischer Vorschau,
Anwenden, Undo/Redo, Wechsel zu Klassisch und Wiederöffnen geprüft. Der
heruntergeladene STEP-Körper wurde mit OCCT als gültiger einzelner Körper mit
**120 × 60 × 40 mm** und **288.000 mm³** geprüft und mit einem unabhängig
erzeugten Referenzkörper verglichen.

Auf einer kopierten Quelle bestanden alle 16 OCCT-/Service-Testshards mit
**5.495 Tests**. Für alle 16 Unit-Shards liegen bestandene Ergebnisse vor:
**21.401 bestanden und 99 übersprungen**; drei Shards bestanden erst nach
Wiederholung. Der normale Produktionsbuild bestand außerhalb von OneDrive;
der Fehler im ursprünglichen OneDrive-Buildpfad blieb ungeklärt.

M1.4 (Merkmalserkennung) und M1.5 (unabhängige Bearbeitung mehrerer Merkmale)
sind weiterhin **PARTIAL**. Der weitere Ausbau betrifft unter anderem
zusätzliche Topologieklassen, Merkmalskombinationen, STEP-Bearbeitung und
interaktive Manipulatoren. Die [Testmatrix](DIRECT_MODELING_TEST_MATRIX.md)
enthält die genauen Nachweise und Grenzen; die
[Roadmap](DIRECT_MODELING_ROADMAP.md) beschreibt die offenen Meilensteine.
