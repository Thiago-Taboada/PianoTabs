import { useRef, useState } from 'react';
import type { PageInfo } from './core/pageInfo';

export interface PageItem {
  id: string;
  name: string;
  svg: string;
  url: string;
  info: PageInfo;
  selected: boolean;
}

interface Props {
  pages: PageItem[];
  onReorder: (from: number, to: number) => void;
  onRemove: (id: string) => void;
  onToggle: (id: string) => void;
  onOnly: (id: string) => void;
  onAddFiles: (files: File[]) => void;
}

/** Page cards: drag to reorder, tick to choose what gets exported, drop files to add pages. */
export function PageList({ pages, onReorder, onRemove, onToggle, onOnly, onAddFiles }: Props) {
  const [dragFrom, setDragFrom] = useState<number | null>(null);
  const [dropAt, setDropAt] = useState<number | null>(null);
  const [fileOver, setFileOver] = useState(false);
  const addInput = useRef<HTMLInputElement>(null);

  const isFileDrag = (e: React.DragEvent) => [...e.dataTransfer.types].includes('Files');

  const finish = () => {
    if (dragFrom !== null && dropAt !== null) {
      const to = dropAt > dragFrom ? dropAt - 1 : dropAt;
      if (to !== dragFrom) onReorder(dragFrom, to);
    }
    setDragFrom(null);
    setDropAt(null);
  };

  return (
    <div
      className={`pages ${fileOver ? 'file-over' : ''}`}
      onDragOver={(e) => {
        if (isFileDrag(e)) {
          e.preventDefault();
          setFileOver(true);
        }
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node)) setFileOver(false);
      }}
      onDrop={(e) => {
        if (e.dataTransfer.files.length) {
          e.preventDefault();
          setFileOver(false);
          onAddFiles([...e.dataTransfer.files]);
        }
      }}
    >
      {pages.map((p, i) => (
        <div
          key={p.id}
          className={`page-card ${p.selected ? 'selected' : ''} ${dragFrom === i ? 'dragging' : ''} ${dropAt === i ? 'drop-before' : ''} ${
            dropAt === pages.length && i === pages.length - 1 ? 'drop-after' : ''
          }`}
          draggable
          onDragStart={(e) => {
            setDragFrom(i);
            e.dataTransfer.effectAllowed = 'move';
            e.dataTransfer.setData('text/plain', p.id);
          }}
          onDragOver={(e) => {
            if (dragFrom === null) return;
            e.preventDefault();
            const r = e.currentTarget.getBoundingClientRect();
            setDropAt(e.clientX < r.left + r.width / 2 ? i : i + 1);
          }}
          onDrop={(e) => {
            if (dragFrom === null) return;
            e.preventDefault();
            e.stopPropagation();
            finish();
          }}
          onDragEnd={() => {
            setDragFrom(null);
            setDropAt(null);
          }}
          title="Arrastra para cambiar el orden"
        >
          <div className="thumb">
            <img src={p.url} alt={`Página ${i + 1}`} draggable={false} />
            <span className="num">{i + 1}</span>
          </div>
          <div className="page-meta">
            <label className="check">
              <input type="checkbox" checked={p.selected} onChange={() => onToggle(p.id)} />
              <span className="fname" title={p.name}>
                {p.name}
              </span>
            </label>
            <div className="page-actions">
              <button className="icon" disabled={i === 0} onClick={() => onReorder(i, i - 1)} aria-label="Mover a la izquierda" title="Mover antes">
                ←
              </button>
              <button className="icon" disabled={i === pages.length - 1} onClick={() => onReorder(i, i + 1)} aria-label="Mover a la derecha" title="Mover después">
                →
              </button>
              <button className="icon text" onClick={() => onOnly(p.id)} title="Seleccionar solo esta página para exportar">
                solo esta
              </button>
              <button className="icon danger" onClick={() => onRemove(p.id)} aria-label="Quitar página" title="Quitar página">
                ✕
              </button>
            </div>
          </div>
        </div>
      ))}
      <button className="add-card" onClick={() => addInput.current?.click()}>
        <span className="plus">+</span>
        Añadir página
        <small>o suelta aquí más SVG</small>
      </button>
      <input
        ref={addInput}
        type="file"
        accept=".svg,image/svg+xml"
        multiple
        hidden
        onChange={(e) => {
          if (e.target.files) onAddFiles([...e.target.files]);
          e.target.value = '';
        }}
      />
    </div>
  );
}
