import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, act, fireEvent } from '@testing-library/react';
import {
  useKeyboardShortcuts,
  saveShortcutBindings,
  DEFAULT_SHORTCUTS,
  type ShortcutAction,
} from '../../shared/hooks/useKeyboardShortcuts';
import { useFormatters, setRegionPrefs } from '../../shared/utilities/region';

describe('useKeyboardShortcuts hook', () => {
  beforeEach(() => {
    localStorage.clear();
    saveShortcutBindings(DEFAULT_SHORTCUTS);
  });

  function setup(opts?: { allowWhileTyping?: (a: ShortcutAction) => boolean }) {
    const onShortcut = vi.fn();
    renderHook(() => useKeyboardShortcuts({ onShortcut, ...opts }));
    return onShortcut;
  }

  it('fires the bound action on matching keydown', () => {
    const onShortcut = setup();
    fireEvent.keyDown(window, { key: 'k', ctrlKey: true });
    expect(onShortcut).toHaveBeenCalledWith({ action: 'search' });
  });

  it('ignores unbound keys and bare keys without modifiers', () => {
    const onShortcut = setup();
    fireEvent.keyDown(window, { key: 'x', ctrlKey: true });
    fireEvent.keyDown(window, { key: 'k' });
    expect(onShortcut).not.toHaveBeenCalled();
  });

  it('search fires even while typing; other shortcuts are suppressed', () => {
    const onShortcut = setup();
    const input = document.createElement('input');
    document.body.appendChild(input);
    fireEvent.keyDown(input, { key: 'k', ctrlKey: true });
    expect(onShortcut).toHaveBeenCalledWith({ action: 'search' });
    onShortcut.mockClear();
    fireEvent.keyDown(input, { key: ',', ctrlKey: true });
    expect(onShortcut).not.toHaveBeenCalled();
    input.remove();
  });

  it('allowWhileTyping permits specific actions while typing', () => {
    const onShortcut = setup({ allowWhileTyping: (a) => a === 'settings' });
    const input = document.createElement('input');
    document.body.appendChild(input);
    fireEvent.keyDown(input, { key: ',', ctrlKey: true });
    expect(onShortcut).toHaveBeenCalledWith({ action: 'settings' });
    input.remove();
  });

  it('does nothing while shortcut recording is active', () => {
    (window as Window & { __keeperShortcutRecording?: boolean }).__keeperShortcutRecording = true;
    const onShortcut = setup();
    fireEvent.keyDown(window, { key: 'k', ctrlKey: true });
    expect(onShortcut).not.toHaveBeenCalled();
    (window as Window & { __keeperShortcutRecording?: boolean }).__keeperShortcutRecording = false;
  });
});

describe('useFormatters hook', () => {
  it('follows region pref updates', () => {
    setRegionPrefs({ locale: 'en-US', timeZone: 'UTC', timeFormat: '24', dateStyle: null });
    const { result } = renderHook(() => useFormatters());
    const out = result.current.time(new Date('2026-01-01T15:04:00Z'));
    expect(out).toContain('15:04');
    act(() => {
      setRegionPrefs({ locale: 'en-US', timeZone: 'UTC', timeFormat: '12', dateStyle: null });
    });
    expect(result.current.time(new Date('2026-01-01T15:04:00Z'))).toMatch(/3:04/);
    setRegionPrefs({ locale: null, timeZone: null, timeFormat: null, dateStyle: null });
  });
});
