import React from 'react';
import { Loader2 } from 'lucide-react';

export const CHATFI_LOADING_BG_URL =
  '/assets/aistudio/Gemini_Generated_Image_9t33rp9t33rp9t33_e17e3d5a.jpeg';

interface AppLoadingScreenProps {
  message: string;
  children?: React.ReactNode;
}

export const AppLoadingScreen: React.FC<AppLoadingScreenProps> = ({
  message,
  children,
}) => {
  return (
    <div className="relative flex min-h-[100dvh] w-full flex-col items-center justify-end overflow-hidden bg-[radial-gradient(circle_at_center,#0F843B_0%,#085A29_62%,#053A1A_100%)] px-4 pt-[max(1rem,env(safe-area-inset-top))] pb-[max(1.75rem,env(safe-area-inset-bottom))]">
      {/* Ambient full-bleed backdrop for seamless fit on portrait phones and ultrawide screens */}
      <img
        src={CHATFI_LOADING_BG_URL}
        alt=""
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 h-full w-full scale-110 object-cover opacity-45 blur-md select-none"
      />

      {/* Crisp main ChatFi artwork: never cropped on portrait phones, edge-to-edge on landscape */}
      <img
        src={CHATFI_LOADING_BG_URL}
        alt="ChatFi — Mensagens, Vitrines e Split Payment"
        className="pointer-events-none absolute inset-0 h-full w-full object-contain object-center select-none [mask-image:linear-gradient(to_bottom,transparent_0%,black_10%,black_90%,transparent_100%)] sm:object-cover sm:[mask-image:none]"
      />

      {/* Subtle bottom scrim for clear contrast on the loading status bar */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 bottom-0 h-44 bg-gradient-to-t from-black/55 via-black/20 to-transparent"
      />

      <div className="relative z-10 flex w-full max-w-xs flex-col items-center gap-3 rounded-2xl border border-white/20 bg-[#053518]/65 px-5 py-3.5 text-center text-white shadow-xl backdrop-blur-md">
        <div className="flex items-center justify-center gap-2.5">
          <Loader2 className="h-5 w-5 shrink-0 animate-spin text-emerald-300" />
          <p className="text-xs font-semibold tracking-wide text-white/95">
            {message}
          </p>
        </div>
        {children}
      </div>
    </div>
  );
};
