# Analytische B-Rep-Flächenrotation

## Ausgangszustand

Die erste Implementierung in `apps/web/src/lib/geometryOperationService.ts` berechnete acht Eckpunkte des gedrehten Quaders, teilte aber jede Begrenzungsfläche in zwei Dreiecke auf und verwendete `buildTriFace` plus `buildSolidFromFaces`. Das erzeugte einen gültigen Solid, ersetzte jedoch die sechs begrenzenden planaren Flächen durch zwölf dreieckige B-Rep-Flächen.

## Neue analytische Rekonstruktion

Die aktuelle Implementierung in `rotateImportedPlanarFace` erstellt weiterhin die acht Eckpunkte, erzeugt aber für jede der sechs Begrenzungsflächen einen geschlossenen Vierkante `makeLineEdge`-Wires und eine analytische planare Fläche mit `makeWire` und `makeFace`.

Vor der Erzeugung prüft `validateAndBuildPlanarFaces`:

- mindestens vier Punkte je Fläche;
- nicht degenerierte Kanten;
- einen nicht verschwindenden Normalenvektor;
- Planarität aller vier Eckpunkte innerhalb einer numerischen Toleranz von `1e-7`.

Die sechs Faces werden mit `buildSolidFromFaces(faces, 1e-6)` zu einem geschlossenen Solid verbunden.

## Verwendete OCCT-Funktionen

Die tatsächlich verwendeten OCCT-Bindings sind:

- `makeLineEdge`;
- `makeWire`;
- `makeFace`;
- `buildSolidFromFaces`;
- `getSubShapes`;
- `surfaceType`;
- `isValid`;
- `getVolume`;
- `getBoundingBox`;
- `toBREP`;
- `exportStep`;
- `translate`;
- `tessellate`.

Die Kandidaten `draft`, `ShapeFix_Shape` und `BRepCheck_Analyzer` sind in der verwendeten öffentlichen WebAssembly-Schnittstelle nicht als geeigneter Ersatz für die isolierte Box-Flächenrotation nutzbar und werden daher nicht verwendet.

## Topologische Struktur

Für einen regulären nicht degenerierten rotierten Quader verlangt `validateHexahedronTopology`:

- genau ein Shell;
- genau sechs Faces;
- genau zwölf Kanten;
- alle sechs Faces vom Typ `plane`.

`validateSingleSolid` prüft zusätzlich genau einen gültigen Solid und positives Volumen.

## Verifikationsumfang

Die E2E-Suite in `tests/e2e/directModeling.e2e.ts` prüft 0, +/-1, +/-5, +/-15 und +/-45 Grad. Dabei werden zusätzlich sechs Faces, zwölf Kanten, eine Shell, sechs plane Faces, positive Volumenberechnung, STEP-Import und STEP-Rückexport geprüft.

Alle unterstützten Achsorientierungen verwenden dieselbe Vertex- und Planarflächenrechnung.

## STEP-Kompatibilität

Die analytische B-Rep-Geometrie wird für Box-Ergebnisse als `cadBrep` mit `cadBrepFrame` gespeichert. STEP wird über den vorhandenen Exportpfad aus diesem B-Rep erzeugt. STEP-importierte einfache Quader werden weiter über `brepStep` geführt. Nach dem Import wird der zurückgegebene Körper erneut als exakt ein Solid und mit positiver Topologie validiert.

## Performance

Es wurde kein reproduzierbarer historischer Laufzeitwert für die vorherige Dreiecksimplementierung gespeichert. Deshalb werden in dieser Änderung keine erfundenen Leistungszahlen genannt. Der neue Pfad reduziert die Geometriestruktur von zwölf Dreiecksflächen auf sechs planare Begrenzungsflächen. Der Rendering-Mesh wird weiterhin nur zur Darstellung tesselliert; er ersetzt nicht die gespeicherte CAD-Geometrie.

## Bekannte Einschränkungen

Die Operation bleibt auf achsparallele, unveränderte Quader und einfache, unskalierte STEP-B-Reps mit genau sechs planaren Faces beschränkt. Winkel außerhalb +/-45 Grad werden abgelehnt. Bohrungen, Verrundungen, Fasungen, Gruppen und parametrisierte/geänderte Körper bleiben unzulässig.

Wiederholte Rotation wird auf dem aktuellen als `cadBrep` oder `brepStep` gespeicherten Solid ausgeführt. Dafür identifiziert die Implementierung die ausgewählte planare Fläche geometrisch und nutzt OCCT `draft` mit einer Neutralebene auf einer ausgewählten Kantenachse. Das Ergebnis wird erneut auf einen gültigen Einzel-Solid und positives Volumen geprüft. Kann die Fläche nicht eindeutig zugeordnet oder die OCCT-Operation nicht validiert werden, wird die Änderung abgebrochen. Wiederholtes Verschieben und Flächenerweiterung über OCCT `stretchFace` werden ebenfalls auf dem aktuellen B-Rep ausgeführt.
