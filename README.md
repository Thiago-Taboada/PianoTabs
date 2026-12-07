# PianoTabs

Convierte las páginas SVG que exporta MuseScore (`score_0.svg`, `score_1.svg`…) en **PDF**, **MusicXML** y **MIDI**, todo en el navegador.

- **PDF**: copia vectorial exacta de las páginas.
- **MusicXML / MIDI**: se reconstruyen leyendo el dibujo. MuseScore etiqueta cada trazo (`Note`, `Stem`, `Beam`, `Clef`…), así que la música se recupera por geometría, sin OCR.

## Uso

```
npm install
npm run dev        # http://localhost:5173  (arrastra los SVG de una partitura)
npm test           # pruebas con las partituras de Tabs/
npm run convert -- "Tabs/John Lennon - Imagine"   # línea de comandos → out/*.musicxml, out/*.mid
```

En desarrollo, `http://localhost:5173/?demo=Tabs/<carpeta>` carga una carpeta de `Tabs/` directamente.

## Cómo funciona (`src/core`)

| Archivo | Qué hace |
|---|---|
| `svgPath.ts` | Lee los `d` de los paths: cajas, contornos y líneas de barrido (regla *nonzero*). |
| `extract.ts` | Separa cada página en glifos etiquetados por clase. |
| `layout.ts` | Pentagramas (grupos de 5 líneas), sistemas y barras de compás. |
| `glyphs.ts` | Reconoce glifos midiendo en espacios de pentagrama: cabezas, silencios, corchetes, alteraciones, claves, cifras. |
| `build.ts` | Une todo: plicas → acordes, barras/corchetes → duración, alturas por clave + armadura + alteraciones, ligaduras, tresillos, voces, compás. |
| `musicxml.ts`, `midi.ts`, `pdf.ts` | Exportadores. |

Herramientas de depuración: `scripts/gallery.ts` (galería de glifos), `scripts/classify-report.ts`, `scripts/crop.ts` (recorta compases del original junto a lo leído).

## Limitaciones conocidas

- Las repeticiones y casillas se marcan en el MusicXML, pero el MIDI no las expande.
- No se leen el tempo, la dinámica, los cifrados de acordes ni el texto. El tempo del MIDI se elige en la interfaz.
- Los tresillos se tratan como 3:2 (o 6:4 si la cifra tiene un hueco).
- Las 8va/8vb se suponen arriba = +1 octava y abajo = −1.
- Lo que el original oculta (silencios invisibles) se rellena con silencios invisibles.
