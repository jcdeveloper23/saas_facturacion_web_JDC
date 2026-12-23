import {
  Component, OnInit, OnDestroy, inject, signal, computed, HostListener, ElementRef, ViewChild
} from '@angular/core';
import { CommonModule } from '@angular/common';
import { Router } from '@angular/router';
import { FormsModule } from '@angular/forms';
import { Subject, takeUntil, take, switchMap } from 'rxjs';
import {
  SpinnerModule, BadgeModule, TooltipModule, AlertModule,
  ModalModule, ButtonModule, GridModule, FormModule
} from '@coreui/angular';
import { IconModule } from '@coreui/icons-angular';

import { PosSessionService } from '../services/pos-session.service';
import { PosSalesService, CompleteSaleInput } from '../services/pos-sales.service';
import { PosCashService } from '../services/pos-cash.service';
import { PosHardwareService } from '../services/pos-hardware.service';
import { NotificationService } from '../../../core/services/notification.service';
import { ProductsService } from '../../products/services/products.service';
import { SettingsService } from '../../settings/services/settings.service';
import { TenantService }   from '../../../core/services/tenant.service';
import { AuthService }     from '../../../core/services/auth.service';
import { PlanLimitsService } from '../../../core/services/plan-limits.service';
import { buyerTaxIdProblem } from '../../../core/validators/ecuador.validators';
import {
  PosPayment, PosCartItem, PosSale
} from '../models/pos.interface';
import { Product, Family } from '../../products/models/product.interface';
import { TaxRate } from '../../settings/models/settings.interfaces';
import { PosPaymentModalComponent } from '../components/pos-payment-modal/pos-payment-modal.component';
import { PosCustomerSearchComponent } from '../components/pos-customer-search/pos-customer-search.component';
import { PosDiscountModalComponent } from '../components/pos-discount-modal/pos-discount-modal.component';
import { PRICE_LIST_NUMBERS, parsePriceTiers, priceListLabel, tierPrice } from '../../products/models/price-list';

@Component({
  selector: 'app-pos-main',
  standalone: true,
  imports: [
    CommonModule, FormsModule,
    SpinnerModule, BadgeModule, TooltipModule, AlertModule,
    ModalModule, ButtonModule, GridModule, FormModule,
    IconModule,
    PosPaymentModalComponent,
    PosCustomerSearchComponent,
    PosDiscountModalComponent
  ],
  templateUrl: './pos-main.component.html',
  styleUrl: './pos-main.component.scss'
})
export class PosMainComponent implements OnInit, OnDestroy {
  private destroy$     = new Subject<void>();
  readonly posSession  = inject(PosSessionService);
  private salesService = inject(PosSalesService);
  private cashService  = inject(PosCashService);
  private hardware     = inject(PosHardwareService);
  private notify       = inject(NotificationService);
  private productsService = inject(ProductsService);
  private settingsSvc     = inject(SettingsService);
  private tenantService   = inject(TenantService);
  private router          = inject(Router);
  private auth            = inject(AuthService);
  private planLimits      = inject(PlanLimitsService);

  private taxRateMap = new Map<string, number>(); // code → rate %

  // ── Products catalog ───────────────────────────────────────────────────────
  readonly allProducts     = signal<Product[]>([]);
  readonly allFamilies     = signal<Family[]>([]);
  readonly selectedFamily  = signal<string | null>(null);
  readonly searchQuery     = signal('');
  readonly loadingProducts = signal(true);

  // ── UI state ───────────────────────────────────────────────────────────────
  readonly showPaymentModal   = signal(false);
  readonly showCustomerSearch = signal(false);
  readonly showDiscountModal  = signal(false);
  readonly showCashMovModal   = signal(false);
  readonly savingCashMov      = signal(false);
  readonly processingPayment  = signal(false);
  readonly lastSale           = signal<PosSale | null>(null);
  readonly showTicketPreview  = signal(false);

  // Mobile tab navigation
  readonly mobileTab = signal<'catalog' | 'ticket'>('catalog');
  readonly cartCount = computed(() => this.cart().reduce((s, i) => s + i.quantity, 0));

  // Cash movement form
  cashMovType: 'cash_in' | 'cash_out' = 'cash_in';
  cashMovAmount = 0;
  cashMovReason = '';

  // ── Filtered products ──────────────────────────────────────────────────────
  readonly filteredProducts = computed(() => {
    let list = this.allProducts().filter(p => p.isSold && p.isActive && !p.isBlocked);
    const family = this.selectedFamily();
    if (family) list = list.filter(p => p.familyId === family);
    const q = this.searchQuery().toLowerCase().trim();
    if (q) list = list.filter(p =>
      p.name.toLowerCase().includes(q) ||
      p.sku.toLowerCase().includes(q) ||
      (p.barcode ?? '').includes(q) ||
      (p.shortName ?? '').toLowerCase().includes(q)
    );
    return list;
  });

  // Cart shortcuts
  readonly cart    = this.posSession.cartItems;
  readonly totals  = this.posSession.cartTotals;
  readonly isEmpty = this.posSession.isCartEmpty;

  ngOnInit(): void {
    if (!this.posSession.hasActiveSession()) {
      this.router.navigate(['/pos']);
      return;
    }
    this.posSession.loadDefaultCustomer();
    this.loadCatalog();
    this.hardware.enableBarcodeScanner();

    this.hardware.barcodeScanned$
      .pipe(takeUntil(this.destroy$))
      .subscribe(code => this.handleBarcode(code));
  }

  ngOnDestroy(): void {
    this.destroy$.next();
    this.destroy$.complete();
    this.hardware.disableBarcodeScanner();
  }

  // ─── Keyboard shortcuts ────────────────────────────────────────────────────

  @HostListener('document:keydown', ['$event'])
  onKeyboard(e: KeyboardEvent): void {
    if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;

    switch (e.key) {
      case 'F1':  e.preventDefault(); this.openPayment();        break;
      case 'F2':  e.preventDefault(); this.showCustomerSearch.set(true); break;
      case 'F3':  e.preventDefault(); this.focusSearch();        break;
      case 'F4':  e.preventDefault(); this.showDiscountModal.set(true); break;
      case 'Escape': this.clearCart(); break;
      case 'Delete':
        if (e.shiftKey) this.clearCart();
        break;
    }
  }

  // ─── Catalog ───────────────────────────────────────────────────────────────

  private loadCatalog(): void {
    // Load tax rates first (take(1) = one-shot), then switch to the live
    // products stream. This guarantees taxRateMap is populated before the first
    // products emission, so products without the denormalized taxRate field are
    // correctly enriched (imported or legacy records).
    this.settingsSvc.getTaxRates().pipe(
      take(1),
      switchMap(rates => {
        this.taxRateMap = new Map(rates.map((r: TaxRate) => [r.code, r.rate]));
        return this.productsService.getProducts();
      }),
      takeUntil(this.destroy$)
    ).subscribe({
      next: products => {
        const enriched = products.map(p =>
          (p.taxRate != null) ? p : { ...p, taxRate: this.taxRateMap.get(p.taxRateCode) ?? 0 }
        );
        this.allProducts.set(enriched);
        this.loadingProducts.set(false);
        const familyMap = new Map<string, Family>();
        enriched.forEach(p => {
          if (p.familyId && p.familyName) {
            familyMap.set(p.familyId, {
              id: p.familyId,
              code: p.familyCode ?? '',
              name: p.familyName,
              isActive: true
            } as Family);
          }
        });
        this.allFamilies.set([...familyMap.values()].sort((a, b) => a.name.localeCompare(b.name)));
      },
      error: () => {
        this.loadingProducts.set(false);
        this.notify.error('Error', 'No se pudo cargar el catálogo de productos');
      }
    });
  }

  /** Precio de la tarjeta del catálogo: el de la lista del cliente + IVA, a 2 decimales. */
  pvpConIva(p: Product): number {
    const price = tierPrice(parsePriceTiers(p.prices, +(p.salePrice ?? 0) || 0), this.posSession.customerPriceList());
    return Math.round(price * (1 + (p.taxRate ?? 0) / 100) * 100) / 100;
  }

  @ViewChild('searchInput') searchInput?: ElementRef<HTMLInputElement>;
  focusSearch(): void { this.searchInput?.nativeElement.focus(); }

  // ─── Barcode ───────────────────────────────────────────────────────────────

  handleBarcode(code: string): void {
    const found = this.posSession.addProductByBarcode(code, this.allProducts());
    if (found) {
      this.notify.success('', `${found.shortName ?? found.name} agregado`);
    } else {
      this.notify.warning('Código no encontrado', code);
    }
  }

  // ─── Cart actions ──────────────────────────────────────────────────────────

  addToCart(product: Product): void {
    this.posSession.addProduct(product);
  }

  increaseQty(productId: string): void {
    const item = this.cart().find(i => i.productId === productId);
    if (item) this.posSession.updateQuantity(productId, item.quantity + 1);
  }

  decreaseQty(productId: string): void {
    const item = this.cart().find(i => i.productId === productId);
    if (item) this.posSession.updateQuantity(productId, item.quantity - 1);
  }

  removeItem(productId: string): void {
    this.posSession.removeItem(productId);
  }

  // ─── Listas de precios ────────────────────────────────────────────────────
  readonly priceListNumbers = PRICE_LIST_NUMBERS;
  readonly priceListLabel = priceListLabel;

  itemListPrice(productId: string, list: number): number {
    return tierPrice(this.posSession.itemTiers(productId), list);
  }

  switchItemPriceList(productId: string, list: number): void {
    this.posSession.switchItemPriceList(productId, list);
    const problem = this.posSession.discountProblem(this.posSession.globalDiscountPct());
    if (problem) this.notify.warning('Revisa el descuento', problem);
  }

  clearCart(): void {
    this.posSession.clearCart();
    this.notify.info('Ticket borrado', '');
  }

  // ─── Customer ──────────────────────────────────────────────────────────────

  onCustomerSelected(data: { id: string; name: string; taxId: string; taxIdType: string; priceList?: number }): void {
    this.posSession.setCustomer(data.id, data.name, data.taxId, data.taxIdType, data.priceList);
    this.showCustomerSearch.set(false);
  }

  resetCustomer(): void { this.posSession.setDefaultCustomer(); }

  // ─── Discount ─────────────────────────────────────────────────────────────

  onDiscountApplied(pct: number): void {
    // Tope de descuento de la lista de cada artículo (como Conectate).
    const problem = this.posSession.discountProblem(pct);
    if (problem) { this.notify.warning('Descuento no permitido', problem); return; }
    this.posSession.setGlobalDiscount(pct);
    this.showDiscountModal.set(false);
  }

  // ─── Payment ───────────────────────────────────────────────────────────────

  openPayment(): void {
    if (this.isEmpty()) {
      this.notify.warning('Carrito vacío', 'Agrega productos antes de cobrar');
      return;
    }
    // Antes de cobrar: con facturación electrónica, la factura de la venta va
    // al SRI con este comprador; con la identificación mal la dejaría NO
    // AUTORIZADA (2026-10-13). No se cambia a consumidor final sin preguntar.
    if (this.planLimits.isFeatureEnabled('electronicInvoicing')) {
      const problem = buyerTaxIdProblem(this.posSession.customerTaxId(), this.posSession.customerTaxIdType());
      if (problem) {
        this.notify.warning('Revisa el cliente', `${problem} Elige otro cliente o Consumidor final.`);
        return;
      }
    }
    this.showPaymentModal.set(true);
  }

  async onPaymentConfirmed(payments: PosPayment[]): Promise<void> {
    this.showPaymentModal.set(false);
    this.processingPayment.set(true);

    try {
      const session  = this.posSession.activeSession()!;
      const terminal = this.posSession.activeTerminal()!;
      const cart     = this.posSession.getCartSnapshot();
      const totalPaid = payments.reduce((s, p) => s + p.amount, 0);
      const cashPayment = payments.find(p => p.method === 'cash');
      const change = cashPayment ? Math.max(0, totalPaid - cart.total) : 0;

      const input: CompleteSaleInput = {
        cartState:    cart,
        payments,
        totalPaid,
        change,
        sessionId:    session.id,
        terminalId:   terminal.id,
        terminalName: terminal.name,
        seriesCode:   terminal.seriesCode ?? '',
        warehouseCode: terminal.warehouseCode,
        generateInvoice: this.planLimits.isFeatureEnabled('electronicInvoicing')
      };

      const sale = await this.salesService.completeSale(input);
      this.lastSale.set(sale);

      // Imprimir ticket
      await this.printTicket(sale, terminal.name);

      // Abrir cajón si hay pago en efectivo
      if (cashPayment && terminal.cashDrawerEnabled) {
        await this.hardware.openCashDrawer(terminal);
      }

      this.posSession.clearCart();
      this.notify.success('Venta completada', `Ticket #${sale.ticketNumber} · $${sale.total.toFixed(2)}`);
      if (sale.invoiceError) this.notify.warning('Venta sin factura', sale.invoiceError);
      this.showTicketPreview.set(true);

    } catch (err: any) {
      this.notify.error('Error procesando venta', err.message ?? 'Error desconocido');
    } finally {
      this.processingPayment.set(false);
    }
  }

  closeTicketPreview(): void { this.showTicketPreview.set(false); this.lastSale.set(null); }

  // ─── Ticket ────────────────────────────────────────────────────────────────

  private async printTicket(sale: PosSale, terminalName: string): Promise<void> {
    const company = this.tenantService.company;
    if (!company) return;

    const ticketHtml = this.hardware.buildTicketHtml({
      companyName:  company.name,
      companyTaxId: company.taxId,
      terminalName,
      ticketNumber: sale.ticketNumber,
      date:         sale.createdAt.toDate(),
      cashier:      sale.userName,
      customer:     sale.customerName,
      lines:        sale.lines.map(l => ({
        name:  l.productShortName ?? l.productName,
        qty:   l.quantity,
        price: l.salePrice,
        total: l.lineTotal
      })),
      subtotal:  sale.subtotal,
      vatAmount: sale.vatAmount,
      total:     sale.total,
      payments:  sale.payments.map(p => ({ label: p.methodLabel, amount: p.amount })),
      change:    sale.change,
    });

    const terminal = this.posSession.activeTerminal();
    await this.hardware.printTicket(ticketHtml, terminal ?? undefined);
  }

  // ─── Cash movement ────────────────────────────────────────────────────────

  async saveCashMovement(): Promise<void> {
    const session  = this.posSession.activeSession();
    const terminal = this.posSession.activeTerminal();
    if (!session || !terminal) return;
    if (this.cashMovAmount <= 0 || !this.cashMovReason.trim()) return;
    if (this.savingCashMov()) return;

    this.savingCashMov.set(true);
    try {
      await this.cashService.addCashMovement(
        session.id,
        terminal.id,
        this.cashMovType,
        this.cashMovAmount,
        this.cashMovReason.trim()
      );
      const label = this.cashMovType === 'cash_in' ? 'Ingreso' : 'Egreso';
      this.notify.success(`${label} registrado`, `$${this.cashMovAmount.toFixed(2)} · ${this.cashMovReason}`);
      this.cashMovAmount = 0;
      this.cashMovReason = '';
      this.cashMovType   = 'cash_in';
      this.showCashMovModal.set(false);
    } catch (err: any) {
      this.notify.error('Error registrando movimiento', err.message ?? 'Error desconocido');
    } finally {
      this.savingCashMov.set(false);
    }
  }

  // ─── Navigation ───────────────────────────────────────────────────────────

  async goToClose(): Promise<void> {
    await this.router.navigate(['/pos/close']);
  }

  goToHistory(): void { this.router.navigate(['/pos/history']); }

  // ─── Helpers ──────────────────────────────────────────────────────────────

  trackByProductId(_: number, p: Product): string { return p.id; }
  trackByItemId(_: number, i: PosCartItem): string { return i.productId; }

  get sessionInfo() { return this.posSession.activeSession(); }
  get terminalInfo() { return this.posSession.activeTerminal(); }
  get currentUser()  { return this.auth.user(); }
}
