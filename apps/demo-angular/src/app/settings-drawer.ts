import { ChangeDetectionStrategy, Component, inject, model, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { NzButtonModule } from 'ng-zorro-antd/button';
import { NzMessageService } from 'ng-zorro-antd/message';
import { NzRadioModule } from 'ng-zorro-antd/radio';
import { NzSwitchModule } from 'ng-zorro-antd/switch';
import { Drawer } from 'primeng/drawer';
import { getSettings, saveSettings, type Settings } from './api';
import { hasBug } from './bugs';

@Component({
  selector: 'app-settings-drawer',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [Drawer, FormsModule, NzButtonModule, NzRadioModule, NzSwitchModule],
  template: `
    <p-drawer
      header="Workshop settings"
      position="right"
      [(visible)]="visible"
      (onShow)="load()"
      (onHide)="settings.set(null)"
    >
      @if (settings(); as value) {
        <div class="line">
          <span>Send reminders</span>
          <nz-switch [(ngModel)]="value.reminders" />
        </div>
        <div class="line">
          <span>Frame size in</span>
          <nz-radio-group [(ngModel)]="value.units">
            <label nz-radio nzValue="cm">Centimeters</label>
            <label nz-radio nzValue="inch">Inches</label>
          </nz-radio-group>
        </div>
        <button nz-button nzType="primary" (click)="save(value)">Save settings</button>
      }
    </p-drawer>
  `,
})
export class SettingsDrawer {
  private readonly message = inject(NzMessageService);
  readonly visible = model(false);
  protected readonly settings = signal<Settings | null>(null);

  protected async load() {
    this.settings.set(await getSettings());
  }

  protected async save(value: Settings) {
    await saveSettings(hasBug('switch-not-saved') ? { ...value, reminders: false } : value);
    this.message.success('Settings saved');
  }
}
