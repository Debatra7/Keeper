import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { StarterWorkspaceEditor } from '../../features/admin/components/StarterWorkspaceEditor';
import type { StarterCategory } from '../../features/admin/starterWorkspace';

const categories: StarterCategory[] = [
  {
    name: 'First',
    color: '#123456',
    sites: [{ name: 'Alpha', url: 'https://alpha.example' }],
  },
  {
    name: 'Second',
    color: null,
    sites: [{ name: 'Beta', url: 'https://beta.example' }],
  },
];

describe('StarterWorkspaceEditor', () => {
  it('keeps categories collapsed by default and expands them to show websites', () => {
    render(<StarterWorkspaceEditor categories={categories} onChange={vi.fn()} />);

    expect(screen.getAllByLabelText('Drag to reorder category')).toHaveLength(2);
    expect(screen.queryByLabelText('Website name')).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Move First up')).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Move Alpha up')).not.toBeInTheDocument();

    fireEvent.click(screen.getByLabelText('Expand First'));

    expect(screen.getByLabelText('Website name')).toHaveValue('Alpha');
    expect(screen.getByLabelText('Website URL')).toHaveValue('https://alpha.example');
    expect(screen.getByLabelText('Drag to reorder website')).toBeInTheDocument();
    expect(screen.queryByLabelText('Move Alpha up')).not.toBeInTheDocument();
  });
});
