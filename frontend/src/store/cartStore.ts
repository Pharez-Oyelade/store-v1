import { create } from "zustand";
import { persist, createJSONStorage } from "zustand/middleware";

export interface CartItem {
  productId: string;
  variantId: string;
  name: string;
  price: number;
  quantity: number;
  image?: string;
  variantLabel: string;
  maxStock?: number;
}

const getItemKey = (item: Pick<CartItem, "productId" | "variantId" | "variantLabel">) =>
  `${item.productId}:${item.variantId || item.variantLabel}`;

const matchesCartItem = (
  item: CartItem,
  productId: string,
  variantIdOrLabel: string
) =>
  item.productId === productId &&
  (item.variantId === variantIdOrLabel ||
    (!item.variantId && item.variantLabel === variantIdOrLabel));

interface MultiVendorCartState {
  // Scoped carts map: { "amina-couture": [CartItem, ...], "lekki-tailor": [...] }
  carts: Record<string, CartItem[]>;

  // Scoped mutations
  addItem: (vendorHandle: string, item: CartItem) => void;
  removeItem: (vendorHandle: string, productId: string, variantId: string) => void;
  updateQuantity: (
    vendorHandle: string,
    productId: string,
    variantId: string,
    quantity: number
  ) => void;
  clearCart: (vendorHandle?: string) => void;

  // Scoped queries
  getItems: (vendorHandle?: string) => CartItem[];
  getTotalItems: (vendorHandle?: string) => number;
  getTotalPrice: (vendorHandle?: string) => number;
}

export const useCartStore = create<MultiVendorCartState>()(
  persist(
    (set, get) => ({
      carts: {},

      addItem: (vendorHandle, newItem) => {
        const handle = (vendorHandle || "default").toLowerCase().trim();
        const key = getItemKey(newItem);
        const addQty = Math.max(1, Number(newItem.quantity) || 1);

        set((state) => {
          const vendorItems = state.carts[handle] || [];
          const existingIdx = vendorItems.findIndex((item) => getItemKey(item) === key);

          let updatedVendorItems: CartItem[];
          if (existingIdx >= 0) {
            const existing = vendorItems[existingIdx];
            const cap =
              typeof newItem.maxStock === "number" && newItem.maxStock > 0
                ? newItem.maxStock
                : typeof existing.maxStock === "number" && existing.maxStock > 0
                  ? existing.maxStock
                  : Infinity;
            const nextQty = Math.min(cap, existing.quantity + addQty);
            updatedVendorItems = vendorItems.map((item, idx) =>
              idx === existingIdx
                ? {
                    ...item,
                    quantity: nextQty,
                    price: newItem.price,
                    image: newItem.image || item.image,
                    maxStock: newItem.maxStock ?? item.maxStock,
                  }
                : item
            );
          } else {
            const cap =
              typeof newItem.maxStock === "number" && newItem.maxStock > 0
                ? newItem.maxStock
                : Infinity;
            updatedVendorItems = [
              ...vendorItems,
              {
                ...newItem,
                quantity: Math.min(cap, addQty),
              },
            ];
          }

          return {
            carts: {
              ...state.carts,
              [handle]: updatedVendorItems,
            },
          };
        });
      },

      removeItem: (vendorHandle, productId, variantId) => {
        const handle = (vendorHandle || "default").toLowerCase().trim();
        set((state) => {
          const vendorItems = state.carts[handle] || [];
          const updatedVendorItems = vendorItems.filter(
            (item) => !matchesCartItem(item, productId, variantId)
          );
          return {
            carts: {
              ...state.carts,
              [handle]: updatedVendorItems,
            },
          };
        });
      },

      updateQuantity: (vendorHandle, productId, variantId, quantity) => {
        const handle = (vendorHandle || "default").toLowerCase().trim();
        set((state) => {
          const vendorItems = state.carts[handle] || [];
          const updatedVendorItems = vendorItems.map((item) => {
            if (!matchesCartItem(item, productId, variantId)) return item;
            const cap =
              typeof item.maxStock === "number" && item.maxStock > 0
                ? item.maxStock
                : Infinity;
            return {
              ...item,
              quantity: Math.min(cap, Math.max(1, quantity)),
            };
          });
          return {
            carts: {
              ...state.carts,
              [handle]: updatedVendorItems,
            },
          };
        });
      },

      clearCart: (vendorHandle) => {
        if (!vendorHandle) {
          set({ carts: {} });
          return;
        }
        const handle = vendorHandle.toLowerCase().trim();
        set((state) => {
          const nextCarts = { ...state.carts };
          delete nextCarts[handle];
          return { carts: nextCarts };
        });
      },

      getItems: (vendorHandle) => {
        if (!vendorHandle) return [];
        const handle = vendorHandle.toLowerCase().trim();
        return get().carts[handle] || [];
      },

      getTotalItems: (vendorHandle) => {
        const items = get().getItems(vendorHandle);
        return items.reduce((total, item) => total + item.quantity, 0);
      },

      getTotalPrice: (vendorHandle) => {
        const items = get().getItems(vendorHandle);
        return items.reduce((total, item) => total + item.price * item.quantity, 0);
      },
    }),
    {
      name: "vendra-multivendor-cart",
      storage: createJSONStorage(() => localStorage),
      partialize: (state) => ({ carts: state.carts }),
    }
  )
);

/**
 * Convenient React hook to consume a vendor-isolated cart.
 * Automatically scopes cart operations, item counts, and totals to the given vendor handle.
 */
export function useVendorCart(vendorHandle?: string) {
  const handle = (vendorHandle || "default").toLowerCase().trim();
  const carts = useCartStore((s) => s.carts);
  const addItemFn = useCartStore((s) => s.addItem);
  const removeItemFn = useCartStore((s) => s.removeItem);
  const updateQuantityFn = useCartStore((s) => s.updateQuantity);
  const clearCartFn = useCartStore((s) => s.clearCart);

  const items = carts[handle] || [];
  const totalItems = items.reduce((sum, item) => sum + item.quantity, 0);
  const totalPrice = items.reduce((sum, item) => sum + item.price * item.quantity, 0);

  return {
    items,
    totalItems,
    totalPrice,
    getTotalPrice: () => totalPrice,
    getTotalItems: () => totalItems,
    addItem: (item: CartItem) => addItemFn(handle, item),
    removeItem: (productId: string, variantId: string) =>
      removeItemFn(handle, productId, variantId),
    updateQuantity: (productId: string, variantId: string, quantity: number) =>
      updateQuantityFn(handle, productId, variantId, quantity),
    clearCart: () => clearCartFn(handle),
  };
}
