import { Suspense } from "react";
import OrdersPage from "@/components/dashboard/OrdersPage";

export default function Page() {
  return (
    <Suspense fallback={<div className="p-6 text-sm text-gray-500">Loading orders...</div>}>
      <OrdersPage />
    </Suspense>
  );
}
