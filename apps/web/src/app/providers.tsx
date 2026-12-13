'use client';

import { Toaster } from 'sonner';
import { ThemeProvider } from '@/components/theme/theme-provider';
import { useColorScheme } from '@/components/theme/use-color-scheme';
import { TooltipProvider } from '@/components/ui/tooltip';
import { useWorkspaceViewStore } from '@/stores/workspace-view-store';
import { ensureRandomUUID } from '@/lib/utils';

// 컴포넌트가 렌더되기 전에 — http LAN 접속에서도 OpenUI 가 crypto.randomUUID 를 쓸 수 있게
ensureRandomUUID();

function ThemedToaster() {
  const theme = useWorkspaceViewStore((state) => state.theme);
  const colorScheme = useColorScheme(theme);
  return (
    <Toaster
      theme={colorScheme}
      position="bottom-right"
      richColors
      closeButton
    />
  );
}

export function Providers({ children }: { children: React.ReactNode }) {
  return (
    <ThemeProvider>
      <TooltipProvider delayDuration={300}>
        {children}
        <ThemedToaster />
      </TooltipProvider>
    </ThemeProvider>
  );
}
