import { createContext, type ReactNode, useContext } from 'react';
import { deviceSellDevice, type SellDevice } from './device';

const SellDeviceContext = createContext<SellDevice>(deviceSellDevice);

/** Replaces the device features (pickers, camera, uploads, location) — used by tests. */
export function SellDeviceProvider({
  device,
  children,
}: {
  device: SellDevice;
  children: ReactNode;
}) {
  return <SellDeviceContext value={device}>{children}</SellDeviceContext>;
}

export function useSellDevice(): SellDevice {
  return useContext(SellDeviceContext);
}
