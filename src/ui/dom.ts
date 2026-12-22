import { toStudioError } from '../core/errors';

export function escapeHtml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function attachLightDismissFallback(dialog: HTMLDialogElement): void {
  if ('closedBy' in HTMLDialogElement.prototype) return;
  dialog.addEventListener('click', (event) => {
    if (event.target !== dialog) return;
    const rect = dialog.getBoundingClientRect();
    const inside =
      rect.top <= event.clientY &&
      event.clientY <= rect.top + rect.height &&
      rect.left <= event.clientX &&
      event.clientX <= rect.left + rect.width;
    if (!inside) dialog.close();
  });
}

export function announceToScreenReader(message: string): void {
  const navDoc = document as Document & { ariaNotify?: (msg: string) => void };
  if (typeof navDoc.ariaNotify === 'function') {
    navDoc.ariaNotify(message);
    return;
  }
  const region = document.getElementById('sr-announcer');
  if (region) {
    region.textContent = '';
    requestAnimationFrame(() => {
      region.textContent = message;
    });
  }
}

export function showToast(
  message: string,
  tone: 'info' | 'success' | 'warn' | 'error' = 'info',
  timeoutMs = 3600,
): void {
  const region = document.getElementById('toast-region');
  if (!region) return;

  // Suppress toast while a modal dialog is open (accessible top-layer guideline)
  if (document.querySelector('dialog[open]')) {
    announceToScreenReader(message);
    return;
  }

  const toast = document.createElement('div');
  toast.className = 'bh-toast';
  toast.dataset.tone = tone;
  toast.setAttribute('popover', 'manual');

  const textSpan = document.createElement('span');
  textSpan.textContent = message;

  const closeBtn = document.createElement('button');
  closeBtn.type = 'button';
  closeBtn.className = 'bh-toast-close';
  closeBtn.setAttribute('aria-label', 'Melding sluiten');
  closeBtn.textContent = '✕';

  toast.append(textSpan, closeBtn);
  region.appendChild(toast);

  const dismiss = () => {
    clearTimeout(timer);
    if (typeof toast.hidePopover === 'function') {
      try {
        toast.hidePopover();
      } catch {
        // ignore
      }
    }
    toast.remove();
  };

  closeBtn.addEventListener('click', dismiss);

  if (typeof toast.showPopover === 'function') {
    try {
      toast.showPopover();
    } catch {
      toast.classList.add(':popover-open');
    }
  } else {
    toast.classList.add(':popover-open');
  }

  announceToScreenReader(message);

  let timer = window.setTimeout(() => {
    if (toast.contains(document.activeElement)) {
      toast.addEventListener('focusout', dismiss, { once: true });
      return;
    }
    dismiss();
  }, timeoutMs);
}

let errorDialogReady = false;

export function initGlobalDialogs(): void {
  if (errorDialogReady) return;
  errorDialogReady = true;

  const errDlg = document.getElementById('studio-error-dialog') as HTMLDialogElement | null;
  if (errDlg) {
    attachLightDismissFallback(errDlg);
    errDlg.querySelectorAll('[data-close-dialog]').forEach((btn) => {
      btn.addEventListener('click', () => errDlg.close());
    });
  }

  const confirmDlg = document.getElementById('studio-confirm-dialog') as HTMLDialogElement | null;
  if (confirmDlg) {
    attachLightDismissFallback(confirmDlg);
  }
}

export function showErrorDialog(error: unknown, context?: string): void {
  const studioErr = toStudioError(error);
  if (studioErr.code === 'CANCELLED') {
    showToast('Bewerking geannuleerd.', 'warn');
    return;
  }

  const dlg = document.getElementById('studio-error-dialog') as HTMLDialogElement | null;
  if (!dlg) {
    showToast(studioErr.message, 'error');
    return;
  }

  const titleEl = document.getElementById('error-dialog-title');
  const msgEl = document.getElementById('error-dialog-msg');
  const detailsWrap = document.getElementById('error-dialog-details-wrap') as HTMLDetailsElement | null;
  const detailsEl = document.getElementById('error-dialog-details');

  if (titleEl) titleEl.textContent = context ? `${context}: ${studioErr.title}` : studioErr.title;
  if (msgEl) msgEl.textContent = studioErr.message;
  if (detailsWrap && detailsEl) {
    if (studioErr.details) {
      detailsEl.textContent = `[${studioErr.code}] ${studioErr.details}`;
      detailsWrap.hidden = false;
      detailsWrap.open = false;
    } else {
      detailsWrap.hidden = true;
    }
  }

  if (!dlg.open) dlg.showModal();
}

export function showConfirmDialog(title: string, message: string, okLabel = 'Verwijderen'): Promise<boolean> {
  const dlg = document.getElementById('studio-confirm-dialog') as HTMLDialogElement | null;
  if (!dlg) return Promise.resolve(window.confirm(message));

  const titleEl = document.getElementById('confirm-dialog-title');
  const msgEl = document.getElementById('confirm-dialog-msg');
  const okBtn = document.getElementById('confirm-dialog-ok') as HTMLButtonElement | null;
  if (titleEl) titleEl.textContent = title;
  if (msgEl) msgEl.textContent = message;
  if (okBtn) okBtn.textContent = okLabel;

  return new Promise((resolve) => {
    let settled = false;
    const finish = (val: boolean) => {
      if (settled) return;
      settled = true;
      cleanup();
      if (dlg.open) dlg.close();
      resolve(val);
    };

    const onOk = () => finish(true);
    const onCancel = () => finish(false);
    const cancelBtns = Array.from(dlg.querySelectorAll('[data-confirm-cancel]'));

    const cleanup = () => {
      okBtn?.removeEventListener('click', onOk);
      cancelBtns.forEach((b) => b.removeEventListener('click', onCancel));
      dlg.removeEventListener('close', onCancel);
    };

    okBtn?.addEventListener('click', onOk);
    cancelBtns.forEach((b) => b.addEventListener('click', onCancel));
    dlg.addEventListener('close', onCancel);

    dlg.showModal();
  });
}

export function burstBauhausConfetti(): void {
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const colors = ['#D62828', '#F2B705', '#1D4ED8', '#111111'];
  const shapes = ['50%', '0%', 'polygon(50% 0%, 0% 100%, 100% 100%)'];

  for (let i = 0; i < 24; i++) {
    const piece = document.createElement('span');
    piece.className = 'bh-confetti';
    const color = colors[i % colors.length];
    const shape = shapes[i % shapes.length];
    piece.style.background = color;
    if (shape.startsWith('polygon')) {
      piece.style.clipPath = shape;
      piece.style.border = 'none';
    } else {
      piece.style.borderRadius = shape;
    }
    const startX = 20 + Math.random() * 60;
    piece.style.left = `${startX}vw`;
    piece.style.top = '18vh';
    document.body.appendChild(piece);

    const dx = (Math.random() - 0.5) * 260;
    const dy = 180 + Math.random() * 240;
    const rot = (Math.random() - 0.5) * 540;
    piece
      .animate(
        [
          { transform: 'translate(0, 0) rotate(0deg)', opacity: 1 },
          { transform: `translate(${dx}px, ${dy}px) rotate(${rot}deg)`, opacity: 0 },
        ],
        { duration: 900 + Math.random() * 450, easing: 'cubic-bezier(.2,.7,.2,1)' },
      )
      .finished.finally(() => piece.remove());
  }
}
