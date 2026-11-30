import { useState } from 'react';
import { ChevronDown, Folder, GripVertical, Link2, Plus, Trash2 } from 'lucide-react';
import {
  DndContext,
  KeyboardSensor,
  PointerSensor,
  closestCenter,
  useSensor,
  useSensors,
  type DragEndEvent,
} from '@dnd-kit/core';
import {
  SortableContext,
  arrayMove,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import {
  MAX_STARTER_CATEGORIES,
  MAX_STARTER_SITES_PER_CATEGORY,
  type StarterCategory,
  type StarterSite,
} from '../starterWorkspace';

const iconButton =
  'grid h-8 w-8 shrink-0 place-items-center rounded-lg border border-[var(--line)] bg-white/[0.03] text-[var(--muted)] transition-colors hover:bg-white/[0.07] hover:text-[var(--text)] disabled:cursor-not-allowed disabled:opacity-35';
const dragHandle =
  'flex cursor-grab touch-none select-none items-center justify-center text-[var(--muted)] transition-colors hover:text-[var(--text)] active:cursor-grabbing';

function sortableIndex(id: string, prefix: string): number {
  const index = Number(id.slice(prefix.length));
  return Number.isInteger(index) && index >= 0 ? index : -1;
}

function remapExpandedIndex(index: number, from: number, to: number): number {
  if (index === from) return to;
  if (from < to) return index > from && index <= to ? index - 1 : index;
  if (to < from) return index >= to && index < from ? index + 1 : index;
  return index;
}

function SortableCategory({
  category,
  index,
  expanded,
  accentColor,
  onToggle,
  onRename,
  onDelete,
  onReorderSites,
  onSiteChange,
  onSiteDelete,
  onSiteAdd,
}: {
  category: StarterCategory;
  index: number;
  expanded: boolean;
  accentColor: string;
  onToggle: () => void;
  onRename: (name: string) => void;
  onDelete: () => void;
  onReorderSites: (sites: StarterSite[]) => void;
  onSiteChange: (siteIndex: number, patch: Partial<StarterSite>) => void;
  onSiteDelete: (siteIndex: number) => void;
  onSiteAdd: () => void;
}) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: `category-${index}`,
  });

  return (
    <div
      ref={setNodeRef}
      style={{ transform: CSS.Transform.toString(transform), transition }}
      className={`panel-soft p-4 ${isDragging ? 'opacity-75' : ''}`}
    >
      <div className="flex flex-col gap-3 lg:flex-row lg:items-center">
        <div className="flex min-w-0 flex-1 items-center gap-2.5">
          <div
            {...attributes}
            {...listeners}
            className={`${dragHandle} h-8 w-7 shrink-0 rounded-lg border border-[var(--line)] bg-white/[0.03]`}
            title="Drag to reorder category"
            aria-label="Drag to reorder category"
          >
            <GripVertical size={15} />
          </div>
          <span
            className="h-4 w-4 shrink-0 rounded-full border border-white/20"
            style={{ background: accentColor }}
            title="Auto-assigned from the accent palette"
            aria-label={`Category color ${accentColor}`}
          />
          <input
            className="field settings-input min-w-0 flex-1"
            value={category.name}
            onChange={(e) => onRename(e.target.value)}
            placeholder="New category"
            maxLength={200}
            aria-label="Category name"
          />
        </div>
        <div className="flex items-center gap-1.5 pl-11 lg:pl-0">
          <span className="mr-1 hidden text-[calc(11px_*_var(--font-scale,_1))] text-[var(--muted)] sm:inline">
            Websites ({category.sites.length}/{MAX_STARTER_SITES_PER_CATEGORY})
          </span>
          <button
            type="button"
            className={iconButton}
            onClick={onDelete}
            aria-label={`Delete ${category.name || 'category'}`}
            title="Delete category"
          >
            <Trash2 size={15} />
          </button>
          <button
            type="button"
            className={iconButton}
            onClick={onToggle}
            aria-label={`${expanded ? 'Collapse' : 'Expand'} ${category.name || 'category'}`}
            title={expanded ? 'Collapse websites' : 'Expand websites'}
            aria-expanded={expanded}
          >
            <ChevronDown
              size={15}
              className={`transition-transform ${expanded ? 'rotate-180' : ''}`}
            />
          </button>
        </div>
      </div>

      {expanded && (
        <div className="mt-4 border-t border-[var(--line)] pt-4">
          <CategorySitesEditor
            sites={category.sites}
            onReorder={onReorderSites}
            onSiteChange={onSiteChange}
            onSiteDelete={onSiteDelete}
            onSiteAdd={onSiteAdd}
          />
        </div>
      )}
    </div>
  );
}

function SortableSiteRow({
  site,
  index,
  onChange,
  onDelete,
}: {
  site: StarterSite;
  index: number;
  onChange: (patch: Partial<StarterSite>) => void;
  onDelete: () => void;
}) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: `site-${index}`,
  });

  return (
    <div
      ref={setNodeRef}
      style={{ transform: CSS.Transform.toString(transform), transition }}
      className={`grid gap-2 rounded-lg border border-[var(--line)] bg-[var(--bg)]/50 p-2.5 md:grid-cols-[auto_minmax(0,1fr)_minmax(0,1.2fr)_auto] ${isDragging ? 'opacity-75' : ''}`}
    >
      <div
        {...attributes}
        {...listeners}
        className={`${dragHandle} h-9 w-8 rounded-lg border border-[var(--line)] bg-white/[0.03]`}
        title="Drag to reorder website"
        aria-label="Drag to reorder website"
      >
        <GripVertical size={14} />
      </div>
      <input
        className="field settings-input"
        value={site.name}
        onChange={(e) => onChange({ name: e.target.value })}
        placeholder="New website"
        maxLength={300}
        aria-label="Website name"
      />
      <input
        className="field settings-input"
        value={site.url}
        onChange={(e) => onChange({ url: e.target.value })}
        placeholder="https://example.com"
        maxLength={4096}
        aria-label="Website URL"
      />
      <div className="flex items-center justify-end gap-1.5">
        <button
          type="button"
          className={`${iconButton} hover:border-[var(--danger)]/50 hover:text-[var(--danger)]`}
          onClick={onDelete}
          aria-label={`Delete ${site.name || 'website'}`}
          title="Delete website"
        >
          <Trash2 size={14} />
        </button>
      </div>
    </div>
  );
}

function CategorySitesEditor({
  sites,
  onReorder,
  onSiteChange,
  onSiteDelete,
  onSiteAdd,
}: {
  sites: StarterSite[];
  onReorder: (sites: StarterSite[]) => void;
  onSiteChange: (siteIndex: number, patch: Partial<StarterSite>) => void;
  onSiteDelete: (siteIndex: number) => void;
  onSiteAdd: () => void;
}) {
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 5 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates })
  );

  const handleDragEnd = (event: DragEndEvent) => {
    const { active, over } = event;
    if (!over || active.id === over.id) return;
    const oldIndex = sortableIndex(String(active.id), 'site-');
    const newIndex = sortableIndex(String(over.id), 'site-');
    if (oldIndex < 0 || newIndex < 0) return;
    onReorder(arrayMove(sites, oldIndex, newIndex));
  };

  return (
    <div>
      <div className="mb-3 flex items-center justify-between gap-3">
        <h3 className="flex items-center gap-1.5 text-[calc(11px_*_var(--font-scale,_1))] font-semibold uppercase tracking-wide text-[var(--muted)]">
          <Link2 size={12} /> Websites ({sites.length}/{MAX_STARTER_SITES_PER_CATEGORY})
        </h3>
        <button
          type="button"
          className="btn ghost !min-h-8"
          onClick={onSiteAdd}
          disabled={sites.length >= MAX_STARTER_SITES_PER_CATEGORY}
        >
          <Plus size={13} /> Add website
        </button>
      </div>
      {sites.length === 0 && (
        <p className="rounded-lg border border-dashed border-[var(--line)] p-3 text-[calc(12px_*_var(--font-scale,_1))] text-[var(--muted)]">
          No websites yet. Add one or leave this category empty.
        </p>
      )}
      <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={handleDragEnd}>
        <SortableContext
          items={sites.map((_, siteIndex) => `site-${siteIndex}`)}
          strategy={verticalListSortingStrategy}
        >
          <div className="space-y-2">
            {sites.map((site, siteIndex) => (
              <SortableSiteRow
                key={siteIndex}
                site={site}
                index={siteIndex}
                onChange={(patch) => onSiteChange(siteIndex, patch)}
                onDelete={() => onSiteDelete(siteIndex)}
              />
            ))}
          </div>
        </SortableContext>
      </DndContext>
    </div>
  );
}

// Admin-managed starter categories/sites. Categories stay collapsed until
// expanded; category and website ordering is drag-and-drop only.
export function StarterWorkspaceEditor({
  categories,
  onChange,
  colorPresets,
}: {
  categories: StarterCategory[];
  onChange: (next: StarterCategory[]) => void;
  /** Accent palette used to auto-assign category colors. */
  colorPresets?: string[];
}) {
  const [expandedCategories, setExpandedCategories] = useState<Set<number>>(() => new Set());
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 5 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates })
  );

  // Categories without an explicit color cycle through the site accent
  // palette; the seeded category falls back to the accent color anyway.
  const presetColor = (index: number) =>
    colorPresets?.length ? colorPresets[index % colorPresets.length] : null;
  const categoryColor = (category: StarterCategory, index: number) =>
    category.color ?? presetColor(index) ?? '#a8b5ff';
  const updateCategory = (index: number, patch: Partial<StarterCategory>) => {
    onChange(categories.map((c, i) => (i === index ? { ...c, ...patch } : c)));
  };

  const addCategory = () => {
    if (categories.length >= MAX_STARTER_CATEGORIES) return;
    onChange([...categories, { name: '', color: presetColor(categories.length), sites: [] }]);
  };

  const addSite = (categoryIndex: number) => {
    const category = categories[categoryIndex];
    if (category.sites.length >= MAX_STARTER_SITES_PER_CATEGORY) return;
    updateCategory(categoryIndex, {
      sites: [
        ...category.sites,
        {
          name: '',
          url: '',
        },
      ],
    });
  };

  const toggleCategory = (index: number) => {
    setExpandedCategories((prev) => {
      const next = new Set(prev);
      if (next.has(index)) next.delete(index);
      else next.add(index);
      return next;
    });
  };

  const deleteCategory = (index: number) => {
    onChange(categories.filter((_, i) => i !== index));
    setExpandedCategories((prev) => {
      const next = new Set<number>();
      for (const expandedIndex of prev) {
        if (expandedIndex === index) continue;
        next.add(expandedIndex > index ? expandedIndex - 1 : expandedIndex);
      }
      return next;
    });
  };

  const handleCategoryDragEnd = (event: DragEndEvent) => {
    const { active, over } = event;
    if (!over || active.id === over.id) return;
    const oldIndex = sortableIndex(String(active.id), 'category-');
    const newIndex = sortableIndex(String(over.id), 'category-');
    if (oldIndex < 0 || newIndex < 0) return;
    onChange(arrayMove(categories, oldIndex, newIndex));
    setExpandedCategories((prev) => {
      const next = new Set<number>();
      for (const expandedIndex of prev) {
        next.add(remapExpandedIndex(expandedIndex, oldIndex, newIndex));
      }
      return next;
    });
  };

  return (
    <section className="panel p-5 sm:p-6">
      <div className="mb-5">
        <h2 className="flex items-center gap-2 text-[calc(15px_*_var(--font-scale,_1))] font-semibold">
          <Folder size={16} className="text-[var(--accent)]" />
          Starter workspace
        </h2>
        <p className="mt-1 text-[calc(12px_*_var(--font-scale,_1))] leading-5 text-[var(--muted)]">
          Categories and websites shown to new visitors as a reference. Anonymous workspaces receive
          a local copy; newly registered accounts receive the canonical copy from the server.
          Existing workspaces are not changed. Expand a category to edit its websites; drag the
          handles to reorder categories and websites.
        </p>
      </div>

      <div className="space-y-4">
        <DndContext
          sensors={sensors}
          collisionDetection={closestCenter}
          onDragEnd={handleCategoryDragEnd}
        >
          <SortableContext
            items={categories.map((_, index) => `category-${index}`)}
            strategy={verticalListSortingStrategy}
          >
            {categories.map((category, categoryIndex) => (
              <SortableCategory
                key={categoryIndex}
                category={category}
                index={categoryIndex}
                expanded={expandedCategories.has(categoryIndex)}
                accentColor={categoryColor(category, categoryIndex)}
                onToggle={() => toggleCategory(categoryIndex)}
                onRename={(name) => updateCategory(categoryIndex, { name })}
                onDelete={() => deleteCategory(categoryIndex)}
                onReorderSites={(sites) => updateCategory(categoryIndex, { sites })}
                onSiteChange={(siteIndex, patch) => {
                  const sites = category.sites.map((site, i) =>
                    i === siteIndex ? { ...site, ...patch } : site
                  );
                  updateCategory(categoryIndex, { sites });
                }}
                onSiteDelete={(siteIndex) => {
                  updateCategory(categoryIndex, {
                    sites: category.sites.filter((_, i) => i !== siteIndex),
                  });
                }}
                onSiteAdd={() => addSite(categoryIndex)}
              />
            ))}
          </SortableContext>
        </DndContext>
      </div>

      <div className="mt-5 flex flex-wrap items-center gap-3">
        <button
          type="button"
          className="btn"
          onClick={addCategory}
          disabled={categories.length >= MAX_STARTER_CATEGORIES}
        >
          <Plus size={14} /> Add category ({categories.length}/{MAX_STARTER_CATEGORIES})
        </button>
        {categories.length === 0 && (
          <p className="text-[calc(12px_*_var(--font-scale,_1))] text-[var(--muted)]">
            Starter workspace is disabled — new visitors will start with an empty workspace.
          </p>
        )}
      </div>
    </section>
  );
}
