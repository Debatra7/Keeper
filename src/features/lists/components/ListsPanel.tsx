import { useState, type FormEvent, type MouseEvent } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '../../../infrastructure/local-store/db';
import {
  saveList,
  deleteList,
  saveListItem,
  deleteListItem,
} from '../../../infrastructure/local-store/writes';
import { useToast } from '../../../shared/components/Toast';
import { requestSignIn } from '../../../shared/utilities/authPrompt';
import { canCreate } from '../../entitlements/service';
import { useWorkspace } from '../../workspace/WorkspaceProvider';
import { Plus, Trash2, ExternalLink, Copy, ListChecks } from 'lucide-react';
import {
  contextMenuDivider,
  contextMenuItem,
  useContextMenu,
} from '../../../shared/components/AppContextMenu';
import type { List, ListItem } from '../../../shared/types/domain';

// Lists (spec §6): independently persisted ordered items; items may reference
// canonical bookmarks or standalone website entries.

export function ListsPanel() {
  const { isAnonymous, refreshLimits } = useWorkspace();
  const toast = useToast();
  const contextMenu = useContextMenu();
  const lists = useLiveQuery(() => db.lists.filter((l) => !l.deletedAt).sortBy('name'), []);
  const [selected, setSelected] = useState<string | null>(null);
  const [newList, setNewList] = useState('');
  const [itemTitle, setItemTitle] = useState('');
  const [itemUrl, setItemUrl] = useState('');

  const activeId = selected ?? lists?.[0]?.id ?? null;
  const items = useLiveQuery(
    () =>
      activeId
        ? db.listItems
            .where('listId')
            .equals(activeId)
            .filter((i) => !i.deletedAt)
            .sortBy('sortOrder')
        : [],
    [activeId]
  );

  const addList = async (e: FormEvent) => {
    e.preventDefault();
    if (!newList.trim()) return;
    const check = await canCreate('lists', isAnonymous);
    if (!check.ok) {
      toast('warning', `${check.reason}. Sign in to create more lists.`, {
        label: 'Sign in',
        onClick: requestSignIn,
      });
      return;
    }
    const l = await saveList({ name: newList.trim() });
    setNewList('');
    setSelected(l.id);
    await refreshLimits();
  };

  const addItem = async (e: FormEvent) => {
    e.preventDefault();
    if (!activeId || !itemTitle.trim()) return;
    const url = itemUrl.trim() || null;
    if (url && !/^https?:\/\//i.test(url)) {
      toast('error', 'URL must start with http(s)://');
      return;
    }
    await saveListItem({
      listId: activeId,
      title: itemTitle.trim(),
      url,
      sortOrder: items?.length ?? 0,
    });
    setItemTitle('');
    setItemUrl('');
  };

  const copy = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      toast('success', 'Copied');
    } catch {
      toast('warning', 'Could not copy to clipboard');
    }
  };

  const openListMenu = (event: MouseEvent, list: List) => {
    event.preventDefault();
    event.stopPropagation();
    contextMenu.open({
      x: event.clientX,
      y: event.clientY,
      title: list.name,
      items: [
        contextMenuItem('open', 'Open list', () => setSelected(list.id), {
          icon: ListChecks,
        }),
        contextMenuItem('copy', 'Copy list name', () => void copy(list.name), {
          icon: Copy,
        }),
        contextMenuDivider,
        contextMenuItem('delete', 'Delete list', () => void deleteList(list.id), {
          icon: Trash2,
          danger: true,
        }),
      ],
    });
  };

  const openItemMenu = (event: MouseEvent, item: ListItem) => {
    event.preventDefault();
    event.stopPropagation();
    const items = [
      contextMenuItem('copy-title', 'Copy item title', () => void copy(item.title), {
        icon: Copy,
      }),
    ];
    if (item.url) {
      items.unshift(
        contextMenuItem(
          'open',
          'Open link',
          () => {
            window.open(item.url!, '_blank', 'noopener,noreferrer');
          },
          { icon: ExternalLink }
        ),
        contextMenuItem('copy-url', 'Copy link URL', () => void copy(item.url!), {
          icon: Copy,
        })
      );
    }
    items.push(
      contextMenuDivider,
      contextMenuItem('delete', 'Delete item', () => void deleteListItem(item.id), {
        icon: Trash2,
        danger: true,
      })
    );
    contextMenu.open({ x: event.clientX, y: event.clientY, title: item.title, items });
  };

  return (
    <div className="mx-auto flex max-w-3xl gap-5 p-2">
      <div className="w-56 shrink-0">
        <form onSubmit={addList} className="mb-3 flex gap-1.5">
          <input
            className="input-field !min-h-8 !text-[calc(12px_*_var(--font-scale,_1))]"
            placeholder="New list"
            value={newList}
            onChange={(e) => setNewList(e.target.value)}
            maxLength={200}
          />
          <button className="btn !min-h-8 !px-2.5" type="submit">
            <Plus size={14} />
          </button>
        </form>
        <div className="flex flex-col gap-1">
          {(lists ?? []).map((l) => (
            <div key={l.id} className="group flex items-center">
              <button
                className={`collection-tab flex-1 ${activeId === l.id ? 'selected' : ''}`}
                onClick={() => setSelected(l.id)}
                onContextMenu={(event) => openListMenu(event, l)}
              >
                {l.name}
              </button>
              <button
                className="btn ghost !min-h-7 !px-1.5 text-[var(--danger)] opacity-0 group-hover:opacity-100"
                onClick={() => void deleteList(l.id)}
              >
                <Trash2 size={12} />
              </button>
            </div>
          ))}
        </div>
      </div>

      <div className="min-w-0 flex-1">
        {activeId ? (
          <>
            <form onSubmit={addItem} className="mb-4 grid gap-2 sm:grid-cols-[1fr_1fr_auto]">
              <input
                className="input-field"
                placeholder="Item title"
                value={itemTitle}
                onChange={(e) => setItemTitle(e.target.value)}
                maxLength={300}
                required
              />
              <input
                className="input-field"
                placeholder="https://… (optional)"
                value={itemUrl}
                onChange={(e) => setItemUrl(e.target.value)}
              />
              <button className="btn primary" type="submit">
                <Plus size={14} /> Add
              </button>
            </form>
            <ul className="flex flex-col gap-1.5">
              {(items ?? []).map((i) => (
                <li
                  key={i.id}
                  className="panel flex items-center gap-2 px-3 py-2 text-[calc(13px_*_var(--font-scale,_1))]"
                  onContextMenu={(event) => openItemMenu(event, i)}
                >
                  {i.url ? (
                    <a
                      href={i.url}
                      target="_blank"
                      rel="noreferrer"
                      className="flex min-w-0 flex-1 items-center gap-1.5 hover:underline"
                    >
                      <ExternalLink size={12} className="shrink-0 text-[var(--muted)]" />
                      <span className="truncate">{i.title}</span>
                    </a>
                  ) : (
                    <span className="min-w-0 flex-1 truncate">{i.title}</span>
                  )}
                  <button
                    className="btn ghost !min-h-7 !px-1.5 text-[var(--danger)]"
                    onClick={() => void deleteListItem(i.id)}
                  >
                    <Trash2 size={12} />
                  </button>
                </li>
              ))}
              {(items ?? []).length === 0 && (
                <li className="rounded-xl border border-dashed border-[var(--line)] p-6 text-center text-[calc(12px_*_var(--font-scale,_1))] text-[var(--muted)]">
                  No items yet.
                </li>
              )}
            </ul>
          </>
        ) : (
          <p className="rounded-xl border border-dashed border-[var(--line)] p-8 text-center text-[calc(13px_*_var(--font-scale,_1))] text-[var(--muted)]">
            Create a list to get started.
          </p>
        )}
      </div>
    </div>
  );
}
