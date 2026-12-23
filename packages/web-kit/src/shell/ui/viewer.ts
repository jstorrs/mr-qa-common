import { openViewer } from '@qa-shell/nifti-viewer';
import type { OutputFile } from '../../core/dcm2niix';
import { h } from './h';

export const viewNiftiButton = (file: OutputFile): HTMLButtonElement | null => {
  if (!file.buf.byteLength) return null;
  return h('button', {
    attrs: { type: 'button', 'aria-label': `View image ${file.name}`, 'aria-haspopup': 'dialog' },
    data: { action: 'view-nifti' },
    on: { click: () => openViewer(new File([file.buf], file.name)) },
  }, 'View image');
};
