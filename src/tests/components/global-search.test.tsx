import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { useState } from 'react';
import { GlobalSearch } from '../../shared/components/GlobalSearch';
import type { Site } from '../../shared/components/types';

const sites: (Site & { collection: string })[] = [
  { id: '1', name: 'GitHub', url: 'https://github.com', collection: 'Dev' },
  { id: '2', name: 'MDN Docs', url: 'https://developer.mozilla.org', collection: 'Docs' },
  { id: '3', name: 'GitLab', url: 'https://gitlab.com', collection: 'Dev' },
];

function Harness({ variant = 'home' as 'home' | 'palette' }) {
  const [value, setValue] = useState('');
  const [open, setOpen] = useState(false);
  const [focusRequest] = useState(0);
  return (
    <GlobalSearch
      value={value}
      setValue={setValue}
      sites={sites}
      open={open}
      setOpen={setOpen}
      focusRequest={focusRequest}
      variant={variant}
    />
  );
}

describe('GlobalSearch', () => {
  let openSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    openSpy = vi.spyOn(window, 'open').mockImplementation(() => null);
  });

  it('filters sites by name, url, or collection (max 5)', () => {
    render(<Harness />);
    const input = screen.getByRole('combobox');
    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: 'git' } });
    // both github and gitlab match
    expect(screen.getByText('GitHub')).toBeInTheDocument();
    expect(screen.getByText('GitLab')).toBeInTheDocument();
    expect(screen.queryByText('MDN Docs')).not.toBeInTheDocument();
  });

  it('matches on collection name too', () => {
    render(<Harness />);
    const input = screen.getByRole('combobox');
    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: 'docs' } });
    expect(screen.getByText('MDN Docs')).toBeInTheDocument();
  });

  it('Enter opens the top match', () => {
    render(<Harness />);
    const input = screen.getByRole('combobox');
    fireEvent.change(input, { target: { value: 'github' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(openSpy).toHaveBeenCalledWith('https://github.com', '_blank', 'noopener,noreferrer');
  });

  it('Enter with no matches falls back to web search', () => {
    render(<Harness />);
    const input = screen.getByRole('combobox');
    fireEvent.change(input, { target: { value: 'obscure query' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(openSpy).toHaveBeenCalledWith(
      expect.stringContaining('google.com/search?q=obscure%20query'),
      '_blank',
      'noopener,noreferrer'
    );
  });

  it('Escape closes the results', () => {
    render(<Harness />);
    const input = screen.getByRole('combobox');
    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: 'git' } });
    expect(screen.getByRole('listbox')).toBeInTheDocument();
    fireEvent.keyDown(input, { key: 'Escape' });
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
  });
});
