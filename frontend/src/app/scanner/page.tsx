import type { Metadata } from 'next';
import { ChuteScannerView } from '@/components/scanner/ChuteScannerView';

export const metadata: Metadata = {
  title: 'Chute scanner · Smart Trash Bin',
};

export default function ScannerPage() {
  return <ChuteScannerView />;
}
