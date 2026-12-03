import { WritableSignal, signal } from '@angular/core';

import { NotificationService } from '../../../../core/services/notification.service';
import { PayrollRun } from '../../models/payroll.models';
import { PayrollService, payrollErrorMessage } from '../../services/payroll.service';

type Busy = '' | 'recalc' | 'approve' | 'reverse' | 'email';

/**
 * Las acciones de estado de la nómina (§5.3), como estaban: recalcular,
 * aprobar, reversar y enviar por correo, con su confirmación.
 */
export abstract class RunActions {
  protected abstract svc: PayrollService;
  protected abstract notifications: NotificationService;
  abstract readonly run: WritableSignal<PayrollRun | null>;

  readonly busy = signal<Busy>('');
  readonly confirm = signal<'' | 'approve' | 'reverse' | 'email'>('');
  readonly showNovelties = signal(false);
  readonly showPay = signal(false);
  reason = '';

  private async act(kind: Busy, fn: () => Promise<unknown>, ok: (r: any) => string, warn = (_: any) => false): Promise<void> {
    this.busy.set(kind);
    try {
      const r = await fn();
      if (warn(r)) this.notifications.warning(ok(r)); else this.notifications.success(ok(r));
      this.confirm.set('');
    } catch (err) {
      this.notifications.error(payrollErrorMessage(err));
    } finally {
      this.busy.set('');
    }
  }

  recalc(): Promise<void> {
    return this.act('recalc', () => this.svc.recalculate(this.run()!.id), () => 'Nómina recalculada');
  }

  approve(): Promise<void> {
    return this.act('approve', () => this.svc.approve(this.run()!.id), (r) => `Nómina aprobada · asiento n.º ${r?.number ?? ''}`);
  }

  reverse(): Promise<void> {
    if (!this.reason.trim()) { this.notifications.warning('Escribe el motivo de la reversa.'); return Promise.resolve(); }
    return this.act('reverse', () => this.svc.reverse(this.run()!.id, this.reason.trim()), () => 'Nómina reversada');
  }

  sendEmails(): Promise<void> {
    return this.act('email', () => this.svc.sendEmails(this.run()!.id), (r) => [
      `${r?.sent ?? 0} enviado(s)`,
      r?.failed ? `${r.failed} con error` : '',
      r?.skipped ? `${r.skipped} sin correo en su ficha` : '',
      r?.alreadySent ? `${r.alreadySent} ya se habían enviado` : '',
    ].filter(Boolean).join(', '), (r) => (r?.failed ?? 0) > 0 || (r?.skipped ?? 0) > 0);
  }

  /** Al cerrar las novedades con cambios, el borrador se recalcula: lo que se ve es lo que se aprueba. */
  async onNoveltiesClosed(changed: boolean): Promise<void> {
    this.showNovelties.set(false);
    if (changed && this.run()?.status === 'draft') await this.recalc();
  }

  openConfirm(kind: 'approve' | 'reverse' | 'email'): void { this.reason = ''; this.confirm.set(kind); }
}
