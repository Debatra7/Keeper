import { describe, it, expect, beforeEach } from 'vitest';
import {
  DEFAULT_SHORTCUTS,
  findShortcutAction,
  readShortcutBindings,
  saveShortcutBindings,
  type ShortcutBinding,
} from '../../shared/hooks/useKeyboardShortcuts';

const ev = (key: string, ctrl: boolean, shift = false, alt = false) => ({
  key,
  ctrl,
  shift,
  alt,
});

describe('readShortcutBindings', () => {
  beforeEach(() => localStorage.clear());

  it('returns defaults when nothing is stored', () => {
    expect(readShortcutBindings()).toEqual(DEFAULT_SHORTCUTS);
  });

  it('falls back to defaults on corrupt JSON', () => {
    localStorage.setItem('keeper-shortcuts', '{not json');
    expect(readShortcutBindings()).toEqual(DEFAULT_SHORTCUTS);
  });

  it('ignores malformed bindings per action', () => {
    localStorage.setItem(
      'keeper-shortcuts',
      JSON.stringify({ search: { key: 'k' }, dashboard: 'bogus' })
    );
    const b = readShortcutBindings();
    expect(b.search).toEqual(DEFAULT_SHORTCUTS.search);
    expect(b.dashboard).toEqual(DEFAULT_SHORTCUTS.dashboard);
  });

  it('lowercases binding keys', () => {
    saveShortcutBindings({
      ...DEFAULT_SHORTCUTS,
      search: { key: 'S', ctrl: true, shift: false, alt: true },
    });
    expect(readShortcutBindings().search?.key).toBe('s');
  });
});

describe('findShortcutAction', () => {
  const bindings = DEFAULT_SHORTCUTS;

  it('matches default bindings case-insensitively', () => {
    expect(findShortcutAction(bindings, ev('k', true))).toBe('search');
    expect(findShortcutAction(bindings, ev('K', true))).toBe('search');
    expect(findShortcutAction(bindings, ev('h', true, true))).toBe('dashboard');
    expect(findShortcutAction(bindings, ev('a', true, true))).toBe('add-site');
    expect(findShortcutAction(bindings, ev(',', true))).toBe('settings');
    expect(findShortcutAction(bindings, ev('/', true))).toBe('help');
  });

  it('requires exact modifier match', () => {
    expect(findShortcutAction(bindings, ev('k', true, true))).toBeNull();
    expect(findShortcutAction(bindings, ev('k', false))).toBeNull();
    expect(findShortcutAction(bindings, ev('k', true, false, true))).toBeNull();
    expect(findShortcutAction(bindings, ev('x', true))).toBeNull();
  });

  it('custom bindings take precedence and unbind defaults', () => {
    const custom = {
      ...DEFAULT_SHORTCUTS,
      search: { key: 's', ctrl: true, shift: false, alt: true } as ShortcutBinding,
    };
    expect(findShortcutAction(custom, ev('s', true, false, true))).toBe('search');
    expect(findShortcutAction(custom, ev('k', true))).toBeNull();
  });
});
