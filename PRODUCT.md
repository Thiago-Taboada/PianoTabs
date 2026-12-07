# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

Uso personal: el autor del proyecto, que estudia piano. Tiene las páginas de una partitura de MuseScore como archivos SVG (`score_0.svg`, `score_1.svg`…) y quiere llevarlas a otros formatos para practicar. La web será pública, así que otras personas con el mismo problema pueden usarla, pero el diseño responde primero a ese uso personal.

## Product Purpose

Convertir las páginas SVG que exporta MuseScore en archivos útiles:

- **PDF** para imprimir o leer en una tablet.
- **MusicXML** para abrir y corregir la partitura en MuseScore u otro editor.
- **MIDI** para escucharla o practicar en otras plataformas (apps de práctica, DAW).

Además se puede escuchar directamente en la página con sonido de piano. El éxito es poder pasar de "tengo los SVG" a "estoy practicando la pieza" en pocos minutos, con un resultado fiel a la partitura original.

## Positioning

No usa OCR ni reconocimiento de imagen: lee la geometría etiquetada que MuseScore deja en cada trazo del SVG (`Note`, `Stem`, `Beam`, `Clef`…). Todo ocurre en el navegador; los archivos nunca salen del ordenador del usuario.

## Operating Context

- Entrada: los SVG de una partitura se eligen o se arrastran a la página. El nombre de carpeta `Autor - Título` rellena el título y el autor.
- Las páginas se pueden reordenar, quitar y añadir. Una página nueva solo entra si es compatible con la partitura abierta (misma escala y proporción, mismos pentagramas por sistema y misma fuente musical; sin duplicados).
- Se exporta una página, una selección o todas. La vista previa y el reproductor siguen la selección.
- Comparación lado a lado del original con la reconstrucción (OSMD), para revisar la lectura.
- Barra de reproducción con play/pausa, stop, posición, tempo y marca del compás actual sobre el original.

## Capabilities and Constraints

- Stack existente: React + TypeScript + Vite, sin backend. Exportadores propios para MusicXML y MIDI; PDF con jsPDF y svg2pdf.js; vista previa con OpenSheetMusicDisplay; piano con smplr y un sintetizador de respaldo sin conexión.
- Solo piano, uno o varios pentagramas por sistema.
- Limitaciones conocidas: las repeticiones no se expanden en el MIDI ni al reproducir; no se leen el tempo, la dinámica, los cifrados ni el texto; los tresillos se suponen 3:2 (o 6:4).
- La interfaz está en español. **Decidido: la web será pública y multilingüe** (al menos español e inglés); falta la traducción y el mecanismo de idioma.
- Sin decidir: dónde se publica (p. ej. GitHub Pages).

## Brand Commitments

Nombre: **PianoTabs**. Sin logo ni identidad visual fijada.

## Evidence on Hand

- Partituras de ejemplo en `Tabs/`: Frank Sinatra – Fly me to the moon (4 páginas), Green Day – 21 Guns (4), John Lennon – Imagine (2). Se usan en los tests y en el modo `?demo=Tabs/<carpeta>`.
- No hay usuarios, testimonios ni métricas: no inventarlos.

## Product Principles

1. **Fidelidad antes que adorno.** Lo exportado debe coincidir con la partitura; cuando la lectura duda, se avisa en lugar de ocultarlo.
2. **Todo en local.** Ningún archivo del usuario sale del navegador.
3. **De los SVG a practicar, rápido.** Cada paso extra entre abrir y escuchar o exportar debe ganarse su lugar.
4. **Se puede comprobar.** El original y la reconstrucción siempre se pueden comparar.
