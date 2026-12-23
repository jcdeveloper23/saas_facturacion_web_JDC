import Swal from 'sweetalert2';

const esc = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/**
 * Pide uno o varios textos en un diálogo (SweetAlert2, como `confirm` de
 * NotificationService). Devuelve los textos recortados, o null si se cancela.
 */
export async function askTexts(opts: {
  title: string;
  help?: string;
  labels: string[];
  initial?: string[];
  confirm: string;
  danger?: boolean;
}): Promise<string[] | null> {
  const fields = opts.labels.map((label, i) => `
    <label class="form-label small fw-semibold d-block text-start mt-2" for="stock-ask-${i}">${esc(label)}</label>
    <textarea id="stock-ask-${i}" class="form-control form-control-sm" rows="2">${esc(opts.initial?.[i] ?? '')}</textarea>`);
  const r = await Swal.fire({
    title: opts.title,
    html: `${opts.help ? `<p class="small text-start mb-1">${esc(opts.help)}</p>` : ''}${fields.join('')}`,
    showCancelButton: true,
    confirmButtonText: opts.confirm,
    cancelButtonText: 'Cancelar',
    buttonsStyling: false,
    reverseButtons: true,
    focusConfirm: false,
    customClass: {
      popup: 'swal-app',
      title: 'swal-app__title',
      htmlContainer: 'swal-app__text',
      confirmButton: opts.danger ? 'swal-app__btn swal-app__btn--danger' : 'swal-app__btn swal-app__btn--confirm',
      cancelButton: 'swal-app__btn swal-app__btn--cancel',
    },
    didOpen: () => (document.getElementById('stock-ask-0') as HTMLTextAreaElement | null)?.focus(),
    preConfirm: () => opts.labels.map((_, i) =>
      ((document.getElementById(`stock-ask-${i}`) as HTMLTextAreaElement | null)?.value ?? '').trim()),
  });
  return r.isConfirmed ? (r.value as string[]) : null;
}
