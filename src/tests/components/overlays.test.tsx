import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, within } from '@testing-library/react';
import { ToastProvider, useToast } from '../../shared/components/Toast';
import { ConfirmProvider, useConfirm, useAlert } from '../../shared/components/ConfirmDialog';

function ToastTrigger() {
  const toast = useToast();
  return <button onClick={() => toast('success', 'Saved!')}>fire</button>;
}

function ConfirmTrigger({ onResult }: { onResult: (v: boolean) => void }) {
  const confirm = useConfirm();
  return (
    <button
      onClick={async () => {
        onResult(await confirm({ title: 'Sure?', message: 'Really do it?' }));
      }}
    >
      ask
    </button>
  );
}

function AlertTrigger() {
  const alert = useAlert();
  return <button onClick={() => void alert({ title: 'Heads up', message: 'FYI' })}>alert</button>;
}

describe('ToastProvider', () => {
  it('shows a toast and dismisses it', async () => {
    render(
      <ToastProvider>
        <ToastTrigger />
      </ToastProvider>
    );
    fireEvent.click(screen.getByText('fire'));
    expect(screen.getByText('Saved!')).toBeInTheDocument();
    fireEvent.click(screen.getByLabelText('Dismiss notification'));
    await vi.waitFor(() => expect(screen.queryByText('Saved!')).not.toBeInTheDocument());
  });
});

describe('ConfirmProvider', () => {
  it('confirm resolves true on confirm and false on cancel', async () => {
    let result: boolean | null = null;
    render(
      <ConfirmProvider>
        <ConfirmTrigger onResult={(v) => (result = v)} />
      </ConfirmProvider>
    );
    fireEvent.click(screen.getByText('ask'));
    expect(await screen.findByText('Sure?')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Confirm' }));
    await vi.waitFor(() => expect(result).toBe(true));

    fireEvent.click(screen.getByText('ask'));
    const dialog = await screen.findByRole('alertdialog');
    // the X close button is also labelled "Cancel" — click the text button
    fireEvent.click(within(dialog).getByText('Cancel'));
    await vi.waitFor(() => expect(result).toBe(false));
  });

  it('Escape resolves confirm as false', async () => {
    let result: boolean | null = null;
    render(
      <ConfirmProvider>
        <ConfirmTrigger onResult={(v) => (result = v)} />
      </ConfirmProvider>
    );
    fireEvent.click(screen.getByText('ask'));
    await screen.findByText('Sure?');
    fireEvent.keyDown(window, { key: 'Escape' });
    await vi.waitFor(() => expect(result).toBe(false));
  });

  it('alert shows an info dialog with OK', async () => {
    render(
      <ConfirmProvider>
        <AlertTrigger />
      </ConfirmProvider>
    );
    fireEvent.click(screen.getByText('alert'));
    expect(await screen.findByText('Heads up')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'OK' }));
    await vi.waitFor(() => expect(screen.queryByText('Heads up')).not.toBeInTheDocument());
  });
});

describe('useToast / useConfirm guards', () => {
  it('hooks throw outside their providers', () => {
    function Bad() {
      useToast();
      return null;
    }
    // suppress expected error boundary noise
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(() => render(<Bad />)).toThrow(/outside provider/);
    spy.mockRestore();
  });
});
