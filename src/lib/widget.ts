/** Bridge to the native home-screen widget (Android only; a no-op everywhere else). */
import { Capacitor, registerPlugin } from '@capacitor/core';
import type { ClassAction } from './notify';
import { EMPTY_WIDGET, type WidgetPayload } from './widgetData';

interface BunkWidgetPlugin {
  /** Stores today's snapshot and redraws every widget on the home screen. */
  setToday(o: { json: string }): Promise<void>;
  /** Marks tapped on the widget since the app last looked. Returns them and clears the queue. */
  takePending(): Promise<{ actions?: unknown[] }>;
}

const BunkWidget = registerPlugin<BunkWidgetPlugin>('BunkWidget');
export const widgetSupported = Capacitor.getPlatform() === 'android';

export async function pushWidget(payload: WidgetPayload | null): Promise<void> {
  if (!widgetSupported) return;
  try { await BunkWidget.setToday({ json: JSON.stringify(payload ?? EMPTY_WIDGET) }); } catch { /* old build without the plugin: ignore */ }
}

const isAction = (x: unknown): x is ClassAction => {
  const a = x as Partial<ClassAction> | null;
  return !!a && (a.status === 'present' || a.status === 'absent') && typeof a.date === 'string'
    && typeof a.slotId === 'string' && typeof a.subjectId === 'string';
};

export async function takeWidgetActions(): Promise<ClassAction[]> {
  if (!widgetSupported) return [];
  try { return ((await BunkWidget.takePending()).actions ?? []).filter(isAction); } catch { return []; }
}
