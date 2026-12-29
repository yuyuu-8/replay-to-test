import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { NzButtonModule } from 'ng-zorro-antd/button';
import { NzDatePickerModule } from 'ng-zorro-antd/date-picker';
import { NzFormModule } from 'ng-zorro-antd/form';
import { NzInputModule } from 'ng-zorro-antd/input';
import { NZ_MODAL_DATA, NzModalModule, NzModalRef } from 'ng-zorro-antd/modal';
import { NzSelectModule } from 'ng-zorro-antd/select';
import { NzTabsModule } from 'ng-zorro-antd/tabs';
import { NgxMaskDirective } from 'ngx-mask';
import { MECHANICS, TAGS, updateOrder, type Order } from './api';
import { hasBug } from './bugs';

const pad = (value: number) => String(value).padStart(2, '0');
const toDay = (date: Date) =>
  `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;

// Some fields have a real label and some only a caption next to them, as in most real forms.
@Component({
  selector: 'app-order-dialog',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    FormsModule,
    NgxMaskDirective,
    NzButtonModule,
    NzDatePickerModule,
    NzFormModule,
    NzInputModule,
    NzModalModule,
    NzSelectModule,
    NzTabsModule,
  ],
  template: `
    <nz-tabs [nzSelectedIndex]="tab()" (nzSelectedIndexChange)="openTab($event)">
      <nz-tab nzTitle="Repair">
        <div class="field">
          <div class="caption">Price</div>
          <input nz-input mask="separator.2" thousandSeparator="," [(ngModel)]="price" />
        </div>
        <nz-form-item>
          <nz-form-label nzFor="mechanic">Mechanic</nz-form-label>
          <nz-form-control>
            <nz-select nzId="mechanic" nzShowSearch [(ngModel)]="mechanic">
              @for (name of mechanics; track name) {
                <nz-option [nzValue]="name" [nzLabel]="name" />
              }
            </nz-select>
          </nz-form-control>
        </nz-form-item>
        <div class="field">
          <div class="caption">Tags</div>
          <nz-select
            nzMode="multiple"
            nzPlaceHolder="Add tags"
            [ngModel]="tags()"
            (ngModelChange)="setTags($event)"
          >
            @for (tag of allTags; track tag) {
              <nz-option [nzValue]="tag" [nzLabel]="tag" />
            }
          </nz-select>
        </div>
        <div class="field">
          <div class="caption">Due date</div>
          <nz-date-picker nzFormat="MM/dd/yyyy" [(ngModel)]="due" />
        </div>
      </nz-tab>
      <nz-tab nzTitle="Contacts">
        <nz-form-item>
          <nz-form-label nzFor="phone">Phone</nz-form-label>
          <nz-form-control>
            <input nz-input id="phone" mask="(000) 000-0000" [(ngModel)]="phone" />
          </nz-form-control>
        </nz-form-item>
      </nz-tab>
    </nz-tabs>
    <div *nzModalFooter>
      <button nz-button (click)="dialog.close(false)">Cancel</button>
      <button nz-button nzType="primary" [nzLoading]="saving()" (click)="save()">Save</button>
    </div>
  `,
})
export class OrderDialog {
  protected readonly dialog = inject<NzModalRef<OrderDialog, boolean>>(NzModalRef);
  private readonly order = inject<Order>(NZ_MODAL_DATA);
  protected readonly mechanics = MECHANICS;
  protected readonly allTags = TAGS;
  protected readonly tab = signal(0);
  protected readonly saving = signal(false);
  protected readonly tags = signal(this.order.tags);
  protected price: string | number = this.order.price;
  protected mechanic = this.order.mechanic;
  protected phone = this.order.phone;
  protected due = this.order.due ? new Date(`${this.order.due}T12:00:00`) : null;

  protected openTab(index: number) {
    if (hasBug('phone-lost-on-tab') && index === 0) this.phone = '';
    this.tab.set(index);
  }

  protected setTags(next: string[]) {
    const removed = next.length < this.tags().length;
    this.tags.set(removed && hasBug('tag-removes-all') ? [] : next);
  }

  protected async save() {
    this.saving.set(true);
    const due = this.due && new Date(this.due);
    if (due && hasBug('due-date-shifted')) due.setDate(due.getDate() - 1);
    const price = Number(this.price);
    const place = MECHANICS.indexOf(this.mechanic);
    const wrong = hasBug('mechanic-mixed-up') && place >= 10;
    await updateOrder(this.order.id, {
      price: hasBug('price-loses-cents') ? Math.trunc(price) : price,
      mechanic: MECHANICS[wrong ? place - 1 : place]!,
      phone: this.phone,
      tags: this.tags(),
      due: due ? toDay(due) : '',
    });
    this.dialog.close(true);
  }
}
