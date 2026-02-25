/**
 * product.service.js
 * Chứa các operation có business logic liên quan đến sản phẩm.
 * Tách khỏi product.model.js để model chính chỉ giữ CRUD + query thuần.
 */
import db from "../utils/db.js";
import { updateProduct } from "../models/product.model.js";

/**
 * Hủy sản phẩm đấu giá:
 * - Kiểm tra quyền seller
 * - Hủy tất cả orders đang active liên quan
 * - Đánh dấu sản phẩm là cancelled
 */
export async function cancelProduct(productId, sellerId) {
  // Get product to verify seller
  const product = await db("products").where("id", productId).first();

  if (!product) {
    throw new Error("Product not found");
  }

  if (product.seller_id !== sellerId) {
    throw new Error("Unauthorized");
  }

  // Cancel any active orders for this product
  const activeOrders = await db("orders")
    .where("product_id", productId)
    .whereNotIn("status", ["completed", "cancelled"]);

  // Cancel all active orders
  for (let order of activeOrders) {
    await db("orders").where("id", order.id).update({
      status: "cancelled",
      cancelled_by: sellerId,
      cancellation_reason: "Seller cancelled the product",
      cancelled_at: new Date(),
    });
  }

  // Update product - mark as cancelled
  await updateProduct(productId, {
    is_sold: false,
    closed_at: new Date(),
  });

  // Return product data for route to use
  return product;
}
