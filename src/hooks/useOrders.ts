import { useState, useEffect, useCallback } from 'react';
import { supabase } from '../lib/supabase';
import { useAuth } from '../contexts/AuthContext';
import type { OrderWithItems, Address, PaymentMethod } from '../types/database';

const CACHE_KEY = 'medfield_cached_orders';

function cacheOrders(orders: OrderWithItems[]) {
  try {
    localStorage.setItem(CACHE_KEY, JSON.stringify(orders));
  } catch { /* ignore */ }
}

function getCachedOrders(): OrderWithItems[] {
  try {
    const raw = localStorage.getItem(CACHE_KEY);
    return raw ? JSON.parse(raw) : [];
  } catch {
    return [];
  }
}

export function useOrders() {
  const { user, isOnline } = useAuth();
  const [orders, setOrders] = useState<OrderWithItems[]>(getCachedOrders);
  const [loading, setLoading] = useState(true);

  const fetchOrders = useCallback(async () => {
    if (!user || !isOnline) {
      setLoading(false);
      return;
    }

    // Try full query first; fall back to simpler query if order_confirmed_items
    // relation isn't available in the PostgREST schema cache yet.
    let data: any[] | null = null;
    let usedFallback = false;

    const fullResult = await supabase
      .from('orders')
      .select(`
        *,
        order_items(*),
        order_confirmed_items(*),
        order_tracking_steps(*)
      `)
      .eq('user_id', user.id)
      .order('created_at', { ascending: false });

    if (fullResult.error) {
      // Fallback: query without order_confirmed_items
      const fallbackResult = await supabase
        .from('orders')
        .select(`
          *,
          order_items(*),
          order_tracking_steps(*)
        `)
        .eq('user_id', user.id)
        .order('created_at', { ascending: false });

      data = fallbackResult.data;
      usedFallback = true;
    } else {
      data = fullResult.data;
    }

    if (data) {
      const mapped: OrderWithItems[] = data.map((o: any) => ({
        ...o,
        items: o.order_items || [],
        confirmed_items: usedFallback ? [] : (o.order_confirmed_items || []),
        tracking_steps: (o.order_tracking_steps || []).sort(
          (a: any, b: any) => a.step_order - b.step_order
        ),
      }));

      setOrders(mapped);
      cacheOrders(mapped);
    }

    setLoading(false);
  }, [user, isOnline]);

  useEffect(() => {
    fetchOrders();
  }, [fetchOrders]);

  /**
   * Place a new order request (Pending Confirmation).
   * The pharmacist will confirm and set pricing later.
   */
  const placeOrderRequest = useCallback(
    async (params: {
      address: Address;
      prescriptionId?: string | null;
      prescriptionUrl?: string | null;
      medicineText?: string | null;
      notes?: string | null;
      paymentMethod?: PaymentMethod;
    }): Promise<{ orderId: string | null; error: string | null }> => {
      if (!user) return { orderId: null, error: 'Not authenticated' };

      const { address, prescriptionId, prescriptionUrl, medicineText, notes, paymentMethod } = params;

      // The database saves the order, its first tracking step and the
      // notifications together, or nothing at all.
      const { data: orderId, error: orderError } = await supabase.rpc('place_order_request', {
        p_address_id: address.id,
        p_prescription_id: prescriptionId || null,
        p_prescription_url: prescriptionUrl || null,
        p_medicine_text: medicineText || null,
        p_notes: notes || null,
        p_payment_method: paymentMethod || 'COD',
      });

      if (orderError || !orderId) {
        return { orderId: null, error: orderError?.message || 'Failed to create order' };
      }

      // Refresh orders list
      await fetchOrders();

      return { orderId: orderId as string, error: null };
    },
    [user, fetchOrders]
  );

  /**
   * Quick reorder from an existing prescription.
   * Skips the prescription upload and medicine listing steps.
   */
  const reorderFromPrescription = useCallback(
    async (params: {
      prescriptionId: string;
      selectedMedicines: { name: string; quantity: number }[];
      address: Address;
      paymentMethod?: PaymentMethod;
    }): Promise<{ orderId: string | null; error: string | null }> => {
      if (!user) return { orderId: null, error: 'Not authenticated' };

      const medicineText = params.selectedMedicines
        .map((m) => `${m.name} × ${m.quantity}`)
        .join('\n');

      return placeOrderRequest({
        address: params.address,
        prescriptionId: params.prescriptionId,
        medicineText,
        notes: 'Reorder from saved prescription',
        paymentMethod: params.paymentMethod,
      });
    },
    [user, placeOrderRequest]
  );

  const cancelOrder = useCallback(
    async (orderId: string): Promise<{ error: string | null }> => {
      if (!user) return { error: 'Not authenticated' };
      const { error } = await supabase.rpc('cancel_my_order', { p_order_id: orderId });

      // Refresh either way: on an error the order has usually moved on.
      await fetchOrders();
      return { error: error?.message || null };
    },
    [user, fetchOrders]
  );

  const ongoingStatuses = ['Pending Confirmation', 'Order Confirmed', 'Order Placed', 'Verified by Pharmacy', 'Dispatched from Field Warehouse', 'Out for Delivery'];

  return {
    orders,
    ongoingOrders: orders.filter((o) => ongoingStatuses.includes(o.status) && o.status.toLowerCase() !== 'delivered' && o.status.toLowerCase() !== 'cancelled'),
    pastOrders: orders.filter((o) => o.status.toLowerCase() === 'delivered' || o.status.toLowerCase() === 'cancelled'),
    loading,
    refetch: fetchOrders,
    placeOrderRequest,
    reorderFromPrescription,
    cancelOrder,
  };
}
