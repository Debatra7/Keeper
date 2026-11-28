import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { ToastProvider } from '../../shared/components/Toast';
import { ConfirmProvider } from '../../shared/components/ConfirmDialog';
import { BookmarkForm } from '../../features/bookmarks/components/BookmarkForm';
import { db } from '../../infrastructure/local-store/db';
import type { Bookmark } from '../../shared/types/domain';

const TABLES = [
  db.collections,
  db.bookmarks,
  db.memberships,
  db.widgets,
  db.widgetData,
  db.lists,
  db.listItems,
  db.themes,
  db.profile,
  db.settings,
  db.userData,
  db.kv,
  db.mutations,
] as const;

// Field order in the form: name, url, description, tags, icon url.
const fieldInputs = () => [...document.querySelectorAll<HTMLInputElement>('input.input-field')];

const renderForm = (props: Parameters<typeof BookmarkForm>[0]) =>
  render(
    <ToastProvider>
      <ConfirmProvider>
        <BookmarkForm {...props} />
      </ConfirmProvider>
    </ToastProvider>
  );

beforeEach(async () => {
  await Promise.all(TABLES.map((t) => t.clear()));
});

describe('BookmarkForm', () => {
  it('creates a bookmark on valid submit', async () => {
    const onClose = vi.fn();
    renderForm({ open: true, onClose });

    const [name, url] = fieldInputs();
    fireEvent.change(name, { target: { value: 'Example' } });
    fireEvent.change(url, { target: { value: 'https://example.com' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() => expect(onClose).toHaveBeenCalled());
    const rows = await db.bookmarks.toArray();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ name: 'Example', url: 'https://example.com' });
  });

  it('parses comma-separated tags and drops empties', async () => {
    renderForm({ open: true, onClose: () => {} });
    const [name, url, , tags] = fieldInputs();
    fireEvent.change(name, { target: { value: 'Tagged' } });
    fireEvent.change(url, { target: { value: 'https://tagged.com' } });
    fireEvent.change(tags, { target: { value: 'work, reading ,, fun' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(async () => {
      const rows = await db.bookmarks.toArray();
      expect(rows[0]?.tags).toEqual(['work', 'reading', 'fun']);
    });
  });

  it('shows an error toast for invalid URLs and saves nothing', async () => {
    const onClose = vi.fn();
    renderForm({ open: true, onClose });
    const [name, url] = fieldInputs();
    fireEvent.change(name, { target: { value: 'Bad' } });
    fireEvent.change(url, { target: { value: 'ftp://not-http.com' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/http/i);
    expect(onClose).not.toHaveBeenCalled();
    expect(await db.bookmarks.count()).toBe(0);
  });

  it('edit mode prefills fields and deletes after confirmation', async () => {
    const existing: Bookmark = {
      id: 'bm-1',
      name: 'Existing',
      url: 'https://existing.com',
      description: 'keep me',
      tags: ['old'],
      metadata: {},
      createdAt: '',
      updatedAt: '',
    };
    await db.bookmarks.put(existing);
    const onClose = vi.fn();
    renderForm({ open: true, onClose, bookmark: existing });
    expect(screen.getByText('Edit bookmark')).toBeInTheDocument();
    expect(fieldInputs()[0].value).toBe('Existing');

    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
    const dialog = await screen.findByRole('alertdialog');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Delete' }));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect((await db.bookmarks.get('bm-1'))?.deletedAt).toBeTruthy();
  });
});
