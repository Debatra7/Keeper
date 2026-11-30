import { CSS } from '@dnd-kit/utilities';
import { useSortable } from '@dnd-kit/sortable';
import type { Category } from '../../../shared/types/ui';

export function CategoryTab({
  category,
  active,
  accent,
  onSelect,
}: {
  category: Category;
  active: boolean;
  accent: string;
  onSelect: () => void;
}) {
  const { attributes, listeners, setNodeRef, transform, transition, isOver, isDragging } =
    useSortable({
      id: `category-tab:${category.id}`,
      data: { type: 'category', categoryId: category.id },
      transition: { duration: 240, easing: 'cubic-bezier(0.2, 0.8, 0.2, 1)' },
    });

  return (
    <button
      ref={setNodeRef}
      style={
        {
          transform: CSS.Transform.toString(transform),
          transition,
          opacity: isDragging ? 0.35 : undefined,
          touchAction: 'none',
          '--category-tab-color': category.color || accent,
          '--category-name-font': category.nameFont
            ? `'${category.nameFont}', sans-serif`
            : category.font
              ? `'${category.font}', sans-serif`
              : 'var(--ui-font)',
          '--category-title-size': `${category.titleFontSize ?? 16}px`,
        } as React.CSSProperties
      }
      {...attributes}
      {...listeners}
      className={`category-tab ${active ? 'selected' : ''} ${isOver ? 'drop-target' : ''}`}
      data-context-menu="category"
      data-category-id={category.id}
      aria-pressed={active}
      title={category.name}
      onClick={onSelect}
    >
      <span className="tab-name">{category.name}</span>
    </button>
  );
}
