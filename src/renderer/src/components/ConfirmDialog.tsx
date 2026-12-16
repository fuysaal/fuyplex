import Dialog from './Dialog'

interface Props {
  active: boolean
  message: string
  confirmLabel: string
  onConfirm(): void
  onCancel(): void
}

export default function ConfirmDialog({
  active,
  message,
  confirmLabel,
  onConfirm,
  onCancel
}: Props): React.JSX.Element {
  return (
    <Dialog active={active} label={message} onEscape={onCancel}>
      <p className="dialog-text">{message}</p>
      <div className="dialog-actions">
        <button data-autofocus onClick={onCancel}>
          Cancel
        </button>
        <button className="danger" onClick={onConfirm}>
          {confirmLabel}
        </button>
      </div>
    </Dialog>
  )
}
