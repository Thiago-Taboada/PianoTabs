import { useEffect, useRef, useState } from 'react';
import { OpenSheetMusicDisplay } from 'opensheetmusicdisplay';

/** Renders MusicXML with OpenSheetMusicDisplay. */
export function ScorePreview({ xml }: { xml: string }) {
  const host = useRef<HTMLDivElement>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!host.current) return;
    const el = host.current;
    el.innerHTML = '';
    setError(null);
    const osmd = new OpenSheetMusicDisplay(el, {
      backend: 'svg',
      autoResize: true,
      drawTitle: true,
      drawPartNames: false,
      newSystemFromXML: true,
      newPageFromXML: false,
    });
    let cancelled = false;
    osmd
      .load(xml)
      .then(() => {
        if (!cancelled) osmd.render();
      })
      .catch((e: unknown) => setError(String(e)));
    return () => {
      cancelled = true;
      el.innerHTML = '';
    };
  }, [xml]);

  return (
    <div>
      {error && <p className="error">No se pudo dibujar la vista previa: {error}</p>}
      <div ref={host} className="osmd" />
    </div>
  );
}
