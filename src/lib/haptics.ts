import { Haptics, ImpactStyle, NotificationType } from '@capacitor/haptics';
import { Capacitor } from '@capacitor/core';

async function safeRun(fn: () => Promise<void>): Promise<void> {
  if (!Capacitor.isNativePlatform()) {
    return;
  }
  try {
    await fn();
  } catch {
    // Fallback silencieux si la vibration n'est pas disponible sur l'appareil
  }
}

export function hapticTap(): void {
  void safeRun(() => Haptics.impact({ style: ImpactStyle.Light }));
}

export function hapticPlaceWall(): void {
  void safeRun(() => Haptics.impact({ style: ImpactStyle.Medium }));
}

export function hapticInvalid(): void {
  void safeRun(() => Haptics.notification({ type: NotificationType.Warning }));
}

export function hapticVictory(): void {
  void safeRun(() => Haptics.notification({ type: NotificationType.Success }));
}
