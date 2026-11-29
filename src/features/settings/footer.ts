// Contract between SettingsPanel and the editable sub-panels (widget config,
// collection style): a panel reports unsaved-change state upward and the
// settings footer renders the shared Save/Cancel buttons while dirty.
export interface SettingsFooterAction {
  /** Footer buttons are only shown while the panel has unsaved edits. */
  dirty: boolean;
  saving?: boolean;
  onSave: () => void;
  /** Discard handler — renders a Cancel button beside Save. */
  onCancel?: () => void;
}
