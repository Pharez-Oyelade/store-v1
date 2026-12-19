import { useCallback, useEffect, useState } from "react";

interface PaystackV2Instance {
  resumeTransaction: (
    accessCode: string,
    callbacks?: {
      onSuccess?: (transaction: { reference: string; status?: string }) => void;
      onCancel?: () => void;
      onError?: (err: { message?: string }) => void;
    }
  ) => void;
}

interface PaystackPopConstructor {
  new (): PaystackV2Instance;
  setup?: (config: Record<string, unknown>) => { openIframe: () => void };
}

declare global {
  interface Window {
    PaystackPop?: PaystackPopConstructor;
  }
}

const PAYSTACK_V2_SRC = "https://js.paystack.co/v2/inline.js";

function loadPaystackV2Script(): Promise<boolean> {
  if (typeof window === "undefined") return Promise.resolve(false);
  if (window.PaystackPop) return Promise.resolve(true);

  return new Promise((resolve) => {
    let script = document.querySelector<HTMLScriptElement>(
      `script[src="${PAYSTACK_V2_SRC}"]`
    );

    const onReady = () => resolve(Boolean(window.PaystackPop));
    const onError = () => resolve(false);

    if (!script) {
      script = document.createElement("script");
      script.src = PAYSTACK_V2_SRC;
      script.async = true;
      document.body.appendChild(script);
    }

    script.addEventListener("load", onReady, { once: true });
    script.addEventListener("error", onError, { once: true });

    // Poll briefly in case the script had already finished loading before listener attachment
    const poll = setInterval(() => {
      if (window.PaystackPop) {
        clearInterval(poll);
        resolve(true);
      }
    }, 250);

    setTimeout(() => {
      clearInterval(poll);
      resolve(Boolean(window.PaystackPop));
    }, 8000);
  });
}

export const usePaystackInline = () => {
  const [isLoaded, setIsLoaded] = useState(
    () => typeof window !== "undefined" && Boolean(window.PaystackPop)
  );

  useEffect(() => {
    let mounted = true;
    if (typeof window === "undefined" || window.PaystackPop) return;

    loadPaystackV2Script().then((loaded) => {
      if (mounted && loaded) setIsLoaded(true);
    });

    return () => {
      mounted = false;
    };
  }, []);

  /**
   * Resumes a server-initialized Paystack transaction via `access_code` (preserves subaccount splits,
   * metadata, and server-validated amounts). Automatically falls back to hosted `authorization_url`
   * if inline script is blocked by adblockers.
   */
  const resumeTransaction = useCallback(
    async ({
      accessCode,
      authorizationUrl,
      onSuccess,
      onClose,
      onError,
    }: {
      accessCode?: string;
      authorizationUrl?: string;
      onSuccess?: (res: { reference: string }) => void;
      onClose?: () => void;
      onError?: (err: Error) => void;
    }) => {
      const ready = await loadPaystackV2Script();

      if (ready && accessCode && typeof window !== "undefined" && window.PaystackPop) {
        try {
          const popup = new window.PaystackPop();
          if (typeof popup.resumeTransaction === "function") {
            popup.resumeTransaction(accessCode, {
              onSuccess: (trx) => onSuccess?.({ reference: trx.reference }),
              onCancel: () => onClose?.(),
              onError: (err) => {
                onError?.(new Error(err?.message || "Paystack checkout error"));
                onClose?.();
              },
            });
            return true;
          }
        } catch (err) {
          console.error("[Paystack v2 Resume Error]", err);
        }
      }

      // Seamless fallback to Paystack hosted checkout page
      if (authorizationUrl && typeof window !== "undefined") {
        window.location.href = authorizationUrl;
        return true;
      }

      onError?.(new Error("Paystack checkout could not be initialized."));
      onClose?.();
      return false;
    },
    []
  );

  return { resumeTransaction, isLoaded };
};
