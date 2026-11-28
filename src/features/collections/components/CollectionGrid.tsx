import { useRef } from 'react';
import { useDroppable } from '@dnd-kit/core';
import { SortableContext, rectSortingStrategy } from '@dnd-kit/sortable';
import { Plus } from 'lucide-react';
import type { Collection, Site } from '../../../shared/components/types';
import { useGsapEnter } from '../../../shared/hooks/useGsap';
import { SortableSiteCard, SiteDragPreview } from './SiteCard';

export { SiteDragPreview };

export function CollectionGrid({
  collection,
  onMenu,
  onAdd,
}: {
  collection: Collection;
  onMenu: (site: Site, rect: DOMRect) => void;
  onAdd: () => void;
}) {
  const { setNodeRef, isOver } = useDroppable({
    id: `collection-grid:${collection.id}`,
    data: { collectionId: collection.id },
  });
  const gridRef = useRef<HTMLDivElement | null>(null);
  useGsapEnter(gridRef, [collection.id], {
    selector: '.site-card, .add-site-card',
    y: 12,
    duration: 0.28,
    stagger: 0.025,
  });
  return (
    <div
      ref={(node) => {
        setNodeRef(node);
        gridRef.current = node;
      }}
      className={`sites-grid relative grid flex-1 content-start justify-start grid-cols-[repeat(auto-fill,minmax(115px,125px))] gap-[14px] pt-[14px] max-[760px]:grid-cols-[repeat(auto-fill,minmax(105px,115px))] max-[760px]:gap-3 max-[430px]:grid-cols-[repeat(auto-fill,minmax(100px,108px))] max-[430px]:gap-[10px] ${isOver ? 'drop-target' : ''}`}
    >
      <SortableContext
        items={collection.sites.map((site) => site.id)}
        strategy={rectSortingStrategy}
      >
        {collection.sites.map((site, index) => (
          <SortableSiteCard
            key={site.id}
            site={site}
            collectionId={collection.id}
            index={index}
            onMenu={onMenu}
          />
        ))}
      </SortableContext>
      <button
        className="add-site-card aspect-square h-full w-full flex-col items-center justify-center gap-2 rounded-[10px] p-[9px] text-center max-[760px]:p-[8px]"
        data-context-menu="add-site"
        data-collection-id={collection.id}
        onClick={onAdd}
      >
        <span className="add-circle mb-0 grid h-[40px] w-[40px] flex-none place-items-center rounded-[8px]">
          <Plus size={32} />
        </span>
        <strong className="mt-0 text-center">Add a website</strong>
      </button>
    </div>
  );
}
