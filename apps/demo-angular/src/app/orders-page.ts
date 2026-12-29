import { CurrencyPipe, DatePipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { NzButtonModule } from 'ng-zorro-antd/button';
import { NzDropDownModule } from 'ng-zorro-antd/dropdown';
import { NzModalModule, NzModalService } from 'ng-zorro-antd/modal';
import { NzSelectModule } from 'ng-zorro-antd/select';
import { NzSpinModule } from 'ng-zorro-antd/spin';
import { NzTooltipModule } from 'ng-zorro-antd/tooltip';
import { TableModule, type TableLazyLoadEvent } from 'primeng/table';
import { deleteOrder, listOrders, PAGE_SIZE, STATUSES, type Order, type Status } from './api';
import { hasBug } from './bugs';
import { OrderDialog } from './order-dialog';
import { SettingsDrawer } from './settings-drawer';

@Component({
  selector: 'app-root',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    CurrencyPipe,
    DatePipe,
    FormsModule,
    NzButtonModule,
    NzDropDownModule,
    NzModalModule,
    NzSelectModule,
    NzSpinModule,
    NzTooltipModule,
    SettingsDrawer,
    TableModule,
  ],
  template: `
    <header>
      <h1>Bike workshop</h1>
      <button nz-button (click)="settings.set(true)">Settings</button>
    </header>

    <div class="cards">
      @for (card of counts(); track card.name) {
        <div class="card" [class.active]="status() === card.name" (click)="toggleCard(card.name)">
          <div class="number">{{ card.count }}</div>
          <div>{{ card.name }}</div>
        </div>
      }
    </div>

    <div class="filters">
      <nz-select
        class="status"
        nzAllowClear
        nzPlaceHolder="Any status"
        [ngModel]="status()"
        (ngModelChange)="choose($event)"
      >
        @for (name of statuses; track name) {
          <nz-option [nzValue]="name" [nzLabel]="name" />
        }
      </nz-select>
      <span class="total">{{ total() }} orders</span>
      @if (status()) {
        <span class="hint">Only {{ status() }}</span>
      }
    </div>

    <nz-spin [nzSpinning]="loading()">
      <p-table
        dataKey="id"
        paginator
        lazy
        [value]="rows()"
        [rows]="pageSize"
        [first]="first()"
        [totalRecords]="total()"
        (onLazyLoad)="lazyLoad($event)"
      >
        <ng-template #header>
          <tr>
            <th>Customer</th>
            <th>Bike</th>
            <th>Status</th>
            <th>Mechanic</th>
            <th>Due</th>
            <th pSortableColumn="price">Price <p-sortIcon field="price" /></th>
            <th></th>
          </tr>
        </ng-template>
        <ng-template #body let-order>
          <tr>
            <td>{{ order.customer }}</td>
            <td>{{ order.bike }}</td>
            <td>{{ order.status }}</td>
            <td>{{ order.mechanic }}</td>
            <td>{{ order.due | date: 'MMM d, y' }}</td>
            <td>
              <span nz-tooltip [nzTooltipTitle]="partsOf(order)">{{ order.price | currency }}</span>
            </td>
            <td class="actions">
              <span class="edit" (click)="edit(order)">Edit</span>
              <a nz-dropdown [nzDropdownMenu]="menu">More</a>
              <nz-dropdown-menu #menu="nzDropdownMenu">
                <ul nz-menu>
                  <li nz-menu-item (click)="archive(order)">Archive</li>
                  <li nz-menu-item (click)="remove(order)">Delete</li>
                </ul>
              </nz-dropdown-menu>
            </td>
          </tr>
        </ng-template>
        <ng-template #emptymessage>
          <tr>
            <td colspan="7">No orders found</td>
          </tr>
        </ng-template>
      </p-table>
    </nz-spin>

    <app-settings-drawer [(visible)]="settings" />
  `,
})
export class OrdersPage {
  private readonly modal = inject(NzModalService);
  protected readonly statuses = STATUSES;
  protected readonly pageSize = PAGE_SIZE;
  protected readonly settings = signal(false);
  protected readonly status = signal<Status | null>(null);
  protected readonly sort = signal<'asc' | 'desc' | null>(null);
  protected readonly first = signal(0);
  protected readonly loading = signal(false);
  protected readonly rows = signal<Order[]>([]);
  protected readonly total = signal(0);
  protected readonly counts = signal<{ name: Status; count: number }[]>([]);
  private readonly parts = new Map<number, string>();
  private readonly archived = new Set<number>();
  private request = 0;

  protected lazyLoad({ first, sortField, sortOrder }: TableLazyLoadEvent) {
    this.first.set(first ?? 0);
    this.sort.set(sortField ? (sortOrder === -1 ? 'desc' : 'asc') : null);
    void this.load();
  }

  protected choose(status: Status | null) {
    if (status || !hasBug('clear-ignored')) this.filter(status);
  }

  protected filter(status: Status | null) {
    this.status.set(status);
    if (!hasBug('page-not-reset')) this.first.set(0);
    void this.load();
  }

  protected toggleCard(name: Status) {
    const again = this.status() === name && !hasBug('card-stays-active');
    this.filter(again ? null : name);
  }

  protected partsOf({ id, price }: Order): string {
    const text = `Parts: $${Math.round(price * 0.4)}`;
    if (!hasBug('tooltip-stale')) return text;
    if (!this.parts.has(id)) this.parts.set(id, text);
    return this.parts.get(id)!;
  }

  protected edit(order: Order) {
    this.modal
      .create<OrderDialog, Order, boolean>({
        nzTitle: `Order of ${order.customer}`,
        nzContent: OrderDialog,
        nzData: order,
      })
      .afterClose.subscribe((saved) => saved && void this.load());
  }

  protected archive(order: Order) {
    const rows = this.rows();
    const byId = [...rows].sort((a, b) => a.id - b.id);
    const target = hasBug('archive-wrong-row') ? byId[rows.indexOf(order)]! : order;
    this.archived.add(target.id);
    this.rows.set(rows.filter(({ id }) => id !== target.id));
  }

  protected remove(order: Order) {
    this.modal.confirm({
      nzTitle: `Delete the order of ${order.customer}?`,
      nzOkText: 'Delete',
      nzOkDanger: true,
      nzOnOk: async () => {
        await deleteOrder(order.id);
        await this.load(hasBug('total-not-updated'));
      },
    });
  }

  private async load(keepTotal = false) {
    const request = ++this.request;
    this.loading.set(true);
    const page = await listOrders({
      status: this.status(),
      sort: this.sort(),
      first: this.first(),
    });
    if (request !== this.request) return;
    this.rows.set(page.rows.filter(({ id }) => !this.archived.has(id)));
    this.counts.set(page.counts);
    if (!keepTotal) this.total.set(page.total);
    this.loading.set(false);
  }
}
