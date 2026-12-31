import './globals.css';
import type { Metadata, Viewport } from 'next';
export const metadata: Metadata = { title: 'El contador del LAB', description: 'El contador del LAB: crea una sala y lleva las cuentas de tu grupo en tiempo real.' };
export const viewport: Viewport = { width: 'device-width', initialScale: 1, viewportFit: 'cover', themeColor: '#0b100e' };
export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) { return <html lang="es"><body>{children}</body></html>; }
