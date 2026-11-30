import { useEffect, useRef } from 'react';
import { useDroppable } from '@dnd-kit/core';
import { ChevronLeft, ChevronRight, LockKeyhole, Plus } from 'lucide-react';
import { SortableContext, horizontalListSortingStrategy } from '@dnd-kit/sortable';
import type { Category } from '../types/ui';
import { CategoryTab } from '../../features/categories/components/CategoryTab';
import { SyncStatusBadge } from './SyncStatusBadge';
import { useGsapEnter } from '../hooks/useGsap';

interface TopbarProps {
  categories: Category[];
  categoriesPerPage: number;
  categoryPage: number;
  categoryPageCount: number;
  showAddCategory: boolean;
  activeCategoryId: string | null;
  accentColor: string;
  isAuthenticated: boolean;
  syncState?: {
    status: 'local' | 'syncing' | 'synced' | 'offline' | 'paused' | 'error';
    cloudBackupEnabled: boolean;
    automatedSyncEnabled: boolean;
    pendingCount: number;
    isOnline: boolean;
    lastSyncedAt: string | null;
    deviceId: string;
  };
  onPageChange: (newPage: number) => void;
  onSelectCategory: (id: string | null) => void;
  onAddCategory: () => void;
  onOpenDataSettings: () => void;
  onRequireAuth: () => void;
  onManualSync?: () => void;
  onToggleCloudBackup?: (enabled: boolean) => void;
  onToggleAutomatedSync?: (enabled: boolean) => void;
}

// While a drag hovers an arrow, flip pages immediately, then keep advancing
// every 500 ms until the pointer leaves the arrow or the edge is reached.
function useArrowPageFlip(
  isOver: boolean,
  dir: -1 | 1,
  page: number,
  pageCount: number,
  onPageChange: (p: number) => void
) {
  const latest = useRef({ page, pageCount, onPageChange });
  useEffect(() => {
    latest.current = { page, pageCount, onPageChange };
  });
  useEffect(() => {
    if (!isOver) return;
    const step = () => {
      const s = latest.current;
      s.onPageChange(Math.min(s.pageCount - 1, Math.max(0, s.page + dir)));
    };
    step();
    const timer = window.setInterval(step, 500);
    return () => window.clearInterval(timer);
  }, [isOver, dir]);
}

export function Topbar({
  categories,
  categoriesPerPage,
  categoryPage,
  categoryPageCount,
  showAddCategory,
  activeCategoryId,
  accentColor,
  isAuthenticated,
  syncState,
  onPageChange,
  onSelectCategory,
  onAddCategory,
  onOpenDataSettings,
  onRequireAuth,
  onManualSync,
  onToggleCloudBackup,
  onToggleAutomatedSync,
}: TopbarProps) {
  // Page arrows double as drop targets: dropping a tab on one moves it to the
  // nearest slot of the adjacent page. They stay droppable even when the
  // button itself is disabled — hovering flips the view onto the edge page,
  // and the arrow must still accept the drop there.
  const prevPageDrop = useDroppable({ id: 'category-page-prev' });
  const nextPageDrop = useDroppable({ id: 'category-page-next' });
  useArrowPageFlip(prevPageDrop.isOver, -1, categoryPage, categoryPageCount, onPageChange);
  useArrowPageFlip(nextPageDrop.isOver, 1, categoryPage, categoryPageCount, onPageChange);

  const boxAnimRef = useRef<HTMLDivElement | null>(null);
  useGsapEnter(boxAnimRef, [categoryPage], { y: 5, duration: 0.2 });

  const pageStart = categoryPage * categoriesPerPage;
  const pageCategories = categories.slice(pageStart, pageStart + categoriesPerPage);
  const showNewOnPage =
    showAddCategory && categoryPage === Math.floor(categories.length / categoriesPerPage);

  return (
    <header className="topbar dashboard-topbar relative z-[3] flex h-[76px] items-center border-b border-[var(--line)] bg-[rgba(12,13,16,0.62)] px-[5.1%] backdrop-blur-[22px] backdrop-saturate-[130%] max-[760px]:h-[65px] max-[760px]:px-[18px]">
      <div className="categories-strip">
        <button
          ref={prevPageDrop.setNodeRef}
          className={`category-scroll-button ${categoryPageCount > 1 ? 'shown' : ''} ${prevPageDrop.isOver ? 'drop-target' : ''}`}
          aria-label="Previous categories page"
          title="Previous categories page"
          disabled={categoryPage === 0}
          onClick={() => onPageChange(Math.max(0, categoryPage - 1))}
        >
          <ChevronLeft size={17} />
        </button>
        <div ref={boxAnimRef} className="category-box">
          <nav className="categories-nav" aria-label="Categories">
            <SortableContext
              items={pageCategories.map((c) => `category-tab:${c.id}`)}
              strategy={horizontalListSortingStrategy}
            >
              {pageCategories.map((c) => (
                <CategoryTab
                  key={c.id}
                  category={c}
                  active={activeCategoryId === c.id}
                  accent={accentColor}
                  onSelect={() => onSelectCategory(activeCategoryId === c.id ? null : c.id)}
                />
              ))}
            </SortableContext>
            {showNewOnPage && (
              <button
                className="category-tab add-category-tab"
                data-context-menu="add-category"
                aria-label="New category"
                title="New category"
                onClick={onAddCategory}
              >
                <Plus size={15} />
                <span className="tab-name">New</span>
              </button>
            )}
          </nav>
        </div>
        <button
          ref={nextPageDrop.setNodeRef}
          className={`category-scroll-button ${categoryPageCount > 1 ? 'shown' : ''} ${nextPageDrop.isOver ? 'drop-target' : ''}`}
          aria-label="Next categories page"
          title="Next categories page"
          disabled={categoryPage >= categoryPageCount - 1}
          onClick={() => onPageChange(Math.min(categoryPageCount - 1, categoryPage + 1))}
        >
          <ChevronRight size={17} />
        </button>
      </div>
      <div className="topbar-sync-action">
        {isAuthenticated ? (
          <SyncStatusBadge
            onOpenSettings={onOpenDataSettings}
            onManualSync={onManualSync}
            onToggleCloudBackup={onToggleCloudBackup}
            onToggleAutomatedSync={onToggleAutomatedSync}
            syncState={
              syncState || {
                status: 'local',
                cloudBackupEnabled: false,
                automatedSyncEnabled: false,
                pendingCount: 0,
                isOnline: true,
                lastSyncedAt: null,
                deviceId: '',
              }
            }
          />
        ) : (
          <div className="sync-badge-container">
            <button
              type="button"
              className="sync-status-badge sync-nav-trigger paused"
              data-context-menu="sync"
              aria-label="Sign in to use cloud backup and sync"
              title="Sign in to use cloud backup and sync"
              onClick={onRequireAuth}
            >
              <LockKeyhole size={15} />
            </button>
          </div>
        )}
      </div>
    </header>
  );
}
