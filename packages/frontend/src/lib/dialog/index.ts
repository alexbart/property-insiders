export interface ConfirmDialogOptions {
  title: string;
  message: string;
  confirmText?: string;
  cancelText?: string;
  variant?: 'primary' | 'danger';
}

export async function confirmDialog(options: ConfirmDialogOptions): Promise<boolean> {
  return window.confirm(`${options.title}\n\n${options.message}`);
}
